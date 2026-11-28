import 'server-only';
import type { TextUIPart } from 'ai';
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
