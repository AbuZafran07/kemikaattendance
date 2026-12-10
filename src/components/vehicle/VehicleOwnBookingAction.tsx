import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { getBookingNextAction, handoverPath, vehicleTodayWib, type BookingForAction } from "@/lib/vehicleHandover";

/** Pintasan langkah berikutnya bila peminjaman pada kalender adalah milik pengguna yang masuk. */
export const VehicleOwnBookingAction = ({ bookingId }: { bookingId: string }) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [booking, setBooking] = useState<BookingForAction | null>(null);

  useEffect(() => {
    let active = true;
    setBooking(null);
    if (!user?.id || !bookingId) return;
    supabase
      .from("vehicle_bookings" as any)
      .select("id, status, start_date, end_date, end_time")
      .eq("id", bookingId)
      .eq("user_id", user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (active) setBooking((data as unknown as BookingForAction) ?? null);
      });
    return () => {
      active = false;
    };
  }, [bookingId, user?.id]);

  if (!booking) return null;
  const action = getBookingNextAction(booking, vehicleTodayWib());
  if (action.kind === "none") return null;

  return (
    <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2">
      <p className="text-sm font-medium">Peminjaman Anda — {action.title}</p>
      <p className="text-xs text-muted-foreground">{action.description}</p>
      {action.mode ? (
        <Button size="sm" className="w-full" onClick={() => navigate(handoverPath(bookingId, action.mode ?? "pickup"))}>
          {action.buttonLabel}
        </Button>
      ) : (
        <Button size="sm" variant="outline" className="w-full" onClick={() => navigate(`/employee/vehicles/${bookingId}`)}>
          Lihat detail peminjaman
        </Button>
      )}
    </div>
  );
};
