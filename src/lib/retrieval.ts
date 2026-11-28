import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { embedQuestion, toPgVector } from '@/lib/embeddings';
import { AppError, INTERNAL_ERROR_MESSAGE } from '@/lib/errors';
import type { RagSource } from '@/lib/types';

export const MAX_EXCERPT_LENGTH = 300;

export type RetrievedChunk = {
  chunkId: number;
  page: number;
  content: string;
  similarity: number;
};

/**
 * Converts retrieval results into the RagSource payload the UI receives.
 * The excerpt is capped at 300 characters to match the chat schema; chunkId,
 * page, and similarity are preserved unchanged.
 */
export function toRagSources(chunks: RetrievedChunk[]): RagSource[] {
  return chunks.map((chunk) => ({
    chunkId: chunk.chunkId,
    page: chunk.page,
    excerpt: chunk.content.slice(0, MAX_EXCERPT_LENGTH),
    similarity: chunk.similarity,
  }));
}

/**
 * Embeds the query and runs the pgvector RPC `rag_match_chunks`. The RPC
 * already filters by similarity threshold, sorts by cosine distance, and
 * limits to matchCount; the defensive slice only enforces the cap if the
 * database ever returns more rows than requested. Embeddings never leave
 * this function.
 */
export async function retrieveChunks(
  supabase: SupabaseClient<Database>,
  input: {
    documentId: string;
    query: string;
    matchCount: number;
    threshold: number;
  },
): Promise<RetrievedChunk[]> {
  const embedding = await embedQuestion(input.query);

  const { data, error } = await supabase.rpc('rag_match_chunks', {
    p_document_id: input.documentId,
    p_query_embedding: toPgVector(embedding),
    p_match_count: input.matchCount,
    p_match_threshold: input.threshold,
  });

  if (error) {
    throw new AppError('INTERNAL_ERROR', 500, INTERNAL_ERROR_MESSAGE);
  }

  return (data ?? []).slice(0, input.matchCount).map((row) => ({
    chunkId: row.chunk_id,
    page: row.page_number,
    content: row.content,
    similarity: row.similarity,
  }));
}
