// Pengambilan data untuk mangkir & izin tanpa upah (logika di absence.ts).
import { isAttendanceExempt } from "@/lib/employeeFilters";
import { supabase } from "@/integrations/supabase/client";
import type { Holiday } from "@/lib/holidays";
import { findAbsentDates, toWibDate, unpaidLeaveInPeriod, type DateRange, type UnpaidLeaveRequest } from "@/lib/absence";

export interface AbsenceEmployee {
  id: string;
  join_date?: string | null;
  resign_date?: string | null;
  departemen?: string | null;
}

export interface EmployeeAbsence {
  absentDates: string[];
  unpaid: { days: number; hours: number };
}

const PAGE = 1000;

export async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

/** Kemarin (WIB): hari ini belum selesai sehingga belum bisa dinilai mangkir. */
export function lastCountableDateWib(now = new Date()): string {
  const today = toWibDate(now.toISOString());
  const [y, m, d] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/**
 * Mangkir & hari/jam tanpa upah per karyawan dalam periode [periodStart, periodEnd].
 * Akun admin harus sudah dikecualikan oleh pemanggil.
 */
export async function loadPeriodAbsence(
  employees: readonly AbsenceEmployee[],
  periodStart: string,
  periodEnd: string,
  holidays: readonly Holiday[],
  lastCountableDate = lastCountableDateWib(),
): Promise<Map<string, EmployeeAbsence>> {
  const result = new Map<string, EmployeeAbsence>();
  if (employees.length === 0) return result;
  const ids = employees.map((e) => e.id);

  const [attendance, leaves, travels] = await Promise.all([
    fetchAll<{ user_id: string; check_in_time: string; status: string }>((from, to) =>
      supabase.from("attendance").select("user_id, check_in_time, status")
        .in("user_id", ids)
        .gte("check_in_time", `${periodStart}T00:00:00+07:00`)
        .lte("check_in_time", `${periodEnd}T23:59:59+07:00`)
        .order("check_in_time").range(from, to)),
    fetchAll<UnpaidLeaveRequest & { user_id: string }>((from, to) =>
      supabase.from("leave_requests").select("user_id, leave_type, start_date, end_date, unpaid_hours, unpaid_days")
        .in("user_id", ids).eq("status", "approved")
        .lte("start_date", periodEnd).gte("end_date", periodStart)
        .order("start_date").range(from, to) as unknown as PromiseLike<{ data: (UnpaidLeaveRequest & { user_id: string })[] | null; error: unknown }>),
    fetchAll<{ user_id: string; start_date: string; end_date: string }>((from, to) =>
      supabase.from("business_travel_requests").select("user_id, start_date, end_date")
        .in("user_id", ids).eq("status", "approved")
        .lte("start_date", periodEnd).gte("end_date", periodStart)
        .order("start_date").range(from, to)),
  ]);

  const attendanceByUser = new Map<string, Set<string>>();
  for (const a of attendance) {
    if (a.status === "tidak_hadir") continue;
    const set = attendanceByUser.get(a.user_id) ?? new Set<string>();
    set.add(toWibDate(a.check_in_time));
    attendanceByUser.set(a.user_id, set);
  }
  const coveredByUser = new Map<string, DateRange[]>();
  const leavesByUser = new Map<string, UnpaidLeaveRequest[]>();
  for (const r of [...leaves, ...travels]) {
    const list = coveredByUser.get(r.user_id) ?? [];
    list.push({ start: r.start_date, end: r.end_date });
    coveredByUser.set(r.user_id, list);
  }
  for (const l of leaves) {
    const list = leavesByUser.get(l.user_id) ?? [];
    list.push(l);
    leavesByUser.set(l.user_id, list);
  }

  for (const e of employees) {
    result.set(e.id, {
      absentDates: findAbsentDates({
        periodStart, periodEnd,
        joinDate: e.join_date, resignDate: e.resign_date,
        lastCountableDate, holidays,
        attendanceDates: attendanceByUser.get(e.id) ?? new Set(),
        covered: coveredByUser.get(e.id) ?? [],
        exempt: isAttendanceExempt(e.departemen ?? ""),
      }),
      unpaid: unpaidLeaveInPeriod(leavesByUser.get(e.id) ?? [], periodStart, periodEnd, holidays),
    });
  }
  return result;
}

export interface MangkirCorrection {
  /** Selisih hari mangkir (hitung ulang − tersimpan); negatif = pengembalian. */
  days: number;
  /** Periode yang dikoreksi, "YYYY-MM". */
  period: string;
  dailyDivisor: number;
}

/**
 * Koreksi mangkir periode sebelumnya yang sudah FINAL: hari mangkir dihitung ulang sekarang
 * lalu dibandingkan dengan payroll tersimpan. Payroll final tidak diubah; selisihnya dipotong
 * (atau dikembalikan) di periode berjalan. Hanya untuk periode yang memakai aturan PP 2027.
 */
export async function loadMangkirCorrections(args: {
  employees: readonly AbsenceEmployee[];
  previous: { month: number; year: number; start: string; end: string; rulesActive: boolean; dailyDivisor: number | null };
  holidays: readonly Holiday[];
}): Promise<Map<string, MangkirCorrection>> {
  const out = new Map<string, MangkirCorrection>();
  const { previous } = args;
  if (!previous.rulesActive || !previous.dailyDivisor) return out;
  const { data: period, error } = await supabase.from("payroll_periods").select("id, status")
    .eq("month", previous.month).eq("year", previous.year).maybeSingle();
  if (error) throw error;
  if (!period || period.status !== "finalized") return out;
  const { data: rows, error: rowsError } = await supabase.from("payroll")
    .select("user_id, hari_mangkir").eq("period_id", period.id);
  if (rowsError) throw rowsError;
  const stored = new Map((rows ?? []).map((r) => [r.user_id, Number(r.hari_mangkir) || 0]));
  const withRow = args.employees.filter((e) => stored.has(e.id));
  const recomputed = await loadPeriodAbsence(withRow, previous.start, previous.end, args.holidays);
  const label = `${previous.year}-${String(previous.month).padStart(2, "0")}`;
  for (const e of withRow) {
    const days = (recomputed.get(e.id)?.absentDates.length ?? 0) - (stored.get(e.id) ?? 0);
    if (days !== 0) out.set(e.id, { days, period: label, dailyDivisor: previous.dailyDivisor });
  }
  return out;
}
