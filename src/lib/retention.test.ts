import { describe, expect, it } from 'vitest';
import {
  EXPIRY_WARNING_MS,
  getExpiryState,
  isDocumentExpired,
  isDocumentExpiringSoon,
} from './retention';

const now = new Date('2026-11-22T10:00:00.000Z');

function fromNow(ms: number): string {
  return new Date(now.getTime() + ms).toISOString();
}

describe('retention', () => {
  it('marks a past expiry as expired', () => {
    expect(isDocumentExpired(fromNow(-1), now)).toBe(true);
    expect(getExpiryState(fromNow(-1), now)).toEqual({
      expired: true,
      expiringSoon: false,
      timeLeft: 'Kedaluwarsa',
    });
  });

  it('marks six hours or less as expiring soon', () => {
    expect(isDocumentExpiringSoon(fromNow(EXPIRY_WARNING_MS), now)).toBe(true);
    expect(isDocumentExpiringSoon(fromNow(EXPIRY_WARNING_MS - 1), now)).toBe(
      true,
    );
  });

  it('does not mark more than six hours as expiring soon', () => {
    expect(isDocumentExpiringSoon(fromNow(EXPIRY_WARNING_MS + 1), now)).toBe(
      false,
    );
    expect(isDocumentExpiringSoon(fromNow(12 * 60 * 60 * 1_000), now)).toBe(
      false,
    );
  });

  it('treats a missing or invalid expiry as unknown, not expired', () => {
    expect(getExpiryState(null, now)).toEqual({
      expired: false,
      expiringSoon: false,
      timeLeft: null,
    });
    expect(getExpiryState('not-a-date', now)).toEqual({
      expired: false,
      expiringSoon: false,
      timeLeft: null,
    });
  });
});
