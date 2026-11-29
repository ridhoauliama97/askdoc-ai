/**
 * Friendly Indonesian copy for chat failures. Raw server/technical details
 * are never shown to the user.
 */
export const CHAT_RATE_LIMITED_MESSAGE =
  'Terlalu banyak permintaan. Coba lagi sebentar lagi.';

/** Must match `AI_RATE_LIMITED_MESSAGE` in `@/lib/errors`. */
export const CHAT_AI_BUSY_MESSAGE =
  'Layanan AI sedang sibuk. Coba lagi sebentar lagi.';

export const CHAT_GLOBAL_LIMIT_MESSAGE =
  'Kuota demo hari ini sudah habis. Silakan kembali besok ya.';

export const CHAT_NOT_READY_MESSAGE = 'Dokumen masih diproses.';

export const CHAT_EXPIRED_MESSAGE = 'Dokumen sudah kedaluwarsa dan dihapus.';

export const CHAT_FORBIDDEN_MESSAGE = 'Permintaan tidak diizinkan.';

export const CHAT_GENERIC_MESSAGE = 'Terjadi kesalahan. Coba lagi.';

export const CHAT_HISTORY_ERROR_MESSAGE =
  'Gagal memuat riwayat percakapan. Coba lagi.';

export type ChatErrorKind =
  | 'rate-limited'
  | 'busy'
  | 'quota'
  | 'not-ready'
  | 'expired'
  | 'forbidden'
  | 'generic';

type ErrorPayload = {
  code: string | null;
  message: string | null;
  retryAfter: number | null;
};

const EMPTY_PAYLOAD: ErrorPayload = {
  code: null,
  message: null,
  retryAfter: null,
};

/**
 * Classifies an unknown chat error into a friendly bucket. Works with AI
 * SDK `APICallError` (`statusCode`/`responseBody`/`retryAfter`), plain
 * `Error`, SSE error text, and HTTP-ish `{ status }` shapes. Nothing is
 * thrown on malformed input.
 */
export function classifyChatError(error: unknown): {
  kind: ChatErrorKind;
  message: string;
} {
  const statusCode = readStatusCode(error);
  const { code, message, retryAfter } = readErrorPayload(error);

  if (statusCode === 410 || code === 'DOC_EXPIRED') {
    return { kind: 'expired', message: CHAT_EXPIRED_MESSAGE };
  }

  if (code === 'GLOBAL_LIMIT_REACHED') {
    return { kind: 'quota', message: CHAT_GLOBAL_LIMIT_MESSAGE };
  }

  if (code === 'AI_RATE_LIMITED') {
    return { kind: 'busy', message: aiBusyMessage(retryAfter) };
  }

  if (code === 'RATE_LIMITED') {
    return {
      kind: 'rate-limited',
      message: rateLimitedMessage(retryAfter),
    };
  }

  if (code === 'DOC_NOT_READY') {
    return { kind: 'not-ready', message: CHAT_NOT_READY_MESSAGE };
  }

  if (code === 'FORBIDDEN' || statusCode === 403) {
    return { kind: 'forbidden', message: CHAT_FORBIDDEN_MESSAGE };
  }

  // Mid-stream failures arrive as an SSE error part whose text is the
  // server's friendly message (no JSON, no HTTP code). Keep it instead of
  // collapsing it to the generic copy.
  if (message === CHAT_AI_BUSY_MESSAGE) {
    return { kind: 'busy', message: CHAT_AI_BUSY_MESSAGE };
  }

  if (statusCode === 429) {
    return { kind: 'rate-limited', message: rateLimitedMessage(retryAfter) };
  }

  return { kind: 'generic', message: CHAT_GENERIC_MESSAGE };
}

function rateLimitedMessage(retryAfter: number | null): string {
  return retryAfter === null
    ? CHAT_RATE_LIMITED_MESSAGE
    : `Terlalu banyak permintaan. Coba lagi dalam ${retryAfter} detik.`;
}

function aiBusyMessage(retryAfter: number | null): string {
  return retryAfter === null
    ? CHAT_AI_BUSY_MESSAGE
    : `Layanan AI sedang sibuk. Coba lagi dalam ${retryAfter} detik.`;
}

function readStatusCode(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }

  const record = error as { statusCode?: unknown; status?: unknown };
  const raw = record.statusCode ?? record.status;

  return typeof raw === 'number' ? raw : null;
}

function readErrorPayload(error: unknown): ErrorPayload {
  if (typeof error !== 'object' || error === null) {
    return EMPTY_PAYLOAD;
  }

  const record = error as {
    code?: unknown;
    responseBody?: unknown;
    message?: unknown;
    retryAfter?: unknown;
  };

  let code = typeof record.code === 'string' ? record.code : null;
  let message: string | null = null;
  let retryAfter = toRetryAfter(record.retryAfter);

  // AI SDK `APICallError.responseBody` holds the raw response body; our API
  // responds with `{ error: { code, message, retryAfter } }`.
  const body = record.responseBody ?? record.message;

  if (typeof body === 'string') {
    const trimmed = body.trim();
    const parsed = parseJsonObject(trimmed);

    if (parsed) {
      const errorBody = parsed.error;

      if (isRecord(errorBody)) {
        if (typeof errorBody.code === 'string') {
          code = errorBody.code;
        }

        if (typeof errorBody.message === 'string') {
          message = errorBody.message;
        }

        retryAfter ??= toRetryAfter(errorBody.retryAfter);
      }
    } else if (trimmed.length > 0) {
      message = trimmed;
    }
  }

  return { code, message, retryAfter };
}

function parseJsonObject(value: string): Record<string, unknown> | null {
  if (!value.startsWith('{')) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(value);

    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toRetryAfter(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }

  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);

    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }

  return null;
}
