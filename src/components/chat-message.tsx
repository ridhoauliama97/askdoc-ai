'use client';

import type { ReactNode } from 'react';
import ReactMarkdown, {
  defaultUrlTransform,
  type Components,
} from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { SourceCitation, isValidPageNumber } from '@/components/source-citation';
import type { RagSource, RagUIMessage } from '@/lib/types';
import { cn } from '@/lib/utils';

const CITATION_MARKER_RE = /\[Halaman\s+(\d+)\]/gi;
const CITATION_URL_RE = /^citation:(\d+)$/;
const REMARK_PLUGINS = [remarkGfm];

const noop = () => {};

const citationChipClassName =
  'mx-0.5 inline-flex items-center rounded-full border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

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
 * Turn `[Halaman N]` into a Markdown link (`[Halaman N](citation:N)`) only
 * when N is among the retrieval sources. Invalid markers stay as plain text:
 * the server already removes them (this is the last defense, §6.3), and an
 * unreplaced marker is inert Markdown text.
 */
export function linkifyCitations(
  text: string,
  knownPages: ReadonlySet<number>,
): string {
  return text.replace(CITATION_MARKER_RE, (marker: string, pageText: string) => {
    const page = Number(pageText);

    return isValidPageNumber(page) && knownPages.has(page)
      ? `[${marker}](citation:${page})`
      : marker;
  });
}

/** `citation:N` URL to a valid page number, otherwise `null`. */
export function citationPageFromUrl(url: string | undefined): number | null {
  if (!url) {
    return null;
  }

  const match = CITATION_URL_RE.exec(url);
  const page = match ? Number(match[1]) : NaN;

  return isValidPageNumber(page) ? page : null;
}

/** Keep app-internal `citation:` URLs; sanitize everything else. */
export function transformMarkdownUrl(url: string): string {
  return CITATION_URL_RE.test(url) ? url : defaultUrlTransform(url);
}

function MarkdownLink({
  href,
  children,
  knownPages,
  onOpenPage,
}: {
  href: string | undefined;
  children: ReactNode;
  knownPages: ReadonlySet<number>;
  onOpenPage: ((page: number) => void) | undefined;
}) {
  const page = citationPageFromUrl(href);

  if (page !== null) {
    if (!knownPages.has(page)) {
      return <span>{children}</span>;
    }

    return (
      <button
        type="button"
        onClick={() => onOpenPage?.(page)}
        className={citationChipClassName}
      >
        {children}
      </button>
    );
  }

  return (
    <a
      href={href || undefined}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-primary underline underline-offset-2 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </a>
  );
}

function createMarkdownComponents(
  knownPages: ReadonlySet<number>,
  onOpenPage: ((page: number) => void) | undefined,
): Components {
  return {
    p: ({ children }) => (
      <p className="mb-2 break-words whitespace-pre-wrap last:mb-0">
        {children}
      </p>
    ),
    ul: ({ children }) => (
      <ul className="mb-2 list-disc space-y-1 pl-5 last:mb-0">{children}</ul>
    ),
    ol: ({ children }) => (
      <ol className="mb-2 list-decimal space-y-1 pl-5 last:mb-0">
        {children}
      </ol>
    ),
    li: ({ children }) => (
      <li className="break-words [&>ol]:mb-0 [&>p]:mb-0 [&>ul]:mb-0">
        {children}
      </li>
    ),
    strong: ({ children }) => (
      <strong className="font-semibold">{children}</strong>
    ),
    em: ({ children }) => <em className="italic">{children}</em>,
    h1: ({ children }) => (
      <h1 className="mb-2 mt-3 break-words text-lg font-semibold first:mt-0">
        {children}
      </h1>
    ),
    h2: ({ children }) => (
      <h2 className="mb-2 mt-3 break-words text-base font-semibold first:mt-0">
        {children}
      </h2>
    ),
    h3: ({ children }) => (
      <h3 className="mb-1.5 mt-3 break-words text-sm font-semibold first:mt-0">
        {children}
      </h3>
    ),
    code: ({ children }) => (
      <code className="break-words rounded bg-background/60 px-1 py-0.5 font-mono text-[0.85em]">
        {children}
      </code>
    ),
    pre: ({ children }) => (
      <pre className="mb-3 overflow-x-auto rounded-md bg-background/60 p-3 text-xs last:mb-0 [&>code]:bg-transparent [&>code]:p-0">
        {children}
      </pre>
    ),
    blockquote: ({ children }) => (
      <blockquote className="mb-2 border-l-2 border-border pl-3 italic text-muted-foreground last:mb-0 [&>p]:mb-0">
        {children}
      </blockquote>
    ),
    table: ({ children }) => (
      <div className="mb-3 overflow-x-auto last:mb-0">
        <table className="w-full border-collapse text-left text-xs">
          {children}
        </table>
      </div>
    ),
    th: ({ children }) => (
      <th className="border border-border px-2 py-1 font-semibold">
        {children}
      </th>
    ),
    td: ({ children }) => (
      <td className="border border-border px-2 py-1 align-top">{children}</td>
    ),
    hr: () => <hr className="my-3 border-border" />,
    a: ({ href, children }) => (
      <MarkdownLink
        href={href}
        knownPages={knownPages}
        onOpenPage={onOpenPage}
      >
        {children}
      </MarkdownLink>
    ),
  };
}

/**
 * Renders one chat message. Assistant `text` parts render as GFM Markdown with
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
  const components = createMarkdownComponents(knownPages, onOpenPage);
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
          'max-w-[85%] rounded-2xl px-4 py-2.5 text-sm break-words',
          isUser ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground',
        )}
      >
        {textParts.map((part, index) =>
          isUser ? (
            <p key={index} className="whitespace-pre-wrap break-words">
              {part.text}
            </p>
          ) : (
            <ReactMarkdown
              key={index}
              remarkPlugins={REMARK_PLUGINS}
              urlTransform={transformMarkdownUrl}
              components={components}
            >
              {linkifyCitations(part.text, knownPages)}
            </ReactMarkdown>
          ),
        )}
        {!isUser ? (
          <SourceCitation sources={sources} onOpenPage={onOpenPage ?? noop} />
        ) : null}
      </div>
    </div>
  );
}
