import { test, expect, describe } from 'bun:test';
import {
  addDays, endOfMonth, getExtensionStartDate, getContractEndDateForDuration,
  countPkwtMonths, getPkwtLimitLevel, validateContractExtension, translateContractRpcError,
  isValidIsoDate,
} from './contractExtension.ts';

describe('tanggal dasar', () => {
  test('tanggal mulai = akhir kontrak lama + 1 hari, lintas bulan & tahun', () => {
    expect(getExtensionStartDate('2026-06-30')).toBe('2026-07-01');
    expect(getExtensionStartDate('2026-12-31')).toBe('2027-01-01');
    expect(getExtensionStartDate(null)).toBeNull();
    expect(getExtensionStartDate('')).toBeNull();
  });

  test('tahun kabisat', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(endOfMonth('2028-02-10')).toBe('2028-02-29');
    expect(endOfMonth('2027-02-10')).toBe('2027-02-28');
    expect(endOfMonth('2100-02-01')).toBe('2100-02-28');
    expect(isValidIsoDate('2027-02-29')).toBe(false);
    expect(isValidIsoDate('2028-02-29')).toBe(true);
  });
});

describe('durasi cepat 3/6/12 bulan berakhir di akhir bulan', () => {
  test('mulai tanggal 1', () => {
    expect(getContractEndDateForDuration('2026-01-01', 3)).toBe('2026-03-31');
    expect(getContractEndDateForDuration('2026-01-01', 6)).toBe('2026-06-30');
    expect(getContractEndDateForDuration('2026-01-01', 12)).toBe('2026-12-31');
    expect(getContractEndDateForDuration('2026-07-01', 12)).toBe('2027-06-30');
  });

  test('mulai tengah bulan dibulatkan ke akhir bulan', () => {
    expect(getContractEndDateForDuration('2026-01-15', 3)).toBe('2026-04-30');
    expect(getContractEndDateForDuration('2026-08-31', 6)).toBe('2027-02-28');
  });

  test('melewati Februari kabisat', () => {
    expect(getContractEndDateForDuration('2027-12-01', 3)).toBe('2028-02-29');
    expect(getContractEndDateForDuration('2028-03-01', 12)).toBe('2029-02-28');
  });
});

describe('hitung bulan PKWT', () => {
  test('bulan penuh', () => {
    expect(countPkwtMonths('2024-01-01', '2024-12-31')).toBe(12);
    expect(countPkwtMonths('2022-01-01', '2026-12-31')).toBe(60);
    expect(countPkwtMonths('2023-01-01', '2026-12-31')).toBe(48);
  });

  test('sisa hari dibulatkan ke atas', () => {
    expect(countPkwtMonths('2022-01-01', '2027-01-01')).toBe(61);
    expect(countPkwtMonths('2024-01-15', '2024-04-30')).toBe(4);
    expect(countPkwtMonths('2024-01-15', '2024-04-14')).toBe(3);
  });

  test('tahun kabisat', () => {
    expect(countPkwtMonths('2028-02-01', '2028-02-29')).toBe(1);
    expect(countPkwtMonths('2024-03-01', '2028-02-29')).toBe(48);
  });

  test('ambang warna 48 / 60', () => {
    expect(getPkwtLimitLevel(12)).toBe('safe');
    expect(getPkwtLimitLevel(48)).toBe('safe');
    expect(getPkwtLimitLevel(49)).toBe('warning');
    expect(getPkwtLimitLevel(60)).toBe('warning');
    expect(getPkwtLimitLevel(61)).toBe('exceeded');
  });
});

describe('validasi form', () => {
  const base = {
    mode: 'extend',
    joinDate: '2023-01-01',
    previousEndDate: '2025-12-31',
    contractNumber: 'PKWT/001/HRD/I/2026',
    startDate: '2026-01-01',
    endDate: '2026-12-31',
  };

  test('perpanjangan normal (48 bulan) boleh disimpan', () => {
    const r = validateContractExtension(base);
    expect(r.totalMonths).toBe(48);
    expect(r.level).toBe('safe');
    expect(r.canSubmit).toBe(true);
  });

  test('tepat 60 bulan masih boleh, kuning', () => {
    const r = validateContractExtension({ ...base, joinDate: '2022-01-01' });
    expect(r.totalMonths).toBe(60);
    expect(r.level).toBe('warning');
    expect(r.canSubmit).toBe(true);
  });

  test('lebih dari 60 bulan ditolak', () => {
    const r = validateContractExtension({ ...base, joinDate: '2021-12-01' });
    expect(r.totalMonths).toBe(61);
    expect(r.level).toBe('exceeded');
    expect(r.canSubmit).toBe(false);
  });

  test('tanggal mulai harus sambung dan akhir > mulai', () => {
    expect(validateContractExtension({ ...base, startDate: '2026-01-05' }).canSubmit).toBe(false);
    expect(validateContractExtension({ ...base, endDate: '2026-01-01' }).canSubmit).toBe(false);
    expect(validateContractExtension({ ...base, contractNumber: '  ' }).canSubmit).toBe(false);
  });

  test('kontrak lama kosong: tanggal mulai bebas', () => {
    const r = validateContractExtension({ ...base, previousEndDate: null, startDate: '2026-02-10', endDate: '2026-08-31' });
    expect(r.canSubmit).toBe(true);
  });

  test('mode pengangkatan tidak dibatasi 60 bulan', () => {
    const r = validateContractExtension({ ...base, mode: 'permanent', joinDate: '2015-01-01', contractNumber: '', endDate: null });
    expect(r.canSubmit).toBe(true);
    expect(r.totalMonths).toBeNull();
  });
});

test('pesan error RPC diterjemahkan', () => {
  expect(translateContractRpcError('PKWT_MELEBIHI_5_TAHUN')).toContain('60 bulan');
  expect(translateContractRpcError('random')).toBe('random');
  expect(translateContractRpcError(null)).toContain('kesalahan');
});
