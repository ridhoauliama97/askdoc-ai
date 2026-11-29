// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/cron/cleanup/route';
import {
  cleanupExpiredDocuments,
  createSupabaseCleanupDeps,
} from '@/lib/cleanup';
import type { Database } from '@/lib/database.types';
import { getServiceClient } from '@/lib/supabase/server';

vi.mock('@/lib/cleanup', () => ({
  cleanupExpiredDocuments: vi.fn(),
  createSupabaseCleanupDeps: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  getEnv: () => ({ CRON_SECRET: 'cron-secret' }),
}));

vi.mock('@/lib/supabase/server', () => ({
  getServiceClient: vi.fn(),
}));

const supabase = {} as SupabaseClient<Database>;
const deps = {
  listExpired: vi.fn(),
  removeFile: vi.fn(),
  deleteRow: vi.fn(),
  listBucketObjects: vi.fn(),
  findExistingDocumentIds: vi.fn(),
  deleteObject: vi.fn(),
  deleteOldRateLimits: vi.fn(),
  cleanupOrphanSessions: vi.fn(),
};

function request(authorization?: string) {
  return new NextRequest('http://localhost:3000/api/cron/cleanup', {
    headers: authorization ? { authorization } : {},
  });
}

beforeEach(() => {
  vi.mocked(cleanupExpiredDocuments).mockReset();
  vi.mocked(createSupabaseCleanupDeps).mockReset();
  vi.mocked(getServiceClient).mockReset();

  vi.mocked(getServiceClient).mockReturnValue(supabase);
  vi.mocked(createSupabaseCleanupDeps).mockReturnValue(deps);
  vi.mocked(cleanupExpiredDocuments).mockResolvedValue({
    deleted: 2,
    failed: 1,
    orphansDeleted: 3,
  });
});

describe('GET /api/cron/cleanup', () => {
  it('returns 401 when the Authorization header is missing', async () => {
    const response = await GET(request());

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'FORBIDDEN' },
    });
    expect(cleanupExpiredDocuments).not.toHaveBeenCalled();
  });

  it('returns 401 when the bearer token is wrong', async () => {
    const response = await GET(request('Bearer not-the-secret'));

    expect(response.status).toBe(401);
    expect(cleanupExpiredDocuments).not.toHaveBeenCalled();
  });

  it('runs cleanup and returns the counts when the secret matches', async () => {
    const response = await GET(request('Bearer cron-secret'));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      deleted: 2,
      failed: 1,
      orphansDeleted: 3,
    });
    expect(createSupabaseCleanupDeps).toHaveBeenCalledWith(supabase);
    expect(cleanupExpiredDocuments).toHaveBeenCalledWith(deps);
  });
});
