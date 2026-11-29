import { useEffect } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const BROKEN_URL = 'https://storage.test/broken.pdf';

// Mock react-pdf so no real pdf.js / suspense runs in jsdom; worker wiring is
// verified separately by source inspection in pdf-viewer.worker.test.ts.
vi.mock('react-pdf', () => ({
  pdfjs: { GlobalWorkerOptions: {} },
  Document: ({
    children,
    file,
    onLoadError,
    suspense,
  }: {
    children: React.ReactNode;
    file: string;
    onLoadError?: (error: Error) => void;
    suspense?: boolean;
  }) => {
    useEffect(() => {
      if (file === BROKEN_URL) {
        onLoadError?.(new Error('load failed'));
      }
    }, [file, onLoadError]);

    return (
      <div data-testid="pdf-document" data-suspense={String(suspense)}>
        {children}
      </div>
    );
  },
  Page: ({
    pageNumber,
    suspense,
  }: {
    pageNumber: number;
    suspense?: boolean;
  }) => (
    <div
      data-testid="pdf-page"
      data-page={pageNumber}
      data-suspense={String(suspense)}
    />
  ),
}));

import { PdfViewer } from './pdf-viewer';

describe('PdfViewer', () => {
  it('renders the requested page N with navigation and a single Buka di tab baru link', () => {
    render(<PdfViewer fileUrl="https://storage.test/doc.pdf" page={4} />);

    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-page', '4');
    expect(screen.getByText(/Hal\. 4/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Halaman sebelumnya/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Halaman berikutnya/i })).toBeInTheDocument();

    const links = screen.getAllByRole('link', { name: /Buka di tab baru/i });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', 'https://storage.test/doc.pdf');
    expect(links[0]).toHaveAttribute('target', '_blank');
  });

  it('uses react-pdf non-suspense mode for the document and page', () => {
    render(<PdfViewer fileUrl="https://storage.test/doc.pdf" page={4} />);

    expect(screen.getByTestId('pdf-document')).toHaveAttribute(
      'data-suspense',
      'false',
    );
    expect(screen.getByTestId('pdf-page')).toHaveAttribute(
      'data-suspense',
      'false',
    );
  });

  it('renders the error fallback and fallback link when the document load rejects', () => {
    render(<PdfViewer fileUrl={BROKEN_URL} page={4} />);

    expect(screen.queryByTestId('pdf-document')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Gagal memuat PDF.');

    const links = screen.getAllByRole('link', { name: /Buka di tab baru/i });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', BROKEN_URL);
    expect(links[0]).toHaveAttribute('target', '_blank');
  });

  it('clamps requested page below 1 to 1', () => {
    render(<PdfViewer fileUrl="https://storage.test/doc.pdf" page={0} />);
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-page', '1');
    expect(screen.getByText(/Hal\. 1/)).toBeInTheDocument();
  });
});
