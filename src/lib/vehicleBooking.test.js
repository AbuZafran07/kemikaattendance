import { test, expect } from 'bun:test';
import {
  dateRangesOverlap, isActiveBookingStatus, getCalendarStatusColor, isValidFuelLevel,
  computeBbmKurang, computeTelatKembali, computeKmTidakWajar, isValidTransition,
  getKmRemainingToService, isServiceDue, getDaysToExpiry, getDocumentExpiryLevel,
  describeVehicleRpcError,
} from './vehicleBooking';

test('overlapping date ranges are detected', () => {
  expect(dateRangesOverlap({ startDate: '2026-12-10', endDate: '2026-12-12' }, { startDate: '2026-12-11', endDate: '2026-12-13' })).toBe(true);
  expect(dateRangesOverlap({ startDate: '2026-12-10', endDate: '2026-12-12' }, { startDate: '2026-12-13', endDate: '2026-12-15' })).toBe(false);
  expect(dateRangesOverlap({ startDate: '2026-12-10', endDate: '2026-12-10' }, { startDate: '2026-12-10', endDate: '2026-12-10' })).toBe(true);
});

test('active booking statuses used for conflict checks', () => {
  expect(isActiveBookingStatus('menunggu')).toBe(true);
  expect(isActiveBookingStatus('dipakai')).toBe(true);
  expect(isActiveBookingStatus('selesai')).toBe(false);
  expect(isActiveBookingStatus('dibatalkan')).toBe(false);
});

test('calendar status color falls back for unknown status', () => {
  expect(getCalendarStatusColor('selesai')).toContain('green');
  expect(getCalendarStatusColor('blokir_servis')).toContain('red');
  expect(getCalendarStatusColor('unknown_status')).toBe(getCalendarStatusColor('menunggu'));
});

test('fuel level must be an integer between 1 and 8', () => {
  expect(isValidFuelLevel(1)).toBe(true);
  expect(isValidFuelLevel(8)).toBe(true);
  expect(isValidFuelLevel(0)).toBe(false);
  expect(isValidFuelLevel(9)).toBe(false);
  expect(isValidFuelLevel(4.5)).toBe(false);
});

test('bbm_kurang flags only when fuel drops', () => {
  expect(computeBbmKurang(6, 4)).toBe(true);
  expect(computeBbmKurang(4, 4)).toBe(false);
  expect(computeBbmKurang(4, 6)).toBe(false);
});

test('telat_kembali compares against end_date + end_time deadline', () => {
  expect(computeTelatKembali('2026-12-08', '17:00', '2026-12-08T18:00:00')).toBe(true);
  expect(computeTelatKembali('2026-12-08', '17:00', '2026-12-08T16:00:00')).toBe(false);
});

test('km_tidak_wajar flags when pickup km is below vehicle current km', () => {
  expect(computeKmTidakWajar(1000, 1500)).toBe(true);
  expect(computeKmTidakWajar(1500, 1500)).toBe(false);
  expect(computeKmTidakWajar(2000, 1500)).toBe(false);
});

test('status transitions follow the allowed RPC-enforced order', () => {
  expect(isValidTransition('menunggu', 'disetujui')).toBe(true);
  expect(isValidTransition('disetujui', 'dipakai')).toBe(true);
  expect(isValidTransition('dipakai', 'menunggu_konfirmasi')).toBe(true);
  expect(isValidTransition('menunggu_konfirmasi', 'selesai')).toBe(true);
  expect(isValidTransition('menunggu', 'selesai')).toBe(false);
  expect(isValidTransition('selesai', 'dipakai')).toBe(false);
});

test('km remaining to service and due threshold', () => {
  expect(getKmRemainingToService(9700, 0, 10000)).toBe(300);
  expect(isServiceDue(9700, 0, 10000, 500)).toBe(true);
  expect(isServiceDue(9000, 0, 10000, 500)).toBe(false);
});

test('document expiry level matches H-30/H-7 thresholds', () => {
  expect(getDaysToExpiry('2027-01-07', '2026-12-08')).toBe(30);
  expect(getDocumentExpiryLevel(30)).toBe('h30');
  expect(getDocumentExpiryLevel(7)).toBe('h7');
  expect(getDocumentExpiryLevel(0)).toBe('h7');
  expect(getDocumentExpiryLevel(-1)).toBe('expired');
  expect(getDocumentExpiryLevel(31)).toBe('ok');
});

test('vehicle RPC errors are translated to friendly Indonesian messages', () => {
  expect(describeVehicleRpcError('BENTROK_JADWAL: Budi')).toBe('Jadwal bentrok dengan peminjaman Budi.');
  expect(describeVehicleRpcError('MOBIL_DIBLOKIR_SERVIS: ganti oli')).toBe('Mobil sedang diblokir untuk servis: ganti oli.');
  expect(describeVehicleRpcError('BENTROK_DENGAN_PEMINJAMAN_AKTIF')).toBe('Rentang tanggal ini masih dipakai untuk peminjaman aktif lain.');
  expect(describeVehicleRpcError('Some other db error')).toBe('Some other db error');
});

import { getVehicleDayStatus, expandBookingDays, vehicleTodayWib, validateVehicleRequest } from './vehicleBooking';
const calendarRow = (status, start = '2026-12-10', end = '2026-12-12') => ({ booking_id: status, status, start_date: start, end_date: end, purpose: 'Dinas', borrower_name: 'Budi', departemen: 'GA', start_time: '08:00', end_time: '17:00' });
test('empty future date is available', () => expect(getVehicleDayStatus('2026-12-10', [], '2026-12-09').status).toBe('free'));
test('waiting booking is yellow', () => expect(getVehicleDayStatus('2026-12-10', [calendarRow('menunggu')], '2026-12-09').status).toBe('pending'));
for (const status of ['disetujui', 'dipakai', 'menunggu_konfirmasi', 'blokir_servis']) test(`${status} is occupied`, () => expect(getVehicleDayStatus('2026-12-11', [calendarRow(status)], '2026-12-09').status).toBe('busy'));
test('past dates are disabled even if occupied', () => expect(getVehicleDayStatus('2026-12-10', [calendarRow('dipakai')], '2026-12-11').status).toBe('past'));
test('red beats yellow independent of row order', () => {
  const waiting = calendarRow('menunggu'), busy = calendarRow('dipakai');
  expect(getVehicleDayStatus('2026-12-10', [waiting, busy], '2026-12-09').row.booking_id).toBe('dipakai');
  expect(getVehicleDayStatus('2026-12-10', [busy, waiting], '2026-12-09').status).toBe('busy');
});
test('multi-day ranges include both boundaries', () => expect(expandBookingDays('2026-12-10', '2026-12-12')).toEqual(['2026-12-10', '2026-12-11', '2026-12-12']));
test('ranges cross month and year boundaries', () => expect(expandBookingDays('2026-12-31', '2027-01-02')).toEqual(['2026-12-31', '2027-01-01', '2027-01-02']));
test('month boundary booking occupies first day of next month', () => expect(getVehicleDayStatus('2027-01-01', [calendarRow('disetujui', '2026-12-31', '2027-01-02')], '2026-12-09').status).toBe('busy'));
test('completed booking does not reserve a future date', () => expect(getVehicleDayStatus('2026-12-10', [calendarRow('selesai')], '2026-12-09').status).toBe('free'));
test('WIB date flips at 17:00 UTC', () => {
  expect(vehicleTodayWib(new Date('2026-12-09T16:59:59Z'))).toBe('2026-12-09');
  expect(vehicleTodayWib(new Date('2026-12-09T17:00:00Z'))).toBe('2026-12-10');
});
test('purpose minimum is five trimmed characters', () => {
  expect(validateVehicleRequest('2026-12-10', '2026-12-10', ' abcd ', 1)).toBe('minPurpose');
  expect(validateVehicleRequest('2026-12-10', '2026-12-10', ' abcde ', 1)).toBeNull();
});
test('end date cannot precede selected start date', () => expect(validateVehicleRequest('2026-12-10', '2026-12-09', 'Dinas', 1)).toBe('invalidRange'));
test('passengers are positive integers', () => {
  expect(validateVehicleRequest('2026-12-10', '2026-12-10', 'Dinas', 0)).toBe('passengers');
  expect(validateVehicleRequest('2026-12-10', '2026-12-10', 'Dinas', 1.5)).toBe('passengers');
});
