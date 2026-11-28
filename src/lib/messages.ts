import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { TextUIPart } from 'ai';
import type { Database } from '@/lib/database.types';
import { getDocumentForSession } from '@/lib/documents';
import { AppError, INTERNAL_ERROR_MESSAGE } from '@/lib/errors';
import type { RagSource, RagUIMessage } from '@/lib/types';

/**
 * A persisted chat message row from `rag_messages`, already narrowed to the
 * `user`/`assistant` check constraint and decoded `sources` jsonb.
 */
export type MessageRow = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources: RagSource[];
  created_at: string;
};

/**
 * Maps database message rows to `RagUIMessage` with stable ids from the DB.
 * Assistant rows with sources get a `data-sources` part (payload is the
 * `RagSource[]` directly, matching `UIMessage<never, { sources: RagSource[] }>`)
 * before the text part; user rows have only text.
 */
export function toUIMessages(rows: MessageRow[]): RagUIMessage[] {
  return rows.map((row) => {
    if (row.role === 'assistant' && row.sources.length > 0) {
      return {
        id: row.id,
        role: row.role,
        parts: [
          { type: 'data-sources' as const, id: 'sources', data: row.sources },
          { type: 'text' as const, text: row.content },
        ],
      };
    }

    return {
      id: row.id,
      role: row.role,
      parts: [{ type: 'text' as const, text: row.content }],
    };
  });
}

/**
 * Concatenates the text parts of a UI message and ignores data parts.
 */
export function extractResponseText(parts: RagUIMessage['parts']): string {
  return parts
    .filter((part): part is TextUIPart => part.type === 'text')
    .map((part) => part.text)
    .join('');
}

const NOT_FOUND_MESSAGE = 'Dokumen tidak ditemukan.';
const EXPIRED_MESSAGE = 'Dokumen sudah kedaluwarsa dan dihapus.';

/**
 * Fetches the chat history for a document owned by the session, oldest
 * first. The session_id filter is defense in depth: messages are only ever
 * readable by the session that owns both the document and the rows. The
 * sources jsonb was written by this server, so it is trusted as `RagSource[]`.
 *
 * The parent document must still be non-expired (design §6.4): history of a
 * document past its 24-hour TTL is inaccessible even before the cleanup cron
 * removes the rows. Owned-expired documents surface `DOC_EXPIRED`; foreign
 * or missing documents surface `NOT_FOUND`.
 */
export async function getMessagesForDocument(
  supabase: SupabaseClient<Database>,
  documentId: string,
  sessionId: string,
): Promise<RagUIMessage[]> {
  const document = await getDocumentForSession(
    supabase,
    documentId,
    sessionId,
  );

  if (!document) {
    const expired = await getDocumentForSession(
      supabase,
      documentId,
      sessionId,
      { includeExpired: true },
    );

    if (expired) {
      throw new AppError('DOC_EXPIRED', 410, EXPIRED_MESSAGE);
    }

    throw new AppError('NOT_FOUND', 404, NOT_FOUND_MESSAGE);
  }

  const { data, error } = await supabase
    .from('rag_messages')
    .select('id, role, content, sources, created_at')
    .eq('document_id', documentId)
    .eq('session_id', sessionId)
    .order('created_at', { ascending: true });

  if (error) {
    throw new AppError('INTERNAL_ERROR', 500, INTERNAL_ERROR_MESSAGE);
  }

  return toUIMessages(
    (data ?? []).map((row) => ({
      id: row.id,
      role: row.role as MessageRow['role'],
      content: row.content,
      sources: (row.sources ?? []) as RagSource[],
      created_at: row.created_at,
    })),
  );
}
