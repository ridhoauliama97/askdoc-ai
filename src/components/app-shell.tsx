'use client';

import { useEffect, useState } from 'react';
import { PanelLeft } from 'lucide-react';
import { ChatPanel } from '@/components/chat-panel';
import { DocumentSidebar } from '@/components/document-sidebar';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { useDocuments } from '@/hooks/use-documents';
import { useExpiryState } from '@/hooks/use-expiry-state';
import { useIngest } from '@/hooks/use-ingest';
import type { DocumentListItem, DocumentStatus } from '@/lib/types';
import { DOCUMENT_TTL_HOURS } from '@/lib/upload';

type SelectionSnapshot = {
  id: string;
  fileName: string;
  status: DocumentStatus;
  expiresAt: string;
};

function toSelectionSnapshot(document: DocumentListItem): SelectionSnapshot {
  return {
    id: document.id,
    fileName: document.fileName,
    status: document.status,
    expiresAt: document.expiresAt,
  };
}

export function AppShell() {
  const {
    documents,
    loading,
    error,
    refresh,
    uploadPdf,
    deleteDocument,
    updateDocumentProgress,
  } = useDocuments();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedSnapshot, setSelectedSnapshot] =
    useState<SelectionSnapshot | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [optimisticParsingIds, setOptimisticParsingIds] = useState<string[]>(
    [],
  );
  const {
    progress: ingestProgress,
    isRunning: isIngesting,
    error: ingestError,
    start: startIngest,
    resume: resumeIngest,
  } = useIngest(selectedId);

  const displayDocuments =
    optimisticParsingIds.length === 0
      ? documents
      : documents.map((document) =>
          optimisticParsingIds.includes(document.id) &&
          document.status === 'awaiting_upload' &&
          ingestError?.documentId !== document.id
            ? { ...document, status: 'parsing' as const }
            : document,
        );

  const selectedDocument =
    displayDocuments.find((document) => document.id === selectedId) ?? null;

  // The snapshot captured at selection time lets a polling refresh that
  // drops the document at expiry still show the friendly expired state.
  const snapshotExpiry = useExpiryState(selectedSnapshot?.expiresAt ?? null);
  const expiredSelection =
    selectedId !== null &&
    selectedSnapshot?.id === selectedId &&
    snapshotExpiry.expired
      ? selectedSnapshot
      : null;
  const chatDocument = selectedDocument ?? expiredSelection;

  useEffect(() => {
    if (ingestProgress) {
      updateDocumentProgress(ingestProgress.documentId, ingestProgress);
    }
  }, [ingestProgress, updateDocumentProgress]);

  useEffect(() => {
    if (ingestProgress?.status === 'ready') {
      void refresh();
    }
  }, [ingestProgress?.status, refresh]);

  useEffect(() => {
    if (ingestError) {
      void refresh();
    }
  }, [ingestError, refresh]);

  function selectDocument(id: string) {
    const document = displayDocuments.find((item) => item.id === id);

    setSelectedId(id);
    setSelectedSnapshot(document ? toSelectionSnapshot(document) : null);
    setIsSidebarOpen(false);
  }

  function resumeDocument(id: string) {
    const document = displayDocuments.find((item) => item.id === id);

    setSelectedId(id);
    setSelectedSnapshot(document ? toSelectionSnapshot(document) : null);
    setIsSidebarOpen(false);
    void startIngest(id);
  }

  function chooseAnotherDocument() {
    setSelectedId(null);
    setSelectedSnapshot(null);
  }

  async function handleDelete(id: string) {
    const deleted = await deleteDocument(id);

    if (deleted && id === selectedId) {
      setSelectedId(null);
      setSelectedSnapshot(null);
    }
  }

  function markParsing(documentId: string) {
    setOptimisticParsingIds((ids) =>
      ids.includes(documentId) ? ids : [...ids, documentId],
    );
    updateDocumentProgress(documentId, {
      status: 'parsing',
      pageCount: null,
      embeddedChunks: 0,
      totalChunks: 0,
    });
  }

  async function handleUpload(file: File) {
    setIsUploading(true);

    try {
      const documentId = await uploadPdf(file);

      if (documentId) {
        markParsing(documentId);
        setSelectedId(documentId);
        setSelectedSnapshot({
          id: documentId,
          fileName: file.name,
          status: 'parsing',
          expiresAt: new Date(
            Date.now() + DOCUMENT_TTL_HOURS * 60 * 60 * 1_000,
          ).toISOString(),
        });
        setIsSidebarOpen(false);
        void startIngest(documentId);
      }
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-muted/20">
      <header className="flex shrink-0 items-center gap-3 border-b bg-background px-4 py-3 md:hidden">
        <Sheet open={isSidebarOpen} onOpenChange={setIsSidebarOpen}>
          <SheetTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="Buka daftar dokumen"
              />
            }
          >
            <PanelLeft aria-hidden="true" />
          </SheetTrigger>
          <SheetContent
            side="left"
            className="w-80 max-w-[85vw] gap-0 p-0"
          >
            <SheetHeader className="sr-only">
              <SheetTitle>Dokumen</SheetTitle>
              <SheetDescription>Daftar dokumen pada sesi ini.</SheetDescription>
            </SheetHeader>
            <DocumentSidebar
              documents={displayDocuments}
              selectedId={selectedId}
              onSelect={selectDocument}
              onUpload={handleUpload}
              isLoading={loading}
              isUploading={isUploading}
              error={error}
              onRetry={() => void refresh()}
              onResume={resumeDocument}
              onDelete={(id) => void handleDelete(id)}
              onResumeError={() => void resumeIngest()}
              ingestError={ingestError}
              resumeDisabled={isIngesting}
            />
          </SheetContent>
        </Sheet>

        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">Ask Doc AI</p>
          <p className="truncate text-xs text-muted-foreground">
            Tanya jawab dokumen PDF
          </p>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-80 shrink-0 border-r bg-sidebar md:flex md:flex-col">
          <DocumentSidebar
            documents={displayDocuments}
            selectedId={selectedId}
            onSelect={selectDocument}
            onUpload={handleUpload}
            isLoading={loading}
            isUploading={isUploading}
            error={error}
            onRetry={() => void refresh()}
            onResume={resumeDocument}
            onDelete={(id) => void handleDelete(id)}
            onResumeError={() => void resumeIngest()}
            ingestError={ingestError}
            resumeDisabled={isIngesting}
          />
        </aside>

        <ChatPanel
          documentId={chatDocument?.id ?? null}
          fileName={chatDocument?.fileName ?? null}
          status={chatDocument?.status ?? 'awaiting_upload'}
          expiresAt={chatDocument?.expiresAt ?? null}
          onSelectOther={chooseAnotherDocument}
        />
      </div>
    </div>
  );
}
