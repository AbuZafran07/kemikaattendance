import { test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  calculateSeveranceFinalTax, computeSettlementTax, distributeFinalAmount, parseSeveranceTaxComponents, parseTaxBrackets,
} from './severance';
import { validatePolicyValue } from './policyParameters';
import { fromDraft, toDraft } from './policyValueDraft';

// Nilai awal tax.severance_final_brackets (0046).
const BRACKETS = [
  { up_to: 50_000_000, rate: 0 }, { up_to: 100_000_000, rate: 5 }, { up_to: 500_000_000, rate: 15 }, { up_to: null, rate: 25 },
];

test('PPh 21 final pesangon per lapisan: 40 jt, 80 jt, 300 jt, 700 jt', () => {
  expect(calculateSeveranceFinalTax(40_000_000, BRACKETS).tax).toBe(0);
  expect(calculateSeveranceFinalTax(80_000_000, BRACKETS).tax).toBe(1_500_000);
  expect(calculateSeveranceFinalTax(300_000_000, BRACKETS).tax).toBe(2_500_000 + 30_000_000);
  expect(calculateSeveranceFinalTax(700_000_000, BRACKETS).tax).toBe(2_500_000 + 60_000_000 + 50_000_000);
});

test('rincian lapisan: dari, sampai, tarif, bagian kena pajak, pajak', () => {
  const { layers } = calculateSeveranceFinalTax(300_000_000, BRACKETS);
  expect(layers).toEqual([
    { from: 0, to: 50_000_000, rate: 0, taxable: 50_000_000, tax: 0 },
    { from: 50_000_000, to: 100_000_000, rate: 5, taxable: 50_000_000, tax: 2_500_000 },
    { from: 100_000_000, to: 500_000_000, rate: 15, taxable: 200_000_000, tax: 30_000_000 },
    { from: 500_000_000, to: null, rate: 25, taxable: 0, tax: 0 },
  ]);
});

test('pembulatan per lapisan memakai Math.round', () => {
  // 50.000.011 → lapisan 5%: 11 × 5% = 0,55 → 1
  expect(calculateSeveranceFinalTax(50_000_011, BRACKETS).layers[1].tax).toBe(1);
  expect(calculateSeveranceFinalTax(-5, BRACKETS).tax).toBe(0);
});

const breakdown = {
  up: { months: 8, factor: 1.75, amount: 96_810_000 },
  upmk: { months: 3, factor: 1, amount: 20_745_000 },
  uph: { amount: 6_915_000 },
  separation: { months: 0, factor: 0, amount: 0 },
  total: 124_470_000,
};

test('nominal akhir sama dengan rekomendasi: komponen tidak berubah', () => {
  expect(distributeFinalAmount(breakdown, 124_470_000)).toEqual({ up: 96_810_000, upmk: 20_745_000, uph: 6_915_000, separation: 0 });
});

test('koreksi HR dibagi proporsional, jumlahnya tetap sama dengan nominal akhir', () => {
  const c = distributeFinalAmount(breakdown, 100_000_001);
  expect(c.up + c.upmk + c.uph + c.separation).toBe(100_000_001);
  expect(c.upmk).toBe(Math.round(20_745_000 * 100_000_001 / 124_470_000));
  expect(c.separation).toBe(0);
  // rekomendasi 0 → seluruhnya UP
  expect(distributeFinalAmount({ ...breakdown, up: { amount: 0 }, upmk: { amount: 0 }, uph: { amount: 0 }, total: 0 }, 5_000_000))
    .toEqual({ up: 5_000_000, upmk: 0, uph: 0, separation: 0 });
});

test('settlement pensiun > 100 jt: dasar pajak = komponen terpilih, neto = bruto − PPh − pinjaman', () => {
  const r = computeSettlementTax({ breakdown, finalAmount: 124_470_000, taxedComponents: ['up', 'upmk', 'uph', 'separation'], brackets: BRACKETS, loanPayoff: 2_000_000 });
  expect(r.gross).toBe(124_470_000);
  expect(r.taxBase).toBe(124_470_000);
  expect(r.tax).toBe(2_500_000 + Math.round(24_470_000 * 0.15));
  expect(r.net).toBe(124_470_000 - r.tax - 2_000_000);
  // UPH dikeluarkan dari PPh final (mis. masuk PPh 21 biasa menurut konsultan pajak)
  const noUph = computeSettlementTax({ breakdown, finalAmount: 124_470_000, taxedComponents: ['up', 'upmk'], brackets: BRACKETS, loanPayoff: 0 });
  expect(noUph.taxBase).toBe(96_810_000 + 20_745_000);
  expect(noUph.gross).toBe(124_470_000);
});

test('parser parameter', () => {
  expect(parseTaxBrackets(BRACKETS)).toEqual(BRACKETS);
  expect(parseTaxBrackets([{ up_to: 'x', rate: 5 }])).toEqual([]);
  expect(parseSeveranceTaxComponents(['separation', 'up', 'lain'])).toEqual(['up', 'separation']);
  expect(parseSeveranceTaxComponents(null)).toEqual([]);
});

test('jenis nilai tax_brackets: valid, urutan, baris terakhir tanpa batas', () => {
  const def = { value_kind: 'tax_brackets', min_value: null, max_value: null, allowed_values: null };
  expect(validatePolicyValue(def, BRACKETS)).toBeNull();
  expect(validatePolicyValue(def, [])).toBe('DAFTAR_KOSONG');
  expect(validatePolicyValue(def, [{ up_to: 100, rate: 5 }, { up_to: 50, rate: 10 }, { up_to: null, rate: 25 }])).toBe('RENTANG_TIDAK_URUT');
  expect(validatePolicyValue(def, [{ up_to: null, rate: 5 }, { up_to: null, rate: 10 }])).toBe('RENTANG_TIDAK_URUT');
  expect(validatePolicyValue(def, [{ up_to: 100, rate: 5 }])).toBe('LAPISAN_TERAKHIR_TANPA_BATAS');
  expect(validatePolicyValue(def, [{ up_to: null, rate: 101 }])).toBe('PERSEN_0_100');
  // form ⇄ nilai
  expect(fromDraft(toDraft('tax_brackets', BRACKETS))).toEqual(BRACKETS);
});

// Pesangon/UPH tidak boleh masuk PPh 21 TER bulan terakhir: final_settlements tidak pernah menjadi
// komponen bruto payroll maupun rekap 1721-A1.
test('final settlement tidak ikut bruto payroll / TER / 1721-A1', () => {
  const src = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  for (const f of ['./payrollCalculation.ts', './bpa1Summary.ts']) {
    expect(src(f)).not.toMatch(/final_settlement|pesangon|severance/i);
  }
  const payroll = src('../pages/Payroll.tsx');
  const selects = [...payroll.matchAll(/\.from\("final_settlements"\)\s*\.select\("([^"]*)"\)/g)].map((m) => m[1]);
  expect(selects.length).toBeGreaterThan(0);
  // Payroll hanya membaca status/periode/neto untuk e-Payroll bank, tidak pernah nominal bruto pesangon atau PPh final.
  for (const cols of selects) expect(cols).not.toMatch(/pesangon_amount|pph21_final_pesangon|severance_detail/);
  // Payroll tidak pernah menulis nominal ke final_settlements (hanya status paid).
  for (const m of payroll.matchAll(/\.from\("final_settlements"\)\s*\.update\(([^)]*)\)/g)) expect(m[1]).not.toMatch(/amount|pph/);
});
