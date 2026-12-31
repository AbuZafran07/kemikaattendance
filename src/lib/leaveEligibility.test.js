import { test, expect } from 'bun:test';
import { annualLeaveActiveFrom, getAllowedLeaveTypes, isGeneralPermissionDisabled, reasonRequiredError } from './leaveEligibility';

const base = {
  joinDate: '2020-01-10', today: '2027-01-05', gender: 'L', firstEntitlementMonths: 12, annualRemaining: 12, annualYear: 2027,
  generalPermissionDisabledFrom: '2026-12-21', permissionRemaining: 4, unpaidLeave: { active: true, remaining: 6 },
  longLeaveUsable: false, specialLeaveTypeCount: 8,
};

test('karyawan tetap pria: cuti tahunan, izin khusus, sakit, izin tanpa upah, lupa absen; tanpa izin umum & cuti karyawati', () => {
  const r = getAllowedLeaveTypes(base);
  expect(r.allowed).toEqual(['cuti_tahunan', 'izin_khusus', 'sakit', 'izin_tanpa_upah', 'lupa_absen']);
  expect(r.infos).toEqual([]);
  expect(r.sickWithoutLetterUnpaid).toBe(false);
});

test('karyawan < 12 bulan: cuti tahunan disembunyikan dengan tanggal aktif, sakit tanpa surat = izin tanpa upah', () => {
  const r = getAllowedLeaveTypes({ ...base, joinDate: '2026-07-23', annualRemaining: 0 });
  expect(r.allowed).not.toContain('cuti_tahunan');
  expect(r.infos).toEqual([{ key: 'annualNotYet', values: { date: '2027-07-23' } }]);
  expect(r.annualActiveFrom).toBe('2027-07-23');
  expect(r.sickWithoutLetterUnpaid).toBe(true);
});

test('saldo cuti habis: disembunyikan dengan info tahun', () => {
  const r = getAllowedLeaveTypes({ ...base, annualRemaining: 0 });
  expect(r.allowed).not.toContain('cuti_tahunan');
  expect(r.infos).toEqual([{ key: 'annualExhausted', values: { year: 2027 } }]);
});

test('karyawati: cuti melahirkan, keguguran, haid; gender kosong → info', () => {
  expect(getAllowedLeaveTypes({ ...base, gender: 'P' }).allowed.slice(-3)).toEqual(['cuti_melahirkan', 'istirahat_keguguran', 'istirahat_haid']);
  const none = getAllowedLeaveTypes({ ...base, gender: null });
  expect(none.allowed).not.toContain('cuti_melahirkan');
  expect(none.infos).toContainEqual({ key: 'genderMissing' });
});

test('izin umum hanya sebelum tanggal nonaktif; istirahat panjang bila ada hak; kuota izin tanpa upah habis', () => {
  const old = getAllowedLeaveTypes({ ...base, today: '2026-12-01' });
  expect(old.allowed).toContain('izin');
  expect(getAllowedLeaveTypes({ ...base, today: '2026-12-01', startDate: '2026-12-21' }).allowed).not.toContain('izin');
  expect(getAllowedLeaveTypes({ ...base, generalPermissionDisabledFrom: null }).allowed).toContain('izin');
  expect(getAllowedLeaveTypes({ ...base, longLeaveUsable: true }).allowed).toContain('istirahat_panjang');
  const unpaid = getAllowedLeaveTypes({ ...base, unpaidLeave: { active: true, remaining: 0 } });
  expect(unpaid.allowed).not.toContain('izin_tanpa_upah');
  expect(unpaid.infos).toContainEqual({ key: 'unpaidExhausted' });
  expect(getAllowedLeaveTypes({ ...base, specialLeaveTypeCount: 0 }).allowed).not.toContain('izin_khusus');
});

test('bukan pekerja (admin/Komisaris): tidak ada pilihan', () => {
  expect(getAllowedLeaveTypes({ ...base, nonWorker: true })).toMatchObject({ allowed: [], infos: [{ key: 'nonWorker' }] });
});

test('helper tanggal & keterangan', () => {
  expect(annualLeaveActiveFrom('2026-07-23', 12)).toBe('2027-07-23');
  expect(annualLeaveActiveFrom('2024-02-29', 12)).toBe('2025-02-28');
  expect(annualLeaveActiveFrom(null, 12)).toBeNull();
  expect(isGeneralPermissionDisabled('2026-12-20', '2026-12-21')).toBe(false);
  expect(isGeneralPermissionDisabled('2026-12-21', '2026-12-21')).toBe(true);
  expect(reasonRequiredError('izin_tanpa_upah', 'urusan')).toBe('leaveEligibility.errors.reasonMin');
  expect(reasonRequiredError('lupa_absen', 'masuk jam 08.00 lupa tap')).toBeNull();
  expect(reasonRequiredError('sakit', '')).toBeNull();
});
