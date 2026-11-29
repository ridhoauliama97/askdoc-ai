import { NextResponse } from 'next/server';
import { ZodError } from 'zod';

export type ErrorCode =
  | 'FILE_TOO_LARGE'
  | 'PDF_TOO_MANY_PAGES'
  | 'PDF_TOO_MANY_CHUNKS'
  | 'PDF_NO_TEXT'
  | 'PDF_INVALID'
  | 'DOC_LIMIT_REACHED'
  | 'DOC_NOT_READY'
  | 'DOC_EXPIRED'
  | 'INGEST_BUSY'
  | 'SESSION_REQUIRED'
  | 'RATE_LIMITED'
  | 'GLOBAL_LIMIT_REACHED'
  | 'AI_RATE_LIMITED'
  | 'UPLOAD_NOT_FOUND'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'VALIDATION_ERROR'
  | 'INTERNAL_ERROR';

export const INTERNAL_ERROR_MESSAGE = 'Terjadi kesalahan pada server.';

export const ENV_CONFIG_ERROR_MESSAGE = 'Konfigurasi server tidak lengkap.';

export const SESSION_REQUIRED_MESSAGE = 'Sesi baru dibuat. Coba lagi.';

/**
 * Server configuration failure. The message may name the failing keys for
 * server logs, but `toErrorResponse` must only expose
 * `ENV_CONFIG_ERROR_MESSAGE` to clients.
 */
export class EnvConfigError extends Error {
  readonly keys: string[];

  constructor(keys: string[]) {
    super(
      keys.length > 0
        ? `Konfigurasi server tidak lengkap: ${keys.join(', ')}.`
        : ENV_CONFIG_ERROR_MESSAGE,
    );
    this.name = 'EnvConfigError';
    this.keys = keys;
  }
}

export const AI_RATE_LIMITED_MESSAGE =
  'Layanan AI sedang sibuk. Coba lagi sebentar lagi.';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly retryAfter?: number;

  constructor(
    code: ErrorCode,
    status: number,
    message: string,
    retryAfter?: number,
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

type ErrorBody = {
  error: {
    code: ErrorCode;
    message: string;
    retryAfter?: number;
  };
};

function errorBody(
  code: ErrorCode,
  message: string,
  retryAfter?: number,
): ErrorBody {
  return {
    error:
      retryAfter === undefined
        ? { code, message }
        : { code, message, retryAfter },
  };
}

export function toErrorResponse(error: unknown): NextResponse {
  if (error instanceof AppError) {
    const response = NextResponse.json(
      errorBody(error.code, error.message, error.retryAfter),
      { status: error.status },
    );

    if (error.retryAfter !== undefined) {
      response.headers.set('Retry-After', String(error.retryAfter));
    }

    return response;
  }

  if (error instanceof EnvConfigError) {
    // Missing server configuration is our fault, not a bad request. Never
    // echo the failing key names back to the caller.
    return NextResponse.json(
      errorBody('INTERNAL_ERROR', ENV_CONFIG_ERROR_MESSAGE),
      { status: 500 },
    );
  }

  if (error instanceof ZodError) {
    return NextResponse.json(
      errorBody('VALIDATION_ERROR', 'Data permintaan tidak valid.'),
      { status: 400 },
    );
  }

  return NextResponse.json(
    errorBody('INTERNAL_ERROR', INTERNAL_ERROR_MESSAGE),
    { status: 500 },
  );
}
