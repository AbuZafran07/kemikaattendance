import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowLeft, Car, History } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { EmployeeBottomNav } from "@/components/EmployeeBottomNav";
import logo from "@/assets/logo.png";
import { describeVehicleRpcError, getCalendarStatusColor } from "@/lib/vehicleBooking";
import { format } from "date-fns";

interface VehicleRow {
  id: string;
  name: string;
  plate_number: string;
  is_active: boolean;
}

interface CalendarRow {
  booking_id: string;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  borrower_name: string | null;
  departemen: string | null;
  purpose: string;
  status: string;
}

const todayStr = () => format(new Date(), "yyyy-MM-dd");

const VehicleBooking = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { profile } = useAuth();
  const [vehicles, setVehicles] = useState<VehicleRow[]>([]);
  const [selectedVehicle, setSelectedVehicle] = useState<string>("");
  const [calendar, setCalendar] = useState<CalendarRow[]>([]);
  const [loadingCalendar, setLoadingCalendar] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [startDate, setStartDate] = useState(todayStr());
  const [endDate, setEndDate] = useState(todayStr());
  const [startTime, setStartTime] = useState("08:00");
  const [endTime, setEndTime] = useState("17:00");
  const [purpose, setPurpose] = useState("");
  const [passengers, setPassengers] = useState(1);

  useEffect(() => {
    const fetchVehicles = async () => {
      const { data, error } = await supabase
        .from("vehicles" as any)
        .select("id, name, plate_number, is_active")
        .eq("is_active", true)
        .order("name");
      const rows = (data as any[]) || [];
      if (!error && rows.length > 0) {
        setVehicles(rows as VehicleRow[]);
        setSelectedVehicle(rows[0].id);
      }
    };
    fetchVehicles();
  }, []);

  useEffect(() => {
    if (!selectedVehicle) return;
    const fetchCalendar = async () => {
      setLoadingCalendar(true);
      const from = todayStr();
      const to = format(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), "yyyy-MM-dd");
      const { data, error } = await supabase.rpc("vehicle_calendar" as any, {
        p_vehicle_id: selectedVehicle,
        p_from: from,
        p_to: to,
      });
      if (!error && data) setCalendar(data as CalendarRow[]);
      setLoadingCalendar(false);
    };
    fetchCalendar();
  }, [selectedVehicle]);

  const selectedVehicleName = useMemo(
    () => vehicles.find((v) => v.id === selectedVehicle)?.name ?? "",
    [vehicles, selectedVehicle]
  );

  const handleSubmit = async () => {
    if (!selectedVehicle) {
      toast({ title: "Pilih mobil terlebih dahulu", variant: "destructive" });
      return;
    }
    if (purpose.trim().length < 5) {
      toast({ title: "Tujuan peminjaman minimal 5 karakter", variant: "destructive" });
      return;
    }
    if (endDate < startDate) {
      toast({ title: "Tanggal selesai tidak boleh sebelum tanggal mulai", variant: "destructive" });
      return;
    }

    setSubmitting(true);
    try {
      const { error } = await supabase.rpc("vehicle_request_booking" as any, {
        p_vehicle_id: selectedVehicle,
        p_start_date: startDate,
        p_end_date: endDate,
        p_start_time: startTime,
        p_end_time: endTime,
        p_purpose: purpose.trim(),
        p_passengers: passengers,
      });
      if (error) throw error;
      toast({ title: "Pengajuan terkirim", description: "Menunggu persetujuan GA." });
      setPurpose("");
      setPassengers(1);
      navigate("/employee/vehicles/my");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      toast({ title: "Gagal mengajukan peminjaman", description: describeVehicleRpcError(message), variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary/5 via-background to-accent/10 pb-24">
      <header className="bg-card border-b border-border sticky top-0 z-50">
        <div className="container mx-auto px-4 py-3 flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => navigate("/employee/self-service")}>
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <img src={logo} alt="Kemika" className="h-8 object-contain" />
        </div>
      </header>

      <div className="container mx-auto px-4 py-6 max-w-lg space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <Car className="h-6 w-6" /> Peminjaman Mobil
            </h1>
            <p className="text-muted-foreground text-sm">Ajukan peminjaman mobil kantor untuk keperluan dinas</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => navigate("/employee/vehicles/my")}>
            <History className="h-4 w-4 mr-1" /> Riwayat
          </Button>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Form Pengajuan</CardTitle>
            <CardDescription>Pastikan tanggal dan jam yang diajukan tidak bentrok dengan jadwal lain</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label>Mobil</Label>
              <Select value={selectedVehicle} onValueChange={setSelectedVehicle}>
                <SelectTrigger>
                  <SelectValue placeholder="Pilih mobil" />
                </SelectTrigger>
                <SelectContent>
                  {vehicles.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.name} — {v.plate_number}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Tanggal mulai</Label>
                <Input type="date" min={todayStr()} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Tanggal selesai</Label>
                <Input type="date" min={startDate} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Jam mulai</Label>
                <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Jam selesai</Label>
                <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Jumlah penumpang</Label>
              <Input type="number" min={1} value={passengers} onChange={(e) => setPassengers(Number(e.target.value) || 1)} />
            </div>

            <div className="space-y-1.5">
              <Label>Tujuan peminjaman</Label>
              <Textarea
                placeholder="Contoh: mengantar sampel ke klien area Bekasi"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                rows={3}
              />
            </div>

            <Button className="w-full" onClick={handleSubmit} disabled={submitting}>
              {submitting ? "Mengirim..." : "Ajukan Peminjaman"}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Kalender Peminjaman — {selectedVehicleName}</CardTitle>
            <CardDescription>Jadwal pakai mobil ini 30 hari ke depan</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {loadingCalendar ? (
              <p className="text-sm text-muted-foreground">Memuat...</p>
            ) : calendar.length === 0 ? (
              <p className="text-sm text-muted-foreground">Belum ada jadwal pada mobil ini.</p>
            ) : (
              calendar.map((row) => (
                <div
                  key={row.booking_id}
                  className={`rounded-lg border p-3 text-sm ${getCalendarStatusColor(row.status)}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium">
                      {format(new Date(row.start_date), "d MMM")} - {format(new Date(row.end_date), "d MMM")}
                      {row.start_time && row.end_time ? ` · ${row.start_time.slice(0, 5)}-${row.end_time.slice(0, 5)}` : ""}
                    </span>
                    <Badge variant="outline" className="capitalize">
                      {row.status.replace(/_/g, " ")}
                    </Badge>
                  </div>
                  <p className="mt-1">
                    {row.status === "blokir_servis" ? "Blokir servis" : row.borrower_name} — {row.purpose}
                  </p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <EmployeeBottomNav />
    </div>
  );
};

export default VehicleBooking;
