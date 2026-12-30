import { test, expect } from 'bun:test';
import {
  ABSENT_REASON, RESIGN_REASON, computeSeverance, serviceStartDate, settlementReasonOptions, severanceOverrideError,
} from './severance';
import { parseTenureMonths } from './severanceReserve';

// Nilai awal 0037 & 0043.
const pesangonTable = parseTenureMonths([0, 1, 2, 3, 4, 5, 6, 7, 8].map((y) => ({ from_years: y, months: y + 1 })));
const upmkTable = parseTenureMonths([[3, 2], [6, 3], [9, 4], [12, 5], [15, 6], [18, 7], [21, 8], [24, 10]].map(([from_years, months]) => ({ from_years, months })));
const separationTable = parseTenureMonths([{ from_years: 0, months: 1 }, { from_years: 6, months: 1.5 }, { from_years: 9, months: 2 }]);

const base = {
  fixedWage: 6_915_000, serviceStart: '2019-03-01', resignDate: '2026-12-15', pesangonTable, upmkTable, separationTable,
  absentPercent: 50, annualLeaveDays: 0, longLeaveDays: 0, leaveDivisor: 21, travelHome: 0, otherRights: 0,
};

test('masa kerja 7,8 tahun, upah tetap 6.915.000, Pensiun 2×/1× → UP 2 × 8, UPMK 1 × 3', () => {
  const r = computeSeverance({ ...base, reason: { kind: 'phk', label: 'Pensiun', multipliers: { pesangon: 2, upmk: 1, uang_pisah: 0 } } });
  expect(r.years).toBe(7);
  expect(r.up).toEqual({ months: 8, factor: 2, amount: 2 * 8 * 6_915_000 });
  expect(r.upmk).toEqual({ months: 3, factor: 1, amount: 1 * 3 * 6_915_000 });
  expect(r.separation.amount).toBe(0);
  expect(r.total).toBe(110_640_000 + 20_745_000);
});

test('UPH: sisa cuti tahunan + istirahat panjang ÷ pembagi + biaya pulang + hak lain', () => {
  const r = computeSeverance({ ...base, annualLeaveDays: 5, longLeaveDays: 30, travelHome: 750_000, otherRights: 250_000,
    reason: { kind: 'phk', label: 'Pensiun', multipliers: { pesangon: 2, upmk: 1, uang_pisah: 0 } } });
  expect(r.uph.leaveAmount).toBe(Math.round(35 * 6_915_000 / 21));
  expect(r.uph.amount).toBe(r.uph.leaveAmount + 1_000_000);
});

test('mengundurkan diri: tanpa UP/UPMK, uang pisah 1,5 bulan (masa kerja ≥ 6 tahun)', () => {
  const r = computeSeverance({ ...base, reason: { kind: 'resign', label: RESIGN_REASON } });
  expect(r.up.amount + r.upmk.amount).toBe(0);
  expect(r.separation).toEqual({ months: 1.5, factor: 1, amount: Math.round(1.5 * 6_915_000) });
});

test('mangkir 5 hari: uang pisah × 50%', () => {
  const r = computeSeverance({ ...base, reason: { kind: 'mangkir', label: ABSENT_REASON } });
  expect(r.separation).toEqual({ months: 1.5, factor: 0.5, amount: Math.round(0.75 * 6_915_000) });
  const junior = computeSeverance({ ...base, serviceStart: '2025-01-01', reason: { kind: 'mangkir', label: ABSENT_REASON } });
  expect(junior.separation.months).toBe(1); // paling sedikit 1 bulan
});

test('pilihan alasan: tabel PHK tanpa "Mengundurkan diri"/dasar cadangan, plus resign & mangkir', () => {
  const opts = settlementReasonOptions({
    'Pensiun': { pesangon: 1.75, upmk: 1, uang_pisah: 0 },
    'Mengundurkan diri': { pesangon: 0, upmk: 0, uang_pisah: 0 },
    'Dasar cadangan (Pasal 40)': { pesangon: 1, upmk: 1, uang_pisah: 0 },
  });
  expect(opts.map((o) => [o.kind, o.label])).toEqual([['phk', 'Pensiun'], ['resign', RESIGN_REASON], ['mangkir', ABSENT_REASON]]);
});

test('masa kerja sejak kontrak PKWT pertama bila lebih awal', () => {
  expect(serviceStartDate('2021-01-01', ['2019-03-01', null, '2020-03-01'])).toBe('2019-03-01');
  expect(serviceStartDate('2021-01-01', [])).toBe('2021-01-01');
  expect(serviceStartDate(null, [])).toBeNull();
});

test('koreksi HR wajib alasan', () => {
  expect(severanceOverrideError(1000, 1000, '')).toBeNull();
  expect(severanceOverrideError(1000, 900, '')).toBe('severance.errors.reasonRequired');
  expect(severanceOverrideError(1000, 900, 'kesepakatan bersama')).toBeNull();
  expect(severanceOverrideError(1000, -1, 'x')).toBe('severance.errors.amount');
});
