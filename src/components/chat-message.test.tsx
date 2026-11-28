import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RagSource, RagUIMessage } from '@/lib/types';
import { ChatMessage, collectSourcePages } from './chat-message';

function source(overrides: Partial<RagSource> = {}): RagSource {
  return {
    chunkId: 1,
    page: 14,
    excerpt: 'Pasal 14.',
    similarity: 0.9,
    ...overrides,
  };
}

function assistantMessage(parts: RagUIMessage['parts']): RagUIMessage {
  return { id: 'a1', role: 'assistant', parts };
}

function withSources(text: string, sources: RagSource[]): RagUIMessage['parts'] {
  return [
    { type: 'data-sources', id: 'sources', data: sources },
    { type: 'text', text },
  ];
}

describe('ChatMessage citation markers', () => {
  it('renders [Halaman N] markers in text as clickable buttons', () => {
    render(
      <ChatMessage
        message={assistantMessage(withSources('Cuti empat hari [Halaman 14].', [source()]))}
        onOpenPage={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: /\[Halaman 14\]/ })).toBeInTheDocument();
  });

  it('clicking a marker calls onOpenPage with the page', () => {
    const onOpenPage = vi.fn();

    render(
      <ChatMessage
        message={assistantMessage(withSources('Lihat [Halaman 14].', [source()]))}
        onOpenPage={onOpenPage}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /\[Halaman 14\]/ }));

    expect(onOpenPage).toHaveBeenCalledWith(14);
  });

  it.each([
    '[Halaman 0]',
    '[Halaman -3]',
    '[Halaman 1.5]',
    '[Halaman abc]',
    '[Halaman]',
    '[Halaman 999]',
  ])('does not render invalid marker %s as a button', (marker) => {
    render(
      <ChatMessage
        message={assistantMessage(withSources(`Teks ${marker} teks.`, [source()]))}
        onOpenPage={vi.fn()}
      />,
    );

    // Only the "Sumber" chip may be a button; no citation button for invalid markers.
    expect(screen.queryByRole('button', { name: new RegExp(marker.replace(/[[\]]/g, '\\$&')) })).not.toBeInTheDocument();
  });

  it('marker for a page not present in data-sources is not a button', () => {
    render(
      <ChatMessage
        message={assistantMessage(withSources('Lihat [Halaman 99].', [source({ page: 14 })]))}
        onOpenPage={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: /\[Halaman 99\]/ })).not.toBeInTheDocument();
  });

  it('a missing data-sources part means no sources and no marker buttons', () => {
    render(
      <ChatMessage
        message={assistantMessage([{ type: 'text', text: 'Cuti empat hari [Halaman 14].' }])}
        onOpenPage={vi.fn()}
      />,
    );

    expect(screen.queryByText('Sumber:')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /\[Halaman 14\]/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Cuti empat hari/)).toBeInTheDocument();
  });

  it('keeps surrounding text around a marker', () => {
    render(
      <ChatMessage
        message={assistantMessage(withSources('Awal [Halaman 14] akhir.', [source()]))}
        onOpenPage={vi.fn()}
      />,
    );

    expect(screen.getByText(/Awal/)).toBeInTheDocument();
    expect(screen.getByText(/akhir\./)).toBeInTheDocument();
  });
});

describe('collectSourcePages', () => {
  it('collects, filters (integer >= 1), dedupes, sorts', () => {
    const parts = [
      { type: 'data-sources', id: 'sources', data: [source({ page: 7 }), source({ chunkId: 2, page: 4 }), source({ chunkId: 3, page: 4 })] },
      { type: 'data-sources', id: 'sources2', data: [source({ page: 0 }), source({ chunkId: 9, page: 2.5 }), source({ chunkId: 10, page: 1 })] },
      { type: 'text', text: 'x' },
    ] as RagUIMessage['parts'];

    expect(collectSourcePages(parts)).toEqual([1, 4, 7]);
  });
});
