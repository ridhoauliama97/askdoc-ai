import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  FILE_URL_LIMIT,
  FILE_URL_WINDOW_SECONDS,
  SIGNED_DOWNLOAD_TTL_SECONDS,
  STORAGE_BUCKET,
  getDocumentForSession,
  isDocumentExpired,
} from '@/lib/documents';
import { getEnv } from '@/lib/env';
import {
  AppError,
  INTERNAL_ERROR_MESSAGE,
  toErrorResponse,
} from '@/lib/errors';
import { enforceRateLimit, getClientIp, hashIp } from '@/lib/rate-limit';
import { assertSameOrigin } from '@/lib/security';
import { readSessionId } from '@/lib/session';
import { getServiceClient } from '@/lib/supabase/server';

const documentIdSchema = z.uuid();
const NOT_FOUND_MESSAGE = 'Dokumen tidak ditemukan.';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);

    const { id } = await params;
    const sessionId = readSessionId(request);

    if (!sessionId || !documentIdSchema.safeParse(id).success) {
      throw new AppError('NOT_FOUND', 404, NOT_FOUND_MESSAGE);
    }

    const supabase = getServiceClient();
    const env = getEnv();

    const ip = getClientIp(request.headers);
    await enforceRateLimit(
      supabase,
      `file_url:${hashIp(ip, env.RATE_LIMIT_SALT)}`,
      FILE_URL_LIMIT,
      FILE_URL_WINDOW_SECONDS,
    );

    const document = await getDocumentForSession(supabase, id, sessionId, {
      includeExpired: true,
    });

    if (!document) {
      throw new AppError('NOT_FOUND', 404, NOT_FOUND_MESSAGE);
    }

    if (isDocumentExpired(document)) {
      throw new AppError(
        'DOC_EXPIRED',
        410,
        'Dokumen sudah kedaluwarsa dan dihapus.',
      );
    }

    const { data, error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .createSignedUrl(document.storage_path, SIGNED_DOWNLOAD_TTL_SECONDS);

    if (error || !data?.signedUrl) {
      throw new AppError('INTERNAL_ERROR', 500, INTERNAL_ERROR_MESSAGE);
    }

    // No file bytes are proxied through Next; the browser fetches storage directly.
    return NextResponse.json({ url: data.signedUrl });
  } catch (error) {
    return toErrorResponse(error);
  }
}
