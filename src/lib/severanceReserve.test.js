import { test, expect, describe } from 'bun:test';
import {
  parseTenureMonths, parseSeveranceTable, completedServiceYears, monthsForService, computeSeveranceReserve,
  isReserveEligible, sumReserves, defaultSeveranceReason,
} from './severanceReserve.ts';
import { validatePolicyValue } from './policyParameters.ts';

// Tabel PP 35/2021 Pasal 40 — diberikan sebagai input parameter, bukan konstanta kode.
const pesangonTable = parseTenureMonths([
  { from_years: 0, months: 1 }, { from_years: 1, months: 2 }, { from_years: 2, months: 3 }, { from_years: 3, months: 4 },
  { from_years: 4, months: 5 }, { from_years: 5, months: 6 }, { from_years: 6, months: 7 }, { from_years: 7, months: 8 },
  { from_years: 8, months: 9 },
]);
const upmkTable = parseTenureMonths([
  { from_years: 24, months: 10 }, { from_years: 3, months: 2 }, { from_years: 6, months: 3 }, { from_years: 9, months: 4 },
  { from_years: 12, months: 5 }, { from_years: 15, months: 6 }, { from_years: 18, months: 7 }, { from_years: 21, months: 8 },
]);
const base = { multipliers: { pesangon: 1, upmk: 1 }, pesangonTable, upmkTable };

describe('masa kerja', () => {
  test('tahun penuh, termasuk ulang tahun kerja & kabisat', () => {
    expect(completedServiceYears('2020-01-15', '2027-01-14')).toBe(6);
    expect(completedServiceYears('2020-01-15', '2027-01-15')).toBe(7);
    expect(completedServiceYears('2024-02-29', '2027-02-28')).toBe(2);
    expect(completedServiceYears('2027-02-01', '2027-01-01')).toBe(0);
    expect(completedServiceYears(null, '2027-01-01')).toBe(0);
  });

  test('bulan upah per masa kerja (tabel diurutkan)', () => {
    expect(upmkTable[0].from_years).toBe(3);
    expect(monthsForService(pesangonTable, 0)).toBe(1);
    expect(monthsForService(pesangonTable, 8)).toBe(9);
    expect(monthsForService(pesangonTable, 30)).toBe(9);
    expect(monthsForService(upmkTable, 2)).toBe(0);
    expect(monthsForService(upmkTable, 5)).toBe(2);
    expect(monthsForService(upmkTable, 24)).toBe(10);
  });
});

describe('computeSeveranceReserve', () => {
  test('7 tahun, upah tetap 8.000.000: pesangon 8 bln + UPMK 3 bln', () => {
    const r = computeSeveranceReserve({ ...base, fixedWage: 8000000, joinDate: '2020-01-15', asOf: '2027-01-20' });
    expect(r).toEqual({ years: 7, pesangonMonths: 8, upmkMonths: 3, pesangon: 64000000, upmk: 24000000, total: 88000000 });
  });

  test('< 1 tahun: 1 bulan pesangon, tanpa UPMK', () => {
    const r = computeSeveranceReserve({ ...base, fixedWage: 5750389.31, joinDate: '2026-06-01', asOf: '2027-01-20' });
    expect(r).toEqual({ years: 0, pesangonMonths: 1, upmkMonths: 0, pesangon: 5750389, upmk: 0, total: 5750389 });
  });

  test('pengali alasan PHK (mis. pensiun 1,75× pesangon)', () => {
    const r = computeSeveranceReserve({ ...base, multipliers: { pesangon: 1.75, upmk: 1 }, fixedWage: 10000000, joinDate: '2000-01-01', asOf: '2027-01-01' });
    expect(r.pesangonMonths).toBe(15.75);
    expect(r.pesangon).toBe(157500000);
    expect(r.upmk).toBe(100000000);
  });

  test('upah kosong / tabel kosong → 0', () => {
    expect(computeSeveranceReserve({ ...base, fixedWage: 0, joinDate: '2010-01-01', asOf: '2027-01-01' }).total).toBe(0);
    expect(computeSeveranceReserve({ ...base, pesangonTable: [], upmkTable: [], fixedWage: 9e6, joinDate: '2010-01-01', asOf: '2027-01-01' }).total).toBe(0);
  });
});

test('hanya karyawan tetap aktif, bukan super admin', () => {
  const admins = new Set(['a']);
  expect(isReserveEligible({ id: 'x', status: 'Active', contract_type: 'permanent' }, admins)).toBe(true);
  expect(isReserveEligible({ id: 'x', status: 'Active', contract_type: null }, admins)).toBe(true);
  expect(isReserveEligible({ id: 'x', status: 'Active', contract_type: 'contract' }, admins)).toBe(false);
  expect(isReserveEligible({ id: 'x', status: 'Resigned', contract_type: 'permanent' }, admins)).toBe(false);
  expect(isReserveEligible({ id: 'a', status: 'Active', contract_type: 'permanent' }, admins)).toBe(false);
});

test('total & alasan default', () => {
  expect(sumReserves([{ pesangon: 1, upmk: 2, total: 3 }, { pesangon: 10, upmk: 0, total: 10 }])).toEqual({ pesangon: 11, upmk: 2, total: 13 });
  const table = parseSeveranceTable({ Pensiun: { pesangon: 1.75, upmk: 1, uang_pisah: 0 }, Dasar: { pesangon: 1, upmk: 1, uang_pisah: 0 }, rusak: 5 });
  expect(Object.keys(table)).toEqual(['Pensiun', 'Dasar']);
  expect(defaultSeveranceReason(table)).toBe('Dasar');
  expect(defaultSeveranceReason({})).toBeNull();
});

test('validasi jenis tenure_months', () => {
  const def = { key: 'a.b', value_kind: 'tenure_months', min_value: null, max_value: null, allowed_values: null };
  expect(validatePolicyValue(def, [{ from_years: 0, months: 1 }, { from_years: 1, months: 2.5 }])).toBeNull();
  expect(validatePolicyValue(def, [])).toBe('DAFTAR_KOSONG');
  expect(validatePolicyValue(def, [{ from_years: 1.5, months: 1 }])).toBe('HARUS_BILANGAN_BULAT');
  expect(validatePolicyValue(def, [{ from_years: 3, months: 1 }, { from_years: 3, months: 2 }])).toBe('RENTANG_TIDAK_URUT');
  expect(validatePolicyValue(def, [{ from_years: 0, months: -1 }])).toBe('DI_BAWAH_MINIMUM');
});
