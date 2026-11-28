'use client';

import { Suspense, useState } from 'react';
import { Document, Page, pdfjs } from 'react-pdf';
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';

// Explicitly point pdf.js at the worker shipped in `public/` (Task 1 copies
// pdfjs-dist/build/pdf.worker.min.mjs -> public/pdf.worker.min.mjs; versions match).
pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

export type PdfViewerProps = {
  fileUrl: string;
  page: number;
};

function clampPage(page: number, numPages: number | null): number {
  const safe = Number.isFinite(page) ? Math.floor(page) : 1;
  const max = numPages && numPages > 0 ? numPages : Number.POSITIVE_INFINITY;
  return Math.min(Math.max(safe, 1), max);
}

/** Client-only pdf.js viewer; never rendered on the server. */
export function PdfViewer({ fileUrl, page }: PdfViewerProps) {
  // Remount the inner viewer whenever a different document is loaded so
  // loading/error/page state resets without setState-in-effect.
  return <PdfViewerInner key={fileUrl} fileUrl={fileUrl} page={page} />;
}

function PdfViewerInner({ fileUrl, page }: PdfViewerProps) {
  const [numPages, setNumPages] = useState<number | null>(null);
  const [currentPage, setCurrentPage] = useState(() => clampPage(page, null));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Adjust the rendered page when the requested page prop changes (React's
  // render-time state adjustment; no effect, no cascading render).
  const [prevPage, setPrevPage] = useState(page);

  if (page !== prevPage) {
    setPrevPage(page);
    setCurrentPage(clampPage(page, numPages));
  }

  const goTo = (next: number) => setCurrentPage(clampPage(next, numPages));
  const atFirst = currentPage <= 1;
  const atLast = numPages !== null && currentPage >= numPages;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-[320px] items-center justify-center overflow-auto rounded-lg border bg-muted/30 p-2">
        {error ? (
          <div role="alert" className="flex flex-col items-center gap-2 p-4 text-center text-sm text-muted-foreground">
            <p>PDF tidak dapat ditampilkan.</p>
            <a
              href={fileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
            >
              <ExternalLink aria-hidden="true" className="size-3.5" />
              Buka di tab baru
            </a>
          </div>
        ) : (
          <Suspense
            fallback={
              <p className="p-4 text-sm text-muted-foreground" role="status">
                Memuat PDF…
              </p>
            }
          >
            <Document
              file={fileUrl}
              onLoadSuccess={({ numPages: total }) => {
                setNumPages(total);
                setCurrentPage((prev) => clampPage(prev, total));
                setLoading(false);
                setError(null);
              }}
              onLoadError={() => {
                setError('Gagal memuat PDF.');
                setLoading(false);
              }}
              onSourceError={() => {
                setError('Gagal memuat PDF.');
                setLoading(false);
              }}
              loading={
                <p className="p-4 text-sm text-muted-foreground" role="status">
                  Memuat PDF…
                </p>
              }
              error={null}
            >
              <Page
                pageNumber={currentPage}
                renderTextLayer
                renderAnnotationLayer
                onRenderError={() => setError('Gagal menampilkan halaman.')}
                loading={
                  <p className="p-4 text-sm text-muted-foreground" role="status">
                    Memuat halaman…
                  </p>
                }
              />
            </Document>
          </Suspense>
        )}
        {loading && !error ? (
          <span className="sr-only" role="status">
            Memuat PDF…
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => goTo(currentPage - 1)}
            disabled={atFirst || numPages === null || Boolean(error)}
            aria-label="Halaman sebelumnya"
          >
            <ChevronLeft aria-hidden="true" className="size-4" />
            Sebelumnya
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => goTo(currentPage + 1)}
            disabled={atLast || numPages === null || Boolean(error)}
            aria-label="Halaman berikutnya"
          >
            Berikutnya
            <ChevronRight aria-hidden="true" className="size-4" />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground" aria-live="polite">
          Hal. {currentPage}
          {numPages ? ` / ${numPages}` : ''}
        </p>
      </div>

      <a
        href={fileUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-xs text-primary underline-offset-4 hover:underline"
      >
        <ExternalLink aria-hidden="true" className="size-3.5" />
        Buka di tab baru
      </a>
    </div>
  );
}

export default PdfViewer;
