import { test, expect, describe } from 'bun:test';
import {
  addDays, endOfMonth, getExtensionStartDate, getContractEndDateForDuration,
  countPkwtMonths, getPkwtLimitLevel, validateContractExtension, translateContractRpcError,
  isValidIsoDate, getPkwtWarningMonths, countPkwtContracts, computePkwtCompensation, compensationNeedsReason,
  countCompletedMonths, mustBecomePermanent, validateProbation, getMaxProbationEndDate, getProbationWageWarnings,
  isOnProbation,
} from './contractExtension.ts';

// Nilai parameter UU 27/2026 (contract.pkwt_*), diberikan sebagai input — bukan konstanta kode.
const limits = { maxTotalMonths: 48, firstMaxMonths: 24, maxExtensions: 2 };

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

  test('ambang warna 36 / 48 dari parameter', () => {
    expect(getPkwtWarningMonths(limits)).toBe(36);
    expect(getPkwtLimitLevel(12, limits)).toBe('safe');
    expect(getPkwtLimitLevel(36, limits)).toBe('safe');
    expect(getPkwtLimitLevel(37, limits)).toBe('warning');
    expect(getPkwtLimitLevel(48, limits)).toBe('warning');
    expect(getPkwtLimitLevel(49, limits)).toBe('exceeded');
    // Bila HR mengubah parameter, ambang ikut berubah tanpa ubah kode.
    expect(getPkwtLimitLevel(49, { maxTotalMonths: 60, firstMaxMonths: 24, maxExtensions: 3 })).toBe('warning');
    expect(getPkwtLimitLevel(60, { maxTotalMonths: 60, firstMaxMonths: 24, maxExtensions: 3 })).toBe('warning');
    expect(getPkwtLimitLevel(48, { maxTotalMonths: 60, firstMaxMonths: 24, maxExtensions: 3 })).toBe('safe');
  });

  test('bulan penuh tanpa pembulatan', () => {
    expect(countCompletedMonths('2027-01-01', '2027-01-30')).toBe(0);
    expect(countCompletedMonths('2027-01-01', '2027-01-31')).toBe(1);
    expect(countCompletedMonths('2027-01-15', '2027-04-30')).toBe(3);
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
    limits,
    knownContractStarts: ['2023-01-01'],
  };

  test('perpanjangan pertama (36 bulan) boleh disimpan', () => {
    const r = validateContractExtension({ ...base, joinDate: '2024-01-01', knownContractStarts: [] });
    expect(r.totalMonths).toBe(36);
    expect(r.extensionNumber).toBe(1);
    expect(r.level).toBe('safe');
    expect(r.canSubmit).toBe(true);
  });

  test('tepat 48 bulan masih boleh, kuning', () => {
    const r = validateContractExtension(base);
    expect(r.totalMonths).toBe(48);
    expect(r.level).toBe('warning');
    expect(r.canSubmit).toBe(true);
  });

  test('lebih dari 48 bulan ditolak, sarankan angkat karyawan tetap', () => {
    const r = validateContractExtension({ ...base, joinDate: '2022-12-01' });
    expect(r.totalMonths).toBe(49);
    expect(r.level).toBe('exceeded');
    expect(r.canSubmit).toBe(false);
    expect(r.errors).toContainEqual({ key: 'contract.errors.totalExceeded', values: { max: 48 } });
    expect(mustBecomePermanent(r)).toBe(true);
  });

  test('perpanjangan ketiga ditolak walau total < 48 bulan', () => {
    const r = validateContractExtension({ ...base, joinDate: '2024-01-01',
      knownContractStarts: ['2024-01-01', '2025-01-01', '2025-07-01'] });
    expect(r.totalMonths).toBe(36);
    expect(r.extensionNumber).toBe(3);
    expect(r.errors).toContainEqual({ key: 'contract.errors.extensionsExceeded', values: { max: 2 } });
    expect(mustBecomePermanent(r)).toBe(true);
  });

  test('parameter belum terbaca: tidak bisa disimpan', () => {
    expect(validateContractExtension({ ...base, limits: null }).canSubmit).toBe(false);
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

  test('mode pengangkatan tidak dibatasi masa PKWT', () => {
    const r = validateContractExtension({ ...base, mode: 'permanent', joinDate: '2015-01-01', contractNumber: '', endDate: null });
    expect(r.canSubmit).toBe(true);
    expect(r.totalMonths).toBeNull();
  });
});

test('jumlah kontrak dihitung dari tanggal mulai berbeda sejak masuk', () => {
  expect(countPkwtContracts('2025-01-01', [], '2027-01-01')).toBe(2);
  expect(countPkwtContracts('2025-01-01', ['2025-01-01', '2027-01-01', null, '2020-01-01'], '2028-01-01')).toBe(3);
  expect(countPkwtContracts(null, [], '2027-01-01')).toBe(1);
});

describe('uang kompensasi PKWT', () => {
  const wage = 6000000;
  test('6, 12, dan 18 bulan', () => {
    expect(computePkwtCompensation('2027-01-01', '2027-06-30', wage, 1)).toEqual({ months: 6, amount: 3000000 });
    expect(computePkwtCompensation('2027-01-01', '2027-12-31', wage, 1)).toEqual({ months: 12, amount: 6000000 });
    expect(computePkwtCompensation('2026-07-01', '2027-12-31', wage, 1)).toEqual({ months: 18, amount: 9000000 });
  });
  test('pembulatan rupiah, pengali dari parameter, dan masa < 1 bulan', () => {
    expect(computePkwtCompensation('2027-01-01', '2027-07-31', 5923000, 1).amount).toBe(3455083);
    expect(computePkwtCompensation('2027-01-01', '2027-12-31', wage, 1.5).amount).toBe(9000000);
    expect(computePkwtCompensation('2027-01-01', '2027-01-20', wage, 1)).toEqual({ months: 1, amount: 0 });
    expect(computePkwtCompensation('2027-01-01', '2027-12-31', 0, 1).amount).toBe(0);
  });
  test('koreksi HR wajib alasan', () => {
    expect(compensationNeedsReason(6000000, 6000000)).toBe(false);
    expect(compensationNeedsReason(6000000, 5000000)).toBe(true);
  });
});

describe('masa percobaan', () => {
  test('maks 3 bulan sejak masuk', () => {
    expect(getMaxProbationEndDate('2027-01-04', 3)).toBe('2027-04-03');
    expect(getMaxProbationEndDate('2026-11-30', 3)).toBe('2027-02-27');
    const base = { contractType: 'permanent', joinDate: '2027-01-04', maxMonths: 3 };
    expect(validateProbation({ ...base, probationEndDate: '2027-04-03' })).toBeNull();
    expect(validateProbation({ ...base, probationEndDate: null })).toBeNull();
    expect(validateProbation({ ...base, probationEndDate: '2027-04-04' })).toEqual({ key: 'contract.errors.probationTooLong', values: { max: 3 } });
    expect(validateProbation({ ...base, probationEndDate: '2027-01-01' })?.key).toBe('contract.errors.probationInvalid');
    expect(validateProbation({ ...base, contractType: 'contract', probationEndDate: '2027-02-01' })?.key).toBe('contract.errors.probationOnlyPermanent');
  });
  test('peringatan upah < 75% minimum grade atau < UMK', () => {
    const w = getProbationWageWarnings({ fixedWage: 4000000, positionMinWage: 6000000, minPercent: 75, umkByRegion: { Bekasi: 5600000, Lain: 3000000 } });
    expect(w).toEqual([
      { key: 'contract.probation.belowGrade', values: { percent: 75, amount: 4500000 } },
      { key: 'contract.probation.belowUmk', values: { region: 'Bekasi', amount: 5600000 } },
    ]);
    expect(getProbationWageWarnings({ fixedWage: 6000000, positionMinWage: null, minPercent: 75, umkByRegion: null })).toEqual([]);
  });
  test('badge aktif sampai tanggal akhir', () => {
    expect(isOnProbation('2027-04-03', '2027-04-03')).toBe(true);
    expect(isOnProbation('2027-04-03', '2027-04-04')).toBe(false);
    expect(isOnProbation(null, '2027-01-01')).toBe(false);
  });
});

test('pesan error RPC diterjemahkan ke kunci i18n', () => {
  expect(translateContractRpcError('PKWT_MELEBIHI_MAKS_48_BULAN')).toEqual({ key: 'contract.errors.totalExceeded', values: { max: 48 } });
  expect(translateContractRpcError('ERROR: PKWT_PERPANJANGAN_MAKS_2_KALI')).toEqual({ key: 'contract.errors.extensionsExceeded', values: { max: 2 } });
  expect(translateContractRpcError('PARAMETER_BELUM_DIATUR: contract.pkwt_max_extensions'))
    .toEqual({ key: 'contract.errors.parameterMissing', values: { key: 'contract.pkwt_max_extensions' } });
  expect(translateContractRpcError('random')).toEqual({ key: 'contract.errors.raw', values: { message: 'random' } });
  expect(translateContractRpcError(null)).toEqual({ key: 'contract.errors.unknown' });
});

test('status pencatatan Disnaker', async () => {
  const { getDisnakerStatus } = await import('./contractExtension.ts');
  const { addWorkingDays } = await import('./holidays.ts');
  // Tanda tangan Rabu 23 Des 2026; 24 (cuti bersama), 25 (libur), 26–27 akhir pekan → 28, 29, 30 Des.
  const due = addWorkingDays('2026-12-23', 3, [{ date: '2026-12-24' }, { date: '2026-12-25' }]);
  expect(due).toBe('2026-12-30');
  expect(getDisnakerStatus(null, due, '2026-12-30')).toBe('pending');
  expect(getDisnakerStatus(null, due, '2026-12-31')).toBe('overdue');
  expect(getDisnakerStatus('2026-12-30', due, '2027-01-05')).toBe('registered');
});

test('kompensasi PKWT tercatat sebagai penghasilan tidak tetap, bukan tunjangan kehadiran', async () => {
  const { getIncidentalIncomeTotal, getLegacyAttendanceAllowance } = await import('./payrollPolicy.ts');
  const row = { allowance: 6500000, tunjangan_jabatan: 500000, kompensasi_pkwt: 6000000 };
  expect(getIncidentalIncomeTotal(row)).toBe(6000000);
  expect(getLegacyAttendanceAllowance(row)).toBe(0);
});
