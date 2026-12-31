// Pilihan pengajuan cuti/izin sesuai hak karyawan (prompt 10). Satu sumber kebenaran untuk dropdown
// pengajuan & edit. Pasangan server: trigger validate_leave_type_eligibility (0048).
//   PP Kemika 2027–2029 Pasal 11: cuti tahunan timbul setelah leave.first_entitlement_months bulan bekerja.
//   Pasal 15: izin berupah hanya untuk keperluan di special_leave_types (izin khusus).
//   Pasal 16 ayat 2: keperluan pribadi lain memakai cuti tahunan atau izin tanpa upah.
// Izin umum berbayar ("izin") tidak berlaku untuk tanggal mulai ≥ leave.general_permission_disabled_from.

import { addMonthsIso } from "@/lib/contractExtension";

export const EMPLOYEE_LEAVE_TYPES = [
  "cuti_tahunan", "izin", "izin_khusus", "sakit", "izin_tanpa_upah", "lupa_absen", "istirahat_panjang",
  "cuti_melahirkan", "istirahat_keguguran", "istirahat_haid",
] as const;
export type EmployeeLeaveType = (typeof EMPLOYEE_LEAVE_TYPES)[number];
const WOMEN_TYPES: EmployeeLeaveType[] = ["cuti_melahirkan", "istirahat_keguguran", "istirahat_haid"];

export interface LeaveEligibilityContext {
  joinDate: string | null;
  /** Hari ini (WIB), YYYY-MM-DD. */
  today: string;
  /** Tanggal mulai yang sudah dipilih (opsional): menentukan tahun saldo & berlakunya izin umum. */
  startDate?: string | null;
  gender: string | null;
  /** Akun admin / Komisaris (bukan pekerja): tidak memakai pengajuan cuti. */
  nonWorker?: boolean;
  /** leave.first_entitlement_months; null = parameter belum berlaku (aturan lama: ikut saldo). */
  firstEntitlementMonths: number | null;
  /** Sisa cuti tahunan pada tahun saldo (quota + adjustment − used); null = belum diketahui/belum terbentuk. */
  annualRemaining: number | null;
  annualYear: number;
  /** leave.general_permission_disabled_from; null = izin umum masih berlaku (aturan lama). */
  generalPermissionDisabledFrom: string | null;
  /** Sisa kuota izin umum aturan lama (hanya dipakai bila izin umum masih berlaku). */
  permissionRemaining?: number;
  unpaidLeave: { active: boolean; remaining: number } | null;
  longLeaveUsable: boolean;
  specialLeaveTypeCount: number;
}

export type LeaveEligibilityInfo =
  | { key: "annualNotYet"; values: { date: string } }
  | { key: "annualExhausted"; values: { year: number } }
  | { key: "genderMissing"; values?: undefined }
  | { key: "unpaidExhausted"; values?: undefined }
  | { key: "nonWorker"; values?: undefined };

export interface LeaveEligibility {
  allowed: EmployeeLeaveType[];
  infos: LeaveEligibilityInfo[];
  /** Tanggal hak cuti tahunan pertama timbul (null bila tidak diketahui). */
  annualActiveFrom: string | null;
  /** Sakit tanpa surat dokter dihitung izin tanpa upah karena tidak ada sisa cuti tahunan. */
  sickWithoutLetterUnpaid: boolean;
}

/** Tanggal hak cuti tahunan pertama: tanggal masuk + n bulan. */
export function annualLeaveActiveFrom(joinDate: string | null, months: number | null): string | null {
  if (!joinDate || !/^\d{4}-\d{2}-\d{2}$/.test(joinDate) || months == null || months < 0) return null;
  return addMonthsIso(joinDate, months);
}

/** Izin umum berbayar tidak berlaku pada tanggal tsb? */
export function isGeneralPermissionDisabled(date: string, disabledFrom: string | null): boolean {
  return !!disabledFrom && date >= disabledFrom;
}

export function getAllowedLeaveTypes(ctx: LeaveEligibilityContext): LeaveEligibility {
  const infos: LeaveEligibilityInfo[] = [];
  const allowed: EmployeeLeaveType[] = [];
  const annualActiveFrom = annualLeaveActiveFrom(ctx.joinDate, ctx.firstEntitlementMonths);
  if (ctx.nonWorker) {
    return { allowed, infos: [{ key: "nonWorker" }], annualActiveFrom, sickWithoutLetterUnpaid: false };
  }
  const refDate = ctx.startDate && ctx.startDate > ctx.today ? ctx.startDate : ctx.today;

  // Cuti tahunan: hak sudah timbul (per hari ini) dan saldo tahun berjalan > 0.
  let annualAvailable = false;
  if (ctx.firstEntitlementMonths != null && annualActiveFrom && ctx.today < annualActiveFrom) {
    infos.push({ key: "annualNotYet", values: { date: annualActiveFrom } });
  } else if (ctx.annualRemaining != null && ctx.annualRemaining <= 0) {
    infos.push({ key: "annualExhausted", values: { year: ctx.annualYear } });
  } else if (ctx.firstEntitlementMonths != null && !ctx.joinDate) {
    // tanpa tanggal masuk hak tidak bisa ditentukan
  } else {
    annualAvailable = true;
    allowed.push("cuti_tahunan");
  }

  if (!isGeneralPermissionDisabled(refDate, ctx.generalPermissionDisabledFrom) && (ctx.permissionRemaining ?? 1) > 0) {
    allowed.push("izin");
  }
  if (ctx.specialLeaveTypeCount > 0) allowed.push("izin_khusus");
  allowed.push("sakit");
  if (ctx.unpaidLeave?.active) {
    if (ctx.unpaidLeave.remaining > 0) allowed.push("izin_tanpa_upah");
    else infos.push({ key: "unpaidExhausted" });
  }
  allowed.push("lupa_absen");
  if (ctx.longLeaveUsable) allowed.push("istirahat_panjang");
  if (ctx.gender === "P") allowed.push(...WOMEN_TYPES);
  else if (!ctx.gender) infos.push({ key: "genderMissing" });

  return { allowed, infos, annualActiveFrom, sickWithoutLetterUnpaid: !annualAvailable };
}

/** Jenis yang tidak sesuai hak karyawan (untuk peringatan di form admin). */
export function isLeaveTypeAllowed(type: string, eligibility: LeaveEligibility): boolean {
  return (eligibility.allowed as string[]).includes(type);
}

/** Keterangan wajib minimal 10 karakter untuk izin tanpa upah dan lupa absen. */
export const REASON_MIN_LENGTH = 10;
export function reasonRequiredError(type: string | null | undefined, reason: string): string | null {
  if (type !== "izin_tanpa_upah" && type !== "lupa_absen") return null;
  return reason.trim().length >= REASON_MIN_LENGTH ? null : "leaveEligibility.errors.reasonMin";
}
