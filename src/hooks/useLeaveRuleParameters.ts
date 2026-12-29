import { useEffect, useState } from "react";
import { getPolicyParameter, loadPolicyEffectiveConfig } from "@/lib/policyParameterData";

export interface LeaveRuleParameters {
  annualQuota: number;
  firstEntitlementMonths: number;
  noticeDays: number;
  sickWithoutLetterMaxDays: number;
  sickWithoutLetterTimes: number;
  unpaidLeaveQuotaDays: number;
}

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * Aturan cuti tahunan dari parameter kebijakan (leave.*), dibaca pada tanggal yang lebih akhir
 * antara hari ini dan tanggal mulai PP 2027. null bila parameter belum tersedia (sebelum 0027).
 */
export function useLeaveRuleParameters(): LeaveRuleParameters | null {
  const [rules, setRules] = useState<LeaveRuleParameters | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cfg = await loadPolicyEffectiveConfig();
        const today = todayIso();
        const date = today > cfg.pp2027_effective_from ? today : cfg.pp2027_effective_from;
        const [quota, months, notice, sickDays, sickTimes, unpaidQuota] = await Promise.all([
          getPolicyParameter<number>("leave.annual_quota", date),
          getPolicyParameter<number>("leave.first_entitlement_months", date),
          getPolicyParameter<number>("leave.request_notice_days", date),
          getPolicyParameter<number>("leave.sick_without_letter_max_days", date),
          getPolicyParameter<number>("leave.sick_without_letter_times", date),
          getPolicyParameter<number>("leave.unpaid_leave_quota_days", date),
        ]);
        if (cancelled || quota == null || months == null || notice == null) return;
        setRules({
          annualQuota: Number(quota), firstEntitlementMonths: Number(months), noticeDays: Number(notice),
          sickWithoutLetterMaxDays: Number(sickDays) || 0, sickWithoutLetterTimes: Number(sickTimes) || 0,
          unpaidLeaveQuotaDays: Number(unpaidQuota) || 0,
        });
      } catch (e) {
        console.warn("Parameter cuti belum tersedia:", e);
      }
    })();
    return () => { cancelled = true; };
  }, []);
  return rules;
}
