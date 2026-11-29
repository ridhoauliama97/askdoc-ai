// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { createGoogle } from '@ai-sdk/google';
import { streamText, toUIMessageStream } from 'ai';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/chat/route';
import { SYSTEM_PROMPT, SUMMARY_INSTRUCTION } from '@/lib/chat';
import type { Database } from '@/lib/database.types';
import { AppError } from '@/lib/errors';
import { enforceGlobalQuota, enforceRateLimit } from '@/lib/rate-limit';
import {
  getSmallDocumentChunks,
  getSummaryChunks,
  retrieveChunks,
} from '@/lib/retrieval';
import { readSessionId } from '@/lib/session';
import { getServiceClient } from '@/lib/supabase/server';
import type { DocumentRow, RagSource } from '@/lib/types';

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>();

  return {
    ...actual,
    streamText: vi.fn(),
    toUIMessageStream: vi.fn(),
  };
});

vi.mock('@ai-sdk/google', () => ({
  createGoogle: vi.fn(() => {
    const model = { name: 'test-chat-model' };

    return vi.fn(() => model);
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  getServiceClient: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  getEnv: () => ({
    MATCH_COUNT: 5,
    MATCH_THRESHOLD: 0.35,
    CHAT_HISTORY_MESSAGES: 6,
    GLOBAL_DAILY_CHATS: 300,
    RATE_LIMIT_SALT: 'test-salt',
    GEMINI_API_KEY: 'test-api-key',
    GEMINI_CHAT_MODEL: 'gemini-3.5-flash-lite',
  }),
}));

vi.mock('@/lib/rate-limit', () => ({
  getClientIp: vi.fn(() => '203.0.113.9'),
  hashIp: vi.fn(() => 'ip-hash'),
  enforceRateLimit: vi.fn(),
  enforceGlobalQuota: vi.fn(),
}));

vi.mock('@/lib/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/session')>();

  return {
    ...actual,
    readSessionId: vi.fn(),
  };
});

vi.mock('@/lib/retrieval', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/retrieval')>();

  return {
    ...actual,
    retrieveChunks: vi.fn(),
    getSummaryChunks: vi.fn(),
    getSmallDocumentChunks: vi.fn(),
  };
});

const SESSION_ID = '2f1c9b6e-3a4d-4f5e-8a7b-1c2d3e4f5a6b';
const DOCUMENT_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ANSWER_TEXT = 'Lima hari kerja [Halaman 4].';
const NOT_FOUND_ANSWER =
  'Maaf, informasi itu tidak ditemukan dalam dokumen ini.';
const QUESTION = 'Berapa hari cuti menikah?';

const CHUNKS = [
  {
    chunkId: 41,
    page: 4,
    content: 'Pasal 4: cuti menikah diberikan lima hari kerja.',
    similarity: 0.81,
  },
];

const LONG_CONTENT = 'a'.repeat(310) + 'AKHIR';
const LONG_CHUNK = {
  chunkId: 42,
  page: 5,
  content: LONG_CONTENT,
  similarity: 0.9,
};

type QueryResult = {
  data?: unknown;
  error?: { message: string } | null;
  count?: number | null;
};

type QueryBuilder = {
  select: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
  neq: ReturnType<typeof vi.fn>;
  gt: ReturnType<typeof vi.fn>;
  not: ReturnType<typeof vi.fn>;
  order: ReturnType<typeof vi.fn>;
  insert: ReturnType<typeof vi.fn>;
  maybeSingle: ReturnType<typeof vi.fn>;
  then: ReturnType<typeof vi.fn>;
};

function queryBuilder(result: QueryResult): QueryBuilder {
  const builder = {} as QueryBuilder;

  for (const method of ['select', 'eq', 'neq', 'gt', 'not', 'order'] as const) {
    builder[method] = vi.fn(() => builder);
  }

  builder.insert = vi.fn(() => Promise.resolve(result));
  builder.maybeSingle = vi.fn(() => Promise.resolve(result));
  builder.then = vi.fn(
    (
      onFulfilled?: (value: QueryResult) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => Promise.resolve(result).then(onFulfilled, onRejected),
  );

  return builder;
}

function createSupabaseMock(results: QueryResult[]) {
  const questions: QueryBuilder[] = [];
  const queue = [...results];
  const from = vi.fn(() => {
    const builder = queryBuilder(queue.shift() ?? { data: null, error: null });
    questions.push(builder);
    return builder;
  });

  return {
    client: { from } as unknown as SupabaseClient<Database>,
    from,
    questions,
  };
}

function documentRow(overrides: Partial<DocumentRow> = {}): DocumentRow {
  return {
    id: DOCUMENT_ID,
    session_id: SESSION_ID,
    file_name: 'Peraturan Perusahaan.pdf',
    file_size: 1_024,
    page_count: 12,
    chunk_count: 42,
    status: 'ready',
    error_code: null,
    error_message: null,
    storage_path: `${SESSION_ID}/${DOCUMENT_ID}.pdf`,
    ingest_lock_until: null,
    created_at: '2026-11-22T11:00:00Z',
    updated_at: '2026-11-22T11:00:00Z',
    expires_at: '2026-11-23T11:00:00Z',
    ...overrides,
  };
}

function chatRequest(body: Record<string, unknown> = {}) {
  return new NextRequest('http://localhost:3000/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      documentId: DOCUMENT_ID,
      messages: [
        {
          id: 'm1',
          role: 'user',
          parts: [{ type: 'text', text: QUESTION }],
        },
      ],
      ...body,
    }),
  });
}

function chunkStream(chunks: unknown[]) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

function modelChunks(): unknown[] {
  return [
    { type: 'text-start', id: 't1' },
    { type: 'text-delta', id: 't1', delta: ANSWER_TEXT },
    { type: 'text-end', id: 't1' },
    { type: 'finish', finishReason: 'stop' },
  ];
}

type SseChunk = { type: string } & Record<string, unknown>;

async function readSseChunks(response: Response): Promise<SseChunk[]> {
  const body = await response.text();

  return body
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => line.slice('data: '.length))
    .filter((payload) => payload !== '[DONE]')
    .map((payload) => JSON.parse(payload) as SseChunk);
}

function pageChunks(pages: number[]) {
  return pages.map((page, index) => ({
    chunkId: 100 + index,
    page,
    content: `Konten halaman ${page}.`,
    similarity: 0.9,
  }));
}

function modelTextStreamParts(deltas: string[]): unknown[] {
  return [
    { type: 'text-start', id: 't1' },
    ...deltas.map((text) => ({ type: 'text-delta', id: 't1', text })),
    { type: 'text-end', id: 't1' },
    { type: 'finish', finishReason: 'stop' },
  ];
}

/** Runs POST with the real `toUIMessageStream` and a scripted model stream. */
async function runWithModelDeltas(deltas: string[], pages: number[]) {
  vi.mocked(retrieveChunks).mockResolvedValue(pageChunks(pages));
  const actual = await vi.importActual<typeof import('ai')>('ai');
  vi.mocked(toUIMessageStream).mockImplementation(actual.toUIMessageStream);
  vi.mocked(streamText).mockReturnValue({
    stream: chunkStream(modelTextStreamParts(deltas)),
  } as never);
  const supabase = createSupabaseMock([
    { data: documentRow(), error: null },
    { data: null, error: null },
  ]);
  vi.mocked(getServiceClient).mockReturnValue(supabase.client);
  vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

  const response = await POST(chatRequest());
  const sse = await readSseChunks(response);
  const streamedText = sse
    .filter((chunk) => chunk.type === 'text-delta')
    .map((chunk) => chunk.delta as string)
    .join('');

  return { sse, streamedText, supabase };
}

function insertedRows(supabase: ReturnType<typeof createSupabaseMock>) {
  const insert = supabase.questions[1]?.insert;

  return insert?.mock.calls[0]?.[0] as Array<{
    id: string;
    document_id: string;
    session_id: string;
    role: string;
    content: string;
    sources: RagSource[];
  }>;
}

beforeEach(() => {
  vi.mocked(getServiceClient).mockReset();
  vi.mocked(readSessionId).mockReset();
  vi.mocked(enforceRateLimit).mockReset().mockResolvedValue(undefined);
  vi.mocked(enforceGlobalQuota).mockReset().mockResolvedValue(undefined);
  vi.mocked(retrieveChunks).mockReset().mockResolvedValue(CHUNKS);
  vi.mocked(getSummaryChunks).mockReset().mockResolvedValue(CHUNKS);
  vi.mocked(getSmallDocumentChunks).mockReset().mockResolvedValue(null);
  vi.mocked(streamText).mockReset().mockReturnValue({
    stream: new ReadableStream(),
  } as never);
  vi.mocked(toUIMessageStream)
    .mockReset()
    .mockReturnValue(chunkStream(modelChunks()) as never);
  vi.mocked(createGoogle).mockClear();
});

describe('POST /api/chat', () => {
  it('streams a data-sources part before the text stream and persists both messages', async () => {
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
      { data: null, error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await POST(chatRequest());

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream');

    const chunks = await readSseChunks(response);
    const startIndex = chunks.findIndex((chunk) => chunk.type === 'start');
    const sourcesIndex = chunks.findIndex(
      (chunk) => chunk.type === 'data-sources',
    );
    const textStartIndex = chunks.findIndex(
      (chunk) => chunk.type === 'text-start',
    );

    expect(startIndex).toBeGreaterThanOrEqual(0);
    expect(sourcesIndex).toBeGreaterThan(startIndex);
    expect(textStartIndex).toBeGreaterThan(sourcesIndex);
    expect(chunks[sourcesIndex]).toEqual({
      type: 'data-sources',
      id: 'sources',
      data: [
        {
          chunkId: 41,
          page: 4,
          excerpt: 'Pasal 4: cuti menikah diberikan lima hari kerja.',
          similarity: 0.81,
        },
      ],
    });

    const text = chunks
      .filter((chunk) => chunk.type === 'text-delta')
      .map((chunk) => chunk.delta as string)
      .join('');
    expect(text).toBe(ANSWER_TEXT);

    const rows = insertedRows(supabase);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      document_id: DOCUMENT_ID,
      session_id: SESSION_ID,
      role: 'user',
      content: QUESTION,
      sources: [],
    });
    expect(rows[1]).toMatchObject({
      document_id: DOCUMENT_ID,
      session_id: SESSION_ID,
      role: 'assistant',
      content: ANSWER_TEXT,
      sources: [
        {
          chunkId: 41,
          page: 4,
          excerpt: 'Pasal 4: cuti menikah diberikan lima hari kerja.',
          similarity: 0.81,
        },
      ],
    });
    expect(rows[0].id).toMatch(UUID_PATTERN);
    expect(rows[1].id).toMatch(UUID_PATTERN);
    expect(rows[0].id).not.toBe(rows[1].id);
    expect(supabase.questions[0].gt).toHaveBeenCalledWith(
      'expires_at',
      expect.any(String),
    );
  });

  it('calls streamText with the grounded instructions and full chunk content', async () => {
    vi.mocked(retrieveChunks).mockResolvedValue([LONG_CHUNK]);
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
      { data: null, error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    await POST(chatRequest()).then((response) => response.text());

    expect(retrieveChunks).toHaveBeenCalledWith(supabase.client, {
      documentId: DOCUMENT_ID,
      query: QUESTION,
      matchCount: 5,
      threshold: 0.35,
    });
    expect(streamText).toHaveBeenCalledTimes(1);

    const [args] = vi.mocked(streamText).mock.calls[0];
    expect(args.model).toEqual({ name: 'test-chat-model' });
    expect(args.instructions).toBe(
      SYSTEM_PROMPT +
        '\n\n' +
        '<document name="Peraturan Perusahaan.pdf">\n' +
        `<page n="5">${LONG_CONTENT}</page>\n` +
        '</document>',
    );
    expect(args.messages).toEqual([{ role: 'user', content: QUESTION }]);
    expect(args.temperature).toBe(0.2);
    expect(args.maxOutputTokens).toBe(1024);
    expect(args.maxRetries).toBe(3);
    expect(args.providerOptions).toEqual({
      google: { thinkingConfig: { thinkingLevel: 'minimal' } },
    });

    expect(createGoogle).toHaveBeenCalledWith({ apiKey: 'test-api-key' });
    const modelFactory = vi.mocked(createGoogle).mock.results[0]?.value as (
      id: string,
    ) => unknown;
    expect(modelFactory).toBeTypeOf('function');
  });

  it('merges the model stream without a duplicate start or reasoning parts', async () => {
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
      { data: null, error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    await POST(chatRequest()).then((response) => response.text());

    expect(toUIMessageStream).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toUIMessageStream).mock.calls[0][0]).toMatchObject({
      sendStart: false,
      sendReasoning: false,
    });
    // The model stream is piped through the citation sanitizer before merging.
    expect(vi.mocked(toUIMessageStream).mock.calls[0][0].stream).toBeInstanceOf(
      ReadableStream,
    );
  });

  it('streams the canned answer without calling the model when retrieval is empty', async () => {
    vi.mocked(retrieveChunks).mockResolvedValue([]);
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
      { data: null, error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await POST(chatRequest());
    const chunks = await readSseChunks(response);

    expect(streamText).not.toHaveBeenCalled();
    expect(toUIMessageStream).not.toHaveBeenCalled();
    expect(chunks.some((chunk) => chunk.type === 'data-sources')).toBe(false);

    const text = chunks
      .filter((chunk) => chunk.type === 'text-delta')
      .map((chunk) => chunk.delta as string)
      .join('');
    expect(text).toBe(NOT_FOUND_ANSWER);

    const rows = insertedRows(supabase);
    expect(rows[1]).toMatchObject({
      role: 'assistant',
      content: NOT_FOUND_ANSWER,
      sources: [],
    });
  });

  describe('small document fast path', () => {
    const SMALL_QUESTION = 'Pengalaman kerja hanya 3 saja?';
    const SUMMARY_QUESTION = 'Apa sebenernya inti dari isi PDF tsb?';

    const SMALL_DOC_CHUNKS = [
      {
        chunkId: 101,
        page: 1,
        content: 'Profil kandidat fiktif.',
        similarity: 0,
      },
      {
        chunkId: 102,
        page: 2,
        content: 'Pengalaman kerja: tiga posisi.',
        similarity: 0,
      },
      {
        chunkId: 103,
        page: 3,
        content: 'Pendidikan: sarjana informatika.',
        similarity: 0,
      },
    ];

    it('answers a factual question from all chunks without embedding or threshold retrieval', async () => {
      vi.mocked(getSmallDocumentChunks).mockResolvedValue(SMALL_DOC_CHUNKS);
      const supabase = createSupabaseMock([
        { data: documentRow(), error: null },
        { data: null, error: null },
      ]);
      vi.mocked(getServiceClient).mockReturnValue(supabase.client);
      vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

      const response = await POST(
        chatRequest({
          messages: [
            {
              id: 'm1',
              role: 'user',
              parts: [{ type: 'text', text: SMALL_QUESTION }],
            },
          ],
        }),
      );
      const sse = await readSseChunks(response);

      expect(getSmallDocumentChunks).toHaveBeenCalledWith(
        supabase.client,
        DOCUMENT_ID,
        8,
      );
      expect(retrieveChunks).not.toHaveBeenCalled();
      expect(getSummaryChunks).not.toHaveBeenCalled();
      expect(streamText).toHaveBeenCalledTimes(1);

      const [args] = vi.mocked(streamText).mock.calls[0];
      expect(args.instructions).toContain(SYSTEM_PROMPT);
      expect(args.instructions).not.toContain(SUMMARY_INSTRUCTION);
      expect(args.instructions).toContain(
        '<page n="1">Profil kandidat fiktif.</page>',
      );
      expect(args.instructions).toContain(
        '<page n="2">Pengalaman kerja: tiga posisi.</page>',
      );
      expect(args.instructions).toContain(
        '<page n="3">Pendidikan: sarjana informatika.</page>',
      );

      const sourcesPart = sse.find((chunk) => chunk.type === 'data-sources');
      const data = sourcesPart?.data as RagSource[];
      expect(data.map((source) => source.page)).toEqual([1, 2, 3]);
      expect(data.every((source) => source.similarity === 0)).toBe(true);

      const text = sse
        .filter((chunk) => chunk.type === 'text-delta')
        .map((chunk) => chunk.delta as string)
        .join('');
      expect(text).toBe(ANSWER_TEXT);
    });

    it('passes the combined last two user messages to retrieval for a large document', async () => {
      vi.mocked(getSmallDocumentChunks).mockResolvedValue(null);
      const previousQuestion = 'Berapa lama pengalaman kerja yang diminta?';
      const supabase = createSupabaseMock([
        { data: documentRow(), error: null },
        { data: null, error: null },
      ]);
      vi.mocked(getServiceClient).mockReturnValue(supabase.client);
      vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

      await POST(
        chatRequest({
          messages: [
            {
              id: 'm1',
              role: 'user',
              parts: [{ type: 'text', text: previousQuestion }],
            },
            {
              id: 'm2',
              role: 'assistant',
              parts: [{ type: 'text', text: 'Lima tahun [Halaman 2].' }],
            },
            {
              id: 'm3',
              role: 'user',
              parts: [{ type: 'text', text: SMALL_QUESTION }],
            },
          ],
        }),
      ).then((response) => response.text());

      expect(getSmallDocumentChunks).toHaveBeenCalledWith(
        supabase.client,
        DOCUMENT_ID,
        8,
      );
      expect(retrieveChunks).toHaveBeenCalledWith(supabase.client, {
        documentId: DOCUMENT_ID,
        query: `${previousQuestion} ${SMALL_QUESTION}`,
        matchCount: 5,
        threshold: 0.35,
      });

      const rows = insertedRows(supabase);
      expect(rows[0]).toMatchObject({
        role: 'user',
        content: SMALL_QUESTION,
      });
    });

    it('uses the small document chunks for a summary without sampling', async () => {
      vi.mocked(getSmallDocumentChunks).mockResolvedValue(SMALL_DOC_CHUNKS);
      const supabase = createSupabaseMock([
        { data: documentRow(), error: null },
        { data: null, error: null },
      ]);
      vi.mocked(getServiceClient).mockReturnValue(supabase.client);
      vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

      await POST(
        chatRequest({
          messages: [
            {
              id: 'm1',
              role: 'user',
              parts: [{ type: 'text', text: SUMMARY_QUESTION }],
            },
          ],
        }),
      ).then((response) => response.text());

      expect(getSmallDocumentChunks).toHaveBeenCalledWith(
        supabase.client,
        DOCUMENT_ID,
        8,
      );
      expect(getSummaryChunks).not.toHaveBeenCalled();
      expect(retrieveChunks).not.toHaveBeenCalled();

      const [args] = vi.mocked(streamText).mock.calls[0];
      expect(args.instructions).toContain(SYSTEM_PROMPT);
      expect(args.instructions).toContain(SUMMARY_INSTRUCTION);
      expect(args.instructions).toContain(
        '<page n="2">Pengalaman kerja: tiga posisi.</page>',
      );
    });
  });

  describe('summary questions', () => {
    const SUMMARY_QUESTION = 'Apa sebenernya inti dari isi PDF tsb?';

    function summaryChunks(): ReturnType<typeof pageChunks> {
      return pageChunks(Array.from({ length: 12 }, (_, index) => index + 1)).map(
        (chunk) => ({ ...chunk, similarity: 0 }),
      );
    }

    function summaryRequest() {
      return chatRequest({
        messages: [
          {
            id: 'm1',
            role: 'user',
            parts: [{ type: 'text', text: SUMMARY_QUESTION }],
          },
        ],
      });
    }

    it('samples every page with the summary instruction for a large document', async () => {
      const chunks = summaryChunks();
      vi.mocked(getSmallDocumentChunks).mockResolvedValue(null);
      vi.mocked(getSummaryChunks).mockResolvedValue(chunks);
      const supabase = createSupabaseMock([
        { data: documentRow(), error: null },
        { data: null, error: null },
      ]);
      vi.mocked(getServiceClient).mockReturnValue(supabase.client);
      vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

      const response = await POST(summaryRequest());
      const sse = await readSseChunks(response);

      expect(getSmallDocumentChunks).toHaveBeenCalledWith(
        supabase.client,
        DOCUMENT_ID,
        8,
      );
      expect(getSummaryChunks).toHaveBeenCalledWith(
        supabase.client,
        DOCUMENT_ID,
        12,
      );
      expect(retrieveChunks).not.toHaveBeenCalled();
      expect(streamText).toHaveBeenCalledTimes(1);

      const [args] = vi.mocked(streamText).mock.calls[0];
      expect(args.instructions).toContain(SYSTEM_PROMPT);
      expect(args.instructions).toContain(SUMMARY_INSTRUCTION);
      expect(args.instructions).toContain(
        '<page n="1">Konten halaman 1.</page>',
      );
      expect(args.instructions).toContain(
        '<page n="12">Konten halaman 12.</page>',
      );
      expect(args.messages).toEqual([
        { role: 'user', content: SUMMARY_QUESTION },
      ]);

      const sourcesPart = sse.find((chunk) => chunk.type === 'data-sources');
      const data = sourcesPart?.data as RagSource[];
      expect(data.map((source) => source.page)).toEqual(
        Array.from({ length: 12 }, (_, index) => index + 1),
      );
      expect(data.every((source) => source.similarity === 0)).toBe(true);

      const text = sse
        .filter((chunk) => chunk.type === 'text-delta')
        .map((chunk) => chunk.delta as string)
        .join('');
      expect(text).toBe(ANSWER_TEXT);
      expect(text).not.toBe(NOT_FOUND_ANSWER);

      const rows = insertedRows(supabase);
      expect(rows[1]).toMatchObject({
        role: 'assistant',
        content: ANSWER_TEXT,
      });
      expect(rows[1].sources).toHaveLength(12);
    });

    it('streams the canned answer when a summary document has no chunks', async () => {
      vi.mocked(getSummaryChunks).mockResolvedValue([]);
      const supabase = createSupabaseMock([
        { data: documentRow(), error: null },
        { data: null, error: null },
      ]);
      vi.mocked(getServiceClient).mockReturnValue(supabase.client);
      vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

      const response = await POST(summaryRequest());
      const chunks = await readSseChunks(response);

      expect(getSummaryChunks).toHaveBeenCalledWith(
        supabase.client,
        DOCUMENT_ID,
        12,
      );
      expect(retrieveChunks).not.toHaveBeenCalled();
      expect(streamText).not.toHaveBeenCalled();
      expect(toUIMessageStream).not.toHaveBeenCalled();

      const text = chunks
        .filter((chunk) => chunk.type === 'text-delta')
        .map((chunk) => chunk.delta as string)
        .join('');
      expect(text).toBe(NOT_FOUND_ANSWER);

      const rows = insertedRows(supabase);
      expect(rows[1]).toMatchObject({
        role: 'assistant',
        content: NOT_FOUND_ANSWER,
        sources: [],
      });
    });

    it('keeps the factual threshold path for large non-summary documents', async () => {
      vi.mocked(getSmallDocumentChunks).mockResolvedValue(null);
      const supabase = createSupabaseMock([
        { data: documentRow(), error: null },
        { data: null, error: null },
      ]);
      vi.mocked(getServiceClient).mockReturnValue(supabase.client);
      vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

      await POST(chatRequest()).then((response) => response.text());

      expect(getSmallDocumentChunks).toHaveBeenCalledWith(
        supabase.client,
        DOCUMENT_ID,
        8,
      );
      expect(retrieveChunks).toHaveBeenCalledWith(supabase.client, {
        documentId: DOCUMENT_ID,
        query: QUESTION,
        matchCount: 5,
        threshold: 0.35,
      });
      expect(getSummaryChunks).not.toHaveBeenCalled();

      const [args] = vi.mocked(streamText).mock.calls[0];
      expect(args.instructions).toContain(SYSTEM_PROMPT);
      expect(args.instructions).not.toContain(SUMMARY_INSTRUCTION);
    });
  });

  it('persists nothing when the model stream fails', async () => {
    vi.mocked(toUIMessageStream).mockReturnValueOnce(
      new ReadableStream({
        start(controller) {
          controller.error(new Error('model stream failed'));
        },
      }) as never,
    );
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
      { data: null, error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await POST(chatRequest());
    const chunks = await readSseChunks(response);

    const errorChunk = chunks.find((chunk) => chunk.type === 'error');
    expect(errorChunk?.errorText).toBe(
      'Layanan AI sedang sibuk. Coba lagi sebentar lagi.',
    );
    expect(supabase.from).toHaveBeenCalledTimes(1);
  });

  it('persists nothing when the consumer cancels the stream mid-answer', async () => {
    vi.mocked(toUIMessageStream).mockReturnValueOnce(
      new ReadableStream({
        start(controller) {
          controller.enqueue({ type: 'text-start', id: 't1' });
          controller.enqueue({ type: 'text-delta', id: 't1', delta: 'sebagian' });
          // The stream never ends: the consumer aborts mid-answer.
        },
      }) as never,
    );
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
      { data: null, error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await POST(chatRequest());

    // Start the pipeline, then cancel: cancelling a never-started stream body
    // does not propagate in this environment, and the cancel propagation to
    // onEnd resolves asynchronously after reader.cancel() itself.
    const reader = response.body?.getReader();
    expect(reader).toBeDefined();
    await reader?.read();
    await reader?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(supabase.from).toHaveBeenCalledTimes(1);
  });

  it('persists nothing when the model stream aborts', async () => {
    vi.mocked(toUIMessageStream).mockReturnValueOnce(
      chunkStream([
        { type: 'text-start', id: 't1' },
        { type: 'text-delta', id: 't1', delta: 'sebagian' },
        { type: 'abort', reason: 'model aborted' },
      ]) as never,
    );
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
      { data: null, error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    await POST(chatRequest()).then((response) => response.text());

    expect(supabase.from).toHaveBeenCalledTimes(1);
  });

  it('enforces the per-IP chat rate limit and the global daily chat quota after ownership', async () => {
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
      { data: null, error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    await POST(chatRequest()).then((response) => response.text());

    expect(enforceRateLimit).toHaveBeenCalledWith(
      supabase.client,
      'chat:ip-hash',
      12,
      60,
    );
    expect(enforceGlobalQuota).toHaveBeenCalledWith(
      supabase.client,
      'chat',
      300,
    );
  });

  it('returns 429 RATE_LIMITED without retrieving when the per-IP limit is exhausted', async () => {
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);
    vi.mocked(enforceRateLimit).mockRejectedValue(
      new AppError(
        'RATE_LIMITED',
        429,
        'Terlalu banyak permintaan. Coba lagi dalam 30 detik.',
        30,
      ),
    );

    const response = await POST(chatRequest());

    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'RATE_LIMITED', retryAfter: 30 },
    });
    expect(supabase.from).toHaveBeenCalledTimes(1);
    expect(enforceGlobalQuota).not.toHaveBeenCalled();
    expect(retrieveChunks).not.toHaveBeenCalled();
  });

  it('returns 429 GLOBAL_LIMIT_REACHED without retrieving when the daily quota is exhausted', async () => {
    const supabase = createSupabaseMock([
      { data: documentRow(), error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);
    vi.mocked(enforceGlobalQuota).mockRejectedValue(
      new AppError(
        'GLOBAL_LIMIT_REACHED',
        429,
        'Kuota demo hari ini sudah habis. Silakan kembali besok ya.',
        3_600,
      ),
    );

    const response = await POST(chatRequest());

    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'GLOBAL_LIMIT_REACHED', retryAfter: 3_600 },
    });
    expect(supabase.from).toHaveBeenCalledTimes(1);
    expect(retrieveChunks).not.toHaveBeenCalled();
  });

  it('returns 404 when there is no session cookie before touching rate limits', async () => {
    vi.mocked(readSessionId).mockReturnValue(null);

    const response = await POST(chatRequest());

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'NOT_FOUND', message: 'Dokumen tidak ditemukan.' },
    });
    expect(getServiceClient).not.toHaveBeenCalled();
    expect(enforceRateLimit).not.toHaveBeenCalled();
    expect(enforceGlobalQuota).not.toHaveBeenCalled();
  });

  it('returns 404 for a missing or foreign document without consuming quotas', async () => {
    const supabase = createSupabaseMock([
      { data: null, error: null },
      { data: null, error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await POST(chatRequest());

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'NOT_FOUND' },
    });
    expect(supabase.from).toHaveBeenCalledTimes(2);
    expect(supabase.questions[1].gt).not.toHaveBeenCalled();
    expect(enforceRateLimit).not.toHaveBeenCalled();
    expect(enforceGlobalQuota).not.toHaveBeenCalled();
    expect(retrieveChunks).not.toHaveBeenCalled();
    expect(streamText).not.toHaveBeenCalled();
  });

  it('returns 410 DOC_EXPIRED for an expired document owned by the session without consuming quotas', async () => {
    const supabase = createSupabaseMock([
      { data: null, error: null },
      {
        data: documentRow({ expires_at: '2026-11-22T11:59:59Z' }),
        error: null,
      },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await POST(chatRequest());

    expect(response.status).toBe(410);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'DOC_EXPIRED', message: 'Dokumen sudah kedaluwarsa dan dihapus.' },
    });
    expect(enforceRateLimit).not.toHaveBeenCalled();
    expect(enforceGlobalQuota).not.toHaveBeenCalled();
    expect(retrieveChunks).not.toHaveBeenCalled();
  });

  it('returns 409 DOC_NOT_READY when the document is not ready without consuming quotas', async () => {
    const supabase = createSupabaseMock([
      { data: documentRow({ status: 'embedding' }), error: null },
    ]);
    vi.mocked(getServiceClient).mockReturnValue(supabase.client);
    vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

    const response = await POST(chatRequest());

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'DOC_NOT_READY', message: 'Dokumen masih diproses.' },
    });
    expect(enforceRateLimit).not.toHaveBeenCalled();
    expect(enforceGlobalQuota).not.toHaveBeenCalled();
    expect(retrieveChunks).not.toHaveBeenCalled();
    expect(streamText).not.toHaveBeenCalled();
  });

  it('rejects a cross-origin request before touching the database', async () => {
    const request = new NextRequest('http://localhost:3000/api/chat', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://evil.example',
      },
      body: JSON.stringify({ documentId: DOCUMENT_ID, messages: [] }),
    });

    const response = await POST(request);

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'FORBIDDEN' },
    });
    expect(getServiceClient).not.toHaveBeenCalled();
  });

  it('rejects an invalid body with VALIDATION_ERROR', async () => {
    const request = new NextRequest('http://localhost:3000/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ documentId: 'not-a-uuid', messages: [] }),
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(getServiceClient).not.toHaveBeenCalled();
  });

  describe('citation sanitization', () => {
    it('removes a stream delta marker for a page outside retrieval', async () => {
      const { streamedText } = await runWithModelDeltas(
        ['Jawaban lengkap [Halaman 99] selesai.'],
        [14],
      );

      expect(streamedText).toBe('Jawaban lengkap  selesai.');
      expect(streamedText).not.toContain('[Halaman 99]');
    });

    it('keeps a valid marker for a retrieved page', async () => {
      const { streamedText } = await runWithModelDeltas(
        ['Jawaban lengkap [Halaman 14] selesai.'],
        [14],
      );

      expect(streamedText).toBe('Jawaban lengkap [Halaman 14] selesai.');
    });

    it('keeps [Halaman 4, 5] only when both pages are in retrieval', async () => {
      const kept = await runWithModelDeltas(['Sumber [Halaman 4, 5].'], [4, 5]);
      expect(kept.streamedText).toBe('Sumber [Halaman 4, 5].');

      const dropped = await runWithModelDeltas(['Sumber [Halaman 4, 5].'], [4]);
      expect(dropped.streamedText).toBe('Sumber .');
      expect(dropped.streamedText).not.toContain('[Halaman');
    });

    it('removes [Halaman 4, 99] entirely', async () => {
      const { streamedText } = await runWithModelDeltas(
        ['Sumber [Halaman 4, 99].'],
        [4, 5],
      );

      expect(streamedText).toBe('Sumber .');
      expect(streamedText).not.toContain('[Halaman');
    });

    it('handles a marker split across deltas', async () => {
      const { streamedText } = await runWithModelDeltas(
        ['Jawaban [Hala', 'man 14] selesai.'],
        [14],
      );

      expect(streamedText).toBe('Jawaban [Halaman 14] selesai.');
    });

    it('removes a split invalid marker across deltas', async () => {
      const { streamedText } = await runWithModelDeltas(
        ['Jawaban [Hala', 'man 99] selesai.'],
        [14],
      );

      expect(streamedText).toBe('Jawaban  selesai.');
      expect(streamedText).not.toContain('[Hala');
    });

    it('persists assistant text with no invalid markers, matching what was streamed', async () => {
      const { streamedText, supabase } = await runWithModelDeltas(
        ['Fakta [Halaman 4] dan [Halaman 99] serta [Halaman 4, 99].'],
        [4],
      );

      const rows = insertedRows(supabase);
      expect(rows[1].role).toBe('assistant');
      expect(rows[1].content).toBe(streamedText);
      expect(rows[1].content).toBe('Fakta [Halaman 4] dan  serta .');
      expect(rows[1].content).not.toContain('[Halaman 99]');
    });

    it('emits data-sources with only retrieval pages', async () => {
      const pages = [4, 5, 14];
      const { sse } = await runWithModelDeltas(
        ['Teks [Halaman 99] dan [Halaman 4].'],
        pages,
      );

      const sourcesPart = sse.find((chunk) => chunk.type === 'data-sources');
      expect(sourcesPart).toBeDefined();
      const data = sourcesPart?.data as RagSource[];
      expect(data.map((source) => source.page).sort()).toEqual([...pages].sort());
      expect(data.every((source) => pages.includes(source.page))).toBe(true);
    });

    it('does not sanitize user messages', async () => {
      vi.mocked(retrieveChunks).mockResolvedValue(pageChunks([4]));
      const actual = await vi.importActual<typeof import('ai')>('ai');
      vi.mocked(toUIMessageStream).mockImplementation(actual.toUIMessageStream);
      vi.mocked(streamText).mockReturnValue({
        stream: chunkStream(modelTextStreamParts(['Baik.'])),
      } as never);
      const supabase = createSupabaseMock([
        { data: documentRow(), error: null },
        { data: null, error: null },
      ]);
      vi.mocked(getServiceClient).mockReturnValue(supabase.client);
      vi.mocked(readSessionId).mockReturnValue(SESSION_ID);

      const response = await POST(
        chatRequest({
          messages: [
            {
              id: 'm1',
              role: 'user',
              parts: [{ type: 'text', text: 'Cek [Halaman 99] ini.' }],
            },
          ],
        }),
      );
      await response.text();

      const rows = insertedRows(supabase);
      expect(rows[0].role).toBe('user');
      expect(rows[0].content).toBe('Cek [Halaman 99] ini.');
    });
  });
});
