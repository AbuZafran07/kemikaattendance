import { useState, useEffect, useCallback } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { VehicleRequestForm } from "@/components/vehicle/VehicleRequestForm";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ArrowLeft, Car, Camera as CameraIcon, Fuel, Gauge } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import logo from "@/assets/logo.png";
import { CameraCapture } from "@/components/CameraCapture";
import { describeVehicleRpcError, getCalendarStatusColor } from "@/lib/vehicleBooking";
import { uploadVehiclePhoto, VehiclePhotoKind } from "@/lib/vehiclePhotoUpload";
import { format } from "date-fns";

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
  vehicles: { name: string; plate_number: string; current_km: number } | null;
}

const PICKUP_KINDS: VehiclePhotoKind[] = ["odometer_awal", "bbm_awal"];
const RETURN_KINDS: VehiclePhotoKind[] = ["odometer_akhir", "bbm_akhir", "kunci_kembali"];

const PHOTO_LABELS: Record<VehiclePhotoKind, string> = {
  odometer_awal: "Foto odometer (sebelum berangkat)",
  bbm_awal: "Foto indikator BBM (sebelum berangkat)",
  odometer_akhir: "Foto odometer (setelah kembali)",
  bbm_akhir: "Foto indikator BBM (setelah kembali)",
  kunci_kembali: "Foto kunci yang dikembalikan",
  kerusakan: "Foto kerusakan",
};

const VehicleBookingDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const { profile } = useAuth();
  const [booking, setBooking] = useState<BookingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionMode, setActionMode] = useState<"pickup" | "return" | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [showCamera, setShowCamera] = useState(false);
  const [captured, setCaptured] = useState<{ kind: VehiclePhotoKind; blob: Blob; previewUrl: string }[]>([]);
  const [km, setKm] = useState("");
  const [fuel, setFuel] = useState(4);
  const [returnNotes, setReturnNotes] = useState("");
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const fetchBooking = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    const { data, error } = await supabase
      .from("vehicle_bookings" as any)
      .select("id, vehicle_id, user_id, start_date, end_date, start_time, end_time, purpose, passengers, status, flags, vehicles(name, plate_number, current_km)")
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

  const currentKinds = actionMode === "pickup" ? PICKUP_KINDS : actionMode === "return" ? RETURN_KINDS : [];
  const allPhotosCaptured = currentKinds.length > 0 && captured.length === currentKinds.length;

  const startAction = (mode: "pickup" | "return") => {
    setActionMode(mode);
    setStepIndex(0);
    setCaptured([]);
    setKm("");
    setFuel(4);
    setReturnNotes("");
    setCoords(null);
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        () => setCoords(null),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    }
    setShowCamera(true);
  };

  const handlePhotoCapture = async (photoUrl: string) => {
    const kind = currentKinds[stepIndex];
    const response = await fetch(photoUrl);
    const blob = await response.blob();
    const next = [...captured, { kind, blob, previewUrl: photoUrl }];
    setCaptured(next);
    setShowCamera(false);
    if (next.length < currentKinds.length) {
      setStepIndex(next.length);
      setTimeout(() => setShowCamera(true), 300);
    }
  };

  const cancelAction = () => {
    setActionMode(null);
    setShowCamera(false);
    setCaptured([]);
  };

  const submitAction = async () => {
    if (!booking || !allPhotosCaptured) return;
    const kmValue = Number(km);
    if (!km || kmValue < 0) {
      toast({ title: "Isi KM yang valid", variant: "destructive" });
      return;
    }

    setSubmitting(true);
    try {
      const uploaded = await Promise.all(
        captured.map(async (c) => ({
          kind: c.kind,
          storage_path: await uploadVehiclePhoto(c.blob, booking.id, c.kind),
        }))
      );

      if (actionMode === "pickup") {
        const { error } = await supabase.rpc("vehicle_pickup" as any, {
          p_booking_id: booking.id,
          p_km_start: kmValue,
          p_fuel_start: fuel,
          p_photos: uploaded,
          p_lat: coords?.lat ?? null,
          p_lng: coords?.lng ?? null,
        });
        if (error) throw error;
        toast({ title: "Kunci berhasil diambil", description: "Selamat jalan dan berhati-hati." });
      } else {
        const { error } = await supabase.rpc("vehicle_return" as any, {
          p_booking_id: booking.id,
          p_km_end: kmValue,
          p_fuel_end: fuel,
          p_photos: uploaded,
          p_notes: returnNotes.trim() || null,
          p_lat: coords?.lat ?? null,
          p_lng: coords?.lng ?? null,
        });
        if (error) throw error;
        toast({ title: "Kendaraan berhasil dikembalikan", description: "Menunggu konfirmasi GA." });
      }
      cancelAction();
      await fetchBooking();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      toast({ title: "Gagal mengirim", description: describeVehicleRpcError(message), variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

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
            <CardTitle className="flex items-center justify-between text-base">
              <span className="flex items-center gap-2">
                <Car className="h-5 w-5" /> {booking.vehicles?.name} — {booking.vehicles?.plate_number}
              </span>
              <Badge variant="outline" className={`capitalize ${getCalendarStatusColor(booking.status)}`}>
                {booking.status.replace(/_/g, " ")}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>
              {format(new Date(booking.start_date), "d MMM yyyy")} - {format(new Date(booking.end_date), "d MMM yyyy")} ·{" "}
              {booking.start_time?.slice(0, 5)}-{booking.end_time?.slice(0, 5)}
            </p>
            <p className="text-muted-foreground">{booking.purpose}</p>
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

        {isOwner && !actionMode && (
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
            {booking.status === "disetujui" && (
              <Button className="w-full" onClick={() => startAction("pickup")}>
                <CameraIcon className="h-4 w-4 mr-2" /> Ambil Kunci & Dokumentasikan
              </Button>
            )}
            {booking.status === "dipakai" && (
              <Button className="w-full" onClick={() => startAction("return")}>
                <CameraIcon className="h-4 w-4 mr-2" /> Kembalikan Kendaraan & Dokumentasikan
              </Button>
            )}
          </div>
        )}

        {isOwner && actionMode && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {actionMode === "pickup" ? "Pengambilan Kendaraan" : "Pengembalian Kendaraan"}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                {currentKinds.map((kind, idx) => {
                  const done = captured.find((c) => c.kind === kind);
                  return (
                    <div key={kind} className="flex items-center justify-between rounded-lg border p-2 text-sm">
                      <span className={done ? "text-muted-foreground" : "font-medium"}>{PHOTO_LABELS[kind]}</span>
                      {done ? (
                        <img src={done.previewUrl} alt={kind} className="h-10 w-14 object-cover rounded" />
                      ) : idx === stepIndex ? (
                        <Button size="sm" onClick={() => setShowCamera(true)}>
                          <CameraIcon className="h-4 w-4 mr-1" /> Ambil
                        </Button>
                      ) : (
                        <span className="text-muted-foreground text-xs">Menunggu</span>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="space-y-1.5">
                <Label className="flex items-center gap-1"><Gauge className="h-4 w-4" /> KM saat ini</Label>
                <Input type="number" min={0} value={km} onChange={(e) => setKm(e.target.value)} placeholder="Contoh: 45230" />
              </div>

              <div className="space-y-1.5">
                <Label className="flex items-center gap-1"><Fuel className="h-4 w-4" /> Indikator BBM (1-8 garis)</Label>
                <div className="flex gap-1">
                  {Array.from({ length: 8 }, (_, i) => i + 1).map((level) => (
                    <button
                      key={level}
                      type="button"
                      onClick={() => setFuel(level)}
                      className={`flex-1 h-8 rounded text-xs font-medium border ${
                        fuel >= level ? "bg-primary text-primary-foreground border-primary" : "bg-muted border-border"
                      }`}
                    >
                      {level}
                    </button>
                  ))}
                </div>
              </div>

              {actionMode === "return" && (
                <div className="space-y-1.5">
                  <Label>Catatan (opsional)</Label>
                  <Textarea value={returnNotes} onChange={(e) => setReturnNotes(e.target.value)} rows={2} />
                </div>
              )}

              <div className="flex gap-2">
                <Button variant="outline" className="flex-1" onClick={cancelAction}>Batal</Button>
                <Button className="flex-1" disabled={!allPhotosCaptured || submitting} onClick={submitAction}>
                  {submitting ? "Mengirim..." : "Kirim"}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      <CameraCapture
        isOpen={showCamera}
        onClose={() => setShowCamera(false)}
        onCapture={handlePhotoCapture}
        title={currentKinds[stepIndex] ? PHOTO_LABELS[currentKinds[stepIndex]] : "Ambil Foto"}
        skipOfficeCheck
      />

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
