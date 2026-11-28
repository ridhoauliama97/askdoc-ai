// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildThresholdTable,
  DEFAULT_THRESHOLDS,
  falsePositiveCount,
  falsePositiveRate,
  HIT_AT_K,
  hitAtK,
  mrr,
  parseCalibrationCases,
  recommendThreshold,
  type CalibrationCase,
  type CalibrationResult,
  type ThresholdResults,
  type ThresholdRow,
} from '@/lib/calibration';
import fixtureCases from '../../scripts/fixtures/retrieval-cases.json';

function caseWith(
  question: string,
  expectedPage: number | null,
): CalibrationCase {
  return { question, expectedPage };
}

function resultWith(
  question: string,
  retrievedPages: number[],
): CalibrationResult {
  return { question, retrievedPages };
}

function resultsOf(pages: number[][]): CalibrationResult[] {
  return pages.map((pageList, index) => resultWith(`Q${index}`, pageList));
}

function rowOf(overrides: Partial<ThresholdRow> = {}): ThresholdRow {
  return {
    threshold: 0.35,
    hitCount: 8,
    answerableCount: 8,
    hitAt5: 1,
    mrr: 1,
    falsePositiveCount: 0,
    falsePositiveRate: 0,
    ...overrides,
  };
}

describe('hitAtK', () => {
  it('returns true when the expected page appears within the first k results', () => {
    expect(hitAtK(4, [4, 2, 3], 3)).toBe(true);
    expect(hitAtK(4, [2, 4, 3], 2)).toBe(true);
    expect(hitAtK(4, [4], 1)).toBe(true);
  });

  it('returns false when the expected page is missing or outside the top k', () => {
    expect(hitAtK(9, [4, 2, 3], 3)).toBe(false);
    expect(hitAtK(4, [2, 3, 4], 2)).toBe(false);
    expect(hitAtK(4, [], 3)).toBe(false);
    expect(hitAtK(4, [4], 0)).toBe(false);
  });

  it('returns false for not-found cases with a null expected page', () => {
    expect(hitAtK(null, [4, 2, 3], 3)).toBe(false);
  });
});

describe('mrr', () => {
  it('returns the reciprocal rank of the expected page', () => {
    expect(mrr(4, [4, 2, 3])).toBe(1);
    expect(mrr(4, [2, 4])).toBe(0.5);
    expect(mrr(4, [2, 3, 4])).toBeCloseTo(1 / 3);
  });

  it('returns 0 when the expected page is not retrieved', () => {
    expect(mrr(9, [4, 2, 3])).toBe(0);
    expect(mrr(4, [])).toBe(0);
  });

  it('returns 0 for not-found cases with a null expected page', () => {
    expect(mrr(null, [])).toBe(0);
    expect(mrr(null, [4, 2])).toBe(0);
  });
});

describe('falsePositiveRate', () => {
  const cases: CalibrationCase[] = [
    caseWith('Ada jawabannya.', 3),
    caseWith('Tidak ada jawabannya 1.', null),
    caseWith('Tidak ada jawabannya 2.', null),
    caseWith('Tidak ada jawabannya 3.', null),
  ];

  it('counts not-found cases that returned any chunk', () => {
    const results = [
      resultWith('Ada jawabannya.', [3]),
      resultWith('Tidak ada jawabannya 1.', [2, 5]),
      resultWith('Tidak ada jawabannya 2.', []),
      resultWith('Tidak ada jawabannya 3.', [7]),
    ];

    expect(falsePositiveCount(cases, results)).toBe(2);
    expect(falsePositiveRate(cases, results)).toBeCloseTo(2 / 3);
  });

  it('returns 0 when there are no not-found cases', () => {
    const onlyAnswerable = [caseWith('Ada jawabannya.', 3)];

    expect(
      falsePositiveRate(onlyAnswerable, [resultWith('Ada jawabannya.', [3])]),
    ).toBe(0);
  });

  it('throws when cases and results do not align', () => {
    expect(() => falsePositiveRate(cases, [])).toThrowError(/tidak sama/);
    expect(() => falsePositiveCount(cases, resultsOf([[], []]))).toThrowError(
      /tidak sama/,
    );
  });
});

describe('buildThresholdTable', () => {
  const cases: CalibrationCase[] = [
    caseWith('A', 2),
    caseWith('B', 4),
    caseWith('C', null),
  ];

  it('computes hit@5 and MRR over answerable cases only', () => {
    const table = buildThresholdTable(cases, [
      {
        threshold: 0.3,
        results: [
          resultWith('A', [2, 3]),
          resultWith('B', [9]),
          resultWith('C', [7]),
        ],
      },
    ]);

    expect(table).toHaveLength(1);

    const row = table[0];

    expect(row.threshold).toBe(0.3);
    expect(row.answerableCount).toBe(2);
    expect(row.hitCount).toBe(1);
    expect(row.hitAt5).toBeCloseTo(0.5);
    expect(row.mrr).toBeCloseTo((1 + 0) / 2);
    expect(row.falsePositiveCount).toBe(1);
    expect(row.falsePositiveRate).toBeCloseTo(1);
  });

  it('sorts rows by ascending threshold regardless of input order', () => {
    const perThreshold: ThresholdResults[] = [
      { threshold: 0.5, results: resultsOf([[2], [4], []]) },
      { threshold: 0.2, results: resultsOf([[2], [], []]) },
      { threshold: 0.35, results: resultsOf([[2], [4], [7]]) },
    ];

    const table = buildThresholdTable(cases, perThreshold);

    expect(table.map((row) => row.threshold)).toEqual([0.2, 0.35, 0.5]);
  });

  it('returns an empty table when no thresholds are given', () => {
    expect(buildThresholdTable(cases, [])).toEqual([]);
  });

  it('never produces NaN when there are no answerable cases', () => {
    const table = buildThresholdTable([caseWith('C', null)], [
      { threshold: 0.2, results: [resultWith('C', [1])] },
    ]);

    expect(table[0].hitAt5).toBe(0);
    expect(table[0].mrr).toBe(0);
    expect(table[0].falsePositiveCount).toBe(1);
    expect(table[0].falsePositiveRate).toBe(1);
  });
});

describe('recommendThreshold', () => {
  it('keeps hit@5 at its maximum while minimizing false positives', () => {
    const rows = [
      rowOf({ threshold: 0.2, falsePositiveCount: 3, falsePositiveRate: 0.5 }),
      rowOf({ threshold: 0.35 }),
      rowOf({
        threshold: 0.4,
        hitCount: 7,
        hitAt5: 0.875,
        mrr: 0.8,
      }),
    ];

    expect(recommendThreshold(rows)?.threshold).toBe(0.35);
  });

  it('breaks ties by the highest threshold', () => {
    const rows = [
      rowOf({ threshold: 0.3 }),
      rowOf({ threshold: 0.5 }),
      rowOf({ threshold: 0.4 }),
    ];

    expect(recommendThreshold(rows)?.threshold).toBe(0.5);
  });

  it('returns null for an empty table', () => {
    expect(recommendThreshold([])).toBeNull();
  });

  it('returns null when no threshold retrieves a single hit', () => {
    const rows = [
      rowOf({
        threshold: 0.2,
        hitCount: 0,
        hitAt5: 0,
        mrr: 0,
        falsePositiveRate: 0,
      }),
      rowOf({
        threshold: 0.5,
        hitCount: 0,
        hitAt5: 0,
        mrr: 0,
        falsePositiveRate: 0,
      }),
    ];

    expect(recommendThreshold(rows)).toBeNull();
  });
});

describe('parseCalibrationCases', () => {
  it('accepts the shipped 14-case fixture with the expected pages', () => {
    const cases = parseCalibrationCases(fixtureCases);

    expect(cases).toHaveLength(14);
    expect(cases.filter((testCase) => testCase.expectedPage !== null)).toHaveLength(8);
    expect(cases.filter((testCase) => testCase.expectedPage === null)).toHaveLength(6);
    expect(cases.map((testCase) => testCase.expectedPage)).toEqual([
      4, 3, 3, 5, 4, 6, 2, 8, null, null, null, null, null, null,
    ]);
    expect(new Set(cases.map((testCase) => testCase.question)).size).toBe(14);
  });

  it('rejects missing questions and invalid pages', () => {
    expect(() => parseCalibrationCases([{ expectedPage: 4 }])).toThrow();
    expect(() =>
      parseCalibrationCases([{ question: 'X', expectedPage: 0 }]),
    ).toThrow();
    expect(() =>
      parseCalibrationCases([{ question: 'X', expectedPage: -1 }]),
    ).toThrow();
    expect(() =>
      parseCalibrationCases([{ question: 'X', expectedPage: '4' }]),
    ).toThrow();
    expect(() => parseCalibrationCases('bukan array')).toThrow();
  });
});

describe('calibration constants', () => {
  it('calibrates over the seven design thresholds with hit@5', () => {
    expect(DEFAULT_THRESHOLDS).toEqual([
      0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5,
    ]);
    expect(HIT_AT_K).toBe(5);
  });
});
