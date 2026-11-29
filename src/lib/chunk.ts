import 'server-only';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { AppError } from '@/lib/errors';

export const DEFAULT_CHUNK_SIZE = 3000;
export const DEFAULT_CHUNK_OVERLAP = 300;
export const CHUNK_SEPARATORS = ['\n\n', '\n', '. ', ' ', ''];

export type ChunkablePage = {
  pageNumber: number;
  text: string;
};

export type ChunkPagesOptions = {
  maxChunks: number;
  chunkSize?: number;
  chunkOverlap?: number;
};

export type DocumentChunk = {
  pageNumber: number;
  chunkIndex: number;
  content: string;
};

export function pdfTooManyChunksMessage(maxChunks: number): string {
  return `Dokumen menghasilkan lebih dari ${maxChunks} chunk. Pecah PDF menjadi beberapa file.`;
}

function tooManyChunksError(maxChunks: number): AppError {
  return new AppError(
    'PDF_TOO_MANY_CHUNKS',
    422,
    pdfTooManyChunksMessage(maxChunks),
  );
}

/**
 * Splits pages page-by-page so every chunk belongs to exactly one page.
 * Short pages are kept; only empty/whitespace chunks are skipped.
 */
export async function chunkPages(
  pages: ChunkablePage[],
  opts: ChunkPagesOptions,
): Promise<DocumentChunk[]> {
  const {
    maxChunks,
    chunkSize = DEFAULT_CHUNK_SIZE,
    chunkOverlap = DEFAULT_CHUNK_OVERLAP,
  } = opts;

  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize,
    chunkOverlap,
    separators: CHUNK_SEPARATORS,
  });

  // A page longer than this cannot fit within `maxChunks` even under ideal
  // packing (the factor of 2 leaves room for separator/overlap overhead).
  // Reject before `splitText` so one hostile page cannot allocate a huge
  // chunk array.
  const maxPageCharacters = maxChunks * (chunkSize + chunkOverlap) * 2;

  const chunks: DocumentChunk[] = [];

  for (const page of pages) {
    if (page.text.length > maxPageCharacters) {
      throw tooManyChunksError(maxChunks);
    }

    const pieces = await splitter.splitText(page.text);

    for (const piece of pieces) {
      const content = piece.trim();

      if (!content) {
        continue;
      }

      // Never truncate silently: the first chunk beyond the quota rejects the
      // whole document.
      if (chunks.length >= maxChunks) {
        throw tooManyChunksError(maxChunks);
      }

      chunks.push({
        pageNumber: page.pageNumber,
        chunkIndex: chunks.length,
        content,
      });
    }
  }

  return chunks;
}
