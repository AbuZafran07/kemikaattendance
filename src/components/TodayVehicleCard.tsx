import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Car, ChevronRight, KeyRound, RotateCcw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { VehicleStageBar } from "@/components/vehicle/VehicleStageBar";
import {
  formatVehicleDate,
  getVehicleStatusLabel,
  handoverPath,
  pickHomeBookings,
  vehicleTodayWib,
  type BookingNextAction,
} from "@/lib/vehicleHandover";

interface HomeBooking {
  id: string;
  status: string;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  vehicles: { name: string; plate_number: string } | null;
}

interface TodayVehicleCardProps {
  /** Membuka tab "Mobil" pada Kalender Perusahaan di Home. */
  onClick?: () => void;
}

/** Nama event jendela yang dikirim setelah pengajuan kendaraan berubah, agar kartu Home dimuat ulang. */
export const VEHICLE_BOOKING_CHANGED_EVENT = "vehicle-booking-changed";

/**
 * Kartu "langkah berikutnya" peminjaman kendaraan di Home. Tampil selama karyawan punya
 * peminjaman yang belum selesai, supaya tahap ambil kunci / pengembalian tidak terlewat.
 */
const TodayVehicleCard = ({ onClick }: TodayVehicleCardProps) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState<Array<{ booking: HomeBooking; action: BookingNextAction }>>([]);

  const fetchItems = useCallback(async () => {
    if (!user?.id) return;
    const { data, error } = await supabase
      .from("vehicle_bookings" as any)
      .select("id, status, start_date, end_date, start_time, end_time, vehicles(name, plate_number)")
      .eq("user_id", user.id)
      .in("status", ["menunggu", "disetujui", "dipakai", "menunggu_konfirmasi"])
      .order("start_date", { ascending: true })
      .limit(30);
    if (error) return;
    setItems(pickHomeBookings((data as unknown as HomeBooking[]) || [], vehicleTodayWib()).slice(0, 3));
  }, [user?.id]);

  useEffect(() => {
    fetchItems();
    const interval = setInterval(fetchItems, 60000);
    window.addEventListener("focus", fetchItems);
    window.addEventListener(VEHICLE_BOOKING_CHANGED_EVENT, fetchItems);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", fetchItems);
      window.removeEventListener(VEHICLE_BOOKING_CHANGED_EVENT, fetchItems);
    };
  }, [fetchItems]);

  if (items.length === 0) return null;

  return (
    <div className="space-y-3" data-testid="vehicle-next-step">
      {items.map(({ booking, action }) => {
        const needsAction = !!action.mode;
        return (
          <Card
            key={booking.id}
            className={
              action.overdue
                ? "border-destructive bg-destructive/10"
                : needsAction
                  ? "border-warning bg-warning/10"
                  : "border-border"
            }
          >
            <CardContent className="p-4 space-y-3">
              <Button
                variant="ghost"
                type="button"
                className="flex h-auto whitespace-normal w-full justify-start items-start gap-3 p-0 text-left"
                onClick={() => navigate(`/employee/vehicles/${booking.id}`)}
              >
                <div className="p-2 rounded-lg bg-primary/10 text-primary shrink-0">
                  <Car className="h-5 w-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold break-words">
                    {booking.vehicles?.name} — {booking.vehicles?.plate_number}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatVehicleDate(booking.start_date)}
                    {booking.end_date !== booking.start_date ? ` – ${formatVehicleDate(booking.end_date)}` : ""}
                    {booking.start_time && booking.end_time
                      ? ` · ${booking.start_time.slice(0, 5)}-${booking.end_time.slice(0, 5)}`
                      : ""}
                  </p>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0 mt-1" />
              </Button>

              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{getVehicleStatusLabel(booking.status)}</Badge>
                {needsAction && (
                  <Badge
                    variant={action.overdue ? "destructive" : "outline"}
                    className={action.overdue ? undefined : "border-warning bg-warning/20 text-warning-foreground"}
                  >
                    Perlu tindakan Anda
                  </Badge>
                )}
              </div>

              <VehicleStageBar status={booking.status} />

              <div>
                <p className="text-sm font-medium">{action.title}</p>
                <p className="text-sm text-muted-foreground">{action.description}</p>
              </div>

              {action.mode && (
                <Button
                  className="w-full"
                  variant={action.overdue ? "destructive" : "default"}
                  onClick={() => navigate(handoverPath(booking.id, action.mode ?? "pickup"))}
                >
                  {action.mode === "pickup" ? <KeyRound className="h-4 w-4 mr-2" /> : <RotateCcw className="h-4 w-4 mr-2" />}
                  {action.buttonLabel}
                </Button>
              )}
            </CardContent>
          </Card>
        );
      })}
      {onClick && (
        <Button variant="ghost" size="sm" className="w-full text-muted-foreground" onClick={onClick}>
          Lihat kalender kendaraan
        </Button>
      )}
    </div>
  );
};

export default TodayVehicleCard;
