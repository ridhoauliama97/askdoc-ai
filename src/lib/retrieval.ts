import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { embedQuestion, toPgVector } from '@/lib/embeddings';
import { AppError, INTERNAL_ERROR_MESSAGE } from '@/lib/errors';
import type { RagSource } from '@/lib/types';

export const MAX_EXCERPT_LENGTH = 300;

/** Number of chunks sampled for a whole-document summary question. */
export const SUMMARY_MAX_CHUNKS = 12;

/**
 * Largest document answered in full. When a document has at most this many
 * chunks, the whole document fits in the prompt and no retrieval is needed.
 */
export const SMALL_DOCUMENT_MAX_CHUNKS = 8;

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

/**
 * Returns every chunk of a short document, or `null` when the document is too
 * large for the full-context path. A follow-up question is often too short to
 * clear the similarity threshold on its own, so small documents skip
 * embeddings entirely. Reads `maxChunks + 1` rows to classify the document
 * without a separate count query; chunks carry `similarity: 0` because no
 * similarity was computed.
 */
export async function getSmallDocumentChunks(
  supabase: SupabaseClient<Database>,
  documentId: string,
  maxChunks: number = SMALL_DOCUMENT_MAX_CHUNKS,
): Promise<RetrievedChunk[] | null> {
  const { data, error } = await supabase
    .from('rag_chunks')
    .select('id, page_number, content')
    .eq('document_id', documentId)
    .order('chunk_index', { ascending: true })
    .limit(maxChunks + 1);

  if (error) {
    throw new AppError('INTERNAL_ERROR', 500, INTERNAL_ERROR_MESSAGE);
  }

  const rows = data ?? [];

  if (rows.length > maxChunks) {
    return null;
  }

  return rows.map((row) => ({
    chunkId: row.id,
    page: row.page_number,
    content: row.content,
    similarity: 0,
  }));
}

/**
 * Picks at most `maxRows` items spread evenly over an ordered list, always
 * keeping the first and last item.
 */
function sampleEvenly<T>(rows: T[], maxRows: number): T[] {
  if (maxRows <= 0) {
    return [];
  }

  if (rows.length <= maxRows) {
    return rows;
  }

  if (maxRows === 1) {
    return [rows[0]];
  }

  const step = (rows.length - 1) / (maxRows - 1);

  return Array.from(
    { length: maxRows },
    (_, index) => rows[Math.round(index * step)],
  );
}

/**
 * Loads a broad, ordered sample of a document's chunks for summary/meta
 * questions. A summary asks about the whole document, so the similarity
 * threshold would drop every chunk; instead this reads `rag_chunks` directly,
 * without embedding the question, and spreads the sample across the document.
 * Sampled chunks carry `similarity: 0` because no similarity was computed.
 */
export async function getSummaryChunks(
  supabase: SupabaseClient<Database>,
  documentId: string,
  maxChunks: number = SUMMARY_MAX_CHUNKS,
): Promise<RetrievedChunk[]> {
  const { data, error } = await supabase
    .from('rag_chunks')
    .select('id, page_number, content')
    .eq('document_id', documentId)
    .order('chunk_index', { ascending: true });

  if (error) {
    throw new AppError('INTERNAL_ERROR', 500, INTERNAL_ERROR_MESSAGE);
  }

  const seen = new Set<number>();
  const chunks: RetrievedChunk[] = [];

  for (const row of sampleEvenly(data ?? [], maxChunks)) {
    if (seen.has(row.id)) {
      continue;
    }

    seen.add(row.id);
    chunks.push({
      chunkId: row.id,
      page: row.page_number,
      content: row.content,
      similarity: 0,
    });
  }

  return chunks;
}
