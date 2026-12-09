import { test, expect } from 'bun:test';
import {
  dateRangesOverlap, isActiveBookingStatus, getCalendarStatusColor, isValidFuelLevel,
  computeBbmKurang, computeTelatKembali, computeKmTidakWajar, isValidTransition,
  getKmRemainingToService, isServiceDue, getDaysToExpiry, getDocumentExpiryLevel,
  describeVehicleRpcError, getVehicleDayStatus, isVehicleDayBookable, expandBookingDays,
  aggregateVehicleDayStatuses,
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

test('vehicle day status determines the availability color for the "Mobil" tab', () => {
  const today = '2026-12-08';
  expect(getVehicleDayStatus('2026-12-10', today, [])).toBe('kosong');
  expect(getVehicleDayStatus('2026-12-10', today, ['menunggu'])).toBe('menunggu');
  expect(getVehicleDayStatus('2026-12-10', today, ['disetujui'])).toBe('terpakai');
  expect(getVehicleDayStatus('2026-12-10', today, ['dipakai'])).toBe('terpakai');
  expect(getVehicleDayStatus('2026-12-10', today, ['menunggu_konfirmasi'])).toBe('terpakai');
  expect(getVehicleDayStatus('2026-12-10', today, ['blokir_servis'])).toBe('blokir');
  expect(getVehicleDayStatus('2026-12-01', today, [])).toBe('lampau');
  // Tanggal lampau tetap abu walau ada booking (mis. status "selesai") pada hari itu.
  expect(getVehicleDayStatus('2026-12-01', today, ['selesai'])).toBe('lampau');
  // blokir_servis diprioritaskan di atas status booking lain pada hari yang sama.
  expect(getVehicleDayStatus('2026-12-10', today, ['menunggu', 'blokir_servis'])).toBe('blokir');
});

test('only an empty, non-past day is bookable from the "Mobil" tab', () => {
  expect(isVehicleDayBookable('kosong')).toBe(true);
  expect(isVehicleDayBookable('menunggu')).toBe(false);
  expect(isVehicleDayBookable('terpakai')).toBe(false);
  expect(isVehicleDayBookable('blokir')).toBe(false);
  expect(isVehicleDayBookable('lampau')).toBe(false);
});

test('expandBookingDays lists every date in an inclusive range, including month boundaries', () => {
  expect(expandBookingDays('2026-12-10', '2026-12-10')).toEqual(['2026-12-10']);
  expect(expandBookingDays('2026-12-10', '2026-12-12')).toEqual(['2026-12-10', '2026-12-11', '2026-12-12']);
  expect(expandBookingDays('2026-11-29', '2026-12-02')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
  expect(expandBookingDays('2027-02-27', '2027-03-01')).toEqual(['2027-02-27', '2027-02-28', '2027-03-01']);
});

test('getVehicleDayStatus handles two rows landing on the same date (merah menang atas kuning)', () => {
  const today = '2026-12-08';
  const start = '2026-12-10';
  const end = '2026-12-14';
  const daysA = expandBookingDays(start, end); // booking menunggu
  const daysB = expandBookingDays('2026-12-12', '2026-12-16'); // booking disetujui, tumpang tindih
  const statusesPerDate = new Map();
  daysA.forEach((d) => statusesPerDate.set(d, [...(statusesPerDate.get(d) || []), 'menunggu']));
  daysB.forEach((d) => statusesPerDate.set(d, [...(statusesPerDate.get(d) || []), 'disetujui']));
  expect(getVehicleDayStatus('2026-12-11', today, statusesPerDate.get('2026-12-11'))).toBe('menunggu');
  expect(getVehicleDayStatus('2026-12-12', today, statusesPerDate.get('2026-12-12'))).toBe('terpakai');
  expect(getVehicleDayStatus('2026-12-16', today, statusesPerDate.get('2026-12-16'))).toBe('terpakai');
});

test('aggregateVehicleDayStatuses picks hijau if any vehicle is free, else kuning, else merah', () => {
  expect(aggregateVehicleDayStatuses(['terpakai', 'kosong', 'menunggu'])).toBe('kosong');
  expect(aggregateVehicleDayStatuses(['terpakai', 'menunggu', 'blokir'])).toBe('menunggu');
  expect(aggregateVehicleDayStatuses(['terpakai', 'terpakai', 'blokir'])).toBe('terpakai');
  expect(aggregateVehicleDayStatuses(['lampau', 'lampau'])).toBe('lampau');
  expect(aggregateVehicleDayStatuses([])).toBe('lampau');
  // Satu mobil lampau (mis. baru dinonaktifkan) tidak menutupi mobil lain yang masih aktif kosong.
  expect(aggregateVehicleDayStatuses(['lampau', 'kosong'])).toBe('kosong');
});

test('vehicle RPC errors are translated to friendly Indonesian messages', () => {
  expect(describeVehicleRpcError('BENTROK_JADWAL: Budi')).toBe('Jadwal bentrok dengan peminjaman Budi.');
  expect(describeVehicleRpcError('MOBIL_DIBLOKIR_SERVIS: ganti oli')).toBe('Kendaraan sedang diblokir untuk servis: ganti oli.');
  expect(describeVehicleRpcError('BENTROK_DENGAN_PEMINJAMAN_AKTIF')).toBe('Rentang tanggal ini masih dipakai untuk peminjaman aktif lain.');
  expect(describeVehicleRpcError('Some other db error')).toBe('Some other db error');
});
