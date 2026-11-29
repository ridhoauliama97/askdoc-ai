'use client';

import { useState, type KeyboardEvent } from 'react';
import { Clock3, FileText, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { StatusBadge } from '@/components/status-badge';
import { useExpiryState } from '@/hooks/use-expiry-state';
import { formatBytes } from '@/lib/format';
import type { DocumentListItem, DocumentStatus } from '@/lib/types';
import { cn } from '@/lib/utils';

type DocumentCardProps = {
  document: DocumentListItem;
  selected?: boolean;
  onSelect?: (id: string) => void;
  onResume?: (id: string) => void;
  onDelete?: (id: string) => void;
  resumeDisabled?: boolean;
};

function getProgressCopy(
  status: DocumentStatus,
  embeddedChunks: number,
  totalChunks: number,
): string | null {
  if (status === 'parsing') {
    return 'Parsing dokumen…';
  }

  if (status === 'embedding') {
    return totalChunks > 0
      ? `Membuat embedding ${embeddedChunks}/${totalChunks}`
      : 'Menyiapkan embedding…';
  }

  return null;
}

export function DocumentCard({
  document,
  selected = false,
  onSelect,
  onResume,
  onDelete,
  resumeDisabled = false,
}: DocumentCardProps) {
  const {
    id,
    fileName,
    fileSize,
    pageCount,
    status,
    expiresAt,
    embeddedChunks,
    totalChunks,
  } = document;
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const expiry = useExpiryState(expiresAt);
  const expired = expiry.expired;

  const progress =
    totalChunks > 0
      ? Math.round((embeddedChunks / totalChunks) * 100)
      : null;
  const isProcessing = status === 'parsing' || status === 'embedding';
  const canResume =
    onResume !== undefined &&
    (status === 'awaiting_upload' || isProcessing);
  const progressCopy = getProgressCopy(status, embeddedChunks, totalChunks);
  const details = [
    formatBytes(fileSize),
    pageCount === null ? null : `${pageCount} halaman`,
  ]
    .filter(Boolean)
    .join(' · ');

  function handleSelect() {
    if (expired) {
      return;
    }

    onSelect?.(id);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (expired) {
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handleSelect();
    }
  }

  function handleConfirmDelete() {
    setConfirmDeleteOpen(false);
    onDelete?.(id);
  }

  return (
    <li>
      <Card
        size="sm"
        className={cn(
          'gap-0 px-0 py-0',
          selected && 'bg-muted/60 ring-2 ring-primary/40',
        )}
      >
        <CardContent className="flex flex-col gap-2.5 py-3">
          <div className="flex items-start gap-2">
            <div
              role="button"
              tabIndex={expired ? -1 : 0}
              aria-pressed={selected}
              aria-disabled={expired || undefined}
              onClick={handleSelect}
              onKeyDown={handleKeyDown}
              className={cn(
                'flex min-w-0 flex-1 items-start gap-2.5 rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
                expired
                  ? 'cursor-default'
                  : 'cursor-pointer hover:bg-muted/50',
              )}
            >
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <FileText aria-hidden="true" className="size-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium" title={fileName}>
                  {fileName}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {details}
                </p>
              </div>
              <StatusBadge status={status} />
            </div>

            {onDelete ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-destructive"
                aria-label={`Hapus ${fileName}`}
                onClick={() => setConfirmDeleteOpen(true)}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            ) : null}
          </div>

          {isProcessing ? (
            <div className="space-y-1">
              <Progress
                value={progress}
                aria-label={`Progres pemrosesan ${fileName}`}
                className="gap-1.5"
              />
              <p
                role="status"
                aria-live="polite"
                className="text-[11px] text-muted-foreground"
              >
                {progressCopy}
              </p>
            </div>
          ) : status === 'awaiting_upload' ? (
            <p className="text-[11px] text-muted-foreground">
              Pemrosesan akan dimulai sebentar lagi.
            </p>
          ) : null}

          <div
            data-testid="document-expiry"
            data-prominent={expiry.expiringSoon ? 'true' : undefined}
            data-expired={expired ? 'true' : undefined}
            className={cn(
              'flex items-center gap-1.5 text-xs',
              expired || expiry.expiringSoon
                ? 'font-medium text-destructive'
                : 'text-muted-foreground',
            )}
          >
            <Clock3 aria-hidden="true" className="size-3" />
            <span>
              {expired
                ? 'Kedaluwarsa'
                : expiry.timeLeft
                  ? `Sisa ${expiry.timeLeft}`
                  : 'Sisa waktu tidak diketahui'}
            </span>
          </div>

          {canResume ? (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="link"
                size="xs"
                className="h-auto p-0 text-[11px]"
                aria-label={`Lanjutkan pemrosesan ${fileName}`}
                disabled={resumeDisabled || expired}
                onClick={() => onResume?.(id)}
              >
                Lanjutkan
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {onDelete ? (
        <Dialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Hapus dokumen?</DialogTitle>
              <DialogDescription>
                {fileName} akan dihapus permanen beserta riwayat chat-nya.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose
                render={<Button type="button" variant="outline" />}
              >
                Batal
              </DialogClose>
              <Button
                type="button"
                variant="destructive"
                onClick={handleConfirmDelete}
              >
                Hapus dokumen
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </li>
  );
}
