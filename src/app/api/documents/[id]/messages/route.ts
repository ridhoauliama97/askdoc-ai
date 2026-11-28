import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { AppError, toErrorResponse } from '@/lib/errors';
import { getMessagesForDocument } from '@/lib/messages';
import { readSessionId } from '@/lib/session';
import { getServiceClient } from '@/lib/supabase/server';

const documentIdSchema = z.uuid();
const NOT_FOUND_MESSAGE = 'Dokumen tidak ditemukan.';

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
    const messages = await getMessagesForDocument(supabase, id, sessionId);

    return NextResponse.json({ messages });
  } catch (error) {
    return toErrorResponse(error);
  }
}
