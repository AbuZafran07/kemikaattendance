import { test, expect } from 'bun:test';
import { findTERRate, calculatePPh21TER } from './payrollCalculation';

// Kategori A (TK/0, TK/1, K/0) — lapis bertemu di satu titik batas yang sama
// (bruto_max lapis sebelumnya == bruto_min lapis berikutnya), yang tepat sama
// dengan batas atas harus masuk ke lapis LEBIH RENDAH.
const categoryA = [
  { bruto_min: 0, bruto_max: 5400000, tarif_efektif: 0 },
  { bruto_min: 5400000, bruto_max: 5650000, tarif_efektif: 0.25 },
  { bruto_min: 5650000, bruto_max: 6000000, tarif_efektif: 0.5 },
];

test('bruto tepat 5.400.000 masuk lapis 0% (lapis lebih rendah)', () => {
  expect(findTERRate(5400000, categoryA)?.tarif_efektif).toBe(0);
});
test('bruto 5.400.001 masuk lapis 0,25%', () => {
  expect(findTERRate(5400001, categoryA)?.tarif_efektif).toBe(0.25);
});
test('bruto tepat 5.650.000 masuk lapis 0,25% (lapis lebih rendah)', () => {
  expect(findTERRate(5650000, categoryA)?.tarif_efektif).toBe(0.25);
});
test('bruto 5.650.001 masuk lapis 0,50%', () => {
  expect(findTERRate(5650001, categoryA)?.tarif_efektif).toBe(0.5);
});
test('bruto desimal 5.400.000,50 masuk lapis 0,25%', () => {
  expect(findTERRate(5400000.5, categoryA)?.tarif_efektif).toBe(0.25);
});
test('bruto 0 masuk lapis 0%', () => {
  expect(findTERRate(0, categoryA)?.tarif_efektif).toBe(0);
});
test('bruto di atas lapis terakhir mengembalikan null (PPh 0 di calculatePPh21TER)', () => {
  expect(findTERRate(2000000000, categoryA)).toBeNull();
  expect(calculatePPh21TER(2000000000, categoryA)).toEqual({ tax: 0, rate: 0, mode: 'TER' });
});

test('hasil tidak tergantung urutan array input, dan array asli tidak berubah', () => {
  const original = [...categoryA];
  const shuffled = [categoryA[2], categoryA[0], categoryA[1]];
  const shuffledCopy = [...shuffled];
  for (const bruto of [0, 5400000, 5400001, 5650000, 5650001, 5400000.5, 6000000]) {
    expect(findTERRate(bruto, shuffled)).toEqual(findTERRate(bruto, categoryA));
  }
  // input arrays must remain untouched (no mutation of caller's array)
  expect(categoryA).toEqual(original);
  expect(shuffled).toEqual(shuffledCopy);
});

// Kategori B (K/1)
const categoryB = [
  { bruto_min: 0, bruto_max: 6200000, tarif_efektif: 0 },
  { bruto_min: 6200000, bruto_max: 6500000, tarif_efektif: 0.25 },
];
test('Kategori B: 6.200.000 -> 0%; 6.200.001 -> 0,25%', () => {
  expect(findTERRate(6200000, categoryB)?.tarif_efektif).toBe(0);
  expect(findTERRate(6200001, categoryB)?.tarif_efektif).toBe(0.25);
});

// Kategori C (K/3)
const categoryC = [
  { bruto_min: 0, bruto_max: 6600000, tarif_efektif: 0 },
  { bruto_min: 6600000, bruto_max: 6950000, tarif_efektif: 0.25 },
];
test('Kategori C: 6.600.000 -> 0%; 6.600.001 -> 0,25%', () => {
  expect(findTERRate(6600000, categoryC)?.tarif_efektif).toBe(0);
  expect(findTERRate(6600001, categoryC)?.tarif_efektif).toBe(0.25);
});
