import { BPJSRatesConfig } from './payrollCalculation';

export type WageBase = 'basic_only' | 'basic_plus_fixed';
export interface WageProfile {
  basic_salary?: number | null;
  tunjangan_jabatan?: number | null;
  tunjangan_operasional?: number | null;
  // Tunjangan Tetap Kehadiran (PP 2027). Untuk tanggal sebelum berlaku, pemanggil mengirim 0
  // (lihat withFixedAttendanceForDate) sehingga hitungan 2026 tidak berubah.
  tunjangan_kehadiran_tetap?: number | null;
}

export function getFullMonthlyWage(profile: WageProfile, base: WageBase, config?: BPJSRatesConfig): number {
  const basic = Number(profile.basic_salary) || 0;
  if (base === 'basic_only') return basic;
  const flags = config?.fixed_allowance_components;
  return basic + (flags?.jabatan === false ? 0 : Number(profile.tunjangan_jabatan) || 0)
    + (flags?.operasional === false ? 0 : Number(profile.tunjangan_operasional) || 0)
    + (flags?.kehadiran_tetap === false ? 0 : Number(profile.tunjangan_kehadiran_tetap) || 0);
}

/** Komponen penghasilan per baris payroll yang tersimpan sebagai kolom terpisah. */
export interface PayrollIncomeRow {
  allowance: number;
  tunjangan_komunikasi?: number | null;
  tunjangan_jabatan?: number | null;
  tunjangan_operasional?: number | null;
  tunjangan_kehadiran_tetap?: number | null;
  tunjangan_kesehatan?: number | null;
  bonus_tahunan?: number | null;
  thr?: number | null;
  insentif_kinerja?: number | null;
  bonus_lainnya?: number | null;
  pengembalian_employee?: number | null;
  insentif_penjualan?: number | null;
  tunjangan_perjalanan_dinas?: number | null;
  kompensasi_pkwt?: number | null;
}

const num = (v: unknown) => Number(v) || 0;

/** Tunjangan profil yang ditampilkan di grup upah tetap (komunikasi, jabatan, operasional, tetap kehadiran). */
export function getProfileAllowanceTotal(row: PayrollIncomeRow): number {
  return num(row.tunjangan_komunikasi) + num(row.tunjangan_jabatan) + num(row.tunjangan_operasional) + num(row.tunjangan_kehadiran_tetap);
}

/** Tambahan penghasilan tidak tetap yang tersimpan per kolom. */
export function getIncidentalIncomeTotal(row: PayrollIncomeRow): number {
  return num(row.tunjangan_kesehatan) + num(row.bonus_tahunan) + num(row.thr) + num(row.insentif_kinerja)
    + num(row.bonus_lainnya) + num(row.pengembalian_employee) + num(row.insentif_penjualan) + num(row.tunjangan_perjalanan_dinas)
    + num(row.kompensasi_pkwt);
}

/**
 * Tunjangan kehadiran lama (tidak tetap) tidak punya kolom sendiri: sisa dari `allowance`
 * setelah dikurangi semua komponen berkolom. Tunjangan Tetap Kehadiran ikut dikurangkan
 * sehingga tidak terhitung dua kali.
 */
export function getLegacyAttendanceAllowance(row: PayrollIncomeRow): number {
  // Tidak di-clamp: sama dengan rumus lama di layar payroll (pemanggil boleh membatasi ke 0).
  return num(row.allowance) - getProfileAllowanceTotal(row) - getIncidentalIncomeTotal(row);
}

export function getThrWage(profile: WageProfile, year: number, base: WageBase, config?: BPJSRatesConfig): number {
  return getFullMonthlyWage(profile, year >= 2027 ? base : 'basic_only', config);
}

/**
 * Sisa cuti yang belum tertampung saat resign = hari × upah tetap ÷ `divisor`.
 * `divisor` = parameter kebijakan `divisor.leave_payout` yang berlaku pada TANGGAL RESIGN
 * (FinalSettlementDialog): 25 untuk resign 2026, 21 mulai periode Januari 2027
 * (policy_parameters_config.pp2027_effective_from). Default 25 = nilai lama, untuk pemanggil lama.
 */
export function getLeaveShortfall(remainingDays: number, availableDays: number, monthlyWage: number, divisor = 25) {
  if (!(divisor > 0)) throw new Error('Pembagi sisa cuti harus lebih dari 0');
  const days = Math.max(0, remainingDays - availableDays);
  return { days, amount: days * monthlyWage / divisor };
}

export function preservePaidComponents(year: number, month: number, existing: { thr: number; overtime_total: number; overtime_hours: number } | undefined, calculated: { thr: number; overtime_total: number; overtime_hours: number }) {
  if (!existing || year !== 2026) return calculated;
  return { thr: existing.thr, overtime_total: month <= 11 ? existing.overtime_total : calculated.overtime_total, overtime_hours: month <= 11 ? existing.overtime_hours : calculated.overtime_hours };
}