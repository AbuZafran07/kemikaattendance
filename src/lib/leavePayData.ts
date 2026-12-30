// Pengambilan data episode cuti melahirkan untuk payroll (prompt 08 bagian B).
// Rumus ada di leavePaySchedule.ts.
import { supabase } from "@/integrations/supabase/client";
import { fetchAll } from "@/lib/absenceData";
import { addMonthsIso, maternityEpisodes, type MaternityRequest, type PayEpisode } from "@/lib/leavePaySchedule";

const groupBy = <T extends { user_id: string }>(rows: readonly T[]) => {
  const map = new Map<string, T[]>();
  for (const r of rows) map.set(r.user_id, [...(map.get(r.user_id) ?? []), r]);
  return map;
};

/**
 * Episode cuti melahirkan (disetujui) yang beririsan dengan periode, per karyawan.
 * Cuti dasar bisa dimulai jauh sebelum periode, jadi pengajuan diambil sejak 12 bulan sebelumnya.
 */
export async function loadMaternityEpisodes(
  userIds: readonly string[],
  periodStart: string,
  periodEnd: string,
): Promise<Map<string, PayEpisode[]>> {
  const out = new Map<string, PayEpisode[]>();
  if (userIds.length === 0) return out;
  const rows = await fetchAll<MaternityRequest>((from, to) =>
    supabase.from("leave_requests").select("id, user_id, start_date, end_date, maternity_parent_id")
      .in("user_id", userIds as string[]).eq("status", "approved").eq("leave_type", "cuti_melahirkan")
      .lte("start_date", periodEnd).gte("end_date", addMonthsIso(periodStart, -12))
      .order("start_date").range(from, to) as unknown as PromiseLike<{ data: MaternityRequest[] | null; error: unknown }>);
  for (const [userId, list] of groupBy(rows)) {
    const episodes = maternityEpisodes(list).filter((e) => e.ranges.some((r) => r.start <= periodEnd && r.end >= periodStart));
    if (episodes.length) out.set(userId, episodes);
  }
  return out;
}
