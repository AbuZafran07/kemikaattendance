import { test, expect } from 'bun:test';
import { buildBpa1Summary } from './bpa1Summary';

const profile = { full_name: 'Budi', nik: '123', npwp: null, jabatan: 'Staff', departemen: 'Ops', address: 'Jl. Contoh', resign_date: null };
const taxConfig = { rate: 0.05, maxYearly: 6000000 };

const baseRow = (month) => ({
  month, year: 2026,
  basic_salary: 5000000, allowance: 1000000, overtime_total: 0,
  bruto_income: 6077000, bruto_basis: 'pph_taxable',
  bpjs_jht_employer: 0, bpjs_jp_employer: 0,
  bpjs_kes_employer: 50000, bpjs_jkk_employer: 12000, bpjs_jkm_employer: 15000,
  bpjs_ketenagakerjaan: 185000,
  pph21_monthly: month < 12 ? 10000 : 5000,
  ptkp_status: 'TK/0', ptkp_value: 54000000,
  thr: 0, bonus_tahunan: 0, insentif_kinerja: 0, insentif_penjualan: 0, bonus_lainnya: 0,
});

test('karyawan 12 bulan: baris 8 = Σ getTaxableBruto, 17 = roundDownPkp, 23 = 21 - 22', () => {
  const rows = Array.from({ length: 12 }, (_, i) => baseRow(i + 1));
  const summary = buildBpa1Summary(rows, profile, taxConfig);
  expect(summary.brutoMismatch).toBe(false);
  expect(summary.byLine[8]).toBe(12 * 6077000);
  expect(summary.byLine[17]).toBe(13057000);
  expect(summary.byLine[21]).toBe(summary.byLine[19]);
  expect(summary.byLine[22]).toBe(11 * 10000);
  expect(summary.byLine[23]).toBe(summary.byLine[21] - summary.byLine[22]);
  expect(summary.jenisPemotongan).toBe('Setahun penuh');
});

test('data legacy (bruto_basis legacy_incl_jht_jp): baris 8 tidak memasukkan JHT/JP perusahaan', () => {
  const row = {
    month: 1, year: 2026,
    basic_salary: 5000000, allowance: 800000, overtime_total: 0,
    bruto_income: 6167000, bruto_basis: 'legacy_incl_jht_jp',
    bpjs_jht_employer: 180000, bpjs_jp_employer: 100000,
    bpjs_kes_employer: 60000, bpjs_jkk_employer: 12000, bpjs_jkm_employer: 15000,
    bpjs_ketenagakerjaan: 200000,
    pph21_monthly: 5000,
    ptkp_status: 'TK/0', ptkp_value: 54000000,
    thr: 0, bonus_tahunan: 0, insentif_kinerja: 0, insentif_penjualan: 0, bonus_lainnya: 0,
  };
  const summary = buildBpa1Summary([row], profile, taxConfig);
  expect(summary.byLine[8]).toBe(row.bruto_income - row.bpjs_jht_employer - row.bpjs_jp_employer);
  expect(summary.byLine[8]).not.toBe(row.bruto_income);
  expect(summary.brutoMismatch).toBe(false);
});

test('karyawan dengan rekonsiliasi resign: baris 21 dan 23 memakai snapshot', () => {
  const rows = Array.from({ length: 4 }, (_, i) => ({ ...baseRow(i + 1), ptkp_status: 'K/3', ptkp_value: 72000000 }));
  const resignRecon = {
    bruto: 104934340, biaya_jabatan: 2000000, iuran_pegawai: 1858845,
    neto: 104934340 - 1858845 - 2000000, ptkp_value: 72000000, pkp: 29075000,
    pph_terutang: 1453750, pph_dipotong_sebelumnya: 9710556, pph_masa_terakhir_seharusnya: -8256806,
    bpa1_number: null,
  };
  const summary = buildBpa1Summary(rows, profile, taxConfig, resignRecon);
  expect(summary.isResignReconciliation).toBe(true);
  expect(summary.byLine[21]).toBe(1453750);
  expect(summary.byLine[23]).toBe(-8256806);
  expect(summary.byLine[19]).toBe(1453750);
  expect(summary.byLine[22]).toBe(9710556);
  expect(summary.jenisPemotongan).toBe('Kurang dari setahun');
});
