import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_EXPIRED_MESSAGE } from '@/lib/chat-errors';
import type { DocumentStatus, RagUIMessage } from '@/lib/types';
import { ChatPanel } from './chat-panel';
import { Composer } from './composer';

// Avoid executing pdf.js in jsdom.
vi.mock('@/components/pdf-viewer', () => {
  const PdfViewerStub = ({ fileUrl, page }: { fileUrl: string; page: number }) => (
    <div data-testid="pdf-viewer" data-file-url={fileUrl} data-page={page} />
  );

  return { PdfViewer: PdfViewerStub, default: PdfViewerStub };
});

const DOCUMENT_ID = '0b0f8f3a-2a6a-4e5a-9d2a-4f6c1c2a9b7e';
const OTHER_DOCUMENT_ID = '7a4f0c1e-1111-4e5a-9d2a-4f6c1c2a9b7e';

const NO_SELECTION_COPY =
  'Pilih dokumen di kiri, lalu tanyakan apa saja tentang isinya.';

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

function historyResponse(messages: RagUIMessage[]) {
  return jsonResponse({ messages });
}

function assistantMessage(
  id: string,
  parts: RagUIMessage['parts'],
): RagUIMessage {
  return { id, role: 'assistant', parts };
}

function userMessage(id: string, text: string): RagUIMessage {
  return { id, role: 'user', parts: [{ type: 'text', text }] };
}

const MESSAGES_WITH_SOURCE: RagUIMessage[] = [
  assistantMessage('a1', [
    {
      type: 'data-sources',
      id: 'sources',
      data: [{ chunkId: 1, page: 4, excerpt: 'cuti', similarity: 0.9 }],
    },
    { type: 'text', text: 'Empat hari kerja [Halaman 4].' },
  ]),
];

/** History with a page-4 source; `file-url` resolves to the given response. */
function mockPdfPreviewRoutes(fileUrlResponse: Response) {
  fetchMock.mockImplementation(
    (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);

      if (
        url === `/api/documents/${DOCUMENT_ID}/file-url` &&
        init?.method === 'POST'
      ) {
        return Promise.resolve(fileUrlResponse);
      }

      if (url === `/api/documents/${DOCUMENT_ID}/messages`) {
        return Promise.resolve(historyResponse(MESSAGES_WITH_SOURCE));
      }

      return Promise.resolve(jsonResponse({}, 404));
    },
  );
}

function mockFetchRoutes({
  historyByDocument = new Map<string, RagUIMessage[]>(),
  chatStatus = 200,
}: {
  historyByDocument?: Map<string, RagUIMessage[]>;
  chatStatus?: number;
} = {}) {
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = String(input);

    if (url === '/api/chat') {
      if (chatStatus !== 200) {
        return Promise.resolve(
          jsonResponse(
            { error: { code: 'X', message: 'technical detail' } },
            chatStatus,
          ),
        );
      }

      return Promise.resolve(
        jsonResponse({}, 200),
      );
    }

    const match = url.match(/\/api\/documents\/([^/]+)\/messages$/);

    if (match) {
      return Promise.resolve(
        historyResponse(historyByDocument.get(match[1]) ?? []),
      );
    }

    return Promise.resolve(jsonResponse({}, 404));
  });
}

function renderPanel({
  documentId = DOCUMENT_ID,
  fileName = 'peraturan-perusahaan.pdf',
  status = 'ready' as DocumentStatus,
  expiresAt = null as string | null,
  onSelectOther = undefined as (() => void) | undefined,
} = {}) {
  return render(
    <ChatPanel
      documentId={documentId}
      fileName={fileName}
      status={status}
      expiresAt={expiresAt}
      onSelectOther={onSelectOther}
    />,
  );
}

async function findEnabledComposer() {
  return waitFor(() => {
    const element = screen.getByLabelText('Pertanyaan');
    expect(element).toBeEnabled();
    return element;
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  mockFetchRoutes();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ChatPanel', () => {
  it('renders the document name and a disabled composer until status is ready', async () => {
    renderPanel({ status: 'parsing' });

    expect(
      screen.getByRole('heading', { name: 'peraturan-perusahaan.pdf' }),
    ).toBeInTheDocument();

    const composer = await screen.findByLabelText('Pertanyaan');
    expect(composer).toBeDisabled();

    expect(
      screen.getByRole('button', { name: 'Kirim' }),
    ).toBeDisabled();
  });

  it('enables the composer when the document is ready', async () => {
    renderPanel({ status: 'ready' });

    await findEnabledComposer();
  });

  it('loads history once per document and renders assistant text', async () => {
    mockFetchRoutes({
      historyByDocument: new Map([
        [
          DOCUMENT_ID,
          [
            userMessage('u1', 'Berapa hari cuti menikah?'),
            assistantMessage('a1', [{ type: 'text', text: 'Empat hari kerja.' }]),
          ],
        ],
      ]),
    });

    renderPanel();

    expect(await screen.findByText('Empat hari kerja.')).toBeInTheDocument();
    expect(screen.getByText('Berapa hari cuti menikah?')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/documents/${DOCUMENT_ID}/messages`,
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('renders data-sources parts as a deduplicated "Sumber: Hal. N" row', async () => {
    mockFetchRoutes({
      historyByDocument: new Map([
        [
          DOCUMENT_ID,
          [
            assistantMessage('a1', [
              {
                type: 'data-sources',
                id: 'sources',
                data: [
                  { chunkId: 1, page: 4, excerpt: 'cuti menikah', similarity: 0.9 },
                  { chunkId: 2, page: 4, excerpt: 'lain', similarity: 0.8 },
                  { chunkId: 3, page: 7, excerpt: 'lain lagi', similarity: 0.7 },
                ],
              },
              { type: 'text', text: 'Empat hari kerja.' },
            ]),
          ],
        ],
      ]),
    });

    renderPanel();

    expect(await screen.findByText('Empat hari kerja.')).toBeInTheDocument();
    expect(screen.getByText('Sumber: Hal. 4, 7')).toBeInTheDocument();
  });

  it('renders text parts in order and ignores unknown parts safely', async () => {
    const unknownPart = {
      type: 'data-something-else',
      data: { anything: true },
    } as unknown as RagUIMessage['parts'][number];

    mockFetchRoutes({
      historyByDocument: new Map([
        [
          DOCUMENT_ID,
          [
            assistantMessage('a1', [
              { type: 'text', text: 'Pertama.' },
              unknownPart,
              { type: 'text', text: 'Kedua.' },
            ]),
          ],
        ],
      ]),
    });

    renderPanel();

    const first = await screen.findByText('Pertama.');
    const second = screen.getByText('Kedua.');

    expect(
      first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows a friendly error banner with retry for rate limiting (429)', async () => {
    mockFetchRoutes({ chatStatus: 429 });

    renderPanel();

    const composer = await findEnabledComposer();

    fireEvent.change(composer, { target: { value: 'Pertanyaan?' } });
    fireEvent.keyDown(composer, { key: 'Enter' });

    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('Terlalu banyak permintaan');
    expect(banner).not.toHaveTextContent('technical detail');
    expect(
      screen.getByRole('button', { name: 'Coba lagi' }),
    ).toBeInTheDocument();
  });

  it('shows the expired copy, disables the composer, and offers another document (410)', async () => {
    mockFetchRoutes({ chatStatus: 410 });

    const onSelectOther = vi.fn();

    renderPanel({ onSelectOther });

    const composer = await findEnabledComposer();

    fireEvent.change(composer, { target: { value: 'Pertanyaan?' } });
    fireEvent.keyDown(composer, { key: 'Enter' });

    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('Dokumen sudah kedaluwarsa dan dihapus.');
    expect(
      screen.queryByRole('button', { name: 'Coba lagi' }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText('Pertanyaan')).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Pilih dokumen lain' }));

    expect(onSelectOther).toHaveBeenCalledTimes(1);
  });

  it('shows the expired state and disables the composer for a past expiresAt', async () => {
    const onSelectOther = vi.fn();

    renderPanel({
      expiresAt: '2020-01-01T00:00:00.000Z',
      onSelectOther,
    });

    expect(await screen.findByText(CHAT_EXPIRED_MESSAGE)).toBeInTheDocument();
    expect(screen.getByLabelText('Pertanyaan')).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Pilih dokumen lain' }));

    expect(onSelectOther).toHaveBeenCalledTimes(1);
  });

  it('shows the remaining time in the header and highlights it under six hours', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-22T10:00:00.000Z'));

    renderPanel({ expiresAt: '2026-11-22T14:00:00.000Z' });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const expiry = screen.getByTestId('chat-expiry');

    expect(expiry).toHaveTextContent('Sisa 4 jam');
    expect(expiry).toHaveAttribute('data-prominent', 'true');
  });

  it('switches to the expired state when expiry passes while the document is open', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-22T10:00:00.000Z'));

    renderPanel({ expiresAt: '2026-11-22T10:01:00.000Z' });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByLabelText('Pertanyaan')).toBeEnabled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });

    expect(screen.getByText(CHAT_EXPIRED_MESSAGE)).toBeInTheDocument();
    expect(screen.getByLabelText('Pertanyaan')).toBeDisabled();
  });

  it('shows a friendly generic error banner with retry', async () => {
    mockFetchRoutes({ chatStatus: 500 });

    renderPanel();

    const composer = await findEnabledComposer();

    fireEvent.change(composer, { target: { value: 'Pertanyaan?' } });
    fireEvent.keyDown(composer, { key: 'Enter' });

    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('Terjadi kesalahan');
    expect(banner).not.toHaveTextContent('technical detail');
    expect(
      screen.getByRole('button', { name: 'Coba lagi' }),
    ).toBeInTheDocument();
  });

  it('remounts when documentId changes and reloads initial messages', async () => {
    mockFetchRoutes({
      historyByDocument: new Map([
        [DOCUMENT_ID, [assistantMessage('a1', [{ type: 'text', text: 'Jawaban dokumen A.' }])]],
        [OTHER_DOCUMENT_ID, [assistantMessage('b1', [{ type: 'text', text: 'Jawaban dokumen B.' }])]],
      ]),
    });

    const { rerender } = renderPanel({ documentId: DOCUMENT_ID });

    expect(await screen.findByText('Jawaban dokumen A.')).toBeInTheDocument();

    rerender(
      <ChatPanel
        documentId={OTHER_DOCUMENT_ID}
        fileName="dokumen-b.pdf"
        status="ready"
      />,
    );

    expect(await screen.findByText('Jawaban dokumen B.')).toBeInTheDocument();
    expect(screen.queryByText('Jawaban dokumen A.')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/documents/${OTHER_DOCUMENT_ID}/messages`,
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('preserves the exact no-selection copy when no document is selected', () => {
    render(
      <ChatPanel documentId={null} fileName={null} status="awaiting_upload" />,
    );

    expect(screen.getByText(NO_SELECTION_COPY)).toBeInTheDocument();
  });

  it('marks the streaming answer region as aria-live polite', async () => {
    renderPanel();

    await findEnabledComposer();

    const liveRegions = document.querySelectorAll('[aria-live="polite"]');
    expect(liveRegions.length).toBeGreaterThan(0);
  });
});

describe('Composer', () => {
  it('sends trimmed input via sendMessage and ignores empty input', () => {
    const sendMessage = vi.fn();

    render(<Composer sendMessage={sendMessage} disabled={false} streaming={false} />);

    const textarea = screen.getByLabelText('Pertanyaan');

    fireEvent.change(textarea, { target: { value: '   Berapa hari cuti menikah?   ' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith({ text: 'Berapa hari cuti menikah?' });
    expect(textarea).toHaveValue('');

    fireEvent.change(textarea, { target: { value: '   ' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });

    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('inserts a newline with Shift+Enter instead of sending', () => {
    const sendMessage = vi.fn();

    render(<Composer sendMessage={sendMessage} disabled={false} streaming={false} />);

    const textarea = screen.getByLabelText('Pertanyaan');

    fireEvent.change(textarea, { target: { value: 'baris satu' } });
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true });

    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('disables the composer while streaming and exposes a stop button', () => {
    const sendMessage = vi.fn();
    const onStop = vi.fn();

    render(<Composer sendMessage={sendMessage} disabled streaming onStop={onStop} />);

    expect(screen.getByLabelText('Pertanyaan')).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Hentikan' }));

    expect(onStop).toHaveBeenCalledTimes(1);
  });
});

describe('ChatPanel PDF preview wiring', () => {
  it('clicking a source chip fetches the file URL and opens the dialog at that page', async () => {
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);

      if (url === `/api/documents/${DOCUMENT_ID}/file-url` && init?.method === 'POST') {
        return Promise.resolve(jsonResponse({ url: 'https://storage.test/signed.pdf' }));
      }

      if (url === `/api/documents/${DOCUMENT_ID}/messages`) {
        return Promise.resolve(
          historyResponse([
            assistantMessage('a1', [
              {
                type: 'data-sources',
                id: 'sources',
                data: [{ chunkId: 1, page: 4, excerpt: 'cuti', similarity: 0.9 }],
              },
              { type: 'text', text: 'Empat hari kerja [Halaman 4].' },
            ]),
          ]),
        );
      }

      return Promise.resolve(jsonResponse({}, 404));
    });

    renderPanel();

    const chip = await screen.findByRole('button', { name: 'Hal. 4' });
    fireEvent.click(chip);

    const viewer = await screen.findByTestId('pdf-viewer');
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/documents/${DOCUMENT_ID}/file-url`,
      expect.objectContaining({ method: 'POST' }),
    );
    expect(viewer).toHaveAttribute('data-page', '4');
    expect(viewer).toHaveAttribute('data-file-url', 'https://storage.test/signed.pdf');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('shows the expired message when file-url returns 410 DOC_EXPIRED', async () => {
    mockPdfPreviewRoutes(
      jsonResponse(
        {
          error: {
            code: 'DOC_EXPIRED',
            message: 'Dokumen sudah kedaluwarsa dan dihapus.',
          },
        },
        410,
      ),
    );

    renderPanel();

    fireEvent.click(await screen.findByRole('button', { name: 'Hal. 4' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Dokumen sudah kedaluwarsa dan dihapus.',
    );
    expect(screen.queryByTestId('pdf-viewer')).not.toBeInTheDocument();
  });

  it('shows the retry window when file-url is rate limited (429)', async () => {
    mockPdfPreviewRoutes(
      jsonResponse(
        {
          error: {
            code: 'RATE_LIMITED',
            message: 'Terlalu banyak permintaan.',
            retryAfter: 30,
          },
        },
        429,
      ),
    );

    renderPanel();

    fireEvent.click(await screen.findByRole('button', { name: 'Hal. 4' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Terlalu banyak permintaan. Coba lagi dalam 30 detik.',
    );
    expect(screen.queryByTestId('pdf-viewer')).not.toBeInTheDocument();
  });

  it('shows generic copy for an unknown file-url failure', async () => {
    mockPdfPreviewRoutes(
      jsonResponse(
        { error: { code: 'INTERNAL_ERROR', message: 'Terjadi kesalahan pada server.' } },
        500,
      ),
    );

    renderPanel();

    fireEvent.click(await screen.findByRole('button', { name: 'Hal. 4' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'PDF tidak dapat ditampilkan. Coba lagi.',
    );
  });
});
