/**
 * Modul Kendaraan (Peminjaman Mobil GA) — fungsi murni, tanpa panggilan Supabase.
 * Logika ini mencerminkan validasi yang sama di RPC database (vehicle_request_booking,
 * vehicle_pickup, vehicle_return) agar UI bisa menampilkan pratinjau/pesan sebelum submit.
 */

export type VehicleBookingStatus =
  | "menunggu"
  | "disetujui"
  | "ditolak"
  | "dipakai"
  | "menunggu_konfirmasi"
  | "selesai"
  | "dibatalkan";

export interface DateRange {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
}

/** Dua rentang tanggal [a,b] inklusif dianggap tumpang tindih bila keduanya punya hari yang sama. */
export const dateRangesOverlap = (a: DateRange, b: DateRange): boolean => {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
};

const ACTIVE_BOOKING_STATUSES: VehicleBookingStatus[] = [
  "menunggu",
  "disetujui",
  "dipakai",
  "menunggu_konfirmasi",
];

export const isActiveBookingStatus = (status: VehicleBookingStatus): boolean =>
  ACTIVE_BOOKING_STATUSES.includes(status);

export const CALENDAR_STATUS_COLORS: Record<VehicleBookingStatus | "blokir_servis", string> = {
  menunggu: "bg-amber-500/10 text-amber-600 border-amber-200",
  disetujui: "bg-blue-500/10 text-blue-600 border-blue-200",
  dipakai: "bg-purple-500/10 text-purple-600 border-purple-200",
  menunggu_konfirmasi: "bg-orange-500/10 text-orange-600 border-orange-200",
  selesai: "bg-green-500/10 text-green-600 border-green-200",
  ditolak: "bg-gray-400/10 text-gray-500 border-gray-200",
  dibatalkan: "bg-gray-400/10 text-gray-500 border-gray-200",
  blokir_servis: "bg-red-500/10 text-red-600 border-red-200",
};

export const getCalendarStatusColor = (status: string): string =>
  CALENDAR_STATUS_COLORS[status as keyof typeof CALENDAR_STATUS_COLORS] ?? CALENDAR_STATUS_COLORS.menunggu;

/** Skala BBM 1-8 garis (bukan persen). */
export const isValidFuelLevel = (level: number): boolean =>
  Number.isInteger(level) && level >= 1 && level <= 8;

export const computeBbmKurang = (fuelStart: number, fuelEnd: number): boolean => fuelEnd < fuelStart;

export const computeTelatKembali = (endDate: string, endTime: string, nowIso: string): boolean => {
  const deadline = new Date(`${endDate}T${endTime}`);
  const now = new Date(nowIso);
  return now.getTime() > deadline.getTime();
};

export const computeKmTidakWajar = (kmStart: number, vehicleCurrentKm: number): boolean =>
  kmStart < vehicleCurrentKm;

/** Transisi status yang diizinkan (sumber -> tujuan yang sah lewat RPC). */
export const ALLOWED_TRANSITIONS: Record<VehicleBookingStatus, VehicleBookingStatus[]> = {
  menunggu: ["disetujui", "ditolak", "dibatalkan"],
  disetujui: ["dipakai", "dibatalkan"],
  ditolak: [],
  dipakai: ["menunggu_konfirmasi"],
  menunggu_konfirmasi: ["selesai"],
  selesai: [],
  dibatalkan: [],
};

export const isValidTransition = (from: VehicleBookingStatus, to: VehicleBookingStatus): boolean =>
  ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;

/** Sisa KM sampai servis berikutnya; negatif berarti sudah lewat jadwal servis. */
export const getKmRemainingToService = (
  currentKm: number,
  lastServiceKm: number,
  serviceIntervalKm: number
): number => lastServiceKm + serviceIntervalKm - currentKm;

export const isServiceDue = (
  currentKm: number,
  lastServiceKm: number,
  serviceIntervalKm: number,
  remindBeforeKm: number
): boolean => getKmRemainingToService(currentKm, lastServiceKm, serviceIntervalKm) <= remindBeforeKm;

/** Jumlah hari sampai dokumen kedaluwarsa (negatif berarti sudah kedaluwarsa). */
export const getDaysToExpiry = (expiryDate: string, todayDate: string): number => {
  const expiry = new Date(`${expiryDate}T00:00:00`);
  const today = new Date(`${todayDate}T00:00:00`);
  return Math.round((expiry.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
};

export type DocumentExpiryLevel = "ok" | "h30" | "h7" | "expired";

export const getDocumentExpiryLevel = (daysToExpiry: number): DocumentExpiryLevel => {
  if (daysToExpiry < 0) return "expired";
  if (daysToExpiry <= 7) return "h7";
  if (daysToExpiry <= 30) return "h30";
  return "ok";
};

/** Terjemahkan pesan error RPC vehicle_* (lihat 0022_vehicle_booking.sql) ke Bahasa Indonesia yang ramah. */
export const describeVehicleRpcError = (message: string): string => {
  if (message.startsWith("BENTROK_JADWAL:")) {
    return `Jadwal bentrok dengan peminjaman ${message.split(":")[1]?.trim() || "karyawan lain"}.`;
  }
  if (message.startsWith("MOBIL_DIBLOKIR_SERVIS:")) {
    return `Mobil sedang diblokir untuk servis: ${message.split(":")[1]?.trim() || "jadwal tidak tersedia"}.`;
  }
  if (message === "BENTROK_DENGAN_PEMINJAMAN_AKTIF") {
    return "Rentang tanggal ini masih dipakai untuk peminjaman aktif lain.";
  }
  return message;
};

export interface CalendarRow {
  booking_id: string;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  borrower_name: string | null;
  departemen: string | null;
  purpose: string;
  status: string;
}

export const vehicleTodayWib = (now = new Date()): string =>
  new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 10);

/** Inclusive civil dates, unaffected by browser timezone or DST. */
export const expandBookingDays = (start: string, end: string): string[] => {
  const cursor = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  if (!Number.isFinite(cursor.getTime()) || !Number.isFinite(last.getTime()) || start > end) return [];
  const result: string[] = [];
  while (cursor <= last) {
    result.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return result;
};
export type VehicleDayStatus = 'free' | 'pending' | 'busy' | 'past';
export const getVehicleDayStatus = (date: string, rows: CalendarRow[], today: string): { status: VehicleDayStatus; row?: CalendarRow } => {
  if (date < today) return { status: 'past' };
  const matches = rows.filter(row => row.start_date <= date && row.end_date >= date);
  const busy = matches.find(row => ['disetujui', 'dipakai', 'menunggu_konfirmasi', 'blokir_servis'].includes(row.status));
  if (busy) return { status: 'busy', row: busy };
  const pending = matches.find(row => row.status === 'menunggu');
  return pending ? { status: 'pending', row: pending } : { status: 'free' };
};
export const vehicleErrorMessage = (error: unknown): string => {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') return error.message;
  return String(error ?? '');
};
export const validateVehicleRequest = (start: string, end: string, purpose: string, passengers: number): string | null => {
  if (purpose.trim().length < 5) return 'minPurpose';
  if (!start || !end || end < start) return 'invalidRange';
  if (!Number.isInteger(passengers) || passengers < 1) return 'passengers';
  return null;
};
