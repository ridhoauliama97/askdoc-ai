import { NextResponse, type NextRequest } from 'next/server';
import {
  cleanupExpiredDocuments,
  createSupabaseCleanupDeps,
} from '@/lib/cleanup';
import { getEnv } from '@/lib/env';
import { AppError, toErrorResponse } from '@/lib/errors';
import { getServiceClient } from '@/lib/supabase/server';

const UNAUTHORIZED_MESSAGE = 'Tidak diizinkan.';

/**
 * Daily cleanup endpoint. Vercel Cron sends
 * `Authorization: Bearer <CRON_SECRET>` (design §17.2); the same header allows
 * manual runs while testing (design §17.2 step 6).
 */
export async function GET(request: NextRequest) {
  try {
    const authorization = request.headers.get('authorization');

    if (authorization !== `Bearer ${getEnv().CRON_SECRET}`) {
      throw new AppError('FORBIDDEN', 401, UNAUTHORIZED_MESSAGE);
    }

    const result = await cleanupExpiredDocuments(
      createSupabaseCleanupDeps(getServiceClient()),
    );

    return NextResponse.json(result);
  } catch (error) {
    return toErrorResponse(error);
  }
}
