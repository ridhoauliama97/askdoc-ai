// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/documents/[id]/messages/route';
import type { Database } from '@/lib/database.types';
import { readSessionId } from '@/lib/session';
import { getServiceClient } from '@/lib/supabase/server';
import type { DocumentRow, RagSource } from '@/lib/types';

vi.mock('@/lib/supabase/server', () => ({
  getServiceClient: vi.fn(),
}));

vi.mock('@/lib/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/session')>();

  return {
    ...actual,
    readSessionId: vi.fn(),
  };
});

const SESSION_ID = '2f1c9b6e-3a4d-4f5e-8a7b-1c2d3e4f5a6b';
const DOCUMENT_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

const SOURCES: RagSource[] = [
  { chunkId: 7, page: 4, excerpt: 'Pasal cuti menikah…', similarity: 0.81 },
];

const MESSAGE_ROWS = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    role: 'user',
    content: 'Berapa hari cuti menikah?',
    sources: [],
    created_at: '2026-11-22T10:00:00.000Z',
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    role: 'assistant',
    content: 'Lima hari [Halaman 4].',
    sources: SOURCES,
    created_at: '2026-11-22T10:00:01.000Z',
  },
];

type QueryResult = {
  data?: unknown;
  error?: { message: string } | null;
  count?: number | null;
};

type QueryBuilder = {
  select: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
  gt: ReturnType<typeof vi.fn>;
  order: ReturnType<typeof vi.fn>;
  maybeSingle: ReturnType<typeof vi.fn>;
  then: ReturnType<typeof vi.fn>;
};

function queryBuilder(result: QueryResult): QueryBuilder {
  const builder = {} as QueryBuilder;

  for (const method of ['select', 'eq', 'gt', 'order'] as const) {
    builder[method] = vi.fn(() => builder);
  }

  builder.maybeSingle = vi.fn(() => Promise.resolve(result));
  builder.then = vi.fn(
    (
      onFulfilled?: (value: QueryResult) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => Promise.resolve(result).then(onFulfilled, onRejected),
  );

  return builder;
}

function createSupabaseMock(results: QueryResult[]) {
  const questions: QueryBuilder[] = [];
  const queue = [...results];
  const from = vi.fn(() => {
    const builder = queryBuilder(queue.shift() ?? { data: null, error: null });
    questions.push(builder);
    return builder;
  });

  return {
    client: { from } as unknown as SupabaseClient<Database>,
    from,
    questions,
  };
}

function documentRow(overrides: Partial<DocumentRow> = {}): DocumentRow {
  return {
    id: DOCUMENT_ID,
    session_id: SESSION_ID,
    file_name: 'Peraturan Perusahaan.pdf',
    file_size: 1_024,
    page_count: 12,
    chunk_count: 42,
    status: 'ready',
    error_code: null,
    error_message: null,
    storage_path: `${SESSION_ID}/${DOCUMENT_ID}.pdf`,
    ingest_lock_until: null,
    created_at: '2026-11-22T11:00:00Z',
    updated_at: '2026-11-22T11:00:00Z',
    expires_at: '2026-11-23T11:00:00Z',
    ...overrides,
  };
}

function request(id: string = DOCUMENT_ID) {
  return new NextRequest(
    `http://localhost:3000/api/documents/${id}/messages`,
  );
}

function context(id: string = DOCUMENT_ID) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.mocked(getServiceClient).mockReset();
  vi.mocked(readSessionId).mockReset();
});

describe('GET /api/documents/:id/messages', () => {
  it('returns the mapped history filtered by document and session', async () => {
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
      { data: MESSAGE_ROWS, error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await GET(request(), context());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      messages: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          role: 'user',
          parts: [{ type: 'text', text: 'Berapa hari cuti menikah?' }],
        },
        {
          id: '00000000-0000-4000-8000-000000000002',
          role: 'assistant',
          parts: [
            { type: 'data-sources', id: 'sources', data: SOURCES },
            { type: 'text', text: 'Lima hari [Halaman 4].' },
          ],
        },
      ],
    });

    expect(supabase.questions[1].select).toHaveBeenCalledWith(
      'id, role, content, sources, created_at',
    );
    expect(supabase.questions[1].eq).toHaveBeenCalledWith(
      'document_id',
      DOCUMENT_ID,
    );
    expect(supabase.questions[1].eq).toHaveBeenCalledWith(
      'session_id',
      SESSION_ID,
    );
    expect(supabase.questions[1].order).toHaveBeenCalledWith('created_at', {
      ascending: true,
    });
    expect(supabase.questions[0].gt).toHaveBeenCalledWith(
      'expires_at',
      expect.any(String),
    );
  });

  it('maps an assistant row without sources to a plain text message', async () => {
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
      {
        data: [
          {
            ...MESSAGE_ROWS[1],
            id: '00000000-0000-4000-8000-000000000003',
            content: 'Maaf, informasi itu tidak ditemukan dalam dokumen ini.',
            sources: [],
          },
        ],
        error: null,
      },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await GET(request(), context());

    await expect(response.json()).resolves.toEqual({
      messages: [
        {
          id: '00000000-0000-4000-8000-000000000003',
          role: 'assistant',
          parts: [
            {
              type: 'text',
              text: 'Maaf, informasi itu tidak ditemukan dalam dokumen ini.',
            },
          ],
        },
      ],
    });
  });

  it('returns 410 DOC_EXPIRED and never reads messages for an expired document', async () => {
    const supabase = createSupabaseMock([
      { data: null, error: null },
      {
        data: documentRow({ expires_at: '2026-11-22T11:59:59Z' }),
        error: null,
      },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await GET(request(), context());

    expect(response.status).toBe(410);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'DOC_EXPIRED', message: 'Dokumen sudah kedaluwarsa dan dihapus.' },
    });
    expect(supabase.from).toHaveBeenCalledTimes(2);
  });

  it('returns 404 for a foreign document without reading messages', async () => {
    const supabase = createSupabaseMock([
      { data: null, error: null },
      { data: null, error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await GET(request(), context());

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'NOT_FOUND', message: 'Dokumen tidak ditemukan.' },
    });
    expect(supabase.from).toHaveBeenCalledTimes(2);
  });

  it('returns 404 when there is no session cookie', async () => {
    vi.mocked(readSessionId).mockReturnValue(null);

    const response = await GET(request(), context());

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'NOT_FOUND', message: 'Dokumen tidak ditemukan.' },
    });
    expect(getServiceClient).not.toHaveBeenCalled();
  });

  it('returns 404 for a malformed document id without querying', async () => {
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await GET(request('not-a-uuid'), context('not-a-uuid'));

    expect(response.status).toBe(404);
    expect(getServiceClient).not.toHaveBeenCalled();
  });

  it('maps a query error to INTERNAL_ERROR', async () => {
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
      { data: null, error: { message: 'database unavailable' } },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await GET(request(), context());

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'INTERNAL_ERROR' },
    });
  });
});
