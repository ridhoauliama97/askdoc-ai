/**
 * Friendly Indonesian copy for chat failures. Raw server/technical details
 * are never shown to the user.
 */
export const CHAT_RATE_LIMITED_MESSAGE =
  'Terlalu banyak permintaan. Coba lagi sebentar lagi.';

export const CHAT_EXPIRED_MESSAGE = 'Dokumen sudah kedaluwarsa dan dihapus.';

export const CHAT_GENERIC_MESSAGE = 'Terjadi kesalahan. Coba lagi.';

export const CHAT_HISTORY_ERROR_MESSAGE =
  'Gagal memuat riwayat percakapan. Coba lagi.';

export type ChatErrorKind = 'rate-limited' | 'expired' | 'generic';

/**
 * Classifies an unknown chat error into a friendly bucket. Works with AI
 * SDK `APICallError` (`statusCode`/`responseBody`), plain `Error`, and
 * HTTP-ish `{ status }` shapes. Nothing is thrown on malformed input.
 */
export function classifyChatError(error: unknown): {
  kind: ChatErrorKind;
  message: string;
} {
  const statusCode = readStatusCode(error);
  const errorCode = readErrorCode(error);

  if (statusCode === 410 || errorCode === 'DOC_EXPIRED') {
    return { kind: 'expired', message: CHAT_EXPIRED_MESSAGE };
  }

  if (statusCode === 429) {
    return { kind: 'rate-limited', message: CHAT_RATE_LIMITED_MESSAGE };
  }

  return { kind: 'generic', message: CHAT_GENERIC_MESSAGE };
}

function readStatusCode(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }

  const record = error as { statusCode?: unknown; status?: unknown };
  const raw = record.statusCode ?? record.status;

  return typeof raw === 'number' ? raw : null;
}

function readErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }

  const direct = (error as { code?: unknown }).code;

  if (typeof direct === 'string') {
    return direct;
  }

  // AI SDK `APICallError.message` / `responseBody` hold the raw response
  // body; our API responds with `{ error: { code, message } }`.
  const body =
    (error as { responseBody?: unknown }).responseBody ??
    (error as { message?: unknown }).message;

  if (typeof body !== 'string') {
    return null;
  }

  try {
    const parsed = JSON.parse(body) as { error?: { code?: unknown } };
    return typeof parsed.error?.code === 'string' ? parsed.error.code : null;
  } catch {
    return null;
  }
}
