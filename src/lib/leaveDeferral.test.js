import { test, expect } from 'bun:test';
import { parseLeaveDeferralError, validateLeaveDeferral } from './leaveDeferral.ts';

test('validasi penundaan: jumlah bulat 1..sisa, alasan & memo wajib', () => {
  const ok = { days: '3', reason: 'Proyek', hasMemo: true, remaining: 5 };
  expect(validateLeaveDeferral(ok)).toBe(null);
  expect(validateLeaveDeferral({ ...ok, days: '0' })).toBe('days_invalid');
  expect(validateLeaveDeferral({ ...ok, days: '1.5' })).toBe('days_invalid');
  expect(validateLeaveDeferral({ ...ok, days: '6' })).toBe('days_exceed');
  expect(validateLeaveDeferral({ ...ok, reason: '  ' })).toBe('reason_required');
  expect(validateLeaveDeferral({ ...ok, hasMemo: false })).toBe('memo_required');
});

test('kode error RPC dipetakan, termasuk sisa', () => {
  expect(parseLeaveDeferralError('SISA_TIDAK_CUKUP_8')).toEqual({ code: 'SISA_TIDAK_CUKUP', remaining: 8 });
  expect(parseLeaveDeferralError('ERROR: SUDAH_DITUNDA')).toEqual({ code: 'SUDAH_DITUNDA' });
  expect(parseLeaveDeferralError('ALASAN_TERLALU_PANJANG').code).toBe('ALASAN_TERLALU_PANJANG');
  expect(parseLeaveDeferralError('ALASAN_WAJIB').code).toBe('ALASAN_WAJIB');
  expect(parseLeaveDeferralError('network down').code).toBe('unknown');
  expect(parseLeaveDeferralError(null).code).toBe('unknown');
});
