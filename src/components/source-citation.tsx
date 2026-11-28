'use client';

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import type { RagSource } from '@/lib/types';

export type PageSource = {
  page: number;
  excerpts: string[];
};

/** `page` must be a positive integer (Task 17 note; §6.3). */
export function isValidPageNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

/** Group sources by page, drop invalid pages, dedupe, sort ascending. */
export function groupSourcesByPage(
  sources: readonly RagSource[],
): PageSource[] {
  const byPage = new Map<number, PageSource>();

  for (const source of sources) {
    if (!source || typeof source !== 'object') {
      continue;
    }

    const page = (source as { page?: unknown }).page;

    if (!isValidPageNumber(page)) {
      continue;
    }

    const excerpt =
      typeof (source as { excerpt?: unknown }).excerpt === 'string'
        ? (source as { excerpt: string }).excerpt
        : '';

    const existing = byPage.get(page);

    if (existing) {
      if (excerpt && !existing.excerpts.includes(excerpt)) {
        existing.excerpts.push(excerpt);
      }
    } else {
      byPage.set(page, { page, excerpts: excerpt ? [excerpt] : [] });
    }
  }

  return [...byPage.values()].sort((a, b) => a.page - b.page);
}

export type SourceCitationProps = {
  sources: readonly RagSource[];
  onOpenPage: (page: number) => void;
};

/**
 * "Sumber:" row with deduplicated clickable `Hal. N` chips (§12);
 * tooltip shows the chunk excerpt(s).
 */
export function SourceCitation({ sources, onOpenPage }: SourceCitationProps) {
  const groups = groupSourcesByPage(sources ?? []);

  if (groups.length === 0) {
    return null;
  }

  const pages = groups.map((group) => group.page);
  const summary = `Sumber: Hal. ${pages.join(', ')}`;

  return (
    <TooltipProvider>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span className="sr-only">{summary}</span>
        <span aria-hidden="true">Sumber:</span>
        {groups.map((group) => {
          const excerpt = group.excerpts.join(' ');
          const title = excerpt ? excerpt : `Hal. ${group.page}`;

          return (
            <Tooltip key={group.page}>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    title={title}
                    onClick={() => onOpenPage(group.page)}
                    className="inline-flex items-center rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 font-medium text-primary transition-colors hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Hal. {group.page}
                  </button>
                }
              />
              <TooltipContent className="max-w-xs whitespace-pre-wrap">
                {excerpt || `Hal. ${group.page}`}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
    </TooltipProvider>
  );
}
