// Mangkir & izin tanpa upah (PP 2027, no work no pay). Logika murni tanpa Supabase;
// pengambilan data ada di absenceData.ts.
//
// Mangkir = hari kerja (Senin–Jumat, bukan libur nasional/cuti bersama) di dalam periode cut-off
// dan masa kerja, tanpa absensi masuk yang valid DAN tanpa pengajuan yang disetujui
// (cuti, izin, sakit, izin khusus, izin tanpa upah, lupa absen, perjalanan dinas).
//
// Potongan = upah yang tidak dibayar, BUKAN potongan setelah pajak:
//   upah_dibayar = (gaji pokok + tunjangan tetap) × prorata − potongan_mangkir − potongan_izin_tanpa_upah
//   bruto (dasar PPh 21 TER) = upah_dibayar + tunjangan tidak tetap + lembur + komponen lain
//   BPJS, THR, dasar lembur, pesangon tetap memakai upah tetap penuh.
// Contoh: upah tetap 5.923.000, 1 hari mangkir, pembagi 21 → round(5.923.000 ÷ 21) = 282.048.
import { listWorkingDates, type Holiday } from "./holidays";
import { describeReducedPay, type ReducedPayDetail } from "./leavePaySchedule";

export interface DateRange {
  start: string;
  end: string;
}

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Tanggal WIB (YYYY-MM-DD) dari timestamp ISO. */
export function toWibDate(timestamp: string): string {
  return new Date(new Date(timestamp).getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

const maxDate = (...d: (string | null | undefined)[]) => d.filter(Boolean).sort().pop() as string;
const minDate = (...d: (string | null | undefined)[]) => d.filter(Boolean).sort()[0] as string;

export interface AbsenceInput {
  periodStart: string;
  periodEnd: string;
  joinDate?: string | null;
  resignDate?: string | null;
  /** Tanggal terakhir yang boleh dinilai (biasanya kemarin): hari ini & masa depan belum bisa mangkir. */
  lastCountableDate: string;
  holidays: readonly Pick<Holiday, "date">[];
  /** Tanggal WIB yang punya absensi masuk valid. */
  attendanceDates: ReadonlySet<string>;
  /** Rentang pengajuan yang disetujui (semua jenis cuti/izin/sakit/lupa absen/dinas). */
  covered: readonly DateRange[];
  /** Direksi/Komisaris (departemen BOD/Komisaris): tidak wajib absen, tidak pernah mangkir. */
  exempt?: boolean;
}

/** Tanggal mangkir dalam periode, urut naik. */
export function findAbsentDates(input: AbsenceInput): string[] {
  if (input.exempt) return [];
  const start = maxDate(input.periodStart, input.joinDate);
  const end = minDate(input.periodEnd, input.resignDate, input.lastCountableDate);
  if (!start || !end || end < start) return [];
  return listWorkingDates(start, end, input.holidays).filter(
    (d) => !input.attendanceDates.has(d) && !input.covered.some((r) => r.start <= d && d <= r.end),
  );
}

const assertDivisor = (divisor: number) => {
  if (!(divisor > 0)) throw new Error("Pembagi upah harus lebih dari 0");
};

/** round(hari × upah tetap penuh ÷ pembagi harian). */
export function dailyWageDeduction(fullFixedWage: number, days: number, dailyDivisor: number): number {
  assertDivisor(dailyDivisor);
  return Math.round((days * fullFixedWage) / dailyDivisor);
}

/** round(jam × upah tetap penuh ÷ pembagi per jam). */
export function hourlyWageDeduction(fullFixedWage: number, hours: number, hourlyDivisor: number): number {
  assertDivisor(hourlyDivisor);
  return Math.round((hours * fullFixedWage) / hourlyDivisor);
}

/** Jam izin dikonversi ke hari untuk kuota, setara upah: jam × pembagi harian ÷ pembagi per jam. */
export function unpaidHoursAsDays(hours: number, dailyDivisor: number, hourlyDivisor: number): number {
  assertDivisor(dailyDivisor);
  assertDivisor(hourlyDivisor);
  return (hours * dailyDivisor) / hourlyDivisor;
}

export interface UnpaidLeaveRequest {
  leave_type: string;
  start_date: string;
  end_date: string;
  /** Izin tanpa upah per jam (satu tanggal). */
  unpaid_hours?: number | null;
  /** Sakit tanpa surat di luar saldo cuti: n hari kerja TERAKHIR pengajuan tidak dibayar. */
  unpaid_days?: number | null;
}

/** Hari & jam tidak dibayar yang jatuh di dalam periode. */
export function unpaidLeaveInPeriod(
  requests: readonly UnpaidLeaveRequest[],
  periodStart: string,
  periodEnd: string,
  holidays: readonly Pick<Holiday, "date">[],
): { days: number; hours: number } {
  let days = 0;
  let hours = 0;
  const inPeriod = (d: string) => periodStart <= d && d <= periodEnd;
  for (const r of requests) {
    if (r.leave_type === "izin_tanpa_upah") {
      if (r.unpaid_hours && r.unpaid_hours > 0) {
        if (inPeriod(r.start_date) && listWorkingDates(r.start_date, r.start_date, holidays).length) hours += r.unpaid_hours;
      } else {
        days += listWorkingDates(r.start_date, r.end_date, holidays).filter(inPeriod).length;
      }
    } else if ((r.unpaid_days ?? 0) > 0) {
      const dates = listWorkingDates(r.start_date, r.end_date, holidays);
      days += dates.slice(Math.max(0, dates.length - (r.unpaid_days ?? 0))).filter(inPeriod).length;
    }
  }
  return { days, hours };
}

export interface UnpaidWageParts {
  mangkir: number;
  izinTanpaUpah: number;
  koreksiMangkir: number;
}

/**
 * Upah tidak dibayar tidak boleh melebihi upah tetap yang dibayar periode ini (setelah prorata).
 * Dipotong berurutan: mangkir, izin tanpa upah, lalu koreksi (koreksi negatif = pengembalian, tidak dibatasi).
 */
export function capUnpaidWage(parts: UnpaidWageParts, paidFixedWage: number): UnpaidWageParts {
  let room = Math.max(0, paidFixedWage);
  const take = (v: number) => {
    const t = Math.min(Math.max(0, v), room);
    room -= t;
    return t;
  };
  const mangkir = take(parts.mangkir);
  const izinTanpaUpah = take(parts.izinTanpaUpah);
  const koreksiMangkir = parts.koreksiMangkir < 0 ? parts.koreksiMangkir : take(parts.koreksiMangkir);
  return { mangkir, izinTanpaUpah, koreksiMangkir };
}

export const totalUnpaidWage = (p: UnpaidWageParts) => p.mangkir + p.izinTanpaUpah + p.koreksiMangkir;

export interface UnpaidWageInput {
  /** Upah tetap penuh sebulan (sebelum prorata). */
  fullFixedWage: number;
  /** Upah tetap yang dibayar periode ini (setelah prorata) — batas atas potongan. */
  paidFixedWage: number;
  absentDays: number;
  unpaidDays: number;
  unpaidHours: number;
  /** Selisih hari mangkir periode sebelumnya yang sudah final (bisa negatif). */
  correctionDays: number;
  dailyDivisor: number;
  hourlyDivisor: number;
  /** Pembagi harian yang berlaku pada periode yang dikoreksi. */
  correctionDailyDivisor?: number;
}

export interface UnpaidWageRecord {
  hari_mangkir: number;
  potongan_mangkir: number;
  hari_izin_tanpa_upah: number;
  jam_izin_tanpa_upah: number;
  potongan_izin_tanpa_upah: number;
  hari_koreksi_mangkir: number;
  koreksi_mangkir: number;
  total: number;
}

/** Kolom payroll upah tidak dibayar untuk satu karyawan. */
export function computeUnpaidWageRecord(i: UnpaidWageInput): UnpaidWageRecord {
  const raw: UnpaidWageParts = {
    mangkir: dailyWageDeduction(i.fullFixedWage, i.absentDays, i.dailyDivisor),
    izinTanpaUpah: dailyWageDeduction(i.fullFixedWage, i.unpaidDays, i.dailyDivisor)
      + hourlyWageDeduction(i.fullFixedWage, i.unpaidHours, i.hourlyDivisor),
    koreksiMangkir: i.correctionDays === 0 ? 0
      : dailyWageDeduction(i.fullFixedWage, i.correctionDays, i.correctionDailyDivisor ?? i.dailyDivisor),
  };
  const capped = capUnpaidWage(raw, i.paidFixedWage);
  return {
    hari_mangkir: i.absentDays,
    potongan_mangkir: capped.mangkir,
    hari_izin_tanpa_upah: i.unpaidDays,
    jam_izin_tanpa_upah: i.unpaidHours,
    potongan_izin_tanpa_upah: capped.izinTanpaUpah,
    hari_koreksi_mangkir: i.correctionDays,
    koreksi_mangkir: capped.koreksiMangkir,
    total: totalUnpaidWage(capped),
  };
}

/** Bulan payroll sebelumnya. */
export function previousPayrollMonth(month: number, year: number): { month: number; year: number } {
  return month === 1 ? { month: 12, year: year - 1 } : { month: month - 1, year };
}

/** Kolom upah tidak dibayar yang tersimpan di payroll (0/kosong untuk payroll sebelum PP 2027). */
export interface UnpaidWageStoredRow {
  hari_mangkir?: number | null;
  potongan_mangkir?: number | null;
  hari_izin_tanpa_upah?: number | null;
  jam_izin_tanpa_upah?: number | null;
  potongan_izin_tanpa_upah?: number | null;
  hari_koreksi_mangkir?: number | null;
  koreksi_mangkir?: number | null;
  koreksi_mangkir_periode?: string | null;
  /** Cuti melahirkan bulan dengan upah < 100% (UU 27/2026, leave.maternity_pay_schedule). */
  potongan_cuti_melahirkan?: number | null;
  hari_cuti_melahirkan_75?: number | null;
  cuti_melahirkan_detail?: unknown;
  /** Sakit berkepanjangan bulan ke-5 dst. (leave.long_sick_pay_schedule). */
  potongan_sakit_berkepanjangan?: number | null;
  hari_sakit_berkepanjangan?: number | null;
  sakit_berkepanjangan_detail?: unknown;
}

export interface UnpaidWageLine {
  kind: "mangkir" | "izin_tanpa_upah" | "koreksi_mangkir" | "cuti_melahirkan" | "sakit_berkepanjangan";
  /** Nilai negatif = mengurangi penghasilan (koreksi negatif → positif, pengembalian). */
  amount: number;
  days: number;
  hours: number;
  period: string | null;
  /** Bulan ke-n & persen upah untuk penyesuaian cuti melahirkan/sakit berkepanjangan, mis. "5–6" & "75%". */
  months?: string;
  percents?: string;
}

const detailRows = (v: unknown): ReducedPayDetail[] =>
  Array.isArray(v) ? v.filter((d): d is ReducedPayDetail => !!d && typeof d === "object" && typeof (d as ReducedPayDetail).month === "number") : [];

/** Baris slip "Potongan tidak masuk kerja (n hari)" dsb. Hanya baris yang bernilai. */
export function getUnpaidWageLines(row: UnpaidWageStoredRow): UnpaidWageLine[] {
  const n = (v: unknown) => Number(v) || 0;
  const lines: UnpaidWageLine[] = [];
  if (n(row.potongan_mangkir) !== 0) {
    lines.push({ kind: "mangkir", amount: -n(row.potongan_mangkir), days: n(row.hari_mangkir), hours: 0, period: null });
  }
  if (n(row.potongan_izin_tanpa_upah) !== 0) {
    lines.push({ kind: "izin_tanpa_upah", amount: -n(row.potongan_izin_tanpa_upah), days: n(row.hari_izin_tanpa_upah), hours: n(row.jam_izin_tanpa_upah), period: null });
  }
  if (n(row.koreksi_mangkir) !== 0) {
    lines.push({ kind: "koreksi_mangkir", amount: -n(row.koreksi_mangkir), days: n(row.hari_koreksi_mangkir), hours: 0, period: row.koreksi_mangkir_periode ?? null });
  }
  if (n(row.potongan_cuti_melahirkan) !== 0) {
    lines.push({ kind: "cuti_melahirkan", amount: -n(row.potongan_cuti_melahirkan), days: n(row.hari_cuti_melahirkan_75), hours: 0, period: null,
      ...describeReducedPay(detailRows(row.cuti_melahirkan_detail)) });
  }
  if (n(row.potongan_sakit_berkepanjangan) !== 0) {
    lines.push({ kind: "sakit_berkepanjangan", amount: -n(row.potongan_sakit_berkepanjangan), days: n(row.hari_sakit_berkepanjangan), hours: 0, period: null,
      ...describeReducedPay(detailRows(row.sakit_berkepanjangan_detail)) });
  }
  return lines;
}

const MONTHS_ID = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

/** "2027-01" → "Januari 2027". */
export function formatPayrollPeriodLabel(period: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})$/.exec(period ?? "");
  return m ? `${MONTHS_ID[Number(m[2]) - 1]} ${m[1]}` : period ?? "";
}

/** Label Bahasa Indonesia untuk slip PDF. */
export function unpaidWageLineLabel(line: UnpaidWageLine): string {
  if (line.kind === "cuti_melahirkan") return `Penyesuaian upah cuti melahirkan bulan ke-${line.months} (${line.percents})`;
  if (line.kind === "sakit_berkepanjangan") return `Penyesuaian upah sakit berkepanjangan (bulan ke-${line.months}, ${line.percents})`;
  if (line.kind === "mangkir") return `Potongan tidak masuk kerja (${line.days} hari)`;
  // Dibuat ringkas agar muat di kolom slip PDF.
  if (line.kind === "koreksi_mangkir") return `Koreksi mangkir periode ${formatPayrollPeriodLabel(line.period).slice(0, 3)} ${line.period?.slice(0, 4) ?? ""}`.trim();
  const parts = [line.days > 0 ? `${line.days} hari` : "", line.hours > 0 ? `${line.hours} jam` : ""].filter(Boolean).join(", ");
  return `Izin tanpa upah (${parts})`;
}
