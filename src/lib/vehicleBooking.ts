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

/** Status warna sel pada tab "Mobil" di Kalender Perusahaan (ketersediaan harian, bukan status booking mentah). */
export type VehicleDayStatus = "kosong" | "menunggu" | "terpakai" | "blokir" | "lampau";

/**
 * Tanggal lampau selalu abu terlepas dari status booking pada hari itu (mis. booking
 * yang sudah "selesai" tidak membuat tanggal lampau tampak merah/hijau).
 */
export const getVehicleDayStatus = (
  dateStr: string,
  todayStr: string,
  statusesOnDate: string[]
): VehicleDayStatus => {
  if (dateStr < todayStr) return "lampau";
  if (statusesOnDate.includes("blokir_servis")) return "blokir";
  if (statusesOnDate.some((s) => s === "disetujui" || s === "dipakai" || s === "menunggu_konfirmasi")) return "terpakai";
  if (statusesOnDate.includes("menunggu")) return "menunggu";
  return "kosong";
};

export const VEHICLE_DAY_STATUS_COLORS: Record<VehicleDayStatus, string> = {
  kosong: "bg-green-500/10 hover:bg-green-500/20 border-green-200",
  menunggu: "bg-amber-500/10 border-amber-200",
  terpakai: "bg-red-500/10 border-red-200",
  blokir: "bg-red-500/10 border-red-200",
  lampau: "bg-muted/50 border-transparent",
};

export const getVehicleDayColorClass = (status: VehicleDayStatus): string => VEHICLE_DAY_STATUS_COLORS[status];

/**
 * Agregasi status "Semua mobil" pada satu tanggal, dari status harian tiap mobil aktif.
 * Hijau menang bila minimal satu mobil kosong (ada pilihan tersedia), lalu kuning bila ada
 * yang menunggu persetujuan, sisanya dianggap merah (terpakai/diblokir servis). Tanggal lampau
 * hanya dianggap lampau bila SEMUA mobil lampau pada tanggal itu (list kosong juga dianggap lampau
 * agar grid tidak salah mewarnai hijau saat belum ada data mobil sama sekali).
 */
export const aggregateVehicleDayStatuses = (statuses: VehicleDayStatus[]): VehicleDayStatus => {
  if (statuses.length === 0 || statuses.every((s) => s === "lampau")) return "lampau";
  if (statuses.some((s) => s === "kosong")) return "kosong";
  if (statuses.some((s) => s === "menunggu")) return "menunggu";
  return "terpakai";
};

/** Sel berwarna hijau (kosong, bukan lampau) yang bisa diklik untuk membuka form pengajuan. */
export const isVehicleDayBookable = (status: VehicleDayStatus): boolean => status === "kosong";

/** Daftar tanggal 'YYYY-MM-DD' inklusif dari startDate..endDate, dipakai VehicleMonthCalendar
 * untuk mewarnai SEMUA tanggal dalam rentang satu booking, bukan hanya start_date-nya. */
export const expandBookingDays = (startDate: string, endDate: string): string[] => {
  const days: string[] = [];
  let cur = startDate;
  while (cur <= endDate) {
    days.push(cur);
    const d = new Date(`${cur}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    cur = d.toISOString().slice(0, 10);
  }
  return days;
};

/** Terjemahkan pesan error RPC vehicle_* (lihat 0022_vehicle_booking.sql) ke Bahasa Indonesia yang ramah. */
export const describeVehicleRpcError = (message: string): string => {
  if (message.startsWith("BENTROK_JADWAL:")) {
    return `Jadwal bentrok dengan peminjaman ${message.split(":")[1]?.trim() || "karyawan lain"}.`;
  }
  if (message.startsWith("MOBIL_DIBLOKIR_SERVIS:")) {
    return `Kendaraan sedang diblokir untuk servis: ${message.split(":")[1]?.trim() || "jadwal tidak tersedia"}.`;
  }
  if (message === "BENTROK_DENGAN_PEMINJAMAN_AKTIF") {
    return "Rentang tanggal ini masih dipakai untuk peminjaman aktif lain.";
  }
  return message;
};
