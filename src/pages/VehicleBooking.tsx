import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Car, History } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { EmployeeBottomNav } from "@/components/EmployeeBottomNav";
import logo from "@/assets/logo.png";
import { getCalendarStatusColor } from "@/lib/vehicleBooking";
import { VehicleRequestForm, type VehicleRow } from "@/components/vehicle/VehicleRequestForm";
import { format } from "date-fns";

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
  const [vehicles, setVehicles] = useState<VehicleRow[]>([]);
  const [selectedVehicle, setSelectedVehicle] = useState<string>("");
  const [calendar, setCalendar] = useState<CalendarRow[]>([]);
  const [loadingCalendar, setLoadingCalendar] = useState(false);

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

  const fetchCalendar = async (vehicleId: string) => {
    setLoadingCalendar(true);
    const from = todayStr();
    const to = format(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), "yyyy-MM-dd");
    const { data, error } = await supabase.rpc("vehicle_calendar" as any, {
      p_vehicle_id: vehicleId,
      p_from: from,
      p_to: to,
    });
    if (!error && data) setCalendar(data as CalendarRow[]);
    setLoadingCalendar(false);
  };

  useEffect(() => {
    if (!selectedVehicle) return;
    fetchCalendar(selectedVehicle);
  }, [selectedVehicle]);

  const selectedVehicleName = useMemo(
    () => vehicles.find((v) => v.id === selectedVehicle)?.name ?? "",
    [vehicles, selectedVehicle]
  );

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
          <CardContent>
            <VehicleRequestForm
              vehicles={vehicles}
              vehicleId={selectedVehicle}
              onVehicleIdChange={setSelectedVehicle}
              onSuccess={() => navigate("/employee/vehicles/my")}
            />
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
