import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ArrowLeft, AlertCircle, Info, Paperclip } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { leaveRequestSchema, LeaveRequestFormData } from "@/lib/validationSchemas";
import { useLeavePolicy } from "@/hooks/usePolicySettings";
import { countLeaveWorkingDays } from "@/lib/holidays";
import { getPolicyParameter } from "@/lib/policyParameterData";
import { getSpecialLeaveEndDate } from "@/lib/specialLeaveDates";
import logo from "@/assets/logo.png";
import { EmployeeBottomNav } from "@/components/EmployeeBottomNav";
import { notifyAdmins, NotificationTemplates, formatLeaveTypeForNotification } from "@/lib/notifications";
import { useTranslation } from "react-i18next";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { LongLeaveCard } from "@/components/leave/LongLeaveCard";
import { useLongLeave } from "@/hooks/useLongLeave";
import { countCalendarDays, forfeitsAnnualLeave, translateLongLeaveError } from "@/lib/longLeave";
import {
  canRequestWomenLeave, endAfterDays, isWomenLeaveType, maternityEndDate, maternityExtensionRange, translateWomenLeaveError,
  type MaternityBase,
} from "@/lib/womenLeave";
import { getAllowedLeaveTypes, reasonRequiredError, type EmployeeLeaveType } from "@/lib/leaveEligibility";
import { useLeaveEligibilityBase } from "@/hooks/useLeaveEligibility";
import { LeaveEligibilityNotice } from "@/components/leave/LeaveEligibilityNotice";

interface Holiday {
  id: string;
  name: string;
  date: string;
}

interface DepartmentColleague {
  id: string;
  full_name: string;
  jabatan: string;
}

interface SpecialLeaveType {
  id: string;
  code: string;
  name: string;
  default_duration_days: number;
  requires_document: boolean;
  max_extension_days: number;
  manual_duration: boolean;
}

interface UnpaidLeaveStatus {
  active: boolean;
  quota_days?: number;
  used_days?: number;
  remaining_days?: number;
  hours_per_day?: number;
}

type SickLetter = "with_letter" | "letter_pending" | "without_letter";

interface SickLeaveStatus {
  active: boolean;
  max_days?: number;
  max_times?: number;
  used_times?: number;
}

const UNPAID_LEAVE_ERRORS: Record<string, string> = {
  SURAT_DOKTER_WAJIB_DIPILIH: "Pilih status surat dokter.",
  SURAT_DOKTER_WAJIB_DILAMPIRKAN: "Lampirkan surat dokter/telemedicine.",
  IZIN_TANPA_UPAH_BELUM_BERLAKU: "Izin tanpa upah baru berlaku mulai periode Peraturan Perusahaan 2027.",
  IZIN_TANPA_UPAH_LINTAS_TAHUN: "Izin tanpa upah tidak boleh melintasi pergantian tahun. Ajukan terpisah per tahun.",
  IZIN_PER_JAM_SATU_HARI: "Izin tanpa upah per jam hanya untuk satu tanggal.",
  JAM_IZIN_MELEBIHI_SEHARI: "Jumlah jam izin harus kurang dari satu hari kerja. Ajukan per hari.",
  BUKAN_HARI_KERJA: "Tanggal yang dipilih bukan hari kerja.",
  LAMPIRAN_WAJIB: "Lampiran dokumen pendukung wajib diunggah.",
  JENIS_IZIN_KHUSUS_TIDAK_AKTIF: "Jenis izin khusus ini sudah tidak aktif. Pilih jenis lain.",
};

const describeLeaveSubmitError = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error ?? "");
  const specialMax = message.match(/IZIN_KHUSUS_MAKS_(\d+)_HARI/);
  if (specialMax) return `Izin khusus ini maksimal ${specialMax[1]} hari kerja.`;
  const extMax = message.match(/PERPANJANGAN_MAKS_(\d+)_HARI/);
  if (extMax) return `Perpanjangan maksimal ${extMax[1]} hari.`;
  const sickDays = message.match(/SAKIT_TANPA_SURAT_MAKS_(\d+)_HARI/);
  if (sickDays) return `Sakit tanpa surat dokter maksimal ${sickDays[1]} hari kerja berturut-turut. Lampirkan surat dokter.`;
  const sickTimes = message.match(/SAKIT_TANPA_SURAT_MAKS_(\d+)_KALI/);
  if (sickTimes) return `Sakit tanpa surat dokter maksimal ${sickTimes[1]} kali per tahun. Lampirkan surat dokter.`;
  const quotaMatch = message.match(/KUOTA_IZIN_TANPA_UPAH_HABIS_SISA_([\d.]+)/);
  if (quotaMatch) return `Kuota izin tanpa upah tahun ini tidak cukup. Sisa: ${quotaMatch[1]} hari.`;
  const known = Object.keys(UNPAID_LEAVE_ERRORS).find((code) => message.includes(code));
  if (known) return UNPAID_LEAVE_ERRORS[known];
  const annualNotYet = message.match(/CUTI_TAHUNAN_BELUM_TIMBUL_(\d{4}-\d{2}-\d{2})/);
  if (annualNotYet) {
    const date = new Date(`${annualNotYet[1]}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
    return `Hak cuti tahunan Anda baru aktif mulai ${date} (Peraturan Perusahaan Pasal 11). Gunakan izin khusus atau izin tanpa upah.`;
  }
  if (message.includes("IZIN_UMUM_TIDAK_BERLAKU")) {
    return "Izin umum tidak berlaku lagi. Gunakan cuti tahunan, izin khusus, atau izin tanpa upah sesuai Peraturan Perusahaan Pasal 15–16.";
  }
  const expiredMatch = message.match(/SALDO_CUTI_TAHUN_SUDAH_TUTUP_(\d+)/);
  if (expiredMatch) {
    return `Saldo cuti tahun ${expiredMatch[1]} sudah ditutup (hangus). Hubungi HR jika ini tidak sesuai.`;
  }
  return message || "Terjadi kesalahan.";
};

const LeaveRequest = () => {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { profile } = useAuth();
  const { toast } = useToast();
  const { policy, isLoading: isPolicyLoading } = useLeavePolicy();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [usedQuotas, setUsedQuotas] = useState({ annual: 0, sick: 0, permission: 0 });
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [colleagues, setColleagues] = useState<DepartmentColleague[]>([]);
  const [specialLeaveTypes, setSpecialLeaveTypes] = useState<SpecialLeaveType[]>([]);
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [extensionDays, setExtensionDays] = useState(0);
  const [unpaidMode, setUnpaidMode] = useState<"day" | "hour">("day");
  const [unpaidHoursInput, setUnpaidHoursInput] = useState("");
  const [unpaidStatus, setUnpaidStatus] = useState<UnpaidLeaveStatus | null>(null);
  const [sickLetter, setSickLetter] = useState<SickLetter | "">("");
  const [sickStatus, setSickStatus] = useState<SickLeaveStatus | null>(null);
  const [yearBreakdown, setYearBreakdown] = useState<
    { year: number; days: number; available: number; expired: boolean; sufficient: boolean }[] | null
  >(null);

  // Istirahat panjang (UU 27/2026 Ps 118): hak & konfirmasi gugurnya cuti tahunan sebelum kirim.
  const longLeave = useLongLeave(profile?.id);
  const [forfeitConfirm, setForfeitConfirm] = useState<{ year: number; days: number; data: LeaveRequestFormData } | null>(null);
  // Cuti melahirkan / keguguran / haid (UU 27/2026 Ps 120–124): hanya karyawati.
  const womenLeaveAllowed = canRequestWomenLeave(profile?.gender);
  const [maternityMode, setMaternityMode] = useState<"base" | "extension">("base");
  const [maternityBases, setMaternityBases] = useState<MaternityBase[]>([]);
  const [womenParams, setWomenParams] = useState<{ maternity: number | null; extension: number | null; miscarriage: number | null; menstrual: number | null }>(
    { maternity: null, extension: null, miscarriage: null, menstrual: null });

  const form = useForm<LeaveRequestFormData>({
    resolver: zodResolver(leaveRequestSchema),
    defaultValues: {
      leaveType: undefined,
      specialLeaveTypeId: undefined,
      startDate: "",
      endDate: "",
      reason: "",
      delegatedTo: "",
      delegationNotes: "",
    },
  });

  const leaveType = form.watch("leaveType");
  const specialLeaveTypeId = form.watch("specialLeaveTypeId");
  const startDate = form.watch("startDate");
  const endDate = form.watch("endDate");
  const reasonValue = form.watch("reason");
  const selectedSpecialType = specialLeaveTypes.find((t) => t.id === specialLeaveTypeId);

  // Fetch used quotas for validation
  useEffect(() => {
    const fetchUsedQuotas = async () => {
      if (!profile?.id) return;

      const currentYear = new Date().getFullYear();
      const yearStart = `${currentYear}-01-01`;
      const yearEnd = `${currentYear}-12-31`;

      try {
        const { data } = await supabase
          .from("leave_requests")
          .select("leave_type, total_days")
          .eq("user_id", profile.id)
          .in("status", ["pending", "approved"])
          .gte("start_date", yearStart)
          .lte("start_date", yearEnd);

        const quotas = { annual: 0, sick: 0, permission: 0 };
        data?.forEach((req) => {
          if (req.leave_type === "cuti_tahunan") quotas.annual += req.total_days;
          else if (req.leave_type === "sakit") quotas.sick += req.total_days;
          else if (req.leave_type === "izin") quotas.permission += req.total_days;
        });

        setUsedQuotas(quotas);
      } catch (error) {
        console.error("Error fetching used quotas:", error);
      }
    };

    fetchUsedQuotas();
  }, [profile?.id]);

  // Batas pengajuan (hari kalender) dari parameter kebijakan yang berlaku pada tanggal mulai
  // cuti (leave.request_notice_days). null = parameter belum berlaku → pakai leave_policy lama.
  const [noticeDaysParam, setNoticeDaysParam] = useState<number | null>(null);
  useEffect(() => {
    if (!startDate) { setNoticeDaysParam(null); return; }
    let cancelled = false;
    getPolicyParameter<number>("leave.request_notice_days", startDate)
      .then((v) => { if (!cancelled) setNoticeDaysParam(typeof v === "number" && v >= 0 ? v : null); })
      .catch(() => { if (!cancelled) setNoticeDaysParam(null); });
    return () => { cancelled = true; };
  }, [startDate]);
  const minNoticeDays = noticeDaysParam ?? policy.min_days_advance_request;

  // Parameter cuti karyawati pada tanggal mulai (atau hari ini).
  useEffect(() => {
    if (!womenLeaveAllowed) return;
    let cancelled = false;
    const date = startDate || new Date().toISOString().slice(0, 10);
    const num = (v: unknown) => (typeof v === "number" && v >= 0 ? v : null);
    Promise.all(["leave.maternity_months", "leave.maternity_extension_months", "leave.miscarriage_days", "leave.menstrual_days"]
      .map((k) => getPolicyParameter<number>(k, date).catch(() => null)))
      .then(([maternity, extension, miscarriage, menstrual]) => {
        if (!cancelled) setWomenParams({ maternity: num(maternity), extension: num(extension), miscarriage: num(miscarriage), menstrual: num(menstrual) });
      });
    return () => { cancelled = true; };
  }, [womenLeaveAllowed, startDate]);
  // Cuti melahirkan dasar yang disetujui dan belum diperpanjang (untuk pengajuan perpanjangan).
  useEffect(() => {
    if (!womenLeaveAllowed || !profile?.id) return;
    let cancelled = false;
    supabase.from("leave_requests").select("id, start_date, end_date, maternity_parent_id, status")
      .eq("user_id", profile.id).eq("leave_type", "cuti_melahirkan").in("status", ["pending", "approved"])
      .then(({ data }) => {
        if (cancelled) return;
        const rows = data ?? [];
        const extended = new Set(rows.map((r) => r.maternity_parent_id).filter(Boolean));
        setMaternityBases(rows.filter((r) => !r.maternity_parent_id && r.status === "approved" && !extended.has(r.id)));
      });
    return () => { cancelled = true; };
  }, [womenLeaveAllowed, profile?.id]);
  const maternityBase = maternityBases[0] ?? null;
  const maternityExtension = maternityBase && womenParams.maternity != null
    ? maternityExtensionRange(maternityBase, womenParams.maternity, womenParams.extension ?? 0) : null;
  const isMaternityExtension = leaveType === "cuti_melahirkan" && maternityMode === "extension";
  const needsWomenAttachment = leaveType === "istirahat_keguguran" || isMaternityExtension;

  // Tanggal otomatis: cuti melahirkan (dasar/perpanjangan) dan default keguguran/haid dari parameter.
  useEffect(() => {
    if (leaveType === "cuti_melahirkan") {
      if (isMaternityExtension) {
        if (maternityExtension) {
          if (form.getValues("startDate") !== maternityExtension.start) form.setValue("startDate", maternityExtension.start, { shouldValidate: true });
          if (form.getValues("endDate") !== maternityExtension.end) form.setValue("endDate", maternityExtension.end, { shouldValidate: true });
        }
      } else if (startDate && womenParams.maternity) {
        const end = maternityEndDate(startDate, womenParams.maternity);
        if (form.getValues("endDate") !== end) form.setValue("endDate", end, { shouldValidate: true });
      }
    } else if (leaveType === "istirahat_keguguran" && startDate && womenParams.miscarriage && !form.getValues("endDate")) {
      form.setValue("endDate", endAfterDays(startDate, womenParams.miscarriage), { shouldValidate: true });
    }
  }, [leaveType, isMaternityExtension, maternityExtension, startDate, womenParams, form]);
  useEffect(() => { if (leaveType !== "cuti_melahirkan") setMaternityMode("base"); }, [leaveType]);

  // Kuota izin tanpa upah (server): tahun tanggal mulai, atau tahun berjalan.
  const unpaidYear = startDate ? Number(startDate.slice(0, 4)) : new Date().getFullYear();
  useEffect(() => {
    if (!profile?.id) return;
    let cancelled = false;
    supabase.rpc("get_unpaid_leave_status", { p_year: unpaidYear })
      .then(({ data, error }) => {
        if (cancelled) return;
        setUnpaidStatus(error ? null : (data as unknown as UnpaidLeaveStatus));
      });
    return () => { cancelled = true; };
  }, [profile?.id, unpaidYear]);
  useEffect(() => {
    if (!profile?.id) return;
    let cancelled = false;
    supabase.rpc("get_sick_leave_status", { p_year: unpaidYear })
      .then(({ data, error }) => {
        if (!cancelled) setSickStatus(error ? null : (data as unknown as SickLeaveStatus));
      });
    return () => { cancelled = true; };
  }, [profile?.id, unpaidYear]);
  // Aturan sakit PP 2027 (surat dokter) berlaku bila parameternya aktif.
  const sickRulesActive = Boolean(sickStatus?.active);
  const needsSickLetterFile = leaveType === "sakit" && sickRulesActive && sickLetter === "with_letter";
  const isHourlyUnpaid = leaveType === "izin_tanpa_upah" && unpaidMode === "hour";

  // Pilihan jenis sesuai hak (PP Pasal 11, 15, 16) — satu sumber kebenaran: getAllowedLeaveTypes.
  const eligibilityBase = useLeaveEligibilityBase(profile, startDate);
  const eligibility = useMemo(() => eligibilityBase ? getAllowedLeaveTypes({
    ...eligibilityBase,
    permissionRemaining: policy.permission_quota - usedQuotas.permission,
    unpaidLeave: unpaidStatus?.active ? { active: true, remaining: unpaidStatus.remaining_days ?? 0 } : null,
    longLeaveUsable: !!longLeave?.usableToday,
    specialLeaveTypeCount: specialLeaveTypes.length,
  }) : null, [eligibilityBase, policy.permission_quota, usedQuotas.permission, unpaidStatus, longLeave?.usableToday, specialLeaveTypes.length]);
  const isAnnualLeaveInactive = eligibility ? !eligibility.allowed.includes("cuti_tahunan") : false;
  const annualNotYetInfo = eligibility?.infos.find((i) => i.key === "annualNotYet");
  const permissionAllowed = !!eligibility?.allowed.includes("izin");
  // Jenis yang sudah dipilih tetapi tidak lagi sesuai hak (mis. tanggal mulai berubah) dikosongkan.
  useEffect(() => {
    if (leaveType && eligibility && !eligibility.allowed.includes(leaveType as EmployeeLeaveType)) {
      form.setValue("leaveType", undefined as unknown as LeaveRequestFormData["leaveType"]);
    }
  }, [leaveType, eligibility, form]);
  const unpaidHours = Number(unpaidHoursInput) || 0;

  // Izin per jam: satu tanggal saja.
  useEffect(() => {
    if (isHourlyUnpaid && startDate && form.getValues("endDate") !== startDate) {
      form.setValue("endDate", startDate, { shouldValidate: true });
    }
  }, [isHourlyUnpaid, startDate, form]);

  // Fetch national holidays from overtime_policy settings
  useEffect(() => {
    const fetchHolidays = async () => {
      try {
        const { data } = await supabase
          .from("system_settings")
          .select("value")
          .eq("key", "overtime_policy")
          .single();

        if (data?.value && typeof data.value === 'object' && 'holidays' in data.value) {
          const policyValue = data.value as { holidays?: Holiday[] };
          setHolidays(policyValue.holidays || []);
        }
      } catch (error) {
        console.error("Error fetching holidays:", error);
      }
    };

    fetchHolidays();
  }, []);

  // Fetch colleagues from same department (for task delegation)
  useEffect(() => {
    const fetchColleagues = async () => {
      if (!profile?.id) return;
      try {
        // RPC agar karyawan biasa tetap bisa melihat rekan satu departemen (RLS-safe)
        const { data, error } = await supabase.rpc("get_delegation_colleagues");
        if (error) throw error;
        setColleagues((data as DepartmentColleague[]) || []);
      } catch (error) {
        console.error("Error fetching colleagues:", error);
        setColleagues([]);
      }
    };
    fetchColleagues();
  }, [profile?.id]);

  // Fetch active special leave types (izin khusus)
  useEffect(() => {
    const fetchSpecialLeaveTypes = async () => {
      try {
        const { data } = await supabase
          .from("special_leave_types")
          .select("id, code, name, default_duration_days, requires_document, max_extension_days, manual_duration")
          .eq("is_active", true)
          .order("display_order");
        if (data) setSpecialLeaveTypes(data);
      } catch (error) {
        console.error("Error fetching special leave types:", error);
      }
    };
    fetchSpecialLeaveTypes();
  }, []);

  // Izin khusus: jatah tetap per jenis dihitung HARI KERJA (weekend & hari libur dilewati)
  useEffect(() => {
    if (leaveType !== "izin_khusus" || !selectedSpecialType || !startDate || selectedSpecialType.manual_duration) return;
    const computedEndDate = getSpecialLeaveEndDate(
      startDate,
      selectedSpecialType.default_duration_days + extensionDays,
      holidays
    );
    if (computedEndDate && form.getValues("endDate") !== computedEndDate) {
      form.setValue("endDate", computedEndDate, { shouldValidate: true });
    }
  }, [leaveType, selectedSpecialType, startDate, holidays, form, extensionDays]);

  // Perpanjangan hanya untuk jenis yang mengizinkannya; reset saat ganti jenis.
  useEffect(() => { setExtensionDays(0); }, [specialLeaveTypeId]);

  // Reset pilihan izin khusus & lampiran saat pindah ke jenis cuti lain
  useEffect(() => {
    if (leaveType !== "izin_khusus") form.setValue("specialLeaveTypeId", undefined);
    if (leaveType !== "izin_khusus" && leaveType !== "sakit" && leaveType !== "cuti_melahirkan" && leaveType !== "istirahat_keguguran") setAttachmentFile(null);
    if (leaveType !== "sakit") setSickLetter("");
  }, [leaveType, form]);

  // Hari kerja saja: Senin–Jumat di luar libur nasional & cuti bersama (sama dengan SQL
  // split_leave_days_by_year). Cuti bersama tidak memotong cuti tahunan.
  const calculateWorkingDays = (start: string, end: string, holidayList: Holiday[]) =>
    countLeaveWorkingDays(start, end, holidayList);

  const totalDays = useMemo(() => {
    // Istirahat panjang: hari kalender (libur & akhir pekan tetap terhitung).
    if (leaveType === "istirahat_panjang" || isWomenLeaveType(leaveType)) return countCalendarDays(startDate, endDate);
    // Izin khusus: jatah tetap per-kejadian (kalender), bukan hitungan hari kerja
    if (leaveType === "izin_khusus" && selectedSpecialType && !selectedSpecialType.manual_duration) {
      return selectedSpecialType.default_duration_days + extensionDays;
    }
    return calculateWorkingDays(startDate, endDate, holidays);
  }, [leaveType, selectedSpecialType, startDate, endDate, holidays, extensionDays]);

  // Validate based on policy settings
  useEffect(() => {
    const errors: string[] = [];

    if (!leaveType || !startDate || !endDate || totalDays <= 0) {
      setValidationErrors([]);
      return;
    }

    // Check advance request days (except for sick leave, lupa_absen, and izin khusus/life-event
    // yang sering tidak bisa direncanakan jauh hari, mis. duka atau melahirkan)
    if (leaveType !== "sakit" && leaveType !== "lupa_absen" && leaveType !== "izin_khusus" && !isWomenLeaveType(leaveType)) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const selectedDate = new Date(startDate);
      const daysDiff = Math.floor((selectedDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

      if (daysDiff < minNoticeDays) {
        errors.push(`Pengajuan cuti harus minimal ${minNoticeDays} hari kalender sebelumnya`);
      }
    }

    // Check max consecutive days (izin khusus & istirahat panjang punya jatah sendiri, di luar kebijakan ini)
    if (leaveType !== "izin_khusus" && leaveType !== "istirahat_panjang" && !isWomenLeaveType(leaveType) && totalDays > policy.max_consecutive_days) {
      errors.push(`Maksimal cuti berturut-turut adalah ${policy.max_consecutive_days} hari`);
    }

    // Izin khusus wajib pilih jenisnya, dan wajib lampirkan dokumen kalau disyaratkan
    if (leaveType === "izin_khusus") {
      if (!selectedSpecialType) {
        errors.push("Jenis izin khusus harus dipilih");
      } else if ((selectedSpecialType.requires_document || selectedSpecialType.manual_duration) && !attachmentFile) {
        errors.push(`Lampiran dokumen pendukung wajib diunggah untuk "${selectedSpecialType.name}"`);
      }
    }

    if (leaveType === "istirahat_panjang") {
      const ent = longLeave?.entitlement;
      if (!ent || !longLeave?.usableToday) {
        errors.push(t("longLeave.errors.ISTIRAHAT_PANJANG_TIDAK_ADA_HAK"));
      } else {
        if (startDate < ent.eligible_date || endDate > ent.expires_date) errors.push(t("longLeave.errors.ISTIRAHAT_PANJANG_DI_LUAR_MASA_HAK"));
        if (totalDays > longLeave.remaining) errors.push(t("longLeave.errors.remaining", { n: longLeave.remaining }));
      }
    }

    if (isWomenLeaveType(leaveType)) {
      if (!womenLeaveAllowed) errors.push(t("womenLeave.errors.KHUSUS_KARYAWATI"));
      const param = leaveType === "cuti_melahirkan" ? womenParams.maternity : leaveType === "istirahat_keguguran" ? womenParams.miscarriage : womenParams.menstrual;
      if (param == null) errors.push(t("womenLeave.errors.CUTI_UU27_BELUM_BERLAKU"));
      if (isMaternityExtension && !maternityExtension) errors.push(t("womenLeave.errors.PERPANJANGAN_TIDAK_BERLAKU"));
      if (needsWomenAttachment && !attachmentFile) errors.push(t("womenLeave.errors.attachment"));
      if (leaveType === "istirahat_haid" && womenParams.menstrual != null && totalDays > womenParams.menstrual) {
        errors.push(t("womenLeave.errors.menstrualMax", { n: womenParams.menstrual }));
      }
    }

    // Check quota based on leave type
    const reasonError = reasonRequiredError(leaveType, form.getValues("reason") || "");
    if (reasonError) errors.push(t(reasonError));

    if (leaveType === "cuti_tahunan") {
      if (isAnnualLeaveInactive) {
        errors.push("Cuti tahunan belum tersedia untuk Anda.");
      } else {
        const remainingQuota = policy.annual_leave_quota - usedQuotas.annual;
        if (totalDays > remainingQuota) {
          errors.push(`Sisa kuota cuti tahunan tidak mencukupi. Tersisa: ${remainingQuota} hari`);
        }
      }
    } else if (leaveType === "sakit" && sickRulesActive) {
      if (!sickLetter) errors.push(UNPAID_LEAVE_ERRORS.SURAT_DOKTER_WAJIB_DIPILIH);
      if (sickLetter === "with_letter" && !attachmentFile) errors.push(UNPAID_LEAVE_ERRORS.SURAT_DOKTER_WAJIB_DILAMPIRKAN);
      if (sickLetter === "without_letter") {
        if (totalDays > (sickStatus?.max_days ?? 0)) {
          errors.push(`Sakit tanpa surat dokter maksimal ${sickStatus?.max_days} hari kerja berturut-turut. Lampirkan surat dokter.`);
        }
        if ((sickStatus?.used_times ?? 0) >= (sickStatus?.max_times ?? 0)) {
          errors.push(`Sakit tanpa surat dokter sudah ${sickStatus?.used_times} dari ${sickStatus?.max_times} kali tahun ini. Lampirkan surat dokter.`);
        }
      }
    } else if (leaveType === "sakit") {
      const remainingQuota = policy.sick_leave_quota - usedQuotas.sick;
      if (totalDays > remainingQuota) {
        errors.push(`Sisa kuota cuti sakit tidak mencukupi. Tersisa: ${remainingQuota} hari`);
      }
    } else if (leaveType === "izin_tanpa_upah") {
      if (!unpaidStatus?.active) {
        errors.push(UNPAID_LEAVE_ERRORS.IZIN_TANPA_UPAH_BELUM_BERLAKU);
      } else {
        const hpd = unpaidStatus.hours_per_day ?? 0;
        if (startDate.slice(0, 4) !== endDate.slice(0, 4)) errors.push(UNPAID_LEAVE_ERRORS.IZIN_TANPA_UPAH_LINTAS_TAHUN);
        if (unpaidMode === "hour" && !(unpaidHours > 0)) errors.push("Isi jumlah jam izin.");
        if (unpaidMode === "hour" && hpd > 0 && unpaidHours >= hpd) errors.push(UNPAID_LEAVE_ERRORS.JAM_IZIN_MELEBIHI_SEHARI);
        const usage = unpaidMode === "hour" ? (hpd > 0 ? unpaidHours / hpd : 0) : totalDays;
        if (usage > (unpaidStatus.remaining_days ?? 0) + 0.0001) {
          errors.push(`Kuota izin tanpa upah tahun ini tidak cukup. Sisa: ${unpaidStatus.remaining_days} hari.`);
        }
      }
    } else if (leaveType === "izin") {
      const remainingQuota = policy.permission_quota - usedQuotas.permission;
      if (totalDays > remainingQuota) {
        errors.push(`Sisa kuota izin tidak mencukupi. Tersisa: ${remainingQuota} hari`);
      }
    }

    setValidationErrors(errors);
  }, [form, reasonValue, leaveType, startDate, endDate, totalDays, policy, minNoticeDays, usedQuotas, isAnnualLeaveInactive, selectedSpecialType, attachmentFile, unpaidStatus, unpaidMode, unpaidHours, sickRulesActive, sickLetter, sickStatus, longLeave, t, womenLeaveAllowed, womenParams, isMaternityExtension, maternityExtension, needsWomenAttachment]);

  // Saldo cuti sebenarnya (per tahun kalender tanggal cuti, sumber kebenaran server) —
  // terpisah dari pengecekan kuota kebijakan di atas, supaya pengajuan yang melintasi
  // pergantian tahun terlihat rinciannya sebelum dikirim.
  useEffect(() => {
    if (leaveType !== "cuti_tahunan" || !startDate || !endDate || totalDays <= 0) {
      setYearBreakdown(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase.rpc("preview_leave_allocation", {
        p_start: startDate,
        p_end: endDate,
      });
      if (cancelled) return;
      if (error) {
        console.error("Error fetching leave year breakdown:", error);
        setYearBreakdown(null);
        return;
      }
      const breakdown = (data as { breakdown?: typeof yearBreakdown })?.breakdown;
      setYearBreakdown(Array.isArray(breakdown) ? breakdown : null);
    })();
    return () => {
      cancelled = true;
    };
  }, [leaveType, startDate, endDate, totalDays]);

  const yearBreakdownError = useMemo(() => {
    if (!yearBreakdown) return null;
    const insufficientYear = yearBreakdown.find((b) => !b.sufficient);
    if (!insufficientYear) return null;
    return insufficientYear.expired
      ? `Saldo cuti tahun ${insufficientYear.year} sudah ditutup (hangus).`
      : `Saldo cuti tahun ${insufficientYear.year} tidak cukup (tersisa ${insufficientYear.available} hari, dibutuhkan ${insufficientYear.days} hari).`;
  }, [yearBreakdown]);

  const getQuotaInfo = () => {
    return {
      annual: {
        total: policy.annual_leave_quota,
        used: usedQuotas.annual,
        remaining: policy.annual_leave_quota - usedQuotas.annual,
      },
      sick: {
        total: policy.sick_leave_quota,
        used: usedQuotas.sick,
        remaining: policy.sick_leave_quota - usedQuotas.sick,
      },
      permission: {
        total: policy.permission_quota,
        used: usedQuotas.permission,
        remaining: policy.permission_quota - usedQuotas.permission,
      },
    };
  };

  const quotaInfo = getQuotaInfo();

  const leaveOptionLabel = (type: EmployeeLeaveType): string => {
    switch (type) {
      case "cuti_tahunan":
        return `Cuti Tahunan (Sisa: ${eligibilityBase?.annualRemaining ?? quotaInfo.annual.remaining} hari)`;
      case "izin":
        return `Izin (Sisa: ${quotaInfo.permission.remaining} hari)`;
      case "sakit":
        return sickRulesActive ? "Sakit" : `Sakit (Sisa: ${quotaInfo.sick.remaining} hari)`;
      case "lupa_absen":
        return "Lupa Absen";
      case "izin_khusus":
        return "Izin Khusus (pernikahan, duka, dll)";
      case "istirahat_panjang":
        return t("longLeave.option", { n: longLeave?.remaining ?? 0 });
      case "izin_tanpa_upah":
        return `Izin Tanpa Upah — untuk keperluan pribadi (dipotong upah) · Sisa ${unpaidStatus?.remaining_days ?? 0}/${unpaidStatus?.quota_days ?? 0} hari`;
      default:
        return t(`womenLeave.type.${type}`);
    }
  };

  const onSubmit = async (data: LeaveRequestFormData) => {
    if (validationErrors.length === 0 && !yearBreakdownError && data.leaveType === "istirahat_panjang"
        && forfeitsAnnualLeave(data.startDate, longLeave?.otherStartDates ?? [])) {
      // Ps 118 ayat 4: konfirmasi sisa cuti tahunan tahun pengambilan yang akan gugur.
      const year = Number(data.startDate.slice(0, 4));
      const { data: preview } = await supabase.rpc("preview_leave_allocation", { p_start: data.startDate, p_end: data.startDate });
      const row = (preview as { breakdown?: { year: number; available: number }[] } | null)?.breakdown?.find((b) => b.year === year);
      setForfeitConfirm({ year, days: Math.max(0, row?.available ?? 0), data });
      return;
    }
    await submitRequest(data);
  };

  const submitRequest = async (data: LeaveRequestFormData) => {
    if (validationErrors.length > 0) {
      toast({
        title: "Validasi Gagal",
        description: validationErrors[0],
        variant: "destructive",
      });
      return;
    }
    if (yearBreakdownError) {
      toast({
        title: "Validasi Gagal",
        description: yearBreakdownError,
        variant: "destructive",
      });
      return;
    }

    setIsSubmitting(true);

    try {
      let attachmentPath: string | null = null;

      if ((data.leaveType === "izin_khusus" || needsSickLetterFile || needsWomenAttachment) && attachmentFile && profile?.id) {
        const fileExt = attachmentFile.name.split(".").pop();
        const filePath = `${profile.id}/${Date.now()}.${fileExt}`;
        const { error: uploadError } = await supabase.storage
          .from("leave-attachments")
          .upload(filePath, attachmentFile);
        if (uploadError) throw uploadError;
        attachmentPath = filePath;
      }

      const { error } = await supabase.from("leave_requests").insert([
        {
          user_id: profile?.id,
          leave_type: data.leaveType,
          special_leave_type_id: data.leaveType === "izin_khusus" ? data.specialLeaveTypeId : null,
          attachment_url: attachmentPath,
          start_date: data.startDate,
          end_date: data.endDate,
          // Izin tanpa upah: hari kerja dihitung ulang server; per jam → total_days 0 + unpaid_hours.
          total_days: isHourlyUnpaid ? 0 : totalDays,
          unpaid_hours: isHourlyUnpaid ? unpaidHours : null,
          sick_letter: data.leaveType === "sakit" && sickRulesActive ? sickLetter || null : null,
          special_leave_extension_days: data.leaveType === "izin_khusus" ? extensionDays : 0,
          maternity_parent_id: isMaternityExtension ? maternityBase?.id ?? null : null,
          reason: data.reason || "",
          delegated_to: data.leaveType === "lupa_absen" ? null : data.delegatedTo || null,
          delegation_notes: data.leaveType === "lupa_absen" ? null : data.delegationNotes || null,
        } as any,
      ]);

      if (error) throw error;

      // Send notification to admins
      const leaveTypeName = formatLeaveTypeForNotification(data.leaveType);
      const notification = NotificationTemplates.leaveRequestSubmitted(
        profile?.full_name || 'Karyawan',
        leaveTypeName,
        totalDays
      );
      notifyAdmins(notification.title, notification.body, { type: 'leave_request' });

      toast({
        title: "Berhasil",
        description: "Pengajuan cuti berhasil dikirim dan menunggu persetujuan HRGA.",
      });

      navigate("/employee");
    } catch (error: any) {
      const longLeaveError = translateLongLeaveError(String(error?.message ?? "")) ?? translateWomenLeaveError(String(error?.message ?? ""));
      toast({
        title: "Gagal Mengirim",
        description: longLeaveError ? t(longLeaveError.key, longLeaveError.values) : describeLeaveSubmitError(error),
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary/5 via-background to-accent/10 pb-24">
      <header className="bg-card border-b border-border sticky top-0 z-50">
        <div className="container mx-auto px-4 py-3 flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => navigate("/employee")}>
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <img src={logo} alt="Kemika" className="h-10 object-contain" />
        </div>
      </header>

      <div className="container mx-auto px-4 py-6 max-w-lg">
        <Card>
          <CardHeader>
            <CardTitle>Ajukan Cuti</CardTitle>
            <CardDescription>Isi formulir pengajuan cuti</CardDescription>
          </CardHeader>
          <CardContent>
            {isPolicyLoading ? (
              <p className="text-muted-foreground">Memuat kebijakan...</p>
            ) : (
              <>
                {/* Quota Info */}
                {annualNotYetInfo && (
                  <Alert className="mb-4">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription className="text-xs">
                      {t("leaveEligibility.info.annualNotYet", {
                        date: new Date(`${annualNotYetInfo.values.date}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }),
                      })}
                    </AlertDescription>
                  </Alert>
                )}

                <LongLeaveCard summary={longLeave} />

                <Alert className="mb-4">
                  <Info className="h-4 w-4" />
                  <AlertDescription>
                    <div className="text-xs space-y-1">
                      <p>Sisa Kuota Tahun Ini:</p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        {!isAnnualLeaveInactive && (
                          <span>Cuti Tahunan: <strong>{quotaInfo.annual.remaining}</strong>/{quotaInfo.annual.total} hari</span>
                        )}
                        {sickRulesActive ? (
                          <span>Sakit tanpa surat: <strong>{sickStatus?.used_times}</strong> dari {sickStatus?.max_times} kali</span>
                        ) : (
                          <span>Sakit: <strong>{quotaInfo.sick.remaining}</strong>/{quotaInfo.sick.total} hari</span>
                        )}
                        {permissionAllowed && (
                          <span>Izin: <strong>{quotaInfo.permission.remaining}</strong>/{quotaInfo.permission.total} hari</span>
                        )}
                      </div>
                    </div>
                  </AlertDescription>
                </Alert>

                <Form {...form}>
                  <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                    <FormField
                      control={form.control}
                      name="leaveType"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Jenis Cuti</FormLabel>
                          <Select onValueChange={field.onChange} value={field.value ?? ""} disabled={!eligibility}>
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue placeholder={eligibility ? "Pilih jenis cuti" : "Memuat pilihan sesuai hak Anda..."} />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {(eligibility?.allowed ?? []).map((type) => (
                                <SelectItem key={type} value={type}>{leaveOptionLabel(type)}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {eligibility && <LeaveEligibilityNotice eligibility={eligibility} />}
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {leaveType === "izin_khusus" && (
                      <FormField
                        control={form.control}
                        name="specialLeaveTypeId"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Jenis Izin Khusus</FormLabel>
                            <Select onValueChange={field.onChange} value={field.value}>
                              <FormControl>
                                <SelectTrigger>
                                  <SelectValue placeholder="Pilih jenis izin khusus" />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                {specialLeaveTypes.map((t) => (
                                  <SelectItem key={t.id} value={t.id}>
                                    {t.name} ({t.manual_duration ? "sesuai surat" : `${t.default_duration_days} hari`})
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    )}

                    {leaveType === "izin_tanpa_upah" && (
                      <div className="space-y-2">
                        <Label className="text-sm font-medium leading-none">Satuan Izin</Label>
                        <Select value={unpaidMode} onValueChange={(v) => setUnpaidMode(v as "day" | "hour")}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="day">Per hari</SelectItem>
                            <SelectItem value="hour">Per jam (satu tanggal)</SelectItem>
                          </SelectContent>
                        </Select>
                        {unpaidMode === "hour" && (
                          <Input type="number" min={0.5} step={0.5} placeholder="Jumlah jam" value={unpaidHoursInput}
                            onChange={(e) => setUnpaidHoursInput(e.target.value)} />
                        )}
                        <p className="text-xs text-muted-foreground">
                          Upah tidak dibayar untuk hari/jam izin ini dan mengurangi kuota izin tanpa upah
                          {unpaidStatus?.hours_per_day ? ` (${unpaidStatus.hours_per_day} jam = 1 hari)` : ""}. Wajib disetujui atasan.
                        </p>
                      </div>
                    )}

                    {leaveType === "cuti_melahirkan" && (
                      <div className="space-y-2">
                        <Label className="text-sm font-medium leading-none">{t("womenLeave.maternity.mode")}</Label>
                        <Select value={maternityMode} onValueChange={(v) => setMaternityMode(v as "base" | "extension")}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="base">{t("womenLeave.maternity.base", { n: womenParams.maternity ?? "-" })}</SelectItem>
                            <SelectItem value="extension" disabled={!maternityExtension}>
                              {t("womenLeave.maternity.extension", { n: womenParams.extension ?? "-" })}
                            </SelectItem>
                          </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">{t(isMaternityExtension ? "womenLeave.maternity.extensionHint" : "womenLeave.maternity.baseHint")}</p>
                      </div>
                    )}
                    {leaveType === "istirahat_keguguran" && (
                      <p className="text-xs text-muted-foreground">{t("womenLeave.miscarriageHint", { n: womenParams.miscarriage ?? "-" })}</p>
                    )}
                    {leaveType === "istirahat_haid" && (
                      <p className="text-xs text-muted-foreground">{t("womenLeave.menstrualHint", { n: womenParams.menstrual ?? "-" })}</p>
                    )}

                    <FormField
                      control={form.control}
                      name="startDate"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Tanggal Mulai</FormLabel>
                          <FormControl>
                            <Input type="date" {...field} readOnly={isMaternityExtension} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="endDate"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Tanggal Selesai</FormLabel>
                          <FormControl>
                            <Input type="date" {...field} readOnly={(leaveType === "izin_khusus" && !selectedSpecialType?.manual_duration) || isHourlyUnpaid || leaveType === "cuti_melahirkan"} />
                          </FormControl>
                          {leaveType === "izin_khusus" && selectedSpecialType?.manual_duration ? (
                            <p className="text-xs text-muted-foreground">
                              Total: {totalDays} hari kerja, sesuai surat panggilan (lampiran wajib)
                            </p>
                          ) : leaveType === "izin_khusus" ? (
                            <p className="text-xs text-muted-foreground">
                              Total: {totalDays} hari kerja (otomatis, jatah untuk jenis izin ini)
                            </p>
                          ) : isWomenLeaveType(leaveType) ? (
                            totalDays > 0 && <p className="text-xs text-muted-foreground">{t("womenLeave.totalCalendar", { n: totalDays })}</p>
                          ) : leaveType === "istirahat_panjang" ? (
                            totalDays > 0 && <p className="text-xs text-muted-foreground">{t("longLeave.totalCalendar", { n: totalDays })}</p>
                          ) : totalDays > 0 && (
                            <p className="text-xs text-muted-foreground">
                              Total: {totalDays} hari kerja (tidak termasuk Sabtu, Minggu & libur nasional)
                            </p>
                          )}
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {leaveType === "cuti_tahunan" && (
                      <p className="text-xs text-muted-foreground -mt-2">
                        Sisa cuti tahun ini hangus pada 31 Desember. Cuti bertanggal tahun berikutnya memakai jatah tahun tersebut.
                      </p>
                    )}

                    {leaveType === "cuti_tahunan" && yearBreakdown && yearBreakdown.length > 0 && (
                      <Alert variant={yearBreakdownError ? "destructive" : "default"} className="py-2">
                        <Info className="h-4 w-4" />
                        <AlertDescription>
                          <div className="space-y-1">
                            {yearBreakdown.map((b) => (
                              <div key={b.year} className="flex items-center justify-between text-xs">
                                <span>Tahun {b.year}: {b.days} hari</span>
                                <span className={b.sufficient ? "text-muted-foreground" : "text-destructive font-medium"}>
                                  {b.expired ? "sudah hangus" : `sisa saldo ${b.available} hari`}
                                </span>
                              </div>
                            ))}
                          </div>
                        </AlertDescription>
                      </Alert>
                    )}

                    {leaveType === "sakit" && sickRulesActive && (
                      <div className="space-y-2">
                        <Label className="text-sm font-medium leading-none">Surat Dokter / Telemedicine</Label>
                        <Select value={sickLetter} onValueChange={(v) => setSickLetter(v as SickLetter)}>
                          <SelectTrigger><SelectValue placeholder="Pilih status surat dokter" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="with_letter">Ada, saya lampirkan sekarang</SelectItem>
                            <SelectItem value="letter_pending">Menyusul (maks 1 hari kerja setelah masuk kembali)</SelectItem>
                            <SelectItem value="without_letter">
                              Tanpa surat ({sickStatus?.used_times ?? 0} dari {sickStatus?.max_times} kali terpakai)
                            </SelectItem>
                          </SelectContent>
                        </Select>
                        {sickLetter === "without_letter" && eligibility?.sickWithoutLetterUnpaid && (
                          <Alert variant="destructive">
                            <AlertCircle className="h-4 w-4" />
                            <AlertDescription className="text-xs">{t("leaveEligibility.sickWithoutLetterUnpaid")}</AlertDescription>
                          </Alert>
                        )}
                        {sickLetter === "with_letter" && (
                          <div className="flex items-center gap-2">
                            <Paperclip className="h-4 w-4 text-muted-foreground shrink-0" />
                            <Input type="file" accept="image/*,.pdf" onChange={(e) => setAttachmentFile(e.target.files?.[0] || null)} />
                          </div>
                        )}
                        <p className="text-xs text-muted-foreground">
                          {sickLetter === "letter_pending"
                            ? "Pengajuan berstatus menunggu surat dokter. Unggah surat di Riwayat Pengajuan; tanpa surat sampai batas waktu, pengajuan diproses sebagai sakit tanpa surat."
                            : sickLetter === "without_letter"
                              ? `Maks ${sickStatus?.max_days} hari kerja berturut-turut. Mengurangi sisa cuti tahunan; bila cuti habis atau belum timbul, dihitung izin tanpa upah.`
                              : "Sakit dengan surat dokter/telemedicine tidak dibatasi jumlah harinya dan tidak mengurangi cuti."}
                        </p>
                      </div>
                    )}

                    {leaveType === "izin_khusus" && (selectedSpecialType?.max_extension_days ?? 0) > 0 && (
                      <div className="space-y-2">
                        <Label className="text-sm font-medium leading-none">Perpanjangan (hari kerja)</Label>
                        <Select value={String(extensionDays)} onValueChange={(v) => setExtensionDays(Number(v))}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {Array.from({ length: (selectedSpecialType?.max_extension_days ?? 0) + 1 }, (_, i) => (
                              <SelectItem key={i} value={String(i)}>{i === 0 ? "Tanpa perpanjangan" : `+${i} hari`}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">
                          Maks {selectedSpecialType?.max_extension_days} hari, dengan persetujuan atasan. Dibayar penuh dan tidak memotong cuti.
                        </p>
                      </div>
                    )}

                    {leaveType === "izin_khusus" && (selectedSpecialType?.requires_document || selectedSpecialType?.manual_duration) && (
                      <div className="space-y-2">
                        <Label htmlFor="attachment" className="text-sm font-medium leading-none">
                          Lampiran Dokumen Pendukung <span className="text-destructive">*</span>
                        </Label>
                        <div className="flex items-center gap-2">
                          <Paperclip className="h-4 w-4 text-muted-foreground shrink-0" />
                          <Input
                            id="attachment"
                            type="file"
                            accept="image/*,.pdf"
                            onChange={(e) => setAttachmentFile(e.target.files?.[0] || null)}
                          />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Contoh: surat nikah, akta kelahiran/kematian, atau dokumen pendukung lainnya (gambar/PDF).
                        </p>
                      </div>
                    )}

                    {needsWomenAttachment && (
                      <div className="space-y-2">
                        <Label htmlFor="women-attachment" className="text-sm font-medium leading-none">
                          {t("womenLeave.attachmentLabel")} <span className="text-destructive">*</span>
                        </Label>
                        <div className="flex items-center gap-2">
                          <Paperclip className="h-4 w-4 text-muted-foreground shrink-0" />
                          <Input id="women-attachment" type="file" accept="image/*,.pdf" onChange={(e) => setAttachmentFile(e.target.files?.[0] || null)} />
                        </div>
                      </div>
                    )}

                    {/* Validation Errors */}
                    {validationErrors.length > 0 && (
                      <Alert variant="destructive">
                        <AlertCircle className="h-4 w-4" />
                        <AlertDescription>
                          <ul className="list-disc list-inside text-xs space-y-1">
                            {validationErrors.map((error, idx) => (
                              <li key={idx}>{error}</li>
                            ))}
                          </ul>
                        </AlertDescription>
                      </Alert>
                    )}

                    <FormField
                      control={form.control}
                      name="reason"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Alasan</FormLabel>
                          <FormControl>
                            <Textarea
                              rows={4}
                              placeholder={t("leaveEligibility.reasonPlaceholder")}
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {leaveType !== "lupa_absen" && (
                    <div className="border-t pt-4 space-y-4">
                      <div>
                        <p className="text-sm font-semibold">Pendelegasian Tugas</p>
                        <p className="text-xs text-muted-foreground">
                          Wajib diisi. Pilih rekan dari departemen <strong>{profile?.departemen}</strong> yang akan menggantikan tugas Anda selama cuti.
                        </p>
                      </div>

                      <FormField
                        control={form.control}
                        name="delegatedTo"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Karyawan Pengganti</FormLabel>
                            <Select onValueChange={field.onChange} value={field.value}>
                              <FormControl>
                                <SelectTrigger>
                                  <SelectValue placeholder={colleagues.length === 0 ? "Tidak ada rekan di departemen Anda" : "Pilih karyawan pengganti"} />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                {colleagues.map((c) => (
                                  <SelectItem key={c.id} value={c.id}>
                                    {c.full_name} - {c.jabatan}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="delegationNotes"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Detail Tugas yang Didelegasikan</FormLabel>
                            <FormControl>
                              <Textarea
                                rows={3}
                                placeholder="Tuliskan tugas-tugas yang akan didelegasikan selama cuti..."
                                {...field}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>
                    )}


                    <Button
                      type="submit"
                      className="w-full"
                      disabled={isSubmitting || validationErrors.length > 0 || Boolean(yearBreakdownError)}
                    >
                      {isSubmitting ? "Mengirim..." : "Kirim Pengajuan"}
                    </Button>
                  </form>
                </Form>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <AlertDialog open={!!forfeitConfirm} onOpenChange={(open) => { if (!open) setForfeitConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("longLeave.confirm.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("longLeave.confirm.desc", { year: forfeitConfirm?.year, n: forfeitConfirm?.days })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("longLeave.confirm.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { const d = forfeitConfirm?.data; setForfeitConfirm(null); if (d) void submitRequest(d); }}>
              {t("longLeave.confirm.ok")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <EmployeeBottomNav />
    </div>
  );
};

export default LeaveRequest;
