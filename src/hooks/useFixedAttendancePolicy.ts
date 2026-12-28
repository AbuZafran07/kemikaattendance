import { useEffect, useState } from "react";
import { getPolicyParameter, loadPolicyEffectiveConfig } from "@/lib/policyParameterData";

export interface FixedAttendancePolicy {
  effectiveFrom: string;
  defaultAmount: number;
  excludedWorkTypes: string[];
}

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * Nominal default & pola kerja yang dikecualikan untuk Tunjangan Tetap Kehadiran, dibaca pada
 * tanggal yang lebih akhir antara hari ini dan tanggal mulai berlaku (profil berlaku ke depan).
 * null selama memuat atau bila parameter belum tersedia.
 */
export function useFixedAttendancePolicy(enabled = true): FixedAttendancePolicy | null {
  const [policy, setPolicy] = useState<FixedAttendancePolicy | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      try {
        const cfg = await loadPolicyEffectiveConfig();
        const today = todayIso();
        const date = today > cfg.pp2027_effective_from ? today : cfg.pp2027_effective_from;
        const [amount, excluded] = await Promise.all([
          getPolicyParameter<number>("allowance.fixed_attendance_default", date),
          getPolicyParameter<string[]>("allowance.fixed_attendance_excluded_work_types", date),
        ]);
        if (!cancelled) {
          setPolicy({
            effectiveFrom: cfg.pp2027_effective_from,
            defaultAmount: Number(amount) || 0,
            excludedWorkTypes: Array.isArray(excluded) ? excluded : [],
          });
        }
      } catch (e) {
        console.warn("Parameter tunjangan tetap kehadiran belum tersedia:", e);
      }
    })();
    return () => { cancelled = true; };
  }, [enabled]);
  return policy;
}
