import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  STORAGE_BUCKET,
  getChunkProgress,
  getDocumentForSession,
  toDocumentListItem,
} from '@/lib/documents';
import { AppError, INTERNAL_ERROR_MESSAGE, toErrorResponse } from '@/lib/errors';
import { assertSameOrigin } from '@/lib/security';
import { readSessionId } from '@/lib/session';
import { getServiceClient } from '@/lib/supabase/server';

const documentIdSchema = z.uuid();
const NOT_FOUND_MESSAGE = 'Dokumen tidak ditemukan.';
const EXPIRED_MESSAGE = 'Dokumen sudah kedaluwarsa dan dihapus.';
const MISSING_OBJECT_PATTERN = /not found|does not exist|no such object/i;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const sessionId = readSessionId(request);

    if (!sessionId || !documentIdSchema.safeParse(id).success) {
      throw new AppError('NOT_FOUND', 404, NOT_FOUND_MESSAGE);
    }

    const supabase = getServiceClient();
    const document = await getDocumentForSession(supabase, id, sessionId);

    if (!document) {
      // A non-expired miss can still be an owned expired row: retry without
      // the expiry filter so the client gets DOC_EXPIRED instead of NOT_FOUND.
      const expired = await getDocumentForSession(supabase, id, sessionId, {
        includeExpired: true,
      });

      if (expired) {
        throw new AppError('DOC_EXPIRED', 410, EXPIRED_MESSAGE);
      }

      throw new AppError('NOT_FOUND', 404, NOT_FOUND_MESSAGE);
    }

    const progress = await getChunkProgress(supabase, document.id, document);

    return NextResponse.json({
      document: toDocumentListItem(document, progress),
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function DELETE(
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
    const document = await getDocumentForSession(supabase, id, sessionId, {
      includeExpired: true,
    });

    if (!document) {
      throw new AppError('NOT_FOUND', 404, NOT_FOUND_MESSAGE);
    }

    const { error: removeError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .remove([document.storage_path]);

    // A missing object is fine: the row must go anyway. Any other Storage
    // failure keeps the row so a later cleanup retry does not orphan the file.
    if (
      removeError &&
      !MISSING_OBJECT_PATTERN.test(removeError.message)
    ) {
      throw new AppError('INTERNAL_ERROR', 500, INTERNAL_ERROR_MESSAGE);
    }

    const { error: deleteError } = await supabase
      .from('rag_documents')
      .delete()
      .eq('id', document.id);

    if (deleteError) {
      throw new AppError('INTERNAL_ERROR', 500, INTERNAL_ERROR_MESSAGE);
    }

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
