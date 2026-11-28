// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@/lib/database.types';
import { AppError, INTERNAL_ERROR_MESSAGE } from '@/lib/errors';
import {
  retrieveChunks,
  toRagSources,
  type RetrievedChunk,
} from '@/lib/retrieval';
import type { RagSource } from '@/lib/types';

const { embedQuestionMock } = vi.hoisted(() => ({
  embedQuestionMock: vi.fn(),
}));

vi.mock('@/lib/embeddings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/embeddings')>();

  return { ...actual, embedQuestion: embedQuestionMock };
});

const DOCUMENT_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const QUERY = 'Berapa hari cuti menikah?';
const EMBEDDING = [0.5, -0.5];
const VECTOR_STRING = '[0.5,-0.5]';

type RpcResult = {
  data?: unknown;
  error?: { message: string } | null;
};

type MatchRow = {
  chunk_id: number;
  page_number: number;
  content: string;
  similarity: number;
};

function createSupabase(result: RpcResult) {
  const rpc = vi.fn(async () => result);

  return {
    client: { rpc } as unknown as SupabaseClient<Database>,
    rpc,
  };
}

function input(
  overrides: Partial<Parameters<typeof retrieveChunks>[1]> = {},
) {
  return {
    documentId: DOCUMENT_ID,
    query: QUERY,
    matchCount: 5,
    threshold: 0.35,
    ...overrides,
  };
}

function matchRow(overrides: Partial<MatchRow> = {}): MatchRow {
  return {
    chunk_id: 7,
    page_number: 3,
    content: 'Pasal cuti menikah berlaku lima hari kerja.',
    similarity: 0.81,
    ...overrides,
  };
}

describe('retrieveChunks', () => {
  it('embeds the query and calls rag_match_chunks with the exact arguments', async () => {
    embedQuestionMock.mockResolvedValue(EMBEDDING);
    const { client, rpc } = createSupabase({ data: [], error: null });

    await retrieveChunks(client, input());

    expect(embedQuestionMock).toHaveBeenCalledWith(QUERY);
    expect(rpc).toHaveBeenCalledWith('rag_match_chunks', {
      p_document_id: DOCUMENT_ID,
      p_query_embedding: VECTOR_STRING,
      p_match_count: 5,
      p_match_threshold: 0.35,
    });
  });

  it('maps RPC rows to RetrievedChunk objects without embeddings', async () => {
    embedQuestionMock.mockResolvedValue(EMBEDDING);
    const { client } = createSupabase({
      data: [
        matchRow(),
        matchRow({
          chunk_id: 8,
          page_number: 5,
          content: 'Cuti melahirkan diberikan 90 hari.',
          similarity: 0.72,
        }),
      ],
      error: null,
    });

    await expect(retrieveChunks(client, input())).resolves.toEqual([
      {
        chunkId: 7,
        page: 3,
        content: 'Pasal cuti menikah berlaku lima hari kerja.',
        similarity: 0.81,
      },
      {
        chunkId: 8,
        page: 5,
        content: 'Cuti melahirkan diberikan 90 hari.',
        similarity: 0.72,
      },
    ]);
  });

  it('keeps the RPC row order and never returns more than matchCount rows', async () => {
    embedQuestionMock.mockResolvedValue(EMBEDDING);
    const { client } = createSupabase({
      data: Array.from({ length: 7 }, (_, index) =>
        matchRow({ chunk_id: index + 1, similarity: 0.9 - index / 10 }),
      ),
      error: null,
    });

    const result = await retrieveChunks(client, input({ matchCount: 5 }));

    expect(result.map((chunk) => chunk.chunkId)).toEqual([1, 2, 3, 4, 5]);
  });

  it('returns an empty array when the RPC returns no rows', async () => {
    embedQuestionMock.mockResolvedValue(EMBEDDING);

    const empty = createSupabase({ data: [], error: null });
    await expect(retrieveChunks(empty.client, input())).resolves.toEqual([]);

    const nullData = createSupabase({ data: null, error: null });
    await expect(retrieveChunks(nullData.client, input())).resolves.toEqual([]);
  });

  it('throws an INTERNAL_ERROR AppError when the RPC fails', async () => {
    embedQuestionMock.mockResolvedValue(EMBEDDING);
    const { client, rpc } = createSupabase({
      data: null,
      error: { message: 'database unavailable' },
    });

    await expect(retrieveChunks(client, input())).rejects.toBeInstanceOf(
      AppError,
    );
    await expect(retrieveChunks(client, input())).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      status: 500,
      message: INTERNAL_ERROR_MESSAGE,
    });
    expect(rpc).toHaveBeenCalled();
  });
});

describe('toRagSources', () => {
  it('preserves chunkId, page, and similarity and truncates excerpts to 300 characters', () => {
    const chunks: RetrievedChunk[] = [
      { chunkId: 1, page: 2, content: 'pendek', similarity: 0.9123456789 },
      { chunkId: 2, page: 4, content: 'x'.repeat(350), similarity: 0.5 },
    ];

    expect(toRagSources(chunks)).toEqual<RagSource[]>([
      {
        chunkId: 1,
        page: 2,
        excerpt: 'pendek',
        similarity: 0.9123456789,
      },
      {
        chunkId: 2,
        page: 4,
        excerpt: 'x'.repeat(300),
        similarity: 0.5,
      },
    ]);
  });

  it('returns an empty array for an empty chunk list', () => {
    expect(toRagSources([])).toEqual([]);
  });
});
