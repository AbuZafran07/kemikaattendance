// Pola kerja karyawan (profiles.work_type). Nilai resmi sejak migrasi 0028:
//   wfo    = wajib di kantor (geofence berlaku)
//   hybrid = tidak wajib ke kantor; ke kantor/pelanggan bila ditugaskan.
//            Tetap wajib absen setiap hari kerja, geofence dilonggarkan, tetap kena mangkir & SP.
// 'wfa' adalah nilai lama untuk hybrid; masih dikenali agar aman selama migrasi belum dijalankan.

export const WORK_TYPES = ["wfo", "hybrid"] as const;
export type WorkType = (typeof WORK_TYPES)[number];

export function normalizeWorkType(value: string | null | undefined): WorkType {
  const v = (value ?? "").trim().toLowerCase();
  return v === "hybrid" || v === "wfa" ? "hybrid" : "wfo";
}

export function isHybridWorkType(value: string | null | undefined): boolean {
  return normalizeWorkType(value) === "hybrid";
}

export function workTypeLabel(value: string | null | undefined): "WFO" | "Hybrid" {
  return isHybridWorkType(value) ? "Hybrid" : "WFO";
}
