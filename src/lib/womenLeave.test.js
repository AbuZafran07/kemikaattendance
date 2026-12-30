import { test, expect } from 'bun:test';
import {
  canRequestWomenLeave, endAfterDays, isWomenLeaveType, maternityEndDate, maternityExtensionRange, translateWomenLeaveError,
} from './womenLeave';

test('hanya karyawati', () => {
  expect(canRequestWomenLeave('P')).toBe(true);
  expect(canRequestWomenLeave('L')).toBe(false);
  expect(canRequestWomenLeave(null)).toBe(false);
  expect(isWomenLeaveType('istirahat_haid')).toBe(true);
  expect(isWomenLeaveType('cuti_tahunan')).toBe(false);
});

test('cuti melahirkan 3 bulan + perpanjangan 3 bulan mulai 2027-02-01', () => {
  expect(maternityEndDate('2027-02-01', 3)).toBe('2027-04-30');
  const base = { id: 'b', start_date: '2027-02-01', end_date: '2027-04-30' };
  expect(maternityExtensionRange(base, 3, 3)).toEqual({ start: '2027-05-01', end: '2027-07-31' });
  expect(maternityExtensionRange(base, 3, 0)).toBeNull();
  expect(maternityEndDate('2027-01-31', 1)).toBe('2027-02-27');
});

test('keguguran 45 hari kalender; haid 2 hari', () => {
  expect(endAfterDays('2027-03-01', 45)).toBe('2027-04-14');
  expect(endAfterDays('2027-03-01', 2)).toBe('2027-03-02');
});

test('pesan error SQL → kunci i18n', () => {
  expect(translateWomenLeaveError('CUTI_MELAHIRKAN_MAKS_3_BULAN')).toEqual({ key: 'womenLeave.errors.maternityMax', values: { n: '3' } });
  expect(translateWomenLeaveError('PERPANJANGAN_MAKS_3_BULAN')).toEqual({ key: 'womenLeave.errors.extensionMax', values: { n: '3' } });
  expect(translateWomenLeaveError('ISTIRAHAT_HAID_MAKS_2_HARI')).toEqual({ key: 'womenLeave.errors.menstrualMax', values: { n: '2' } });
  expect(translateWomenLeaveError('KHUSUS_KARYAWATI')?.key).toBe('womenLeave.errors.KHUSUS_KARYAWATI');
  expect(translateWomenLeaveError('x')).toBeNull();
});
