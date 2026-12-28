import { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  User, Mail, Phone, MapPin, Calendar, Briefcase, Building2,
  Pencil, Wallet, CreditCard, Laptop, Shield, Clock, DollarSign, FileText,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatAttendanceStatus } from "@/lib/statusUtils";
import { cn } from "@/lib/utils";
import { getFixedAllowanceComponents, DEFAULT_FIXED_ALLOWANCE_COMPONENTS, type FixedAllowanceComponents } from "@/lib/bpjsFixedComponents";
import { EmployeeDocuments } from "@/components/EmployeeDocuments";
import { ContractHistory } from "@/components/ContractHistory";
import { ExtendContractDialog } from "@/components/ExtendContractDialog";
import { useAuth } from "@/contexts/AuthContext";
import { EmployeeTrainings } from "@/components/EmployeeTrainings";
import { EmployeeAssets } from "@/components/EmployeeAssets";
import { isHybridWorkType, workTypeLabel } from "@/lib/workType";
import { useTranslation } from "react-i18next";
import { LeaveDeferralDialog } from "@/components/LeaveDeferralDialog";

interface EmployeeDetailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employee: any;
  employeeRoles: Record<string, string>;
  onEdit: (employee: any) => void;
  onContractUpdated?: (patch: Record<string, unknown>) => void;
}

const getInitials = (name: string) =>
  name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2);

const formatRupiah = (value: number) =>
  `Rp ${Number(value || 0).toLocaleString("id-ID")}`;

export const EmployeeDetailDialog = ({
  open,
  onOpenChange,
  employee,
  employeeRoles,
  onEdit,
  onContractUpdated,
}: EmployeeDetailDialogProps) => {
  const { toast } = useToast();
  const { userRole } = useAuth();
  const canManageContract = userRole === "admin" || userRole === "hr";
  const [extendOpen, setExtendOpen] = useState(false);
  const [contractRefreshKey, setContractRefreshKey] = useState(0);

  const handleContractExtended = async () => {
    setContractRefreshKey((k) => k + 1);
    if (!employee) return;
    const { data } = await supabase
      .from("profiles")
      .select("contract_type, contract_number, contract_start_date, contract_end_date")
      .eq("id", employee.id)
      .maybeSingle();
    if (data) onContractUpdated?.(data);
  };
  const [attendanceHistory, setAttendanceHistory] = useState<any[]>([]);
  const [payrollHistory, setPayrollHistory] = useState<any[]>([]);
  const [salaryHistory, setSalaryHistory] = useState<any[]>([]);
  const [salaryChangerNames, setSalaryChangerNames] = useState<Record<string, string>>({});
  const [loadingAttendance, setLoadingAttendance] = useState(false);
  const [loadingPayroll, setLoadingPayroll] = useState(false);
  const [loadingSalary, setLoadingSalary] = useState(false);
  const { t } = useTranslation();
  // Penundaan sisa cuti atas permintaan Perusahaan (HR/admin).
  const [deferral, setDeferral] = useState<{ year: number; remaining: number } | null>(null);
  const [facFlags, setFacFlags] = useState<FixedAllowanceComponents>(DEFAULT_FIXED_ALLOWANCE_COMPONENTS);
  const [leaveBalances, setLeaveBalances] = useState<
    { year: number; quota: number; used: number; adjustment: number; expired: boolean }[]
  >([]);
  const [loadingLeaveBalances, setLoadingLeaveBalances] = useState(false);
  const [adjustDialogOpen, setAdjustDialogOpen] = useState(false);
  const [adjustYear, setAdjustYear] = useState<number>(new Date().getFullYear());
  const [adjustDelta, setAdjustDelta] = useState("");
  const [adjustReason, setAdjustReason] = useState("");
  const [isAdjusting, setIsAdjusting] = useState(false);

  useEffect(() => {
    getFixedAllowanceComponents().then(setFacFlags).catch(() => {});
  }, [open]);

  useEffect(() => {
    if (open && employee) {
      fetchAttendanceHistory();
      fetchPayrollHistory();
      fetchSalaryHistory();
      fetchLeaveBalances();
    }
  }, [open, employee?.id]);

  const fetchLeaveBalances = async () => {
    if (!employee) return;
    setLoadingLeaveBalances(true);
    const currentYear = new Date().getFullYear();
    const { data } = await supabase
      .from("leave_balances")
      .select("year, quota, used, adjustment, expired")
      .eq("user_id", employee.id)
      .in("year", [currentYear, currentYear + 1])
      .order("year");
    setLeaveBalances(data || []);
    setLoadingLeaveBalances(false);
  };

  const openAdjustDialog = (year: number) => {
    setAdjustYear(year);
    setAdjustDelta("");
    setAdjustReason("");
    setAdjustDialogOpen(true);
  };

  const submitAdjustment = async () => {
    const delta = parseInt(adjustDelta, 10);
    if (!employee || !Number.isFinite(delta) || delta === 0) {
      toast({ title: "Jumlah koreksi tidak valid", variant: "destructive" });
      return;
    }
    if (!adjustReason.trim()) {
      toast({ title: "Alasan koreksi wajib diisi", variant: "destructive" });
      return;
    }
    setIsAdjusting(true);
    try {
      const { error } = await supabase.rpc("adjust_leave_balance", {
        p_user_id: employee.id,
        p_year: adjustYear,
        p_delta: delta,
        p_reason: adjustReason.trim(),
      });
      if (error) throw error;
      toast({ title: "Saldo cuti dikoreksi" });
      setAdjustDialogOpen(false);
      fetchLeaveBalances();
    } catch (error: any) {
      toast({ title: "Gagal mengoreksi saldo", description: error.message, variant: "destructive" });
    } finally {
      setIsAdjusting(false);
    }
  };

  const fetchAttendanceHistory = async () => {
    if (!employee) return;
    setLoadingAttendance(true);
    const { data } = await supabase
      .from("attendance")
      .select("*")
      .eq("user_id", employee.id)
      .order("check_in_time", { ascending: false })
      .limit(20);
    setAttendanceHistory(data || []);
    setLoadingAttendance(false);
  };

  const fetchPayrollHistory = async () => {
    if (!employee) return;
    setLoadingPayroll(true);
    const { data: payrolls } = await supabase
      .from("payroll")
      .select("*")
      .eq("user_id", employee.id)
      .order("created_at", { ascending: false })
      .limit(12);

    if (payrolls && payrolls.length > 0) {
      const periodIds = [...new Set(payrolls.map((p) => p.period_id))];
      const { data: periods } = await supabase
        .from("payroll_periods")
        .select("*")
        .in("id", periodIds);
      const periodMap = new Map((periods || []).map((p) => [p.id, p]));
      setPayrollHistory(
        payrolls.map((p) => ({ ...p, period: periodMap.get(p.period_id) }))
      );
    } else {
      setPayrollHistory([]);
    }
    setLoadingPayroll(false);
  };

  const fetchSalaryHistory = async () => {
    if (!employee) return;
    setLoadingSalary(true);
    const { data } = await supabase
      .from("salary_change_history")
      .select("*")
      .eq("user_id", employee.id)
      .order("created_at", { ascending: false })
      .limit(50);
    setSalaryHistory(data || []);
    const changerIds = [...new Set((data || []).map((r: any) => r.changed_by).filter(Boolean))];
    if (changerIds.length > 0) {
      const { data: profs } = await supabase
        .from("profiles")
        .select("id, full_name")
        .in("id", changerIds);
      const map: Record<string, string> = {};
      (profs || []).forEach((p: any) => { map[p.id] = p.full_name; });
      setSalaryChangerNames(map);
    }
    setLoadingSalary(false);
  };

  if (!employee) return null;

  const monthNames = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Detail Karyawan</DialogTitle>
          <DialogDescription>Informasi lengkap karyawan</DialogDescription>
        </DialogHeader>

        {/* Profile Header */}
        <div className="flex flex-col sm:flex-row items-center gap-6 pb-4 border-b border-border">
          <Avatar className="h-20 w-20">
            <AvatarImage src={employee.photo_url} alt={employee.full_name} />
            <AvatarFallback className="text-xl">{getInitials(employee.full_name)}</AvatarFallback>
          </Avatar>
          <div className="text-center sm:text-left">
            <h3 className="text-xl font-bold">{employee.full_name}</h3>
            <p className="text-sm text-muted-foreground">{employee.jabatan}</p>
            <div className="flex items-center gap-2 mt-2 justify-center sm:justify-start flex-wrap">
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
                  ? `Resigned (${new Date(employee.resign_date).toLocaleDateString("id-ID")})`
                  : employee.status}
              </Badge>
              {employeeRoles[employee.id] === "admin" && <Badge variant="destructive">Admin</Badge>}
              {isHybridWorkType(employee.work_type) ? (
                <Badge variant="secondary">Hybrid</Badge>
              ) : (
                <Badge variant="outline">WFO</Badge>
              )}
            </div>
          </div>
        </div>

        <Tabs defaultValue="info" className="w-full">
          <TabsList className="grid w-full grid-cols-8">
            <TabsTrigger value="info">📋 Info</TabsTrigger>
            <TabsTrigger value="attendance">🕐 Kehadiran</TabsTrigger>
            <TabsTrigger value="payroll">💰 Payroll</TabsTrigger>
            <TabsTrigger value="salary-history">💵 Gaji</TabsTrigger>
            <TabsTrigger value="contract-history">📜 Kontrak</TabsTrigger>
            <TabsTrigger value="documents">📁 Dokumen</TabsTrigger>
            <TabsTrigger value="training">🎓 Training</TabsTrigger>
            <TabsTrigger value="assets">💻 Aset</TabsTrigger>
          </TabsList>

          {/* INFO TAB */}
          <TabsContent value="info" className="space-y-5 mt-4">
            {/* Informasi Pribadi */}
            <div>
              <p className="text-sm font-semibold text-muted-foreground mb-2">👤 Informasi Pribadi</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <InfoItem icon={User} label="NIK" value={employee.nik} />
                <InfoItem icon={Mail} label="Email" value={employee.email} />
                <InfoItem icon={Phone} label="Telepon" value={employee.phone || "-"} />
                <InfoItem icon={Calendar} label="Tanggal Bergabung" value={new Date(employee.join_date).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })} />
                {employee.status === "Resigned" && employee.resign_date && (
                  <InfoItem
                    icon={Calendar}
                    label="Tanggal Resign"
                    value={new Date(employee.resign_date).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}
                  />
                )}
                <div className="sm:col-span-2">
                  <InfoItem icon={MapPin} label="Alamat" value={employee.address || "-"} />
                </div>
                {(employee.notes || (employee.status === "Resigned" && employee.resign_notes)) && (
                  <div className="sm:col-span-2 space-y-2 mt-1">
                    <p className="text-xs font-semibold text-muted-foreground">📝 Catatan</p>
                    <div className="grid grid-cols-1 gap-2">
                      {employee.status === "Resigned" && employee.resign_notes && (
                        <InfoItem icon={FileText} label="Keterangan Resign" value={employee.resign_notes} truncate={false} />
                      )}
                      {employee.notes && (
                        <InfoItem icon={FileText} label="Keterangan Lainnya" value={employee.notes} truncate={false} />
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Informasi Pekerjaan */}
            <div>
              <p className="text-sm font-semibold text-muted-foreground mb-2">💼 Informasi Pekerjaan</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <InfoItem icon={Briefcase} label="Jabatan" value={employee.jabatan} />
                <InfoItem icon={Building2} label="Departemen" value={employee.departemen} />
                <InfoItem icon={Laptop} label="Tipe Kerja" value={workTypeLabel(employee.work_type)} />
                <InfoItem icon={Shield} label="Role" value={(employeeRoles[employee.id] || "employee")} />
              </div>
            </div>

            {/* Payroll Info */}
            <div>
              <p className="text-sm font-semibold text-muted-foreground mb-2">💰 Informasi Payroll</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <InfoItem icon={Wallet} label="Gaji Pokok" value={formatRupiah(employee.basic_salary)} />
                <InfoItem icon={CreditCard} label="Status PTKP" value={employee.ptkp_status || "TK/0"} />
                <InfoItem icon={CreditCard} label="NPWP" value={employee.npwp || "-"} />
                <InfoItem icon={Briefcase} label="Tipe Kontrak" value={employee.contract_type === "contract" ? "Contract Employee" : "Permanent Employee"} />
                <InfoItem icon={FileText} label="Nomor Kontrak" value={employee.contract_number || "-"} />
                <InfoItem icon={Calendar} label="Mulai Kontrak" value={employee.contract_start_date ? new Date(employee.contract_start_date).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }) : "-"} />
                <InfoItem
                  icon={Calendar}
                  label="Berakhir Kontrak"
                  value={(() => {
                    if (employee.contract_type !== "contract") return "Tidak berlaku (Permanent)";
                    if (!employee.contract_end_date) return "-";
                    const end = new Date(employee.contract_end_date + "T00:00:00");
                    const days = Math.ceil((end.getTime() - Date.now()) / 86400000);
                    const dateStr = end.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
                    if (days < 0) return `${dateStr} (⚠️ Berakhir ${Math.abs(days)} hari lalu)`;
                    if (days <= 7) return `${dateStr} (🔴 ${days} hari lagi)`;
                    if (days <= 30) return `${dateStr} (🟡 ${days} hari lagi)`;
                    return `${dateStr} (🟢 ${days} hari lagi)`;
                  })()}
                />
              </div>
            </div>

            {/* Bank Info */}
            <div>
              <p className="text-sm font-semibold text-muted-foreground mb-2">🏦 Informasi Bank</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <InfoItem icon={CreditCard} label="Nama Bank" value={employee.bank_name || "-"} />
                <InfoItem icon={CreditCard} label="No. Rekening" value={employee.bank_account_number || "-"} />
              </div>
            </div>

            {/* Tunjangan */}
            {(() => {
              const items = [
                { key: "jabatan" as const, label: "Jabatan", value: employee.tunjangan_jabatan },
                { key: "operasional" as const, label: "Operasional", value: employee.tunjangan_operasional },
                { key: "kehadiran_tetap" as const, label: t("fixedAttendance.shortLabel"), value: employee.tunjangan_kehadiran_tetap || 0 },
              ];
              const tetap = items.filter(i => facFlags[i.key]);
              const tidakTetap = items.filter(i => !facFlags[i.key]);
              const renderCard = (label: string, value: number) => (
                <InfoItem key={label} icon={Briefcase} label={label} value={formatRupiah(value)} />
              );
              return (
                <>
                  {tetap.length > 0 && (
                    <div>
                      <p className="text-sm font-semibold text-muted-foreground mb-2">📋 Tunjangan Tetap</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {tetap.map(i => renderCard(i.label, i.value))}
                      </div>
                    </div>
                  )}
                  {tidakTetap.length > 0 && (
                    <div>
                      <p className="text-sm font-semibold text-muted-foreground mb-2">✨ Tambahan Penghasilan (Tidak Tetap)</p>
                      <p className="text-xs text-muted-foreground mb-2">Tidak dihitung sebagai DPP BPJS.</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {tidakTetap.map(i => renderCard(i.label, i.value))}
                      </div>
                    </div>
                  )}
                  <div>
                    <p className="text-sm font-semibold text-muted-foreground mb-2">📞 Plafon Tunj. Komunikasi</p>
                    <p className="text-xs text-muted-foreground mb-2">Batas maksimum saat input di Payroll → Tambahan Penghasilan.</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <InfoItem icon={Briefcase} label="Batas Maks" value={employee.tunjangan_komunikasi ? formatRupiah(employee.tunjangan_komunikasi) : "Tanpa plafon"} />
                    </div>
                  </div>
                </>
              );

            })()}

            {/* Cuti */}
            <div className="pt-3 border-t border-border space-y-2">
              <p className="text-sm font-semibold text-muted-foreground">Saldo Cuti Per Tahun</p>
              {loadingLeaveBalances ? (
                <p className="text-xs text-muted-foreground">Memuat saldo cuti...</p>
              ) : leaveBalances.length === 0 ? (
                <div className="grid grid-cols-2 gap-3">
                  <div className="text-center p-3 rounded-lg bg-primary/5">
                    <p className="text-xs text-muted-foreground">Kuota Cuti</p>
                    <p className="text-xl font-bold text-primary">{employee.annual_leave_quota || 12}</p>
                  </div>
                  <div className="text-center p-3 rounded-lg bg-primary/5">
                    <p className="text-xs text-muted-foreground">Sisa Cuti</p>
                    <p className="text-xl font-bold text-primary">{employee.remaining_leave || 12}</p>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {leaveBalances.map((b) => {
                    const sisa = b.quota + b.adjustment - b.used;
                    return (
                      <div key={b.year} className="p-3 rounded-lg bg-primary/5 space-y-1">
                        <div className="flex items-center justify-between">
                          <p className="text-sm font-medium">Tahun {b.year}</p>
                          {b.expired && <Badge variant="outline" className="text-[10px]">Hangus</Badge>}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Kuota {b.quota} · Terpakai {b.used}{b.adjustment !== 0 ? ` · Koreksi ${b.adjustment > 0 ? "+" : ""}${b.adjustment}` : ""}
                        </p>
                        <div className="flex items-center justify-between">
                          <p className="text-lg font-bold text-primary">Sisa {sisa}</p>
                          <div className="flex gap-1">
                            {(userRole === "admin" || userRole === "hr") && !b.expired && sisa > 0 && b.year === new Date().getFullYear() && (
                              <Button size="sm" variant="ghost" onClick={() => setDeferral({ year: b.year, remaining: sisa })}>
                                {t("leaveDeferral.action")}
                              </Button>
                            )}
                            <Button size="sm" variant="outline" onClick={() => openAdjustDialog(b.year)}>
                              Koreksi
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </TabsContent>

          {/* ATTENDANCE TAB */}
          <TabsContent value="attendance" className="mt-4">
            {loadingAttendance ? (
              <p className="text-center text-muted-foreground py-8">Memuat data kehadiran...</p>
            ) : attendanceHistory.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">Belum ada data kehadiran</p>
            ) : (
              <div className="overflow-auto max-h-[400px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Tanggal</TableHead>
                      <TableHead>Check In</TableHead>
                      <TableHead>Check Out</TableHead>
                      <TableHead>Durasi</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {attendanceHistory.map((att) => (
                      <TableRow key={att.id}>
                        <TableCell className="text-xs">
                          {new Date(att.check_in_time).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" })}
                        </TableCell>
                        <TableCell className="text-xs">
                          {new Date(att.check_in_time).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                        </TableCell>
                        <TableCell className="text-xs">
                          {att.check_out_time
                            ? new Date(att.check_out_time).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
                            : "-"}
                        </TableCell>
                        <TableCell className="text-xs">
                          {att.duration_minutes ? `${Math.floor(att.duration_minutes / 60)}j ${att.duration_minutes % 60}m` : "-"}
                        </TableCell>
                        <TableCell>
                          <Badge variant={att.status === "hadir" ? "default" : att.status === "terlambat" ? "destructive" : "secondary"} className="text-xs">
                            {formatAttendanceStatus(att.status)}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>

          {/* PAYROLL TAB */}
          <TabsContent value="payroll" className="mt-4">
            {loadingPayroll ? (
              <p className="text-center text-muted-foreground py-8">Memuat data payroll...</p>
            ) : payrollHistory.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">Belum ada data payroll</p>
            ) : (
              <div className="overflow-auto max-h-[400px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Periode</TableHead>
                      <TableHead className="text-right">Gaji Pokok</TableHead>
                      <TableHead className="text-right">Tunjangan</TableHead>
                      <TableHead className="text-right">PPh21</TableHead>
                      <TableHead className="text-right">THP</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {payrollHistory.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="text-xs font-medium">
                          {p.period ? `${monthNames[(p.period.month || 1) - 1]} ${p.period.year}` : "-"}
                        </TableCell>
                        <TableCell className="text-xs text-right">{formatRupiah(p.basic_salary)}</TableCell>
                        <TableCell className="text-xs text-right">{formatRupiah(p.allowance)}</TableCell>
                        <TableCell className="text-xs text-right text-destructive">{formatRupiah(p.pph21_monthly)}</TableCell>
                        <TableCell className="text-xs text-right font-semibold">{formatRupiah(p.take_home_pay)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>

          {/* SALARY HISTORY TAB */}
          <TabsContent value="salary-history" className="mt-4">
            {loadingSalary ? (
              <p className="text-center text-muted-foreground py-8">Memuat riwayat gaji...</p>
            ) : salaryHistory.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">
                Belum ada perubahan gaji/tunjangan tercatat.
              </p>
            ) : (
              <div className="space-y-3 max-h-[420px] overflow-y-auto">
                {salaryHistory.map((h) => (
                  <SalaryHistoryItem
                    key={h.id}
                    record={h}
                    changerName={salaryChangerNames[h.changed_by] || "—"}
                  />
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="contract-history" className="mt-4 space-y-3">
            {canManageContract && employee.contract_type === "contract" && (
              <div className="flex justify-end">
                <Button size="sm" onClick={() => setExtendOpen(true)}>
                  <FileText className="h-4 w-4 mr-2" />
                  Perpanjang kontrak
                </Button>
              </div>
            )}
            <ContractHistory employeeId={employee.id} refreshKey={contractRefreshKey} />
            <ExtendContractDialog
              open={extendOpen}
              onOpenChange={setExtendOpen}
              employee={employee}
              onSuccess={handleContractExtended}
            />
          </TabsContent>

          <TabsContent value="documents" className="mt-4">
            <EmployeeDocuments employeeId={employee.id} />
          </TabsContent>

          <TabsContent value="training" className="mt-4">
            <EmployeeTrainings employeeId={employee.id} />
          </TabsContent>

          <TabsContent value="assets" className="mt-4">
            <EmployeeAssets employeeId={employee.id} />
          </TabsContent>
        </Tabs>

        {/* Actions */}
        <div className="flex justify-end gap-2 pt-3 border-t border-border">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Tutup</Button>
          <Button onClick={() => { onOpenChange(false); onEdit(employee); }}>
            <Pencil className="h-4 w-4 mr-2" />
            Edit Data
          </Button>
        </div>
      </DialogContent>
    </Dialog>

    {employee && deferral && (
      <LeaveDeferralDialog
        open={!!deferral}
        onOpenChange={(o) => { if (!o) setDeferral(null); }}
        employeeId={employee.id}
        fromYear={deferral.year}
        remaining={deferral.remaining}
        onDone={fetchLeaveBalances}
      />
    )}
    <Dialog open={adjustDialogOpen} onOpenChange={setAdjustDialogOpen}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Koreksi Saldo Cuti Tahun {adjustYear}</DialogTitle>
          <DialogDescription>
            Jumlah positif menambah saldo, negatif mengurangi. Wajib diisi alasannya dan tercatat di log audit.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="adjust-delta">Jumlah Koreksi (hari)</Label>
            <Input
              id="adjust-delta"
              type="number"
              placeholder="Contoh: -2 atau 3"
              value={adjustDelta}
              onChange={(e) => setAdjustDelta(e.target.value)}
              disabled={isAdjusting}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="adjust-reason">Alasan</Label>
            <Textarea
              id="adjust-reason"
              placeholder="Contoh: Koreksi kesalahan input saldo awal"
              value={adjustReason}
              onChange={(e) => setAdjustReason(e.target.value)}
              disabled={isAdjusting}
              rows={3}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setAdjustDialogOpen(false)} disabled={isAdjusting}>
            Batal
          </Button>
          <Button onClick={submitAdjustment} disabled={isAdjusting || !adjustDelta || !adjustReason.trim()}>
            {isAdjusting ? "Menyimpan..." : "Simpan Koreksi"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
};

const InfoItem = ({ icon: Icon, label, value, truncate = true }: { icon: any; label: string; value: string; truncate?: boolean }) => (
  <div className="flex items-start gap-3 p-2.5 rounded-lg bg-muted/50">
    <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
      <Icon className="h-4 w-4 text-primary" />
    </div>
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("font-medium text-sm", truncate ? "truncate capitalize" : "whitespace-pre-wrap break-words")}>{value}</p>
    </div>
  </div>
);

const FIELD_LABELS: Record<string, { label: string; type: 'number' | 'text' | 'bool' }> = {
  basic_salary: { label: 'Gaji Pokok', type: 'number' },
  tunjangan_jabatan: { label: 'Tunjangan Jabatan', type: 'number' },
  tunjangan_komunikasi: { label: 'Batas Maks Tunj. Komunikasi', type: 'number' },
  tunjangan_operasional: { label: 'Tunjangan Operasional', type: 'number' },
  tunjangan_kehadiran_tetap: { label: 'Tunjangan Tetap Kehadiran', type: 'number' },
  ptkp_status: { label: 'Status PTKP', type: 'text' },
  bpjs_kesehatan_enabled: { label: 'BPJS Kesehatan', type: 'bool' },
  bpjs_ketenagakerjaan_enabled: { label: 'BPJS Ketenagakerjaan', type: 'bool' },
  npwp: { label: 'NPWP', type: 'text' },
  bank_name: { label: 'Nama Bank', type: 'text' },
  bank_account_number: { label: 'No. Rekening', type: 'text' },
};

const formatFieldValue = (key: string, value: any) => {
  const meta = FIELD_LABELS[key];
  if (!meta) return String(value ?? '-');
  if (meta.type === 'number') return `Rp ${Number(value || 0).toLocaleString('id-ID')}`;
  if (meta.type === 'bool') return value ? 'Aktif' : 'Nonaktif';
  return value ? String(value) : '-';
};

const SalaryHistoryItem = ({ record, changerName }: { record: any; changerName: string }) => {
  const changed: string[] = record.changed_fields || [];
  return (
    <div className="rounded-lg border border-border p-3 bg-card">
      <div className="flex items-start justify-between gap-2 mb-2">
        <div>
          <p className="text-sm font-semibold flex items-center gap-2">
            <DollarSign className="h-4 w-4 text-primary" />
            Efektif: {new Date(record.effective_date).toLocaleDateString('id-ID', {
              day: 'numeric', month: 'long', year: 'numeric',
            })}
          </p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Diubah oleh <span className="font-medium">{changerName}</span> ·{' '}
            {new Date(record.created_at).toLocaleString('id-ID', {
              day: 'numeric', month: 'short', year: 'numeric',
              hour: '2-digit', minute: '2-digit',
            })}
          </p>
        </div>
        <Badge variant="secondary" className="text-xs">{changed.length} field</Badge>
      </div>

      <div className="rounded-md bg-muted/50 p-2 mb-2">
        <p className="text-xs font-semibold text-muted-foreground mb-0.5">Alasan</p>
        <p className="text-xs whitespace-pre-wrap break-words">{record.reason}</p>
      </div>

      <div className="space-y-1">
        {changed.map((key) => {
          const oldV = record.old_values?.[key];
          const newV = record.new_values?.[key];
          return (
            <div key={key} className="text-xs flex items-center justify-between gap-2 py-0.5">
              <span className="font-medium">{FIELD_LABELS[key]?.label || key}</span>
              <span className="text-muted-foreground text-right">
                <span className="line-through">{formatFieldValue(key, oldV)}</span>
                <span className="mx-1.5 text-foreground">→</span>
                <span className="text-primary font-semibold">{formatFieldValue(key, newV)}</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default EmployeeDetailDialog;
