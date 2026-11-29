'use client';

import { useEffect, useState } from 'react';
import { useNow } from '@/hooks/use-now';
import {
  getExpiryState,
  UNKNOWN_EXPIRY,
  type ExpiryState,
} from '@/lib/retention';

const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * Keeps an expiry countdown current and flips to `expired` exactly when the
 * deadline passes, even when no list refresh happens in between.
 */
export function useExpiryState(
  expiresAt: string | Date | null | undefined,
): ExpiryState {
  const nowMs = useNow();
  const expiresAtKey =
    expiresAt instanceof Date ? expiresAt.toISOString() : (expiresAt ?? null);
  const [expiredAt, setExpiredAt] = useState<string | null>(null);

  useEffect(() => {
    if (!expiresAtKey) {
      return;
    }

    const remainingMs = new Date(expiresAtKey).getTime() - Date.now();

    if (
      !Number.isFinite(remainingMs) ||
      remainingMs <= 0 ||
      remainingMs + 20 > MAX_TIMEOUT_MS
    ) {
      return;
    }

    const timeoutId = setTimeout(
      () => setExpiredAt(expiresAtKey),
      remainingMs + 20,
    );

    return () => clearTimeout(timeoutId);
  }, [expiresAtKey]);

  if (expiredAt !== null && expiredAt === expiresAtKey) {
    return { expired: true, expiringSoon: false, timeLeft: 'Kedaluwarsa' };
  }

  if (nowMs === 0) {
    return UNKNOWN_EXPIRY;
  }

  return getExpiryState(expiresAtKey, new Date(nowMs));
}
