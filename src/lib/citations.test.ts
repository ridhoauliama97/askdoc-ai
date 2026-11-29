import { describe, expect, it } from 'vitest';
import type { TextStreamPart, ToolSet } from 'ai';
import {
  createCitationSanitizer,
  createCitationTransform,
  extractCitationPages,
  MAX_CITATION_RANGE,
  sanitizeCitations,
} from './citations';

type Part = TextStreamPart<ToolSet>;

describe('sanitizeCitations', () => {
  it('keeps a marker whose page is allowed', () => {
    expect(sanitizeCitations('Cuti 3 hari [Halaman 14].', new Set([14]))).toBe(
      'Cuti 3 hari [Halaman 14].',
    );
  });

  it('removes a marker whose page is not allowed', () => {
    expect(sanitizeCitations('Lihat [Halaman 99].', new Set([14]))).toBe('Lihat .');
  });

  it('keeps a multi-page comma marker when every page is allowed', () => {
    expect(sanitizeCitations('Lihat [Halaman 4, 5].', new Set([4, 5]))).toBe(
      'Lihat [Halaman 4, 5].',
    );
  });

  it('keeps a multi-page range marker when every page is allowed', () => {
    expect(sanitizeCitations('Lihat [Halaman 4-5].', new Set([4, 5]))).toBe(
      'Lihat [Halaman 4-5].',
    );
  });

  it('removes the entire marker when any page in a comma list is not allowed', () => {
    expect(sanitizeCitations('Lihat [Halaman 4, 99].', new Set([4, 5]))).toBe('Lihat .');
  });

  it('removes the entire marker when a range includes pages outside allowedPages', () => {
    expect(sanitizeCitations('Lihat [Halaman 4-6].', new Set([4, 5]))).toBe('Lihat .');
  });

  it('keeps only fully valid markers in mixed text', () => {
    const text = 'A [Halaman 4] B [Halaman 99] C [Halaman 5, 6] D [Halaman 4, 99] E';
    expect(sanitizeCitations(text, new Set([4, 5, 6]))).toBe(
      'A [Halaman 4] B  C [Halaman 5, 6] D  E',
    );
  });

  it('accepts optional spaces around numbers and separators', () => {
    const allowed = new Set([4, 5]);
    expect(sanitizeCitations('[Halaman 4,5]', allowed)).toBe('[Halaman 4,5]');
    expect(sanitizeCitations('[Halaman 4 ,5]', allowed)).toBe('[Halaman 4 ,5]');
    expect(sanitizeCitations('[Halaman 4, 5]', allowed)).toBe('[Halaman 4, 5]');
    expect(sanitizeCitations('[Halaman 4 , 5]', allowed)).toBe('[Halaman 4 , 5]');
    expect(sanitizeCitations('[Halaman 4-5]', allowed)).toBe('[Halaman 4-5]');
    expect(sanitizeCitations('[Halaman 4 -5]', allowed)).toBe('[Halaman 4 -5]');
    expect(sanitizeCitations('[Halaman 4- 5]', allowed)).toBe('[Halaman 4- 5]');
    expect(sanitizeCitations('[Halaman 4 - 5]', allowed)).toBe('[Halaman 4 - 5]');
    expect(sanitizeCitations('[Halaman  4]', new Set([4]))).toBe('[Halaman  4]');
  });

  it('matches the marker word case-insensitively but preserves original text', () => {
    expect(sanitizeCitations('[halaman 4]', new Set([4]))).toBe('[halaman 4]');
    expect(sanitizeCitations('[HALAMAN 4]', new Set([4]))).toBe('[HALAMAN 4]');
  });

  it('does not alter other text or page numbers', () => {
    const text = '# Judul\n\nCuti **3** hari [Halaman 14] dan tautan [x](y). Nomor 99 biasa.';
    expect(sanitizeCitations(text, new Set([14]))).toBe(text);
  });

  it('removes markers naming pages outside a range expansion', () => {
    expect(sanitizeCitations('[Halaman 4-6]', new Set([4, 6]))).toBe('');
  });

  it('drops an absurd range without expanding it', () => {
    const startedAt = Date.now();

    expect(sanitizeCitations('[Halaman 1-1000000000]', new Set([4]))).toBe('');
    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });

  it('drops a range with unsafe integer endpoints without hanging', () => {
    const startedAt = Date.now();

    expect(
      sanitizeCitations(
        '[Halaman 9007199254740992-9007199254740994]',
        new Set([4]),
      ),
    ).toBe('');
    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });

  it('rejects a range wider than MAX_CITATION_RANGE or descending', () => {
    expect(MAX_CITATION_RANGE).toBe(100);
    expect(sanitizeCitations('[Halaman 1-102]', new Set([1, 102]))).toBe('');
    expect(sanitizeCitations('[Halaman 5-4]', new Set([4, 5]))).toBe('');
  });

  it('keeps a range exactly at MAX_CITATION_RANGE', () => {
    const allowed = new Set(
      Array.from({ length: MAX_CITATION_RANGE + 1 }, (_, index) => index + 1),
    );

    expect(
      sanitizeCitations(
        `[Halaman 1-${1 + MAX_CITATION_RANGE}]`,
        allowed,
      ),
    ).toBe(`[Halaman 1-${1 + MAX_CITATION_RANGE}]`);
  });

  it('drops a marker with one invalid range even when it has a valid page', () => {
    expect(
      sanitizeCitations('[Halaman 4, 1-1000000000]', new Set([4])),
    ).toBe('');
  });
});

describe('createCitationSanitizer', () => {
  it('handles a marker split across deltas', () => {
    const s = createCitationSanitizer(new Set([14]));
    expect(s.push('Cuti [Hala')).toBe('Cuti ');
    expect(s.push('man 14]')).toBe('[Halaman 14]');
    expect(s.flush()).toBe('');
  });

  it('keeps a split multi-page marker when every page is allowed', () => {
    const s = createCitationSanitizer(new Set([4, 5]));
    expect(s.push('[Halaman 4,')).toBe('');
    expect(s.push(' 5]')).toBe('[Halaman 4, 5]');
    expect(s.flush()).toBe('');
  });

  it('drops an invalid marker split across deltas', () => {
    const s = createCitationSanitizer(new Set([4, 5]));
    const a = s.push('Lihat [Hala');
    const b = s.push('man 99].');
    expect(a + b + s.flush()).toBe('Lihat .');
  });

  it('drops a split multi-page marker when any page is not allowed', () => {
    const s = createCitationSanitizer(new Set([4, 5]));
    expect(s.push('[Halaman 4,')).toBe('');
    expect(s.push(' 99]')).toBe('');
    expect(s.flush()).toBe('');
  });

  it('emits remaining non-marker buffer on flush', () => {
    const s = createCitationSanitizer(new Set([14]));
    expect(s.push('hello [Hala')).toBe('hello ');
    expect(s.flush()).toBe('[Hala');
  });

  it('emits an incomplete marker on flush without dropping it', () => {
    const s = createCitationSanitizer(new Set([14]));
    s.push('done [Halaman 99');
    expect(s.flush()).toBe('[Halaman 99');
  });

  it('does not delay unrelated text', () => {
    const s = createCitationSanitizer(new Set([14]));
    expect(s.push('hello world')).toBe('hello world');
    expect(s.push('foo [ bar')).toBe('foo [ bar');
    expect(s.push('a [Halaman 14] b')).toBe('a [Halaman 14] b');
  });

  it('only holds back a partial [Halaman prefix', () => {
    const s = createCitationSanitizer(new Set([14]));
    expect(s.push('x[')).toBe('x');
    expect(s.push('Hala')).toBe('');
    expect(s.push('man 14]')).toBe('[Halaman 14]');
  });

  it('reconstructs output identical to sanitizeCitations across arbitrary splits', () => {
    const allowed = new Set([4, 5, 14]);
    const text =
      'Cuti [Halaman 4]. Lihat [Halaman 4, 5] dan [Halaman 4-5], bukan [Halaman 99] atau [Halaman 4, 99]. Akhir [Halaman 14].';
    const expected = sanitizeCitations(text, allowed);
    // split into tiny pieces, including splits inside markers
    for (let step = 1; step <= 5; step++) {
      const s = createCitationSanitizer(allowed);
      let out = '';
      for (let i = 0; i < text.length; i += step) {
        out += s.push(text.slice(i, i + step));
      }
      out += s.flush();
      expect(out).toBe(expected);
    }
  });
});

describe('createCitationTransform', () => {
  async function collect(parts: Part[], allowedPages: ReadonlySet<number>): Promise<Part[]> {
    const input = new ReadableStream<Part>({
      start(controller) {
        for (const part of parts) controller.enqueue(part);
        controller.close();
      },
    });
    const out: Part[] = [];
    await input
      .pipeThrough(createCitationTransform(allowedPages))
      .pipeTo(new WritableStream<Part>({ write(chunk) { out.push(chunk); } }));
    return out;
  }

  function textDelta(id: string, text: string): Part {
    return { type: 'text-delta', id, text };
  }

  it('sanitizes text-delta parts', async () => {
    const out = await collect(
      [textDelta('t1', 'Cuti [Halaman 14].'), textDelta('t1', ' Lihat [Halaman 99].')],
      new Set([14]),
    );
    const text = out
      .filter((p): p is Extract<Part, { type: 'text-delta' }> => p.type === 'text-delta')
      .map((p) => p.text)
      .join('');
    expect(text).toBe('Cuti [Halaman 14]. Lihat .');
  });

  it('reconstructs markers split across text-delta parts', async () => {
    const out = await collect(
      [textDelta('t1', 'Cuti [Hala'), textDelta('t1', 'man 14]')],
      new Set([14]),
    );
    const text = out
      .filter((p): p is Extract<Part, { type: 'text-delta' }> => p.type === 'text-delta')
      .map((p) => p.text)
      .join('');
    expect(text).toBe('Cuti [Halaman 14]');
  });

  it('emits a final text-delta for buffered text at flush', async () => {
    const out = await collect([textDelta('t1', 'hello [Hala')], new Set([14]));
    const texts = out
      .filter((p): p is Extract<Part, { type: 'text-delta' }> => p.type === 'text-delta')
      .map((p) => p.text);
    expect(texts.join('')).toBe('hello [Hala');
    expect(texts[texts.length - 1]).toBe('[Hala');
  });

  it('passes non text-delta parts through unchanged', async () => {
    const start: Part = { type: 'start' };
    const textStart: Part = { type: 'text-start', id: 't1' };
    const textEnd: Part = { type: 'text-end', id: 't1' };
    const ping: Part = { type: 'ping' };
    const abort: Part = { type: 'abort', reason: 'x' };
    const out = await collect(
      [start, textStart, textDelta('t1', '[Halaman 99]'), textEnd, ping, abort],
      new Set([14]),
    );
    const passthrough = out.filter((p) => p.type !== 'text-delta');
    expect(passthrough).toEqual([start, textStart, textEnd, ping, abort]);
  });
});

describe('extractCitationPages', () => {
  it('extracts pages from markers, expands ranges, and removes duplicates', () => {
    expect(extractCitationPages('[Halaman 14] dan [Halaman 9-10]')).toEqual([14, 9, 10]);
  });

  it('removes duplicate pages keeping first occurrence order', () => {
    expect(extractCitationPages('[Halaman 4] [Halaman 4, 5] [Halaman 4-5] [Halaman 5]')).toEqual([
      4, 5,
    ]);
  });

  it('extracts every page from comma lists', () => {
    expect(extractCitationPages('[Halaman 4, 5, 7]')).toEqual([4, 5, 7]);
  });

  it('returns empty array when there are no markers', () => {
    expect(extractCitationPages('tidak ada sitasi')).toEqual([]);
  });

  it('skips an absurd range without expanding it', () => {
    const startedAt = Date.now();

    expect(extractCitationPages('[Halaman 1-1000000000]')).toEqual([]);
    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });

  it('skips a range with unsafe integer endpoints without hanging', () => {
    const startedAt = Date.now();

    expect(
      extractCitationPages('[Halaman 9007199254740992-9007199254740994]'),
    ).toEqual([]);
    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });

  it('still expands a bounded valid range', () => {
    expect(extractCitationPages('[Halaman 4-5]')).toEqual([4, 5]);
  });

  it('skips a whole marker containing an invalid range', () => {
    expect(extractCitationPages('[Halaman 4, 1-1000000000]')).toEqual([]);
  });

  it('skips a descending range', () => {
    expect(extractCitationPages('[Halaman 5-4]')).toEqual([]);
  });
});
