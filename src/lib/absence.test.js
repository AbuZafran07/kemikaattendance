import { test, expect, describe } from 'bun:test';
import {
  toWibDate, findAbsentDates, dailyWageDeduction, hourlyWageDeduction, unpaidHoursAsDays,
  unpaidLeaveInPeriod, capUnpaidWage, computeUnpaidWageRecord, previousPayrollMonth,
  getUnpaidWageLines, unpaidWageLineLabel, formatPayrollPeriodLabel,
} from './absence';
import { calculatePayroll, getPayrollEmployerCost, getUnpaidWageTotal } from './payrollCalculation';

// Periode Januari 2027: cut-off 21 Des 2026 – 20 Jan 2027.
const holidays = [
  { date: '2026-12-24', type: 'cuti_bersama' },
  { date: '2026-12-25', type: 'libur_nasional' },
  { date: '2027-01-01', type: 'libur_nasional' },
];
const period = { periodStart: '2026-12-21', periodEnd: '2027-01-20' };

describe('potongan upah harian & per jam', () => {
  test('contoh PP: upah tetap 5.923.000, 1 hari mangkir, pembagi 21 → 282.048', () => {
    expect(dailyWageDeduction(5923000, 1, 21)).toBe(282048);
    expect(dailyWageDeduction(5923000, 3, 21)).toBe(846143);
  });
  test('per jam ÷ 173; jam setara hari = jam × 21 ÷ 173', () => {
    expect(hourlyWageDeduction(5923000, 2, 173)).toBe(68474);
    expect(unpaidHoursAsDays(173 / 21, 21, 173)).toBeCloseTo(1);
  });
  test('pembagi 0 ditolak', () => {
    expect(() => dailyWageDeduction(1, 1, 0)).toThrow();
  });
});

describe('findAbsentDates', () => {
  const base = { ...period, holidays, lastCountableDate: '2027-01-20', attendanceDates: new Set(), covered: [] };

  test('hanya hari kerja: akhir pekan, libur nasional & cuti bersama tidak dihitung', () => {
    // 22 hari kerja dikurangi 24 & 25 Des, 1 Jan → 20 hari
    expect(findAbsentDates(base)).toHaveLength(20);
    expect(findAbsentDates(base)).not.toContain('2026-12-24');
  });

  test('Direksi/Komisaris dikecualikan: tidak pernah mangkir', () => {
    expect(findAbsentDates({ ...base, exempt: true })).toEqual([]);
    expect(findAbsentDates({ ...base, exempt: false })).toHaveLength(20);
  });

  test('absensi valid dan pengajuan yang disetujui menutup hari', () => {
    const present = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31',
      '2027-01-07', '2027-01-08', '2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15',
      '2027-01-18', '2027-01-19', '2027-01-20'];
    const r = findAbsentDates({ ...base, attendanceDates: new Set(present), covered: [{ start: '2027-01-04', end: '2027-01-05' }] });
    expect(r).toEqual(['2027-01-06']);
  });

  test('dibatasi masa kerja (join/resign) dan tanggal terakhir yang dinilai', () => {
    expect(findAbsentDates({ ...base, joinDate: '2027-01-18' })).toEqual(['2027-01-18', '2027-01-19', '2027-01-20']);
    expect(findAbsentDates({ ...base, resignDate: '2026-12-22' })).toEqual(['2026-12-21', '2026-12-22']);
    expect(findAbsentDates({ ...base, lastCountableDate: '2026-12-23' })).toHaveLength(3);
    expect(findAbsentDates({ ...base, lastCountableDate: '2026-12-20' })).toEqual([]);
  });

  test('tanggal WIB dari timestamp UTC', () => {
    expect(toWibDate('2027-01-04T17:30:00Z')).toBe('2027-01-05');
    expect(toWibDate('2027-01-04T16:59:00Z')).toBe('2027-01-04');
  });
});

describe('izin tanpa upah dalam periode', () => {
  test('per hari dipotong pada batas periode; per jam; sakit tanpa surat = n hari kerja terakhir', () => {
    const r = unpaidLeaveInPeriod([
      { leave_type: 'izin_tanpa_upah', start_date: '2027-01-19', end_date: '2027-01-22' },
      { leave_type: 'izin_tanpa_upah', start_date: '2027-01-12', end_date: '2027-01-12', unpaid_hours: 3 },
      { leave_type: 'sakit', start_date: '2027-01-06', end_date: '2027-01-07', unpaid_days: 1 },
      { leave_type: 'cuti_tahunan', start_date: '2027-01-08', end_date: '2027-01-08' },
    ], period.periodStart, period.periodEnd, holidays);
    expect(r).toEqual({ days: 2 + 1, hours: 3 });
  });
});

describe('batas & rekap per karyawan', () => {
  test('potongan tidak melebihi upah tetap yang dibayar; koreksi negatif (pengembalian) tidak dibatasi', () => {
    expect(capUnpaidWage({ mangkir: 900, izinTanpaUpah: 300, koreksiMangkir: 100 }, 1000))
      .toEqual({ mangkir: 900, izinTanpaUpah: 100, koreksiMangkir: 0 });
    expect(capUnpaidWage({ mangkir: 0, izinTanpaUpah: 0, koreksiMangkir: -500 }, 0).koreksiMangkir).toBe(-500);
  });

  test('rekap: mangkir, izin per hari & jam, koreksi periode lalu', () => {
    const r = computeUnpaidWageRecord({
      fullFixedWage: 5923000, paidFixedWage: 5923000, absentDays: 1, unpaidDays: 1, unpaidHours: 2,
      correctionDays: -1, dailyDivisor: 21, hourlyDivisor: 173,
    });
    expect(r).toMatchObject({ potongan_mangkir: 282048, potongan_izin_tanpa_upah: 282048 + 68474, koreksi_mangkir: -282048 });
    expect(r.total).toBe(282048 + 68474);
  });

  test('bulan sebelumnya', () => {
    expect(previousPayrollMonth(1, 2027)).toEqual({ month: 12, year: 2026 });
    expect(previousPayrollMonth(5, 2027)).toEqual({ month: 4, year: 2027 });
  });
});

describe('mesin payroll', () => {
  const input = { basicSalary: 5000000, allowance: 923000, fixedAllowance: 923000, overtimeTotal: 0, overtimeHours: 0, ptkpStatus: 'TK/0',
    bpjsConfig: undefined };

  test('upah tidak dibayar mengurangi bruto & netto, BPJS tetap dari upah tetap penuh', () => {
    const full = calculatePayroll(input);
    const cut = calculatePayroll({ ...input, unpaidWageDeduction: 282048 });
    expect(cut.bruto_income).toBe(full.bruto_income - 282048);
    expect(cut.netto_income).toBe(full.netto_income - 282048);
    expect(cut.bpjs_kesehatan).toBe(full.bpjs_kesehatan);
    expect(cut.bpjs_ketenagakerjaan).toBe(full.bpjs_ketenagakerjaan);
    expect(cut.take_home_pay).toBeLessThan(full.take_home_pay);
  });

  test('tanpa potongan hasilnya sama persis dengan sebelumnya (payroll 2026)', () => {
    expect(calculatePayroll({ ...input, unpaidWageDeduction: 0 })).toEqual(calculatePayroll(input));
  });

  test('biaya tenaga kerja mengurangi upah tidak dibayar; baris lama tanpa kolom = 0', () => {
    const row = { basic_salary: 100, allowance: 50, overtime_total: 0, bruto_income: 150 };
    expect(getPayrollEmployerCost(row)).toBe(150);
    expect(getPayrollEmployerCost({ ...row, potongan_mangkir: 10, koreksi_mangkir: -5 })).toBe(145);
    expect(getUnpaidWageTotal({})).toBe(0);
  });
});

describe('baris slip', () => {
  test('hanya baris bernilai, bertanda negatif, dengan jumlah hari', () => {
    expect(getUnpaidWageLines({})).toEqual([]);
    const lines = getUnpaidWageLines({ hari_mangkir: 2, potongan_mangkir: 564096, koreksi_mangkir: 282048, hari_koreksi_mangkir: 1, koreksi_mangkir_periode: '2027-01' });
    expect(lines.map((l) => [l.kind, l.amount])).toEqual([['mangkir', -564096], ['koreksi_mangkir', -282048]]);
    expect(unpaidWageLineLabel(lines[0])).toBe('Potongan tidak masuk kerja (2 hari)');
    expect(unpaidWageLineLabel(lines[1])).toBe('Koreksi mangkir periode Jan 2027');
    expect(formatPayrollPeriodLabel('2027-01')).toBe('Januari 2027');
  });
});

test('baris slip penyesuaian upah cuti melahirkan bulan ke-5–6 (75%)', async () => {
  const { getUnpaidWageLines: lines, unpaidWageLineLabel: label } = await import('./absence');
  const [l] = lines({
    potongan_cuti_melahirkan: 1_650_000, hari_cuti_melahirkan_75: 22,
    cuti_melahirkan_detail: [{ month: 5, percent: 75, days: 8, amount: 600_000 }, { month: 6, percent: 75, days: 14, amount: 1_050_000 }],
  });
  expect(l).toMatchObject({ kind: 'cuti_melahirkan', amount: -1_650_000, days: 22, months: '5–6', percents: '75%' });
  expect(label(l)).toBe('Penyesuaian upah cuti melahirkan bulan ke-5–6 (75%)');
  expect(lines({ potongan_mangkir: 0 })).toEqual([]);
});
