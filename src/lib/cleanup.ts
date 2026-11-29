import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { STORAGE_BUCKET } from '@/lib/documents';
import { getServiceClient } from '@/lib/supabase/server';
import type { DocumentRow } from '@/lib/types';

/** Expired documents handled per cron run (design §6.4). */
export const EXPIRED_DOCUMENTS_LIMIT = 100;

/** Bounded lazy cleanup for `GET /api/documents` so the list stays fast. */
export const SESSION_CLEANUP_LIMIT = 5;

/** Supabase `list()` is not recursive; cap session folders per run. */
export const ORPHAN_FOLDER_LIMIT = 100;

/** Rate-limit rows are useful for retries only briefly (design §6.4). */
export const RATE_LIMIT_RETENTION_MS = 2 * 24 * 60 * 60 * 1_000;

const DOCUMENT_OBJECT_NAME =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.pdf$/i;

const MISSING_OBJECT_PATTERN = /not found|does not exist|no such object/i;

export type ExpiredDocument = Pick<
  DocumentRow,
  'id' | 'session_id' | 'storage_path'
>;

export type BucketEntry = {
  name: string;
};

export type CleanupDeps = {
  /** Rows with `expires_at <= now()`, optionally narrowed to one session. */
  listExpired: (
    limit: number,
    sessionId?: string,
  ) => Promise<ExpiredDocument[]>;
  /** True when the object was removed or was already missing. */
  removeFile: (storagePath: string) => Promise<boolean>;
  deleteRow: (documentId: string) => Promise<boolean>;
  /** `null` lists the bucket root (session folders). */
  listBucketObjects: (
    folder: string | null,
    limit: number,
  ) => Promise<BucketEntry[]>;
  findExistingDocumentIds: (documentIds: string[]) => Promise<Set<string>>;
  deleteObject: (storagePath: string) => Promise<boolean>;
  deleteOldRateLimits: (before: Date) => Promise<number>;
  cleanupOrphanSessions: () => Promise<number>;
};

export type CleanupResult = {
  deleted: number;
  failed: number;
  orphansDeleted: number;
};

export type SessionCleanupResult = {
  deleted: number;
  failed: number;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function deleteDocumentBatch(
  documents: ExpiredDocument[],
  deps: CleanupDeps,
): Promise<SessionCleanupResult> {
  let deleted = 0;
  let failed = 0;

  for (const document of documents) {
    let fileGone = false;

    try {
      fileGone = await deps.removeFile(document.storage_path);
    } catch (error) {
      // Metadata-only logging (design §9): never log document contents.
      console.error('Failed to remove an expired document file.', {
        documentId: document.id,
        reason: errorMessage(error),
      });
    }

    if (!fileGone) {
      failed += 1;
      continue;
    }

    let rowDeleted = false;

    try {
      rowDeleted = await deps.deleteRow(document.id);
    } catch (error) {
      console.error('Failed to delete an expired document row.', {
        documentId: document.id,
        reason: errorMessage(error),
      });
    }

    if (rowDeleted) {
      deleted += 1;
    } else {
      failed += 1;
    }
  }

  return { deleted, failed };
}

type OrphanSweepResult = {
  deleted: number;
  failed: number;
};

/**
 * Removes Storage objects named `{document_id}.pdf` that no longer have a
 * `rag_documents` row. The bucket root only exposes session folders, so each
 * folder is listed individually (capped) and anything that does not match the
 * document path pattern is left alone.
 */
async function sweepOrphanObjects(
  deps: CleanupDeps,
): Promise<OrphanSweepResult> {
  const rootEntries = await deps.listBucketObjects(
    null,
    ORPHAN_FOLDER_LIMIT,
  );
  const folders = rootEntries
    .map((entry) => entry.name)
    .filter((name) => name.length > 0)
    .slice(0, ORPHAN_FOLDER_LIMIT);

  const candidates: Array<{ storagePath: string; documentId: string }> = [];
  let failed = 0;

  for (const folder of folders) {
    let entries: BucketEntry[];

    try {
      entries = await deps.listBucketObjects(folder, ORPHAN_FOLDER_LIMIT);
    } catch (error) {
      failed += 1;
      console.error('Failed to list a Storage folder during orphan sweep.', {
        folder,
        reason: errorMessage(error),
      });
      continue;
    }

    for (const entry of entries) {
      const match = DOCUMENT_OBJECT_NAME.exec(entry.name);

      if (!match) {
        continue;
      }

      candidates.push({
        storagePath: `${folder}/${entry.name}`,
        documentId: match[1].toLowerCase(),
      });
    }
  }

  if (candidates.length === 0) {
    return { deleted: 0, failed };
  }

  const existingIds = await deps.findExistingDocumentIds([
    ...new Set(candidates.map((candidate) => candidate.documentId)),
  ]);

  let deleted = 0;

  for (const candidate of candidates) {
    if (existingIds.has(candidate.documentId)) {
      continue;
    }

    let removed = false;

    try {
      removed = await deps.deleteObject(candidate.storagePath);
    } catch (error) {
      console.error('Failed to delete an orphan Storage object.', {
        storagePath: candidate.storagePath,
        reason: errorMessage(error),
      });
    }

    if (removed) {
      deleted += 1;
    } else {
      failed += 1;
    }
  }

  return { deleted, failed };
}

export async function cleanupExpiredDocuments(
  deps: CleanupDeps,
  now: Date = new Date(),
): Promise<CleanupResult> {
  const expired = await deps.listExpired(EXPIRED_DOCUMENTS_LIMIT);
  const { deleted, failed } = await deleteDocumentBatch(expired, deps);

  let orphansDeleted = 0;
  let orphanFailures = 0;

  try {
    const sweep = await sweepOrphanObjects(deps);
    orphansDeleted = sweep.deleted;
    orphanFailures = sweep.failed;
  } catch (error) {
    orphanFailures = 1;
    console.error('Orphan Storage sweep failed.', {
      reason: errorMessage(error),
    });
  }

  try {
    await deps.deleteOldRateLimits(
      new Date(now.getTime() - RATE_LIMIT_RETENTION_MS),
    );
  } catch (error) {
    orphanFailures += 1;
    console.error('Failed to delete old rate limit rows.', {
      reason: errorMessage(error),
    });
  }

  try {
    await deps.cleanupOrphanSessions();
  } catch (error) {
    orphanFailures += 1;
    console.error('Failed to clean up orphan sessions.', {
      reason: errorMessage(error),
    });
  }

  return {
    deleted,
    failed: failed + orphanFailures,
    orphansDeleted,
  };
}

/**
 * Bounded lazy cleanup used by `GET /api/documents`. Only the caller's session
 * is scanned and no global sweep runs; failures are counted per document so a
 * single bad object does not break the list.
 */
export async function cleanupExpiredForSession(
  sessionId: string,
  deps: CleanupDeps = createSupabaseCleanupDeps(getServiceClient()),
): Promise<SessionCleanupResult> {
  const expired = await deps.listExpired(SESSION_CLEANUP_LIMIT, sessionId);

  return deleteDocumentBatch(expired, deps);
}

function missingObjectError(message: string): boolean {
  return MISSING_OBJECT_PATTERN.test(message);
}

/** Production dependencies backed by the Supabase service client. */
export function createSupabaseCleanupDeps(
  supabase: SupabaseClient<Database>,
): CleanupDeps {
  const bucket = supabase.storage.from(STORAGE_BUCKET);

  return {
    async listExpired(limit, sessionId) {
      let query = supabase
        .from('rag_documents')
        .select('id, session_id, storage_path')
        .lte('expires_at', new Date().toISOString())
        .order('expires_at', { ascending: true })
        .limit(limit);

      if (sessionId) {
        query = query.eq('session_id', sessionId);
      }

      const { data, error } = await query;

      if (error) {
        throw new Error(error.message);
      }

      return data ?? [];
    },

    async removeFile(storagePath) {
      const { error } = await bucket.remove([storagePath]);

      if (!error) {
        return true;
      }

      return missingObjectError(error.message);
    },

    async deleteRow(documentId) {
      const { error } = await supabase
        .from('rag_documents')
        .delete()
        .eq('id', documentId);

      return !error;
    },

    async listBucketObjects(folder, limit) {
      const { data, error } = await bucket.list(folder ?? '', { limit });

      if (error) {
        throw new Error(error.message);
      }

      return (data ?? []).map((entry) => ({ name: entry.name }));
    },

    async findExistingDocumentIds(documentIds) {
      if (documentIds.length === 0) {
        return new Set<string>();
      }

      const { data, error } = await supabase
        .from('rag_documents')
        .select('id')
        .in('id', documentIds);

      if (error) {
        throw new Error(error.message);
      }

      return new Set((data ?? []).map((row) => row.id));
    },

    async deleteObject(storagePath) {
      const { error } = await bucket.remove([storagePath]);

      if (!error) {
        return true;
      }

      return missingObjectError(error.message);
    },

    async deleteOldRateLimits(before) {
      const { data, error } = await supabase
        .from('rag_rate_limits')
        .delete()
        .lt('window_start', before.toISOString())
        .select('key');

      if (error) {
        throw new Error(error.message);
      }

      return data?.length ?? 0;
    },

    async cleanupOrphanSessions() {
      const { data, error } = await supabase.rpc(
        'rag_cleanup_orphan_sessions',
      );

      if (error) {
        throw new Error(error.message);
      }

      return data ?? 0;
    },
  };
}
