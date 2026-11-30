import { test, expect } from 'bun:test';
import { roundRupiahTax, toBupotRow } from './payrollCalculation';

test('sen < 0,50 dibulatkan ke bawah', () => {
  expect(roundRupiahTax(10500100.49)).toBe(10500100);
});
test('sen >= 0,50 dibulatkan ke atas', () => {
  expect(roundRupiahTax(10500100.5)).toBe(10500101);
});
test('1.500.000,01 -> 1.500.000', () => {
  expect(roundRupiahTax(1500000.01)).toBe(1500000);
});
test('1.900.000,99 -> 1.900.001', () => {
  expect(roundRupiahTax(1900000.99)).toBe(1900001);
});
test('PPh Haris 9.606.061,98 -> 9.606.062', () => {
  expect(roundRupiahTax(9606061.98)).toBe(9606062);
});
test('PPh Iin 2.602.051,90 -> 2.602.052', () => {
  expect(roundRupiahTax(2602051.9)).toBe(2602052);
});
test('PPh Ibrahim 58.428,9225 -> 58.429 (bulatkan 2 desimal dulu: ,9225 -> ,92, lalu naik)', () => {
  expect(roundRupiahTax(58428.9225)).toBe(58429);
});
test('PPh Arief 33.006,02 -> 33.006', () => {
  expect(roundRupiahTax(33006.02)).toBe(33006);
});
test('nilai negatif dibulatkan simetris: -8.256.781,32 -> -8.256.781', () => {
  expect(roundRupiahTax(-8256781.32)).toBe(-8256781);
});
test('nilai tidak valid (NaN/null/undefined) menghasilkan 0 tanpa error', () => {
  expect(roundRupiahTax(NaN)).toBe(0);
  expect(roundRupiahTax(null)).toBe(0);
  expect(roundRupiahTax(undefined)).toBe(0);
});
test('toBupotRow membulatkan dpp dan pph sekaligus', () => {
  expect(toBupotRow(10500100.5, 1900000.99)).toEqual({ dpp: 10500101, pph: 1900001 });
});
