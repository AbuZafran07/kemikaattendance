import { supabase } from "@/integrations/supabase/client";
import { getAdminUserIds } from "@/lib/adminAccounts";
import { getFullMonthlyWage } from "@/lib/payrollPolicy";
import type { JabatanWageRow } from "@/lib/overtimeEligibility";

// Akses Supabase untuk aturan jabatan tanpa upah lembur. Logika murni di overtimeEligibility.ts.

/**
 * ID pengajuan lembur yang jabatannya (pada tanggal lembur) dikecualikan dan bukan kompensasi khusus —
 * ditampilkan ke HR sebagai "tinjau ulang". Gagal (mis. bukan admin/HR) → set kosong.
 */
export async function loadExemptOvertimeRequestIds(rows: ReadonlyArray<{ overtime_date: string }>): Promise<Set<string>> {
  if (rows.length === 0) return new Set();
  const dates = rows.map((r) => r.overtime_date).sort();
  const { data, error } = await supabase.rpc("get_overtime_exemptions", { p_from: dates[0], p_to: dates[dates.length - 1] });
  if (error || !data) return new Set();
  return new Set(data.filter((r) => r.exempt && !r.special_compensation).map((r) => r.request_id));
}

export interface JabatanWageData {
  /** Jabatan yang dipakai profil aktif (untuk pilihan parameter). */
  jabatanInUse: string[];
  /** Upah tetap per pekerja aktif (bukan admin, bukan Direksi/Komisaris) untuk cek PP 35/2021 Pasal 27. */
  rows: JabatanWageRow[];
}

export async function loadJabatanWageData(): Promise<JabatanWageData> {
  const [{ data, error }, adminIds] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, jabatan, employment_relation, basic_salary, tunjangan_jabatan, tunjangan_operasional, tunjangan_kehadiran_tetap")
      .eq("status", "Active"),
    getAdminUserIds(),
  ]);
  if (error) throw error;
  const profiles = data ?? [];
  return {
    jabatanInUse: [...new Set(profiles.map((p) => p.jabatan).filter((j): j is string => !!j))].sort(),
    rows: profiles
      .filter((p) => !adminIds.has(p.id) && (p.employment_relation ?? "pekerja") === "pekerja")
      .map((p) => ({
        jabatan: p.jabatan,
        fixedWage: getFullMonthlyWage({
          basic_salary: Number(p.basic_salary) || 0,
          tunjangan_jabatan: Number(p.tunjangan_jabatan) || 0,
          tunjangan_operasional: Number(p.tunjangan_operasional) || 0,
          tunjangan_kehadiran_tetap: Number(p.tunjangan_kehadiran_tetap) || 0,
        }, "basic_plus_fixed"),
      })),
  };
}
