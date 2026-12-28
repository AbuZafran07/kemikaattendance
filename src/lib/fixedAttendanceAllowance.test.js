import { test, expect } from 'bun:test';
import {
  isFixedAttendanceAllowanceActive, isLegacyAttendanceAllowanceActive, withFixedAttendanceForDate,
  proratedFixedAttendance, defaultFixedAttendanceFor, getFixedAttendanceWarning, isBoardMember,
} from './fixedAttendanceAllowance.ts';
import {
  getFullMonthlyWage, getThrWage, getLegacyAttendanceAllowance, getProfileAllowanceTotal, getIncidentalIncomeTotal,
} from './payrollPolicy.ts';
import { splitBpjsKtEmployee } from './payrollCalculation.ts';

// Nilai uji saja; nilai sebenarnya ada di system_settings / policy_parameters.
const FROM = '2026-12-21';
const UNTIL = '2026-12-20';
const config = { base_calculation: 'basic_plus_fixed', fixed_allowance_components: { jabatan: true, komunikasi: false, operasional: true, kehadiran_tetap: true } };
const profile = { basic_salary: 5000000, tunjangan_jabatan: 500000, tunjangan_operasional: 1000000, tunjangan_kehadiran_tetap: 700000 };

test('komponen aktif mulai periode Januari 2027 (akhir periode 20 Jan), tidak untuk Desember 2026', () => {
  expect(isFixedAttendanceAllowanceActive('2026-12-20', FROM)).toBe(false);
  expect(isFixedAttendanceAllowanceActive('2027-01-20', FROM)).toBe(true);
  expect(isFixedAttendanceAllowanceActive('2027-01-20', null)).toBe(false);
});

test('tunjangan kehadiran lama hanya sampai effective_until', () => {
  expect(isLegacyAttendanceAllowanceActive('2026-12-20', UNTIL)).toBe(true);
  expect(isLegacyAttendanceAllowanceActive('2027-01-20', UNTIL)).toBe(false);
  expect(isLegacyAttendanceAllowanceActive('2027-01-20', undefined)).toBe(true);
});

test('upah tetap 2027 memasukkan tunjangan tetap kehadiran; 2026 tidak berubah', () => {
  const p2027 = withFixedAttendanceForDate(profile, isFixedAttendanceAllowanceActive('2027-01-20', FROM));
  const p2026 = withFixedAttendanceForDate(profile, isFixedAttendanceAllowanceActive('2026-12-20', FROM));
  expect(getFullMonthlyWage(p2027, 'basic_plus_fixed', config)).toBe(7200000);
  expect(getFullMonthlyWage(p2026, 'basic_plus_fixed', config)).toBe(6500000);
  expect(p2026).not.toBe(profile);
  expect(profile.tunjangan_kehadiran_tetap).toBe(700000);
});

test('flag kehadiran_tetap=false mengeluarkan komponen dari upah tetap', () => {
  const off = { ...config, fixed_allowance_components: { ...config.fixed_allowance_components, kehadiran_tetap: false } };
  expect(getFullMonthlyWage(profile, 'basic_plus_fixed', off)).toBe(6500000);
  expect(getFullMonthlyWage(profile, 'basic_only', config)).toBe(5000000);
});

test('THR 2027 memasukkan komponen; THR 2026 tetap gaji pokok saja', () => {
  expect(getThrWage(withFixedAttendanceForDate(profile, true), 2027, 'basic_plus_fixed', config)).toBe(7200000);
  expect(getThrWage(withFixedAttendanceForDate(profile, false), 2026, 'basic_plus_fixed', config)).toBe(5000000);
  // Profil lama tanpa kolom baru = hasil lama.
  const { tunjangan_kehadiran_tetap: _, ...legacy } = profile;
  expect(getThrWage(legacy, 2027, 'basic_plus_fixed', config)).toBe(6500000);
});

test('prorata dibulatkan', () => {
  expect(proratedFixedAttendance(700000, 1)).toBe(700000);
  expect(proratedFixedAttendance(700000, 0.5)).toBe(350000);
  expect(proratedFixedAttendance(700000, 1 / 3)).toBe(233333);
  expect(proratedFixedAttendance(null, 1)).toBe(0);
});

test('tunjangan kehadiran lama = sisa allowance setelah komponen berkolom, termasuk tetap kehadiran', () => {
  const row2026 = { allowance: 2300000, tunjangan_jabatan: 500000, tunjangan_operasional: 1000000, tunjangan_kesehatan: 300000, thr: 0 };
  expect(getLegacyAttendanceAllowance(row2026)).toBe(500000);
  const row2027 = { allowance: 2500000, tunjangan_jabatan: 500000, tunjangan_operasional: 1000000, tunjangan_kehadiran_tetap: 700000, tunjangan_kesehatan: 300000 };
  expect(getProfileAllowanceTotal(row2027)).toBe(2200000);
  expect(getIncidentalIncomeTotal(row2027)).toBe(300000);
  expect(getLegacyAttendanceAllowance(row2027)).toBe(0);
});

test('pembagian JHT/JP: baris 2026 tanpa kolom baru tetap sama, baris 2027 ikut komponen', () => {
  const bpjs = {
    ...config, base_calculation_effective_date: '2026-01-01', jp_employee_rate: 1, jp_max_salary: 10547400,
    jp_max_salary_history: [{ effective_from: '2026-03-01', value: 10547400 }],
  };
  const row = { bpjs_ketenagakerjaan: 195000, basic_salary: 5000000, tunjangan_jabatan: 500000, tunjangan_operasional: 1000000 };
  expect(splitBpjsKtEmployee(row, bpjs, 12, 2026)).toEqual({ jht: 130000, jp: 65000, estimated: false });
  expect(splitBpjsKtEmployee({ ...row, bpjs_ketenagakerjaan: 216000, tunjangan_kehadiran_tetap: 700000 }, bpjs, 1, 2027))
    .toEqual({ jht: 144000, jp: 72000, estimated: false });
});

test('default karyawan baru dari parameter, hybrid 0', () => {
  expect(defaultFixedAttendanceFor('wfo', 700000, ['hybrid'])).toBe(700000);
  expect(defaultFixedAttendanceFor('hybrid', 700000, ['hybrid'])).toBe(0);
  expect(defaultFixedAttendanceFor('wfa', 700000, ['hybrid'])).toBe(0);
  expect(defaultFixedAttendanceFor('wfo', null, ['hybrid'])).toBe(0);
});

test('peringatan: hybrid berisi nilai, WFO kosong; Direksi/Komisaris & admin dikecualikan', () => {
  expect(getFixedAttendanceWarning({ work_type: 'hybrid', amount: 700000 })).toBe('hybrid_has_amount');
  expect(getFixedAttendanceWarning({ work_type: 'hybrid', amount: 0 })).toBe(null);
  expect(getFixedAttendanceWarning({ work_type: 'wfo', amount: 0, departemen: 'FAT Department' })).toBe('wfo_missing');
  expect(getFixedAttendanceWarning({ work_type: 'wfo', amount: '' })).toBe('wfo_missing');
  expect(getFixedAttendanceWarning({ work_type: 'wfo', amount: 0, departemen: 'Komisaris' })).toBe(null);
  expect(getFixedAttendanceWarning({ work_type: 'wfo', amount: 0, departemen: 'BOD' })).toBe(null);
  expect(getFixedAttendanceWarning({ work_type: 'wfo', amount: 0, isAdmin: true })).toBe(null);
  expect(getFixedAttendanceWarning({ work_type: 'wfo', amount: 700000 })).toBe(null);
  expect(isBoardMember(' bod ')).toBe(true);
});
