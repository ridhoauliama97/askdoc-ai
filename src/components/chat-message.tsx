'use client';

import type { ReactNode } from 'react';
import { SourceCitation, isValidPageNumber } from '@/components/source-citation';
import type { RagSource, RagUIMessage } from '@/lib/types';
import { cn } from '@/lib/utils';

const CITATION_MARKER_RE = /\[Halaman\s+(\d+)\]/gi;

const noop = () => {};

/** Pages cited by `data-sources` parts: integer >= 1, deduplicated, sorted. */
export function collectSourcePages(parts: RagUIMessage['parts']): number[] {
  const pages = new Set<number>();

  for (const source of collectSources(parts)) {
    pages.add(source.page);
  }

  return [...pages].sort((a, b) => a - b);
}

/** All retrieval sources from `data-sources` parts; missing part = no sources. */
export function collectSources(parts: RagUIMessage['parts']): RagSource[] {
  const sources: RagSource[] = [];

  for (const part of parts) {
    if (part.type !== 'data-sources') {
      continue;
    }

    const data = Array.isArray(part.data) ? part.data : [];

    for (const source of data) {
      if (!source || typeof source !== 'object') {
        continue;
      }

      const candidate = source as Partial<RagSource>;

      if (!isValidPageNumber(candidate.page)) {
        continue;
      }

      sources.push({
        chunkId:
          typeof candidate.chunkId === 'number' ? candidate.chunkId : 0,
        page: candidate.page,
        excerpt: typeof candidate.excerpt === 'string' ? candidate.excerpt : '',
        similarity:
          typeof candidate.similarity === 'number' ? candidate.similarity : 0,
      });
    }
  }

  return sources;
}

/**
 * Split text on `[Halaman N]` markers. A marker renders as a clickable button
 * only when N is a positive integer AND N is among the retrieval sources
 * (server already removes invalid markers; this is the last defense, §6.3).
 * Invalid markers are rendered as plain text.
 */
function renderTextWithCitations(
  text: string,
  knownPages: ReadonlySet<number>,
  onOpenPage: ((page: number) => void) | undefined,
  keyPrefix: string,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;

  for (const match of text.matchAll(CITATION_MARKER_RE)) {
    const marker = match[0];
    const index = match.index ?? 0;
    const page = Number(match[1]);
    const valid =
      Number.isInteger(page) && page >= 1 && knownPages.has(page);

    if (index > lastIndex) {
      nodes.push(text.slice(lastIndex, index));
    }

    if (valid) {
      nodes.push(
        <button
          key={`${keyPrefix}-citation-${key++}`}
          type="button"
          onClick={() => onOpenPage?.(page)}
          className="mx-0.5 inline-flex items-center rounded-full border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {marker}
        </button>,
      );
    } else {
      nodes.push(marker);
    }

    lastIndex = index + marker.length;
  }

  nodes.push(text.slice(lastIndex));

  return nodes;
}

/**
 * Renders one chat message. `text` parts render in order as paragraphs with
 * `[Halaman N]` markers as clickable chips; `data-sources` renders a
 * `SourceCitation` "Sumber:" row (deduplicated per page); unknown parts ignored.
 */
export function ChatMessage({
  message,
  onOpenPage,
}: {
  message: RagUIMessage;
  onOpenPage?: (page: number) => void;
}) {
  const isUser = message.role === 'user';
  const sources = collectSources(message.parts);
  const knownPages = new Set(sources.map((source) => source.page));
  const textParts = message.parts.filter(
    (part): part is Extract<RagUIMessage['parts'][number], { type: 'text' }> =>
      part.type === 'text',
  );

  return (
    <div
      className={cn('flex w-full', isUser ? 'justify-end' : 'justify-start')}
      data-role={message.role}
    >
      <div
        className={cn(
          'max-w-[85%] rounded-2xl px-4 py-2.5 text-sm',
          isUser ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground',
        )}
      >
        {textParts.map((part, index) => (
          <p key={index} className="whitespace-pre-wrap break-words">
            {isUser
              ? part.text
              : renderTextWithCitations(part.text, knownPages, onOpenPage, `t${index}`)}
          </p>
        ))}
        {!isUser ? (
          <SourceCitation sources={sources} onOpenPage={onOpenPage ?? noop} />
        ) : null}
      </div>
    </div>
  );
}
