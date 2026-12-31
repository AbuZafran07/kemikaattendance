import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { getPolicyParameter } from "@/lib/policyParameterData";
import { todayWib } from "@/lib/contractPolicyData";
import type { LeaveEligibilityContext } from "@/lib/leaveEligibility";

// Data untuk getAllowedLeaveTypes (prompt 10): parameter hak cuti, saldo cuti tahun tanggal mulai
// (atau tahun berjalan), dan status bukan pekerja. Jenis lain (izin tanpa upah, istirahat panjang,
// izin khusus) dilengkapi pemanggil karena datanya sudah dimuat di halaman.

export type LeaveEligibilityBase = Pick<
  LeaveEligibilityContext,
  "joinDate" | "today" | "startDate" | "gender" | "nonWorker" | "firstEntitlementMonths" | "annualRemaining" | "annualYear" | "generalPermissionDisabledFrom"
>;

interface ProfileLike {
  id?: string;
  join_date?: string | null;
  gender?: string | null;
}

export function useLeaveEligibilityBase(profile: ProfileLike | null | undefined, startDate?: string | null): LeaveEligibilityBase | null {
  const [params, setParams] = useState<{ months: number | null; disabledFrom: string | null; nonWorker: boolean } | null>(null);
  const [annualRemaining, setAnnualRemaining] = useState<number | null>(null);
  const today = todayWib();
  const year = Number((startDate && startDate > today ? startDate : today).slice(0, 4));
  const userId = profile?.id;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    Promise.all([
      getPolicyParameter<number>("leave.first_entitlement_months", today).catch(() => null),
      getPolicyParameter<string>("leave.general_permission_disabled_from", today).catch(() => null),
      supabase.rpc("is_non_worker", { p_user_id: userId }).then(({ data }) => data === true, () => false),
    ]).then(([months, disabledFrom, nonWorker]) => {
      if (cancelled) return;
      setParams({
        months: typeof months === "number" ? months : null,
        disabledFrom: typeof disabledFrom === "string" ? disabledFrom : null,
        nonWorker,
      });
    });
    return () => { cancelled = true; };
  }, [userId, today]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    supabase.from("leave_balances").select("quota, used, adjustment, expired").eq("user_id", userId).eq("year", year).maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error || !data) { setAnnualRemaining(null); return; }
        setAnnualRemaining(data.expired ? 0 : Math.max(0, data.quota + data.adjustment - data.used));
      });
    return () => { cancelled = true; };
  }, [userId, year]);

  if (!profile || !params) return null;
  return {
    joinDate: profile.join_date ?? null, today, startDate: startDate ?? null, gender: profile.gender ?? null,
    nonWorker: params.nonWorker, firstEntitlementMonths: params.months, annualRemaining, annualYear: year,
    generalPermissionDisabledFrom: params.disabledFrom,
  };
}
