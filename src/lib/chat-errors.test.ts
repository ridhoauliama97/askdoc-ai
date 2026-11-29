import { describe, expect, it } from 'vitest';
import {
  CHAT_AI_BUSY_MESSAGE,
  CHAT_EXPIRED_MESSAGE,
  CHAT_FORBIDDEN_MESSAGE,
  CHAT_GENERIC_MESSAGE,
  CHAT_GLOBAL_LIMIT_MESSAGE,
  CHAT_NOT_READY_MESSAGE,
  CHAT_RATE_LIMITED_MESSAGE,
  classifyChatError,
} from './chat-errors';

function apiError(status: number, body: unknown) {
  return {
    statusCode: status,
    responseBody: JSON.stringify(body),
  };
}

describe('classifyChatError', () => {
  it('maps GLOBAL_LIMIT_REACHED to the demo quota copy', () => {
    expect(
      classifyChatError(
        apiError(429, {
          error: {
            code: 'GLOBAL_LIMIT_REACHED',
            message: 'Kuota demo hari ini sudah habis.',
          },
        }),
      ),
    ).toEqual({ kind: 'quota', message: CHAT_GLOBAL_LIMIT_MESSAGE });
  });

  it('maps AI_RATE_LIMITED to the AI-busy copy with retryAfter', () => {
    expect(
      classifyChatError(
        apiError(429, {
          error: {
            code: 'AI_RATE_LIMITED',
            message: 'Layanan AI sedang sibuk.',
            retryAfter: 12,
          },
        }),
      ),
    ).toEqual({
      kind: 'busy',
      message: 'Layanan AI sedang sibuk. Coba lagi dalam 12 detik.',
    });
  });

  it('uses the base AI-busy copy without retryAfter', () => {
    expect(
      classifyChatError(
        apiError(429, { error: { code: 'AI_RATE_LIMITED' } }),
      ),
    ).toEqual({ kind: 'busy', message: CHAT_AI_BUSY_MESSAGE });
  });

  it('maps RATE_LIMITED to the rate-limit copy with retryAfter', () => {
    expect(
      classifyChatError(
        apiError(429, {
          error: {
            code: 'RATE_LIMITED',
            message: 'Terlalu banyak permintaan.',
            retryAfter: 30,
          },
        }),
      ),
    ).toEqual({
      kind: 'rate-limited',
      message: 'Terlalu banyak permintaan. Coba lagi dalam 30 detik.',
    });
  });

  it('uses the base rate-limit copy without retryAfter', () => {
    expect(
      classifyChatError(apiError(429, { error: { code: 'RATE_LIMITED' } })),
    ).toEqual({ kind: 'rate-limited', message: CHAT_RATE_LIMITED_MESSAGE });
  });

  it('maps DOC_NOT_READY to the chat processing copy', () => {
    expect(
      classifyChatError(
        apiError(409, {
          error: { code: 'DOC_NOT_READY', message: 'Dokumen masih diproses.' },
        }),
      ),
    ).toEqual({ kind: 'not-ready', message: CHAT_NOT_READY_MESSAGE });
  });

  it('maps DOC_EXPIRED to the expired copy', () => {
    expect(
      classifyChatError(
        apiError(410, {
          error: { code: 'DOC_EXPIRED', message: 'Dokumen kedaluwarsa.' },
        }),
      ),
    ).toEqual({ kind: 'expired', message: CHAT_EXPIRED_MESSAGE });
  });

  it('maps FORBIDDEN to the forbidden copy', () => {
    expect(
      classifyChatError(
        apiError(403, {
          error: { code: 'FORBIDDEN', message: 'Permintaan tidak diizinkan.' },
        }),
      ),
    ).toEqual({ kind: 'forbidden', message: CHAT_FORBIDDEN_MESSAGE });
  });

  it('keeps the generic rate-limit copy for an unknown 429', () => {
    expect(
      classifyChatError(
        apiError(429, {
          error: { code: 'SOMETHING_NEW', message: 'Rate limited.' },
        }),
      ),
    ).toEqual({ kind: 'rate-limited', message: CHAT_RATE_LIMITED_MESSAGE });
  });

  it('keeps the server AI-busy text from an SSE error part', () => {
    expect(classifyChatError(new Error(CHAT_AI_BUSY_MESSAGE))).toEqual({
      kind: 'busy',
      message: CHAT_AI_BUSY_MESSAGE,
    });
  });

  it('reads direct status, code, and retryAfter fields', () => {
    expect(
      classifyChatError({
        status: 429,
        code: 'AI_RATE_LIMITED',
        retryAfter: 7,
      }),
    ).toEqual({
      kind: 'busy',
      message: 'Layanan AI sedang sibuk. Coba lagi dalam 7 detik.',
    });
  });

  it('falls back to the generic copy for malformed or unknown errors', () => {
    expect(classifyChatError(new Error('internal detail'))).toEqual({
      kind: 'generic',
      message: CHAT_GENERIC_MESSAGE,
    });
    expect(
      classifyChatError({ statusCode: 500, responseBody: '{not-json' }),
    ).toEqual({ kind: 'generic', message: CHAT_GENERIC_MESSAGE });
    expect(classifyChatError(null)).toEqual({
      kind: 'generic',
      message: CHAT_GENERIC_MESSAGE,
    });
  });
});
