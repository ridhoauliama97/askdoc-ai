'use client';

import { createContext, useContext, type ReactNode } from 'react';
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
const NO_PAGES: ReadonlySet<number> = new Set();

const noop = () => {};

const citationChipClassName =
  'mx-0.5 inline-flex items-center rounded-full border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

type CitationContextValue = {
  knownPages: ReadonlySet<number>;
  onOpenPage: ((page: number) => void) | undefined;
};

/**
 * Read by the module-level Markdown components so their identities never
 * change while an answer streams (which would remount the rendered subtree).
 */
const CitationContext = createContext<CitationContextValue>({
  knownPages: NO_PAGES,
  onOpenPage: undefined,
});

/** All retrieval sources from `data-sources` parts; missing part = no sources. */
function collectSources(parts: RagUIMessage['parts']): RagSource[] {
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

/** Pages cited inline with `[Halaman N]` markers in the raw text parts. */
function collectInlineCitedPages(parts: RagUIMessage['parts']): Set<number> {
  const pages = new Set<number>();

  for (const part of parts) {
    if (part.type !== 'text') {
      continue;
    }

    for (const match of part.text.matchAll(CITATION_MARKER_RE)) {
      const page = Number(match[1]);

      if (isValidPageNumber(page)) {
        pages.add(page);
      }
    }
  }

  return pages;
}

/**
 * Turn `[Halaman N]` into a Markdown link (`[Halaman N](citation:N)`) only
 * when N is among the retrieval sources. Invalid markers stay as plain text:
 * the server already removes them (this is the last defense, §6.3), and an
 * unreplaced marker is inert Markdown text.
 */
function linkifyCitations(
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

/** `citation:N` URL to a positive safe page number, otherwise `null`. */
function citationPageFromUrl(url: string | undefined): number | null {
  if (!url) {
    return null;
  }

  const match = CITATION_URL_RE.exec(url);
  const page = match ? Number(match[1]) : NaN;

  return isValidPageNumber(page) && Number.isSafeInteger(page) ? page : null;
}

/**
 * Keep app-internal `citation:` URLs only when they point at a positive safe
 * integer page; block malformed citation URLs and sanitize everything else.
 */
function transformMarkdownUrl(url: string): string {
  if (CITATION_URL_RE.test(url)) {
    return citationPageFromUrl(url) === null ? '' : url;
  }

  return defaultUrlTransform(url);
}

function MarkdownLink({
  href,
  children,
}: {
  href?: string;
  children?: ReactNode;
}) {
  const { knownPages, onOpenPage } = useContext(CitationContext);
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

  if (!href) {
    return <span>{children}</span>;
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-primary underline underline-offset-2 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </a>
  );
}

/** Never create an `<img>` (or fetch anything): show the alt text only. */
function MarkdownImage({ alt }: { alt?: string }) {
  return alt ? <>{alt}</> : null;
}

function MarkdownParagraph({ children }: { children?: ReactNode }) {
  return (
    <p className="mb-2 break-words whitespace-pre-wrap last:mb-0">
      {children}
    </p>
  );
}

function MarkdownUnorderedList({ children }: { children?: ReactNode }) {
  return (
    <ul className="mb-2 list-disc space-y-1 pl-5 last:mb-0">{children}</ul>
  );
}

function MarkdownOrderedList({ children }: { children?: ReactNode }) {
  return (
    <ol className="mb-2 list-decimal space-y-1 pl-5 last:mb-0">
      {children}
    </ol>
  );
}

function MarkdownListItem({ children }: { children?: ReactNode }) {
  return (
    <li className="break-words [&>ol]:mb-0 [&>p]:mb-0 [&>ul]:mb-0">
      {children}
    </li>
  );
}

function MarkdownStrong({ children }: { children?: ReactNode }) {
  return <strong className="font-semibold">{children}</strong>;
}

function MarkdownEmphasis({ children }: { children?: ReactNode }) {
  return <em className="italic">{children}</em>;
}

function MarkdownH1({ children }: { children?: ReactNode }) {
  return (
    <h1 className="mb-2 mt-3 break-words text-lg font-semibold first:mt-0">
      {children}
    </h1>
  );
}

function MarkdownH2({ children }: { children?: ReactNode }) {
  return (
    <h2 className="mb-2 mt-3 break-words text-base font-semibold first:mt-0">
      {children}
    </h2>
  );
}

function MarkdownH3({ children }: { children?: ReactNode }) {
  return (
    <h3 className="mb-1.5 mt-3 break-words text-sm font-semibold first:mt-0">
      {children}
    </h3>
  );
}

function MarkdownCode({ children }: { children?: ReactNode }) {
  return (
    <code className="break-words rounded bg-background/60 px-1 py-0.5 font-mono text-[0.85em]">
      {children}
    </code>
  );
}

function MarkdownPre({ children }: { children?: ReactNode }) {
  return (
    <pre className="mb-3 overflow-x-auto rounded-md bg-background/60 p-3 text-xs last:mb-0 [&>code]:bg-transparent [&>code]:p-0">
      {children}
    </pre>
  );
}

function MarkdownBlockquote({ children }: { children?: ReactNode }) {
  return (
    <blockquote className="mb-2 border-l-2 border-border pl-3 italic text-muted-foreground last:mb-0 [&>p]:mb-0">
      {children}
    </blockquote>
  );
}

function MarkdownTable({ children }: { children?: ReactNode }) {
  return (
    <div className="mb-3 overflow-x-auto last:mb-0">
      <table className="w-full border-collapse text-left text-xs">
        {children}
      </table>
    </div>
  );
}

function MarkdownTableHeader({ children }: { children?: ReactNode }) {
  return (
    <th className="border border-border px-2 py-1 font-semibold">{children}</th>
  );
}

function MarkdownTableCell({ children }: { children?: ReactNode }) {
  return (
    <td className="border border-border px-2 py-1 align-top">{children}</td>
  );
}

function MarkdownHr() {
  return <hr className="my-3 border-border" />;
}

const MARKDOWN_COMPONENTS: Components = {
  p: MarkdownParagraph,
  ul: MarkdownUnorderedList,
  ol: MarkdownOrderedList,
  li: MarkdownListItem,
  strong: MarkdownStrong,
  em: MarkdownEmphasis,
  h1: MarkdownH1,
  h2: MarkdownH2,
  h3: MarkdownH3,
  code: MarkdownCode,
  pre: MarkdownPre,
  blockquote: MarkdownBlockquote,
  table: MarkdownTable,
  th: MarkdownTableHeader,
  td: MarkdownTableCell,
  hr: MarkdownHr,
  a: MarkdownLink,
  img: MarkdownImage,
};

/**
 * Renders one chat message. Assistant `text` parts render as GFM Markdown with
 * `[Halaman N]` markers as clickable chips; `data-sources` renders a
 * `SourceCitation` "Sumber:" row only when at least one source page is not
 * cited inline; unknown parts ignored.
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
  const inlineCitedPages = collectInlineCitedPages(message.parts);
  // Hide the row only when every source page is already visible as an inline
  // chip; if any page is uncited, keep the row so it stays reachable.
  const showSourceRow =
    !isUser && sources.some((source) => !inlineCitedPages.has(source.page));
  const citationContext: CitationContextValue = { knownPages, onOpenPage };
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
        {isUser
          ? textParts.map((part, index) => (
              <p key={index} className="whitespace-pre-wrap break-words">
                {part.text}
              </p>
            ))
          : (
              <CitationContext.Provider value={citationContext}>
                {textParts.map((part, index) => (
                  <ReactMarkdown
                    key={index}
                    remarkPlugins={REMARK_PLUGINS}
                    urlTransform={transformMarkdownUrl}
                    components={MARKDOWN_COMPONENTS}
                  >
                    {linkifyCitations(part.text, knownPages)}
                  </ReactMarkdown>
                ))}
              </CitationContext.Provider>
            )}
        {showSourceRow ? (
          <SourceCitation sources={sources} onOpenPage={onOpenPage ?? noop} />
        ) : null}
      </div>
    </div>
  );
}
