import { test, expect } from 'bun:test';
import {
  isOvertimeExempt, jabatanOn, addedPositions, noteHasSkNumber, splitPayableOvertime, exemptWageViolations, parseExemptPositions,
} from './overtimeEligibility';

const v = (value, from, until = null) => ({ id: from, key: 'overtime.exempt_positions', value, effective_from: from, effective_until: until, note: '', updated_by: null, updated_at: '' });
const BASE = ['FAT Manager', 'HR & GA Manager', 'Supervisor Sales', 'Technical & Sales Specialist'];
const versions = [v(BASE, '2026-12-21', '2027-02-28'), v([...BASE, 'Head Warehouse'], '2027-03-01')];

test('Head Warehouse berhak lembur, Supervisor Sales tidak; sebelum 21 Des 2026 semua berhak', () => {
  expect(isOvertimeExempt({ jabatan: 'Head Warehouse' }, '2027-01-10', versions)).toBe(false);
  expect(isOvertimeExempt({ jabatan: 'Supervisor Sales' }, '2027-01-10', versions)).toBe(true);
  expect(isOvertimeExempt({ jabatan: 'Supervisor Sales' }, '2026-12-20', versions)).toBe(false);
});

test('Direksi/Komisaris dan akun admin tidak berhak lembur', () => {
  expect(isOvertimeExempt({ jabatan: 'CEO', employment_relation: 'direksi' }, '2027-01-10', versions)).toBe(true);
  expect(isOvertimeExempt({ jabatan: 'Komisaris', employment_relation: 'komisaris' }, '2027-01-10', versions)).toBe(true);
  expect(isOvertimeExempt({ jabatan: 'Staff', isAdminAccount: true }, '2027-01-10', versions)).toBe(true);
});

test('promosi ke Supervisor Sales tanggal 15: lembur tanggal 10 dibayar, tanggal 20 tidak', () => {
  const history = [{ jabatan: 'Head Warehouse', effective_from: '2017-01-01' }, { jabatan: 'Supervisor Sales', effective_from: '2027-01-15' }];
  const p = { jabatan: 'Supervisor Sales', positionHistory: history };
  expect(jabatanOn(history, 'Supervisor Sales', '2027-01-10')).toBe('Head Warehouse');
  expect(isOvertimeExempt(p, '2027-01-10', versions)).toBe(false);
  expect(isOvertimeExempt(p, '2027-01-20', versions)).toBe(true);
});

test('versi parameter baru hanya berlaku sejak effective_from', () => {
  expect(isOvertimeExempt({ jabatan: 'Head Warehouse' }, '2027-02-28', versions)).toBe(false);
  expect(isOvertimeExempt({ jabatan: 'Head Warehouse' }, '2027-03-01', versions)).toBe(true);
});

test('tambahan jabatan wajib nomor SK Direksi', () => {
  expect(addedPositions(BASE, [...BASE, 'Head Warehouse'])).toEqual(['Head Warehouse']);
  expect(addedPositions(BASE, BASE.slice(1))).toEqual([]);
  expect(noteHasSkNumber('Penambahan sesuai SK Direksi No. 012/SK-DIR/I/2027')).toBe(true);
  expect(noteHasSkNumber('tambah jabatan')).toBe(false);
  expect(parseExemptPositions(['  A ', '', 3])).toEqual(['A']);
});

test('payroll: lembur jabatan dikecualikan tidak dibayar kecuali kompensasi khusus', () => {
  const { payable, unpaidHoursByUser } = splitPayableOvertime([
    { user_id: 'a', hours: 2, overtime_date: '2027-01-10', exempt: false },
    { user_id: 'a', hours: 3, overtime_date: '2027-01-20', exempt: true },
    { user_id: 'b', hours: 4, overtime_date: '2027-01-11', exempt: true, special_compensation: true },
  ]);
  expect(payable.map((e) => e.hours)).toEqual([2, 4]);
  expect(Object.fromEntries(unpaidHoursByUser)).toEqual({ a: 3 });
});

test('peringatan skala upah: jabatan tanpa lembur harus di atas upah tertinggi jabatan berhak lembur', () => {
  const rows = [
    { jabatan: 'Head Warehouse', fixedWage: 9_000_000 },
    { jabatan: 'Supervisor Sales', fixedWage: 8_500_000 },
    { jabatan: 'FAT Manager', fixedWage: 15_000_000 },
    { jabatan: 'Staff', fixedWage: 0 },
  ];
  expect(exemptWageViolations(rows, BASE)).toEqual([
    { jabatan: 'Supervisor Sales', lowestWage: 8_500_000, entitledJabatan: 'Head Warehouse', entitledWage: 9_000_000 },
  ]);
  expect(exemptWageViolations(rows.slice(2), BASE)).toEqual([]);
});
