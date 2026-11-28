import type { RagUIMessage } from '@/lib/types';
import { cn } from '@/lib/utils';

/** Pages cited by `data-sources` parts, deduplicated and sorted. */
export function collectSourcePages(parts: RagUIMessage['parts']): number[] {
  const pages = new Set<number>();

  for (const part of parts) {
    if (part.type !== 'data-sources') {
      continue;
    }

    const sources = Array.isArray(part.data) ? part.data : [];

    for (const source of sources) {
      if (
        source &&
        typeof source === 'object' &&
        typeof source.page === 'number' &&
        Number.isFinite(source.page)
      ) {
        pages.add(source.page);
      }
    }
  }

  return [...pages].sort((a, b) => a - b);
}

/**
 * Renders one chat message. `text` parts render in order as paragraphs;
 * `data-sources` renders a "Sumber: Hal. N" row (deduplicated per page;
 * Stage 5 upgrades it to clickable chips); unknown parts are ignored.
 */
export function ChatMessage({ message }: { message: RagUIMessage }) {
  const isUser = message.role === 'user';
  const sourcePages = collectSourcePages(message.parts);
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
          isUser
            ? 'bg-primary text-primary-foreground'
            : 'bg-muted text-foreground',
        )}
      >
        {textParts.map((part, index) => (
          <p key={index} className="whitespace-pre-wrap break-words">
            {part.text}
          </p>
        ))}
        {sourcePages.length > 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Sumber: Hal. {sourcePages.join(', ')}
          </p>
        ) : null}
      </div>
    </div>
  );
}
