import DashboardLayout from "@/components/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Plus, Search, Download, MoreVertical, Upload, User, Pencil, Eye, Mail, Phone, MapPin, Calendar, Briefcase, Building2, KeyRound, Shield, ShieldCheck, Archive, Users } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTablePagination } from "@/components/ui/data-table-pagination";
import { EmployeeDetailDialog } from "@/components/EmployeeDetailDialog";
import FinalSettlementDialog from "@/components/FinalSettlementDialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useState, useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useDepartmentJabatan } from "@/hooks/useDepartmentJabatan";
import { employeeSchema, employeeEditSchema } from "@/lib/validationSchemas";
import { compressEmployeePhoto, blobToFile } from "@/lib/imageCompression";
import logger from "@/lib/logger";
import { exportToExcelFile } from "@/lib/excelExport";
import { isHybridWorkType, normalizeWorkType, workTypeLabel } from "@/lib/workType";
import { FixedAttendanceField } from "@/components/FixedAttendanceField";
import { useFixedAttendancePolicy } from "@/hooks/useFixedAttendancePolicy";
import { defaultFixedAttendanceFor } from "@/lib/fixedAttendanceAllowance";
import { useTranslation } from "react-i18next";
import {
  getMaxProbationEndDate, getProbationWageWarnings, isOnProbation, translateContractRpcError, validateProbation,
} from "@/lib/contractExtension";
import { loadProbationPolicy, todayWib } from "@/lib/contractPolicyData";
import { getFullMonthlyWage } from "@/lib/payrollPolicy";
import { findGrade, getWageScaleWarnings, wageBaseline, type WageWarning } from "@/lib/wageScale";
import { loadBpjsConfig, loadWageScalePolicy, type WageScalePolicy } from "@/lib/wageScaleData";
import { EMPLOYMENT_RELATIONS, employmentRelationOf, hasEmployeeRights } from "@/lib/employmentRelation";
import { getPolicyParameter } from "@/lib/policyParameterData";
import { OVERTIME_EXEMPT_KEY, exemptWageViolations, parseExemptPositions } from "@/lib/overtimeEligibility";
import { loadJabatanWageData } from "@/lib/overtimeEligibilityData";
import type { BPJSRatesConfig } from "@/lib/payrollCalculation";

const Employees = () => {
  const { departments: DEPARTMENT_OPTIONS, jabatanOptions: JABATAN_OPTIONS } = useDepartmentJabatan();
  const [employees, setEmployees] = useState<any[]>([]);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [isDetailDialogOpen, setIsDetailDialogOpen] = useState(false);
  const [isResetPasswordDialogOpen, setIsResetPasswordDialogOpen] = useState(false);
  const [resetPasswordEmployee, setResetPasswordEmployee] = useState<any>(null);
  const [newPassword, setNewPassword] = useState("");
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [isSetAdminDialogOpen, setIsSetAdminDialogOpen] = useState(false);
  const [setAdminEmployee, setSetAdminEmployee] = useState<any>(null);
  const [isSettingAdmin, setIsSettingAdmin] = useState(false);
  const [employeeRoles, setEmployeeRoles] = useState<Record<string, string>>({});
  const [adminAccountIds, setAdminAccountIds] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<"active" | "archive">("active");
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<any>(null);
  const [viewingEmployee, setViewingEmployee] = useState<any>(null);
  const [settlementEmployee, setSettlementEmployee] = useState<any>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editFileInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const { t } = useTranslation();
  const [probationPolicy, setProbationPolicy] = useState<Awaited<ReturnType<typeof loadProbationPolicy>>>({
    maxMonths: null, minPercent: null, umkByRegion: null,
  });
  const [wageScalePolicy, setWageScalePolicy] = useState<WageScalePolicy>({ gradeRanges: [], umkByRegion: {}, basicMinPercent: null });
  const [directorsGetRights, setDirectorsGetRights] = useState(true);
  const [bpjsWageConfig, setBpjsWageConfig] = useState<BPJSRatesConfig | undefined>(undefined);

  const [formData, setFormData] = useState({
    email: "",
    password: "",
    nik: "",
    full_name: "",
    jabatan: "",
    departemen: "",
    phone: "",
    address: "",
    join_date: new Date().toISOString().split('T')[0],
    work_type: "wfo",
    tunjangan_kehadiran_tetap: "",
  });
  // Nilai awal tunjangan tetap kehadiran dari parameter; berhenti mengikuti default setelah diubah manual.
  const fixedAttendancePolicy = useFixedAttendancePolicy();
  const [fixedAttendanceTouched, setFixedAttendanceTouched] = useState(false);

  const [editFormData, setEditFormData] = useState({
    email: "",
    nik: "",
    full_name: "",
    jabatan: "",
    departemen: "",
    phone: "",
    address: "",
    status: "",
    work_type: "wfo",
    basic_salary: "",
    ptkp_status: "TK/0",
    tunjangan_komunikasi: "",
    tunjangan_jabatan: "",
    tunjangan_operasional: "",
    tunjangan_kehadiran_tetap: "",
    bpjs_kesehatan_enabled: true,
    bpjs_ketenagakerjaan_enabled: true,
    contract_type: "permanent",
    probation_end_date: "",
    wage_grade: "",
    gender: "",
    employment_relation: "pekerja",
    jabatan_effective_from: "",
    npwp: "",
    bank_name: "",
    bank_account_number: "",
    join_date: "",
    resign_date: "",
    leave_active: true,
    annual_leave_quota: "12",
    remaining_leave: "12",
  });

  useEffect(() => {
    fetchEmployees();
    fetchEmployeeRoles();
  }, []);

  // Parameter masa percobaan & UMK pada tanggal masuk (fallback hari ini).
  useEffect(() => {
    if (!isEditDialogOpen) return;
    let cancelled = false;
    loadProbationPolicy(editFormData.join_date || todayWib())
      .then(async (policy) => (policy.maxMonths == null ? loadProbationPolicy(todayWib()) : policy))
      .then((policy) => { if (!cancelled) setProbationPolicy(policy); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [isEditDialogOpen, editFormData.join_date]);

  // Skala upah & UMK yang berlaku hari ini (kosong sebelum kebijakan 2027 → tanpa peringatan).
  useEffect(() => {
    if (!isEditDialogOpen) return;
    let cancelled = false;
    Promise.all([loadWageScalePolicy(todayWib()), loadBpjsConfig()])
      .then(([policy, bpjs]) => { if (!cancelled) { setWageScalePolicy(policy); setBpjsWageConfig(bpjs); } })
      .catch(() => undefined);
    getPolicyParameter<boolean>("board.directors_get_employee_rights", todayWib())
      .then((v) => { if (!cancelled) setDirectorsGetRights(v !== false); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [isEditDialogOpen]);

  /** Upah tetap penuh (gaji pokok + tunjangan tetap sesuai flag komponen tetap). */
  const fixedWageOf = (p: { basic_salary?: unknown; tunjangan_jabatan?: unknown; tunjangan_operasional?: unknown; tunjangan_kehadiran_tetap?: unknown }) =>
    getFullMonthlyWage({
      basic_salary: Number(p.basic_salary) || 0,
      tunjangan_jabatan: Number(p.tunjangan_jabatan) || 0,
      tunjangan_operasional: Number(p.tunjangan_operasional) || 0,
      tunjangan_kehadiran_tetap: Number(p.tunjangan_kehadiran_tetap) || 0,
    }, "basic_plus_fixed", bpjsWageConfig);

  /** Peringatan skala upah untuk isian form edit; akun super admin tidak dinilai. */
  const editWageWarnings = (withPrevious: boolean): WageWarning[] => {
    if (!editingEmployee || adminAccountIds.has(editingEmployee.id)) return [];
    // Komisaris (dan Direksi bila parameter = Tidak) bukan pekerja: tanpa peringatan UMK/grade.
    if (!hasEmployeeRights({ employment_relation: editFormData.employment_relation }, directorsGetRights)) return [];
    const prevWage = fixedWageOf(editingEmployee);
    return getWageScaleWarnings({
      fixedWage: fixedWageOf(editFormData),
      basicSalary: Number(editFormData.basic_salary) || 0,
      gradeCode: editFormData.wage_grade || null,
      ...wageScalePolicy,
      previous: withPrevious && prevWage > 0 ? wageBaseline(prevWage, Number(editingEmployee.basic_salary) || 0) : null,
    });
  };
  const warnExemptWageScale = async (jabatan: string) => {
    try {
      const [positions, data] = await Promise.all([
        getPolicyParameter(OVERTIME_EXEMPT_KEY, todayWib()),
        loadJabatanWageData(),
      ]);
      const issues = exemptWageViolations(data.rows, parseExemptPositions(positions))
        .filter((w) => w.jabatan === jabatan || w.entitledJabatan === jabatan);
      if (issues.length === 0) return;
      toast({
        title: t("overtimeExempt.wageRule"),
        description: issues.map((w) => t("overtimeExempt.wageIssue", { jabatan: w.jabatan, entitled: w.entitledJabatan })).join(" "),
      });
    } catch {
      // peringatan saja
    }
  };
  const formatIdr = (n: unknown) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(Number(n) || 0);
  const wageWarningText = (w: WageWarning) => t(w.key, {
    ...w.values,
    ...(w.values?.amount != null ? { amount: formatIdr(w.values.amount) } : {}),
    ...(w.values?.from != null ? { from: formatIdr(w.values.from), to: formatIdr(w.values.to) } : {}),
  });

  useEffect(() => {
    if (!isDialogOpen || fixedAttendanceTouched || !fixedAttendancePolicy) return;
    const amount = defaultFixedAttendanceFor(formData.work_type, fixedAttendancePolicy.defaultAmount, fixedAttendancePolicy.excludedWorkTypes);
    const next = amount > 0 ? String(amount) : "";
    setFormData((prev) => (prev.tunjangan_kehadiran_tetap === next ? prev : { ...prev, tunjangan_kehadiran_tetap: next }));
  }, [isDialogOpen, formData.work_type, fixedAttendanceTouched, fixedAttendancePolicy]);

  const fetchEmployeeRoles = async () => {
    const { data } = await supabase
      .from('user_roles')
      .select('user_id, role');
    
    if (data) {
      const rolesMap: Record<string, string> = {};
      data.forEach((item) => {
        rolesMap[item.user_id] = item.role;
      });
      setEmployeeRoles(rolesMap);
      setAdminAccountIds(new Set(data.filter((item) => item.role === "admin").map((item) => item.user_id)));
    }
  };

  const fetchEmployees = async () => {
    const { data } = await supabase
      .from('profiles')
      .select('*')
      .order('created_at', { ascending: false });
    
    if (data) {
      // Generate signed URLs for all employee photos
      const employeesWithSignedUrls = await Promise.all(
        data.map(async (emp) => {
          if (emp.photo_url) {
            const signedUrl = await getSignedPhotoUrl(emp.photo_url);
            return { ...emp, photo_url: signedUrl };
          }
          return emp;
        })
      );
      setEmployees(employeesWithSignedUrls);
    }
  };

  // Helper to get signed URL for employee photos
  const getSignedPhotoUrl = async (filePath: string): Promise<string | null> => {
    if (!filePath) return null;
    
    // If it's already a full URL (legacy data), try to extract the path
    if (filePath.startsWith('http')) {
      const match = filePath.match(/employee-photos\/(.+)$/);
      if (match) {
        filePath = match[1];
      } else {
        return filePath; // Return as-is if we can't parse it
      }
    }
    
    const { data, error } = await supabase.storage
      .from('employee-photos')
      .createSignedUrl(filePath, 3600); // 1 hour expiry
    
    if (error) {
      logger.error('Error creating signed URL:', error);
      return null;
    }
    
    return data.signedUrl;
  };

  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>, isEdit = false) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        toast({
          title: "File terlalu besar",
          description: "Maksimal ukuran foto 5MB",
          variant: "destructive",
        });
        return;
      }
      setPhotoFile(file);
      const reader = new FileReader();
      reader.onloadend = () => {
        setPhotoPreview(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const uploadPhoto = async (userId: string): Promise<string | null> => {
    if (!photoFile) return null;

    try {
      // Compress the photo before uploading
      const compressedBlob = await compressEmployeePhoto(photoFile);
      const compressedFile = blobToFile(compressedBlob, `${userId}.jpg`);
      
      const filePath = `photos/${userId}.jpg`;

      const { error: uploadError } = await supabase.storage
        .from('employee-photos')
        .upload(filePath, compressedFile, { upsert: true });

      if (uploadError) throw uploadError;

      // Return the file path - we'll generate signed URLs when displaying
      return filePath;
    } catch (error) {
      logger.error('Error uploading photo:', error);
      throw error;
    }
  };
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [editFormErrors, setEditFormErrors] = useState<Record<string, string>>({});

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErrors({});

    // Validate input
    const result = employeeSchema.safeParse(formData);
    if (!result.success) {
      const errors: Record<string, string> = {};
      result.error.errors.forEach((err) => {
        const field = err.path[0] as string;
        errors[field] = err.message;
      });
      setFormErrors(errors);
      toast({
        title: "Validasi Gagal",
        description: "Periksa kembali data yang dimasukkan",
        variant: "destructive",
      });
      return;
    }

    setIsUploading(true);

    try {
      // Use admin edge function to create user without auto-login
      const { data, error } = await supabase.functions.invoke('admin-create-user', {
        body: {
          email: result.data.email,
          password: result.data.password,
          userData: {
            nik: result.data.nik,
            full_name: result.data.full_name,
            jabatan: result.data.jabatan,
            departemen: result.data.departemen,
            phone: formData.phone,
            address: formData.address,
            join_date: formData.join_date,
            work_type: formData.work_type,
          }
        }
      });

      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      const userId = data?.userId;

      // Tunjangan Tetap Kehadiran disimpan setelah akun dibuat (edge function hanya menerima data dasar).
      const fixedAttendance = Number(formData.tunjangan_kehadiran_tetap) || 0;
      if (userId && fixedAttendance > 0) {
        const { error: faError } = await supabase.from('profiles')
          .update({ tunjangan_kehadiran_tetap: fixedAttendance }).eq('id', userId);
        if (faError) throw faError;
      }

      // Upload photo if exists
      if (userId && photoFile) {
        const photoUrl = await uploadPhoto(userId);
        if (photoUrl) {
          await supabase
            .from('profiles')
            .update({ photo_url: photoUrl })
            .eq('id', userId);
        }
      }

      toast({
        title: "Berhasil",
        description: "Karyawan berhasil ditambahkan",
      });

      setIsDialogOpen(false);
      resetForm();
      fetchEmployees();
      fetchEmployeeRoles();
    } catch (error: any) {
      toast({
        title: "Gagal Menambahkan Karyawan",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setIsUploading(false);
    }
  };

  const handleEditEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmployee) return;
    setEditFormErrors({});

    // Validate input
    const result = employeeEditSchema.safeParse(editFormData);
    if (!result.success) {
      const errors: Record<string, string> = {};
      result.error.errors.forEach((err) => {
        const field = err.path[0] as string;
        errors[field] = err.message;
      });
      setEditFormErrors(errors);
      toast({
        title: "Validasi Gagal",
        description: "Periksa kembali data yang dimasukkan",
        variant: "destructive",
      });
      return;
    }

    const probationError = validateProbation({
      contractType: editFormData.contract_type,
      joinDate: editFormData.join_date || editingEmployee.join_date,
      probationEndDate: editFormData.contract_type === "contract" ? null : editFormData.probation_end_date || null,
      maxMonths: probationPolicy.maxMonths,
    });
    if (probationError) {
      const message = t(probationError.key, probationError.values);
      setEditFormErrors({ probation_end_date: message });
      toast({ title: "Validasi Gagal", description: message, variant: "destructive" });
      return;
    }

    // Extra validation: resign_date wajib jika status Resigned
    if (editFormData.status === "Resigned" && !editFormData.resign_date) {
      setEditFormErrors({ resign_date: "Tanggal resign wajib diisi untuk status Resigned" });
      toast({
        title: "Tanggal Resign Diperlukan",
        description: "Mohon isi tanggal resign untuk karyawan dengan status Resigned",
        variant: "destructive",
      });
      return;
    }

    setIsUploading(true);

    try {
      let photoUrl = editingEmployee.photo_url;
      
      if (photoFile) {
        photoUrl = await uploadPhoto(editingEmployee.id);
      }

      // Update email via edge function if changed
      if (result.data.email !== editingEmployee.email) {
        const { data: emailResult, error: emailError } = await supabase.functions.invoke('admin-update-email', {
          body: {
            userId: editingEmployee.id,
            newEmail: result.data.email,
          }
        });
        if (emailError) throw emailError;
        if (emailResult?.error) throw new Error(emailResult.error);
      }

      const { error } = await supabase
        .from('profiles')
        .update({
          nik: result.data.nik,
          full_name: result.data.full_name,
          jabatan: result.data.jabatan,
          departemen: result.data.departemen,
          phone: result.data.phone || null,
          address: result.data.address || null,
          status: result.data.status,
          photo_url: photoUrl,
          work_type: editFormData.work_type,
          basic_salary: (result.data.basic_salary ?? (Number(editFormData.basic_salary) || 0)),
          ptkp_status: editFormData.ptkp_status || "TK/0",
          tunjangan_komunikasi: (result.data.tunjangan_komunikasi ?? (Number(editFormData.tunjangan_komunikasi) || 0)),
          tunjangan_jabatan: (result.data.tunjangan_jabatan ?? (Number(editFormData.tunjangan_jabatan) || 0)),
          tunjangan_operasional: (result.data.tunjangan_operasional ?? (Number(editFormData.tunjangan_operasional) || 0)),
          tunjangan_kehadiran_tetap: (result.data.tunjangan_kehadiran_tetap ?? (Number(editFormData.tunjangan_kehadiran_tetap) || 0)),
           bpjs_kesehatan_enabled: editFormData.bpjs_kesehatan_enabled,
           bpjs_ketenagakerjaan_enabled: editFormData.bpjs_ketenagakerjaan_enabled,
          contract_type: editFormData.contract_type,
          probation_end_date: editFormData.contract_type === "contract" ? null : editFormData.probation_end_date || null,
          wage_grade: editFormData.wage_grade || null,
          gender: editFormData.gender || null,
          employment_relation: editFormData.employment_relation || "pekerja",
          // Riwayat jabatan (aturan lembur per tanggal): tanggal berlaku jabatan baru, default hari ini.
          ...(result.data.jabatan !== editingEmployee.jabatan
            ? { jabatan_effective_from: editFormData.jabatan_effective_from || todayWib() }
            : {}),
          annual_leave_quota: editFormData.leave_active ? (Number(editFormData.annual_leave_quota) || 12) : 0,
          remaining_leave: editFormData.leave_active ? (Number(editFormData.remaining_leave) || 0) : 0,
          npwp: result.data.npwp || null,
          bank_name: result.data.bank_name || null,
          bank_account_number: result.data.bank_account_number || null,
          join_date: editFormData.join_date || undefined,
          resign_date: editFormData.status === "Resigned" ? editFormData.resign_date : null,
        })
        .eq('id', editingEmployee.id);

      if (error) throw error;

      // PP 35/2021 Pasal 27: jabatan tanpa lembur harus berupah lebih tinggi (peringatan, tidak memblokir).
      warnExemptWageScale(result.data.jabatan);

      // Peringatan skala upah tidak memblokir penyimpanan.
      const savedWarnings = editWageWarnings(true);
      if (savedWarnings.length > 0) {
        toast({
          title: t("wageScale.toast.savedTitle"),
          description: savedWarnings.map(wageWarningText).join(" "),
          variant: savedWarnings.some((w) => w.severity === "red") ? "destructive" : "default",
        });
      } else {
        toast({
          title: "Berhasil",
          description: "Data karyawan berhasil diperbarui",
        });
      }

      setIsEditDialogOpen(false);
      setEditingEmployee(null);
      resetForm();
      fetchEmployees();
    } catch (error: any) {
      toast({
        title: "Gagal Memperbarui",
        description: (() => {
          const m = translateContractRpcError(error.message);
          return m.key === "contract.errors.raw" || m.key === "contract.errors.unknown" ? error.message : t(m.key, m.values);
        })(),
        variant: "destructive",
      });
    } finally {
      setIsUploading(false);
    }
  };

  const openEditDialog = (employee: any) => {
    setEditingEmployee(employee);
    setEditFormData({
      email: employee.email || "",
      nik: employee.nik,
      full_name: employee.full_name,
      jabatan: employee.jabatan,
      departemen: employee.departemen,
      phone: employee.phone || "",
      address: employee.address || "",
      status: employee.status || "Active",
      work_type: normalizeWorkType(employee.work_type),
      basic_salary: String(employee.basic_salary || ""),
      ptkp_status: employee.ptkp_status || "TK/0",
      tunjangan_komunikasi: String(employee.tunjangan_komunikasi || ""),
      tunjangan_jabatan: String(employee.tunjangan_jabatan || ""),
      tunjangan_operasional: String(employee.tunjangan_operasional || ""),
      tunjangan_kehadiran_tetap: String(employee.tunjangan_kehadiran_tetap || ""),
      bpjs_kesehatan_enabled: employee.bpjs_kesehatan_enabled !== false,
      bpjs_ketenagakerjaan_enabled: employee.bpjs_ketenagakerjaan_enabled !== false,
      contract_type: employee.contract_type || "permanent",
      probation_end_date: employee.probation_end_date || "",
      wage_grade: employee.wage_grade || "",
      gender: employee.gender || "",
      employment_relation: employmentRelationOf(employee),
      jabatan_effective_from: "",
      npwp: employee.npwp || "",
      bank_name: employee.bank_name || "",
      bank_account_number: employee.bank_account_number || "",
      join_date: employee.join_date || "",
      resign_date: employee.resign_date || "",
      leave_active: (employee.annual_leave_quota ?? 12) > 0,
      annual_leave_quota: String(employee.annual_leave_quota ?? 12),
      remaining_leave: String(employee.remaining_leave ?? 12),
    });
    setPhotoPreview(employee.photo_url);
    setPhotoFile(null);
    setEditFormErrors({});
    setIsEditDialogOpen(true);
  };

  const openDetailDialog = (employee: any) => {
    setViewingEmployee(employee);
    setIsDetailDialogOpen(true);
  };

  const resetForm = () => {
    setFormData({
      email: "",
      password: "",
      nik: "",
      full_name: "",
      jabatan: "",
      departemen: "",
      phone: "",
      address: "",
      join_date: new Date().toISOString().split('T')[0],
      work_type: "wfo",
      tunjangan_kehadiran_tetap: "",
    });
    setFixedAttendanceTouched(false);
    setEditFormData({
      email: "",
      nik: "",
      full_name: "",
      jabatan: "",
      departemen: "",
      phone: "",
      address: "",
      status: "",
      work_type: "wfo",
      basic_salary: "",
      ptkp_status: "TK/0",
      tunjangan_komunikasi: "",
      tunjangan_jabatan: "",
      tunjangan_operasional: "",
      tunjangan_kehadiran_tetap: "",
      bpjs_kesehatan_enabled: true,
      bpjs_ketenagakerjaan_enabled: true,
      contract_type: "permanent",
      probation_end_date: "",
      wage_grade: "",
      gender: "",
      employment_relation: "pekerja",
      jabatan_effective_from: "",
      npwp: "",
      bank_name: "",
      bank_account_number: "",
      join_date: "",
      resign_date: "",
      leave_active: true,
      annual_leave_quota: "12",
      remaining_leave: "12",
    });
    setPhotoFile(null);
    setPhotoPreview(null);
    setFormErrors({});
    setEditFormErrors({});
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Yakin ingin menghapus karyawan ini?")) return;

    const { error } = await supabase
      .from('profiles')
      .delete()
      .eq('id', id);

    if (error) {
      toast({
        title: "Gagal Menghapus",
        description: error.message,
        variant: "destructive",
      });
    } else {
      toast({
        title: "Berhasil",
        description: "Karyawan berhasil dihapus",
      });
      fetchEmployees();
    }
  };

  const openResetPasswordDialog = (employee: any) => {
    setResetPasswordEmployee(employee);
    setNewPassword("");
    setIsResetPasswordDialogOpen(true);
  };

  const handleAdminResetPassword = async () => {
    if (!resetPasswordEmployee || !newPassword) {
      toast({
        title: "Password Diperlukan",
        description: "Masukkan password baru",
        variant: "destructive",
      });
      return;
    }

    // Validate password with same requirements as backend (admin-reset-password edge function)
    // Minimum 8 characters, at least one uppercase, one lowercase, one number, one special character
    const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]).{8,}$/;
    if (!passwordRegex.test(newPassword)) {
      toast({
        title: "Password Lemah",
        description: "Password minimal 8 karakter dengan huruf besar, huruf kecil, angka, dan simbol (!@#$%^&*)",
        variant: "destructive",
      });
      return;
    }

    setIsResettingPassword(true);

    try {
      const { data, error } = await supabase.functions.invoke('admin-reset-password', {
        body: {
          userId: resetPasswordEmployee.id,
          newPassword: newPassword,
        },
      });

      if (error) throw error;

      toast({
        title: "Berhasil",
        description: `Password untuk ${resetPasswordEmployee.full_name} berhasil direset`,
      });

      setIsResetPasswordDialogOpen(false);
      setResetPasswordEmployee(null);
      setNewPassword("");
    } catch (error: any) {
      toast({
        title: "Gagal Reset Password",
        description: error.message || "Terjadi kesalahan",
        variant: "destructive",
      });
    } finally {
      setIsResettingPassword(false);
    }
  };

  const openSetAdminDialog = (employee: any) => {
    setSetAdminEmployee(employee);
    setIsSetAdminDialogOpen(true);
  };

  const handleSetAdminRole = async () => {
    if (!setAdminEmployee) return;

    setIsSettingAdmin(true);

    try {
      const currentRole = employeeRoles[setAdminEmployee.id] || 'employee';
      const newRole = currentRole === 'admin' ? 'employee' : 'admin';

      const { error } = await supabase
        .from('user_roles')
        .update({ role: newRole })
        .eq('user_id', setAdminEmployee.id);

      if (error) throw error;

      toast({
        title: "Berhasil",
        description: `${setAdminEmployee.full_name} sekarang menjadi ${newRole === 'admin' ? 'Admin' : 'Karyawan'}`,
      });

      setIsSetAdminDialogOpen(false);
      setSetAdminEmployee(null);
      fetchEmployeeRoles();
    } catch (error: any) {
      toast({
        title: "Gagal Mengubah Role",
        description: error.message || "Terjadi kesalahan",
        variant: "destructive",
      });
    } finally {
      setIsSettingAdmin(false);
    }
  };

  // Filter by view mode (Aktif vs Arsip) first
  const viewFilteredEmployees = employees.filter((emp) => {
    const status = emp.status || "Active";
    if (viewMode === "active") return status === "Active";
    return status === "Inactive" || status === "Resigned";
  });

  const searchFilteredEmployees = viewFilteredEmployees.filter(emp =>
    emp.full_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    emp.nik.toLowerCase().includes(searchQuery.toLowerCase()) ||
    emp.email.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const activeCount = employees.filter((e) => (e.status || "Active") === "Active").length;
  const archiveCount = employees.filter((e) => e.status === "Inactive" || e.status === "Resigned").length;

  // Reset to page 1 when search changes
  const totalPages = Math.ceil(searchFilteredEmployees.length / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const filteredEmployees = searchFilteredEmployees.slice(startIndex, startIndex + itemsPerPage);

  // Reset page when search query changes
  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setCurrentPage(1);
  };

  const handleViewModeChange = (mode: string) => {
    setViewMode(mode as "active" | "archive");
    setCurrentPage(1);
    setSearchQuery("");
  };

  const [isExporting, setIsExporting] = useState(false);

  const handleExport = async () => {
    if (searchFilteredEmployees.length === 0) {
      toast({
        title: "Tidak Ada Data",
        description: "Tidak ada karyawan yang sesuai filter saat ini untuk diekspor",
        variant: "destructive",
      });
      return;
    }

    setIsExporting(true);
    try {
      const fmtDate = (d?: string | null) => (d ? d.split("T")[0] : "-");
      const fmtNum = (n?: number | string | null) => (n === null || n === undefined || n === "" ? "-" : Number(n));
      const fmtBool = (b?: boolean | null) => (b ? "Ya" : "Tidak");

      const data = searchFilteredEmployees.map((emp) => ({
        "NIK": emp.nik || "-",
        "Nama Lengkap": emp.full_name || "-",
        "Email": emp.email || "-",
        "Jabatan": emp.jabatan || "-",
        "Departemen": emp.departemen || "-",
        "Telepon": emp.phone || "-",
        "Alamat": emp.address || "-",
        "Status": emp.status || "Active",
        "Tipe Kerja": workTypeLabel(emp.work_type),
        "Tanggal Masuk": fmtDate(emp.join_date),
        "Tanggal Resign": emp.resign_date ? fmtDate(emp.resign_date) : "-",
        "Keterangan Resign": emp.resign_notes || "-",
        "Catatan": emp.notes || "-",
        "Tipe Kontrak": emp.contract_type === "contract" ? "Kontrak" : "Tetap",
        "No. Kontrak": emp.contract_number || "-",
        "Mulai Kontrak": emp.contract_start_date ? fmtDate(emp.contract_start_date) : "-",
        "Akhir Kontrak": emp.contract_end_date ? fmtDate(emp.contract_end_date) : "-",
        "Akhir Masa Percobaan": emp.probation_end_date ? fmtDate(emp.probation_end_date) : "-",
        "Gaji Pokok": fmtNum(emp.basic_salary),
        "Status PTKP": emp.ptkp_status || "-",
        "Tunj. Komunikasi": fmtNum(emp.tunjangan_komunikasi),
        "Tunj. Jabatan": fmtNum(emp.tunjangan_jabatan),
        "Tunj. Operasional": fmtNum(emp.tunjangan_operasional),
        "Tunj. Tetap Kehadiran": fmtNum(emp.tunjangan_kehadiran_tetap),
        "BPJS Kesehatan": fmtBool(emp.bpjs_kesehatan_enabled),
        "BPJS Ketenagakerjaan": fmtBool(emp.bpjs_ketenagakerjaan_enabled),
        "NPWP": emp.npwp || "-",
        "Bank": emp.bank_name || "-",
        "No. Rekening": emp.bank_account_number ? `'${emp.bank_account_number}` : "-",
        "Kuota Cuti Tahunan": fmtNum(emp.annual_leave_quota),
        "Sisa Cuti": fmtNum(emp.remaining_leave),
      }));

      const suffix = viewMode === "active" ? "Aktif" : "Arsip";
      await exportToExcelFile(
        data,
        "Data Karyawan",
        `Data_Karyawan_${suffix}_${new Date().toISOString().split("T")[0]}.xlsx`
      );

      toast({
        title: "Export Berhasil",
        description: `${data.length} data karyawan (${suffix.toLowerCase()}) berhasil diekspor ke Excel`,
      });
    } catch (error) {
      logger.error("Error exporting employees:", error);
      toast({
        title: "Export Gagal",
        description: "Terjadi kesalahan saat mengekspor data karyawan",
        variant: "destructive",
      });
    } finally {
      setIsExporting(false);
    }
  };

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .map(n => n[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Data Karyawan</h1>
            <p className="text-muted-foreground mt-1">
              Kelola informasi karyawan PT. Kemika Karya Pratama
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={handleExport} disabled={isExporting}>
              <Download className="h-4 w-4 mr-2" />
              {isExporting ? "Mengekspor..." : "Export"}
            </Button>
            <Dialog open={isDialogOpen} onOpenChange={(open) => {
              setIsDialogOpen(open);
              if (!open) resetForm();
            }}>
              <DialogTrigger asChild>
                <Button>
                  <Plus className="h-4 w-4 mr-2" />
                  Tambah Karyawan
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Tambah Karyawan Baru</DialogTitle>
                  <DialogDescription>
                    Masukkan data karyawan baru
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={handleAddEmployee} className="space-y-4">
                  {/* Photo Upload */}
                  <div className="flex flex-col items-center gap-4">
                    <div 
                      className="relative cursor-pointer group"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Avatar className="h-24 w-24">
                        {photoPreview ? (
                          <AvatarImage src={photoPreview} alt="Preview" />
                        ) : (
                          <AvatarFallback className="bg-muted">
                            <User className="h-10 w-10 text-muted-foreground" />
                          </AvatarFallback>
                        )}
                      </Avatar>
                      <div className="absolute inset-0 rounded-full bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                        <Upload className="h-6 w-6 text-white" />
                      </div>
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handlePhotoSelect(e, false)}
                    />
                    <p className="text-sm text-muted-foreground">
                      Klik untuk upload foto (maks 5MB)
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="nik">NIK *</Label>
                      <Input
                        id="nik"
                        value={formData.nik}
                        onChange={(e) => setFormData({ ...formData, nik: e.target.value })}
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="full_name">Nama Lengkap *</Label>
                      <Input
                        id="full_name"
                        value={formData.full_name}
                        onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="email">Email *</Label>
                      <Input
                        id="email"
                        type="email"
                        value={formData.email}
                        onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="password">Password *</Label>
                      <Input
                        id="password"
                        type="password"
                        value={formData.password}
                        onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                        required
                        minLength={6}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="jabatan">Jabatan *</Label>
                      <Select
                        value={formData.jabatan}
                        onValueChange={(value) => setFormData({ ...formData, jabatan: value })}
                        required
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Pilih Jabatan" />
                        </SelectTrigger>
                        <SelectContent>
                          {JABATAN_OPTIONS.map((jabatan) => (
                            <SelectItem key={jabatan} value={jabatan}>
                              {jabatan}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="departemen">Departemen *</Label>
                      <Select
                        value={formData.departemen}
                        onValueChange={(value) => setFormData({ ...formData, departemen: value })}
                        required
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Pilih Departemen" />
                        </SelectTrigger>
                        <SelectContent>
                          {DEPARTMENT_OPTIONS.map((dept) => (
                            <SelectItem key={dept} value={dept}>
                              {dept}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="phone">Telepon</Label>
                      <Input
                        id="phone"
                        value={formData.phone}
                        onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="join_date">Tanggal Bergabung *</Label>
                      <Input
                        id="join_date"
                        type="date"
                        value={formData.join_date}
                        onChange={(e) => setFormData({ ...formData, join_date: e.target.value })}
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="work_type">Tipe Kerja *</Label>
                      <Select
                        value={formData.work_type}
                        onValueChange={(value) => setFormData({ ...formData, work_type: value })}
                        required
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Pilih Tipe Kerja" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="wfo">WFO (wajib di kantor)</SelectItem>
                          <SelectItem value="hybrid">Hybrid (ke kantor/pelanggan bila ditugaskan)</SelectItem>
                        </SelectContent>
                      </Select>
                      <p className="text-xs text-muted-foreground">
                        Hybrid: tetap wajib absen, boleh di luar area kantor
                      </p>
                    </div>
                    <FixedAttendanceField
                      id="tunjangan_kehadiran_tetap"
                      value={formData.tunjangan_kehadiran_tetap}
                      onChange={(v) => { setFixedAttendanceTouched(true); setFormData({ ...formData, tunjangan_kehadiran_tetap: v }); }}
                      workType={formData.work_type}
                      departemen={formData.departemen}
                    />
                    <div className="space-y-2 col-span-2">
                      <Label htmlFor="address">Alamat</Label>
                      <Input
                        id="address"
                        value={formData.address}
                        onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" onClick={() => setIsDialogOpen(false)}>
                      Batal
                    </Button>
                    <Button type="submit" disabled={isUploading}>
                      {isUploading ? "Menyimpan..." : "Simpan"}
                    </Button>
                  </div>
                </form>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        {/* Edit Employee Dialog */}
        <Dialog open={isEditDialogOpen} onOpenChange={(open) => {
          setIsEditDialogOpen(open);
          if (!open) {
            setEditingEmployee(null);
            resetForm();
          }
        }}>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Edit Data Karyawan</DialogTitle>
              <DialogDescription>
                Perbarui data karyawan
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleEditEmployee} className="space-y-4">
              {/* Photo Upload */}
              <div className="flex flex-col items-center gap-4">
                <div 
                  className="relative cursor-pointer group"
                  onClick={() => editFileInputRef.current?.click()}
                >
                  <Avatar className="h-24 w-24">
                    {photoPreview ? (
                      <AvatarImage src={photoPreview} alt="Preview" />
                    ) : (
                      <AvatarFallback className="bg-muted">
                        <User className="h-10 w-10 text-muted-foreground" />
                      </AvatarFallback>
                    )}
                  </Avatar>
                  <div className="absolute inset-0 rounded-full bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <Pencil className="h-6 w-6 text-white" />
                  </div>
                </div>
                <input
                  ref={editFileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => handlePhotoSelect(e, true)}
                />
                <p className="text-sm text-muted-foreground">
                  Klik untuk ubah foto (maks 5MB)
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="edit_email">Email *</Label>
                  <Input
                    id="edit_email"
                    type="email"
                    value={editFormData.email}
                    onChange={(e) => setEditFormData({ ...editFormData, email: e.target.value })}
                    required
                  />
                  {editFormErrors.email && <p className="text-sm text-destructive">{editFormErrors.email}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_nik">NIK *</Label>
                  <Input
                    id="edit_nik"
                    value={editFormData.nik}
                    onChange={(e) => setEditFormData({ ...editFormData, nik: e.target.value })}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_full_name">Nama Lengkap *</Label>
                  <Input
                    id="edit_full_name"
                    value={editFormData.full_name}
                    onChange={(e) => setEditFormData({ ...editFormData, full_name: e.target.value })}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_jabatan">Jabatan *</Label>
                  <Select
                    value={editFormData.jabatan}
                    onValueChange={(value) => setEditFormData({ ...editFormData, jabatan: value })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Pilih Jabatan" />
                    </SelectTrigger>
                    <SelectContent>
                      {JABATAN_OPTIONS.map((jabatan) => (
                        <SelectItem key={jabatan} value={jabatan}>
                          {jabatan}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {editingEmployee && editFormData.jabatan !== editingEmployee.jabatan && (
                    <div className="space-y-1">
                      <Label htmlFor="edit_jabatan_effective_from" className="text-xs">{t("overtimeExempt.jabatanEffectiveFrom")}</Label>
                      <Input
                        id="edit_jabatan_effective_from"
                        type="date"
                        value={editFormData.jabatan_effective_from || todayWib()}
                        onChange={(e) => setEditFormData({ ...editFormData, jabatan_effective_from: e.target.value })}
                      />
                      <p className="text-xs text-muted-foreground">{t("overtimeExempt.jabatanEffectiveHint")}</p>
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_departemen">Departemen *</Label>
                  <Select
                    value={editFormData.departemen}
                    onValueChange={(value) => setEditFormData({ ...editFormData, departemen: value })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Pilih Departemen" />
                    </SelectTrigger>
                    <SelectContent>
                      {DEPARTMENT_OPTIONS.map((dept) => (
                        <SelectItem key={dept} value={dept}>
                          {dept}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_join_date">Tanggal Bergabung</Label>
                  <Input
                    id="edit_join_date"
                    type="date"
                    value={editFormData.join_date}
                    onChange={(e) => setEditFormData({ ...editFormData, join_date: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_phone">Telepon</Label>
                  <Input
                    id="edit_phone"
                    value={editFormData.phone}
                    onChange={(e) => setEditFormData({ ...editFormData, phone: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_status">Status</Label>
                  <Select
                    value={editFormData.status}
                    onValueChange={(value) => setEditFormData({ ...editFormData, status: value })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Pilih Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Active">Active</SelectItem>
                      <SelectItem value="Inactive">Inactive (Non-aktif Sementara)</SelectItem>
                      <SelectItem value="Resigned">Resigned (Sudah Keluar)</SelectItem>
                    </SelectContent>
                  </Select>
                  {editFormData.status === "Resigned" && (
                    <p className="text-xs text-muted-foreground">
                      Karyawan akan dikecualikan dari absensi, payroll, dan laporan aktif. Akun otomatis logout.
                    </p>
                  )}
                </div>
                {editFormData.status === "Resigned" && (
                  <div className="space-y-2">
                    <Label htmlFor="edit_resign_date">Tanggal Resign *</Label>
                    <Input
                      id="edit_resign_date"
                      type="date"
                      value={editFormData.resign_date}
                      onChange={(e) => {
                        setEditFormData({ ...editFormData, resign_date: e.target.value });
                        if (e.target.value && editFormErrors.resign_date) {
                          const { resign_date, ...rest } = editFormErrors;
                          setEditFormErrors(rest);
                        }
                      }}
                      required
                      aria-invalid={!!editFormErrors.resign_date}
                      className={editFormErrors.resign_date ? "border-destructive focus-visible:ring-destructive" : ""}
                    />
                    {editFormErrors.resign_date ? (
                      <p className="text-sm text-destructive">{editFormErrors.resign_date}</p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Untuk arsip historis & laporan mantan karyawan.
                      </p>
                    )}
                  </div>
                )}
                <div className="space-y-2">
                  <Label htmlFor="edit_work_type">Tipe Kerja *</Label>
                  <Select
                    value={editFormData.work_type}
                    onValueChange={(value) => setEditFormData({ ...editFormData, work_type: value })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Pilih Tipe Kerja" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="wfo">WFO (wajib di kantor)</SelectItem>
                      <SelectItem value="hybrid">Hybrid (ke kantor/pelanggan bila ditugaskan)</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    Hybrid: tetap wajib absen, boleh di luar area kantor
                  </p>
                </div>

                {/* Payroll Info Section */}
                <div className="col-span-2 border-t border-border pt-3 mt-2">
                  <p className="text-sm font-semibold text-muted-foreground mb-3">💰 Informasi Payroll</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_basic_salary">Gaji Pokok (Rp)</Label>
                  <Input
                    id="edit_basic_salary"
                    type="number"
                    min="0"
                    placeholder="0"
                    value={editFormData.basic_salary}
                    onChange={(e) => setEditFormData({ ...editFormData, basic_salary: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_gender">{t("womenLeave.gender.label")}</Label>
                  <Select
                    value={editFormData.gender || "none"}
                    onValueChange={(value) => setEditFormData({ ...editFormData, gender: value === "none" ? "" : value })}
                  >
                    <SelectTrigger id="edit_gender"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t("womenLeave.gender.unset")}</SelectItem>
                      <SelectItem value="L">{t("womenLeave.gender.L")}</SelectItem>
                      <SelectItem value="P">{t("womenLeave.gender.P")}</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">{t("womenLeave.gender.hint")}</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_employment_relation">{t("employmentRelation.label")}</Label>
                  <Select
                    value={editFormData.employment_relation || "pekerja"}
                    onValueChange={(value) => setEditFormData({ ...editFormData, employment_relation: value })}
                  >
                    <SelectTrigger id="edit_employment_relation"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {EMPLOYMENT_RELATIONS.map((r) => <SelectItem key={r} value={r}>{t(`employmentRelation.${r}`)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">{t("employmentRelation.hint")}</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_wage_grade">{t("wageScale.grade.label")}</Label>
                  <Select
                    value={editFormData.wage_grade || "none"}
                    onValueChange={(value) => setEditFormData({ ...editFormData, wage_grade: value === "none" ? "" : value })}
                  >
                    <SelectTrigger id="edit_wage_grade">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t("wageScale.grade.none")}</SelectItem>
                      {wageScalePolicy.gradeRanges.map((g) => (
                        <SelectItem key={g.grade} value={g.grade}>{g.grade}</SelectItem>
                      ))}
                      {editFormData.wage_grade && !findGrade(wageScalePolicy.gradeRanges, editFormData.wage_grade) && (
                        <SelectItem value={editFormData.wage_grade}>{editFormData.wage_grade}</SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                  {(() => {
                    const g = findGrade(wageScalePolicy.gradeRanges, editFormData.wage_grade);
                    return g ? <p className="text-xs text-muted-foreground">{t("wageScale.grade.range", { min: formatIdr(g.min), max: formatIdr(g.max) })}</p> : null;
                  })()}
                  {wageScalePolicy.gradeRanges.length === 0 && (
                    <p className="text-xs text-muted-foreground">{t("wageScale.grade.notSet")}</p>
                  )}
                  {editWageWarnings(true).map((w) => (
                    <p key={w.key + String(w.values?.region ?? "")}
                      className={w.severity === "red" ? "text-xs text-destructive" : "text-xs text-amber-700 dark:text-amber-300"}>
                      {wageWarningText(w)}
                    </p>
                  ))}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_ptkp_status">Status PTKP</Label>
                  <Select
                    value={editFormData.ptkp_status}
                    onValueChange={(value) => setEditFormData({ ...editFormData, ptkp_status: value })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Pilih PTKP" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="TK/0">TK/0 - Tidak Kawin</SelectItem>
                      <SelectItem value="TK/1">TK/1 - Tidak Kawin, 1 Tanggungan</SelectItem>
                      <SelectItem value="TK/2">TK/2 - Tidak Kawin, 2 Tanggungan</SelectItem>
                      <SelectItem value="TK/3">TK/3 - Tidak Kawin, 3 Tanggungan</SelectItem>
                      <SelectItem value="K/0">K/0 - Kawin, 0 Tanggungan</SelectItem>
                      <SelectItem value="K/1">K/1 - Kawin, 1 Tanggungan</SelectItem>
                      <SelectItem value="K/2">K/2 - Kawin, 2 Tanggungan</SelectItem>
                      <SelectItem value="K/3">K/3 - Kawin, 3 Tanggungan</SelectItem>
                      <SelectItem value="K/I/0">K/I/0 - Kawin, Istri Digabung, 0 Tanggungan</SelectItem>
                      <SelectItem value="K/I/1">K/I/1 - Kawin, Istri Digabung, 1 Tanggungan</SelectItem>
                      <SelectItem value="K/I/2">K/I/2 - Kawin, Istri Digabung, 2 Tanggungan</SelectItem>
                      <SelectItem value="K/I/3">K/I/3 - Kawin, Istri Digabung, 3 Tanggungan</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    Penghasilan Tidak Kena Pajak
                  </p>
                </div>

                {/* BPJS & Tunjangan Tetap Section */}
                <div className="col-span-2 border-t border-border pt-3 mt-2">
                  <p className="text-sm font-semibold text-muted-foreground mb-3">🏥 BPJS & Tunjangan Tetap</p>
                </div>
                <div className="col-span-2 flex items-center space-x-2 mb-2">
                  <Checkbox
                    id="edit_bpjs_kes"
                    checked={editFormData.bpjs_kesehatan_enabled}
                    onCheckedChange={(checked) => setEditFormData({ ...editFormData, bpjs_kesehatan_enabled: !!checked })}
                  />
                  <Label htmlFor="edit_bpjs_kes" className="text-sm font-normal cursor-pointer">
                    Ikut BPJS Kesehatan
                  </Label>
                  {!editFormData.bpjs_kesehatan_enabled && (
                    <Badge variant="destructive" className="text-xs">Tidak Ikut</Badge>
                  )}
                </div>
                <div className="col-span-2 flex items-center space-x-2 mb-2">
                  <Checkbox
                    id="edit_bpjs_tk"
                    checked={editFormData.bpjs_ketenagakerjaan_enabled}
                    onCheckedChange={(checked) => setEditFormData({ ...editFormData, bpjs_ketenagakerjaan_enabled: !!checked })}
                  />
                  <Label htmlFor="edit_bpjs_tk" className="text-sm font-normal cursor-pointer">
                    Ikut BPJS Ketenagakerjaan (JHT, JP, JKK, JKM)
                  </Label>
                  {!editFormData.bpjs_ketenagakerjaan_enabled && (
                    <Badge variant="destructive" className="text-xs">Tidak Ikut</Badge>
                  )}
                </div>



                <div className="space-y-2">
                  <Label htmlFor="edit_tunjangan_komunikasi">Tunjangan Komunikasi (Rp)</Label>
                  <Input
                    id="edit_tunjangan_komunikasi"
                    type="number"
                    min="0"
                    placeholder="0"
                    value={editFormData.tunjangan_komunikasi}
                    onChange={(e) => setEditFormData({ ...editFormData, tunjangan_komunikasi: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_tunjangan_jabatan">Tunjangan Jabatan (Rp)</Label>
                  <Input
                    id="edit_tunjangan_jabatan"
                    type="number"
                    min="0"
                    placeholder="0"
                    value={editFormData.tunjangan_jabatan}
                    onChange={(e) => setEditFormData({ ...editFormData, tunjangan_jabatan: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_tunjangan_operasional">Tunjangan Operasional (Rp)</Label>
                  <Input
                    id="edit_tunjangan_operasional"
                    type="number"
                    min="0"
                    placeholder="0"
                    value={editFormData.tunjangan_operasional}
                    onChange={(e) => setEditFormData({ ...editFormData, tunjangan_operasional: e.target.value })}
                  />
                </div>
                <FixedAttendanceField
                  id="edit_tunjangan_kehadiran_tetap"
                  value={editFormData.tunjangan_kehadiran_tetap}
                  onChange={(v) => setEditFormData({ ...editFormData, tunjangan_kehadiran_tetap: v })}
                  workType={editFormData.work_type}
                  departemen={editFormData.departemen}
                  isAdmin={!!editingEmployee && employeeRoles[editingEmployee.id] === 'admin'}
                />

                <div className="space-y-2 col-span-2">
                  <Label htmlFor="edit_address">Alamat</Label>
                  <Input
                    id="edit_address"
                    value={editFormData.address}
                    onChange={(e) => setEditFormData({ ...editFormData, address: e.target.value })}
                  />
                </div>

                {/* Contract & Bank Info Section */}
                <div className="col-span-2 border-t border-border pt-3 mt-2">
                  <p className="text-sm font-semibold text-muted-foreground mb-3">📄 Kontrak & Info Bank</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_contract_type">Tipe Kontrak</Label>
                  <Select
                    value={editFormData.contract_type}
                    onValueChange={(value) => setEditFormData({ ...editFormData, contract_type: value })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Pilih Tipe Kontrak" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="permanent">Permanent Employee</SelectItem>
                      <SelectItem value="contract">Contract Employee</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {editFormData.contract_type !== "contract" && (() => {
                  const joinDate = editFormData.join_date || editingEmployee?.join_date;
                  const maxDate = joinDate && probationPolicy.maxMonths != null ? getMaxProbationEndDate(joinDate, probationPolicy.maxMonths) : undefined;
                  const wageWarnings = editFormData.probation_end_date
                    ? getProbationWageWarnings({
                        fixedWage: getFullMonthlyWage({
                          basic_salary: Number(editFormData.basic_salary) || 0,
                          tunjangan_jabatan: Number(editFormData.tunjangan_jabatan) || 0,
                          tunjangan_operasional: Number(editFormData.tunjangan_operasional) || 0,
                          tunjangan_kehadiran_tetap: Number(editFormData.tunjangan_kehadiran_tetap) || 0,
                        }, "basic_plus_fixed"),
                        positionMinWage: findGrade(wageScalePolicy.gradeRanges, editFormData.wage_grade)?.min ?? null,
                        minPercent: probationPolicy.minPercent,
                        umkByRegion: probationPolicy.umkByRegion,
                      })
                    : [];
                  return (
                    <div className="space-y-2">
                      <Label htmlFor="edit_probation_end_date">{t("contract.probation.label")}</Label>
                      <Input
                        id="edit_probation_end_date"
                        type="date"
                        min={joinDate || undefined}
                        max={maxDate}
                        value={editFormData.probation_end_date}
                        onChange={(e) => setEditFormData({ ...editFormData, probation_end_date: e.target.value })}
                      />
                      {probationPolicy.maxMonths != null && maxDate && (
                        <p className="text-xs text-muted-foreground">
                          {t("contract.probation.hint", { max: probationPolicy.maxMonths, date: new Date(`${maxDate}T00:00:00`).toLocaleDateString("id-ID") })}
                        </p>
                      )}
                      {editFormErrors.probation_end_date && <p className="text-xs text-destructive">{editFormErrors.probation_end_date}</p>}
                      {wageWarnings.map((w) => (
                        <p key={w.key + String(w.values?.region ?? "")} className="text-xs text-amber-700 dark:text-amber-300">
                          {t(w.key, { ...w.values, amount: new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(Number(w.values?.amount) || 0) })}
                        </p>
                      ))}
                    </div>
                  );
                })()}
                <div className="space-y-2">
                  <Label htmlFor="edit_npwp">NPWP</Label>
                  <Input
                    id="edit_npwp"
                    placeholder="00.000.000.0-000.000"
                    value={editFormData.npwp}
                    onChange={(e) => setEditFormData({ ...editFormData, npwp: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_bank_name">Nama Bank</Label>
                  <Input
                    id="edit_bank_name"
                    placeholder="BCA, Mandiri, BNI, dll"
                    value={editFormData.bank_name}
                    onChange={(e) => setEditFormData({ ...editFormData, bank_name: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_bank_account_number">Nomor Rekening</Label>
                  <Input
                    id="edit_bank_account_number"
                    placeholder="1234567890"
                    value={editFormData.bank_account_number}
                    onChange={(e) => setEditFormData({ ...editFormData, bank_account_number: e.target.value })}
                  />
                </div>

                {/* Cuti Section */}
                <div className="col-span-2 border-t border-border pt-3 mt-2">
                  <p className="text-sm font-semibold text-muted-foreground mb-3">📅 Pengaturan Cuti</p>
                </div>
                {/* Tenure info for leave eligibility */}
                {editFormData.join_date && (() => {
                  const joinDate = new Date(editFormData.join_date + 'T00:00:00');
                  const now = new Date();
                  const diffMs = now.getTime() - joinDate.getTime();
                  const diffMonths = Math.floor(diffMs / (1000 * 60 * 60 * 24 * 30.44));
                  const eligibleDate = new Date(joinDate);
                  eligibleDate.setFullYear(eligibleDate.getFullYear() + 1);
                  const isEligible = diffMonths >= 12;
                  return (
                    <div className="col-span-2 mb-2">
                      <div className={`text-xs rounded-md px-3 py-2 border ${isEligible ? 'bg-green-50 border-green-200 text-green-700 dark:bg-green-950 dark:border-green-800 dark:text-green-300' : 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950 dark:border-amber-800 dark:text-amber-300'}`}>
                        <p className="font-medium">{isEligible ? '✅' : '⏳'} Masa kerja: {diffMonths} bulan (bergabung {editFormData.join_date})</p>
                        {isEligible 
                          ? <p>Karyawan sudah memenuhi syarat masa kerja minimum 12 bulan untuk mendapatkan cuti.</p>
                          : <p>Cuti akan otomatis aktif setelah 12 bulan masa kerja (tanggal {eligibleDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}).</p>
                        }
                      </div>
                    </div>
                  );
                })()}
                <div className="col-span-2 flex items-center space-x-2 mb-2">
                  <Checkbox
                    id="edit_leave_active"
                    checked={editFormData.leave_active}
                    onCheckedChange={(checked) => setEditFormData({ ...editFormData, leave_active: !!checked })}
                  />
                  <Label htmlFor="edit_leave_active" className="text-sm font-normal cursor-pointer">
                    Cuti Aktif
                  </Label>
                  {editFormData.leave_active ? (
                    <Badge className="text-xs bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300">Cuti Aktif</Badge>
                  ) : (
                    <Badge variant="destructive" className="text-xs">Belum Dapat Cuti</Badge>
                  )}
                </div>
                {editFormData.leave_active && (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="edit_annual_leave_quota">Kuota Cuti Tahunan</Label>
                      <Input
                        id="edit_annual_leave_quota"
                        type="number"
                        min="0"
                        value={editFormData.annual_leave_quota}
                        onChange={(e) => setEditFormData({ ...editFormData, annual_leave_quota: e.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="edit_remaining_leave">Sisa Cuti</Label>
                      <Input
                        id="edit_remaining_leave"
                        type="number"
                        min="0"
                        value={editFormData.remaining_leave}
                        onChange={(e) => setEditFormData({ ...editFormData, remaining_leave: e.target.value })}
                      />
                    </div>
                  </>
                )}
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setIsEditDialogOpen(false)}>
                  Batal
                </Button>
                <Button type="submit" disabled={isUploading}>
                  {isUploading ? "Menyimpan..." : "Simpan Perubahan"}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        <FinalSettlementDialog open={Boolean(settlementEmployee)} onOpenChange={open => { if (!open) setSettlementEmployee(null); }} employee={settlementEmployee} />
        <EmployeeDetailDialog
          open={isDetailDialogOpen}
          onOpenChange={(open) => {
            setIsDetailDialogOpen(open);
            if (!open) setViewingEmployee(null);
          }}
          employee={viewingEmployee}
          employeeRoles={employeeRoles}
          onEdit={(emp) => openEditDialog(emp)}
          onContractUpdated={(patch) => {
            setViewingEmployee((prev) => (prev ? { ...prev, ...patch } : prev));
            setEmployees((prev) => prev.map((e) => (e.id === viewingEmployee?.id ? { ...e, ...patch } : e)));
          }}
        />

        <Card>
          <CardHeader>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <CardTitle>
                    {viewMode === "active" ? "Daftar Karyawan Aktif" : "Arsip Karyawan"}
                  </CardTitle>
                  <CardDescription>
                    {viewMode === "active"
                      ? `Total ${activeCount} karyawan aktif`
                      : `Total ${archiveCount} karyawan (Inactive / Resigned)`}
                  </CardDescription>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Cari karyawan..."
                    className="pl-10"
                    value={searchQuery}
                    onChange={(e) => handleSearchChange(e.target.value)}
                  />
                </div>
              </div>
              <Tabs value={viewMode} onValueChange={handleViewModeChange}>
                <TabsList className="grid w-full sm:w-auto sm:inline-grid grid-cols-2">
                  <TabsTrigger value="active" className="gap-2">
                    <Users className="h-4 w-4" />
                    Karyawan Aktif ({activeCount})
                  </TabsTrigger>
                  <TabsTrigger value="archive" className="gap-2">
                    <Archive className="h-4 w-4" />
                    Arsip ({archiveCount})
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
          </CardHeader>
          <CardContent>
            <div className="overflow-auto max-h-[calc(100vh-320px)]">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Foto</TableHead>
                    <TableHead>NIK</TableHead>
                    <TableHead>Nama</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Jabatan</TableHead>
                    <TableHead>Departemen</TableHead>
                    <TableHead>Bergabung</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredEmployees.length > 0 ? (
                    filteredEmployees.map((employee) => (
                      <TableRow key={employee.id}>
                        <TableCell>
                          <Avatar className="h-10 w-10">
                            <AvatarImage src={employee.photo_url} alt={employee.full_name} />
                            <AvatarFallback>{getInitials(employee.full_name)}</AvatarFallback>
                          </Avatar>
                        </TableCell>
                        <TableCell className="font-medium">{employee.nik}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2 flex-wrap">
                            {employee.full_name}
                            {employeeRoles[employee.id] === 'admin' && (
                              <Badge variant="outline" className="text-xs">
                                <ShieldCheck className="h-3 w-3 mr-1" />
                                Admin
                              </Badge>
                            )}
                            {isHybridWorkType(employee.work_type) && (
                              <Badge variant="secondary" className="text-xs">
                                <MapPin className="h-3 w-3 mr-1" />
                                Hybrid
                              </Badge>
                            )}
                            {employee.contract_type !== "contract" && isOnProbation(employee.probation_end_date, todayWib()) && (
                              <Badge variant="outline" className="text-xs border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-300"
                                title={t("contract.probation.badgeUntil", { date: new Date(`${employee.probation_end_date}T00:00:00`).toLocaleDateString("id-ID") })}>
                                {t("contract.probation.badge")}
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{employee.email}</TableCell>
                        <TableCell>{employee.jabatan}</TableCell>
                        <TableCell>{employee.departemen}</TableCell>
                        <TableCell>{new Date(employee.join_date).toLocaleDateString('id-ID')}</TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              employee.status === "Active"
                                ? "default"
                                : employee.status === "Resigned"
                                ? "destructive"
                                : "secondary"
                            }
                          >
                            {employee.status === "Resigned" && employee.resign_date
                              ? `Resigned (${new Date(employee.resign_date).toLocaleDateString('id-ID')})`
                              : employee.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon">
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {employee.resign_date && <DropdownMenuItem onClick={() => setSettlementEmployee(employee)}>Final Settlement</DropdownMenuItem>}
                              <DropdownMenuItem onClick={() => openDetailDialog(employee)}>
                                <Eye className="h-4 w-4 mr-2" />
                                Lihat Detail
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => openEditDialog(employee)}>
                                <Pencil className="h-4 w-4 mr-2" />
                                Edit
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => openResetPasswordDialog(employee)}>
                                <KeyRound className="h-4 w-4 mr-2" />
                                Reset Password
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => openSetAdminDialog(employee)}>
                                {employeeRoles[employee.id] === 'admin' ? (
                                  <>
                                    <Shield className="h-4 w-4 mr-2" />
                                    Hapus Admin
                                  </>
                                ) : (
                                  <>
                                    <ShieldCheck className="h-4 w-4 mr-2" />
                                    Jadikan Admin
                                  </>
                                )}
                              </DropdownMenuItem>
                              <DropdownMenuItem 
                                className="text-destructive"
                                onClick={() => handleDelete(employee.id)}
                              >
                                Hapus
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={9} className="text-center py-8 text-muted-foreground">
                        {searchQuery
                          ? 'Tidak ada karyawan yang sesuai dengan pencarian'
                          : viewMode === "active"
                          ? 'Belum ada karyawan aktif'
                          : 'Belum ada karyawan di arsip (Inactive / Resigned)'}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
            
            <DataTablePagination
              currentPage={currentPage}
              totalItems={searchFilteredEmployees.length}
              itemsPerPage={itemsPerPage}
              onPageChange={setCurrentPage}
              onItemsPerPageChange={setItemsPerPage}
            />
          </CardContent>
        </Card>

        {/* Reset Password Dialog */}
        <Dialog open={isResetPasswordDialogOpen} onOpenChange={(open) => {
          setIsResetPasswordDialogOpen(open);
          if (!open) {
            setResetPasswordEmployee(null);
            setNewPassword("");
          }
        }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <KeyRound className="h-5 w-5" />
                Reset Password Karyawan
              </DialogTitle>
              <DialogDescription>
                Reset password untuk {resetPasswordEmployee?.full_name}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="new-password">Password Baru</Label>
                <Input
                  id="new-password"
                  type="password"
                  placeholder="Minimal 6 karakter"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setIsResetPasswordDialogOpen(false)}>
                  Batal
                </Button>
                <Button onClick={handleAdminResetPassword} disabled={isResettingPassword}>
                  {isResettingPassword ? "Menyimpan..." : "Reset Password"}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Set Admin Dialog */}
        <Dialog open={isSetAdminDialogOpen} onOpenChange={(open) => {
          setIsSetAdminDialogOpen(open);
          if (!open) {
            setSetAdminEmployee(null);
          }
        }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5" />
                {setAdminEmployee && employeeRoles[setAdminEmployee.id] === 'admin' 
                  ? 'Hapus Role Admin' 
                  : 'Jadikan Admin'}
              </DialogTitle>
              <DialogDescription>
                {setAdminEmployee && employeeRoles[setAdminEmployee.id] === 'admin'
                  ? `Apakah Anda yakin ingin menghapus role admin dari ${setAdminEmployee?.full_name}?`
                  : `Apakah Anda yakin ingin menjadikan ${setAdminEmployee?.full_name} sebagai Admin?`}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="p-4 rounded-lg bg-muted/50">
                <p className="text-sm text-muted-foreground">
                  {setAdminEmployee && employeeRoles[setAdminEmployee.id] === 'admin'
                    ? 'Karyawan ini akan kehilangan akses ke dashboard admin dan hanya bisa mengakses tampilan karyawan.'
                    : 'Karyawan ini akan mendapatkan akses penuh ke dashboard admin termasuk mengelola karyawan, pengaturan, dan laporan.'}
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setIsSetAdminDialogOpen(false)}>
                  Batal
                </Button>
                <Button onClick={handleSetAdminRole} disabled={isSettingAdmin}>
                  {isSettingAdmin ? "Menyimpan..." : (
                    setAdminEmployee && employeeRoles[setAdminEmployee.id] === 'admin' 
                      ? "Hapus Admin" 
                      : "Jadikan Admin"
                  )}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </DashboardLayout>
  );
};

export default Employees;
