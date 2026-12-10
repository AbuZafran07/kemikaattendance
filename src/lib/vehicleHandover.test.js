import { test, expect } from 'bun:test';
import {
  getHandoverSteps, parseKm, validateHandoverStep, firstIncompleteStep, getBookingNextAction,
  pickHomeBookings, vehicleTodayWib, formatVehicleTimestamp, getBookingStageIndex, handoverPath, REQUIRED_PHOTO_KINDS,
} from './vehicleHandover';

const photo = {};

test('pickup needs odometer and fuel photos; return also needs the key photo', () => {
  expect(REQUIRED_PHOTO_KINDS.pickup).toEqual(['odometer_awal', 'bbm_awal']);
  expect(REQUIRED_PHOTO_KINDS.return).toEqual(['odometer_akhir', 'bbm_akhir', 'kunci_kembali']);
  const stepKinds = (mode) => getHandoverSteps(mode).map((s) => s.photoKind).filter(Boolean);
  expect(stepKinds('pickup')).toEqual(REQUIRED_PHOTO_KINDS.pickup);
  expect(stepKinds('return')).toEqual(REQUIRED_PHOTO_KINDS.return);
});

test('odometer step cannot be passed without the photo and a whole-number KM', () => {
  expect(validateHandoverStep('pickup', 0, { photos: {}, km: '26043', fuel: null })).toMatch(/belum diambil/);
  expect(validateHandoverStep('pickup', 0, { photos: { odometer_awal: photo }, km: '', fuel: null })).toMatch(/KM/);
  expect(validateHandoverStep('pickup', 0, { photos: { odometer_awal: photo }, km: '12a', fuel: null })).toMatch(/KM/);
  expect(validateHandoverStep('pickup', 0, { photos: { odometer_awal: photo }, km: '26.043', fuel: null })).toBeNull();
  expect(parseKm('26.043')).toBe(26043);
  expect(parseKm('-5')).toBeNull();
});

test('fuel step needs the photo and a level between 1 and 8', () => {
  const base = { photos: { bbm_awal: photo }, km: '100' };
  expect(validateHandoverStep('pickup', 1, { ...base, fuel: null })).toMatch(/BBM/);
  expect(validateHandoverStep('pickup', 1, { ...base, fuel: 9 })).toMatch(/BBM/);
  expect(validateHandoverStep('pickup', 1, { ...base, fuel: 1 })).toBeNull();
  expect(validateHandoverStep('pickup', 1, { photos: {}, km: '100', fuel: 4 })).toMatch(/belum diambil/);
});

test('return KM may not be lower than the pickup KM', () => {
  const state = { photos: { odometer_akhir: photo }, km: '26042', fuel: null };
  expect(validateHandoverStep('return', 0, state, { kmStart: 26043 })).toMatch(/tidak boleh kurang/);
  expect(validateHandoverStep('return', 0, { ...state, km: '26043' }, { kmStart: 26043 })).toBeNull();
});

test('confirmation step rejects any earlier step left incomplete', () => {
  const complete = { photos: { odometer_akhir: photo, bbm_akhir: photo, kunci_kembali: photo }, km: '300', fuel: 3 };
  expect(validateHandoverStep('return', 3, complete, { kmStart: 200 })).toBeNull();
  expect(firstIncompleteStep('return', complete, { kmStart: 200 })).toBe(-1);
  const noKey = { ...complete, photos: { odometer_akhir: photo, bbm_akhir: photo } };
  expect(validateHandoverStep('return', 3, noKey, { kmStart: 200 })).toMatch(/kunci/i);
  expect(firstIncompleteStep('return', noKey, { kmStart: 200 })).toBe(2);
  expect(validateHandoverStep('pickup', 2, { photos: {}, km: '', fuel: null })).not.toBeNull();
});

test('approved booking offers key pickup only on its booking dates (WIB)', () => {
  const b = { status: 'disetujui', start_date: '2026-12-10', end_date: '2026-12-13' };
  expect(getBookingNextAction(b, '2026-12-09').kind).toBe('pickup_later');
  expect(getBookingNextAction(b, '2026-12-09').mode).toBeUndefined();
  expect(getBookingNextAction(b, '2026-12-10').mode).toBe('pickup');
  expect(getBookingNextAction(b, '2026-12-13').mode).toBe('pickup');
  expect(getBookingNextAction(b, '2026-12-14').kind).toBe('none');
  // 17:30 UTC sudah masuk tanggal berikutnya di WIB
  expect(vehicleTodayWib(new Date('2026-12-09T17:30:00Z'))).toBe('2026-12-10');
  expect(vehicleTodayWib(new Date('2026-12-09T16:59:00Z'))).toBe('2026-12-09');
});

test('a vehicle in use always asks to be returned, flagged overdue after its end date', () => {
  const b = { status: 'dipakai', start_date: '2026-12-10', end_date: '2026-12-10', end_time: '17:00:00' };
  expect(getBookingNextAction(b, '2026-12-10')).toMatchObject({ mode: 'return', overdue: false });
  expect(getBookingNextAction(b, '2026-12-12')).toMatchObject({ mode: 'return', overdue: true });
});

test('statuses without a borrower task carry no handover button', () => {
  const d = { start_date: '2026-12-10', end_date: '2026-12-10' };
  expect(getBookingNextAction({ ...d, status: 'menunggu' }, '2026-12-10').kind).toBe('waiting_approval');
  expect(getBookingNextAction({ ...d, status: 'menunggu' }, '2026-12-11').kind).toBe('none');
  expect(getBookingNextAction({ ...d, status: 'menunggu_konfirmasi' }, '2026-12-11').kind).toBe('waiting_confirmation');
  for (const status of ['selesai', 'ditolak', 'dibatalkan']) {
    expect(getBookingNextAction({ ...d, status }, '2026-12-10').kind).toBe('none');
  }
});

test('home shows bookings needing action first', () => {
  const list = [
    { id: 'a', status: 'menunggu', start_date: '2026-12-11', end_date: '2026-12-11' },
    { id: 'b', status: 'disetujui', start_date: '2026-12-10', end_date: '2026-12-10' },
    { id: 'c', status: 'dipakai', start_date: '2026-12-10', end_date: '2026-12-10' },
    { id: 'd', status: 'selesai', start_date: '2026-12-01', end_date: '2026-12-01' },
  ];
  expect(pickHomeBookings(list, '2026-12-10').map((x) => x.booking.id)).toEqual(['c', 'b', 'a']);
});

test('stage index and wizard paths', () => {
  expect(['menunggu', 'disetujui', 'dipakai', 'menunggu_konfirmasi', 'selesai'].map(getBookingStageIndex)).toEqual([0, 1, 2, 3, 4]);
  expect(getBookingStageIndex('ditolak')).toBe(-1);
  expect(handoverPath('x', 'pickup')).toBe('/employee/vehicles/x/ambil-kunci');
  expect(handoverPath('x', 'return')).toBe('/employee/vehicles/x/pengembalian');
});


test('handover timestamps always show WIB, regardless of the device timezone', () => {
  expect(formatVehicleTimestamp('2026-12-10T04:14:11Z')).toContain('11.14');
  expect(formatVehicleTimestamp('2026-12-10T04:14:11Z')).toContain('WIB');
  expect(formatVehicleTimestamp(null)).toBe('-');
});
