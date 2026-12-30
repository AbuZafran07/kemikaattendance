import { test, expect } from 'bun:test';
import {
  countCalendarDays, currentLongLeave, forfeitsAnnualLeave, isLongLeaveUsable, longLeaveCycleDate,
  longLeaveRemaining, translateLongLeaveError,
} from './longLeave';

test('hari kalender: akhir pekan & libur tetap terhitung', () => {
  expect(countCalendarDays('2027-03-01', '2027-03-30')).toBe(30);
  expect(countCalendarDays('2027-02-27', '2027-03-01')).toBe(3);
  expect(countCalendarDays('2027-03-02', '2027-03-01')).toBe(0);
});

test('siklus hak: join 2021-01-06 → 2026-01-06 (siklus 1), 2031-01-06 (siklus 2)', () => {
  expect(longLeaveCycleDate('2021-01-06', 5, 1)).toBe('2026-01-06');
  expect(longLeaveCycleDate('2021-01-06', 5, 2)).toBe('2031-01-06');
  expect(longLeaveCycleDate('2020-02-29', 5, 1)).toBe('2025-02-28');
});

test('sisa hari & masa berlaku', () => {
  const e = { id: '1', cycle_no: 1, eligible_date: '2026-10-28', expires_date: '2028-10-27', days_total: 30, days_used: 10, status: 'active' };
  expect(longLeaveRemaining(e, 5)).toBe(15);
  expect(longLeaveRemaining({ days_total: 30, days_used: 30 }, 5)).toBe(0);
  expect(isLongLeaveUsable(e, '2027-01-01')).toBe(true);
  expect(isLongLeaveUsable(e, '2028-10-28')).toBe(false);
  expect(isLongLeaveUsable({ ...e, status: 'used' }, '2027-01-01')).toBe(false);
  expect(isLongLeaveUsable({ ...e, status: 'deferred' }, '2027-01-01')).toBe(true);
});

test('kartu: hak yang berlaku hari ini, lalu yang terbaru', () => {
  const old = { id: 'a', cycle_no: 1, eligible_date: '2026-10-28', expires_date: '2028-10-27', days_total: 30, days_used: 0, status: 'active' };
  const next = { id: 'b', cycle_no: 2, eligible_date: '2031-01-06', expires_date: '2033-01-05', days_total: 30, days_used: 0, status: 'active' };
  expect(currentLongLeave([old], '2027-01-01')?.id).toBe('a');
  expect(currentLongLeave([old, next], '2031-02-01')?.id).toBe('b');
  expect(currentLongLeave([], '2027-01-01')).toBeNull();
});

test('ambil 30 hari → cuti tahunan tahun itu gugur hanya pada pengambilan pertama', () => {
  expect(forfeitsAnnualLeave('2027-03-01', [])).toBe(true);
  expect(forfeitsAnnualLeave('2027-09-01', ['2027-03-01'])).toBe(false);
  expect(forfeitsAnnualLeave('2028-01-10', ['2027-03-01'])).toBe(true);
});

test('pesan error SQL → kunci i18n', () => {
  expect(translateLongLeaveError('ERROR: PEMBERITAHUAN_MINIMAL_7_HARI')).toEqual({ key: 'longLeave.errors.notice', values: { n: '7' } });
  expect(translateLongLeaveError('SISA_ISTIRAHAT_PANJANG_20_HARI')).toEqual({ key: 'longLeave.errors.remaining', values: { n: '20' } });
  expect(translateLongLeaveError('ISTIRAHAT_PANJANG_MAKS_2_KALI')).toEqual({ key: 'longLeave.errors.split', values: { n: '2' } });
  expect(translateLongLeaveError('ISTIRAHAT_PANJANG_TIDAK_ADA_HAK')?.key).toBe('longLeave.errors.ISTIRAHAT_PANJANG_TIDAK_ADA_HAK');
  expect(translateLongLeaveError('lain')).toBeNull();
});
