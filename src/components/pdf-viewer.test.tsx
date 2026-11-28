import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// Mock react-pdf so no real pdf.js / suspense runs in jsdom; worker wiring is
// verified separately by source inspection in pdf-viewer.worker.test.ts.
vi.mock('react-pdf', () => ({
  pdfjs: { GlobalWorkerOptions: {} },
  Document: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="pdf-document">{children}</div>
  ),
  Page: ({ pageNumber }: { pageNumber: number }) => (
    <div data-testid="pdf-page" data-page={pageNumber} />
  ),
}));

import { PdfViewer } from './pdf-viewer';

describe('PdfViewer', () => {
  it('renders the requested page N with navigation, loading region, and Buka di tab baru', () => {
    render(<PdfViewer fileUrl="https://storage.test/doc.pdf" page={4} />);

    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-page', '4');
    expect(screen.getByText(/Hal\. 4/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Halaman sebelumnya/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Halaman berikutnya/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Buka di tab baru/i })).toHaveAttribute(
      'href',
      'https://storage.test/doc.pdf',
    );
    expect(screen.getByRole('link', { name: /Buka di tab baru/i })).toHaveAttribute('target', '_blank');
  });

  it('clamps requested page below 1 to 1', () => {
    render(<PdfViewer fileUrl="https://storage.test/doc.pdf" page={0} />);
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-page', '1');
    expect(screen.getByText(/Hal\. 1/)).toBeInTheDocument();
  });
});
