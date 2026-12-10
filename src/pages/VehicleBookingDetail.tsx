import { useState, useEffect, useCallback } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { VehicleRequestForm } from "@/components/vehicle/VehicleRequestForm";
import { VehicleStageBar } from "@/components/vehicle/VehicleStageBar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Car, KeyRound, RotateCcw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import logo from "@/assets/logo.png";
import { describeVehicleRpcError, getCalendarStatusColor } from "@/lib/vehicleBooking";
import {
  formatVehicleDate,
  getBookingNextAction,
  getVehicleStatusLabel,
  handoverPath,
  vehicleTodayWib,
} from "@/lib/vehicleHandover";

interface BookingDetail {
  id: string;
  vehicle_id: string;
  user_id: string;
  start_date: string;
  end_date: string;
  start_time: string;
  end_time: string;
  purpose: string;
  passengers: number;
  status: string;
  flags: string[];
  km_start: number | null;
  km_end: number | null;
  fuel_start: number | null;
  fuel_end: number | null;
  vehicles: { name: string; plate_number: string; current_km: number } | null;
}

const VehicleBookingDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const { profile } = useAuth();
  const [booking, setBooking] = useState<BookingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [editOpen, setEditOpen] = useState(false);

  const fetchBooking = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    const { data, error } = await supabase
      .from("vehicle_bookings" as any)
      .select("id, vehicle_id, user_id, start_date, end_date, start_time, end_time, purpose, passengers, status, flags, km_start, km_end, fuel_start, fuel_end, vehicles(name, plate_number, current_km)")
      .eq("id", id)
      .single();
    if (error) {
      toast({ title: "Gagal memuat data peminjaman", description: error.message, variant: "destructive" });
    } else if (data) {
      setBooking(data as unknown as BookingDetail);
    }
    setLoading(false);
  }, [id, toast]);

  useEffect(() => {
    fetchBooking();
  }, [fetchBooking]);

  // Tautan dari daftar pengajuan: /employee/vehicles/:id?ubah=1 langsung membuka form ubah.
  useEffect(() => {
    if (searchParams.get("ubah") === "1" && booking?.status === "menunggu" && profile?.id === booking.user_id) {
      setEditOpen(true);
    }
  }, [searchParams, booking, profile?.id]);

  const cancelBooking = async () => {
    if (!booking) return;
    try {
      const { error } = await supabase.rpc("vehicle_cancel" as any, { p_booking_id: booking.id });
      if (error) throw error;
      toast({ title: "Peminjaman dibatalkan" });
      navigate("/employee/vehicles/my");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      toast({ title: "Gagal membatalkan", description: describeVehicleRpcError(message), variant: "destructive" });
    }
  };

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-muted-foreground">Memuat...</div>;
  }
  if (!booking) {
    return <div className="min-h-screen flex items-center justify-center text-muted-foreground">Peminjaman tidak ditemukan.</div>;
  }

  const isOwner = profile?.id === booking.user_id;
  const action = getBookingNextAction(booking, vehicleTodayWib());

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary/5 via-background to-accent/10 pb-24">
      <header className="bg-card border-b border-border sticky top-0 z-50">
        <div className="container mx-auto px-4 py-3 flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => navigate("/employee/vehicles/my")}>
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <img src={logo} alt="Kemika" className="h-8 object-contain" />
        </div>
      </header>

      <div className="container mx-auto px-4 py-6 max-w-lg space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
              <span className="flex items-center gap-2">
                <Car className="h-5 w-5 shrink-0" /> {booking.vehicles?.name} — {booking.vehicles?.plate_number}
              </span>
              <Badge variant="outline" className={getCalendarStatusColor(booking.status)}>
                {getVehicleStatusLabel(booking.status)}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>
              {formatVehicleDate(booking.start_date)} - {formatVehicleDate(booking.end_date)} ·{" "}
              {booking.start_time?.slice(0, 5)}-{booking.end_time?.slice(0, 5)}
            </p>
            <p className="text-muted-foreground">{booking.purpose}</p>
            <VehicleStageBar status={booking.status} />
            {booking.km_start !== null && (
              <p className="text-muted-foreground">
                KM awal {booking.km_start.toLocaleString("id-ID")} · BBM awal {booking.fuel_start}/8
                {booking.km_end !== null && ` · KM akhir ${booking.km_end.toLocaleString("id-ID")} · BBM akhir ${booking.fuel_end}/8`}
              </p>
            )}
            {booking.flags?.length > 0 && (
              <div className="flex gap-1 flex-wrap">
                {booking.flags.map((f) => (
                  <Badge key={f} variant="destructive" className="text-xs">{f.replace(/_/g, " ")}</Badge>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {!isOwner && (
          <p className="text-sm text-muted-foreground">Anda bukan peminjam pada pengajuan ini.</p>
        )}

        {isOwner && action.kind !== "none" && (
          <Card className={action.overdue ? "border-destructive bg-destructive/5" : action.mode ? "border-primary bg-primary/5" : ""}>
            <CardContent className="p-4 space-y-3">
              <div>
                <p className="text-sm font-semibold">Langkah berikutnya: {action.title}</p>
                <p className="text-sm text-muted-foreground">{action.description}</p>
              </div>
              {action.mode && (
                <Button
                  className="w-full h-12"
                  variant={action.overdue ? "destructive" : "default"}
                  onClick={() => navigate(handoverPath(booking.id, action.mode ?? "pickup"))}
                >
                  {action.mode === "pickup" ? <KeyRound className="h-4 w-4 mr-2" /> : <RotateCcw className="h-4 w-4 mr-2" />}
                  {action.buttonLabel}
                </Button>
              )}
            </CardContent>
          </Card>
        )}

        {isOwner && (
          <div className="space-y-2">
            {booking.status === "menunggu" && (
              <Button className="w-full" onClick={() => setEditOpen(true)}>
                Ubah Pengajuan
              </Button>
            )}
            {(booking.status === "menunggu" || booking.status === "disetujui") && (
              <Button variant="outline" className="w-full" onClick={cancelBooking}>
                Batalkan Peminjaman
              </Button>
            )}
          </div>
        )}
      </div>

      <Dialog
        open={editOpen}
        onOpenChange={(open) => {
          setEditOpen(open);
          if (!open && searchParams.get("ubah")) {
            const next = new URLSearchParams(searchParams);
            next.delete("ubah");
            setSearchParams(next, { replace: true });
          }
        }}
      >
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Ubah Pengajuan</DialogTitle>
          </DialogHeader>
          {booking.status === "menunggu" && (
            <VehicleRequestForm
              vehicles={[{ id: booking.vehicle_id, name: booking.vehicles?.name ?? "", plate_number: booking.vehicles?.plate_number ?? "", is_active: true }]}
              vehicleId={booking.vehicle_id}
              editBooking={{
                id: booking.id,
                startDate: booking.start_date,
                endDate: booking.end_date,
                startTime: booking.start_time,
                endTime: booking.end_time,
                purpose: booking.purpose,
                passengers: booking.passengers ?? 1,
              }}
              onCancel={() => setEditOpen(false)}
              onSuccess={() => {
                setEditOpen(false);
                fetchBooking();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default VehicleBookingDetail;
