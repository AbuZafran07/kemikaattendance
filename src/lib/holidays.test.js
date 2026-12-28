import { test, expect } from 'bun:test';
import {
  countLeaveWorkingDays, holidayType, isNonWorkingHoliday, isOvertimeHoliday, normalizeHoliday, overtimeDayType,
} from './holidays.ts';

const holidays = [
  { id: '1', name: 'Cuti Bersama Natal', date: '2026-12-24', type: 'cuti_bersama' },
  { id: '2', name: 'Natal', date: '2026-12-25', type: 'libur_nasional' },
  { id: '3', name: 'Data lama', date: '2026-08-17' },
];
const weekend = (d) => { const day = new Date(`${d}T00:00:00Z`).getUTCDay(); return day === 0 || day === 6; };

test('24 Des cuti bersama & 25 Des libur nasional tidak dihitung hari cuti', () => {
  // 2026: 21 Senin … 25 Jumat, 26 Sabtu. Senin–Jumat 21–25 Des = 3 hari (bukan 5);
  // 22–26 Des = 2 hari karena 26 Des hari Sabtu.
  expect(countLeaveWorkingDays('2026-12-22', '2026-12-26', holidays)).toBe(2);
  expect(countLeaveWorkingDays('2026-12-21', '2026-12-25', holidays)).toBe(3);
  expect(countLeaveWorkingDays('2026-12-21', '2026-12-25', [])).toBe(5);
});

test('rentang tidak valid = 0; lintas tahun dihitung', () => {
  expect(countLeaveWorkingDays('2026-12-26', '2026-12-22', holidays)).toBe(0);
  expect(countLeaveWorkingDays('', '2026-12-22', holidays)).toBe(0);
  expect(countLeaveWorkingDays('2026-12-31', '2027-01-04', [])).toBe(3);
});

test('data lama tanpa jenis = libur nasional', () => {
  expect(holidayType(holidays[2])).toBe('libur_nasional');
  expect(normalizeHoliday(holidays[2]).type).toBe('libur_nasional');
  expect(holidayType({ type: 'cuti_bersama' })).toBe('cuti_bersama');
});

test('kedua jenis bukan hari kerja; hanya libur nasional bertarif lembur hari libur', () => {
  expect(isNonWorkingHoliday('2026-12-24', holidays)).toBe(true);
  expect(isNonWorkingHoliday('2026-12-25', holidays)).toBe(true);
  expect(isOvertimeHoliday('2026-12-24', holidays)).toBe(false);
  expect(isOvertimeHoliday('2026-12-25', holidays)).toBe(true);
  expect(isOvertimeHoliday('2026-08-17', holidays)).toBe(true);
  expect(overtimeDayType('2026-12-24', holidays, weekend)).toBe('weekday');
  expect(overtimeDayType('2026-12-25', holidays, weekend)).toBe('holiday');
  expect(overtimeDayType('2026-12-26', holidays, weekend)).toBe('weekend');
});
