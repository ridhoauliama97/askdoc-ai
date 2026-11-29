import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RagSource, RagUIMessage } from '@/lib/types';
import { ChatMessage } from './chat-message';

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

afterEach(() => {
  vi.restoreAllMocks();
});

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

describe('ChatMessage source row de-duplication', () => {
  it('hides the source row when the only source page is cited inline', () => {
    render(
      <ChatMessage
        message={assistantMessage(
          withSources('Cuti empat hari [Halaman 14].', [source()]),
        )}
        onOpenPage={vi.fn()}
      />,
    );

    expect(screen.queryByText('Sumber:')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /\[Halaman 14\]/ }),
    ).toBeInTheDocument();
  });

  it('shows the source row when only some source pages are cited inline', () => {
    const sources = [source({ page: 14 }), source({ chunkId: 2, page: 21 })];

    render(
      <ChatMessage
        message={assistantMessage(
          withSources('Cuti empat hari [Halaman 14].', sources),
        )}
        onOpenPage={vi.fn()}
      />,
    );

    expect(screen.getByText('Sumber:')).toBeInTheDocument();
    expect(screen.getByText('Sumber: Hal. 14, 21')).toBeInTheDocument();
  });

  it('hides the source row when every source page is cited inline', () => {
    const sources = [source({ page: 14 }), source({ chunkId: 2, page: 21 })];

    render(
      <ChatMessage
        message={assistantMessage(
          withSources('- Cuti [Halaman 14]\n- Gaji [Halaman 21]', sources),
        )}
        onOpenPage={vi.fn()}
      />,
    );

    expect(screen.queryByText('Sumber:')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /\[Halaman 14\]/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /\[Halaman 21\]/ }),
    ).toBeInTheDocument();
  });

  it('shows the source row when no source page is cited inline', () => {
    render(
      <ChatMessage
        message={assistantMessage(
          withSources('Cuti empat hari tanpa sitasi.', [source()]),
        )}
        onOpenPage={vi.fn()}
      />,
    );

    expect(screen.getByText('Sumber:')).toBeInTheDocument();
  });

  it('renders no source row when the message has no sources', () => {
    render(
      <ChatMessage
        message={assistantMessage([
          { type: 'text', text: 'Cuti empat hari [Halaman 14].' },
        ])}
        onOpenPage={vi.fn()}
      />,
    );

    expect(screen.queryByText('Sumber:')).not.toBeInTheDocument();
  });
});

describe('ChatMessage Markdown rendering', () => {
  it('renders bold, italic, headings, and lists as elements', () => {
    render(
      <ChatMessage
        message={assistantMessage(
          withSources(
            '## Ringkasan\n\n**tebal** dan *miring*\n\n- Satu\n- Dua\n\n1. Pertama\n2. Kedua',
            [source()],
          ),
        )}
        onOpenPage={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('heading', { level: 2, name: 'Ringkasan' }),
    ).toBeInTheDocument();
    expect(screen.getByText('tebal').tagName).toBe('STRONG');
    expect(screen.getByText('miring').tagName).toBe('EM');

    const lists = screen.getAllByRole('list');
    expect(lists).toHaveLength(2);
    expect(lists[0].tagName).toBe('UL');
    expect(lists[1].tagName).toBe('OL');
    expect(within(lists[0]).getAllByRole('listitem')).toHaveLength(2);
    expect(within(lists[1]).getAllByRole('listitem')).toHaveLength(2);

    expect(screen.queryByText(/\*\*tebal\*\*/)).not.toBeInTheDocument();
    expect(screen.queryByText(/## Ringkasan/)).not.toBeInTheDocument();
  });

  it.each([
    ['paragraph', 'Cuti empat hari [Halaman 14].', 'p'],
    ['list item', '- Cuti empat hari [Halaman 14].', 'li'],
    ['bold text', '**Cuti empat hari [Halaman 14]**', 'strong'],
  ])('renders a citation chip inside a %s', (_, text, tagName) => {
    const onOpenPage = vi.fn();

    render(
      <ChatMessage
        message={assistantMessage(withSources(text, [source()]))}
        onOpenPage={onOpenPage}
      />,
    );

    const chip = screen.getByRole('button', { name: /\[Halaman 14\]/ });

    expect(chip.closest(tagName)).not.toBeNull();

    fireEvent.click(chip);

    expect(onOpenPage).toHaveBeenCalledWith(14);
  });

  it('does not turn a Markdown-wrapped unknown page into a chip', () => {
    render(
      <ChatMessage
        message={assistantMessage(
          withSources('**Lihat [Halaman 99]** dan [Halaman abc].', [source({ page: 14 })]),
        )}
        onOpenPage={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole('button', { name: /\[Halaman 99\]/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /\[Halaman abc\]/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Lihat \[Halaman 99\]/)).toBeInTheDocument();
  });

  it('renders raw HTML as text and does not create script or img elements', () => {
    const { container } = render(
      <ChatMessage
        message={assistantMessage(
          withSources(
            '<script>window.__markdownXss = true</script>\n\n<img src="x" onerror="window.__markdownXss = true">',
            [source()],
          ),
        )}
        onOpenPage={vi.fn()}
      />,
    );

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText(/<script>window\.__markdownXss = true<\/script>/)).toBeInTheDocument();
    expect(
      (window as unknown as { __markdownXss?: boolean }).__markdownXss,
    ).toBeUndefined();
  });

  it('renders external links in a new tab without an opener', () => {
    render(
      <ChatMessage
        message={assistantMessage(
          withSources('Lihat [Dokumentasi](https://example.com/docs).', [source()]),
        )}
        onOpenPage={vi.fn()}
      />,
    );

    const link = screen.getByRole('link', { name: 'Dokumentasi' });

    expect(link).toHaveAttribute('href', 'https://example.com/docs');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('renders markdown images as alt text without creating img elements or fetching', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const { container } = render(
      <ChatMessage
        message={assistantMessage(
          withSources(
            '![gambar eksternal](https://attacker.example/pixel.png)\n\n![gambar data](data:image/png;base64,iVBORw0KGgo=)',
            [source()],
          ),
        )}
        onOpenPage={vi.fn()}
      />,
    );

    expect(container.querySelectorAll('img')).toHaveLength(0);
    expect(container.querySelector('[src]')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.getByText('gambar eksternal')).toBeInTheDocument();
    expect(screen.getByText('gambar data')).toBeInTheDocument();
  });

  it('does not remount the Markdown subtree when re-rendering with the same props', () => {
    const message = assistantMessage(withSources('Cuti empat hari.', [source()]));
    const onOpenPage = vi.fn();
    const { container, rerender } = render(
      <ChatMessage message={message} onOpenPage={onOpenPage} />,
    );
    const paragraph = container.querySelector('p');

    expect(paragraph).not.toBeNull();

    rerender(<ChatMessage message={message} onOpenPage={onOpenPage} />);

    expect(container.querySelector('p')).toBe(paragraph);
  });

  it.each([
    ['nol', 'citation:0'],
    ['besar', 'citation:9007199254740993'],
  ])('does not pass through malformed %s citation URLs', (label, url) => {
    const { container } = render(
      <ChatMessage
        message={assistantMessage(
          withSources(`[${label}](${url})`, [source()]),
        )}
        onOpenPage={vi.fn()}
      />,
    );

    expect(container.querySelector('[href^="citation:"]')).toBeNull();
    expect(
      screen.queryByRole('link', { name: label }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('blocks javascript: links', () => {
    const { container } = render(
      <ChatMessage
        message={assistantMessage(
          withSources('[klik](javascript:alert(1))', [source()]),
        )}
        onOpenPage={vi.fn()}
      />,
    );

    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    expect(screen.queryByRole('link', { name: 'klik' })).not.toBeInTheDocument();
    expect(screen.getByText('klik')).toBeInTheDocument();
  });

  it('renders inline code, fenced code, blockquotes, and GFM tables', () => {
    const { container } = render(
      <ChatMessage
        message={assistantMessage(
          withSources(
            '`kode`\n\n```ts\nconst x = 1;\n```\n\n> kutipan\n\n| Halaman | Isi |\n| --- | --- |\n| 14 | Cuti |',
            [source()],
          ),
        )}
        onOpenPage={vi.fn()}
      />,
    );

    expect(container.querySelector('p code')).toHaveTextContent('kode');
    expect(container.querySelector('pre code')).toHaveTextContent('const x = 1;');
    expect(container.querySelector('blockquote')).toHaveTextContent('kutipan');
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: 'Halaman' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '14' })).toBeInTheDocument();
  });
});
