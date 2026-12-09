import { test, expect } from 'bun:test';
import { findTerOverlapWarnings } from './terOverlapWarnings';

test('beririsan tepat di satu titik batas tidak memicu peringatan (wajar)', () => {
  const rates = [
    { id: '1', kategori_ptkp: 'TK/0', bruto_min: 0, bruto_max: 5400000, tarif_efektif: 0, created_at: '' },
    { id: '2', kategori_ptkp: 'TK/0', bruto_min: 5400000, bruto_max: 5650000, tarif_efektif: 0.25, created_at: '' },
  ];
  expect(findTerOverlapWarnings(rates)).toEqual([]);
});

test('beririsan lebih dari satu titik batas memicu peringatan', () => {
  const rates = [
    { id: '1', kategori_ptkp: 'TK/0', bruto_min: 0, bruto_max: 5400000, tarif_efektif: 0, created_at: '' },
    { id: '2', kategori_ptkp: 'TK/0', bruto_min: 5300000, bruto_max: 5650000, tarif_efektif: 0.25, created_at: '' },
  ];
  const warnings = findTerOverlapWarnings(rates);
  expect(warnings.length).toBe(1);
  expect(warnings[0]).toContain('TK/0');
});

test('kategori berbeda tidak saling memicu peringatan', () => {
  const rates = [
    { id: '1', kategori_ptkp: 'TK/0', bruto_min: 0, bruto_max: 5400000, tarif_efektif: 0, created_at: '' },
    { id: '2', kategori_ptkp: 'K/3', bruto_min: 0, bruto_max: 5400000, tarif_efektif: 0, created_at: '' },
  ];
  expect(findTerOverlapWarnings(rates)).toEqual([]);
});
