import DashboardLayout from "@/components/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Calendar, CheckCircle2, XCircle, Clock, Eye, Plus, Trash2, Info } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { DataTablePagination } from "@/components/ui/data-table-pagination";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { notifyEmployee, NotificationTemplates, formatLeaveTypeForNotification, formatDateForNotification } from "@/lib/notifications";
import ApprovalReasonDialog from "@/components/ApprovalReasonDialog";
import AdminCreateLeaveDialog from "@/components/AdminCreateLeaveDialog";
import { logApprovalAction } from "@/lib/approvalAuditLog";
import logger from "@/lib/logger";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

// Menerjemahkan pesan server dari deduct_leave_balance/block_leave_request_expired_year
// (migration 0019) menjadi teks ramah untuk HR, tanpa menampilkan error mentah.
const describeLeaveApprovalError = (error: { message?: string } | null | undefined): string => {
  const message = error?.message || "";
  const insufficientMatch = message.match(/SALDO_CUTI_TIDAK_CUKUP_(\d+)_SISA_(-?\d+)/);
  if (insufficientMatch) {
    return `Saldo cuti tahun ${insufficientMatch[1]} tidak cukup (tersisa ${insufficientMatch[2]} hari).`;
  }
  const expiredMatch = message.match(/SALDO_CUTI_TAHUN_SUDAH_TUTUP_(\d+)/);
  if (expiredMatch) {
    return `Saldo cuti tahun ${expiredMatch[1]} sudah ditutup (hangus) dan tidak bisa dipotong lagi.`;
  }
  if (message.includes("SURAT_DOKTER_BELUM_ADA")) {
    return "Surat dokter belum diunggah. Tunggu surat, atau jadikan sakit tanpa surat bila batas waktunya sudah lewat.";
  }
  const sickDays = message.match(/SAKIT_TANPA_SURAT_MAKS_(\d+)_HARI/);
  if (sickDays) return `Sakit tanpa surat dokter maksimal ${sickDays[1]} hari kerja. Tolak pengajuan; harinya dihitung mangkir.`;
  const sickTimes = message.match(/SAKIT_TANPA_SURAT_MAKS_(\d+)_KALI/);
  if (sickTimes) return `Sakit tanpa surat dokter sudah ${sickTimes[1]} kali tahun ini. Tolak pengajuan; harinya dihitung mangkir.`;
  const unpaidQuota = message.match(/KUOTA_IZIN_TANPA_UPAH_HABIS_SISA_([\d.]+)/);
  if (unpaidQuota) return `Kuota izin tanpa upah tahun ini tidak cukup (sisa ${unpaidQuota[1]} hari).`;
  return message || "Terjadi kesalahan.";
};

const SICK_LETTER_LABEL: Record<string, string> = {
  with_letter: "Dengan surat dokter",
  letter_pending: "Menunggu surat dokter",
  without_letter: "Tanpa surat dokter",
};

const Leave = () => {
  const [leaveRequests, setLeaveRequests] = useState<any[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const { userRole } = useAuth();
  const { t } = useTranslation();
  const { toast } = useToast();
  const isAdmin = userRole === "admin";
  
  // Dialog state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogAction, setDialogAction] = useState<"approve" | "reject">("approve");
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [detailRequest, setDetailRequest] = useState<any | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [approvalBreakdown, setApprovalBreakdown] = useState<
    { year: number; days: number; available: number; expired: boolean }[] | null
  >(null);
  const [approvalBreakdownLoading, setApprovalBreakdownLoading] = useState(false);

  // Pagination
  const totalPages = Math.ceil(leaveRequests.length / itemsPerPage);
  const paginatedRequests = leaveRequests.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  useEffect(() => {
    fetchLeaveRequests();

    // Real-time listener for leave requests
    const channel = supabase
      .channel("realtime:leave_requests")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "leave_requests" },
        (payload) => {
          logger.debug("Leave request change:", payload);
          fetchLeaveRequests();
          
          if (payload.eventType === "INSERT") {
            toast({
              title: "Pengajuan Cuti Baru",
              description: "Ada permintaan cuti baru masuk",
            });
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const fetchLeaveRequests = async () => {
    logger.debug("Fetching leave requests...");
    
    // Fetch leave requests first
    const { data: leaveData, error: leaveError } = await supabase
      .from("leave_requests")
      .select("*")
      .order("created_at", { ascending: false });

    if (leaveError) {
      logger.error("Error fetching leave requests:", leaveError);
      toast({
        title: "Gagal Memuat Data",
        description: leaveError.message,
        variant: "destructive",
      });
      return;
    }

    if (!leaveData || leaveData.length === 0) {
      setLeaveRequests([]);
      return;
    }

    // Get unique user IDs (employee + delegated)
    const userIds = [
      ...new Set([
        ...leaveData.map((r) => r.user_id),
        ...leaveData.map((r: any) => r.delegated_to).filter(Boolean),
      ]),
    ];

    // Fetch profiles for those users
    const { data: profilesData, error: profilesError } = await supabase
      .from("profiles")
      .select("id, full_name, nik, departemen, jabatan, remaining_leave")
      .in("id", userIds);

    if (profilesError) {
      logger.error("Error fetching profiles:", profilesError);
    }

    // Create a map of profiles
    const profilesMap = new Map(
      (profilesData || []).map(p => [p.id, p])
    );

    // Fetch special leave type names (for leave_type = 'izin_khusus')
    const { data: specialTypesData } = await supabase
      .from("special_leave_types")
      .select("id, name");
    const specialTypesMap = new Map(
      (specialTypesData || []).map((t) => [t.id, t.name])
    );

    // Combine leave requests with profiles + delegate info
    const combinedData = leaveData.map((request: any) => ({
      ...request,
      profiles: profilesMap.get(request.user_id) || null,
      delegate_profile: request.delegated_to ? profilesMap.get(request.delegated_to) || null : null,
      special_leave_type_name: request.special_leave_type_id
        ? specialTypesMap.get(request.special_leave_type_id) || null
        : null,
    }));

    logger.debug("Leave requests fetched:", combinedData);
    setLeaveRequests(combinedData);
  };

  // Rincian saldo per tahun yang akan terpotong, ditampilkan sebelum HR klik Setujui
  // (hanya untuk cuti_tahunan; lihat migration 0019_annual_leave_balance_per_year.sql).
  useEffect(() => {
    if (!dialogOpen || dialogAction !== "approve" || !selectedRequestId) {
      setApprovalBreakdown(null);
      return;
    }
    const request = leaveRequests.find((r) => r.id === selectedRequestId);
    if (!request || request.leave_type !== "cuti_tahunan") {
      setApprovalBreakdown(null);
      return;
    }
    let cancelled = false;
    setApprovalBreakdownLoading(true);
    (async () => {
      const { data: splitRows, error: splitError } = await supabase.rpc("split_leave_days_by_year", {
        p_start: request.start_date,
        p_end: request.end_date,
      });
      if (cancelled) return;
      if (splitError || !splitRows) {
        setApprovalBreakdown(null);
        setApprovalBreakdownLoading(false);
        return;
      }
      const years = splitRows.map((r) => r.year);
      const { data: balances } = await supabase
        .from("leave_balances")
        .select("year, quota, used, adjustment, expired")
        .eq("user_id", request.user_id)
        .in("year", years.length ? years : [0]);
      if (cancelled) return;
      const balanceMap = new Map((balances || []).map((b) => [b.year, b]));
      setApprovalBreakdown(
        splitRows.map((r) => {
          const bal = balanceMap.get(r.year);
          return {
            year: r.year,
            days: r.days,
            available: bal ? bal.quota + bal.adjustment - bal.used : 0,
            expired: bal?.expired || false,
          };
        })
      );
      setApprovalBreakdownLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [dialogOpen, dialogAction, selectedRequestId, leaveRequests]);

  const openApprovalDialog = (requestId: string, action: "approve" | "reject") => {
    setSelectedRequestId(requestId);
    setDialogAction(action);
    setDialogOpen(true);
  };

  const handleApprove = async (reason: string) => {
    if (!selectedRequestId) return;
    
    const request = leaveRequests.find(r => r.id === selectedRequestId);
    
    // Use secure RPC function instead of direct update
    const { error } = await supabase.rpc('approve_leave_request', {
      request_id: selectedRequestId,
      notes: reason || null,
    });

    if (error) {
      toast({
        title: "Gagal Menyetujui",
        description: describeLeaveApprovalError(error),
        variant: "destructive",
      });
      throw error;
    } else {
      toast({
        title: "Berhasil",
        description: "Permintaan cuti telah disetujui",
      });
      
      const currentUser = (await supabase.auth.getUser()).data.user;
      if (request && currentUser) {
        await logApprovalAction({
          request_type: "leave",
          request_id: selectedRequestId,
          action_type: "approved",
          performed_by: currentUser.id,
          target_user_id: request.user_id,
          notes: reason || null,
          details: { leave_type: request.leave_type, start_date: request.start_date, end_date: request.end_date },
        });

        const leaveType = formatLeaveTypeForNotification(request.leave_type);
        const startDate = formatDateForNotification(request.start_date);
        const endDate = formatDateForNotification(request.end_date);
        const notification = NotificationTemplates.leaveRequestApproved(leaveType, startDate, endDate);
        notifyEmployee(request.user_id, notification.title, notification.body, { type: 'leave_approved' });

        // Notify the delegated employee (replacement) if assigned
        if (request.delegated_to) {
          const { data: requesterProfile } = await supabase
            .from('profiles')
            .select('full_name')
            .eq('id', request.user_id)
            .single();
          const requesterName = requesterProfile?.full_name || 'Rekan Anda';
          const delegationNotif = NotificationTemplates.leaveDelegationAssigned(
            requesterName,
            startDate,
            endDate,
            request.delegation_notes || 'Lihat detail di aplikasi'
          );
          notifyEmployee(
            request.delegated_to,
            delegationNotif.title,
            delegationNotif.body,
            { type: 'leave_delegation_assigned', leave_request_id: selectedRequestId }
          );
        }
      }
      
      fetchLeaveRequests();
    }
  };

  const handleReject = async (reason: string) => {
    if (!selectedRequestId) return;
    
    const request = leaveRequests.find(r => r.id === selectedRequestId);
    
    // Use secure RPC function instead of direct update
    const { error } = await supabase.rpc('reject_leave_request', {
      request_id: selectedRequestId,
      reason: reason,
    });

    if (error) {
      toast({
        title: "Gagal Menolak",
        description: error.message,
        variant: "destructive",
      });
      throw error;
    } else {
      toast({
        title: "Berhasil",
        description: "Permintaan cuti telah ditolak",
      });
      
      const currentUser = (await supabase.auth.getUser()).data.user;
      if (request && currentUser) {
        await logApprovalAction({
          request_type: "leave",
          request_id: selectedRequestId,
          action_type: "rejected",
          performed_by: currentUser.id,
          target_user_id: request.user_id,
          notes: reason,
          details: { leave_type: request.leave_type },
        });

        const leaveType = formatLeaveTypeForNotification(request.leave_type);
        const notification = NotificationTemplates.leaveRequestRejected(leaveType, reason);
        notifyEmployee(request.user_id, notification.title, notification.body, { type: 'leave_rejected' });
      }
      
      fetchLeaveRequests();
    }
  };

  const handleDelete = async () => {
    if (!deleteTargetId) return;
    try {
      const request = leaveRequests.find((r) => r.id === deleteTargetId);
      
      // Restore leave quota if it was an approved cuti_tahunan
      if (request && request.status === "approved" && request.leave_type === "cuti_tahunan") {
        const { error: restoreError } = await supabase
          .from("profiles")
          .update({ remaining_leave: (request.profiles?.remaining_leave || 0) + request.total_days })
          .eq("id", request.user_id);
        if (restoreError) {
          logger.error("Failed to restore leave quota:", restoreError);
        }
      }

      const { error } = await supabase.from("leave_requests").delete().eq("id", deleteTargetId);
      if (error) throw error;

      toast({ title: "Berhasil", description: "Permintaan cuti berhasil dihapus" });
      fetchLeaveRequests();
    } catch (err) {
      logger.error("Failed to delete leave request:", err);
      toast({ title: "Gagal", description: "Gagal menghapus permintaan cuti", variant: "destructive" });
    } finally {
      setDeleteConfirmOpen(false);
      setDeleteTargetId(null);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "approved":
        return <Badge className="bg-primary">Disetujui</Badge>;
      case "rejected":
        return <Badge variant="destructive">Ditolak</Badge>;
      case "pending":
        return <Badge variant="secondary">Pending</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const formatLeaveType = (type: string, specialName?: string | null) => {
    if (type === "izin_khusus") return specialName || "Izin Khusus";
    const typeMap: Record<string, string> = {
      cuti_tahunan: "Cuti Tahunan",
      izin: "Izin",
      sakit: "Sakit",
      lupa_absen: "Lupa Absen",
      izin_tanpa_upah: "Izin Tanpa Upah",
      istirahat_panjang: "Istirahat Panjang",
      cuti_melahirkan: "Cuti Melahirkan",
      istirahat_keguguran: "Istirahat Keguguran",
      istirahat_haid: "Istirahat Haid",
    };
    return typeMap[type] || type;
  };

  // Sakit berkepanjangan (PP Kemika Pasal 12 ayat 6): hanya admin/HR, wajib surat dokter terlampir.
  const toggleLongSick = async (requestId: string, flag: boolean) => {
    const { error } = await supabase.rpc("set_long_sick_flag", { p_request_id: requestId, p_flag: flag });
    if (error) {
      toast({ title: t("longSick.flag.failed"), description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: t(flag ? "longSick.flag.marked" : "longSick.flag.unmarked") });
    setDetailRequest((d) => (d && d.id === requestId ? { ...d, long_sick: flag } : d));
    fetchLeaveRequests();
  };

  // Surat dokter menyusul tidak datang sampai batas: proses sebagai sakit tanpa surat (PP 2027).
  const markSickWithoutLetter = async (requestId: string) => {
    const { error } = await supabase.rpc("mark_sick_leave_without_letter", { p_request_id: requestId });
    if (error) {
      toast({ title: "Gagal", description: describeLeaveApprovalError(error), variant: "destructive" });
      return;
    }
    toast({ title: "Berhasil", description: "Pengajuan diproses sebagai sakit tanpa surat dokter. Lanjutkan setujui atau tolak." });
    setDetailRequest(null);
    fetchLeaveRequests();
  };

  const viewAttachment = async (path: string) => {
    const { data, error } = await supabase.storage
      .from("leave-attachments")
      .createSignedUrl(path, 60);
    if (error || !data?.signedUrl) {
      toast({ title: "Gagal Membuka Lampiran", description: error?.message || "URL tidak tersedia", variant: "destructive" });
      return;
    }
    window.open(data.signedUrl, "_blank");
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Manajemen Cuti</h1>
            <p className="text-muted-foreground mt-1">Kelola permintaan cuti dan izin karyawan</p>
          </div>
          {isAdmin && (
            <Button onClick={() => setCreateDialogOpen(true)}>
              <Plus className="h-4 w-4 mr-2" />
              Buat Cuti
            </Button>
          )}
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">Total Permintaan</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-center gap-2">
                <Calendar className="h-5 w-5 text-primary" />
                <span className="text-3xl font-bold">{leaveRequests.length}</span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">Pending</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-center gap-2">
                <Clock className="h-5 w-5 text-secondary" />
                <span className="text-3xl font-bold">{leaveRequests.filter((r) => r.status === "pending").length}</span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">Disetujui</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-primary" />
                <span className="text-3xl font-bold">
                  {leaveRequests.filter((r) => r.status === "approved").length}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Daftar Permintaan Cuti</CardTitle>
            <CardDescription>Semua permintaan cuti dan izin karyawan</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-auto max-h-[calc(100vh-400px)]">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nama</TableHead>
                    <TableHead>NIK</TableHead>
                    <TableHead>Departemen</TableHead>
                    <TableHead>Jenis</TableHead>
                    <TableHead>Tanggal</TableHead>
                    <TableHead>Durasi</TableHead>
                    <TableHead>Alasan</TableHead>
                    <TableHead>Status</TableHead>
                    {isAdmin && <TableHead>Aksi</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedRequests.length > 0 ? (
                    paginatedRequests.map((request) => (
                      <TableRow key={request.id}>
                        <TableCell className="font-medium">{request.profiles?.full_name}</TableCell>
                        <TableCell>{request.profiles?.nik}</TableCell>
                        <TableCell>{request.profiles?.departemen}</TableCell>
                        <TableCell>
                          {formatLeaveType(request.leave_type, request.special_leave_type_name)}
                          {request.sick_letter && (
                            <Badge variant={request.sick_letter === "letter_pending" ? "secondary" : "outline"} className="ml-1 text-[10px]">
                              {SICK_LETTER_LABEL[request.sick_letter]}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          {new Date(request.start_date).toLocaleDateString("id-ID")} -
                          {new Date(request.end_date).toLocaleDateString("id-ID")}
                        </TableCell>
                        <TableCell>{request.total_days} hari</TableCell>
                        <TableCell className="max-w-xs truncate">{request.reason}</TableCell>
                        <TableCell>{getStatusBadge(request.status)}</TableCell>
                        {isAdmin && (
                          <TableCell>
                            <div className="flex gap-2">
                              <Button size="sm" variant="outline" onClick={() => setDetailRequest(request)}>
                                <Eye className="h-4 w-4" />
                              </Button>
                              {request.status === "pending" && (
                                <>
                                  <Button size="sm" onClick={() => openApprovalDialog(request.id, "approve")}>
                                    <CheckCircle2 className="h-4 w-4" />
                                  </Button>
                                  <Button size="sm" variant="destructive" onClick={() => openApprovalDialog(request.id, "reject")}>
                                    <XCircle className="h-4 w-4" />
                                  </Button>
                                </>
                              )}
                              {request.status !== "pending" && (
                                <Button size="sm" variant="destructive" onClick={() => { setDeleteTargetId(request.id); setDeleteConfirmOpen(true); }}>
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        )}
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={isAdmin ? 9 : 8} className="text-center py-8 text-muted-foreground">
                        Belum ada permintaan cuti
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>

            <DataTablePagination
              currentPage={currentPage}
              totalItems={leaveRequests.length}
              itemsPerPage={itemsPerPage}
              onPageChange={setCurrentPage}
              onItemsPerPageChange={setItemsPerPage}
            />
          </CardContent>
        </Card>
      </div>
      
      <ApprovalReasonDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        action={dialogAction}
        onConfirm={dialogAction === "approve" ? handleApprove : handleReject}
        title="Permintaan Cuti"
      >
        {approvalBreakdownLoading && (
          <p className="text-xs text-muted-foreground">Memeriksa saldo cuti...</p>
        )}
        {approvalBreakdown && approvalBreakdown.length > 0 && (
          <Alert variant={approvalBreakdown.some((b) => b.expired || b.available < b.days) ? "destructive" : "default"}>
            <Info className="h-4 w-4" />
            <AlertDescription>
              <div className="space-y-1">
                <p className="text-xs font-medium">Saldo yang akan terpotong:</p>
                {approvalBreakdown.map((b) => (
                  <div key={b.year} className="flex items-center justify-between text-xs">
                    <span>Tahun {b.year}: {b.days} hari</span>
                    <span className={b.expired || b.available < b.days ? "text-destructive font-medium" : "text-muted-foreground"}>
                      {b.expired ? "sudah hangus" : `sisa saldo ${b.available} hari`}
                    </span>
                  </div>
                ))}
              </div>
            </AlertDescription>
          </Alert>
        )}
      </ApprovalReasonDialog>

      <AdminCreateLeaveDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        onCreated={fetchLeaveRequests}
      />

      {/* Detail Dialog */}
      <Dialog open={!!detailRequest} onOpenChange={(open) => !open && setDetailRequest(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Detail Permintaan Cuti</DialogTitle>
            <DialogDescription>Informasi lengkap permohonan cuti/izin karyawan</DialogDescription>
          </DialogHeader>
          {detailRequest && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-sm text-muted-foreground">Nama</p>
                  <p className="font-medium">{detailRequest.profiles?.full_name || "-"}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">NIK</p>
                  <p className="font-medium">{detailRequest.profiles?.nik || "-"}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Departemen</p>
                  <p className="font-medium">{detailRequest.profiles?.departemen || "-"}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Jenis Cuti</p>
                  <p className="font-medium">{formatLeaveType(detailRequest.leave_type, detailRequest.special_leave_type_name)}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Tanggal Mulai</p>
                  <p className="font-medium">{new Date(detailRequest.start_date).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Tanggal Selesai</p>
                  <p className="font-medium">{new Date(detailRequest.end_date).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Durasi</p>
                  <p className="font-medium">{detailRequest.total_days} hari</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Status</p>
                  {getStatusBadge(detailRequest.status)}
                </div>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Alasan</p>
                <p className="font-medium whitespace-pre-wrap">{detailRequest.reason}</p>
              </div>
              {detailRequest.sick_letter && (
                <div className="space-y-1">
                  <p className="text-sm text-muted-foreground">Surat Dokter</p>
                  <p className="font-medium">
                    {SICK_LETTER_LABEL[detailRequest.sick_letter]}
                    {detailRequest.sick_letter === "letter_pending" && detailRequest.sick_letter_due ? `, batas ${detailRequest.sick_letter_due}` : ""}
                    {detailRequest.unpaid_days > 0 ? ` · ${detailRequest.unpaid_days} hari izin tanpa upah` : ""}
                  </p>
                  {(userRole === "admin" || userRole === "hr") && detailRequest.leave_type === "sakit" && detailRequest.attachment_url && (
                    <div className="flex items-center gap-2 pt-1">
                      <Checkbox
                        id="long-sick-flag"
                        checked={!!detailRequest.long_sick}
                        onCheckedChange={(v) => toggleLongSick(detailRequest.id, v === true)}
                      />
                      <Label htmlFor="long-sick-flag" className="text-sm">{t("longSick.flag.label")}</Label>
                    </div>
                  )}
                  {(userRole === "admin" || userRole === "hr") && detailRequest.leave_type === "sakit" && (
                    <p className="text-xs text-muted-foreground">{t("longSick.flag.hint")}</p>
                  )}
                  {isAdmin && detailRequest.status === "pending" && detailRequest.sick_letter === "letter_pending" && (
                    <Button size="sm" variant="outline" onClick={() => markSickWithoutLetter(detailRequest.id)}>
                      Jadikan sakit tanpa surat
                    </Button>
                  )}
                </div>
              )}
              {detailRequest.attachment_url && (
                <div>
                  <p className="text-sm text-muted-foreground mb-1">Lampiran Dokumen</p>
                  <Button size="sm" variant="outline" onClick={() => viewAttachment(detailRequest.attachment_url)}>
                    <Eye className="h-4 w-4 mr-1" />
                    Lihat Lampiran
                  </Button>
                </div>
              )}
              {(detailRequest.delegated_to || detailRequest.delegation_notes) && (
                <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
                  <p className="text-sm font-semibold">Pendelegasian Tugas</p>
                  <div>
                    <p className="text-xs text-muted-foreground">Karyawan Pengganti</p>
                    <p className="text-sm font-medium">
                      {detailRequest.delegate_profile?.full_name || "-"}
                      {detailRequest.delegate_profile?.jabatan ? ` - ${detailRequest.delegate_profile.jabatan}` : ""}
                    </p>
                  </div>
                  {detailRequest.delegation_notes && (
                    <div>
                      <p className="text-xs text-muted-foreground">Detail Tugas</p>
                      <p className="text-sm whitespace-pre-wrap">{detailRequest.delegation_notes}</p>
                    </div>
                  )}
                </div>
              )}
              {detailRequest.approval_notes && (
                <div>
                  <p className="text-sm text-muted-foreground">Catatan Persetujuan</p>
                  <p className="font-medium whitespace-pre-wrap">{detailRequest.approval_notes}</p>
                </div>
              )}
              {detailRequest.rejection_reason && (
                <div>
                  <p className="text-sm text-muted-foreground">Alasan Penolakan</p>
                  <p className="font-medium whitespace-pre-wrap text-destructive">{detailRequest.rejection_reason}</p>
                </div>
              )}
              <div>
                <p className="text-sm text-muted-foreground">Tanggal Pengajuan</p>
                <p className="font-medium">{new Date(detailRequest.created_at).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })}</p>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus Permintaan Cuti</AlertDialogTitle>
            <AlertDialogDescription>
              Apakah Anda yakin ingin menghapus permintaan cuti ini? Jika cuti tahunan yang sudah disetujui, kuota cuti karyawan akan dikembalikan. Tindakan ini tidak dapat dibatalkan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Hapus</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DashboardLayout>
  );
};

export default Leave;
