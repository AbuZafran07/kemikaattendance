import { supabase } from "@/integrations/supabase/client";
import { fetchAll } from "@/lib/absenceData";
import { toWibDate, type DateRange } from "@/lib/absence";
import { isAttendanceExempt } from "@/lib/employeeFilters";
import type { FineTier } from "@/lib/policyParameters";
import { findFineEvents, type FineAttendanceRow, type FineEvent, type FineLateReason } from "@/lib/disciplineFine";

// Akses Supabase untuk denda disiplin. Logika ada di disciplineFine.ts.

export interface FineSettings {
  enabled: boolean;
  tiers: FineTier[];
  maxPerPeriod: number | null;
  maxDeductionPercent: number | null;
}

/** Nilai parameter fine.* (versi pada tanggal akhir periode) → pengaturan denda. */
export function fineSettingsFromValues(v: { enabled: unknown; tiers: unknown; maxPerPeriod: unknown; maxPercent: unknown }): FineSettings {
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
  const tiers = Array.isArray(v.tiers)
    ? v.tiers.filter((t): t is FineTier => !!t && typeof t.from_occurrence === "number" && typeof t.amount === "number")
    : [];
  return { enabled: v.enabled === true, tiers, maxPerPeriod: num(v.maxPerPeriod), maxDeductionPercent: num(v.maxPercent) };
}

export interface FineEmployee {
  id: string;
  departemen?: string | null;
}

/** Kejadian disiplin per karyawan dalam periode. Akun admin harus sudah dikecualikan oleh pemanggil. */
export async function loadPeriodFineEvents(
  employees: readonly FineEmployee[],
  periodStart: string,
  periodEnd: string,
  lastCountableDate: string,
): Promise<Map<string, FineEvent[]>> {
  const out = new Map<string, FineEvent[]>();
  if (employees.length === 0) return out;
  const ids = employees.map((e) => e.id);

  const [attendance, leaves, travels] = await Promise.all([
    fetchAll<{ id: string; user_id: string; check_in_time: string; late_minutes: number | null; status: string; check_out_time: string | null }>((from, to) =>
      supabase.from("attendance").select("id, user_id, check_in_time, late_minutes, status, check_out_time")
        .in("user_id", ids)
        .gte("check_in_time", `${periodStart}T00:00:00+07:00`)
        .lte("check_in_time", `${periodEnd}T23:59:59+07:00`)
        .order("check_in_time").range(from, to)),
    fetchAll<{ user_id: string; leave_type: string; start_date: string; end_date: string }>((from, to) =>
      supabase.from("leave_requests").select("user_id, leave_type, start_date, end_date")
        .in("user_id", ids).eq("status", "approved")
        .lte("start_date", periodEnd).gte("end_date", periodStart)
        .order("start_date").range(from, to)),
    fetchAll<{ user_id: string; start_date: string; end_date: string }>((from, to) =>
      supabase.from("business_travel_requests").select("user_id, start_date, end_date")
        .in("user_id", ids).eq("status", "approved")
        .lte("start_date", periodEnd).gte("end_date", periodStart)
        .order("start_date").range(from, to)),
  ]);

  const lateIds = attendance.filter((a) => (Number(a.late_minutes) || 0) > 0).map((a) => a.id);
  const reasons = new Map<string, FineLateReason>();
  for (let i = 0; i < lateIds.length; i += 200) {
    const { data, error } = await supabase.from("late_reasons")
      .select("attendance_id, status, category, attachment_url")
      .in("attendance_id", lateIds.slice(i, i + 200));
    if (error) throw error;
    for (const r of data ?? []) reasons.set(r.attendance_id, r);
  }

  const group = <T extends { user_id: string }>(rows: readonly T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) m.set(r.user_id, [...(m.get(r.user_id) ?? []), r]);
    return m;
  };
  const attendanceBy = group(attendance);
  const leavesBy = group(leaves);
  const travelsBy = group(travels);
  const range = (r: { start_date: string; end_date: string }): DateRange => ({ start: r.start_date, end: r.end_date });

  for (const e of employees) {
    const rows: FineAttendanceRow[] = (attendanceBy.get(e.id) ?? []).map((a) => ({
      id: a.id, date: toWibDate(a.check_in_time), late_minutes: a.late_minutes, status: a.status, check_out_time: a.check_out_time,
    }));
    const empLeaves = leavesBy.get(e.id) ?? [];
    out.set(e.id, findFineEvents({
      attendance: rows,
      lateReasons: reasons,
      forgotCovered: empLeaves.filter((l) => l.leave_type === "lupa_absen").map(range),
      permitCovered: [...empLeaves.filter((l) => l.leave_type !== "lupa_absen"), ...(travelsBy.get(e.id) ?? [])].map(range),
      lastCountableDate,
      exempt: isAttendanceExempt(e.departemen ?? ""),
    }));
  }
  return out;
}

/** Pengembalian denda dari keberatan yang disetujui dan belum dibayarkan (atau sudah ditautkan ke periode ini). */
export async function loadPendingFineRefunds(periodId: string, userIds: readonly string[]): Promise<Map<string, { amount: number; ids: string[] }>> {
  const out = new Map<string, { amount: number; ids: string[] }>();
  if (userIds.length === 0) return out;
  const { data, error } = await supabase.from("fine_objections")
    .select("id, user_id, amount, refund_period_id")
    .eq("status", "approved")
    .or(`refund_period_id.is.null,refund_period_id.eq.${periodId}`)
    .in("user_id", [...userIds]);
  if (error) throw error;
  for (const o of data ?? []) {
    const cur = out.get(o.user_id) ?? { amount: 0, ids: [] };
    cur.amount += Number(o.amount) || 0;
    cur.ids.push(o.id);
    out.set(o.user_id, cur);
  }
  return out;
}

export async function linkFineRefunds(periodId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const { error } = await supabase.from("fine_objections").update({ refund_period_id: periodId }).in("id", [...ids]);
  if (error) throw error;
}
