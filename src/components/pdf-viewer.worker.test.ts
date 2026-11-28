// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));
const viewerSource = readFileSync(
  fileURLToPath(new URL('./pdf-viewer.tsx', import.meta.url)),
  'utf8',
);

describe('pdf.js worker setup', () => {
  it('PdfViewer configures workerSrc in the same module that imports Document/Page', () => {
    expect(viewerSource).toMatch(/from ['"]react-pdf['"]/);
    expect(viewerSource).toContain('Document');
    expect(viewerSource).toContain('Page');
    expect(viewerSource).toContain('pdfjs');
    expect(viewerSource).toMatch(
      /pdfjs\.GlobalWorkerOptions\.workerSrc\s*=\s*['"]\/pdf\.worker\.min\.mjs['"]/,
    );
  });

  it('PdfViewer is a client component and offers "Buka di tab baru" fallback', () => {
    expect(viewerSource).toContain("'use client'");
    expect(viewerSource).toContain('Buka di tab baru');
    expect(viewerSource).toMatch(/target=['"]_blank['"]/);
  });

  it('pnpm copy:pdf-worker generates a non-empty public/pdf.worker.min.mjs matching pdfjs-dist', () => {
    const target = `${root}/public/pdf.worker.min.mjs`;

    const output = execFileSync(
      process.execPath,
      ['scripts/copy-pdf-worker.mjs'],
      { cwd: root, encoding: 'utf8' },
    );

    expect(output).toContain('Copied PDF worker');
    expect(existsSync(target)).toBe(true);
    expect(statSync(target).size).toBeGreaterThan(0);

    const pdfjsRoot = fileURLToPath(new URL('../../node_modules/pdfjs-dist', import.meta.url));
    const source = readFileSync(`${pdfjsRoot}/build/pdf.worker.min.mjs`);
    expect(readFileSync(target).equals(source)).toBe(true);
  });
});
