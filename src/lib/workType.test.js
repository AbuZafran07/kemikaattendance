import { test, expect } from 'bun:test';
import { normalizeWorkType, isHybridWorkType, workTypeLabel, WORK_TYPES } from './workType.ts';

test('nilai resmi hanya wfo dan hybrid', () => {
  expect(WORK_TYPES).toEqual(['wfo', 'hybrid']);
});

test('wfa lama dibaca sebagai hybrid, selain itu wfo', () => {
  expect(normalizeWorkType('wfa')).toBe('hybrid');
  expect(normalizeWorkType('HYBRID')).toBe('hybrid');
  expect(normalizeWorkType('wfo')).toBe('wfo');
  expect(normalizeWorkType(null)).toBe('wfo');
  expect(normalizeWorkType('')).toBe('wfo');
  expect(isHybridWorkType('wfa')).toBe(true);
  expect(isHybridWorkType('wfo')).toBe(false);
});

test('label UI seragam', () => {
  expect(workTypeLabel('wfa')).toBe('Hybrid');
  expect(workTypeLabel('hybrid')).toBe('Hybrid');
  expect(workTypeLabel('wfo')).toBe('WFO');
});
