// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@/lib/database.types';
import { AppError, INTERNAL_ERROR_MESSAGE } from '@/lib/errors';
import {
  getSmallDocumentChunks,
  getSummaryChunks,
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

type ChunkRow = {
  id: number;
  page_number: number;
  content: string;
};

function createChunksSupabase(result: RpcResult) {
  const builder = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
  };

  builder.select.mockReturnValue(builder);
  builder.eq.mockReturnValue(builder);
  builder.order.mockResolvedValue(result);
  const from = vi.fn(() => builder);

  return {
    client: { from } as unknown as SupabaseClient<Database>,
    from,
    builder,
  };
}

function createLimitedChunksSupabase(result: RpcResult) {
  const builder = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
  };

  builder.select.mockReturnValue(builder);
  builder.eq.mockReturnValue(builder);
  builder.order.mockReturnValue(builder);
  builder.limit.mockResolvedValue(result);
  const from = vi.fn(() => builder);

  return {
    client: { from } as unknown as SupabaseClient<Database>,
    from,
    builder,
  };
}

function chunkRow(id: number, overrides: Partial<ChunkRow> = {}): ChunkRow {
  return {
    id,
    page_number: id,
    content: `Konten bagian ${id}.`,
    ...overrides,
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

describe('getSmallDocumentChunks', () => {
  it('returns every chunk in order with zero similarity when the document fits', async () => {
    const rows = Array.from({ length: 8 }, (_, index) => chunkRow(index + 1));
    const { client, from, builder } = createLimitedChunksSupabase({
      data: rows,
      error: null,
    });

    await expect(
      getSmallDocumentChunks(client, DOCUMENT_ID, 8),
    ).resolves.toEqual([
      { chunkId: 1, page: 1, content: 'Konten bagian 1.', similarity: 0 },
      { chunkId: 2, page: 2, content: 'Konten bagian 2.', similarity: 0 },
      { chunkId: 3, page: 3, content: 'Konten bagian 3.', similarity: 0 },
      { chunkId: 4, page: 4, content: 'Konten bagian 4.', similarity: 0 },
      { chunkId: 5, page: 5, content: 'Konten bagian 5.', similarity: 0 },
      { chunkId: 6, page: 6, content: 'Konten bagian 6.', similarity: 0 },
      { chunkId: 7, page: 7, content: 'Konten bagian 7.', similarity: 0 },
      { chunkId: 8, page: 8, content: 'Konten bagian 8.', similarity: 0 },
    ]);

    expect(from).toHaveBeenCalledWith('rag_chunks');
    expect(builder.select).toHaveBeenCalledWith('id, page_number, content');
    expect(builder.eq).toHaveBeenCalledWith('document_id', DOCUMENT_ID);
    expect(builder.order).toHaveBeenCalledWith('chunk_index', {
      ascending: true,
    });
    // One extra row proves whether the document fits without a count query.
    expect(builder.limit).toHaveBeenCalledWith(9);
    expect(embedQuestionMock).not.toHaveBeenCalled();
  });

  it('defaults to a maximum of eight chunks', async () => {
    const rows = Array.from({ length: 8 }, (_, index) => chunkRow(index + 1));
    const { client, builder } = createLimitedChunksSupabase({
      data: rows,
      error: null,
    });

    await expect(
      getSmallDocumentChunks(client, DOCUMENT_ID),
    ).resolves.toHaveLength(8);
    expect(builder.limit).toHaveBeenCalledWith(9);
  });

  it('returns null when the document has more than maxChunks chunks', async () => {
    const rows = Array.from({ length: 9 }, (_, index) => chunkRow(index + 1));
    const { client } = createLimitedChunksSupabase({ data: rows, error: null });

    await expect(
      getSmallDocumentChunks(client, DOCUMENT_ID, 8),
    ).resolves.toBeNull();
  });

  it('returns an empty array when the document has no chunks', async () => {
    const empty = createLimitedChunksSupabase({ data: [], error: null });
    await expect(
      getSmallDocumentChunks(empty.client, DOCUMENT_ID),
    ).resolves.toEqual([]);

    const nullData = createLimitedChunksSupabase({ data: null, error: null });
    await expect(
      getSmallDocumentChunks(nullData.client, DOCUMENT_ID),
    ).resolves.toEqual([]);
  });

  it('throws an INTERNAL_ERROR AppError when the query fails', async () => {
    const { client, from } = createLimitedChunksSupabase({
      data: null,
      error: { message: 'database unavailable' },
    });

    await expect(
      getSmallDocumentChunks(client, DOCUMENT_ID),
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      getSmallDocumentChunks(client, DOCUMENT_ID),
    ).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      status: 500,
      message: INTERNAL_ERROR_MESSAGE,
    });
    expect(from).toHaveBeenCalled();
  });
});

describe('getSummaryChunks', () => {
  it('returns every chunk in chunk order with zero similarity for a short document', async () => {
    const { client, from, builder } = createChunksSupabase({
      data: [chunkRow(1), chunkRow(2), chunkRow(3)],
      error: null,
    });

    await expect(getSummaryChunks(client, DOCUMENT_ID)).resolves.toEqual([
      { chunkId: 1, page: 1, content: 'Konten bagian 1.', similarity: 0 },
      { chunkId: 2, page: 2, content: 'Konten bagian 2.', similarity: 0 },
      { chunkId: 3, page: 3, content: 'Konten bagian 3.', similarity: 0 },
    ]);

    expect(from).toHaveBeenCalledWith('rag_chunks');
    expect(builder.select).toHaveBeenCalledWith('id, page_number, content');
    expect(builder.eq).toHaveBeenCalledWith('document_id', DOCUMENT_ID);
    expect(builder.order).toHaveBeenCalledWith('chunk_index', {
      ascending: true,
    });
    expect(embedQuestionMock).not.toHaveBeenCalled();
  });

  it('returns all rows when the document has exactly maxChunks chunks', async () => {
    const rows = Array.from({ length: 12 }, (_, index) => chunkRow(index + 1));
    const { client } = createChunksSupabase({ data: rows, error: null });

    const result = await getSummaryChunks(client, DOCUMENT_ID, 12);

    expect(result).toHaveLength(12);
    expect(result.map((chunk) => chunk.chunkId)).toEqual(
      rows.map((row) => row.id),
    );
  });

  it('samples evenly across a long document, including the first and last chunk', async () => {
    const rows = Array.from({ length: 30 }, (_, index) => chunkRow(index + 1));
    const { client } = createChunksSupabase({ data: rows, error: null });

    const result = await getSummaryChunks(client, DOCUMENT_ID, 12);

    expect(result.map((chunk) => chunk.chunkId)).toEqual([
      1, 4, 6, 9, 12, 14, 17, 19, 22, 25, 27, 30,
    ]);
    expect(result[0].chunkId).toBe(1);
    expect(result.at(-1)?.chunkId).toBe(30);
    expect(new Set(result.map((chunk) => chunk.chunkId)).size).toBe(12);
  });

  it('dedupes rows by chunk id', async () => {
    const { client } = createChunksSupabase({
      data: [chunkRow(1), chunkRow(1), chunkRow(2)],
      error: null,
    });

    const result = await getSummaryChunks(client, DOCUMENT_ID);

    expect(result.map((chunk) => chunk.chunkId)).toEqual([1, 2]);
  });

  it('returns an empty array when the document has no chunks', async () => {
    const empty = createChunksSupabase({ data: [], error: null });
    await expect(
      getSummaryChunks(empty.client, DOCUMENT_ID),
    ).resolves.toEqual([]);

    const nullData = createChunksSupabase({ data: null, error: null });
    await expect(
      getSummaryChunks(nullData.client, DOCUMENT_ID),
    ).resolves.toEqual([]);
  });

  it('throws an INTERNAL_ERROR AppError when the query fails', async () => {
    const { client, from } = createChunksSupabase({
      data: null,
      error: { message: 'database unavailable' },
    });

    await expect(
      getSummaryChunks(client, DOCUMENT_ID),
    ).rejects.toBeInstanceOf(AppError);
    await expect(getSummaryChunks(client, DOCUMENT_ID)).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      status: 500,
      message: INTERNAL_ERROR_MESSAGE,
    });
    expect(from).toHaveBeenCalled();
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
