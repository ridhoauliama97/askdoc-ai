'use client';

import dynamic from 'next/dynamic';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

// pdf.js must not run on the server; load the viewer client-only (§6.3 / §12).
const PdfViewer = dynamic(() => import('@/components/pdf-viewer'), {
  ssr: false,
});

export type PdfPreviewDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fileUrl: string | null;
  page: number;
  title?: string;
  errorMessage?: string | null;
};

/** Modal PDF preview at a cited page, with "Buka di tab baru" fallback. */
export function PdfPreviewDialog({
  open,
  onOpenChange,
  fileUrl,
  page,
  title,
  errorMessage,
}: PdfPreviewDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(nextOpen) => onOpenChange(nextOpen)}>
      <DialogContent className="max-h-[90dvh] w-[min(56rem,95vw)] max-w-none overflow-y-auto sm:max-w-none">
        <DialogHeader>
          <DialogTitle>{title ?? 'Pratinjau dokumen'}</DialogTitle>
          <DialogDescription className="sr-only">
            Pratinjau PDF halaman {page}
          </DialogDescription>
        </DialogHeader>
        {fileUrl ? (
          <PdfViewer fileUrl={fileUrl} page={page} />
        ) : (
          <div
            role="alert"
            className="flex min-h-[240px] items-center justify-center rounded-lg border bg-muted/30 p-4 text-center text-sm text-muted-foreground"
          >
            {errorMessage ?? 'PDF tidak dapat ditampilkan.'}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
