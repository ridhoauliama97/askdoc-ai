'use client';

import { CircleAlert, FilePlus, FileText, Info } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { DocumentCard } from '@/components/document-card';
import { EmptyState } from '@/components/empty-state';
import { UploadButton } from '@/components/upload-button';
import type { IngestError } from '@/hooks/use-ingest';
import type { DocumentListItem } from '@/lib/types';
import {
  DOCUMENT_TTL_HOURS,
  MAX_ACTIVE_DOCUMENTS,
  MAX_PDF_MB,
  MAX_PDF_PAGES,
} from '@/lib/upload';
import { cn } from '@/lib/utils';

/** GitHub mark (lucide no longer ships brand icons). */
function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
    >
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

type DocumentSidebarProps = {
  documents: DocumentListItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onUpload: (file: File) => void | Promise<unknown>;
  isLoading?: boolean;
  isUploading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onResume?: (id: string) => void;
  onDelete?: (id: string) => void;
  onResumeError?: () => void;
  ingestError?: IngestError | null;
  resumeDisabled?: boolean;
  className?: string;
};

export function DocumentSidebar({
  documents,
  selectedId,
  onSelect,
  onUpload,
  isLoading = false,
  isUploading = false,
  error = null,
  onRetry,
  onResume,
  onDelete,
  onResumeError,
  ingestError = null,
  resumeDisabled = false,
  className,
}: DocumentSidebarProps) {
  const errorFileName = ingestError
    ? (documents.find((document) => document.id === ingestError.documentId)
        ?.fileName ?? 'dokumen')
    : null;

  return (
    <div className={cn('flex h-full min-h-0 flex-col bg-sidebar', className)}>
      <div className="shrink-0 border-b px-4 py-5">
        <div className="flex items-center gap-2.5">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <FileText aria-hidden="true" className="size-4" />
          </div>
          <div className="min-w-0">
            <h1 className="font-heading text-base leading-tight font-semibold">
              Ask Doc AI
            </h1>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Tanya jawab dari isi dokumen
            </p>
          </div>
        </div>

        <UploadButton
          onUpload={onUpload}
          isUploading={isUploading}
          className="mt-4"
        />

        {error ? (
          <Alert variant="destructive" className="mt-3 px-2.5 py-2">
            <CircleAlert aria-hidden="true" />
            <AlertDescription className="text-xs leading-relaxed">
              <span className="block">{error}</span>
              {onRetry ? (
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  className="mt-1 h-auto p-0 text-xs"
                  onClick={onRetry}
                >
                  Coba lagi
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}

        {ingestError ? (
          <Alert variant="destructive" className="mt-3 px-2.5 py-2">
            <CircleAlert aria-hidden="true" />
            <AlertDescription className="text-xs leading-relaxed">
              <span className="block">{ingestError.message}</span>
              {ingestError.retryable && onResumeError ? (
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  className="mt-1 h-auto p-0 text-xs"
                  aria-label={`Lanjutkan pemrosesan ${errorFileName}`}
                  disabled={resumeDisabled}
                  onClick={onResumeError}
                >
                  Lanjutkan
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}

        <Alert className="mt-3 border-border/70 bg-muted/40 px-2.5 py-2">
          <Info aria-hidden="true" />
          <AlertDescription className="text-xs leading-relaxed">
            PDF maks. {MAX_PDF_MB} MB, {MAX_PDF_PAGES} halaman. Dokumen dihapus
            otomatis setelah {DOCUMENT_TTL_HOURS} jam.
          </AlertDescription>
        </Alert>
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center justify-between px-4 pt-4 pb-2">
          <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
            Dokumen
          </h2>
          <span className="text-xs text-muted-foreground tabular-nums">
            {documents.length}/{MAX_ACTIVE_DOCUMENTS}
          </span>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          {isLoading ? (
            <div
              className="space-y-2 px-3 pb-4"
              role="status"
              aria-label="Memuat dokumen"
            >
              <Skeleton className="h-[104px] w-full rounded-xl" />
              <Skeleton className="h-[104px] w-full rounded-xl" />
              <Skeleton className="h-[104px] w-full rounded-xl" />
              <span className="sr-only">Memuat dokumen…</span>
            </div>
          ) : documents.length === 0 ? (
            <EmptyState
              icon={FilePlus}
              title="Belum ada dokumen"
              description="Unggah PDF pertama Anda untuk mulai bertanya."
              className="py-6"
            />
          ) : (
            <ul className="space-y-2 px-3 pb-4">
              {documents.map((document) => (
                <DocumentCard
                  key={document.id}
                  document={document}
                  selected={document.id === selectedId}
                  onSelect={onSelect}
                  onResume={onResume}
                  onDelete={onDelete}
                  resumeDisabled={resumeDisabled}
                />
              ))}
            </ul>
          )}
        </ScrollArea>
      </div>

      <footer className="shrink-0 border-t px-4 py-3">
        <p className="text-center text-[10px] leading-relaxed text-balance text-muted-foreground">
          &copy; 2026 AskDoc-AI (Web Portfolio - RAG &amp; Semantic Search)
        </p>
        <div className="mt-2 flex justify-center">
          <a
            href="https://github.com/ridhoauliama97/askdoc-ai"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Buka repositori GitHub AskDoc-AI"
            className={buttonVariants({
              variant: 'ghost',
              size: 'icon-sm',
              className: 'text-muted-foreground',
            })}
          >
            <GitHubIcon className="size-4" />
          </a>
        </div>
      </footer>
    </div>
  );
}
