'use client';

import { useCallback, useMemo, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { FileText, MessageSquareText } from 'lucide-react';
import { classifyChatError } from '@/lib/chat-errors';
import { ChatMessage } from '@/components/chat-message';
import { PdfPreviewDialog } from '@/components/pdf-preview-dialog';
import { Composer } from '@/components/composer';
import { EmptyState } from '@/components/empty-state';
import { StatusBadge } from '@/components/status-badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { useDocumentMessages } from '@/hooks/use-document-messages';
import type { DocumentStatus, RagUIMessage } from '@/lib/types';
import { cn } from '@/lib/utils';

export const NO_SELECTION_COPY =
  'Pilih dokumen di kiri, lalu tanyakan apa saja tentang isinya.';

type ChatPanelProps = {
  documentId: string | null;
  fileName: string | null;
  status: DocumentStatus;
  className?: string;
};

const noopSendMessage = () => {};

export function ChatPanel({
  documentId,
  fileName,
  status,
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
      className={className}
    />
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
  className,
}: {
  documentId: string;
  fileName: string;
  status: DocumentStatus;
  className?: string;
}) {
  const { messages: initialMessages, loading, error: historyError, reload } =
    useDocumentMessages(documentId);

  const header = (
    <header className="flex min-h-[61px] shrink-0 items-center gap-3 border-b px-4 py-3 md:px-6">
      <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <FileText aria-hidden="true" className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-sm font-medium">{fileName}</h2>
      </div>
      <StatusBadge status={status} />
    </header>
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
  initialMessages,
  historyError,
  onRetryHistory,
  className,
}: {
  documentId: string;
  fileName: string;
  status: DocumentStatus;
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
  const disabled = !ready || streaming;
  const chatError = error ? classifyChatError(error) : null;

  const [pdfPreview, setPdfPreview] = useState<{
    fileUrl: string | null;
    page: number;
  } | null>(null);

  const openPage = useCallback(
    async (page: number) => {
      let fileUrl: string | null = null;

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
          }
        }
      } catch {
        fileUrl = null;
      }

      setPdfPreview({ fileUrl, page });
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
      <header className="flex min-h-[61px] shrink-0 items-center gap-3 border-b px-4 py-3 md:px-6">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <FileText aria-hidden="true" className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium">{fileName}</h2>
        </div>
        <StatusBadge status={status} />
      </header>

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
        {historyError ? (
          <Alert variant="destructive" className="mx-auto mb-3 max-w-3xl">
            <AlertDescription className="flex items-center justify-between gap-3">
              <span>{historyError}</span>
              <Button type="button" variant="outline" size="sm" onClick={onRetryHistory}>
                Coba lagi
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {chatError ? (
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
        page={pdfPreview?.page ?? 1}
        title={fileName}
      />
    </section>
  );
}
