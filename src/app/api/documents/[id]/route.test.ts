// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE, GET } from '@/app/api/documents/[id]/route';
import type { Database } from '@/lib/database.types';
import { readSessionId } from '@/lib/session';
import { getServiceClient } from '@/lib/supabase/server';
import type { DocumentRow } from '@/lib/types';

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
const OTHER_SESSION_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const DOCUMENT_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const NOW = new Date('2026-11-22T12:00:00Z');

type QueryResult = {
  data?: unknown;
  error?: { message: string } | null;
  count?: number | null;
};

type QueryBuilder = {
  select: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
  neq: ReturnType<typeof vi.fn>;
  gt: ReturnType<typeof vi.fn>;
  not: ReturnType<typeof vi.fn>;
  order: ReturnType<typeof vi.fn>;
  insert: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
  maybeSingle: ReturnType<typeof vi.fn>;
  then: ReturnType<typeof vi.fn>;
};

function queryBuilder(result: QueryResult): QueryBuilder {
  const builder = {} as QueryBuilder;

  for (const method of ['select', 'eq', 'neq', 'gt', 'not', 'order'] as const) {
    builder[method] = vi.fn(() => builder);
  }

  builder.insert = vi.fn(() => Promise.resolve(result));
  builder.delete = vi.fn(() => builder);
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

  const removeStorageObject = vi.fn().mockResolvedValue({
    data: [],
    error: null,
  });
  const storageFrom = vi.fn(() => ({ remove: removeStorageObject }));

  return {
    client: {
      from,
      storage: { from: storageFrom },
    } as unknown as SupabaseClient<Database>,
    from,
    questions,
    storageFrom,
    removeStorageObject,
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
    status: 'embedding',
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

function request() {
  return new NextRequest(
    `http://localhost:3000/api/documents/${DOCUMENT_ID}`,
  );
}

function context(id: string = DOCUMENT_ID) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.mocked(getServiceClient).mockReset();
  vi.mocked(readSessionId).mockReset();
});

describe('GET /api/documents/:id', () => {
  it('returns the document with embedded and total chunk progress for its owner', async () => {
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
      { data: null, error: null, count: 18 },
      { data: null, error: null, count: 42 },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await GET(request(), context());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      document: {
        id: DOCUMENT_ID,
        fileName: 'Peraturan Perusahaan.pdf',
        fileSize: 1_024,
        pageCount: 12,
        status: 'embedding',
        expiresAt: '2026-11-23T11:00:00Z',
        embeddedChunks: 18,
        totalChunks: 42,
      },
    });

    expect(supabase.questions[0].select).toHaveBeenCalledWith('*');
    expect(supabase.questions[0].eq).toHaveBeenCalledWith('id', DOCUMENT_ID);
    expect(supabase.questions[0].eq).toHaveBeenCalledWith(
      'session_id',
      SESSION_ID,
    );
    expect(supabase.questions[0].gt).toHaveBeenCalledWith(
      'expires_at',
      NOW.toISOString(),
    );
    expect(supabase.questions[1].not).toHaveBeenCalledWith(
      'embedding',
      'is',
      null,
    );
  });

  it('returns 410 DOC_EXPIRED for an expired document owned by the session', async () => {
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
      error: {
        code: 'DOC_EXPIRED',
        message: 'Dokumen sudah kedaluwarsa dan dihapus.',
      },
    });
    expect(supabase.questions[0].gt).toHaveBeenCalledWith(
      'expires_at',
      NOW.toISOString(),
    );
    expect(supabase.questions[1].gt).not.toHaveBeenCalled();
    expect(supabase.from).toHaveBeenCalledTimes(2);
  });

  it('returns INTERNAL_ERROR when chunk progress cannot be read', async () => {
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
      { data: null, error: { message: 'database unavailable' }, count: null },
      { data: null, error: null, count: 42 },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await GET(request(), context());

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'INTERNAL_ERROR' },
    });
  });

  it('returns 404 for a document owned by another session', async () => {
    const supabase = createSupabaseMock([
      { data: null, error: null },
      { data: null, error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(OTHER_SESSION_ID);

    const response = await GET(request(), context());

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'NOT_FOUND', message: 'Dokumen tidak ditemukan.' },
    });
    expect(supabase.questions[0].eq).toHaveBeenCalledWith(
      'session_id',
      OTHER_SESSION_ID,
    );
    expect(supabase.questions[1].gt).not.toHaveBeenCalled();
    expect(supabase.from).toHaveBeenCalledTimes(2);
  });

  it('returns 404 when there is no session cookie', async () => {
    vi.mocked(readSessionId).mockReturnValue(null);

    const response = await GET(request(), context());

    expect(response.status).toBe(404);
    expect(getServiceClient).not.toHaveBeenCalled();
  });

  it('returns 404 for a malformed document id without querying', async () => {
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await GET(request(), context('not-a-uuid'));

    expect(response.status).toBe(404);
    expect(getServiceClient).not.toHaveBeenCalled();
  });
});

function deleteRequest(origin?: string) {
  return new NextRequest(`http://localhost:3000/api/documents/${DOCUMENT_ID}`, {
    method: 'DELETE',
    headers: origin ? { origin } : {},
  });
}

describe('DELETE /api/documents/:id', () => {
  it('removes the Storage file before deleting the row and returns 204', async () => {
    const document = documentRow();
    const supabase = createSupabaseMock([
      { data: document, error: null },
      { data: null, error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await DELETE(deleteRequest(), context());

    expect(response.status).toBe(204);
    expect(supabase.storageFrom).toHaveBeenCalledWith('rag-documents');
    expect(supabase.removeStorageObject).toHaveBeenCalledWith([
      document.storage_path,
    ]);
    expect(supabase.questions[0].eq).toHaveBeenCalledWith('id', DOCUMENT_ID);
    expect(supabase.questions[0].eq).toHaveBeenCalledWith(
      'session_id',
      SESSION_ID,
    );
    // includeExpired: deletion works for a row past its TTL.
    expect(supabase.questions[0].gt).not.toHaveBeenCalled();
    expect(supabase.questions[1].delete).toHaveBeenCalledTimes(1);
    expect(supabase.questions[1].eq).toHaveBeenCalledWith('id', DOCUMENT_ID);
    expect(supabase.removeStorageObject.mock.invocationCallOrder[0]).toBeLessThan(
      supabase.questions[1].delete.mock.invocationCallOrder[0],
    );
  });

  it('still deletes the row when the file is already missing', async () => {
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
      { data: null, error: null },
    ]);
    supabase.removeStorageObject.mockResolvedValueOnce({
      data: null,
      error: { message: 'Object not found' },
    });
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await DELETE(deleteRequest(), context());

    expect(response.status).toBe(204);
    expect(supabase.questions[1].delete).toHaveBeenCalledTimes(1);
  });

  it('keeps the row when Storage removal fails', async () => {
    const supabase = createSupabaseMock([{ data: documentRow(), error: null }]);
    supabase.removeStorageObject.mockResolvedValueOnce({
      data: null,
      error: { message: 'storage unavailable' },
    });
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await DELETE(deleteRequest(), context());

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'INTERNAL_ERROR' },
    });
    expect(supabase.questions).toHaveLength(1);
    expect(supabase.questions[0].delete).not.toHaveBeenCalled();
  });

  it('returns 404 for a document owned by another session without touching Storage', async () => {
    const supabase = createSupabaseMock([
      { data: null, error: null },
      { data: null, error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(OTHER_SESSION_ID);

    const response = await DELETE(deleteRequest(), context());

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'NOT_FOUND' },
    });
    expect(supabase.questions[0].eq).toHaveBeenCalledWith(
      'session_id',
      OTHER_SESSION_ID,
    );
    expect(supabase.removeStorageObject).not.toHaveBeenCalled();
    expect(supabase.questions[0].delete).not.toHaveBeenCalled();
  });

  it('returns 404 without querying when there is no session cookie', async () => {
    vi.mocked(readSessionId).mockReturnValue(null);

    const response = await DELETE(deleteRequest(), context());

    expect(response.status).toBe(404);
    expect(getServiceClient).not.toHaveBeenCalled();
  });

  it('rejects a cross-origin delete before touching the database', async () => {
    const response = await DELETE(
      deleteRequest('https://evil.example'),
      context(),
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'FORBIDDEN' },
    });
    expect(getServiceClient).not.toHaveBeenCalled();
  });
});
