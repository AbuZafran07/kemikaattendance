import { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import DashboardLayout from "@/components/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Car, CheckCircle2, XCircle, Plus, FileDown, ShieldAlert, Ban, Eye, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { exportToExcelFile } from "@/lib/excelExport";
import { describeVehicleRpcError, getDaysToExpiry, getDocumentExpiryLevel } from "@/lib/vehicleBooking";
import { formatVehicleDate, formatVehicleTimestamp, getVehicleStatusLabel, vehicleTodayWib } from "@/lib/vehicleHandover";
import { VehicleHandoverDetailDialog, VehicleHandoverDetails } from "@/components/vehicle/VehicleHandoverDetails";
import { format, subDays, differenceInCalendarDays } from "date-fns";

interface VehicleRow {
  id: string;
  name: string;
  plate_number: string;
  year: number | null;
  color: string | null;
  current_km: number;
  is_active: boolean;
}

interface BookingRow {
  id: string;
  vehicle_id: string;
  user_id: string;
  start_date: string;
  end_date: string;
  start_time: string;
  end_time: string;
  purpose: string;
  status: string;
  flags: string[];
  km_start: number | null;
  km_end: number | null;
  fuel_start: number | null;
  fuel_end: number | null;
  return_notes: string | null;
  confirm_notes: string | null;
  pickup_at: string | null;
  return_at: string | null;
  pickup_lat: number | null;
  pickup_lng: number | null;
  return_lat: number | null;
  return_lng: number | null;
  vehicles: { name: string; plate_number: string } | null;
  profiles: { full_name: string; departemen: string | null } | null;
}

interface OverdueBookingRow extends BookingRow {
  block_waived_by: string | null;
  block_waived_at: string | null;
  block_waive_reason: string | null;
  waived_by_profile: { full_name: string } | null;
}

interface DocumentRow {
  id: string;
  vehicle_id: string;
  doc_type: "stnk" | "pajak" | "asuransi";
  expiry_date: string | null;
  policy_number: string | null;
}

interface BlockRow {
  id: string;
  vehicle_id: string;
  start_date: string;
  end_date: string;
  reason: string;
}

const emptyVehicleForm = { name: "", plate_number: "", year: "", color: "", current_km: "0" };

const VehicleManagement = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { profile } = useAuth();
  const [isManager, setIsManager] = useState<boolean | null>(null);
  const [tab, setTab] = useState("persetujuan");

  const [pending, setPending] = useState<BookingRow[]>([]);
  const [awaitingConfirm, setAwaitingConfirm] = useState<BookingRow[]>([]);
  const [rejectTarget, setRejectTarget] = useState<BookingRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [confirmTarget, setConfirmTarget] = useState<BookingRow | null>(null);
  const [confirmNotes, setConfirmNotes] = useState("");
  const [overdue, setOverdue] = useState<OverdueBookingRow[]>([]);
  const [waiveTarget, setWaiveTarget] = useState<OverdueBookingRow | null>(null);
  const [waiveReason, setWaiveReason] = useState("");
  const [waiving, setWaiving] = useState(false);
  const [monitoring, setMonitoring] = useState<BookingRow[]>([]);
  const [detailTarget, setDetailTarget] = useState<BookingRow | null>(null);

  const [vehicles, setVehicles] = useState<VehicleRow[]>([]);
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [blocks, setBlocks] = useState<BlockRow[]>([]);
  const [vehicleDialog, setVehicleDialog] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<VehicleRow | null>(null);
  const [vehicleForm, setVehicleForm] = useState(emptyVehicleForm);
  const [docDialog, setDocDialog] = useState<VehicleRow | null>(null);
  const [blockDialog, setBlockDialog] = useState<VehicleRow | null>(null);
  const [blockForm, setBlockForm] = useState({ start_date: "", end_date: "", reason: "" });

  const [rekapRows, setRekapRows] = useState<BookingRow[]>([]);
  const [rekapFrom, setRekapFrom] = useState(format(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000), "yyyy-MM-dd"));
  const [rekapTo, setRekapTo] = useState(format(new Date(), "yyyy-MM-dd"));

  useEffect(() => {
    const checkManager = async () => {
      const { data, error } = await supabase.rpc("is_vehicle_manager" as any, { p_uid: profile?.id });
      setIsManager(!error && data === true);
    };
    if (profile?.id) checkManager();
  }, [profile?.id]);

  const fetchApprovals = useCallback(async () => {
    const { data, error } = await supabase
      .from("vehicle_bookings" as any)
      .select("*, vehicles(name, plate_number), profiles!vehicle_bookings_user_id_fkey(full_name, departemen)")
      .in("status", ["menunggu", "menunggu_konfirmasi"])
      .order("created_at", { ascending: true });
    if (error) {
      toast({ title: "Gagal memuat daftar persetujuan", description: error.message, variant: "destructive" });
      return;
    }
    const rows = (data as unknown as BookingRow[]) || [];
    setPending(rows.filter((r) => r.status === "menunggu"));
    setAwaitingConfirm(rows.filter((r) => r.status === "menunggu_konfirmasi"));
  }, [toast]);

  const fetchOverdue = useCallback(async () => {
    const cutoff = format(subDays(new Date(), 2), "yyyy-MM-dd");
    const { data, error } = await supabase
      .from("vehicle_bookings" as any)
      .select(
        "*, vehicles(name, plate_number), profiles!vehicle_bookings_user_id_fkey(full_name, departemen), waived_by_profile:profiles!vehicle_bookings_block_waived_by_fkey(full_name)"
      )
      .eq("status", "dipakai")
      .lte("end_date", cutoff)
      .order("end_date", { ascending: true });
    if (error) {
      toast({ title: "Gagal memuat daftar keterlambatan", description: error.message, variant: "destructive" });
      return;
    }
    setOverdue((data as unknown as OverdueBookingRow[]) || []);
  }, [toast]);

  // Peminjaman yang sudah disetujui dan masih berjalan: belum ambil kunci / sedang dipakai.
  const fetchMonitoring = useCallback(async () => {
    const { data, error } = await supabase
      .from("vehicle_bookings" as any)
      .select("*, vehicles(name, plate_number), profiles!vehicle_bookings_user_id_fkey(full_name, departemen)")
      .in("status", ["disetujui", "dipakai"])
      .order("start_date", { ascending: true });
    if (error) {
      toast({ title: "Gagal memuat pemantauan", description: error.message, variant: "destructive" });
      return;
    }
    setMonitoring((data as unknown as BookingRow[]) || []);
  }, [toast]);

  const fetchFleet = useCallback(async () => {
    const [v, d, b] = await Promise.all([
      supabase.from("vehicles" as any).select("*").order("name"),
      supabase.from("vehicle_documents" as any).select("*"),
      supabase.from("vehicle_blocks" as any).select("*").order("start_date"),
    ]);
    if (v.error || d.error || b.error) {
      toast({
        title: "Gagal memuat data armada",
        description: v.error?.message || d.error?.message || b.error?.message,
        variant: "destructive",
      });
    }
    setVehicles((v.data as unknown as VehicleRow[]) || []);
    setDocuments((d.data as unknown as DocumentRow[]) || []);
    setBlocks((b.data as unknown as BlockRow[]) || []);
  }, [toast]);

  const fetchRekap = useCallback(async () => {
    const { data, error } = await supabase
      .from("vehicle_bookings" as any)
      .select("*, vehicles(name, plate_number), profiles!vehicle_bookings_user_id_fkey(full_name, departemen)")
      .gte("start_date", rekapFrom)
      .lte("end_date", rekapTo)
      .order("start_date", { ascending: false });
    if (error) {
      toast({ title: "Gagal memuat rekap", description: error.message, variant: "destructive" });
      return;
    }
    setRekapRows((data as unknown as BookingRow[]) || []);
  }, [rekapFrom, rekapTo, toast]);

  useEffect(() => {
    if (isManager) {
      fetchApprovals();
      fetchOverdue();
      fetchMonitoring();
      fetchFleet();
      fetchRekap();
    }
  }, [isManager, fetchApprovals, fetchOverdue, fetchMonitoring, fetchFleet, fetchRekap]);

  useEffect(() => {
    if (!isManager) return;
    const refresh = () => {
      fetchApprovals();
      fetchMonitoring();
      fetchOverdue();
    };
    const interval = setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", refresh);
    };
  }, [isManager, fetchApprovals, fetchMonitoring, fetchOverdue]);

  const approve = async (id: string) => {
    try {
      const { error } = await supabase.rpc("vehicle_approve" as any, { p_booking_id: id });
      if (error) throw error;
      toast({ title: "Peminjaman disetujui" });
      fetchApprovals();
      fetchMonitoring();
    } catch (err) {
      toast({ title: "Gagal", description: describeVehicleRpcError(err instanceof Error ? err.message : String(err)), variant: "destructive" });
    }
  };

  const reject = async () => {
    if (!rejectTarget || !rejectReason.trim()) {
      toast({ title: "Alasan penolakan wajib diisi", variant: "destructive" });
      return;
    }
    try {
      const { error } = await supabase.rpc("vehicle_reject" as any, { p_booking_id: rejectTarget.id, p_reason: rejectReason.trim() });
      if (error) throw error;
      toast({ title: "Peminjaman ditolak" });
      setRejectTarget(null);
      setRejectReason("");
      fetchApprovals();
    } catch (err) {
      toast({ title: "Gagal", description: describeVehicleRpcError(err instanceof Error ? err.message : String(err)), variant: "destructive" });
    }
  };

  const confirmReturn = async () => {
    if (!confirmTarget) return;
    try {
      const { error } = await supabase.rpc("vehicle_confirm_return" as any, { p_booking_id: confirmTarget.id, p_notes: confirmNotes.trim() || null });
      if (error) throw error;
      toast({ title: "Pengembalian dikonfirmasi" });
      setConfirmTarget(null);
      setConfirmNotes("");
      fetchApprovals();
      fetchFleet();
      fetchMonitoring();
      fetchOverdue();
      fetchRekap();
    } catch (err) {
      toast({ title: "Gagal", description: describeVehicleRpcError(err instanceof Error ? err.message : String(err)), variant: "destructive" });
    }
  };

  const waiveBlock = async () => {
    if (!waiveTarget) return;
    if (waiveReason.trim().length < 10) {
      toast({ title: "Alasan pembebasan wajib diisi (minimal 10 karakter)", variant: "destructive" });
      return;
    }
    setWaiving(true);
    try {
      const { error } = await supabase.rpc("vehicle_waive_block" as any, {
        p_booking_id: waiveTarget.id,
        p_reason: waiveReason.trim(),
      });
      if (error) throw error;
      toast({ title: "Blokir absen dibebaskan" });
      setWaiveTarget(null);
      setWaiveReason("");
      fetchOverdue();
    } catch (err) {
      toast({ title: "Gagal membebaskan blokir", description: describeVehicleRpcError(err instanceof Error ? err.message : String(err)), variant: "destructive" });
    } finally {
      setWaiving(false);
    }
  };

  const openEditVehicle = (v: VehicleRow | null) => {
    setEditingVehicle(v);
    setVehicleForm(
      v
        ? { name: v.name, plate_number: v.plate_number, year: v.year?.toString() || "", color: v.color || "", current_km: v.current_km.toString() }
        : emptyVehicleForm
    );
    setVehicleDialog(true);
  };

  const saveVehicle = async () => {
    if (!vehicleForm.name.trim() || !vehicleForm.plate_number.trim()) {
      toast({ title: "Nama dan nomor polisi wajib diisi", variant: "destructive" });
      return;
    }
    const payload = {
      name: vehicleForm.name.trim(),
      plate_number: vehicleForm.plate_number.trim().toUpperCase(),
      year: vehicleForm.year ? Number(vehicleForm.year) : null,
      color: vehicleForm.color.trim() || null,
      current_km: Number(vehicleForm.current_km) || 0,
    };
    const query = editingVehicle
      ? supabase.from("vehicles" as any).update(payload).eq("id", editingVehicle.id)
      : supabase.from("vehicles" as any).insert([payload]);
    const { error } = await query;
    if (error) {
      toast({ title: "Gagal menyimpan kendaraan", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: "Data kendaraan disimpan" });
    setVehicleDialog(false);
    fetchFleet();
  };

  const toggleActive = async (v: VehicleRow) => {
    const { error } = await supabase.from("vehicles" as any).update({ is_active: !v.is_active }).eq("id", v.id);
    if (error) {
      toast({ title: "Gagal mengubah status kendaraan", description: error.message, variant: "destructive" });
      return;
    }
    fetchFleet();
  };

  const docsFor = (vehicleId: string) => documents.filter((d) => d.vehicle_id === vehicleId);
  const blocksFor = (vehicleId: string) => blocks.filter((b) => b.vehicle_id === vehicleId);

  const saveDocument = async (vehicleId: string, docType: "stnk" | "pajak" | "asuransi", expiryDate: string, policyNumber: string) => {
    const { error } = await supabase
      .from("vehicle_documents" as any)
      .upsert({ vehicle_id: vehicleId, doc_type: docType, expiry_date: expiryDate || null, policy_number: policyNumber || null }, { onConflict: "vehicle_id,doc_type" });
    if (error) {
      toast({ title: "Gagal menyimpan dokumen", description: error.message, variant: "destructive" });
      return;
    }
    fetchFleet();
  };

  const addBlock = async () => {
    if (!blockDialog || !blockForm.start_date || !blockForm.end_date || !blockForm.reason.trim()) {
      toast({ title: "Lengkapi tanggal dan alasan blokir", variant: "destructive" });
      return;
    }
    const { error } = await supabase.from("vehicle_blocks" as any).insert([
      { vehicle_id: blockDialog.id, start_date: blockForm.start_date, end_date: blockForm.end_date, reason: blockForm.reason.trim(), created_by: profile?.id },
    ]);
    if (error) {
      toast({ title: "Gagal menambah blokir", description: describeVehicleRpcError(error.message), variant: "destructive" });
      return;
    }
    toast({ title: "Blokir servis ditambahkan" });
    setBlockForm({ start_date: "", end_date: "", reason: "" });
    fetchFleet();
  };

  const removeBlock = async (id: string) => {
    const { error } = await supabase.from("vehicle_blocks" as any).delete().eq("id", id);
    if (error) {
      toast({ title: "Gagal menghapus blokir", description: error.message, variant: "destructive" });
      return;
    }
    fetchFleet();
  };

  const exportRekap = async () => {
    const rows = rekapRows.map((r) => ({
      Kendaraan: `${r.vehicles?.name} - ${r.vehicles?.plate_number}`,
      Peminjam: r.profiles?.full_name || "-",
      Departemen: r.profiles?.departemen || "-",
      "Tanggal Mulai": r.start_date,
      "Tanggal Selesai": r.end_date,
      Tujuan: r.purpose,
      Status: r.status,
      "KM Awal": r.km_start ?? "-",
      "KM Akhir": r.km_end ?? "-",
      "BBM Awal": r.fuel_start ?? "-",
      "BBM Akhir": r.fuel_end ?? "-",
      Catatan: r.flags?.join(", ") || "-",
    }));
    await exportToExcelFile(rows, "Rekap Peminjaman Kendaraan", `Rekap-Kendaraan-${rekapFrom}_${rekapTo}.xlsx`);
  };

  if (isManager === null) {
    return <DashboardLayout><div className="min-h-[50vh] flex items-center justify-center text-muted-foreground">Memuat...</div></DashboardLayout>;
  }

  if (!isManager) {
    return (
      <DashboardLayout>
      <div className="min-h-[50vh] flex items-center justify-center">
        <Card className="max-w-md">
          <CardContent className="py-8 text-center space-y-2">
            <ShieldAlert className="h-8 w-8 mx-auto text-muted-foreground" />
            <p className="text-muted-foreground">Halaman ini khusus untuk admin, HR, atau staf GA yang ditunjuk.</p>
            <Button variant="outline" onClick={() => navigate("/employee")}>Kembali</Button>
          </CardContent>
        </Card>
      </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Car className="h-6 w-6 shrink-0" /> Manajemen Kendaraan (GA)
        </h1>
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="persetujuan">Persetujuan</TabsTrigger>
            <TabsTrigger value="pemantauan">Pemantauan</TabsTrigger>
            <TabsTrigger value="armada">Armada</TabsTrigger>
            <TabsTrigger value="rekap">Rekap</TabsTrigger>
          </TabsList>

          <TabsContent value="persetujuan" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Menunggu Persetujuan ({pending.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {pending.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Tidak ada pengajuan menunggu.</p>
                ) : (
                  pending.map((b) => (
                    <div key={b.id} className="rounded-lg border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="font-medium">{b.profiles?.full_name} — {b.vehicles?.name} ({b.vehicles?.plate_number})</p>
                        <p className="text-sm text-muted-foreground">
                          {format(new Date(b.start_date), "d MMM")} - {format(new Date(b.end_date), "d MMM")} · {b.purpose}
                        </p>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <Button size="sm" onClick={() => approve(b.id)}>
                          <CheckCircle2 className="h-4 w-4 mr-1" /> Setujui
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setRejectTarget(b)}>
                          <XCircle className="h-4 w-4 mr-1" /> Tolak
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Menunggu Konfirmasi Pengembalian ({awaitingConfirm.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {awaitingConfirm.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Tidak ada pengembalian menunggu konfirmasi.</p>
                ) : (
                  awaitingConfirm.map((b) => (
                    <div key={b.id} className="rounded-lg border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="font-medium">{b.profiles?.full_name} — {b.vehicles?.name} ({b.vehicles?.plate_number})</p>
                        <p className="text-sm text-muted-foreground">
                          KM {b.km_start} → {b.km_end} · BBM {b.fuel_start} → {b.fuel_end}
                        </p>
                        {b.flags?.length > 0 && (
                          <div className="flex gap-1 mt-1 flex-wrap">
                            {b.flags.map((f) => (
                              <Badge key={f} variant="destructive" className="text-xs">{f.replace(/_/g, " ")}</Badge>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <Button size="sm" variant="outline" onClick={() => setDetailTarget(b)}>
                          <Eye className="h-4 w-4 mr-1" /> Data & Foto
                        </Button>
                        <Button size="sm" onClick={() => setConfirmTarget(b)}>Konfirmasi</Button>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-destructive" /> Kendaraan Belum Dikembalikan ≥2 Hari ({overdue.length})
                </CardTitle>
                <CardDescription>Absen peminjam diblokir otomatis sampai pengembalian diselesaikan, kecuali dibebaskan.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {overdue.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Tidak ada keterlambatan pengembalian.</p>
                ) : (
                  overdue.map((b) => {
                    const daysOverdue = differenceInCalendarDays(new Date(), new Date(`${b.end_date}T00:00:00`));
                    return (
                      <div key={b.id} className="rounded-lg border p-3 space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div>
                            <p className="font-medium">{b.profiles?.full_name} — {b.vehicles?.name} ({b.vehicles?.plate_number})</p>
                            <p className="text-sm text-muted-foreground">
                              Jatuh tempo {format(new Date(`${b.end_date}T00:00:00`), "d MMM yyyy")} · terlambat {daysOverdue} hari
                            </p>
                          </div>
                          {!b.block_waived_at && (
                            <Badge variant="destructive">Absen peminjam diblokir</Badge>
                          )}
                        </div>
                        {b.block_waived_at ? (
                          <p className="text-sm text-muted-foreground">
                            Blokir dibebaskan oleh {b.waived_by_profile?.full_name || "-"} pada{" "}
                            {format(new Date(b.block_waived_at), "d MMM yyyy HH:mm")} · Alasan: {b.block_waive_reason}
                          </p>
                        ) : (
                          <Button size="sm" variant="outline" onClick={() => setWaiveTarget(b)}>
                            <Ban className="h-4 w-4 mr-1" /> Bebaskan Blokir
                          </Button>
                        )}
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="pemantauan" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground max-w-2xl">
                Peminjaman yang sudah disetujui: siapa yang belum ambil kunci, siapa yang sedang membawa kendaraan, beserta data dan foto yang mereka unggah.
              </p>
              <Button size="sm" variant="outline" onClick={fetchMonitoring}>
                <RefreshCw className="h-4 w-4 mr-1" /> Muat ulang
              </Button>
            </div>
            {(() => {
              const today = vehicleTodayWib();
              const ready = monitoring.filter((b) => b.status === "disetujui");
              const inUse = monitoring.filter((b) => b.status === "dipakai");
              return (
                <>
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">Disetujui, Belum Ambil Kunci ({ready.length})</CardTitle>
                      <CardDescription>Peminjam belum mengisi KM dan foto awal.</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-2">
                      {ready.length === 0 ? (
                        <p className="text-sm text-muted-foreground">Tidak ada peminjaman yang menunggu ambil kunci.</p>
                      ) : (
                        ready.map((b) => (
                          <div key={b.id} className="rounded-lg border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="font-medium break-words">{b.profiles?.full_name} — {b.vehicles?.name} ({b.vehicles?.plate_number})</p>
                              <p className="text-sm text-muted-foreground break-words">
                                {formatVehicleDate(b.start_date)}{b.end_date !== b.start_date ? ` – ${formatVehicleDate(b.end_date)}` : ""} · {b.start_time?.slice(0, 5)}-{b.end_time?.slice(0, 5)} · {b.purpose}
                              </p>
                            </div>
                            {today > b.end_date ? (
                              <Badge variant="destructive" className="shrink-0 self-start sm:self-center">Jadwal lewat, kunci tidak diambil</Badge>
                            ) : today < b.start_date ? (
                              <Badge variant="outline" className="shrink-0 self-start sm:self-center">Mulai {formatVehicleDate(b.start_date)}</Badge>
                            ) : (
                              <Badge variant="secondary" className="shrink-0 self-start sm:self-center">Hari ini, belum ambil kunci</Badge>
                            )}
                          </div>
                        ))
                      )}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">Sedang Dipakai ({inUse.length})</CardTitle>
                      <CardDescription>Kunci sudah diambil dan kendaraan belum dikembalikan.</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-2">
                      {inUse.length === 0 ? (
                        <p className="text-sm text-muted-foreground">Tidak ada kendaraan yang sedang dipakai.</p>
                      ) : (
                        inUse.map((b) => {
                          const late = new Date().getTime() > new Date(`${b.end_date}T${b.end_time || "23:59:59"}+07:00`).getTime();
                          return (
                            <div key={b.id} className="rounded-lg border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div className="min-w-0 space-y-0.5">
                                <p className="font-medium break-words">{b.profiles?.full_name} — {b.vehicles?.name} ({b.vehicles?.plate_number})</p>
                                <p className="text-sm text-muted-foreground break-words">
                                  Kunci diambil {formatVehicleTimestamp(b.pickup_at)} · KM awal {b.km_start?.toLocaleString("id-ID") ?? "-"} · BBM {b.fuel_start ?? "-"}/8
                                </p>
                                <p className="text-sm text-muted-foreground break-words">
                                  Harus kembali {formatVehicleDate(b.end_date)} pukul {b.end_time?.slice(0, 5)}
                                </p>
                                <div className="flex gap-1 flex-wrap pt-1">
                                  {late && <Badge variant="destructive" className="text-xs">Lewat jadwal kembali</Badge>}
                                  {b.flags?.map((f) => (
                                    <Badge key={f} variant="destructive" className="text-xs">{f.replace(/_/g, " ")}</Badge>
                                  ))}
                                </div>
                              </div>
                              <Button size="sm" variant="outline" className="shrink-0 self-start sm:self-center" onClick={() => setDetailTarget(b)}>
                                <Eye className="h-4 w-4 mr-1" /> Data & Foto
                              </Button>
                            </div>
                          );
                        })
                      )}
                    </CardContent>
                  </Card>
                </>
              );
            })()}
          </TabsContent>

          <TabsContent value="armada" className="space-y-4">
            <div className="flex justify-end">
              <Button onClick={() => openEditVehicle(null)}><Plus className="h-4 w-4 mr-1" /> Tambah Kendaraan</Button>
            </div>
            {vehicles.map((v) => {
              const vDocs = docsFor(v.id);
              const vBlocks = blocksFor(v.id);
              return (
                <Card key={v.id}>
                  <CardHeader>
                    <CardTitle className="text-base flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <span>{v.name} — {v.plate_number} {!v.is_active && <Badge variant="outline" className="ml-2">Nonaktif</Badge>}</span>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => openEditVehicle(v)}>Edit</Button>
                        <Button size="sm" variant="outline" onClick={() => toggleActive(v)}>
                          {v.is_active ? "Nonaktifkan" : "Aktifkan"}
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setDocDialog(v)}>Dokumen</Button>
                        <Button size="sm" variant="outline" onClick={() => setBlockDialog(v)}>
                          <Ban className="h-4 w-4 mr-1" /> Blokir Servis
                        </Button>
                      </div>
                    </CardTitle>
                    <CardDescription>KM saat ini: {v.current_km.toLocaleString("id-ID")} · Tahun {v.year || "-"} · Warna {v.color || "-"}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    <div className="flex gap-2 flex-wrap">
                      {vDocs.map((d) => {
                        const days = d.expiry_date ? getDaysToExpiry(d.expiry_date, format(new Date(), "yyyy-MM-dd")) : null;
                        const level = days !== null ? getDocumentExpiryLevel(days) : "ok";
                        const color =
                          level === "expired" ? "bg-red-500/10 text-red-600" :
                          level === "h7" ? "bg-red-500/10 text-red-600" :
                          level === "h30" ? "bg-amber-500/10 text-amber-600" : "bg-green-500/10 text-green-600";
                        return (
                          <Badge key={d.doc_type} variant="outline" className={color}>
                            {d.doc_type.toUpperCase()}: {d.expiry_date || "belum diisi"}
                          </Badge>
                        );
                      })}
                    </div>
                    {vBlocks.length > 0 && (
                      <div className="space-y-1">
                        {vBlocks.map((b) => (
                          <div key={b.id} className="flex items-center justify-between text-sm bg-muted rounded px-2 py-1">
                            <span>{b.start_date} - {b.end_date}: {b.reason}</span>
                            <Button size="sm" variant="ghost" onClick={() => removeBlock(b.id)}>Hapus</Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </TabsContent>

          <TabsContent value="rekap" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Rekap Peminjaman</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex gap-3 items-end flex-wrap">
                  <div className="space-y-1.5">
                    <Label>Dari</Label>
                    <Input type="date" value={rekapFrom} onChange={(e) => setRekapFrom(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Sampai</Label>
                    <Input type="date" value={rekapTo} onChange={(e) => setRekapTo(e.target.value)} />
                  </div>
                  <Button variant="outline" onClick={fetchRekap}>Terapkan</Button>
                  <Button onClick={exportRekap}><FileDown className="h-4 w-4 mr-1" /> Ekspor Excel</Button>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Kendaraan</TableHead>
                      <TableHead>Peminjam</TableHead>
                      <TableHead>Tanggal</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Catatan</TableHead>
                      <TableHead className="text-right">Serah Terima</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rekapRows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>{r.vehicles?.name} ({r.vehicles?.plate_number})</TableCell>
                        <TableCell>{r.profiles?.full_name}</TableCell>
                        <TableCell>{r.start_date} - {r.end_date}</TableCell>
                        <TableCell>{getVehicleStatusLabel(r.status)}</TableCell>
                        <TableCell>{r.flags?.join(", ") || "-"}</TableCell>
                        <TableCell className="text-right">
                          {r.pickup_at ? (
                            <Button size="sm" variant="ghost" onClick={() => setDetailTarget(r)}>
                              <Eye className="h-4 w-4 mr-1" /> Data & Foto
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">Belum ada</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      {/* Dialog: tambah/edit mobil */}
      <Dialog open={vehicleDialog} onOpenChange={setVehicleDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingVehicle ? "Edit Kendaraan" : "Tambah Kendaraan"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label>Nama</Label><Input value={vehicleForm.name} onChange={(e) => setVehicleForm({ ...vehicleForm, name: e.target.value })} /></div>
            <div className="space-y-1.5"><Label>Nomor Polisi</Label><Input value={vehicleForm.plate_number} onChange={(e) => setVehicleForm({ ...vehicleForm, plate_number: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label>Tahun</Label><Input type="number" value={vehicleForm.year} onChange={(e) => setVehicleForm({ ...vehicleForm, year: e.target.value })} /></div>
              <div className="space-y-1.5"><Label>Warna</Label><Input value={vehicleForm.color} onChange={(e) => setVehicleForm({ ...vehicleForm, color: e.target.value })} /></div>
            </div>
            <div className="space-y-1.5"><Label>KM Saat Ini</Label><Input type="number" value={vehicleForm.current_km} onChange={(e) => setVehicleForm({ ...vehicleForm, current_km: e.target.value })} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setVehicleDialog(false)}>Batal</Button>
            <Button onClick={saveVehicle}>Simpan</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: dokumen kendaraan */}
      <Dialog open={!!docDialog} onOpenChange={(open) => !open && setDocDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Dokumen — {docDialog?.name}</DialogTitle>
            <DialogDescription>STNK, pajak, dan asuransi. Pengingat otomatis dikirim H-30 dan H-7 sebelum kedaluwarsa.</DialogDescription>
          </DialogHeader>
          {docDialog && (
            <div className="space-y-3">
              {(["stnk", "pajak", "asuransi"] as const).map((docType) => {
                const existing = docsFor(docDialog.id).find((d) => d.doc_type === docType);
                return (
                  <div key={docType} className="grid grid-cols-2 gap-2 items-end border-b pb-2">
                    <div className="space-y-1.5 col-span-2">
                      <Label className="uppercase">{docType}</Label>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Tanggal kedaluwarsa</Label>
                      <Input
                        type="date"
                        defaultValue={existing?.expiry_date || ""}
                        onBlur={(e) => saveDocument(docDialog.id, docType, e.target.value, existing?.policy_number || "")}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">No. polis/dokumen</Label>
                      <Input
                        defaultValue={existing?.policy_number || ""}
                        onBlur={(e) => saveDocument(docDialog.id, docType, existing?.expiry_date || "", e.target.value)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setDocDialog(null)}>Tutup</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: blokir servis */}
      <Dialog open={!!blockDialog} onOpenChange={(open) => !open && setBlockDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Blokir Kendaraan Untuk Servis — {blockDialog?.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label>Dari</Label><Input type="date" value={blockForm.start_date} onChange={(e) => setBlockForm({ ...blockForm, start_date: e.target.value })} /></div>
              <div className="space-y-1.5"><Label>Sampai</Label><Input type="date" value={blockForm.end_date} onChange={(e) => setBlockForm({ ...blockForm, end_date: e.target.value })} /></div>
            </div>
            <div className="space-y-1.5"><Label>Alasan</Label><Textarea value={blockForm.reason} onChange={(e) => setBlockForm({ ...blockForm, reason: e.target.value })} rows={2} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBlockDialog(null)}>Tutup</Button>
            <Button onClick={addBlock}>Tambah Blokir</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: tolak pengajuan */}
      <Dialog open={!!rejectTarget} onOpenChange={(open) => !open && setRejectTarget(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Tolak Pengajuan</DialogTitle></DialogHeader>
          <Textarea placeholder="Alasan penolakan" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} rows={3} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectTarget(null)}>Batal</Button>
            <Button variant="destructive" onClick={reject}>Tolak</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: konfirmasi pengembalian */}
      <Dialog open={!!confirmTarget} onOpenChange={(open) => !open && setConfirmTarget(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Konfirmasi Pengembalian</DialogTitle>
            <DialogDescription>Periksa data dan foto dari peminjam sebelum mengonfirmasi.</DialogDescription>
          </DialogHeader>
          {confirmTarget && <VehicleHandoverDetails booking={confirmTarget} />}
          <Textarea placeholder="Catatan (opsional)" value={confirmNotes} onChange={(e) => setConfirmNotes(e.target.value)} rows={3} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmTarget(null)}>Batal</Button>
            <Button onClick={confirmReturn}>Konfirmasi</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: bebaskan blokir absen (keadaan darurat — mobil mogok, karyawan sakit/cuti, dll) */}
      <Dialog open={!!waiveTarget} onOpenChange={(open) => !open && setWaiveTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Bebaskan Blokir Absen</DialogTitle>
            <DialogDescription>
              {waiveTarget?.profiles?.full_name} — {waiveTarget?.vehicles?.name} ({waiveTarget?.vehicles?.plate_number}). Gunakan untuk keadaan darurat (kendaraan mogok, karyawan sakit/cuti, dll). Alasan wajib diisi, minimal 10 karakter.
            </DialogDescription>
          </DialogHeader>
          <Textarea placeholder="Alasan pembebasan blokir (wajib)" value={waiveReason} onChange={(e) => setWaiveReason(e.target.value)} rows={3} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setWaiveTarget(null)}>Batal</Button>
            <Button onClick={waiveBlock} disabled={waiving || waiveReason.trim().length < 10}>
              {waiving ? "Membebaskan..." : "Bebaskan Blokir"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: data & foto serah terima */}
      <VehicleHandoverDetailDialog booking={detailTarget} onOpenChange={(open) => !open && setDetailTarget(null)} />
    </DashboardLayout>
  );
};

export default VehicleManagement;
