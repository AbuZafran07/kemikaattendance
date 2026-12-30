// Hubungan kerja (prompt 09 bagian B). Pasangan SQL: profiles.employment_relation, public.is_commissioner(uuid),
// public.is_non_worker(uuid, date) (0047).
// Komisaris adalah organ perseroan, bukan pekerja: tidak berhak atas hak normatif pekerja UU 27/2026
// (istirahat panjang, cuti tahunan otomatis, mangkir/denda/SP, cadangan pesangon, pesangon otomatis,
// kompensasi PKWT, peringatan UMK/grade). Direksi mengikuti parameter board.directors_get_employee_rights.

export const EMPLOYMENT_RELATIONS = ["pekerja", "direksi", "komisaris"] as const;
export type EmploymentRelation = (typeof EMPLOYMENT_RELATIONS)[number];

export interface EmploymentRelationProfile {
  employment_relation?: string | null;
  jabatan?: string | null;
  departemen?: string | null;
}

const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

/** Kolom employment_relation bila ada; bila belum dimuat, diturunkan dari jabatan/departemen (sama dengan isian awal 0047). */
export function employmentRelationOf(p: EmploymentRelationProfile | null | undefined): EmploymentRelation {
  const rel = norm(p?.employment_relation);
  if ((EMPLOYMENT_RELATIONS as readonly string[]).includes(rel)) return rel as EmploymentRelation;
  const jabatan = norm(p?.jabatan);
  const departemen = norm(p?.departemen);
  if (jabatan.startsWith("komisaris") || departemen === "komisaris") return "komisaris";
  if (["ceo", "direktur", "direktur utama"].includes(jabatan) || ["bod", "direksi"].includes(departemen)) return "direksi";
  return "pekerja";
}

export function isBoardOfCommissioner(p: EmploymentRelationProfile | null | undefined): boolean {
  return employmentRelationOf(p) === "komisaris";
}

/** Berhak atas hak normatif pekerja? Komisaris tidak; Direksi bila board.directors_get_employee_rights = Ya. */
export function hasEmployeeRights(p: EmploymentRelationProfile | null | undefined, directorsGetEmployeeRights = true): boolean {
  const rel = employmentRelationOf(p);
  return rel === "pekerja" || (rel === "direksi" && directorsGetEmployeeRights);
}
