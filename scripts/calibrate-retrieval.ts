/**
 * Kalibrasi threshold retrieval (§10.1 desain).
 *
 * Jalankan lokal saja:
 *   pnpm calibrate --document-id <uuid> [--thresholds 0.2,0.3,0.4]
 *
 * Upload fixture PDF (`scripts/fixtures/peraturan-perusahaan.pdf`) lewat UI,
 * tunggu status "ready", lalu salin document id-nya. Script memakai env
 * server yang sama (`.env.local`); nilai env yang sudah ada di proses tidak
 * ditimpa. Script tidak pernah dipanggil saat request pengguna dan tidak
 * menulis env secara otomatis — keputusan akhir threshold tetap di env.
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZodError } from 'zod';
import {
  buildThresholdTable,
  DEFAULT_THRESHOLDS,
  HIT_AT_K,
  parseCalibrationCases,
  recommendThreshold,
  type CalibrationResult,
  type ThresholdResults,
  type ThresholdRow,
} from '@/lib/calibration';
import { retrieveChunks } from '@/lib/retrieval';
import { getServiceClient } from '@/lib/supabase/server';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const CASES_PATH = join(SCRIPT_DIR, 'fixtures', 'retrieval-cases.json');
const ENV_PATH = join(SCRIPT_DIR, '..', '.env.local');

/** hit@5 dievaluasi dari 5 chunk teratas, sama dengan MATCH_COUNT runtime. */
const MATCH_COUNT = HIT_AT_K;

class CalibrationUsageError extends Error {}

type CalibrationArgs = {
  documentId: string;
  thresholds: number[];
};

/**
 * Memuat `.env.local` secara read-only bila ada, seperti yang dilakukan
 * Next.js. Variabel yang sudah ada di lingkungan proses tidak ditimpa.
 */
function loadLocalEnv(): void {
  try {
    process.loadEnvFile(ENV_PATH);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;

    if (code !== 'ENOENT') {
      console.warn(
        `Peringatan: tidak bisa membaca ${ENV_PATH}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}

function parseThresholds(raw: string): number[] {
  const values = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (values.length === 0) {
    throw new CalibrationUsageError(
      '--thresholds tidak boleh kosong. Contoh: --thresholds 0.2,0.3,0.4',
    );
  }

  const thresholds: number[] = [];

  for (const value of values) {
    const parsed = Number(value);

    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
      throw new CalibrationUsageError(
        `Threshold tidak valid: "${value}". Harus angka antara 0 dan 1.`,
      );
    }

    thresholds.push(parsed);
  }

  return thresholds;
}

function parseArgs(argv: string[]): CalibrationArgs {
  let documentId: string | undefined;
  let thresholds: readonly number[] = DEFAULT_THRESHOLDS;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--document-id') {
      documentId = argv[index + 1];
      index += 1;
    } else if (arg === '--thresholds') {
      thresholds = parseThresholds(argv[index + 1] ?? '');
      index += 1;
    }
  }

  if (!documentId || documentId.trim() === '') {
    throw new CalibrationUsageError(
      'Gunakan --document-id <uuid>. Contoh: pnpm calibrate --document-id 7c9e6679-7425-40de-944b-e07fc1f90ae7',
    );
  }

  return { documentId: documentId.trim(), thresholds: [...thresholds] };
}

function formatTable(rows: ThresholdRow[]): string {
  const header = ['threshold', 'hit@5', 'mrr', 'false positive'];
  const lines = rows.map((row) => [
    row.threshold.toFixed(2),
    `${row.hitCount}/${row.answerableCount} (${row.hitAt5.toFixed(3)})`,
    row.mrr.toFixed(3),
    `${row.falsePositiveCount} (${row.falsePositiveRate.toFixed(3)})`,
  ]);
  const widths = header.map((label, index) =>
    Math.max(label.length, ...lines.map((line) => line[index].length)),
  );
  const formatRow = (cells: string[]) =>
    cells
      .map((cell, index) => cell.padEnd(widths[index]))
      .join('  ')
      .trimEnd();

  return [formatRow(header), ...lines.map(formatRow)].join('\n');
}

function formatRecommendation(row: ThresholdRow): string {
  return (
    `Rekomendasi: tetapkan MATCH_THRESHOLD=${row.threshold} ` +
    `(hit@5 ${row.hitCount}/${row.answerableCount}, MRR ${row.mrr.toFixed(3)}, ` +
    `${row.falsePositiveCount} false positive). ` +
    'Script tidak menulis env; set secara manual di .env.local.'
  );
}

async function main(): Promise<void> {
  const { documentId, thresholds } = parseArgs(process.argv.slice(2));
  const cases = parseCalibrationCases(
    JSON.parse(await readFile(CASES_PATH, 'utf8')) as unknown,
  );

  console.log(
    `Kalibrasi dokumen ${documentId} dengan ${cases.length} kasus ` +
      `(${cases.filter((testCase) => testCase.expectedPage === null).length} tanpa jawaban).`,
  );

  const supabase = getServiceClient();
  const perThreshold: ThresholdResults[] = [];

  for (const threshold of thresholds) {
    console.error(`Menguji threshold ${threshold.toFixed(2)} …`);
    const results: CalibrationResult[] = [];

    for (const testCase of cases) {
      const chunks = await retrieveChunks(supabase, {
        documentId,
        query: testCase.question,
        matchCount: MATCH_COUNT,
        threshold,
      });

      results.push({
        question: testCase.question,
        retrievedPages: chunks.map((chunk) => chunk.page),
      });
    }

    perThreshold.push({ threshold, results });
  }

  const table = buildThresholdTable(cases, perThreshold);

  console.log(formatTable(table));

  if (!table.some((row) => row.hitCount > 0 || row.falsePositiveCount > 0)) {
    console.warn(
      'Peringatan: tidak ada satu pun threshold yang men-retrieve chunk. ' +
        'Periksa document-id dan pastikan dokumen berstatus "ready".',
    );
  }

  const recommendation = recommendThreshold(table);

  if (recommendation) {
    console.log(formatRecommendation(recommendation));
  } else {
    console.log(
      'Rekomendasi: tidak ada — tidak ada threshold yang men-retrieve halaman yang diharapkan.',
    );
  }
}

loadLocalEnv();

main().catch((error: unknown) => {
  if (error instanceof CalibrationUsageError) {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
    return;
  }

  if (error instanceof ZodError) {
    console.error('Error konfigurasi:');
    for (const issue of error.issues) {
      const label =
        issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
      console.error(`- ${label}${issue.message}`);
    }
    console.error(
      'Periksa .env.local (lihat .env.example untuk daftar variabel yang wajib diisi).',
    );
    process.exitCode = 1;
    return;
  }

  console.error(
    `Kalibrasi gagal: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
