import { supabase } from "@/integrations/supabase/client";

// Akses Supabase untuk hubungan kerja (logika di employmentRelation.ts).

/**
 * Komisaris (dan Direksi bila board.directors_get_employee_rights = Tidak) pada tanggal tsb, dari
 * public.get_non_worker_ids. Akun admin tidak termasuk (pakai getAdminUserIds). Hanya admin/HR.
 */
export async function loadNonWorkerIds(date?: string | null): Promise<Set<string>> {
  const { data, error } = await supabase.rpc("get_non_worker_ids", date ? { p_date: date } : {});
  if (error) throw error;
  return new Set(((data ?? []) as unknown[]).map((id) => String(id)));
}
