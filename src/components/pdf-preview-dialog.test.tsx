import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// The dynamic PdfViewer must not execute in jsdom for the dialog shell test.
vi.mock('@/components/pdf-viewer', () => {
  const PdfViewerStub = ({ fileUrl, page }: { fileUrl: string; page: number }) => (
    <div data-testid="pdf-viewer" data-file-url={fileUrl} data-page={page} />
  );

  return { PdfViewer: PdfViewerStub, default: PdfViewerStub };
});

const dialogSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'pdf-preview-dialog.tsx'),
  'utf8',
);

describe('PdfPreviewDialog', () => {
  it('is a client component', () => {
    expect(dialogSource).toContain("'use client'");
  });

  it('dynamically imports PdfViewer with ssr: false', () => {
    expect(dialogSource).toContain('next/dynamic');
    expect(dialogSource).toMatch(/dynamic\s*\(/);
    expect(dialogSource).toContain('ssr: false');
    expect(dialogSource).toMatch(/import\(\s*['"]@\/components\/pdf-viewer['"]\s*\)/);
    // pdf.js itself is never imported at module top level in the dialog.
    expect(dialogSource).not.toMatch(/from ['"]react-pdf['"]/);
    expect(dialogSource).not.toMatch(/from ['"]pdfjs-dist['"]/);
  });

  it('renders the viewer at the requested page when open', async () => {
    const { PdfPreviewDialog } = await import('./pdf-preview-dialog');

    render(
      <PdfPreviewDialog
        open
        onOpenChange={vi.fn()}
        fileUrl="https://storage.test/file.pdf"
        page={4}
      />,
    );

    const viewer = await screen.findByTestId('pdf-viewer');
    expect(viewer).toHaveAttribute('data-page', '4');
    expect(viewer).toHaveAttribute('data-file-url', 'https://storage.test/file.pdf');
  });

  it('renders nothing when closed', async () => {
    const { PdfPreviewDialog } = await import('./pdf-preview-dialog');

    render(
      <PdfPreviewDialog
        open={false}
        onOpenChange={vi.fn()}
        fileUrl="https://storage.test/file.pdf"
        page={4}
      />,
    );

    expect(screen.queryByTestId('pdf-viewer')).not.toBeInTheDocument();
  });
});
