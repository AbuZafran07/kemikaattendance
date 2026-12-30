import { test, expect, describe } from 'bun:test';
import {
  validatePolicyValue, resolvePolicyValue, requirePolicyNumber, isVersionLocked,
  getMissingRequiredParameters, planNewVersion, getPayrollPeriodEndDate, countEmployeesBelowUmk,
  parsePolicyRpcError, groupVersionsByKey,
} from './policyParameters.ts';
import { calculateOvertimePayPP35 } from './payrollCalculation';
import { getLeaveShortfall } from './payrollPolicy';
import { getCutoffPeriodBounds } from './tenureCalculation';

const v = (key, value, from, until = null, id = `${key}@${from}`) =>
  ({ id, key, value, effective_from: from, effective_until: until, note: 'uji', updated_by: null, updated_at: '' });

// Sama dengan data awal migrasi 0027.
const versions = [
  v('divisor.hourly_wage', 173, '2000-01-01', '2026-12-20'),
  v('divisor.hourly_wage', 173, '2026-12-21'),
  v('divisor.leave_payout', 25, '2000-01-01', '2026-12-20'),
  v('divisor.leave_payout', 21, '2026-12-21'),
  v('divisor.daily_wage', 21, '2026-12-21'),
];
const def = (key, value_kind, extra = {}) => ({
  key, group_key: key.split('.')[0], value_kind, min_value: null, max_value: null, allowed_values: null,
  required_from: null, is_public: false, display_order: 0, ...extra,
});
const finalized2026 = Array.from({ length: 12 }, (_, i) => getPayrollPeriodEndDate(2026, i + 1));

describe('tanggal akhir periode', () => {
  test('sama dengan getCutoffPeriodBounds', () => {
    for (const [y, m] of [[2026, 12], [2027, 1], [2027, 3], [2028, 3]]) {
      const end = getCutoffPeriodBounds(m, y, 21).end;
      const iso = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}`;
      expect(getPayrollPeriodEndDate(y, m, 21)).toBe(iso);
    }
    expect(getPayrollPeriodEndDate(2027, 1)).toBe('2027-01-20');
    expect(getPayrollPeriodEndDate(2027, 3, 1)).toBe('2027-02-28');
  });
});

describe('payroll Desember 2026 vs Januari 2027', () => {
  const dec = getPayrollPeriodEndDate(2026, 12);
  const jan = getPayrollPeriodEndDate(2027, 1);

  test('memakai versi parameter yang berbeda', () => {
    expect(resolvePolicyValue(versions, 'divisor.leave_payout', dec)).toBe(25);
    expect(resolvePolicyValue(versions, 'divisor.leave_payout', jan)).toBe(21);
    expect(resolvePolicyValue(versions, 'divisor.daily_wage', dec)).toBeNull();
    expect(resolvePolicyValue(versions, 'divisor.daily_wage', jan)).toBe(21);
  });

  test('sisa cuti resign: ÷25 di Desember 2026, ÷21 di Januari 2027', () => {
    const wage = 6451200;
    const decDiv = requirePolicyNumber(versions, 'divisor.leave_payout', dec);
    const janDiv = requirePolicyNumber(versions, 'divisor.leave_payout', jan);
    expect(getLeaveShortfall(8, 3, wage, decDiv)).toEqual({ days: 5, amount: 1290240 });
    expect(getLeaveShortfall(8, 3, wage, janDiv)).toEqual({ days: 5, amount: wage * 5 / 21 });
    // Default tanpa parameter = nilai lama (pemanggil lama tidak berubah).
    expect(getLeaveShortfall(8, 3, wage)).toEqual(getLeaveShortfall(8, 3, wage, decDiv));
  });

  test('lembur 2026 identik dengan rumus lama ÷173', () => {
    const wage = 6451200;
    const legacy = calculateOvertimePayPP35(wage, 3, 'weekday', 5);
    const viaParam = calculateOvertimePayPP35(wage, 3, 'weekday', 5, requirePolicyNumber(versions, 'divisor.hourly_wage', dec));
    expect(viaParam).toEqual(legacy);
    // Versi berbeda menghasilkan hitungan berbeda.
    const alt = [...versions, v('divisor.hourly_wage', 160, '2027-02-01')].map((x) =>
      x.key === 'divisor.hourly_wage' && x.effective_from === '2026-12-21' ? { ...x, effective_until: '2027-01-31' } : x);
    const feb = calculateOvertimePayPP35(wage, 3, 'weekday', 5, requirePolicyNumber(alt, 'divisor.hourly_wage', getPayrollPeriodEndDate(2027, 2)));
    expect(feb).toEqual(calculateOvertimePayPP35(wage, 3, 'weekday', 5, 160));
    expect(feb.total).toBeGreaterThan(legacy.total);
  });

  test('parameter yang belum ada membuat rumus berhenti, bukan memakai angka lain', () => {
    expect(() => requirePolicyNumber(versions, 'divisor.daily_wage', dec)).toThrow('belum diisi');
  });
});

describe('penguncian payroll final', () => {
  test('versi lama terkunci oleh payroll 2026 final, versi 2027 belum', () => {
    expect(isVersionLocked(versions[2], finalized2026)).toBe(true);
    expect(isVersionLocked(versions[3], finalized2026)).toBe(false);
    expect(isVersionLocked(versions[3], [...finalized2026, getPayrollPeriodEndDate(2027, 1)])).toBe(true);
  });

  test('versi baru tidak boleh masuk ke periode final', () => {
    expect(planNewVersion(versions, 'divisor.leave_payout', '2026-12-01', finalized2026).error).toBe('MENGUBAH_PAYROLL_FINAL');
    const ok = planNewVersion(versions, 'divisor.leave_payout', '2027-07-01', finalized2026);
    expect(ok.error).toBeNull();
    expect(ok.closes?.effective_from).toBe('2026-12-21');
    expect(ok.until).toBeNull();
    expect(planNewVersion(versions, 'divisor.leave_payout', '2026-12-21', finalized2026).error).toBe('VERSI_SUDAH_ADA');
  });

  test('versi sisipan berakhir sehari sebelum versi berikutnya', () => {
    const list = [...versions, v('divisor.daily_wage', 22, '2027-07-01')];
    expect(planNewVersion(list, 'divisor.daily_wage', '2027-03-01', finalized2026).until).toBe('2027-06-30');
  });
});

describe('parameter wajib', () => {
  const defs = [
    def('wage.umk_by_region', 'region_amounts', { required_from: '2026-12-21' }),
    def('divisor.hourly_wage', 'integer', { required_from: '2000-01-01' }),
    def('wage.grade_ranges', 'grade_ranges'),
  ];
  test('UMK wajib mulai Januari 2027, tidak untuk Desember 2026', () => {
    expect(getMissingRequiredParameters(defs, versions, '2026-12-20').map((d) => d.key)).toEqual([]);
    expect(getMissingRequiredParameters(defs, versions, '2027-01-20').map((d) => d.key)).toEqual(['wage.umk_by_region']);
  });
});

describe('validasi nilai', () => {
  test('angka', () => {
    expect(validatePolicyValue(def('a.b', 'percent'), 150)).toBe('PERSEN_0_100');
    expect(validatePolicyValue(def('a.b', 'percent'), 75)).toBeNull();
    expect(validatePolicyValue(def('a.b', 'integer', { min_value: 1 }), 0)).toBe('DI_BAWAH_MINIMUM');
    expect(validatePolicyValue(def('a.b', 'integer'), 1.5)).toBe('HARUS_BILANGAN_BULAT');
    expect(validatePolicyValue(def('a.b', 'rupiah'), '700000')).toBe('HARUS_ANGKA');
    expect(validatePolicyValue(def('a.b', 'decimal', { max_value: 10 }), 1.75)).toBeNull();
    expect(validatePolicyValue(def('a.b', 'integer', { max_value: 31 }), 40)).toBe('DI_ATAS_MAKSIMUM');
  });
  test('daftar dan tabel', () => {
    expect(validatePolicyValue(def('a.b', 'integer_list', { min_value: 1 }), [30, 7])).toBeNull();
    expect(validatePolicyValue(def('a.b', 'integer_list'), [7, 7])).toBe('NILAI_GANDA');
    expect(validatePolicyValue(def('a.b', 'string_list', { allowed_values: ['wfo', 'wfa', 'hybrid'] }), ['wfa'])).toBeNull();
    expect(validatePolicyValue(def('a.b', 'string_list', { allowed_values: ['wfo'] }), ['remote'])).toBe('PILIHAN_TIDAK_DIKENAL');
    expect(validatePolicyValue(def('a.b', 'region_amounts'), { 'Kota Tangerang': 5000000 })).toBeNull();
    expect(validatePolicyValue(def('a.b', 'region_amounts'), {})).toBe('DAFTAR_KOSONG');
    expect(validatePolicyValue(def('a.b', 'region_amounts'), { 'Kota Tangerang': 5750389.31 })).toBeNull();
    expect(validatePolicyValue(def('a.b', 'region_amounts'), { 'Kota Tangerang': 5750389.315 })).toBe('MAKS_2_DESIMAL');
    expect(validatePolicyValue(def('a.b', 'grade_ranges'), [{ grade: 'G1', min: 1, mid: 2, max: 3 }])).toBeNull();
    expect(validatePolicyValue(def('a.b', 'grade_ranges'), [{ grade: 'G1', min: 3, mid: 2, max: 3 }])).toBe('RENTANG_TIDAK_URUT');
    expect(validatePolicyValue(def('a.b', 'fine_tiers'), [{ from_occurrence: 1, amount: 0 }, { from_occurrence: 3, amount: 50000 }])).toBeNull();
    expect(validatePolicyValue(def('a.b', 'fine_tiers'), [{ from_occurrence: 3, amount: 1 }, { from_occurrence: 2, amount: 1 }])).toBe('RENTANG_TIDAK_URUT');
    expect(validatePolicyValue(def('a.b', 'severance_table'), { efisiensi: { pesangon: 1, upmk: 1, uang_pisah: 0 } })).toBeNull();
    expect(validatePolicyValue(def('a.b', 'boolean'), 'true')).toBe('HARUS_YA_TIDAK');
  });
});

test('dampak UMK mengecualikan akun admin dan upah 0', () => {
  const employees = [
    { id: 'a', full_name: 'Admin', basic_salary: 0 },
    { id: 'b', full_name: 'Budi', basic_salary: 4000000 },
    { id: 'c', full_name: 'Citra', basic_salary: 6000000 },
    { id: 'd', full_name: 'Direktur', basic_salary: 1000000 },
  ];
  const r = countEmployeesBelowUmk(employees, { 'Kota Tangerang': 5000000 }, new Set(['a', 'd']), (e) => e.basic_salary || 0);
  expect(r).toEqual([{ region: 'Kota Tangerang', umk: 5000000, employees: ['Budi'] }]);
});

test('kode error RPC', () => {
  expect(parsePolicyRpcError('NILAI_TIDAK_VALID: PERSEN_0_100')).toEqual({ code: 'NILAI_TIDAK_VALID', detail: 'PERSEN_0_100' });
  expect(parsePolicyRpcError('VERSI_TERKUNCI_PAYROLL_FINAL').code).toBe('VERSI_TERKUNCI_PAYROLL_FINAL');
  expect(parsePolicyRpcError('lain').code).toBeNull();
});

test('riwayat versi terbaru dulu', () => {
  expect(groupVersionsByKey(versions).get('divisor.leave_payout').map((x) => x.value)).toEqual([21, 25]);
});

describe('isian form ⇄ nilai', async () => {
  const { toDraft, fromDraft, parseDraftNumber, formatPolicyValue } = await import('./policyValueDraft.ts');
  test('angka dengan pemisah ribuan dan desimal', () => {
    expect(parseDraftNumber('700.000')).toBe(700000);
    expect(parseDraftNumber('1,75', true)).toBe(1.75);
    expect(parseDraftNumber('')).toBeNull();
    expect(parseDraftNumber('abc')).toBeNull();
  });
  test('bolak-balik setiap jenis', () => {
    const samples = [
      ['rupiah', 700000], ['integer', 21], ['percent', 75], ['decimal', 1.5], ['boolean', false],
      ['integer_list', [30, 7]], ['string_list', ['wfa', 'hybrid']],
      ['region_amounts', { 'Kota Tangerang': 5000000 }],
      ['grade_ranges', [{ grade: 'G1', min: 1, mid: 2, max: 3 }]],
      ['fine_tiers', [{ from_occurrence: 1, amount: 0 }]],
      ['severance_table', { efisiensi: { pesangon: 1, upmk: 1, uang_pisah: 0 } }],
    ];
    for (const [kind, value] of samples) expect(fromDraft(toDraft(kind, value))).toEqual(value);
  });
  test('isian kosong menjadi null sehingga ditolak validasi', () => {
    expect(validatePolicyValue(def('a.b', 'rupiah'), fromDraft({ kind: 'rupiah', text: '' }))).toBe('NILAI_KOSONG');
    expect(validatePolicyValue(def('a.b', 'integer_list'), fromDraft({ kind: 'integer_list', text: '30, x' }))).toBe('HARUS_ANGKA');
  });
  test('tampilan ringkas', () => {
    expect(formatPolicyValue('rupiah', 700000)).toBe('Rp700.000');
    expect(formatPolicyValue('percent', 75)).toBe('75%');
    expect(formatPolicyValue('boolean', false)).toBe('Tidak');
    expect(formatPolicyValue('rupiah', null)).toBe('—');
  });
});

test('periode payroll pertama yang memakai versi baru', async () => {
  const { firstPayrollPeriodOnOrAfter } = await import('./policyParameters.ts');
  expect(firstPayrollPeriodOnOrAfter('2026-12-21')).toEqual({ year: 2027, month: 1, end: '2027-01-20' });
  expect(firstPayrollPeriodOnOrAfter('2027-01-01')).toEqual({ year: 2027, month: 1, end: '2027-01-20' });
  expect(firstPayrollPeriodOnOrAfter('2027-01-20')).toEqual({ year: 2027, month: 1, end: '2027-01-20' });
  expect(firstPayrollPeriodOnOrAfter('2027-12-25')).toEqual({ year: 2028, month: 1, end: '2028-01-20' });
});

test('pay_schedule: draft ⇄ nilai, "sampai" kosong = seterusnya', async () => {
  const { toDraft, fromDraft, formatPolicyValue } = await import('./policyValueDraft');
  const value = [{ from_month: 1, to_month: 4, percent: 100 }, { from_month: 13, to_month: null, percent: 25 }];
  const draft = toDraft('pay_schedule', value);
  expect(draft.rows[1]).toEqual({ from_month: '13', to_month: '', percent: '25' });
  expect(fromDraft(draft)).toEqual(value);
  expect(formatPolicyValue('pay_schedule', value)).toBe('bln 1–4: 100%; bln 13+: 25%');
});
