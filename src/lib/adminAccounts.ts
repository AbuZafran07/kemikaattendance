import { supabase } from "@/integrations/supabase/client";

// Akun ber-role `admin` adalah akun super admin, bukan karyawan. Semua fitur baru
// (tunjangan, peringatan payroll, mangkir, denda, saldo cuti, grade/UMK, pesangon)
// wajib mengecualikannya lewat helper ini. Pasangan SQL: public.is_admin_account(uuid).

export async function getAdminUserIds(): Promise<Set<string>> {
  const { data, error } = await supabase.from("user_roles").select("user_id").eq("role", "admin");
  if (error) throw error;
  return new Set((data ?? []).map((r) => r.user_id));
}

export function excludeAdminAccounts<T>(rows: readonly T[], adminIds: ReadonlySet<string>, getId: (row: T) => string): T[] {
  return rows.filter((row) => !adminIds.has(getId(row)));
}
