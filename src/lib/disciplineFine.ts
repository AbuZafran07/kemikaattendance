// Denda disiplin bertingkat — prompt 07/07 bagian L (Peraturan Perusahaan Pasal 8).
// Logika murni (tanpa Supabase). Semua angka (tingkat denda, batas per periode, batas total
// potongan) datang dari parameter fine.* dan hanya berlaku bila fine.enabled = true pada tanggal
// akhir periode payroll. Default nonaktif.

import type { FineTier } from "@/lib/policyParameters";
import type { DateRange } from "@/lib/absence";

export type FineEventType = "telat" | "tidak_absen_pulang" | "pulang_cepat";
/** Alasan kejadian tidak dihitung denda (tetap tercatat untuk riwayat/SP). */
export type FineExclusion = "alasan_disetujui" | "darurat" | "alasan_menunggu" | "diizinkan";

export interface FineEvent {
  date: string;
  type: FineEventType;
  counted: boolean;
  excluded?: FineExclusion;
}

export interface FineAttendanceRow {
  id: string;
  /** Tanggal WIB check-in (YYYY-MM-DD). */
  date: string;
  late_minutes: number | null;
  status: string;
  check_out_time: string | null;
}

export interface FineLateReason {
  status: string; // pending | approved | rejected
  category?: string | null; // biasa | darurat
  attachment_url?: string | null;
}

export interface FineEventInput {
  attendance: readonly FineAttendanceRow[];
  lateReasons: ReadonlyMap<string, FineLateReason>;
  /** Pengajuan lupa absen yang disetujui (menutup tidak absen pulang). */
  forgotCovered: readonly DateRange[];
  /** Izin/cuti/sakit/dinas yang disetujui (menutup pulang cepat). */
  permitCovered: readonly DateRange[];
  /** Tanggal terakhir yang boleh dinilai (kemarin WIB). */
  lastCountableDate: string;
  /** Direksi/Komisaris: tidak wajib absen, tidak ada denda. */
  exempt?: boolean;
}

const TYPE_ORDER: Record<FineEventType, number> = { telat: 0, pulang_cepat: 1, tidak_absen_pulang: 2 };
const inRanges = (ranges: readonly DateRange[], d: string) => ranges.some((r) => r.start <= d && d <= r.end);

/**
 * Kejadian disiplin dalam periode, urut tanggal:
 * - telat (late_minutes > 0, setelah toleransi) tanpa alasan yang disetujui HR/admin;
 *   alasan kategori darurat + lampiran yang disetujui dicatat sebagai "darurat";
 *   alasan yang masih menunggu keputusan tidak dihitung (muncul di pratinjau);
 * - tidak absen pulang tanpa pengajuan lupa absen yang disetujui;
 * - pulang cepat tanpa izin/cuti/dinas yang disetujui pada tanggal itu.
 * Hari tanpa absen masuk sama sekali sudah dipotong sebagai mangkir dan tidak didenda lagi.
 */
export function findFineEvents(input: FineEventInput): FineEvent[] {
  if (input.exempt) return [];
  const events: FineEvent[] = [];
  for (const a of input.attendance) {
    if (a.date > input.lastCountableDate) continue;
    if ((Number(a.late_minutes) || 0) > 0) {
      const reason = input.lateReasons.get(a.id);
      if (reason?.status === "approved") {
        const emergency = reason.category === "darurat" && !!reason.attachment_url;
        events.push({ date: a.date, type: "telat", counted: false, excluded: emergency ? "darurat" : "alasan_disetujui" });
      } else if (reason?.status === "pending") {
        events.push({ date: a.date, type: "telat", counted: false, excluded: "alasan_menunggu" });
      } else {
        events.push({ date: a.date, type: "telat", counted: true });
      }
    }
    if (!a.check_out_time) {
      const ok = inRanges(input.forgotCovered, a.date);
      events.push({ date: a.date, type: "tidak_absen_pulang", counted: !ok, ...(ok ? { excluded: "diizinkan" as const } : {}) });
    } else if (a.status === "pulang_cepat") {
      const ok = inRanges(input.permitCovered, a.date);
      events.push({ date: a.date, type: "pulang_cepat", counted: !ok, ...(ok ? { excluded: "diizinkan" as const } : {}) });
    }
  }
  return events.sort((x, y) => x.date.localeCompare(y.date) || TYPE_ORDER[x.type] - TYPE_ORDER[y.type]);
}

/** Nominal untuk kejadian ke-n: tingkat dengan from_occurrence terbesar yang ≤ n. */
export function tierAmount(tiers: readonly FineTier[], occurrence: number): number {
  let amount = 0;
  for (const t of [...tiers].sort((a, b) => a.from_occurrence - b.from_occurrence)) {
    if (t.from_occurrence <= occurrence) amount = t.amount;
  }
  return amount;
}

export interface FineDetailEntry extends FineEvent {
  /** Urutan kejadian yang dihitung (1, 2, …); null bila tidak dihitung. */
  occurrence: number | null;
  /** Nominal sesuai tingkat sebelum batas per periode. */
  tier_amount: number;
  /** Nominal yang benar-benar dikenakan (setelah batas per periode). */
  amount: number;
}

export interface FineComputation {
  detail: FineDetailEntry[];
  /** Jumlah kejadian yang dihitung (termasuk yang melewati batas, tetap dihitung untuk SP). */
  count: number;
  total: number;
}

/** Denda per periode: tingkat menurut urutan kejadian, total dibatasi maxPerPeriod (null = tanpa batas). */
export function computeFine(events: readonly FineEvent[], tiers: readonly FineTier[], maxPerPeriod: number | null): FineComputation {
  let occurrence = 0;
  let total = 0;
  const detail = events.map((e): FineDetailEntry => {
    if (!e.counted) return { ...e, occurrence: null, tier_amount: 0, amount: 0 };
    occurrence += 1;
    const tier = tierAmount(tiers, occurrence);
    const room = maxPerPeriod == null ? tier : Math.max(0, maxPerPeriod - total);
    const amount = Math.min(tier, room);
    total += amount;
    return { ...e, occurrence, tier_amount: tier, amount };
  });
  return { detail, count: occurrence, total };
}

export interface DeductionCapInput {
  fine: number;
  /** Upah yang dibayarkan periode ini (upah tetap & tidak tetap yang dibayar + lembur − upah tidak dibayar). */
  paidWage: number;
  loanDeduction: number;
  otherDeduction: number;
  /** fine.max_total_deduction_percent (mis. 50). */
  maxPercent: number;
}

/**
 * Total potongan (denda + pinjaman + potongan lain/ganti rugi) ≤ maxPercent% upah yang dibayarkan.
 * Bila lewat, sisa denda tidak dipotong (pinjaman & potongan lain tidak diubah).
 */
export function applyDeductionCap(i: DeductionCapInput): { applied: number; skipped: number } {
  const limit = Math.max(0, (Math.max(0, i.paidWage) * i.maxPercent) / 100);
  const room = Math.max(0, limit - (Number(i.loanDeduction) || 0) - (Number(i.otherDeduction) || 0));
  const applied = Math.round(Math.min(Math.max(0, i.fine), room));
  return { applied, skipped: Math.max(0, Math.round(i.fine) - applied) };
}

/** Kurangi nominal per kejadian dari belakang bila denda terpotong batas 50%, agar detail = total. */
export function trimDetailToTotal(detail: readonly FineDetailEntry[], total: number): FineDetailEntry[] {
  let excess = detail.reduce((s, d) => s + d.amount, 0) - total;
  const out = detail.map((d) => ({ ...d }));
  for (let i = out.length - 1; i >= 0 && excess > 0; i -= 1) {
    const cut = Math.min(out[i].amount, excess);
    out[i].amount -= cut;
    excess -= cut;
  }
  return out;
}

export interface FineSlipFields {
  denda_disiplin?: number | null;
  denda_disiplin_detail?: unknown;
  pengembalian_denda?: number | null;
}

/** Ambil kolom denda dari baris payroll tersimpan (0 untuk payroll sebelum fitur denda). */
export function pickFineFields(row: FineSlipFields): Required<FineSlipFields> {
  return {
    denda_disiplin: Number(row.denda_disiplin) || 0,
    denda_disiplin_detail: Array.isArray(row.denda_disiplin_detail) ? row.denda_disiplin_detail : [],
    pengembalian_denda: Number(row.pengembalian_denda) || 0,
  };
}

/** Baris slip: "Denda disiplin (n kejadian)" & pengembalian denda. Kosong bila tidak ada denda. */
export function getFineSlipLines(row: FineSlipFields): { deduction: { label: string; amount: number } | null; refund: { label: string; amount: number } | null } {
  const f = pickFineFields(row);
  const count = (f.denda_disiplin_detail as Array<{ occurrence?: number | null }>).filter((d) => d && d.occurrence != null).length;
  return {
    deduction: f.denda_disiplin > 0 || count > 0 ? { label: `Denda Disiplin (${count} kejadian)`, amount: f.denda_disiplin as number } : null,
    refund: (f.pengembalian_denda as number) > 0 ? { label: "Pengembalian Denda Disiplin", amount: f.pengembalian_denda as number } : null,
  };
}
