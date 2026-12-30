import { test, expect } from 'bun:test';
import { employmentRelationOf, hasEmployeeRights, isBoardOfCommissioner } from './employmentRelation';
import { isReserveEligible } from './severanceReserve';

test('hubungan kerja: kolom dulu, lalu jabatan/departemen', () => {
  expect(employmentRelationOf({ employment_relation: 'komisaris', jabatan: 'Driver' })).toBe('komisaris');
  expect(employmentRelationOf({ jabatan: 'Komisaris', departemen: 'Komisaris' })).toBe('komisaris');
  expect(employmentRelationOf({ jabatan: 'CEO', departemen: 'BOD' })).toBe('direksi');
  expect(employmentRelationOf({ jabatan: 'Driver', departemen: 'HR & GA Department' })).toBe('pekerja');
  expect(employmentRelationOf({ employment_relation: 'pekerja', jabatan: 'Komisaris' })).toBe('pekerja'); // kolom menang
  expect(employmentRelationOf(null)).toBe('pekerja');
});

test('Komisaris tidak punya hak pekerja; Direksi mengikuti parameter', () => {
  const komisaris = { employment_relation: 'komisaris' };
  const direksi = { employment_relation: 'direksi' };
  const pekerja = { employment_relation: 'pekerja' };
  expect(isBoardOfCommissioner(komisaris)).toBe(true);
  expect(isBoardOfCommissioner(direksi)).toBe(false);
  expect(hasEmployeeRights(komisaris)).toBe(false);
  expect(hasEmployeeRights(direksi)).toBe(true);
  expect(hasEmployeeRights(direksi, false)).toBe(false);
  expect(hasEmployeeRights(pekerja, false)).toBe(true);
});

test('cadangan pesangon tidak menghitung Komisaris', () => {
  const nonWorkers = new Set(['k1']);
  expect(isReserveEligible({ id: 'k1', status: 'Active', contract_type: 'permanent' }, new Set(), nonWorkers)).toBe(false);
  expect(isReserveEligible({ id: 'e1', status: 'Active', contract_type: 'permanent' }, new Set(), nonWorkers)).toBe(true);
  expect(isReserveEligible({ id: 'e1', status: 'Active', contract_type: 'permanent' }, new Set())).toBe(true);
});
