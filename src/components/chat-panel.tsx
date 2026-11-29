'use client';

import { useCallback, useMemo, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { Clock3, FileText, MessageSquareText } from 'lucide-react';
import { CHAT_EXPIRED_MESSAGE, classifyChatError } from '@/lib/chat-errors';
import { ChatMessage } from '@/components/chat-message';
import { PdfPreviewDialog } from '@/components/pdf-preview-dialog';
import { Composer } from '@/components/composer';
import { EmptyState } from '@/components/empty-state';
import { StatusBadge } from '@/components/status-badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { useDocumentMessages } from '@/hooks/use-document-messages';
import { useExpiryState } from '@/hooks/use-expiry-state';
import type { ExpiryState } from '@/lib/retention';
import type { DocumentStatus, RagUIMessage } from '@/lib/types';
import { cn } from '@/lib/utils';

export const NO_SELECTION_COPY =
  'Pilih dokumen di kiri, lalu tanyakan apa saja tentang isinya.';

const FILE_URL_EXPIRED_MESSAGE = 'Dokumen sudah kedaluwarsa dan dihapus.';
const FILE_URL_RATE_LIMITED_MESSAGE =
  'Terlalu banyak permintaan. Coba lagi sebentar lagi.';
const FILE_URL_GENERIC_MESSAGE = 'PDF tidak dapat ditampilkan. Coba lagi.';

type FileUrlErrorBody = {
  error?: {
    code?: unknown;
    retryAfter?: unknown;
  };
};

/** Friendly copy from a failed `POST /file-url` response (410/429/other). */
async function readFileUrlErrorMessage(response: Response): Promise<string> {
  let body: FileUrlErrorBody = {};

  try {
    const parsed: unknown = await response.json();

    if (parsed && typeof parsed === 'object') {
      body = parsed as FileUrlErrorBody;
    }
  } catch {
    // Non-JSON error body: fall through to the generic message.
  }

  const code = body.error?.code;

  if (response.status === 410 || code === 'DOC_EXPIRED') {
    return FILE_URL_EXPIRED_MESSAGE;
  }

  if (response.status === 429 || code === 'RATE_LIMITED') {
    const retryAfter = body.error?.retryAfter;

    return typeof retryAfter === 'number' &&
      Number.isFinite(retryAfter) &&
      retryAfter >= 0
      ? `Terlalu banyak permintaan. Coba lagi dalam ${retryAfter} detik.`
      : FILE_URL_RATE_LIMITED_MESSAGE;
  }

  return FILE_URL_GENERIC_MESSAGE;
}

type ChatPanelProps = {
  documentId: string | null;
  fileName: string | null;
  status: DocumentStatus;
  expiresAt?: string | null;
  onSelectOther?: () => void;
  className?: string;
};

const noopSendMessage = () => {};

export function ChatPanel({
  documentId,
  fileName,
  status,
  expiresAt = null,
  onSelectOther,
  className,
}: ChatPanelProps) {
  if (!documentId) {
    return <NoSelectionState className={className} />;
  }

  return (
    <ChatCore
      key={documentId}
      documentId={documentId}
      fileName={fileName ?? 'Dokumen'}
      status={status}
      expiresAt={expiresAt}
      onSelectOther={onSelectOther}
      className={className}
    />
  );
}

function ChatHeader({
  fileName,
  status,
  expiry,
  hasExpiry,
}: {
  fileName: string;
  status: DocumentStatus;
  expiry: ExpiryState;
  hasExpiry: boolean;
}) {
  return (
    <header className="flex min-h-[61px] shrink-0 items-center gap-3 border-b px-4 py-3 md:px-6">
      <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <FileText aria-hidden="true" className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-sm font-medium">{fileName}</h2>
        {hasExpiry && !expiry.expired ? (
          <p
            data-testid="chat-expiry"
            data-prominent={expiry.expiringSoon ? 'true' : undefined}
            className={cn(
              'mt-0.5 flex items-center gap-1 text-xs',
              expiry.expiringSoon
                ? 'font-medium text-destructive'
                : 'text-muted-foreground',
            )}
          >
            <Clock3 aria-hidden="true" className="size-3" />
            <span>
              {expiry.timeLeft
                ? `Sisa ${expiry.timeLeft}`
                : 'Sisa waktu tidak diketahui'}
            </span>
          </p>
        ) : null}
      </div>
      {expiry.expired ? (
        <Badge variant="destructive">Kedaluwarsa</Badge>
      ) : (
        <StatusBadge status={status} />
      )}
    </header>
  );
}

function NoSelectionState({ className }: { className?: string }) {
  return (
    <section
      aria-label="Chat"
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col bg-background',
        className,
      )}
    >
      <header className="flex min-h-[61px] shrink-0 items-center gap-3 border-b px-4 py-3 md:px-6">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <FileText aria-hidden="true" className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium">Pilih dokumen</h2>
          <p className="truncate text-xs text-muted-foreground">
            Belum ada dokumen yang dipilih
          </p>
        </div>
      </header>

      <ScrollArea className="min-h-0 flex-1">
        <div aria-live="polite" className="flex min-h-[320px] items-center justify-center p-4 md:p-8">
          <EmptyState
            icon={MessageSquareText}
            title="Mulai percakapan"
            description={NO_SELECTION_COPY}
            className="max-w-md"
          />
        </div>
      </ScrollArea>

      <div className="shrink-0 border-t bg-background p-3 md:p-4">
        <Composer sendMessage={noopSendMessage} disabled />
      </div>
    </section>
  );
}

function ChatCore({
  documentId,
  fileName,
  status,
  expiresAt,
  onSelectOther,
  className,
}: {
  documentId: string;
  fileName: string;
  status: DocumentStatus;
  expiresAt: string | null;
  onSelectOther?: () => void;
  className?: string;
}) {
  const { messages: initialMessages, loading, error: historyError, reload } =
    useDocumentMessages(documentId);
  const expiry = useExpiryState(expiresAt);
  const header = (
    <ChatHeader
      fileName={fileName}
      status={status}
      expiry={expiry}
      hasExpiry={expiresAt !== null}
    />
  );

  if (loading) {
    return (
      <section
        aria-label="Chat"
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col bg-background',
          className,
        )}
      >
        {header}
        <div className="flex flex-col gap-4 p-4 md:p-8" aria-live="polite">
          <Skeleton className="h-10 w-2/3 self-end rounded-2xl" />
          <Skeleton className="h-16 w-3/4 rounded-2xl" />
          <Skeleton className="h-10 w-1/2 self-end rounded-2xl" />
        </div>
      </section>
    );
  }

  return (
    <ChatView
      key={documentId}
      documentId={documentId}
      fileName={fileName}
      status={status}
      expiry={expiry}
      hasExpiry={expiresAt !== null}
      onSelectOther={onSelectOther}
      initialMessages={initialMessages}
      historyError={historyError}
      onRetryHistory={() => void reload()}
      className={className}
    />
  );
}

function ChatView({
  documentId,
  fileName,
  status,
  expiry,
  hasExpiry,
  onSelectOther,
  initialMessages,
  historyError,
  onRetryHistory,
  className,
}: {
  documentId: string;
  fileName: string;
  status: DocumentStatus;
  expiry: ExpiryState;
  hasExpiry: boolean;
  onSelectOther?: () => void;
  initialMessages: RagUIMessage[];
  historyError: string | null;
  onRetryHistory: () => void;
  className?: string;
}) {
  const transport = useMemo(
    () =>
      new DefaultChatTransport<RagUIMessage>({
        api: '/api/chat',
        body: { documentId },
      }),
    [documentId],
  );

  const {
    messages,
    sendMessage,
    stop,
    status: chatStatus,
    error,
    clearError,
    regenerate,
  } = useChat<RagUIMessage>({
    id: documentId,
    messages: initialMessages,
    transport,
  });

  const streaming = chatStatus === 'submitted' || chatStatus === 'streaming';
  const ready = status === 'ready';
  const chatError = error ? classifyChatError(error) : null;
  const expired = expiry.expired || chatError?.kind === 'expired';
  const disabled = !ready || streaming || expired;

  const [pdfPreview, setPdfPreview] = useState<{
    fileUrl: string | null;
    errorMessage: string | null;
    page: number;
  } | null>(null);

  const openPage = useCallback(
    async (page: number) => {
      let fileUrl: string | null = null;
      let errorMessage: string | null = null;

      try {
        const response = await fetch(
          `/api/documents/${documentId}/file-url`,
          {
            method: 'POST',
            headers: { Accept: 'application/json' },
            cache: 'no-store',
          },
        );

        if (response.ok) {
          const data: unknown = await response.json();

          if (
            data &&
            typeof data === 'object' &&
            typeof (data as { url?: unknown }).url === 'string'
          ) {
            fileUrl = (data as { url: string }).url;
          } else {
            errorMessage = FILE_URL_GENERIC_MESSAGE;
          }
        } else {
          errorMessage = await readFileUrlErrorMessage(response);
        }
      } catch {
        errorMessage = FILE_URL_GENERIC_MESSAGE;
      }

      setPdfPreview({ fileUrl, errorMessage, page });
    },
    [documentId],
  );

  function retryChat() {
    clearError();
    void regenerate();
  }

  return (
    <section
      aria-label="Chat"
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col bg-background',
        className,
      )}
    >
      <ChatHeader
        fileName={fileName}
        status={status}
        expiry={expiry}
        hasExpiry={hasExpiry}
      />

      <ScrollArea className="min-h-0 flex-1">
        <div
          aria-live="polite"
          className="mx-auto flex max-w-3xl flex-col gap-3 p-4 md:p-8"
        >
          {messages.length === 0 ? (
            <EmptyState
              icon={MessageSquareText}
              title="Mulai percakapan"
              description="Tanya apa saja tentang isi dokumen ini."
              className="max-w-md py-8"
            />
          ) : (
            messages.map((message) => (
              <ChatMessage
                key={message.id}
                message={message}
                onOpenPage={openPage}
              />
            ))
          )}
        </div>
      </ScrollArea>

      <div className="shrink-0 border-t bg-background p-3 md:p-4">
        {historyError && !expired ? (
          <Alert variant="destructive" className="mx-auto mb-3 max-w-3xl">
            <AlertDescription className="flex items-center justify-between gap-3">
              <span>{historyError}</span>
              <Button type="button" variant="outline" size="sm" onClick={onRetryHistory}>
                Coba lagi
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {expired ? (
          <Alert variant="destructive" className="mx-auto mb-3 max-w-3xl">
            <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
              <span>{CHAT_EXPIRED_MESSAGE}</span>
              {onSelectOther ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onSelectOther}
                >
                  Pilih dokumen lain
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : chatError ? (
          <Alert variant="destructive" className="mx-auto mb-3 max-w-3xl">
            <AlertDescription className="flex items-center justify-between gap-3">
              <span>{chatError.message}</span>
              <Button type="button" variant="outline" size="sm" onClick={retryChat}>
                Coba lagi
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        <Composer
          sendMessage={sendMessage}
          disabled={disabled}
          streaming={streaming}
          onStop={stop}
        />
      </div>

      <PdfPreviewDialog
        open={pdfPreview !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setPdfPreview(null);
          }
        }}
        fileUrl={pdfPreview?.fileUrl ?? null}
        errorMessage={pdfPreview?.errorMessage ?? null}
        page={pdfPreview?.page ?? 1}
        title={fileName}
      />
    </section>
  );
}
