import { test, expect, describe } from 'bun:test';
import {
  parseGradeRanges, findGrade, parseUmkByRegion, getWageScaleWarnings, previousWageFromChanges, summarizeWageWarnings, wageBaseline,
} from './wageScale.ts';

// Nilai parameter 2027 (wage.*), diberikan sebagai input — bukan konstanta kode.
const gradeRanges = parseGradeRanges([
  { grade: 'G1', min: 5751000, mid: 6326000, max: 6901000 },
  { grade: 'G2', min: 5923000, mid: 6664000, max: 7404000 },
  { grade: 'G6', min: 11501000, mid: 14377000, max: 17252000 },
  { grade: 'rusak' },
]);
const umkByRegion = parseUmkByRegion({ 'Kota Tangerang': 5750389.31, Kosong: 0, Teks: 'x' });
const base = { gradeRanges, umkByRegion, basicMinPercent: 75 };
const keys = (w) => w.map((x) => x.key);

describe('parse parameter', () => {
  test('baris grade rusak & UMK bukan angka diabaikan', () => {
    expect(gradeRanges.map((g) => g.grade)).toEqual(['G1', 'G2', 'G6']);
    expect(umkByRegion).toEqual({ 'Kota Tangerang': 5750389.31 });
    expect(parseGradeRanges(null)).toEqual([]);
    expect(parseUmkByRegion([1])).toEqual({});
    expect(findGrade(gradeRanges, 'G2').max).toBe(7404000);
    expect(findGrade(gradeRanges, null)).toBeNull();
  });
});

describe('getWageScaleWarnings', () => {
  test('upah tetap di bawah UMK (sampai sen) → merah', () => {
    const w = getWageScaleWarnings({ ...base, fixedWage: 5750389, basicSalary: 5000000, gradeCode: null });
    expect(w).toEqual([{ key: 'wageScale.warn.belowUmk', severity: 'red', values: { region: 'Kota Tangerang', amount: 5750389.31 } }]);
    expect(getWageScaleWarnings({ ...base, fixedWage: 5750389.31, basicSalary: 5000000, gradeCode: null })).toEqual([]);
  });

  test('di bawah / di atas rentang grade, grade tidak dikenal', () => {
    expect(keys(getWageScaleWarnings({ ...base, fixedWage: 5800000, basicSalary: 5000000, gradeCode: 'G2' })))
      .toEqual(['wageScale.warn.belowGrade']);
    expect(getWageScaleWarnings({ ...base, fixedWage: 7500000, basicSalary: 6000000, gradeCode: 'G2' })[0])
      .toEqual({ key: 'wageScale.warn.aboveGrade', severity: 'amber', values: { grade: 'G2', amount: 7404000 } });
    expect(getWageScaleWarnings({ ...base, fixedWage: 7404000, basicSalary: 6000000, gradeCode: 'G2' })).toEqual([]);
    expect(keys(getWageScaleWarnings({ ...base, fixedWage: 7000000, basicSalary: 6000000, gradeCode: 'G9' })))
      .toEqual(['wageScale.warn.gradeUnknown']);
  });

  test('gaji pokok < 75% upah tetap', () => {
    // 6.000.000 × 75% = 4.500.000
    expect(keys(getWageScaleWarnings({ ...base, fixedWage: 6000000, basicSalary: 4499999, gradeCode: 'G1' })))
      .toEqual(['wageScale.warn.basicBelowPercent']);
    expect(getWageScaleWarnings({ ...base, fixedWage: 6000000, basicSalary: 4500000, gradeCode: 'G1' })).toEqual([]);
    expect(getWageScaleWarnings({ ...base, basicMinPercent: null, fixedWage: 6000000, basicSalary: 1, gradeCode: 'G1' })).toEqual([]);
  });

  test('gaji pokok / tunjangan tetap turun dibanding sebelumnya', () => {
    const w = getWageScaleWarnings({
      ...base, fixedWage: 6000000, basicSalary: 5000000, gradeCode: 'G1',
      previous: { basicSalary: 5100000, fixedAllowances: 1200000 },
    });
    expect(w).toEqual([
      { key: 'wageScale.warn.basicDecreased', severity: 'amber', values: { from: 5100000, to: 5000000 } },
      { key: 'wageScale.warn.allowanceDecreased', severity: 'amber', values: { from: 1200000, to: 1000000 } },
    ]);
  });

  test('upah belum diisi tidak dinilai; banyak peringatan sekaligus', () => {
    expect(getWageScaleWarnings({ ...base, fixedWage: 0, basicSalary: 0, gradeCode: 'G1' })).toEqual([]);
    expect(keys(getWageScaleWarnings({ ...base, fixedWage: 5000000, basicSalary: 3000000, gradeCode: 'G1' })))
      .toEqual(['wageScale.warn.belowUmk', 'wageScale.warn.belowGrade', 'wageScale.warn.basicBelowPercent']);
  });
});

describe('previousWageFromChanges', () => {
  const current = { basic_salary: 5000000, tunjangan_jabatan: 800000, tunjangan_operasional: 200000, tunjangan_kehadiran_tetap: 0 };
  const ch = (field, old_value, new_value, changed_at) => ({ employee_id: 'e', field, old_value, new_value, changed_at });

  test('tanpa perubahan sejak periode lalu → tidak dibandingkan', () => {
    expect(previousWageFromChanges(current, [ch('basic_salary', 1, 5000000, '2026-11-01T00:00:00Z')], '2026-12-20T17:00:00Z')).toBeNull();
  });

  test('ambil nilai lama pada perubahan pertama tiap kolom', () => {
    const prev = previousWageFromChanges(current, [
      ch('basic_salary', 5200000, 5100000, '2026-12-22T01:00:00Z'),
      ch('basic_salary', 5100000, 5000000, '2026-12-23T01:00:00Z'),
      ch('tunjangan_jabatan', 1000000, 800000, '2026-12-22T02:00:00Z'),
    ], '2026-12-20T17:00:00Z');
    expect(prev).toEqual({ basic_salary: 5200000, tunjangan_jabatan: 1000000, tunjangan_operasional: 200000, tunjangan_kehadiran_tetap: 0 });
    expect(wageBaseline(6400000, prev.basic_salary)).toEqual({ basicSalary: 5200000, fixedAllowances: 1200000 });
  });
});

test('summarizeWageWarnings: hitung merah/kuning per karyawan & nama per jenis', () => {
  const red = { key: 'wageScale.warn.belowUmk', severity: 'red' };
  const amber = { key: 'wageScale.warn.belowGrade', severity: 'amber' };
  const s = summarizeWageWarnings([
    { name: 'A', warnings: [red, amber] }, { name: 'B', warnings: [amber] }, { name: 'C', warnings: [] },
  ]);
  expect(s).toEqual({ red: 1, amber: 1, byKey: { 'wageScale.warn.belowUmk': ['A'], 'wageScale.warn.belowGrade': ['A', 'B'] } });
});
