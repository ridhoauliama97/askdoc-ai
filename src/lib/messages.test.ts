// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  extractResponseText,
  toUIMessages,
  type MessageRow,
} from '@/lib/messages';
import type { RagSource, RagUIMessage } from '@/lib/types';

const SOURCES: RagSource[] = [
  { chunkId: 7, page: 4, excerpt: 'Pasal cuti menikah…', similarity: 0.81 },
  { chunkId: 9, page: 9, excerpt: 'Pasal lembur…', similarity: 0.7 },
];

function row(overrides: Partial<MessageRow> = {}): MessageRow {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    role: 'user',
    content: 'Berapa hari cuti menikah?',
    sources: [],
    created_at: '2026-11-22T10:00:00.000Z',
    ...overrides,
  };
}

describe('toUIMessages', () => {
  it('maps a user row to a message with a single text part', () => {
    expect(toUIMessages([row()])).toEqual([
      {
        id: '00000000-0000-4000-8000-000000000001',
        role: 'user',
        parts: [{ type: 'text', text: 'Berapa hari cuti menikah?' }],
      },
    ]);
  });

  it('maps an assistant row with sources to a data-sources part before the text part', () => {
    expect(
      toUIMessages([
        row({
          id: '00000000-0000-4000-8000-000000000002',
          role: 'assistant',
          content: 'Cuti menikah lima hari [Halaman 4].',
          sources: SOURCES,
        }),
      ]),
    ).toEqual([
      {
        id: '00000000-0000-4000-8000-000000000002',
        role: 'assistant',
        parts: [
          { type: 'data-sources', id: 'sources', data: SOURCES },
          { type: 'text', text: 'Cuti menikah lima hari [Halaman 4].' },
        ],
      },
    ]);
  });

  it('keeps DB ids as stable message ids and preserves row order', () => {
    const result = toUIMessages([
      row({ id: 'id-1' }),
      row({ id: 'id-2', role: 'assistant', content: 'jawaban', sources: SOURCES }),
    ]);

    expect(result.map((message) => message.id)).toEqual(['id-1', 'id-2']);
    expect(result.map((message) => message.role)).toEqual([
      'user',
      'assistant',
    ]);
  });

  it('omits the data-sources part for assistant rows without sources', () => {
    const result = toUIMessages([
      row({
        role: 'assistant',
        content: 'Maaf, informasi itu tidak ditemukan dalam dokumen ini.',
        sources: [],
      }),
    ]);

    expect(result[0].parts).toEqual([
      {
        type: 'text',
        text: 'Maaf, informasi itu tidak ditemukan dalam dokumen ini.',
      },
    ]);
  });

  it('returns an empty array for an empty row list', () => {
    expect(toUIMessages([])).toEqual([]);
  });
});

describe('extractResponseText', () => {
  it('concatenates text parts in order', () => {
    const parts: RagUIMessage['parts'] = [
      { type: 'text', text: 'Halo' },
      { type: 'text', text: ' dunia' },
    ];

    expect(extractResponseText(parts)).toBe('Halo dunia');
  });

  it('ignores data parts', () => {
    const parts: RagUIMessage['parts'] = [
      { type: 'data-sources', id: 'sources', data: SOURCES },
      { type: 'text', text: 'Jawaban dari dokumen.' },
    ];

    expect(extractResponseText(parts)).toBe('Jawaban dari dokumen.');
  });

  it('returns an empty string when there is no text part', () => {
    const parts: RagUIMessage['parts'] = [
      { type: 'data-sources', id: 'sources', data: SOURCES },
    ];

    expect(extractResponseText(parts)).toBe('');
  });
});
