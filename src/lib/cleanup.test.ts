// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  EXPIRED_DOCUMENTS_LIMIT,
  ORPHAN_FOLDER_LIMIT,
  RATE_LIMIT_RETENTION_MS,
  SESSION_CLEANUP_LIMIT,
  cleanupExpiredDocuments,
  cleanupExpiredForSession,
  createSupabaseCleanupDeps,
  type CleanupDeps,
  type ExpiredDocument,
} from '@/lib/cleanup';
import type { Database } from '@/lib/database.types';

const SESSION_ID = '2f1c9b6e-3a4d-4f5e-8a7b-1c2d3e4f5a6b';
const DOCUMENT_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER_DOCUMENT_ID = '0b0f8f3a-2a6a-4e5a-9d2a-4f6c1c2a9b7e';
const ORPHAN_DOCUMENT_ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-11-29T12:00:00Z');

function expiredDocument(
  overrides: Partial<ExpiredDocument> = {},
): ExpiredDocument {
  return {
    id: DOCUMENT_ID,
    session_id: SESSION_ID,
    storage_path: `${SESSION_ID}/${DOCUMENT_ID}.pdf`,
    ...overrides,
  };
}

function createDeps(overrides: Partial<CleanupDeps> = {}): CleanupDeps {
  return {
    listExpired: vi.fn().mockResolvedValue([]),
    removeFile: vi.fn().mockResolvedValue(true),
    deleteRow: vi.fn().mockResolvedValue(true),
    listBucketObjects: vi.fn().mockResolvedValue([]),
    findExistingDocumentIds: vi.fn().mockResolvedValue(new Set<string>()),
    deleteObject: vi.fn().mockResolvedValue(true),
    deleteOldRateLimits: vi.fn().mockResolvedValue(0),
    cleanupOrphanSessions: vi.fn().mockResolvedValue(0),
    ...overrides,
  };
}

describe('cleanupExpiredDocuments', () => {
  it('selects expired documents with a limit of 100 and removes the file before the row', async () => {
    const document = expiredDocument();
    const deps = createDeps({
      listExpired: vi.fn().mockResolvedValue([document]),
    });

    const result = await cleanupExpiredDocuments(deps, NOW);

    expect(deps.listExpired).toHaveBeenCalledWith(EXPIRED_DOCUMENTS_LIMIT);
    expect(deps.removeFile).toHaveBeenCalledWith(document.storage_path);
    expect(deps.deleteRow).toHaveBeenCalledWith(document.id);
    expect(vi.mocked(deps.removeFile).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(deps.deleteRow).mock.invocationCallOrder[0],
    );
    expect(result).toEqual({ deleted: 1, failed: 0, orphansDeleted: 0 });
  });

  it('keeps the row and counts a failure when the Storage file cannot be removed', async () => {
    const deps = createDeps({
      listExpired: vi.fn().mockResolvedValue([expiredDocument()]),
      removeFile: vi.fn().mockResolvedValue(false),
    });

    const result = await cleanupExpiredDocuments(deps, NOW);

    expect(deps.deleteRow).not.toHaveBeenCalled();
    expect(result).toEqual({ deleted: 0, failed: 1, orphansDeleted: 0 });
  });

  it('keeps going when one document fails and deletes the rest', async () => {
    const failedDocument = expiredDocument({
      id: OTHER_DOCUMENT_ID,
      storage_path: `${SESSION_ID}/${OTHER_DOCUMENT_ID}.pdf`,
    });
    const deletedDocument = expiredDocument();
    const deps = createDeps({
      listExpired: vi
        .fn()
        .mockResolvedValue([failedDocument, deletedDocument]),
      removeFile: vi
        .fn()
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true),
    });

    const result = await cleanupExpiredDocuments(deps, NOW);

    expect(deps.deleteRow).toHaveBeenCalledTimes(1);
    expect(deps.deleteRow).toHaveBeenCalledWith(deletedDocument.id);
    expect(result).toEqual({ deleted: 1, failed: 1, orphansDeleted: 0 });
  });

  it('counts a failure when the row cannot be deleted after the file is gone', async () => {
    const deps = createDeps({
      listExpired: vi.fn().mockResolvedValue([expiredDocument()]),
      deleteRow: vi.fn().mockResolvedValue(false),
    });

    const result = await cleanupExpiredDocuments(deps, NOW);

    expect(result).toEqual({ deleted: 0, failed: 1, orphansDeleted: 0 });
  });

  it('deletes orphan objects whose document id no longer has a row', async () => {
    const listedDocumentId = DOCUMENT_ID;
    const deps = createDeps({
      listBucketObjects: vi.fn(async (folder: string | null) => {
        if (folder === null) {
          return [{ name: SESSION_ID }, { name: 'other-session' }];
        }

        if (folder === SESSION_ID) {
          return [
            { name: `${listedDocumentId}.pdf` },
            { name: 'notes.txt' },
            { name: 'not-a-uuid.pdf' },
          ];
        }

        return [{ name: `${ORPHAN_DOCUMENT_ID}.pdf` }];
      }),
      findExistingDocumentIds: vi
        .fn()
        .mockResolvedValue(new Set([listedDocumentId])),
    });

    const result = await cleanupExpiredDocuments(deps, NOW);

    expect(deps.listBucketObjects).toHaveBeenCalledWith(
      null,
      ORPHAN_FOLDER_LIMIT,
    );
    expect(deps.findExistingDocumentIds).toHaveBeenCalledWith([
      listedDocumentId,
      ORPHAN_DOCUMENT_ID,
    ]);
    expect(deps.deleteObject).toHaveBeenCalledTimes(1);
    expect(deps.deleteObject).toHaveBeenCalledWith(
      `other-session/${ORPHAN_DOCUMENT_ID}.pdf`,
    );
    expect(result).toEqual({ deleted: 0, failed: 0, orphansDeleted: 1 });
  });

  it('caps the orphan sweep at 100 session folders per run', async () => {
    const root = Array.from({ length: ORPHAN_FOLDER_LIMIT + 5 }, (_, index) => ({
      name: `session-${index}`,
    }));
    const deps = createDeps({
      listBucketObjects: vi.fn(async (folder: string | null) =>
        folder === null ? root : [],
      ),
    });

    await cleanupExpiredDocuments(deps, NOW);

    expect(deps.listBucketObjects).toHaveBeenCalledTimes(
      1 + ORPHAN_FOLDER_LIMIT,
    );
    expect(deps.listBucketObjects).toHaveBeenCalledWith(
      'session-99',
      ORPHAN_FOLDER_LIMIT,
    );
    expect(deps.listBucketObjects).not.toHaveBeenCalledWith(
      'session-100',
      ORPHAN_FOLDER_LIMIT,
    );
  });

  it('deletes rate limit rows older than two days and orphan sessions', async () => {
    const deps = createDeps();

    await cleanupExpiredDocuments(deps, NOW);

    expect(deps.deleteOldRateLimits).toHaveBeenCalledWith(
      new Date(NOW.getTime() - RATE_LIMIT_RETENTION_MS),
    );
    expect(deps.cleanupOrphanSessions).toHaveBeenCalledTimes(1);
  });

  it('counts a failure when the orphan sweep cannot list the bucket', async () => {
    const deps = createDeps({
      listBucketObjects: vi.fn().mockRejectedValue(new Error('storage down')),
    });

    const result = await cleanupExpiredDocuments(deps, NOW);

    expect(result).toEqual({ deleted: 0, failed: 1, orphansDeleted: 0 });
  });
});

describe('cleanupExpiredForSession', () => {
  it('only scans the bounded expired documents for that session and removes files before rows', async () => {
    const document = expiredDocument();
    const deps = createDeps({
      listExpired: vi.fn().mockResolvedValue([document]),
    });

    const result = await cleanupExpiredForSession(SESSION_ID, deps);

    expect(deps.listExpired).toHaveBeenCalledWith(
      SESSION_CLEANUP_LIMIT,
      SESSION_ID,
    );
    expect(deps.removeFile).toHaveBeenCalledWith(document.storage_path);
    expect(deps.deleteRow).toHaveBeenCalledWith(document.id);
    expect(vi.mocked(deps.removeFile).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(deps.deleteRow).mock.invocationCallOrder[0],
    );
    expect(result).toEqual({ deleted: 1, failed: 0 });
  });

  it('does not run the global orphan sweep or rate limit cleanup', async () => {
    const deps = createDeps();

    await cleanupExpiredForSession(SESSION_ID, deps);

    expect(deps.listBucketObjects).not.toHaveBeenCalled();
    expect(deps.deleteOldRateLimits).not.toHaveBeenCalled();
    expect(deps.cleanupOrphanSessions).not.toHaveBeenCalled();
  });
});

type ExpiredQuery = {
  select: ReturnType<typeof vi.fn>;
  lte: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
  order: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
  then: ReturnType<typeof vi.fn>;
};

function expiredQuery(
  result: { data: unknown; error: { message: string } | null } = {
    data: [],
    error: null,
  },
) {
  const query = {} as ExpiredQuery;

  for (const method of ['select', 'lte', 'eq', 'order', 'limit'] as const) {
    query[method] = vi.fn(() => query);
  }

  query.then = vi.fn(
    (
      onFulfilled?: (value: typeof result) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => Promise.resolve(result).then(onFulfilled, onRejected),
  );

  return query;
}

function supabaseWithExpiredQuery(query: ExpiredQuery) {
  const from = vi.fn(() => query);
  const storage = {
    from: vi.fn(() => ({ remove: vi.fn(), list: vi.fn() })),
  };

  return {
    client: { from, storage } as unknown as SupabaseClient<Database>,
    from,
    storage,
  };
}

describe('createSupabaseCleanupDeps.listExpired', () => {
  it('selects rows with expires_at <= now() up to the per-run limit', async () => {
    const query = expiredQuery();
    const supabase = supabaseWithExpiredQuery(query);
    const deps = createSupabaseCleanupDeps(supabase.client);

    await deps.listExpired(EXPIRED_DOCUMENTS_LIMIT);

    expect(supabase.from).toHaveBeenCalledWith('rag_documents');
    expect(query.select).toHaveBeenCalledWith(
      'id, session_id, storage_path',
    );
    expect(query.lte).toHaveBeenCalledWith('expires_at', expect.any(String));
    expect(query.limit).toHaveBeenCalledWith(EXPIRED_DOCUMENTS_LIMIT);
    expect(query.eq).not.toHaveBeenCalled();
    expect(query.order).toHaveBeenCalledWith('expires_at', {
      ascending: true,
    });
  });

  it('narrows the scan to one session and limit for lazy cleanup', async () => {
    const query = expiredQuery();
    const supabase = supabaseWithExpiredQuery(query);
    const deps = createSupabaseCleanupDeps(supabase.client);

    await deps.listExpired(SESSION_CLEANUP_LIMIT, SESSION_ID);

    expect(query.eq).toHaveBeenCalledWith('session_id', SESSION_ID);
    expect(query.limit).toHaveBeenCalledWith(SESSION_CLEANUP_LIMIT);
  });
});

describe('createSupabaseCleanupDeps.removeFile', () => {
  function supabaseWithRemove(result: {
    data: unknown;
    error: { message: string } | null;
  }) {
    const remove = vi.fn().mockResolvedValue(result);
    const storageFrom = vi.fn(() => ({ remove, list: vi.fn() }));

    return {
      client: {
        from: vi.fn(),
        storage: { from: storageFrom },
      } as unknown as SupabaseClient<Database>,
      remove,
      storageFrom,
    };
  }

  it('treats an already missing object as removed', async () => {
    const supabase = supabaseWithRemove({
      data: null,
      error: { message: 'Object not found' },
    });
    const deps = createSupabaseCleanupDeps(supabase.client);

    await expect(deps.removeFile('session/document.pdf')).resolves.toBe(true);
    expect(supabase.remove).toHaveBeenCalledWith(['session/document.pdf']);
  });

  it('reports a Storage failure so the row is kept for a retry', async () => {
    const supabase = supabaseWithRemove({
      data: null,
      error: { message: 'storage unavailable' },
    });
    const deps = createSupabaseCleanupDeps(supabase.client);

    await expect(deps.removeFile('session/document.pdf')).resolves.toBe(
      false,
    );
  });
});
