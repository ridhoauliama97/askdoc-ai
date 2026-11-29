import { createGoogle } from '@ai-sdk/google';
import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  streamText,
  toUIMessageStream,
  type ToolSet,
} from 'ai';
import type { NextRequest } from 'next/server';
import { createCitationTransform, sanitizeCitations } from '@/lib/citations';
import {
  CHAT_LIMIT,
  CHAT_WINDOW_SECONDS,
  NOT_FOUND_ANSWER,
  RETRIEVAL_QUERY_MAX_USER_MESSAGES,
  SUMMARY_INSTRUCTION,
  SYSTEM_PROMPT,
  buildDocumentContext,
  buildRetrievalQuery,
  getLastUserText,
  isSummaryQuestion,
  toModelMessages,
} from '@/lib/chat';
import { getDocumentForSession } from '@/lib/documents';
import { getEnv } from '@/lib/env';
import {
  AI_RATE_LIMITED_MESSAGE,
  AppError,
  toErrorResponse,
} from '@/lib/errors';
import { extractResponseText } from '@/lib/messages';
import {
  enforceGlobalQuota,
  enforceRateLimit,
  getClientIp,
  hashIp,
} from '@/lib/rate-limit';
import {
  SMALL_DOCUMENT_MAX_CHUNKS,
  SUMMARY_MAX_CHUNKS,
  getSmallDocumentChunks,
  getSummaryChunks,
  retrieveChunks,
  toRagSources,
  type RetrievedChunk,
} from '@/lib/retrieval';
import { chatRequestSchema } from '@/lib/schemas';
import { assertSameOrigin } from '@/lib/security';
import { readSessionId } from '@/lib/session';
import { getServiceClient } from '@/lib/supabase/server';
import type { RagUIMessage } from '@/lib/types';

const NOT_FOUND_MESSAGE = 'Dokumen tidak ditemukan.';
const EXPIRED_MESSAGE = 'Dokumen sudah kedaluwarsa dan dihapus.';
const NOT_READY_MESSAGE = 'Dokumen masih diproses.';

const TEMPERATURE = 0.2;
const MAX_OUTPUT_TOKENS = 1024;
const MAX_RETRIES = 3;

/** Part id for the canned no-results text block. */
const CANNED_TEXT_PART_ID = 'canned-answer';

async function readJsonBody(request: NextRequest): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new AppError('VALIDATION_ERROR', 400, 'Data permintaan tidak valid.');
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);

    const input = chatRequestSchema.parse(await readJsonBody(request));
    const env = getEnv();
    const sessionId = readSessionId(request);

    if (!sessionId) {
      throw new AppError('NOT_FOUND', 404, NOT_FOUND_MESSAGE);
    }

    const supabase = getServiceClient();
    const documentId = input.documentId;
    const document = await getDocumentForSession(
      supabase,
      documentId,
      sessionId,
    );

    if (!document) {
      // A non-expired miss can still be an owned expired row: retry without
      // the expiry filter so the client gets DOC_EXPIRED instead of NOT_FOUND.
      const expired = await getDocumentForSession(
        supabase,
        documentId,
        sessionId,
        { includeExpired: true },
      );

      if (expired) {
        throw new AppError('DOC_EXPIRED', 410, EXPIRED_MESSAGE);
      }

      throw new AppError('NOT_FOUND', 404, NOT_FOUND_MESSAGE);
    }

    if (document.status !== 'ready') {
      throw new AppError('DOC_NOT_READY', 409, NOT_READY_MESSAGE);
    }

    // Rate limits only protect requests that can actually reach the model:
    // 404s, 410s, and not-ready documents do not consume quota.
    const ip = getClientIp(request.headers);
    await enforceRateLimit(
      supabase,
      `chat:${hashIp(ip, env.RATE_LIMIT_SALT)}`,
      CHAT_LIMIT,
      CHAT_WINDOW_SECONDS,
    );
    await enforceGlobalQuota(supabase, 'chat', env.GLOBAL_DAILY_CHATS);

    const question = getLastUserText(input.messages);
    const summary = isSummaryQuestion(question);
    // A short document fits entirely in the prompt. Answering from all its
    // chunks avoids embedding a follow-up that may fall below the threshold.
    const smallChunks = await getSmallDocumentChunks(
      supabase,
      documentId,
      SMALL_DOCUMENT_MAX_CHUNKS,
    );
    // Summaries ask about the whole document, so their best similarity often
    // sits just below the calibrated threshold; larger documents are sampled.
    // Factual questions on larger documents keep the threshold path, using the
    // last two user messages so a follow-up keeps its conversational context.
    let chunks: RetrievedChunk[];

    if (summary) {
      chunks =
        smallChunks ??
        (await getSummaryChunks(supabase, documentId, SUMMARY_MAX_CHUNKS));
    } else if (smallChunks !== null) {
      chunks = smallChunks;
    } else {
      chunks = await retrieveChunks(supabase, {
        documentId,
        query: buildRetrievalQuery(
          input.messages,
          RETRIEVAL_QUERY_MAX_USER_MESSAGES,
        ),
        matchCount: env.MATCH_COUNT,
        threshold: env.MATCH_THRESHOLD,
      });
    }

    const sources = toRagSources(chunks);
    // Citation markers may only name pages from the retrieval result
    // (design §6.3, §9); everything else is dropped before streaming and
    // before persistence.
    const allowedPages = new Set(chunks.map((chunk) => chunk.page));
    const instructions = summary
      ? SYSTEM_PROMPT + '\n\n' + SUMMARY_INSTRUCTION
      : SYSTEM_PROMPT;
    const model = createGoogle({ apiKey: env.GEMINI_API_KEY })(
      env.GEMINI_CHAT_MODEL,
    );

    const stream = createUIMessageStream({
      originalMessages: input.messages,
      // Friendly Indonesian error text for mid-stream failures instead of the
      // SDK default ("An error occurred."). A strict pre-flight 429 JSON
      // remains deferred: the SSE response status is fixed once streaming
      // starts.
      onError: () => AI_RATE_LIMITED_MESSAGE,
      async execute({ writer }) {
        if (chunks.length === 0) {
          // No usable chunk (empty document, or nothing above the threshold
          // for a factual question): stream the canned answer without calling
          // the model (design §6.2).
          writer.write({ type: 'start' });
          writer.write({ type: 'text-start', id: CANNED_TEXT_PART_ID });
          writer.write({
            type: 'text-delta',
            id: CANNED_TEXT_PART_ID,
            delta: NOT_FOUND_ANSWER,
          });
          writer.write({ type: 'text-end', id: CANNED_TEXT_PART_ID });
          return;
        }

        const result = streamText({
          model,
          instructions:
            instructions + '\n\n' + buildDocumentContext(document.file_name, chunks),
          messages: toModelMessages(input.messages, env.CHAT_HISTORY_MESSAGES),
          temperature: TEMPERATURE,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          maxRetries: MAX_RETRIES,
          providerOptions: {
            google: { thinkingConfig: { thinkingLevel: 'minimal' } },
          },
        });

        writer.write({ type: 'start' });
        writer.write({ type: 'data-sources', id: 'sources', data: sources });
        writer.merge(
          toUIMessageStream<ToolSet, RagUIMessage>({
            stream: result.stream.pipeThrough(createCitationTransform(allowedPages)),
            sendStart: false,
            sendReasoning: false,
          }),
        );
      },
      async onEnd({ outcome, isAborted, isCancelled, responseMessage }) {
        // Persist only a cleanly completed stream. A consumer cancel keeps
        // the outcome 'unknown' and flags isCancelled; an abort chunk flags
        // isAborted; a fatal processing failure sets outcome 'failed'. No
        // outcome is declared here on purpose: declaring 'completed'
        // synchronously would make a later cancel/abort look successful.
        if (!(outcome.status === 'unknown' && !isAborted && !isCancelled)) {
          return;
        }

        // Safety net: re-run sanitization on the final text so the persisted
        // message matches what was streamed and contains no invalid markers.
        const assistantText = sanitizeCitations(
          extractResponseText(responseMessage.parts),
          allowedPages,
        );
        const sourcesPart = responseMessage.parts.find(
          (part) => part.type === 'data-sources',
        );
        const messageSources = sourcesPart?.data ?? [];

        const { error } = await supabase.from('rag_messages').insert([
          {
            id: crypto.randomUUID(),
            document_id: documentId,
            session_id: sessionId,
            role: 'user',
            content: question,
            sources: [],
          },
          {
            id: crypto.randomUUID(),
            document_id: documentId,
            session_id: sessionId,
            role: 'assistant',
            content: assistantText,
            sources: messageSources,
          },
        ]);

        if (error) {
          // Metadata-only logging per design §9. The answer already reached
          // the client, but a failed insert loses the exchange from history
          // permanently; it is not retried.
          console.error('Failed to persist chat messages.', { documentId });
        }
      },
    });

    return createUIMessageStreamResponse({ stream });
  } catch (error) {
    return toErrorResponse(error);
  }
}
