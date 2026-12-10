/**
 * Alur serah terima kendaraan (ambil kunci & pengembalian) — fungsi murni tanpa panggilan Supabase.
 * Aturan di sini hanya memandu layar; penegakan tetap di RPC vehicle_pickup / vehicle_return.
 */
import { isValidFuelLevel } from "./vehicleBooking";
import type { VehiclePhotoKind } from "./vehiclePhotoUpload";

export type HandoverMode = "pickup" | "return";

export const PHOTO_LABELS: Record<VehiclePhotoKind, string> = {
  odometer_awal: "Foto odometer sebelum berangkat",
  bbm_awal: "Foto indikator BBM sebelum berangkat",
  odometer_akhir: "Foto odometer setelah kembali",
  bbm_akhir: "Foto indikator BBM setelah kembali",
  kunci_kembali: "Foto kunci yang dikembalikan",
  kerusakan: "Foto kondisi / kerusakan",
};

/** Petunjuk singkat di layar kamera, sesuai objek yang difoto. */
export const PHOTO_HINTS: Record<VehiclePhotoKind, string> = {
  odometer_awal: "Arahkan kamera ke angka odometer di dasbor",
  bbm_awal: "Arahkan kamera ke indikator BBM di dasbor",
  odometer_akhir: "Arahkan kamera ke angka odometer di dasbor",
  bbm_akhir: "Arahkan kamera ke indikator BBM di dasbor",
  kunci_kembali: "Foto kunci di tempat penyerahannya",
  kerusakan: "Foto bagian kendaraan yang ingin dicatat",
};

export const REQUIRED_PHOTO_KINDS: Record<HandoverMode, VehiclePhotoKind[]> = {
  pickup: ["odometer_awal", "bbm_awal"],
  return: ["odometer_akhir", "bbm_akhir", "kunci_kembali"],
};

export interface HandoverStep {
  key: "odometer" | "bbm" | "kunci" | "konfirmasi";
  title: string;
  description: string;
  photoKind?: VehiclePhotoKind;
  field?: "km" | "fuel";
}

const PICKUP_STEPS: HandoverStep[] = [
  { key: "odometer", title: "Foto odometer & isi KM", description: "Foto angka odometer, lalu ketik angkanya.", photoKind: "odometer_awal", field: "km" },
  { key: "bbm", title: "Foto indikator BBM", description: "Foto indikator BBM, lalu pilih jumlah garisnya.", photoKind: "bbm_awal", field: "fuel" },
  { key: "konfirmasi", title: "Periksa & ambil kunci", description: "Periksa data di bawah, lalu konfirmasi." },
];

const RETURN_STEPS: HandoverStep[] = [
  { key: "odometer", title: "Foto odometer & isi KM", description: "Foto angka odometer, lalu ketik angkanya.", photoKind: "odometer_akhir", field: "km" },
  { key: "bbm", title: "Foto indikator BBM", description: "Foto indikator BBM, lalu pilih jumlah garisnya.", photoKind: "bbm_akhir", field: "fuel" },
  { key: "kunci", title: "Foto penyerahan kunci", description: "Foto kunci yang Anda kembalikan.", photoKind: "kunci_kembali" },
  { key: "konfirmasi", title: "Periksa & kembalikan", description: "Periksa data di bawah, lalu konfirmasi." },
];

export const getHandoverSteps = (mode: HandoverMode): HandoverStep[] => (mode === "pickup" ? PICKUP_STEPS : RETURN_STEPS);

/** Angka odometer: bilangan bulat ≥ 0; titik/koma/spasi pemisah ribuan diabaikan. */
export const parseKm = (input: string): number | null => {
  const cleaned = (input ?? "").replace(/[.,\s]/g, "");
  if (!/^\d{1,7}$/.test(cleaned)) return null;
  return Number(cleaned);
};

export interface HandoverState {
  photos: Partial<Record<VehiclePhotoKind, unknown>>;
  km: string;
  fuel: number | null;
}

export interface HandoverContext {
  /** KM saat kunci diambil — hanya untuk pengembalian. */
  kmStart?: number | null;
}

const validateSingleStep = (mode: HandoverMode, step: HandoverStep, state: HandoverState, ctx: HandoverContext): string | null => {
  if (step.photoKind && !state.photos[step.photoKind]) {
    return `${PHOTO_LABELS[step.photoKind]} belum diambil.`;
  }
  if (step.field === "km") {
    const km = parseKm(state.km);
    if (km === null) return "Isi angka KM sesuai odometer (angka saja).";
    if (mode === "return" && ctx.kmStart != null && km < ctx.kmStart) {
      return `KM akhir tidak boleh kurang dari KM awal (${ctx.kmStart.toLocaleString("id-ID")}).`;
    }
  }
  if (step.field === "fuel" && (state.fuel === null || !isValidFuelLevel(state.fuel))) {
    return "Pilih posisi indikator BBM (1–8 garis).";
  }
  return null;
};

/** Pesan kekurangan pada satu langkah; langkah konfirmasi memeriksa ulang semua langkah sebelumnya. */
export const validateHandoverStep = (
  mode: HandoverMode,
  stepIndex: number,
  state: HandoverState,
  ctx: HandoverContext = {}
): string | null => {
  const steps = getHandoverSteps(mode);
  const step = steps[stepIndex];
  if (!step) return "Langkah tidak dikenal.";
  if (step.key !== "konfirmasi") return validateSingleStep(mode, step, state, ctx);
  for (const s of steps) {
    const err = validateSingleStep(mode, s, state, ctx);
    if (err) return err;
  }
  return null;
};

/** Indeks langkah pertama yang belum lengkap, atau -1 bila semua lengkap. */
export const firstIncompleteStep = (mode: HandoverMode, state: HandoverState, ctx: HandoverContext = {}): number =>
  getHandoverSteps(mode).findIndex((s) => s.key !== "konfirmasi" && validateSingleStep(mode, s, state, ctx) !== null);

/** Tanggal hari ini di WIB (YYYY-MM-DD) — sama dengan acuan RPC vehicle_pickup. */
export const vehicleTodayWib = (now: Date = new Date()): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

export const formatVehicleDate = (date: string): string =>
  new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`)
  );

/** Waktu serah terima ditampilkan dalam WIB, tidak mengikuti zona waktu perangkat admin. */
export const formatVehicleTimestamp = (iso?: string | null): string => iso
  ? `${new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso))} WIB`
  : "-";

export const VEHICLE_STATUS_LABELS: Record<string, string> = {
  menunggu: "Menunggu persetujuan",
  disetujui: "Disetujui · belum ambil kunci",
  dipakai: "Sedang dipakai",
  menunggu_konfirmasi: "Menunggu konfirmasi GA",
  selesai: "Selesai",
  ditolak: "Ditolak",
  dibatalkan: "Dibatalkan",
};

export const getVehicleStatusLabel = (status: string): string => VEHICLE_STATUS_LABELS[status] ?? status.replace(/_/g, " ");

/** Tahapan peminjaman yang ditampilkan sebagai garis kemajuan. */
export const BOOKING_STAGES = ["Diajukan", "Disetujui", "Kunci diambil", "Dikembalikan", "Selesai"] as const;

/** Indeks tahap yang SUDAH tercapai (0..4); -1 untuk ditolak/dibatalkan. */
export const getBookingStageIndex = (status: string): number => {
  switch (status) {
    case "menunggu": return 0;
    case "disetujui": return 1;
    case "dipakai": return 2;
    case "menunggu_konfirmasi": return 3;
    case "selesai": return 4;
    default: return -1;
  }
};

export type BookingActionKind =
  | "pickup"
  | "pickup_later"
  | "return"
  | "waiting_approval"
  | "waiting_confirmation"
  | "none";

export interface BookingNextAction {
  kind: BookingActionKind;
  /** Terisi hanya bila peminjam harus melakukan serah terima sekarang. */
  mode?: HandoverMode;
  title: string;
  description: string;
  buttonLabel?: string;
  overdue?: boolean;
}

export interface BookingForAction {
  status: string;
  start_date: string;
  end_date: string;
  end_time?: string | null;
}

/** Langkah berikutnya yang harus dilakukan peminjam pada satu peminjaman. */
export const getBookingNextAction = (b: BookingForAction, today: string): BookingNextAction => {
  if (b.status === "dipakai") {
    const overdue = today > b.end_date;
    return {
      kind: "return",
      mode: "return",
      overdue,
      title: overdue ? "Segera kembalikan kendaraan" : "Kendaraan sedang Anda pakai",
      description: overdue
        ? `Jadwal kembali ${formatVehicleDate(b.end_date)} sudah lewat. Kembalikan kendaraan dan lengkapi foto akhirnya.`
        : `Setelah selesai, kembalikan paling lambat ${formatVehicleDate(b.end_date)}${b.end_time ? ` pukul ${b.end_time.slice(0, 5)}` : ""} dan lengkapi foto akhirnya.`,
      buttonLabel: "Kembalikan Kendaraan",
    };
  }
  if (b.status === "disetujui") {
    if (today > b.end_date) return { kind: "none", title: "", description: "" };
    if (today < b.start_date) {
      return {
        kind: "pickup_later",
        title: "Pengajuan disetujui",
        description: `Masih ada satu tahap: ambil kunci dan foto serah terima pada ${formatVehicleDate(b.start_date)}. Tombolnya muncul di sini pada hari itu.`,
      };
    }
    return {
      kind: "pickup",
      mode: "pickup",
      title: "Pengajuan disetujui — belum selesai",
      description: "Sebelum berangkat, ambil kunci dan lengkapi foto odometer serta BBM.",
      buttonLabel: "Ambil Kunci",
    };
  }
  if (b.status === "menunggu_konfirmasi") {
    return {
      kind: "waiting_confirmation",
      title: "Kendaraan sudah dikembalikan",
      description: "Menunggu GA memeriksa dan mengonfirmasi pengembalian.",
    };
  }
  if (b.status === "menunggu" && today <= b.end_date) {
    return {
      kind: "waiting_approval",
      title: "Pengajuan terkirim",
      description: "Menunggu persetujuan GA. Setelah disetujui, langkah ambil kunci muncul di sini.",
    };
  }
  return { kind: "none", title: "", description: "" };
};

const ACTION_PRIORITY: Record<BookingActionKind, number> = {
  return: 0,
  pickup: 1,
  waiting_confirmation: 2,
  pickup_later: 3,
  waiting_approval: 4,
  none: 9,
};

/** Peminjaman yang ditampilkan di Home: yang butuh tindakan lebih dulu, lalu tanggal terdekat. */
export const pickHomeBookings = <T extends BookingForAction>(
  bookings: T[],
  today: string
): Array<{ booking: T; action: BookingNextAction }> =>
  bookings
    .map((booking) => ({ booking, action: getBookingNextAction(booking, today) }))
    .filter((x) => x.action.kind !== "none")
    .sort(
      (a, b) =>
        ACTION_PRIORITY[a.action.kind] - ACTION_PRIORITY[b.action.kind] ||
        a.booking.start_date.localeCompare(b.booking.start_date)
    );

export const handoverPath = (bookingId: string, mode: HandoverMode): string =>
  `/employee/vehicles/${bookingId}/${mode === "pickup" ? "ambil-kunci" : "pengembalian"}`;
