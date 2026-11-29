import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentListItem } from '@/lib/types';
import { DocumentCard } from './document-card';

const document: DocumentListItem = {
  id: '4c0f9d2e-8b1a-4f7c-9d3e-2a6b8c0d1e2f',
  fileName: 'peraturan-perusahaan.pdf',
  fileSize: 2 * 1024 * 1024,
  pageCount: 12,
  status: 'ready',
  expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1_000).toISOString(),
  embeddedChunks: 30,
  totalChunks: 30,
};

const documentAt1030 = {
  ...document,
  expiresAt: '2026-11-22T12:30:00.000Z',
};

afterEach(() => {
  vi.useRealTimers();
});

describe('DocumentCard', () => {
  it('renders the file name, size, page count, and time left', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-22T10:00:00.000Z'));

    render(<DocumentCard document={documentAt1030} />);

    expect(screen.getByText('peraturan-perusahaan.pdf')).toBeInTheDocument();
    expect(screen.getByText(/2 MB/)).toBeInTheDocument();
    expect(screen.getByText(/12 halaman/)).toBeInTheDocument();
    expect(screen.getByText(/2 jam 30 menit/)).toBeInTheDocument();
  });

  it('omits the page count until it is known', () => {
    render(
      <DocumentCard
        document={{ ...document, pageCount: null, status: 'parsing' }}
      />,
    );

    expect(screen.queryByText(/halaman/)).not.toBeInTheDocument();
  });

  it('shows a note that processing will start after upload', () => {
    render(
      <DocumentCard document={{ ...document, status: 'awaiting_upload' }} />,
    );

    expect(
      screen.getByText('Pemrosesan akan dimulai sebentar lagi.'),
    ).toBeInTheDocument();
  });

  it('shows the parsing phase copy', () => {
    render(
      <DocumentCard
        document={{ ...document, status: 'parsing', embeddedChunks: 0 }}
      />,
    );

    expect(screen.getByText('Parsing dokumen…')).toBeInTheDocument();
  });

  it('shows the embedding progress with embedded and total chunk counts', () => {
    render(
      <DocumentCard
        document={{
          ...document,
          status: 'embedding',
          embeddedChunks: 32,
          totalChunks: 120,
        }}
      />,
    );

    expect(screen.getByText('Membuat embedding 32/120')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Membuat embedding 32/120',
    );
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
  });

  it('shows a resume action for a processing document without selecting it', () => {
    const onResume = vi.fn();
    const onSelect = vi.fn();

    render(
      <DocumentCard
        document={{
          ...document,
          status: 'embedding',
          embeddedChunks: 32,
          totalChunks: 120,
        }}
        onResume={onResume}
        onSelect={onSelect}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Lanjutkan pemrosesan peraturan-perusahaan.pdf',
      }),
    );

    expect(onResume).toHaveBeenCalledWith(document.id);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('disables the resume action while another ingest loop is running', () => {
    const onResume = vi.fn();

    render(
      <DocumentCard
        document={{
          ...document,
          status: 'embedding',
          embeddedChunks: 32,
          totalChunks: 120,
        }}
        onResume={onResume}
        resumeDisabled
      />,
    );

    const resume = screen.getByRole('button', {
      name: 'Lanjutkan pemrosesan peraturan-perusahaan.pdf',
    });

    expect(resume).toBeDisabled();

    fireEvent.click(resume);

    expect(onResume).not.toHaveBeenCalled();
  });

  it('does not show a resume action for a ready document', () => {
    render(<DocumentCard document={document} onResume={vi.fn()} />);

    expect(
      screen.queryByRole('button', { name: /Lanjutkan/ }),
    ).not.toBeInTheDocument();
  });

  it('lowercases the countdown when less than a minute is left', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-22T12:29:30.000Z'));

    render(<DocumentCard document={documentAt1030} />);

    expect(screen.getByText('Sisa kurang dari 1 menit')).toBeInTheDocument();
  });

  it('asks for confirmation before deleting a document', async () => {
    const onDelete = vi.fn();
    const onSelect = vi.fn();

    render(
      <DocumentCard
        document={document}
        onDelete={onDelete}
        onSelect={onSelect}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Hapus peraturan-perusahaan.pdf',
      }),
    );

    expect(onDelete).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole('button', { name: 'Hapus dokumen' }));

    expect(onDelete).toHaveBeenCalledWith(document.id);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('does not delete when the confirmation is cancelled', async () => {
    const onDelete = vi.fn();

    render(<DocumentCard document={document} onDelete={onDelete} />);

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Hapus peraturan-perusahaan.pdf',
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Batal' }));

    expect(onDelete).not.toHaveBeenCalled();
  });

  it('does not render a delete action without a handler', () => {
    render(<DocumentCard document={document} />);

    expect(
      screen.queryByRole('button', { name: /Hapus/ }),
    ).not.toBeInTheDocument();
  });

  it('makes the countdown prominent when less than six hours remain', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-22T10:00:00.000Z'));

    render(<DocumentCard document={documentAt1030} />);

    const expiry = screen.getByTestId('document-expiry');

    expect(expiry).toHaveTextContent('Sisa 2 jam 30 menit');
    expect(expiry).toHaveAttribute('data-prominent', 'true');
  });

  it('shows Kedaluwarsa and disables opening or resuming a past-expiry document', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-22T13:00:00.000Z'));

    const onSelect = vi.fn();
    const onResume = vi.fn();

    render(
      <DocumentCard
        document={{ ...documentAt1030, status: 'embedding' }}
        onSelect={onSelect}
        onResume={onResume}
      />,
    );

    expect(screen.getByText('Kedaluwarsa')).toBeInTheDocument();

    fireEvent.click(screen.getByText('peraturan-perusahaan.pdf'));

    expect(onSelect).not.toHaveBeenCalled();

    const resume = screen.getByRole('button', {
      name: 'Lanjutkan pemrosesan peraturan-perusahaan.pdf',
    });

    expect(resume).toBeDisabled();

    fireEvent.click(resume);

    expect(onResume).not.toHaveBeenCalled();
  });

  it('keeps the delete confirmation available for an expired document', async () => {
    const onDelete = vi.fn();

    render(
      <DocumentCard
        document={{ ...document, expiresAt: '2020-01-01T00:00:00.000Z' }}
        onDelete={onDelete}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Hapus peraturan-perusahaan.pdf',
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Hapus dokumen' }));

    expect(onDelete).toHaveBeenCalledWith(document.id);
  });
});
