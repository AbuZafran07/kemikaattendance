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
import { Car, CheckCircle2, XCircle, Plus, FileDown, ShieldAlert, Ban } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { exportToExcelFile } from "@/lib/excelExport";
import { describeVehicleRpcError, getDaysToExpiry, getDocumentExpiryLevel, vehicleTodayWib, vehicleErrorMessage } from "@/lib/vehicleBooking";
import { format } from "date-fns";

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
  block_waived_by?: string | null;
  block_waived_at?: string | null;
  block_waive_reason?: string | null;
  km_start: number | null;
  km_end: number | null;
  fuel_start: number | null;
  fuel_end: number | null;
  return_notes: string | null;
  vehicles: { name: string; plate_number: string } | null;
  profiles: { full_name: string; departemen: string | null } | null;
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
  const [overdue, setOverdue] = useState<BookingRow[]>([]);
  const [waiveTarget, setWaiveTarget] = useState<BookingRow | null>(null);
  const [waiveReason, setWaiveReason] = useState("");
  const [waiving, setWaiving] = useState(false);
  const [waiverNames, setWaiverNames] = useState<Record<string, string>>({});
  const [tab, setTab] = useState("persetujuan");

  const [pending, setPending] = useState<BookingRow[]>([]);
  const [awaitingConfirm, setAwaitingConfirm] = useState<BookingRow[]>([]);
  const [rejectTarget, setRejectTarget] = useState<BookingRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [confirmTarget, setConfirmTarget] = useState<BookingRow | null>(null);
  const [confirmNotes, setConfirmNotes] = useState("");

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
      if (error) toast({ title: "Gagal memeriksa akses kendaraan", description: error.message, variant: "destructive" });
      setIsManager(!error && data === true);
    };
    if (profile?.id) checkManager();
  }, [profile?.id]);

  const fetchApprovals = useCallback(async () => {
    const { data, error } = await supabase
      .from("vehicle_bookings" as any)
      .select("*, vehicles(name, plate_number), profiles(full_name, departemen)")
      .in("status", ["menunggu", "menunggu_konfirmasi", "dipakai"])
      .order("created_at", { ascending: true });
    if (error) { toast({ title: "Gagal memuat peminjaman", description: error.message, variant: "destructive" }); return; }
    const rows = (data as unknown as BookingRow[]) || [];
    setOverdue(rows.filter(r => r.status === "dipakai" && getDaysToExpiry(r.end_date, vehicleTodayWib()) <= -2));
    const ids = [...new Set(rows.map(r => r.block_waived_by).filter((id): id is string => !!id))];
    if (ids.length) { const result = await supabase.from("profiles").select("id,full_name").in("id", ids); if (result.error) toast({ title: "Gagal memuat pemberi pembebasan", description: result.error.message, variant: "destructive" }); else setWaiverNames(Object.fromEntries((result.data ?? []).map(p => [p.id, p.full_name]))); }
    setPending(rows.filter((r) => r.status === "menunggu"));
    setAwaitingConfirm(rows.filter((r) => r.status === "menunggu_konfirmasi"));
  }, []);

  const fetchFleet = useCallback(async () => {
    const [v, d, b] = await Promise.all([
      supabase.from("vehicles" as any).select("*").order("name"),
      supabase.from("vehicle_documents" as any).select("*"),
      supabase.from("vehicle_blocks" as any).select("*").order("start_date"),
    ]);
    const error = v.error ?? d.error ?? b.error;
    if (error) { toast({ title: "Gagal memuat armada", description: error.message, variant: "destructive" }); return; }
    setVehicles((v.data as unknown as VehicleRow[]) || []);
    setDocuments((d.data as unknown as DocumentRow[]) || []);
    setBlocks((b.data as unknown as BlockRow[]) || []);
  }, []);

  const fetchRekap = useCallback(async () => {
    const { data, error } = await supabase
      .from("vehicle_bookings" as any)
      .select("*, vehicles(name, plate_number), profiles(full_name, departemen)")
      .gte("start_date", rekapFrom)
      .lte("end_date", rekapTo)
      .order("start_date", { ascending: false });
    if (error) { toast({ title: "Gagal memuat rekap", description: error.message, variant: "destructive" }); return; }
    setRekapRows((data as unknown as BookingRow[]) || []);
  }, [rekapFrom, rekapTo]);

  useEffect(() => {
    if (isManager) {
      fetchApprovals();
      fetchFleet();
      fetchRekap();
    }
  }, [isManager, fetchApprovals, fetchFleet, fetchRekap]);

  const approve = async (id: string) => {
    try {
      const { error } = await supabase.rpc("vehicle_approve" as any, { p_booking_id: id });
      if (error) throw error;
      toast({ title: "Peminjaman disetujui" });
      fetchApprovals();
    } catch (err) {
      toast({ title: "Gagal", description: describeVehicleRpcError(vehicleErrorMessage(err)), variant: "destructive" });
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
      toast({ title: "Gagal", description: describeVehicleRpcError(vehicleErrorMessage(err)), variant: "destructive" });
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
    } catch (err) {
      toast({ title: "Gagal", description: describeVehicleRpcError(vehicleErrorMessage(err)), variant: "destructive" });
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
      toast({ title: "Gagal menyimpan mobil", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: "Data mobil disimpan" });
    setVehicleDialog(false);
    fetchFleet();
  };

  const toggleActive = async (v: VehicleRow) => {
    const { error } = await supabase.from("vehicles" as any).update({ is_active: !v.is_active }).eq("id", v.id);
    if (error) { toast({ title: "Gagal mengubah mobil", description: error.message, variant: "destructive" }); return; }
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
    if (error) { toast({ title: "Gagal menghapus blokir", description: error.message, variant: "destructive" }); return; }
    fetchFleet();
  };

  const exportRekap = async () => {
    const rows = rekapRows.map((r) => ({
      Mobil: `${r.vehicles?.name} - ${r.vehicles?.plate_number}`,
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
    await exportToExcelFile(rows, "Rekap Peminjaman Mobil", `Rekap-Kendaraan-${rekapFrom}_${rekapTo}.xlsx`);
  };

  if (isManager === null) {
    return <div className="min-h-screen flex items-center justify-center text-muted-foreground">Memuat...</div>;
  }

  if (!isManager) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <Card className="max-w-md">
          <CardContent className="py-8 text-center space-y-2">
            <ShieldAlert className="h-8 w-8 mx-auto text-muted-foreground" />
            <p className="text-muted-foreground">Halaman ini khusus untuk admin, HR, atau staf GA yang ditunjuk.</p>
            <Button variant="outline" onClick={() => navigate("/employee")}>Kembali</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 min-w-0">
      <h1 className="text-2xl font-bold flex items-center gap-2">
        <Car className="h-6 w-6 shrink-0" /> Manajemen Kendaraan (GA)
      </h1>

      <div className="space-y-4 min-w-0">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="persetujuan">Persetujuan</TabsTrigger>
            <TabsTrigger value="armada">Armada</TabsTrigger>
            <TabsTrigger value="rekap">Rekap</TabsTrigger>
          </TabsList>

          <TabsContent value="persetujuan" className="space-y-4">
            {overdue.length > 0 && <section className="space-y-3"><h2 className="font-semibold">Pengembalian terlambat</h2>{overdue.map(b => <div key={b.id} className="border rounded-lg p-4 space-y-2">
              <p className="font-medium">{b.profiles?.full_name} — {b.vehicles?.name}</p><p className="text-sm">Jatuh tempo: {b.end_date}</p>
              {b.block_waived_at ? <><Badge variant="outline">Blokir dibebaskan</Badge><p className="text-sm text-muted-foreground">{waiverNames[b.block_waived_by ?? ''] ?? b.block_waived_by} · {format(new Date(b.block_waived_at), 'dd/MM/yyyy HH:mm')} · {b.block_waive_reason}</p></> : b.block_waived_at === undefined ? <p className="text-sm text-muted-foreground">Aturan blokir belum diterapkan.</p> : <><Badge variant="destructive">Absen peminjam diblokir</Badge><Button size="sm" variant="outline" onClick={() => { setWaiveTarget(b); setWaiveReason(''); }}>Bebaskan blokir</Button></>}
            </div>)}</section>}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Menunggu Persetujuan ({pending.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {pending.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Tidak ada pengajuan menunggu.</p>
                ) : (
                  pending.map((b) => (
                    <div key={b.id} className="rounded-lg border p-3 flex items-center justify-between gap-3">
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
                    <div key={b.id} className="rounded-lg border p-3 flex items-center justify-between gap-3">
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
                      <Button size="sm" onClick={() => setConfirmTarget(b)}>Konfirmasi</Button>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="armada" className="space-y-4">
            <div className="flex justify-end">
              <Button onClick={() => openEditVehicle(null)}><Plus className="h-4 w-4 mr-1" /> Tambah Mobil</Button>
            </div>
            {vehicles.map((v) => {
              const vDocs = docsFor(v.id);
              const vBlocks = blocksFor(v.id);
              return (
                <Card key={v.id}>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center justify-between">
                      <span>{v.name} — {v.plate_number} {!v.is_active && <Badge variant="outline" className="ml-2">Nonaktif</Badge>}</span>
                      <div className="flex gap-2">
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
                      <TableHead>Mobil</TableHead>
                      <TableHead>Peminjam</TableHead>
                      <TableHead>Tanggal</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Catatan</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rekapRows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>{r.vehicles?.name} ({r.vehicles?.plate_number})</TableCell>
                        <TableCell>{r.profiles?.full_name}</TableCell>
                        <TableCell>{r.start_date} - {r.end_date}</TableCell>
                        <TableCell className="capitalize">{r.status.replace(/_/g, " ")}</TableCell>
                        <TableCell>{r.flags?.join(", ") || "-"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      <Dialog open={!!waiveTarget} onOpenChange={open => { if (!open && !waiving) setWaiveTarget(null); }}><DialogContent><DialogHeader><DialogTitle>Bebaskan blokir</DialogTitle><DialogDescription>{waiveTarget?.profiles?.full_name} — {waiveTarget?.vehicles?.name}</DialogDescription></DialogHeader><Label htmlFor="waive-reason">Alasan pembebasan (minimal 10 karakter)</Label><Textarea id="waive-reason" value={waiveReason} onChange={e => setWaiveReason(e.target.value)} /><DialogFooter><Button disabled={waiving || waiveReason.trim().length < 10} onClick={async () => {
        if (!waiveTarget || waiveReason.trim().length < 10) return; setWaiving(true);
        try { const { error } = await supabase.rpc('vehicle_waive_block' as any, { p_booking_id: waiveTarget.id, p_reason: waiveReason.trim() }); if (error) throw error; toast({ title: 'Blokir dibebaskan' }); setWaiveTarget(null); await fetchApprovals(); } catch (error) { toast({ title: 'Gagal membebaskan blokir', description: vehicleErrorMessage(error), variant: 'destructive' }); } finally { setWaiving(false); }
      }}>{waiving ? 'Menyimpan…' : 'Bebaskan blokir'}</Button></DialogFooter></DialogContent></Dialog>
      {/* Dialog: tambah/edit mobil */}
      <Dialog open={vehicleDialog} onOpenChange={setVehicleDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingVehicle ? "Edit Mobil" : "Tambah Mobil"}</DialogTitle>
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
            <DialogTitle>Blokir Mobil Untuk Servis — {blockDialog?.name}</DialogTitle>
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
        <DialogContent>
          <DialogHeader><DialogTitle>Konfirmasi Pengembalian</DialogTitle></DialogHeader>
          <Textarea placeholder="Catatan (opsional)" value={confirmNotes} onChange={(e) => setConfirmNotes(e.target.value)} rows={3} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmTarget(null)}>Batal</Button>
            <Button onClick={confirmReturn}>Konfirmasi</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default function VehicleManagementPage() {
  return (
    <DashboardLayout>
      <VehicleManagement />
    </DashboardLayout>
  );
}
