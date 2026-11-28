'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CHAT_HISTORY_ERROR_MESSAGE } from '@/lib/chat-errors';
import type { RagUIMessage } from '@/lib/types';

type MessagesResponse = {
  messages?: RagUIMessage[];
};

/**
 * Loads chat history once per document from
 * `GET /api/documents/:id/messages`. A `documentId` change resets state
 * and re-fetches; callers also remount on `key={documentId}`. Requests
 * are serialized with a request id so a slow response for a previous
 * document can't clobber the current one. `reload` retries after an
 * error.
 */
export function useDocumentMessages(documentId: string) {
  const [messages, setMessages] = useState<RagUIMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  // Reset synchronously when the document changes (no stale flash); the
  // effect below kicks off the actual load. Setting state during render
  // for a prop change is React's recommended pattern.
  const [previousDocumentId, setPreviousDocumentId] = useState(documentId);

  if (previousDocumentId !== documentId) {
    setPreviousDocumentId(documentId);
    setMessages([]);
    setLoading(true);
    setError(null);
  }

  const run = useCallback(
    async (requestId: number) => {
      try {
        const response = await fetch(`/api/documents/${documentId}/messages`, {
          cache: 'no-store',
        });

        if (!response.ok) {
          throw new Error(`Failed to load messages: ${response.status}`);
        }

        const body = (await response.json()) as MessagesResponse;

        if (requestIdRef.current !== requestId) {
          return;
        }

        setMessages(Array.isArray(body.messages) ? body.messages : []);
        setLoading(false);
      } catch {
        if (requestIdRef.current !== requestId) {
          return;
        }

        setMessages([]);
        setError(CHAT_HISTORY_ERROR_MESSAGE);
        setLoading(false);
      }
    },
    [documentId],
  );

  useEffect(() => {
    const requestId = ++requestIdRef.current;

    void run(requestId);

    return () => {
      // Invalidate in-flight responses on unmount / document change.
      requestIdRef.current += 1;
    };
  }, [run]);

  const reload = useCallback(async () => {
    const requestId = ++requestIdRef.current;

    setLoading(true);
    setError(null);

    await run(requestId);
  }, [run]);

  return { messages, loading, error, reload };
}
