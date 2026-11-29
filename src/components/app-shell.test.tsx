import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentListItem } from '@/lib/types';
import { AppShell } from './app-shell';

const { useDocumentsMock, useIngestMock } = vi.hoisted(() => ({
  useDocumentsMock: vi.fn(),
  useIngestMock: vi.fn(),
}));

vi.mock('@/hooks/use-documents', () => ({
  useDocuments: useDocumentsMock,
}));

vi.mock('@/hooks/use-ingest', () => ({
  useIngest: useIngestMock,
}));

const document: DocumentListItem = {
  id: '0b0f8f3a-2a6a-4e5a-9d2a-4f6c1c2a9b7e',
  fileName: 'peraturan-perusahaan.pdf',
  fileSize: 2 * 1024 * 1024,
  pageCount: 12,
  status: 'ready',
  expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1_000).toISOString(),
  embeddedChunks: 30,
  totalChunks: 30,
};

type IngestErrorState = {
  documentId: string;
  code: string;
  message: string;
  retryAfter?: number;
  retryable: boolean;
};

function hookState(
  overrides: Partial<{
    documents: DocumentListItem[];
    expiredDocuments: DocumentListItem[];
    loading: boolean;
    error: string | null;
    refresh: () => Promise<void>;
    uploadPdf: (file: File) => Promise<string | null>;
    deleteDocument: (documentId: string) => Promise<boolean>;
    updateDocumentProgress: (
      id: string,
      progress: {
        status: DocumentListItem['status'];
        pageCount: number | null;
        embeddedChunks: number;
        totalChunks: number;
      },
    ) => void;
  }> = {},
) {
  return {
    documents: [],
    expiredDocuments: [],
    loading: false,
    error: null,
    refresh: vi.fn(),
    uploadPdf: vi.fn(),
    deleteDocument: vi.fn().mockResolvedValue(true),
    updateDocumentProgress: vi.fn(),
    ...overrides,
  };
}

function ingestState(
  overrides: Partial<{
    progress: {
      documentId: string;
      status: DocumentListItem['status'];
      pageCount: number | null;
      totalChunks: number;
      embeddedChunks: number;
      remaining: number;
    } | null;
    isRunning: boolean;
    error: IngestErrorState | null;
    start: (id?: string) => Promise<void>;
    resume: () => Promise<void>;
  }> = {},
) {
  return {
    progress: null,
    isRunning: false,
    error: null,
    start: vi.fn().mockResolvedValue(undefined),
    resume: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

beforeEach(() => {
  useDocumentsMock.mockReturnValue(hookState());
  useIngestMock.mockReturnValue(ingestState());
});

afterEach(() => {
  vi.useRealTimers();
});

describe('AppShell', () => {
  it('shows the sidebar empty state when there are no documents', () => {
    render(<AppShell />);

    expect(
      screen.getByText('Unggah PDF pertama Anda untuk mulai bertanya.'),
    ).toBeInTheDocument();
  });

  it('shows the chat empty state and the unselected header', () => {
    render(<AppShell />);

    expect(
      screen.getByText(
        'Pilih dokumen di kiri, lalu tanyakan apa saja tentang isinya.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Pilih dokumen' }),
    ).toBeInTheDocument();
  });

  it('shows the upload limits copy', () => {
    render(<AppShell />);

    expect(
      screen.getByText(
        'PDF maks. 15 MB, 100 halaman. Dokumen dihapus otomatis setelah 24 jam.',
      ),
    ).toBeInTheDocument();
  });

  it('opens the selected document in the chat header', () => {
    useDocumentsMock.mockReturnValue(hookState({ documents: [document] }));

    render(<AppShell />);

    fireEvent.click(screen.getByText('peraturan-perusahaan.pdf'));

    expect(
      screen.getByRole('heading', { name: 'peraturan-perusahaan.pdf' }),
    ).toBeInTheDocument();
  });

  it('selects a document after a successful upload', async () => {
    const uploadPdf = vi.fn().mockResolvedValue(document.id);

    useDocumentsMock.mockReturnValue(
      hookState({ documents: [document], uploadPdf }),
    );

    const { container } = render(<AppShell />);
    const input = container.querySelector<HTMLInputElement>(
      'input[type="file"]',
    );

    fireEvent.change(input!, {
      target: {
        files: [
          new File(['%PDF-1.7'], 'peraturan-perusahaan.pdf', {
            type: 'application/pdf',
          }),
        ],
      },
    });

    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'peraturan-perusahaan.pdf' }),
      ).toBeInTheDocument(),
    );

    expect(uploadPdf).toHaveBeenCalledTimes(1);
  });

  it('starts ingest with the new document id after a successful upload', async () => {
    const start = vi.fn().mockResolvedValue(undefined);
    const uploadPdf = vi.fn().mockResolvedValue(document.id);

    useDocumentsMock.mockReturnValue(
      hookState({ documents: [document], uploadPdf }),
    );
    useIngestMock.mockReturnValue(ingestState({ start }));

    const { container } = render(<AppShell />);
    const input = container.querySelector<HTMLInputElement>(
      'input[type="file"]',
    );

    fireEvent.change(input!, {
      target: {
        files: [
          new File(['%PDF-1.7'], 'peraturan-perusahaan.pdf', {
            type: 'application/pdf',
          }),
        ],
      },
    });

    await waitFor(() => expect(start).toHaveBeenCalledWith(document.id));
  });

  it('shows parsing immediately after upload before the first ingest response', async () => {
    const start = vi.fn().mockReturnValue(new Promise(() => {}));
    const uploadPdf = vi.fn().mockResolvedValue(document.id);

    useDocumentsMock.mockReturnValue(
      hookState({
        documents: [
          {
            ...document,
            pageCount: null,
            status: 'awaiting_upload',
            embeddedChunks: 0,
            totalChunks: 0,
          },
        ],
        uploadPdf,
      }),
    );
    useIngestMock.mockReturnValue(ingestState({ start }));

    const { container } = render(<AppShell />);
    const input = container.querySelector<HTMLInputElement>(
      'input[type="file"]',
    );

    fireEvent.change(input!, {
      target: {
        files: [
          new File(['%PDF-1.7'], 'peraturan-perusahaan.pdf', {
            type: 'application/pdf',
          }),
        ],
      },
    });

    await waitFor(() => expect(start).toHaveBeenCalledWith(document.id));
    await screen.findByText('Parsing dokumen…');

    expect(
      screen.queryByText('Pemrosesan akan dimulai sebentar lagi.'),
    ).not.toBeInTheDocument();
  });

  it('shows a resume action for a processing document without auto-starting', () => {
    const start = vi.fn().mockResolvedValue(undefined);

    useDocumentsMock.mockReturnValue(
      hookState({
        documents: [
          {
            ...document,
            status: 'embedding',
            embeddedChunks: 32,
            totalChunks: 120,
          },
        ],
      }),
    );
    useIngestMock.mockReturnValue(ingestState({ start }));

    render(<AppShell />);

    expect(start).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Lanjutkan pemrosesan peraturan-perusahaan.pdf',
      }),
    );

    expect(start).toHaveBeenCalledWith(document.id);
  });

  it('shows the AI busy banner and resumes the failed document', () => {
    const resume = vi.fn().mockResolvedValue(undefined);
    const message =
      'Layanan AI sedang sibuk. Progres tersimpan. Coba lagi dalam 20 detik.';

    useDocumentsMock.mockReturnValue(hookState({ documents: [document] }));
    useIngestMock.mockReturnValue(
      ingestState({
        resume,
        error: {
          documentId: document.id,
          code: 'AI_RATE_LIMITED',
          message,
          retryAfter: 20,
          retryable: true,
        },
      }),
    );

    render(<AppShell />);

    expect(screen.getByText(message)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Lanjutkan pemrosesan peraturan-perusahaan.pdf',
      }),
    );

    expect(resume).toHaveBeenCalledTimes(1);
  });

  it('hides the sidebar resume action for a non-retryable error', () => {
    useDocumentsMock.mockReturnValue(hookState({ documents: [document] }));
    useIngestMock.mockReturnValue(
      ingestState({
        error: {
          documentId: document.id,
          code: 'PDF_NO_TEXT',
          message:
            'PDF ini tidak mengandung teks yang bisa dibaca (kemungkinan hasil scan). OCR belum didukung.',
          retryable: false,
        },
      }),
    );

    render(<AppShell />);

    expect(
      screen.getByText(
        'PDF ini tidak mengandung teks yang bisa dibaca (kemungkinan hasil scan). OCR belum didukung.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Lanjutkan/ }),
    ).not.toBeInTheDocument();
  });

  it('applies ingest progress to the document list and refreshes when ready', () => {
    const updateDocumentProgress = vi.fn();
    const refresh = vi.fn().mockResolvedValue(undefined);
    const progress = {
      documentId: document.id,
      status: 'embedding' as const,
      pageCount: 12,
      totalChunks: 120,
      embeddedChunks: 32,
      remaining: 88,
    };

    useDocumentsMock.mockReturnValue(
      hookState({
        documents: [{ ...document, status: 'embedding' }],
        updateDocumentProgress,
        refresh,
      }),
    );
    useIngestMock.mockReturnValue(ingestState({ progress }));

    const { rerender } = render(<AppShell />);

    expect(updateDocumentProgress).toHaveBeenCalledWith(document.id, progress);

    useIngestMock.mockReturnValue(
      ingestState({ progress: { ...progress, status: 'ready', remaining: 0 } }),
    );

    rerender(<AppShell />);

    expect(refresh).toHaveBeenCalled();
  });

  it('shows a load error with a retry action', () => {
    const refresh = vi.fn();

    useDocumentsMock.mockReturnValue(
      hookState({ error: 'Gagal memuat dokumen. Coba lagi.', refresh }),
    );

    render(<AppShell />);

    expect(
      screen.getByText('Gagal memuat dokumen. Coba lagi.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps the expired state after a poll drops the selected document', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-22T10:00:00.000Z'));

    const expiringDocument: DocumentListItem = {
      ...document,
      expiresAt: '2026-11-22T10:01:00.000Z',
    };

    useDocumentsMock.mockReturnValue(
      hookState({ documents: [expiringDocument] }),
    );

    const { rerender } = render(<AppShell />);

    fireEvent.click(screen.getByText('peraturan-perusahaan.pdf'));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });

    expect(
      screen.getByText('Dokumen sudah kedaluwarsa dan dihapus.'),
    ).toBeInTheDocument();

    useDocumentsMock.mockReturnValue(
      hookState({
        documents: [],
        expiredDocuments: [expiringDocument],
      }),
    );
    rerender(<AppShell />);

    expect(
      screen.getByText('Dokumen sudah kedaluwarsa dan dihapus.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Pertanyaan')).toBeDisabled();
  });

  it('keeps the expired state at the server expiry for an uploaded document', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-22T10:00:00.000Z'));

    const uploadPdf = vi.fn().mockResolvedValue(document.id);

    useDocumentsMock.mockReturnValue(hookState({ uploadPdf }));

    const { container, rerender } = render(<AppShell />);
    const input = container.querySelector<HTMLInputElement>(
      'input[type="file"]',
    );

    fireEvent.change(input!, {
      target: {
        files: [
          new File(['%PDF-1.7'], 'peraturan-perusahaan.pdf', {
            type: 'application/pdf',
          }),
        ],
      },
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    // The server TTL starts when the row is created, before the upload
    // finishes, so the authoritative expiry is earlier than upload + 24h.
    const serverRow: DocumentListItem = {
      ...document,
      expiresAt: '2026-11-22T10:01:00.000Z',
    };

    useDocumentsMock.mockReturnValue(
      hookState({ documents: [serverRow], uploadPdf }),
    );
    rerender(<AppShell />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });

    expect(
      screen.getByText('Dokumen sudah kedaluwarsa dan dihapus.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Pertanyaan')).toBeDisabled();

    useDocumentsMock.mockReturnValue(
      hookState({
        documents: [],
        expiredDocuments: [serverRow],
        uploadPdf,
      }),
    );
    rerender(<AppShell />);

    expect(
      screen.getByText('Dokumen sudah kedaluwarsa dan dihapus.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Pertanyaan')).toBeDisabled();
  });

  it('clears the chat after deleting the selected document', async () => {
    const deleteDocument = vi.fn().mockResolvedValue(true);

    useDocumentsMock.mockReturnValue(
      hookState({ documents: [document], deleteDocument }),
    );

    render(<AppShell />);

    fireEvent.click(screen.getByText('peraturan-perusahaan.pdf'));

    expect(
      screen.getByRole('heading', { name: 'peraturan-perusahaan.pdf' }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Hapus peraturan-perusahaan.pdf',
      }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Hapus dokumen' }),
    );

    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'Pilih dokumen' }),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByText(
        'Pilih dokumen di kiri, lalu tanyakan apa saja tentang isinya.',
      ),
    ).toBeInTheDocument();
  });

  it('clears the selection from the expired chat action', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-22T10:00:00.000Z'));

    const expiringDocument: DocumentListItem = {
      ...document,
      expiresAt: '2026-11-22T10:01:00.000Z',
    };

    useDocumentsMock.mockReturnValue(
      hookState({ documents: [expiringDocument] }),
    );

    render(<AppShell />);

    fireEvent.click(screen.getByText('peraturan-perusahaan.pdf'));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Pilih dokumen lain' }));

    expect(
      screen.getByRole('heading', { name: 'Pilih dokumen' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Pilih dokumen di kiri, lalu tanyakan apa saja tentang isinya.',
      ),
    ).toBeInTheDocument();
  });

  it('does not clear a newer selection when an earlier delete resolves', async () => {
    const otherDocument: DocumentListItem = {
      ...document,
      id: '11111111-1111-4111-8111-111111111111',
      fileName: 'lain.pdf',
    };
    let resolveDelete: (deleted: boolean) => void = () => {};
    const deleteDocument = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveDelete = resolve;
        }),
    );

    useDocumentsMock.mockReturnValue(
      hookState({ documents: [document, otherDocument], deleteDocument }),
    );

    render(<AppShell />);

    fireEvent.click(screen.getByText('peraturan-perusahaan.pdf'));
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Hapus peraturan-perusahaan.pdf',
      }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Hapus dokumen' }),
    );

    fireEvent.click(screen.getByText('lain.pdf'));

    expect(
      screen.getByRole('heading', { name: 'lain.pdf' }),
    ).toBeInTheDocument();

    await act(async () => {
      resolveDelete(true);
      await Promise.resolve();
    });

    expect(
      screen.getByRole('heading', { name: 'lain.pdf' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Pilih dokumen' }),
    ).not.toBeInTheDocument();
  });

  it('confirms and deletes a document from the sidebar', async () => {
    const deleteDocument = vi.fn().mockResolvedValue(true);

    useDocumentsMock.mockReturnValue(
      hookState({ documents: [document], deleteDocument }),
    );

    render(<AppShell />);

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Hapus peraturan-perusahaan.pdf',
      }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Hapus dokumen' }),
    );

    expect(deleteDocument).toHaveBeenCalledWith(document.id);
  });
});
