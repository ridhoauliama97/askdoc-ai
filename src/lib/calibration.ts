import { z } from 'zod';

/**
 * Metrik kalibrasi retrieval. Semua fungsi di modul ini murni (pure) supaya
 * bisa diuji tanpa database atau embedding. Script `scripts/calibrate-retrieval.ts`
 * memanggil fungsi-fungsi ini setelah menjalankan retrieval sungguhan.
 */

/** Threshold yang diuji kalibrasi (sesuai desain §10.1). */
export const DEFAULT_THRESHOLDS = [
  0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5,
] as const;

/** hit@k dievaluasi pada 5 chunk teratas, sama dengan MATCH_COUNT. */
export const HIT_AT_K = 5;

export type CalibrationCase = {
  question: string;
  /** Halaman yang diharapkan, atau null bila jawabannya tidak ada di dokumen. */
  expectedPage: number | null;
};

export type CalibrationResult = {
  question: string;
  retrievedPages: number[];
};

export type ThresholdResults = {
  threshold: number;
  results: CalibrationResult[];
};

export type ThresholdRow = {
  threshold: number;
  hitCount: number;
  answerableCount: number;
  /** hitCount / answerableCount; 0 bila tidak ada kasus berjawaban. */
  hitAt5: number;
  /** Mean reciprocal rank di kasus berjawaban saja. */
  mrr: number;
  falsePositiveCount: number;
  falsePositiveRate: number;
};

const calibrationCaseSchema = z.object({
  question: z.string().trim().min(1, 'question wajib diisi.'),
  expectedPage: z
    .number('expectedPage harus angka atau null.')
    .int()
    .positive()
    .nullable(),
});

/**
 * Memvalidasi fixture kasus kalibrasi. Digunakan oleh script untuk memastikan
 * `retrieval-cases.json` valid sebelum satu pun embedding dipanggil.
 */
export function parseCalibrationCases(input: unknown): CalibrationCase[] {
  return z.array(calibrationCaseSchema).parse(input);
}

/**
 * True bila halaman yang diharapkan muncul di k hasil teratas. Kasus "tidak
 * ada jawaban" (expectedPage null) selalu false dan dikeluarkan dari hit@5.
 */
export function hitAtK(
  expectedPage: number | null,
  retrievedPages: number[],
  k: number,
): boolean {
  if (expectedPage === null) {
    return false;
  }

  return retrievedPages.slice(0, k).includes(expectedPage);
}

/** Reciprocal rank halaman yang diharapkan; 0 bila tidak ditemukan. */
export function mrr(
  expectedPage: number | null,
  retrievedPages: number[],
): number {
  if (expectedPage === null) {
    return 0;
  }

  const rank = retrievedPages.indexOf(expectedPage);

  return rank === -1 ? 0 : 1 / (rank + 1);
}

/**
 * Banyaknya kasus "tidak ada jawaban" yang tetap mengembalikan chunk
 * (false positive). `cases` dan `results` harus sejajar per indeks.
 */
export function falsePositiveCount(
  cases: CalibrationCase[],
  results: CalibrationResult[],
): number {
  if (cases.length !== results.length) {
    throw new Error('Jumlah cases dan results tidak sama.');
  }

  let count = 0;

  for (let index = 0; index < cases.length; index += 1) {
    if (
      cases[index].expectedPage === null &&
      results[index].retrievedPages.length > 0
    ) {
      count += 1;
    }
  }

  return count;
}

/** Proporsi kasus "tidak ada jawaban" yang salah men-retrieve chunk. */
export function falsePositiveRate(
  cases: CalibrationCase[],
  results: CalibrationResult[],
): number {
  const count = falsePositiveCount(cases, results);
  const notFoundCount = cases.filter(
    (testCase) => testCase.expectedPage === null,
  ).length;

  return notFoundCount === 0 ? 0 : count / notFoundCount;
}

/**
 * Menghitung satu baris metrik per threshold. Baris diurutkan menaik menurut
 * threshold agar tabel script mudah dibaca dan aturan rekomendasi deterministik.
 */
export function buildThresholdTable(
  cases: CalibrationCase[],
  perThreshold: ThresholdResults[],
): ThresholdRow[] {
  return perThreshold
    .map(({ threshold, results }) => {
      const falsePositives = falsePositiveCount(cases, results);
      let hitCount = 0;
      let answerableCount = 0;
      let mrrSum = 0;

      for (let index = 0; index < cases.length; index += 1) {
        const expectedPage = cases[index].expectedPage;

        if (expectedPage === null) {
          continue;
        }

        answerableCount += 1;
        mrrSum += mrr(expectedPage, results[index].retrievedPages);

        if (hitAtK(expectedPage, results[index].retrievedPages, HIT_AT_K)) {
          hitCount += 1;
        }
      }

      const notFoundCount = cases.length - answerableCount;

      return {
        threshold,
        hitCount,
        answerableCount,
        hitAt5: answerableCount === 0 ? 0 : hitCount / answerableCount,
        mrr: answerableCount === 0 ? 0 : mrrSum / answerableCount,
        falsePositiveCount: falsePositives,
        falsePositiveRate:
          notFoundCount === 0 ? 0 : falsePositives / notFoundCount,
      };
    })
    .sort((a, b) => a.threshold - b.threshold);
}

/**
 * Merekomendasikan threshold tertinggi yang mempertahankan hit@5 maksimum
 * sambil meminimalkan false positive. Mengembalikan null bila tabel kosong
 * atau tidak ada satu pun threshold yang menghasilkan hit — dalam kasus itu
 * tidak ada rekomendasi yang bisa dipertanggungjawabkan.
 */
export function recommendThreshold(
  rows: ThresholdRow[],
): ThresholdRow | null {
  if (rows.length === 0) {
    return null;
  }

  const maxHitAt5 = Math.max(...rows.map((row) => row.hitAt5));

  if (maxHitAt5 === 0) {
    return null;
  }

  const bestHit = rows.filter((row) => row.hitAt5 === maxHitAt5);
  const minFalsePositives = Math.min(
    ...bestHit.map((row) => row.falsePositiveCount),
  );

  return bestHit
    .filter((row) => row.falsePositiveCount === minFalsePositives)
    .reduce((highest, row) => (row.threshold > highest.threshold ? row : highest));
}
