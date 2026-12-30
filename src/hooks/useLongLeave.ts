import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { currentLongLeave, isLongLeaveUsable, longLeaveRemaining, type LongLeaveEntitlement } from "@/lib/longLeave";

export interface LongLeaveSummary {
  entitlement: LongLeaveEntitlement | null;
  pendingDays: number;
  remaining: number;
  usableToday: boolean;
  /** Tanggal mulai pengajuan istirahat panjang lain (menunggu/disetujui), untuk konfirmasi gugurnya cuti tahunan. */
  otherStartDates: string[];
}

const todayWib = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

/** Hak istirahat panjang milik pengguna yang login (RLS: hanya baris miliknya). */
export function useLongLeave(userId: string | undefined, refreshKey = 0): LongLeaveSummary | null {
  const [summary, setSummary] = useState<LongLeaveSummary | null>(null);
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    (async () => {
      const [{ data: rows, error }, { data: requests }] = await Promise.all([
        supabase.from("long_leave_entitlements")
          .select("id, cycle_no, eligible_date, expires_date, days_total, days_used, status, annual_leave_forfeited_year")
          .eq("user_id", userId),
        supabase.from("leave_requests")
          .select("start_date, total_days, status, long_leave_entitlement_id")
          .eq("user_id", userId).eq("leave_type", "istirahat_panjang").in("status", ["pending", "approved"]),
      ]);
      if (cancelled) return;
      if (error) { setSummary(null); return; }
      const today = todayWib();
      const ent = currentLongLeave((rows ?? []) as LongLeaveEntitlement[], today);
      const pendingDays = (requests ?? [])
        .filter((r) => r.status === "pending" && r.long_leave_entitlement_id === ent?.id)
        .reduce((s, r) => s + (Number(r.total_days) || 0), 0);
      setSummary({
        entitlement: ent,
        pendingDays,
        remaining: ent ? longLeaveRemaining(ent, pendingDays) : 0,
        // Bisa diajukan bila hak aktif/ditunda, masih bersisa, dan batas waktunya belum lewat.
        usableToday: !!ent && longLeaveRemaining(ent, pendingDays) > 0
          && isLongLeaveUsable(ent, ent.eligible_date > today ? ent.eligible_date : today),
        otherStartDates: (requests ?? []).map((r) => r.start_date),
      });
    })();
    return () => { cancelled = true; };
  }, [userId, refreshKey]);
  return summary;
}
