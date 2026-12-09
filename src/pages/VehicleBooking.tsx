import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ArrowLeft, Car, History, User2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { EmployeeBottomNav } from "@/components/EmployeeBottomNav";
import logo from "@/assets/logo.png";
import { VehicleMonthCalendar, type VehicleCalendarRow } from "@/components/VehicleMonthCalendar";
import { VehicleRequestForm, type VehicleRow } from "@/components/vehicle/VehicleRequestForm";
import { format, getDay } from "date-fns";

const VehicleBooking = () => {
  const navigate = useNavigate();
  const [vehicles, setVehicles] = useState<VehicleRow[]>([]);
  const [selectedVehicle, setSelectedVehicle] = useState<string>("");
  const [month, setMonth] = useState(new Date());
  const [refreshKey, setRefreshKey] = useState(0);
  const [bookingSheetDate, setBookingSheetDate] = useState<string | null>(null);
  const [busyDetail, setBusyDetail] = useState<VehicleCalendarRow | null>(null);
  const [holidays, setHolidays] = useState<string[]>([]);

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

    const fetchHolidays = async () => {
      const { data } = await supabase.from("system_settings").select("value").eq("key", "overtime_policy").maybeSingle();
      const list: Array<{ date: string }> = ((data?.value as any)?.holidays) || [];
      setHolidays(list.map((h) => h.date));
    };
    fetchHolidays();
  }, []);

  const isHolidayOrWeekend = (dateStr: string) => {
    if (holidays.includes(dateStr)) return true;
    const day = getDay(new Date(`${dateStr}T00:00:00`));
    return day === 0 || day === 6;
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
              <Car className="h-6 w-6" /> Peminjaman Kendaraan
            </h1>
            <p className="text-muted-foreground text-sm">Ajukan peminjaman kendaraan kantor untuk keperluan dinas</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => navigate("/employee/vehicles/my")}>
            <History className="h-4 w-4 mr-1" /> Riwayat
          </Button>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Kalender Ketersediaan</CardTitle>
            <CardDescription>Ketuk tanggal hijau untuk mengajukan peminjaman</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Select value={selectedVehicle} onValueChange={setSelectedVehicle}>
              <SelectTrigger>
                <SelectValue placeholder="Pilih kendaraan" />
              </SelectTrigger>
              <SelectContent>
                {vehicles.map((v) => (
                  <SelectItem key={v.id} value={v.id}>
                    {v.name} — {v.plate_number}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {selectedVehicle && (
              <VehicleMonthCalendar
                vehicleId={selectedVehicle}
                month={month}
                onMonthChange={setMonth}
                onSelectFree={setBookingSheetDate}
                onSelectBusy={setBusyDetail}
                refreshKey={refreshKey}
              />
            )}
          </CardContent>
        </Card>
      </div>

      <EmployeeBottomNav />

      {/* Sheet pengajuan — klik tanggal hijau */}
      <Sheet open={!!bookingSheetDate} onOpenChange={(open) => !open && setBookingSheetDate(null)}>
        <SheetContent side="bottom" className="max-h-[90vh] overflow-y-auto">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <Car className="h-4 w-4" />
              {bookingSheetDate && format(new Date(`${bookingSheetDate}T00:00:00`), "EEEE, d MMMM yyyy")}
            </SheetTitle>
          </SheetHeader>
          {bookingSheetDate && (
            <div className="mt-4">
              <VehicleRequestForm
                vehicles={vehicles}
                vehicleId={selectedVehicle}
                defaultStartDate={bookingSheetDate}
                defaultEndDate={bookingSheetDate}
                warning={isHolidayOrWeekend(bookingSheetDate) ? "Hari libur, pengajuan tetap perlu persetujuan GA." : undefined}
                onSuccess={() => {
                  setBookingSheetDate(null);
                  setRefreshKey((k) => k + 1);
                }}
                onError={() => setRefreshKey((k) => k + 1)}
                onCancel={() => setBookingSheetDate(null)}
              />
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* Dialog detail pemakai — klik tanggal kuning/merah */}
      <Dialog open={!!busyDetail} onOpenChange={(open) => !open && setBusyDetail(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Car className="h-4 w-4" />
              {busyDetail && `${format(new Date(busyDetail.start_date), "d MMM")} - ${format(new Date(busyDetail.end_date), "d MMM yyyy")}`}
            </DialogTitle>
          </DialogHeader>
          {busyDetail && (
            <div className="flex items-start gap-3 p-3 rounded-lg bg-muted/40">
              <User2 className="h-5 w-5 text-muted-foreground mt-0.5 shrink-0" />
              <div className="flex-1 space-y-0.5">
                {busyDetail.status === "blokir_servis" ? (
                  <>
                    <p className="font-medium text-sm">Blokir Servis</p>
                    <p className="text-sm text-muted-foreground">{busyDetail.purpose}</p>
                  </>
                ) : (
                  <>
                    <p className="font-medium text-sm">
                      {busyDetail.borrower_name}
                      {busyDetail.departemen ? ` · ${busyDetail.departemen}` : ""}
                    </p>
                    {busyDetail.start_time && busyDetail.end_time && (
                      <p className="text-xs text-muted-foreground">
                        {busyDetail.start_time.slice(0, 5)}-{busyDetail.end_time.slice(0, 5)}
                      </p>
                    )}
                    <p className="text-sm text-muted-foreground">{busyDetail.purpose}</p>
                    <Badge variant="outline" className="capitalize mt-1">
                      {busyDetail.status.replace(/_/g, " ")}
                    </Badge>
                  </>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default VehicleBooking;
