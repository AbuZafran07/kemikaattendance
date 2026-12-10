import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Car, ChevronRight } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import logo from "@/assets/logo.png";
import { EmployeeBottomNav } from "@/components/EmployeeBottomNav";
import { getCalendarStatusColor, describeVehicleRpcError } from "@/lib/vehicleBooking";
import { getBookingNextAction, getVehicleStatusLabel, handoverPath, vehicleTodayWib } from "@/lib/vehicleHandover";
import { format } from "date-fns";

interface BookingRow {
  id: string;
  start_date: string;
  end_date: string;
  start_time: string;
  end_time: string;
  purpose: string;
  status: string;
  vehicles: { name: string; plate_number: string } | null;
}

const MyVehicleBookings = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchBookings = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("vehicle_bookings" as any)
      .select("id, start_date, end_date, start_time, end_time, purpose, status, vehicles(name, plate_number)")
      .order("start_date", { ascending: false });
    if (error) {
      toast({ title: "Gagal memuat riwayat peminjaman", description: error.message, variant: "destructive" });
    } else if (data) {
      setBookings(data as unknown as BookingRow[]);
    }
    setLoading(false);
  }, [toast]);

  useEffect(() => {
    fetchBookings();
  }, [fetchBookings]);

  const cancelBooking = async (id: string) => {
    try {
      const { error } = await supabase.rpc("vehicle_cancel" as any, { p_booking_id: id });
      if (error) throw error;
      toast({ title: "Peminjaman dibatalkan" });
      fetchBookings();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      toast({ title: "Gagal membatalkan", description: describeVehicleRpcError(message), variant: "destructive" });
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary/5 via-background to-accent/10 pb-24">
      <header className="bg-card border-b border-border sticky top-0 z-50">
        <div className="container mx-auto px-4 py-3 flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => navigate("/employee/vehicles")}>
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <img src={logo} alt="Kemika" className="h-8 object-contain" />
        </div>
      </header>

      <div className="container mx-auto px-4 py-6 max-w-lg space-y-4">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Car className="h-6 w-6" /> Peminjaman Kendaraan Saya
        </h1>

        {loading ? (
          <p className="text-sm text-muted-foreground">Memuat...</p>
        ) : bookings.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center text-muted-foreground">
              Belum ada pengajuan peminjaman kendaraan.
            </CardContent>
          </Card>
        ) : (
          bookings.map((b) => (
            <Card key={b.id} className={`cursor-pointer hover:shadow-md transition-shadow border ${getCalendarStatusColor(b.status)}`}>
              <CardContent className="p-4" onClick={() => navigate(`/employee/vehicles/${b.id}`)}>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-semibold">{b.vehicles?.name} — {b.vehicles?.plate_number}</p>
                    <p className="text-sm">
                      {format(new Date(b.start_date), "d MMM yyyy")} - {format(new Date(b.end_date), "d MMM yyyy")} · {b.start_time?.slice(0, 5)}-{b.end_time?.slice(0, 5)}
                    </p>
                    <p className="text-sm text-muted-foreground">{b.purpose}</p>
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <Badge variant="outline" className="text-right">{getVehicleStatusLabel(b.status)}</Badge>
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </div>
                </div>
                {(() => {
                  const action = getBookingNextAction(b, vehicleTodayWib());
                  if (!action.mode) return null;
                  return (
                    <Button
                      className="mt-3 w-full"
                      variant={action.overdue ? "destructive" : "default"}
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(handoverPath(b.id, action.mode ?? "pickup"));
                      }}
                    >
                      {action.buttonLabel}
                    </Button>
                  );
                })()}
                {(b.status === "menunggu" || b.status === "disetujui") && (
                  <div className="mt-3 flex gap-2">
                    {b.status === "menunggu" && (
                      <Button
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate(`/employee/vehicles/${b.id}?ubah=1`);
                        }}
                      >
                        Ubah
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        cancelBooking(b.id);
                      }}
                    >
                      Batalkan
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          ))
        )}
      </div>

      <EmployeeBottomNav />
    </div>
  );
};

export default MyVehicleBookings;
