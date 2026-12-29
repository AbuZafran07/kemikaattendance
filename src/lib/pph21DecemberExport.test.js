import { test, expect } from 'bun:test';
import {
  buildEmployeePph21Sheet, buildPph21Export, getAttendanceAllowance, getTerCategory, toSheetName, shouldIncludeEmployee,
} from './pph21DecemberExport';
import { PTKP_VALUES } from './payrollCalculation';

const config = { rate: 0.05, maxYearly: 6000000, ptkp: PTKP_VALUES };
const bpjsConfig = {
  base_calculation: 'basic_plus_fixed', base_calculation_effective_date: '2026-01-01',
  fixed_allowance_components: { jabatan: true, operasional: true, komunikasi: false },
  jp_employee_rate: 1, jht_employee_rate: 2, jp_max_salary: 11086300,
  jp_max_salary_history: [{ effective_from: '2025-03-01', value: 10547400 }, { effective_from: '2026-03-01', value: 11086300 }],
};

const zero = {
  overtime_total: 0, tunjangan_operasional: 0, tunjangan_jabatan: 0, tunjangan_komunikasi: 0, tunjangan_kesehatan: 0,
  tunjangan_perjalanan_dinas: 0, thr: 0, insentif_kinerja: 0, insentif_penjualan: 0, bonus_tahunan: 0, bonus_lainnya: 0,
  pengembalian_employee: 0, loan_deduction: 0, other_deduction: 0, bpjs_jht_employer: 0, bpjs_jp_employer: 0,
};

// Builds a stored row the way the app saves it: allowance holds every allowance, bruto_income is pph_taxable.
const row = (month, p) => {
  const r = { ...zero, ...p, month, bruto_basis: 'pph_taxable' };
  const fixed = r.tunjangan_komunikasi + r.tunjangan_jabatan + r.tunjangan_operasional + r.tunjangan_kesehatan + r.thr
    + r.insentif_kinerja + r.bonus_tahunan + r.bonus_lainnya + r.pengembalian_employee + r.insentif_penjualan + r.tunjangan_perjalanan_dinas;
  r.allowance = p.kehadiran + fixed;
  delete r.kehadiran;
  r.bruto_income = r.basic_salary + r.allowance + r.overtime_total + r.bpjs_jkk_employer + r.bpjs_jkm_employer + r.bpjs_kes_employer;
  r.take_home_pay = r.basic_salary + r.allowance + r.overtime_total - r.bpjs_kesehatan - r.bpjs_ketenagakerjaan - r.loan_deduction - r.other_deduction - r.pph21_monthly;
  return r;
};

// Data contoh "Budi Santoso" di docs/Contoh_Export_PPh21_Desember_2026.xlsx
const budiPph = [263282.5, 262032.5, 1802817, 262032.5, 391345.5, 401845.5, 263282.5, 393095.5, 263282.5, 262032.5, 263282.5, 0];
const budiExtra = { 3: { thr: 9500000 }, 5: { overtime_total: 650000 }, 6: { insentif_kinerja: 1000000 }, 8: { tunjangan_perjalanan_dinas: 750000 } };
const budiRows = Array.from({ length: 12 }, (_, i) => row(i + 1, {
  basic_salary: 8000000, kehadiran: i % 2 === 0 ? 400000 : 350000, tunjangan_jabatan: 1500000, tunjangan_komunikasi: 200000,
  bpjs_jkk_employer: 22800, bpjs_jkm_employer: 28500, bpjs_kes_employer: 380000,
  bpjs_jht_employer: 351500, bpjs_jp_employer: 190000, bpjs_ketenagakerjaan: 285000, bpjs_kesehatan: 95000,
  pph21_ter_rate: 2.5, pph21_monthly: budiPph[i], ptkp_status: 'TK/0', ...(budiExtra[i + 1] || {}),
}));

test('TK/0 setahun penuh dengan THR Maret: PPh Desember = 354.919 (kurang potong)', () => {
  const sheet = buildEmployeePph21Sheet({ userId: 'b', name: 'Budi Santoso', year: 2026, rows: budiRows, bpjsConfig }, config);
  expect(sheet.lastMonth).toBe(12);
  expect(sheet.terCategory).toBe('A');
  expect(sheet.panel.bruto).toBe(137975600);
  expect(sheet.panel.monthsWorked).toBe(12);
  expect(sheet.panel.biayaJabatan).toBe(6000000);
  expect(sheet.panel.jht).toBe(190000 * 12);
  expect(sheet.panel.jp).toBe(95000 * 12);
  expect(sheet.panel.pkp).toBe(74555000);
  expect(sheet.panel.yearlyTax).toBe(5183250);
  expect(Math.round(sheet.panel.lastPeriodTax)).toBe(354919);
  expect(sheet.panel.keterangan).toBe('Kurang potong – dipotong di Desember');
  expect(sheet.months[2].tunjKehadiran).toBe(400000);
  expect(sheet.months[2].thr).toBe(9500000);
  // Stored December PPh is 0 in this fixture, so the export flags a mismatch.
  expect(sheet.mismatch).toBe(true);
});

test('K/1 masuk Juli: lebih potong dikembalikan, bulan sebelum Juli kosong', () => {
  const pph = [76178, 76178, 80378, 76178, 76178, 0];
  const rows = Array.from({ length: 6 }, (_, i) => row(i + 7, {
    basic_salary: 6500000, kehadiran: 300000, tunjangan_operasional: 500000, overtime_total: i === 2 ? 420000 : 0,
    other_deduction: i >= 3 ? 250000 : 0,
    bpjs_jkk_employer: 16800, bpjs_jkm_employer: 21000, bpjs_kes_employer: 280000,
    bpjs_jht_employer: 259000, bpjs_jp_employer: 140000, bpjs_ketenagakerjaan: 210000, bpjs_kesehatan: 70000,
    pph21_ter_rate: 1, pph21_monthly: pph[i], ptkp_status: 'K/1',
  }));
  const sheet = buildEmployeePph21Sheet({ userId: 's', name: 'Siti Rahma', year: 2026, rows, bpjsConfig }, config);
  expect(sheet.months.slice(0, 6)).toEqual([null, null, null, null, null, null]);
  expect(sheet.terCategory).toBe('B');
  expect(sheet.panel.monthsWorked).toBe(6);
  expect(sheet.panel.biayaJabatan).toBe(Math.min(46126800 * 0.05, 500000 * 6));
  expect(sheet.panel.pkp).toBe(0);
  expect(sheet.panel.withheldBefore).toBe(385090);
  expect(sheet.panel.lastPeriodTax).toBe(-385090);
  expect(sheet.panel.keterangan).toBe('Lebih potong – dikembalikan ke karyawan di Desember');
  expect(sheet.months[9].potonganLain).toBe(250000);
});

test('Campuran bulan legacy + pph_taxable: bruto dikoreksi, data tersimpan tidak berubah', () => {
  const rows = budiRows.map(r => ({ ...r }));
  for (const m of [0, 1]) {
    rows[m].bruto_basis = 'legacy_incl_jht_jp';
    rows[m].bruto_income += rows[m].bpjs_jht_employer + rows[m].bpjs_jp_employer;
  }
  const snapshot = JSON.parse(JSON.stringify(rows));
  const sheet = buildEmployeePph21Sheet({ userId: 'b', name: 'Budi', year: 2026, rows, bpjsConfig }, config);
  expect(rows).toEqual(snapshot);
  expect(sheet.months[0].isLegacy).toBe(true);
  expect(sheet.months[2].isLegacy).toBe(false);
  expect(sheet.months[0].brutoTercatat - sheet.months[0].brutoKenaPajak).toBe(351500 + 190000);
  expect(sheet.legacyCorrection).toBe((351500 + 190000) * 2);
  expect(sheet.panel.bruto).toBe(137975600);
  expect(Math.round(sheet.panel.lastPeriodTax)).toBe(354919);
});

test('resign Juni: masa terakhir = Juni, PPh tersimpan dibandingkan dengan hasil hitung', () => {
  const rows = budiRows.slice(0, 6).map(r => ({ ...r }));
  const probe = buildEmployeePph21Sheet({ userId: 'b', name: 'Budi', year: 2026, rows, bpjsConfig }, config);
  rows[5].pph21_monthly = probe.panel.lastPeriodTax;
  const { sheets, mismatches } = buildPph21Export([{ userId: 'b', name: 'Budi', rows }], 2026, config, bpjsConfig);
  expect(sheets[0].lastMonth).toBe(6);
  expect(sheets[0].panel.keterangan).toContain('Juni');
  expect(mismatches).toEqual([]);
});

test('helpers: kehadiran min 0, kategori TER, nama sheet aman & unik, seleksi karyawan', () => {
  expect(getAttendanceAllowance({ ...zero, allowance: 100000, thr: 500000 })).toBe(0);
  expect(getTerCategory('K/I/0')).toBe('A');
  expect(getTerCategory('K/3')).toBe('C');
  const used = new Set(['rekap', 'parameter']);
  expect(toSheetName('A/B:C?*[x]', used)).toBe('A B C x');
  const long = 'Muhammad Abdurrahman Al-Fatih Wijaya';
  const first = toSheetName(long, used);
  const second = toSheetName(long, used);
  expect(first.length).toBeLessThanOrEqual(31);
  expect(second.length).toBeLessThanOrEqual(31);
  expect(second).not.toBe(first);
  expect(toSheetName('Rekap', used)).toBe('Rekap (2)');
  expect(shouldIncludeEmployee(12, false)).toBe(true);
  expect(shouldIncludeEmployee(6, false)).toBe(false);
  expect(shouldIncludeEmployee(6, true)).toBe(true);
});

test('Tunj. Tetap Kehadiran: kolom tersendiri, tidak ikut terhitung di Tunj. Kehadiran lama', () => {
  const r2027 = { ...row(1, { basic_salary: 5000000, kehadiran: 0, ptkp_status: 'TK/0', pph21_monthly: 0, bpjs_jkk_employer: 0, bpjs_jkm_employer: 0, bpjs_kes_employer: 0, bpjs_ketenagakerjaan: 0, bpjs_kesehatan: 0 }) };
  r2027.tunjangan_kehadiran_tetap = 700000;
  r2027.allowance += 700000;
  expect(getAttendanceAllowance(r2027)).toBe(0);
  // Data 2026 tanpa kolom baru: hasil sama seperti sebelumnya.
  expect(getAttendanceAllowance(budiRows[2])).toBe(400000);
});

test('workbook: kolom & rumus mengikuti INCOME_COLS (Tunj. Tetap Kehadiran setelah Gaji Pokok, Kompensasi PKWT terakhir)', async () => {
  const { buildPph21Workbook } = await import('./pph21DecemberWorkbook');
  const sheet = buildEmployeePph21Sheet({ userId: 'b', name: 'Budi Santoso', year: 2026, rows: budiRows, bpjsConfig }, config);
  const wb = await buildPph21Workbook([sheet], { month: 12, year: 2026, config });
  const ws = wb.getWorksheet('Budi Santoso');
  expect(ws.getCell('B7').value).toBe('Gaji Pokok');
  expect(ws.getCell('C7').value).toBe('Tunj. Tetap Kehadiran');
  expect(ws.getCell('D7').value).toBe('Tunjangan Kehadiran');
  expect(ws.getCell('P7').value).toBe('Pengembalian Employee');
  expect(ws.getCell('Q7').value).toBe('Kompensasi PKWT');
  expect(ws.getCell('R7').value).toBe('JKK 0,24%');
  expect(ws.getCell('C8').value).toBe(0);
  // Bruto pajak = penghasilan + JKK + JKM + Kesehatan perusahaan; THP = penghasilan − BPJS karyawan − potongan − PPh.
  expect(ws.getCell('AB8').value).toEqual({ formula: 'SUM(B8:Q8)+R8+S8+V8' });
  expect(ws.getCell('AE19').value).toEqual({ formula: 'SUM(B19:Q19)-W19-X19-Y19-Z19-AD19' });
  expect(ws.getCell('AD19').value.formula).toMatch(/^AI\d+$/);
});
