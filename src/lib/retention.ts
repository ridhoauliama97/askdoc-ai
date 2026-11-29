import { formatTimeLeft } from '@/lib/format';

/** Countdown becomes prominent and sidebar polling starts under this window. */
export const EXPIRY_WARNING_MS = 6 * 60 * 60 * 1_000;

export type ExpiryState = {
  expired: boolean;
  expiringSoon: boolean;
  /** Formatted remaining time, or null when the expiry is unknown/invalid. */
  timeLeft: string | null;
};

/** Rendered before the client clock is available (prerender/hydration). */
export const UNKNOWN_EXPIRY: ExpiryState = {
  expired: false,
  expiringSoon: false,
  timeLeft: null,
};

export function getExpiryState(
  expiresAt: string | Date | null | undefined,
  now: Date = new Date(),
): ExpiryState {
  if (!expiresAt) {
    return { expired: false, expiringSoon: false, timeLeft: null };
  }

  const target = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  const remainingMs = target.getTime() - now.getTime();

  if (!Number.isFinite(remainingMs)) {
    return { expired: false, expiringSoon: false, timeLeft: null };
  }

  if (remainingMs <= 0) {
    return {
      expired: true,
      expiringSoon: false,
      timeLeft: formatTimeLeft(expiresAt, now),
    };
  }

  return {
    expired: false,
    expiringSoon: remainingMs <= EXPIRY_WARNING_MS,
    timeLeft: formatTimeLeft(expiresAt, now),
  };
}

export function isDocumentExpired(
  expiresAt: string | Date | null | undefined,
  now: Date = new Date(),
): boolean {
  return getExpiryState(expiresAt, now).expired;
}

export function isDocumentExpiringSoon(
  expiresAt: string | Date | null | undefined,
  now: Date = new Date(),
): boolean {
  return getExpiryState(expiresAt, now).expiringSoon;
}
