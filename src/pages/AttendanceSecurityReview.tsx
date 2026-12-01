import { useState, useEffect, useMemo } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataTablePagination } from "@/components/ui/data-table-pagination";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { getAttendancePhotoUrl } from "@/lib/attendancePhotoUpload";
import { format } from "date-fns";
import { id } from "date-fns/locale";
import { ArrowLeft, ShieldAlert, Search, MapPin, Image as ImageIcon, CheckCircle2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";

interface SecurityLogRow {
  id: string;
  attendance_id: string;
  user_id: string;
  event: string;
  gps_accuracy: number | null;
  gps_timestamp: string | null;
  ip_address: string | null;
  flags: string[];
  created_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  employee_name?: string;
  check_in_latitude?: number | null;
  check_in_longitude?: number | null;
  check_out_latitude?: number | null;
  check_out_longitude?: number | null;
  check_in_photo_url?: string | null;
  check_out_photo_url?: string | null;
}

const ALL_FLAGS = [
  "AKURASI_TERLALU_SEMPURNA", "AKURASI_BURUK", "KOORDINAT_IDENTIK",
  "WAKTU_GPS_JANGGAL", "PERPINDAHAN_MUSTAHIL", "KOORDINAT_KOSONG", "DI_LUAR_RADIUS_SERVER",
];

const AttendanceSecurityReview = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { userRole } = useAuth();
  const isAdmin = userRole === "admin";
  const [logs, setLogs] = useState<SecurityLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [flagFilter, setFlagFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [reviewTarget, setReviewTarget] = useState<SecurityLogRow | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [photoUrls, setPhotoUrls] = useState<Record<string, string | null>>({});

  useEffect(() => {
    if (isAdmin) fetchLogs();
    else setLoading(false);
  }, [isAdmin]);

  const fetchLogs = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from("attendance_security_log")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(2000);
      if (error) throw error;

      // Filter client-side for "has at least one flag" — array-emptiness filters via
      // PostgREST are finicky to serialize correctly, so this is done safely here instead.
      const rows = ((data || []) as SecurityLogRow[]).filter(r => Array.isArray(r.flags) && r.flags.length > 0);
      const attendanceIds = [...new Set(rows.map(r => r.attendance_id))];
      const userIds = [...new Set(rows.map(r => r.user_id))];

      const [{ data: attendances }, { data: profiles }] = await Promise.all([
        supabase.from("attendance")
          .select("id, check_in_latitude, check_in_longitude, check_out_latitude, check_out_longitude, check_in_photo_url, check_out_photo_url")
          .in("id", attendanceIds.length ? attendanceIds : ["00000000-0000-0000-0000-000000000000"]),
        supabase.from("profiles").select("id, full_name").in("id", userIds.length ? userIds : ["00000000-0000-0000-0000-000000000000"]),
      ]);

      const attMap = new Map((attendances || []).map(a => [a.id, a]));
      const profMap = new Map((profiles || []).map(p => [p.id, p.full_name]));

      const enriched: SecurityLogRow[] = rows.map(r => {
        const att = attMap.get(r.attendance_id);
        return {
          ...r,
          employee_name: profMap.get(r.user_id) || "Unknown",
          check_in_latitude: att?.check_in_latitude ?? null,
          check_in_longitude: att?.check_in_longitude ?? null,
          check_out_latitude: att?.check_out_latitude ?? null,
          check_out_longitude: att?.check_out_longitude ?? null,
          check_in_photo_url: att?.check_in_photo_url ?? null,
          check_out_photo_url: att?.check_out_photo_url ?? null,
        };
      });
      setLogs(enriched);
    } catch (error: any) {
      toast({ title: "Gagal memuat data", description: error.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const filtered = useMemo(() => {
    const term = search.toLowerCase();
    return logs.filter(l => {
      if (term && !l.employee_name?.toLowerCase().includes(term)) return false;
      if (flagFilter !== "all" && !l.flags.includes(flagFilter)) return false;
      if (statusFilter === "pending" && l.reviewed_at) return false;
      if (statusFilter === "reviewed" && !l.reviewed_at) return false;
      if (startDate && l.created_at < startDate) return false;
      if (endDate && l.created_at > `${endDate}T23:59:59`) return false;
      return true;
    });
  }, [logs, search, flagFilter, statusFilter, startDate, endDate]);

  const totalPages = Math.ceil(filtered.length / itemsPerPage);
  const paginated = filtered.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  const formatTime = (v: string | null) => {
    if (!v) return "-";
    try { return format(new Date(v), "dd MMM yyyy HH:mm", { locale: id }); } catch { return v; }
  };

  const loadPhoto = async (logRow: SecurityLogRow) => {
    const path = logRow.event === "check_in" ? logRow.check_in_photo_url : logRow.check_out_photo_url;
    if (!path || photoUrls[logRow.id] !== undefined) return;
    const url = await getAttendancePhotoUrl(path);
    setPhotoUrls(prev => ({ ...prev, [logRow.id]: url }));
  };

  const mapLink = (logRow: SecurityLogRow) => {
    const lat = logRow.event === "check_in" ? logRow.check_in_latitude : logRow.check_out_latitude;
    const lon = logRow.event === "check_in" ? logRow.check_in_longitude : logRow.check_out_longitude;
    if (lat == null || lon == null) return null;
    return `https://www.google.com/maps?q=${lat},${lon}`;
  };

  const openReview = (logRow: SecurityLogRow) => {
    setReviewTarget(logRow);
    setReviewNote(logRow.review_note || "");
  };

  const submitReview = async () => {
    if (!reviewTarget) return;
    setSaving(true);
    try {
      const { data: userData } = await supabase.auth.getUser();
      const { error } = await supabase
        .from("attendance_security_log")
        .update({
          reviewed_by: userData.user?.id,
          reviewed_at: new Date().toISOString(),
          review_note: reviewNote.trim() || null,
        })
        .eq("id", reviewTarget.id);
      if (error) throw error;
      toast({ title: "Ditandai sudah ditinjau" });
      setReviewTarget(null);
      fetchLogs();
    } catch (error: any) {
      toast({ title: "Gagal menyimpan", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-4">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => navigate("/dashboard/attendance")}>
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <ShieldAlert className="h-6 w-6" /> Absensi Perlu Ditinjau
            </h1>
            <p className="text-muted-foreground text-sm">
              Tanda ini murni bahan pertimbangan HR — tidak otomatis menjadi pelanggaran, SP, atau potongan.
            </p>
          </div>
        </div>

        {!isAdmin ? (
          <Card>
            <CardContent className="py-8 text-center text-muted-foreground">
              Halaman ini khusus untuk admin. Hubungi admin jika Anda perlu meninjau absensi bertanda.
            </CardContent>
          </Card>
        ) : (
        <Card>
          <CardHeader>
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <CardTitle className="text-lg">Daftar Absensi Bertanda</CardTitle>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-48">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input placeholder="Cari nama..." value={search} onChange={e => { setSearch(e.target.value); setCurrentPage(1); }} className="pl-9" />
                </div>
                <Input type="date" value={startDate} onChange={e => { setStartDate(e.target.value); setCurrentPage(1); }} className="w-[150px]" />
                <Input type="date" value={endDate} onChange={e => { setEndDate(e.target.value); setCurrentPage(1); }} className="w-[150px]" />
                <Select value={flagFilter} onValueChange={(v) => { setFlagFilter(v); setCurrentPage(1); }}>
                  <SelectTrigger className="w-[180px]"><SelectValue placeholder="Jenis Tanda" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Semua Tanda</SelectItem>
                    {ALL_FLAGS.map(f => <SelectItem key={f} value={f}>{f}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setCurrentPage(1); }}>
                  <SelectTrigger className="w-[150px]"><SelectValue placeholder="Status" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Semua Status</SelectItem>
                    <SelectItem value="pending">Belum Ditinjau</SelectItem>
                    <SelectItem value="reviewed">Sudah Ditinjau</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="text-center py-8 text-muted-foreground">Memuat data...</div>
            ) : paginated.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">Tidak ada absensi bertanda pada filter ini</div>
            ) : (
              <>
                <div className="rounded-md border overflow-auto max-h-[65vh]">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Waktu</TableHead>
                        <TableHead>Nama</TableHead>
                        <TableHead>Event</TableHead>
                        <TableHead>Tanda</TableHead>
                        <TableHead>Akurasi</TableHead>
                        <TableHead>IP</TableHead>
                        <TableHead>Lokasi/Foto</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="w-[100px]"></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginated.map((l) => {
                        const map = mapLink(l);
                        return (
                          <TableRow key={l.id}>
                            <TableCell className="whitespace-nowrap text-xs">{formatTime(l.created_at)}</TableCell>
                            <TableCell className="text-sm font-medium">{l.employee_name}</TableCell>
                            <TableCell><Badge variant="outline">{l.event === "check_in" ? "Check-In" : "Check-Out"}</Badge></TableCell>
                            <TableCell>
                              <div className="flex flex-wrap gap-1 max-w-[260px]">
                                {l.flags.map(f => <Badge key={f} variant="destructive" className="text-[10px]">{f}</Badge>)}
                              </div>
                            </TableCell>
                            <TableCell className="text-xs">{l.gps_accuracy != null ? `${Math.round(l.gps_accuracy)}m` : "-"}</TableCell>
                            <TableCell className="text-xs">{l.ip_address || "-"}</TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                {map && (
                                  <a href={map} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                                    <MapPin className="h-4 w-4" />
                                  </a>
                                )}
                                <button type="button" onClick={() => loadPhoto(l)} className="text-primary hover:underline">
                                  {photoUrls[l.id] ? (
                                    <a href={photoUrls[l.id] || undefined} target="_blank" rel="noreferrer">
                                      <ImageIcon className="h-4 w-4" />
                                    </a>
                                  ) : (
                                    <ImageIcon className="h-4 w-4 opacity-50" />
                                  )}
                                </button>
                              </div>
                            </TableCell>
                            <TableCell>
                              {l.reviewed_at ? (
                                <Badge variant="secondary" className="gap-1"><CheckCircle2 className="h-3 w-3" /> Ditinjau</Badge>
                              ) : (
                                <Badge variant="outline">Belum</Badge>
                              )}
                            </TableCell>
                            <TableCell>
                              <Button variant="ghost" size="sm" onClick={() => openReview(l)}>
                                {l.reviewed_at ? "Lihat" : "Tinjau"}
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
                <DataTablePagination
                  currentPage={currentPage}
                  totalItems={filtered.length}
                  itemsPerPage={itemsPerPage}
                  onPageChange={setCurrentPage}
                  onItemsPerPageChange={setItemsPerPage}
                />
              </>
            )}
          </CardContent>
        </Card>
        )}
      </div>

      <Dialog open={!!reviewTarget} onOpenChange={(open) => !open && setReviewTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Tinjau Absensi Bertanda</DialogTitle>
            <DialogDescription>
              {reviewTarget?.employee_name} — {reviewTarget && formatTime(reviewTarget.created_at)}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1">
              {reviewTarget?.flags.map(f => <Badge key={f} variant="destructive" className="text-[10px]">{f}</Badge>)}
            </div>
            <Textarea
              placeholder="Catatan peninjauan (opsional)..."
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              className="min-h-[100px]"
              maxLength={500}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReviewTarget(null)}>Tutup</Button>
            <Button onClick={submitReview} disabled={saving}>
              Tandai Sudah Ditinjau
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
};

export default AttendanceSecurityReview;
