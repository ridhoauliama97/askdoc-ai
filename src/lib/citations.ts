import type { TextStreamPart, ToolSet } from 'ai';

/**
 * Citation sanitizer for `[Halaman N]` markers.
 *
 * Supported marker forms (spaces optional, word match is case-insensitive):
 *   [Halaman 14]   [Halaman 4, 5]   [Halaman 4-5]
 * A marker is kept only when EVERY page it names is in `allowedPages`;
 * otherwise the whole marker is removed. Original marker text is preserved.
 */

/** Regex from design §6.3. */
const MARKER_RE = /\[Halaman\s+([0-9]+(?:\s*(?:,|-)\s*[0-9]+)*)\]/gi;
const MARKER_AT_START_RE = /^\[Halaman\s+([0-9]+(?:\s*(?:,|-)\s*[0-9]+)*)\]/i;

/**
 * Largest `hi - lo` a `[Halaman lo-hi]` range may span. The app caps documents
 * at 100 pages, so anything wider cannot name a real page and is treated as
 * invalid. The bound also stops a hostile marker such as
 * `[Halaman 1-1000000000]` from allocating a billion-element array.
 */
export const MAX_CITATION_RANGE = 100;

const WORD = 'halaman';

function isWsChar(ch: string): boolean {
  return /\s/.test(ch);
}

/**
 * Ordered page numbers named by a marker's captured group; ranges are
 * expanded. Returns `null` when a range is invalid (descending, wider than
 * `MAX_CITATION_RANGE`, or bounded by unsafe integers) so the caller can drop
 * the whole marker without allocating the expansion.
 */
function pagesInGroup(group: string): number[] | null {
  const pages: number[] = [];
  const n = group.length;
  let i = 0;

  const skipWs = () => {
    while (i < n && isWsChar(group[i])) i++;
  };
  const readNum = (): number => {
    let s = '';
    while (i < n && group[i] >= '0' && group[i] <= '9') {
      s += group[i];
      i++;
    }
    return Number(s);
  };

  skipWs();
  let cur = readNum();
  pages.push(cur);

  while (i < n) {
    skipWs();
    const c = group[i];
    if (c === ',') {
      i++;
      skipWs();
      cur = readNum();
      pages.push(cur);
    } else if (c === '-') {
      i++;
      skipWs();
      const next = readNum();

      // Huge numeric literals can be finite but unsafe. Reject them before
      // computing the span or looping: `cur + 1 === cur` at 2^53 would make
      // the loop run forever until the array length overflows.
      if (!Number.isSafeInteger(cur) || !Number.isSafeInteger(next)) {
        return null;
      }

      const span = next - cur;

      // `!(...)` also rejects NaN from otherwise malformed numeric literals.
      if (!(span >= 0 && span <= MAX_CITATION_RANGE)) {
        return null;
      }

      for (let p = cur + 1; p <= next; p++) {
        pages.push(p);
      }
      cur = next;
    } else {
      break;
    }
  }

  return pages;
}

function keepMarker(group: string, allowedPages: ReadonlySet<number>): boolean {
  const pages = pagesInGroup(group);
  return (
    pages !== null &&
    pages.length > 0 &&
    pages.every((p) => allowedPages.has(p))
  );
}

export function sanitizeCitations(text: string, allowedPages: ReadonlySet<number>): string {
  return text.replace(MARKER_RE, (marker, group: string) =>
    keepMarker(group, allowedPages) ? marker : '',
  );
}

export function extractCitationPages(text: string): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const m of text.matchAll(MARKER_RE)) {
    const pages = pagesInGroup(m[1]);

    // A marker with an invalid range (including unsafe integer endpoints) is
    // dropped as a whole; no pages are extracted from it.
    if (pages === null) {
      continue;
    }

    for (const p of pages) {
      if (!seen.has(p)) {
        seen.add(p);
        out.push(p);
      }
    }
  }
  return out;
}

/**
 * `s` starts with `[`; returns true iff `s` can still be extended to a complete
 * marker (i.e. `s` is a proper prefix of some `[Halaman ...]` marker string).
 */
function isPartialMarkerPrefix(s: string): boolean {
  if (!s.startsWith('[')) return false;
  let i = 1;

  // case-insensitive prefix of "halaman"
  let w = 0;
  while (w < WORD.length && i < s.length && s[i].toLowerCase() === WORD[w]) {
    i++;
    w++;
  }
  if (w < WORD.length) return i >= s.length; // ended mid-word, no mismatched char

  // require \s+ then partial number list
  let ws = 0;
  while (i < s.length && isWsChar(s[i])) {
    i++;
    ws++;
  }
  if (i >= s.length) return true; // ended right after word or inside whitespace
  if (ws < 1) return false;
  return isPartialNumberList(s.slice(i));
}

/** `t` (no `]` yet) can be extended to `[0-9]+(?:\s*(?:,|-)\s*[0-9]+)*`. */
function isPartialNumberList(t: string): boolean {
  if (t.length === 0) return true;
  let i = 0;
  const n = t.length;
  type Phase = 'start' | 'num' | 'wsAfterNum' | 'wsAfterSep';
  let phase: Phase = 'start';

  while (i < n) {
    const c = t[i];
    const isDigit = c >= '0' && c <= '9';
    const isWs = isWsChar(c);
    const isSep = c === ',' || c === '-';
    switch (phase) {
      case 'start':
        if (isDigit) phase = 'num';
        else return false;
        break;
      case 'num':
        if (isDigit) {
          // stay
        } else if (isWs) {
          phase = 'wsAfterNum';
        } else if (isSep) {
          phase = 'wsAfterSep';
        } else {
          return false;
        }
        break;
      case 'wsAfterNum':
        if (isWs) {
          // stay
        } else if (isSep) {
          phase = 'wsAfterSep';
        } else {
          return false;
        }
        break;
      case 'wsAfterSep':
        if (isWs) {
          // stay
        } else if (isDigit) {
          phase = 'num';
        } else {
          return false;
        }
        break;
    }
    i++;
  }
  return phase === 'num' || phase === 'wsAfterNum' || phase === 'wsAfterSep';
}

/**
 * Scan `buffer`, emit sanitized output, and keep any trailing partial marker
 * in `rest`. With `final`, no partial-marker text is held back.
 */
function drain(
  buffer: string,
  allowedPages: ReadonlySet<number>,
  final: boolean,
): { output: string; rest: string } {
  let output = '';
  let i = 0;
  const len = buffer.length;

  while (i < len) {
    const open = buffer.indexOf('[', i);
    if (open === -1) {
      output += buffer.slice(i);
      i = len;
      break;
    }
    output += buffer.slice(i, open);
    const tail = buffer.slice(open);
    const m = MARKER_AT_START_RE.exec(tail);
    if (m) {
      output += keepMarker(m[1], allowedPages) ? m[0] : '';
      i = open + m[0].length;
      continue;
    }
    if (!final && isPartialMarkerPrefix(tail)) {
      return { output, rest: tail };
    }
    output += '[';
    i = open + 1;
  }

  return { output, rest: '' };
}

export interface CitationSanitizer {
  push(delta: string): string;
  flush(): string;
}

export function createCitationSanitizer(allowedPages: ReadonlySet<number>): CitationSanitizer {
  let buffer = '';
  return {
    push(delta: string): string {
      buffer += delta;
      const { output, rest } = drain(buffer, allowedPages, false);
      buffer = rest;
      return output;
    },
    flush(): string {
      const { output } = drain(buffer, allowedPages, true);
      buffer = '';
      return output;
    },
  };
}

export function createCitationTransform(
  allowedPages: ReadonlySet<number>,
): TransformStream<TextStreamPart<ToolSet>, TextStreamPart<ToolSet>> {
  const sanitizer = createCitationSanitizer(allowedPages);
  let lastTextDeltaId = '';

  return new TransformStream<TextStreamPart<ToolSet>, TextStreamPart<ToolSet>>({
    transform(part, controller) {
      if (part.type === 'text-delta') {
        lastTextDeltaId = part.id;
        controller.enqueue({ ...part, text: sanitizer.push(part.text) });
      } else {
        controller.enqueue(part);
      }
    },
    flush(controller) {
      const rest = sanitizer.flush();
      if (rest.length > 0) {
        controller.enqueue({ type: 'text-delta', id: lastTextDeltaId, text: rest });
      }
    },
  });
}
