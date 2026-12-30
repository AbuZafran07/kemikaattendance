// Upah bertahap selama cuti panjang — prompt 08 bagian B (cuti melahirkan) & C (sakit berkepanjangan).
// Logika murni (tanpa Supabase). Persentase per bulan ke-n datang dari parameter
// leave.maternity_pay_schedule / leave.long_sick_pay_schedule (jenis nilai pay_schedule).
//
// Untuk setiap hari KERJA dalam periode payroll yang jatuh di bulan ke-n episode dengan persen < 100:
//   potongan = Σ round((100% − persen) × upah_tetap × hari ÷ divisor.daily_wage)   (per kelompok bulan ke-n)
// Potongan mengurangi bruto (sama seperti mangkir). BPJS tetap dari upah tetap penuh.
// Contoh: upah tetap 6.300.000, 14 hari kerja di bulan ke-5 (75%), pembagi 21
//   → round(25% × 6.300.000 × 14 ÷ 21) = 1.050.000.

import { addWorkingDays, listWorkingDates, type Holiday } from "./holidays";
import type { DateRange } from "./absence";
import type { PayScheduleTier } from "./policyParameters";

export function parsePaySchedule(value: unknown): PayScheduleTier[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((r): r is PayScheduleTier =>
      !!r && typeof r === "object" && typeof (r as PayScheduleTier).from_month === "number"
      && typeof (r as PayScheduleTier).percent === "number")
    .map((r) => ({ from_month: r.from_month, to_month: typeof r.to_month === "number" ? r.to_month : null, percent: r.percent }))
    .sort((a, b) => a.from_month - b.from_month);
}

const ymd = (d: string) => d.split("-").map(Number) as [number, number, number];

/** Tanggal + n bulan kalender (tanggal akhir bulan dipotong, sama dengan SQL make_interval). */
export function addMonthsIso(date: string, months: number): string {
  const [y, m, d] = ymd(date);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, lastDay));
  return first.toISOString().slice(0, 10);
}

/** Bulan ke-n (1-based) sejak tanggal mulai: bulan ke-1 = [mulai, mulai + 1 bulan). */
export function monthNumberSince(start: string, date: string): number {
  if (date < start) return 0;
  const [sy, sm] = ymd(start);
  const [dy, dm] = ymd(date);
  let n = (dy - sy) * 12 + (dm - sm);
  if (addMonthsIso(start, n) > date) n -= 1;
  return n + 1;
}

/** Persentase upah untuk bulan ke-n; 100 bila tidak ada baris yang cocok. */
export function percentForMonth(tiers: readonly PayScheduleTier[], month: number): number {
  const tier = tiers.find((t) => t.from_month <= month && (t.to_month == null || month <= t.to_month));
  return tier ? tier.percent : 100;
}

export interface PayEpisode {
  /** Tanggal mulai episode (bulan ke-1). */
  start: string;
  /** Hari-hari cuti/sakit episode (pengajuan yang disetujui). */
  ranges: readonly DateRange[];
}

export interface ReducedPayDetail {
  month: number;
  percent: number;
  days: number;
  amount: number;
}

export interface ReducedPayResult {
  /** Hari kerja dalam periode yang dibayar kurang dari 100%. */
  days: number;
  amount: number;
  detail: ReducedPayDetail[];
}

export interface ReducedPayInput {
  episodes: readonly PayEpisode[];
  periodStart: string;
  periodEnd: string;
  holidays: readonly Pick<Holiday, "date">[];
  tiers: readonly PayScheduleTier[];
  /** Upah tetap PENUH sebulan (gaji pokok + tunjangan tetap). */
  fullFixedWage: number;
  dailyDivisor: number;
}

export function computeReducedPay(i: ReducedPayInput): ReducedPayResult {
  if (!(i.dailyDivisor > 0)) throw new Error("Pembagi upah harus lebih dari 0");
  const byMonth = new Map<number, { percent: number; days: number }>();
  const seen = new Set<string>();
  for (const ep of i.episodes) {
    for (const r of ep.ranges) {
      const from = r.start > i.periodStart ? r.start : i.periodStart;
      const to = r.end < i.periodEnd ? r.end : i.periodEnd;
      for (const d of listWorkingDates(from, to, i.holidays)) {
        if (seen.has(d)) continue;
        seen.add(d);
        const month = monthNumberSince(ep.start, d);
        const percent = percentForMonth(i.tiers, month);
        if (percent >= 100) continue;
        const row = byMonth.get(month) ?? { percent, days: 0 };
        row.days += 1;
        byMonth.set(month, row);
      }
    }
  }
  const wage = Math.max(0, Number(i.fullFixedWage) || 0);
  const detail = [...byMonth.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([month, r]) => ({
      month,
      percent: r.percent,
      days: r.days,
      amount: Math.round(((100 - r.percent) / 100) * wage * r.days / i.dailyDivisor),
    }));
  return {
    days: detail.reduce((s, d) => s + d.days, 0),
    amount: detail.reduce((s, d) => s + d.amount, 0),
    detail,
  };
}

/** Potongan tidak boleh melebihi sisa upah tetap yang dibayar (setelah mangkir/izin tanpa upah). */
export function capReducedPay(amount: number, room: number): number {
  return Math.min(Math.max(0, amount), Math.max(0, room));
}

export interface MaternityRequest {
  id: string;
  user_id: string;
  start_date: string;
  end_date: string;
  maternity_parent_id?: string | null;
}

/** Episode cuti melahirkan: cuti dasar + perpanjangannya; bulan ke-n dihitung dari mulai cuti dasar. */
export function maternityEpisodes(requests: readonly MaternityRequest[]): PayEpisode[] {
  const bases = requests.filter((r) => !r.maternity_parent_id);
  return bases.map((b) => ({
    start: b.start_date,
    ranges: [b, ...requests.filter((r) => r.maternity_parent_id === b.id)].map((r) => ({ start: r.start_date, end: r.end_date })),
  }));
}

/** Ringkasan bulan & persen untuk label slip, mis. { months: "5–6", percents: "75%" }. */
export function describeReducedPay(detail: readonly Pick<ReducedPayDetail, "month" | "percent">[]): { months: string; percents: string } {
  if (detail.length === 0) return { months: "", percents: "" };
  const months = detail.map((d) => d.month);
  const min = Math.min(...months);
  const max = Math.max(...months);
  const percents = [...new Set(detail.map((d) => d.percent))].map((p) => `${p}%`).join("/");
  return { months: min === max ? String(min) : `${min}–${max}`, percents };
}

export interface LongSickRequest {
  user_id: string;
  start_date: string;
  end_date: string;
}

/**
 * Episode sakit berkepanjangan: pengajuan sakit bertanda yang bersambung (berikutnya mulai paling lambat
 * hari kerja pertama setelah pengajuan sebelumnya berakhir) digabung; bulan ke-n dari tanggal mulai pertama.
 */
export function longSickEpisodes(requests: readonly LongSickRequest[], holidays: readonly Pick<Holiday, "date">[]): PayEpisode[] {
  const sorted = [...requests].sort((a, b) => a.start_date.localeCompare(b.start_date));
  const episodes: { start: string; ranges: DateRange[]; lastEnd: string }[] = [];
  for (const r of sorted) {
    const cur = episodes[episodes.length - 1];
    if (cur && r.start_date <= addWorkingDays(cur.lastEnd, 1, holidays)) {
      cur.ranges.push({ start: r.start_date, end: r.end_date });
      if (r.end_date > cur.lastEnd) cur.lastEnd = r.end_date;
    } else {
      episodes.push({ start: r.start_date, ranges: [{ start: r.start_date, end: r.end_date }], lastEnd: r.end_date });
    }
  }
  return episodes.map(({ start, ranges }) => ({ start, ranges }));
}

const episodeEnd = (e: PayEpisode) => e.ranges.reduce((m, r) => (r.end > m ? r.end : m), e.start);

export interface LongSickStatus {
  start: string;
  lastEnd: string;
  /** Bulan ke-n episode pada hari ini (atau pada akhir episode bila sudah lewat). */
  month: number;
  percent: number;
  /** Bulan ke-n saat persentase terakhir (terbuka) mulai berlaku dikurangi 1 — dasar PHK sakit berkepanjangan (12). */
  thresholdMonth: number | null;
  level: "normal" | "approaching" | "exceeded";
}

/**
 * Status episode untuk dashboard HR. Episode dianggap aktif bila hari kerja pertama setelah akhir episode
 * belum lewat (sakit masih bisa bersambung). Ambang = bulan sebelum baris persentase terbuka (13+ → 12):
 * "approaching" pada 1 bulan terakhir sebelum ambang, "exceeded" bila sudah melewati ambang.
 */
export function longSickStatus(
  episode: PayEpisode,
  today: string,
  tiers: readonly PayScheduleTier[],
  holidays: readonly Pick<Holiday, "date">[],
): LongSickStatus | null {
  const lastEnd = episodeEnd(episode);
  if (addWorkingDays(lastEnd, 1, holidays) < today) return null;
  const asOf = today < lastEnd ? today : lastEnd;
  const month = monthNumberSince(episode.start, asOf < episode.start ? episode.start : asOf);
  const open = tiers.find((t) => t.to_month == null);
  const thresholdMonth = open ? open.from_month - 1 : null;
  const level = thresholdMonth == null ? "normal"
    : month > thresholdMonth ? "exceeded"
    : month >= thresholdMonth - 1 ? "approaching" : "normal";
  return { start: episode.start, lastEnd, month, percent: percentForMonth(tiers, month), thresholdMonth, level };
}
