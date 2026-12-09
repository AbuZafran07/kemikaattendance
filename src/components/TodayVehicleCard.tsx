import { useEffect, useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { useNavigate } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Car, ChevronRight } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getCalendarStatusColor, vehicleTodayWib } from "@/lib/vehicleBooking";
import { format } from "date-fns";

interface TodayBooking {
  id: string;
  status: string;
  start_time: string;
  end_time: string;
  vehicles: { name: string; plate_number: string } | null;
}

/** Kartu kecil "Mobil hari ini" — hanya tampil bila karyawan punya peminjaman mobil aktif hari ini. */
const TodayVehicleCard = ({ onOpenCalendar }: { onOpenCalendar?: () => void }) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();
  const [booking, setBooking] = useState<TodayBooking | null>(null);

  useEffect(() => {
    const fetchToday = async () => {
      const today = vehicleTodayWib();
      if (!user?.id) return;
      const { data, error } = await supabase
        .from("vehicle_bookings" as any)
        .select("id, status, start_time, end_time, vehicles(name, plate_number)")
        .eq("user_id", user.id)
        .in("status", ["disetujui", "dipakai", "menunggu_konfirmasi"])
        .lte("start_date", today)
        .gte("end_date", today)
        .order("start_time", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (error) toast({ title: "Gagal memuat mobil hari ini", description: error.message, variant: "destructive" });
      if (!error && data) setBooking(data as unknown as TodayBooking);
    };
    fetchToday();
  }, [user?.id, toast]);

  if (!booking) return null;

  return (
    <Card
      className={`cursor-pointer hover:shadow-md transition-shadow border ${getCalendarStatusColor(booking.status)}`}
      onClick={() => onOpenCalendar ? onOpenCalendar() : navigate(`/employee/vehicles/${booking.id}`)}
    >
      <CardContent className="p-4 flex items-center gap-3">
        <div className="p-2 rounded-lg bg-cyan-500/10 text-cyan-600">
          <Car className="h-5 w-5" />
        </div>
        <div className="flex-1">
          <p className="text-sm font-semibold">Mobil hari ini</p>
          <p className="text-sm text-muted-foreground">
            {booking.vehicles?.name} — {booking.vehicles?.plate_number} · {booking.start_time?.slice(0, 5)}-{booking.end_time?.slice(0, 5)}
          </p>
        </div>
        <Badge variant="outline" className="capitalize">{booking.status.replace(/_/g, " ")}</Badge>
        <ChevronRight className="h-4 w-4 text-muted-foreground" />
      </CardContent>
    </Card>
  );
};

export default TodayVehicleCard;
