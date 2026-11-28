import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RagSource } from '@/lib/types';
import { SourceCitation } from './source-citation';

function source(overrides: Partial<RagSource> = {}): RagSource {
  return {
    chunkId: 1,
    page: 4,
    excerpt: 'Pasal 4 tentang cuti.',
    similarity: 0.9,
    ...overrides,
  };
}

describe('SourceCitation', () => {
  it('renders a Sumber row with deduplicated page chips', () => {
    render(
      <SourceCitation
        sources={[
          source({ chunkId: 1, page: 4 }),
          source({ chunkId: 2, page: 4, excerpt: 'lain' }),
          source({ chunkId: 3, page: 7, excerpt: 'lain lagi' }),
        ]}
        onOpenPage={vi.fn()}
      />,
    );

    expect(screen.getByText('Sumber:')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Hal. 4' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Hal. 7' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hal. 4, 7' })).not.toBeInTheDocument();
  });

  it('keeps Sumber: Hal. N readable text', () => {
    render(
      <SourceCitation
        sources={[source({ page: 4 }), source({ chunkId: 9, page: 7 })]}
        onOpenPage={vi.fn()}
      />,
    );

    expect(screen.getByText('Sumber: Hal. 4, 7')).toBeInTheDocument();
  });

  it('sorts pages ascending', () => {
    render(
      <SourceCitation
        sources={[source({ page: 9 }), source({ chunkId: 9, page: 2 })]}
        onOpenPage={vi.fn()}
      />,
    );

    const chips = screen.getAllByRole('button');
    expect(chips[0]).toHaveTextContent('Hal. 2');
    expect(chips[1]).toHaveTextContent('Hal. 9');
  });

  it('filters out invalid pages (non-integer, < 1, missing)', () => {
    render(
      <SourceCitation
        sources={[
          source({ page: 4 }),
          source({ chunkId: 2, page: 0 }),
          source({ chunkId: 3, page: -3 }),
          source({ chunkId: 4, page: 1.5 }),
          source({ chunkId: 5, page: Number.NaN }),
          source({ chunkId: 6, page: Number.POSITIVE_INFINITY }),
          source({ chunkId: 7, page: undefined as unknown as number }),
        ]}
        onOpenPage={vi.fn()}
      />,
    );

    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Hal. 4' })).toBeInTheDocument();
  });

  it('renders nothing when there are no valid sources', () => {
    const { container } = render(
      <SourceCitation sources={[]} onOpenPage={vi.fn()} />,
    );

    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByText('Sumber:')).not.toBeInTheDocument();
  });

  it('clicking a chip calls onOpenPage with the page', () => {
    const onOpenPage = vi.fn();

    render(
      <SourceCitation
        sources={[source({ page: 4 }), source({ chunkId: 2, page: 7 })]}
        onOpenPage={onOpenPage}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Hal. 4' }));

    expect(onOpenPage).toHaveBeenCalledTimes(1);
    expect(onOpenPage).toHaveBeenCalledWith(4);
  });

  it('shows the excerpt as a tooltip / title', () => {
    render(
      <SourceCitation
        sources={[source({ page: 4, excerpt: 'Pasal 4 tentang cuti.' })]}
        onOpenPage={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Hal. 4' })).toHaveAttribute(
      'title',
      expect.stringContaining('Pasal 4 tentang cuti.'),
    );
  });
});
