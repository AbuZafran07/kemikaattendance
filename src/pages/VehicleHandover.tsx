import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { AlertTriangle, Camera as CameraIcon, CheckCircle2, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { CameraCapture } from "@/components/CameraCapture";
import { describeVehicleRpcError } from "@/lib/vehicleBooking";
import { uploadVehiclePhoto, type VehiclePhotoKind } from "@/lib/vehiclePhotoUpload";
import {
  PHOTO_HINTS,
  PHOTO_LABELS,
  formatVehicleDate,
  getBookingNextAction,
  getHandoverSteps,
  handoverPath,
  parseKm,
  validateHandoverStep,
  vehicleTodayWib,
  type HandoverMode,
} from "@/lib/vehicleHandover";

interface HandoverBooking {
  id: string;
  user_id: string;
  status: string;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  km_start: number | null;
  fuel_start: number | null;
  vehicles: { name: string; plate_number: string; current_km: number } | null;
}

interface CapturedPhoto {
  blob: Blob;
  previewUrl: string;
}

const MODE_TEXT: Record<HandoverMode, { title: string; submit: string; submitting: string; doneTitle: string; doneBody: string }> = {
  pickup: {
    title: "Ambil Kunci",
    submit: "Konfirmasi Ambil Kunci",
    submitting: "Mengirim...",
    doneTitle: "Kunci berhasil diambil",
    doneBody:
      "Selamat jalan dan berhati-hati. Setelah selesai memakai kendaraan, buka Home lalu tekan Kembalikan Kendaraan untuk melengkapi foto akhir.",
  },
  return: {
    title: "Kembalikan Kendaraan",
    submit: "Konfirmasi Pengembalian",
    submitting: "Mengirim...",
    doneTitle: "Kendaraan berhasil dikembalikan",
    doneBody: "Data dan foto sudah terkirim. GA akan memeriksa dan mengonfirmasi pengembalian Anda.",
  },
};

/** Layar khusus langkah-demi-langkah untuk ambil kunci / pengembalian, tanpa menu lain. */
const VehicleHandover = ({ mode }: { mode: HandoverMode }) => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();
  const text = MODE_TEXT[mode];
  const steps = useMemo(() => getHandoverSteps(mode), [mode]);

  const [booking, setBooking] = useState<HandoverBooking | null>(null);
  const [loading, setLoading] = useState(true);
  const [stepIndex, setStepIndex] = useState(0);
  const [photos, setPhotos] = useState<Partial<Record<VehiclePhotoKind, CapturedPhoto>>>({});
  const [km, setKm] = useState("");
  const [fuel, setFuel] = useState<number | null>(null);
  const [notes, setNotes] = useState("");
  const [cameraKind, setCameraKind] = useState<VehiclePhotoKind | null>(null);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [showError, setShowError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const uploadedPaths = useRef(new Map<Blob, string>());
  const previewUrls = useRef(new Set<string>());

  const fetchBooking = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    const { data, error } = await supabase
      .from("vehicle_bookings" as any)
      .select("id, user_id, status, start_date, end_date, start_time, end_time, km_start, fuel_start, vehicles(name, plate_number, current_km)")
      .eq("id", id)
      .maybeSingle();
    if (error) {
      toast({ title: "Gagal memuat data peminjaman", description: error.message, variant: "destructive" });
    }
    setBooking((data as unknown as HandoverBooking) ?? null);
    setLoading(false);
  }, [id, toast]);

  useEffect(() => {
    fetchBooking();
  }, [fetchBooking]);

  useEffect(() => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => setCoords(null),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  }, []);

  useEffect(() => {
    const urls = previewUrls.current;
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  const detailPath = `/employee/vehicles/${id}`;
  const hasProgress = Object.keys(photos).length > 0 || km !== "" || fuel !== null || notes !== "";
  const ctx = { kmStart: booking?.km_start ?? null };
  const state = { photos, km, fuel };
  const step = steps[stepIndex];
  const isLast = stepIndex === steps.length - 1;
  const stepError = validateHandoverStep(mode, stepIndex, state, ctx);

  const handleCapture = async (photoUrl: string) => {
    const kind = cameraKind;
    if (!kind) return;
    try {
      const blob = await (await fetch(photoUrl)).blob();
      previewUrls.current.add(photoUrl);
      setPhotos((prev) => {
        const old = prev[kind];
        if (old) {
          URL.revokeObjectURL(old.previewUrl);
          previewUrls.current.delete(old.previewUrl);
        }
        return { ...prev, [kind]: { blob, previewUrl: photoUrl } };
      });
      setShowError(false);
    } catch {
      toast({ title: "Foto belum berhasil disimpan, coba foto ulang", variant: "destructive" });
    }
  };

  const goNext = () => {
    if (stepError) {
      setShowError(true);
      return;
    }
    setShowError(false);
    setStepIndex((i) => Math.min(i + 1, steps.length - 1));
  };

  const goBack = () => {
    setShowError(false);
    setStepIndex((i) => Math.max(i - 1, 0));
  };

  const submit = async () => {
    if (!booking) return;
    if (stepError) {
      setShowError(true);
      return;
    }
    const kmValue = parseKm(km);
    if (kmValue === null || fuel === null) return;
    setSubmitting(true);
    try {
      const uploaded: { kind: VehiclePhotoKind; storage_path: string }[] = [];
      for (const [kind, photo] of Object.entries(photos) as [VehiclePhotoKind, CapturedPhoto][]) {
        let path = uploadedPaths.current.get(photo.blob);
        if (!path) {
          path = await uploadVehiclePhoto(photo.blob, booking.id, kind);
          uploadedPaths.current.set(photo.blob, path);
        }
        uploaded.push({ kind, storage_path: path });
      }
      const { error } =
        mode === "pickup"
          ? await supabase.rpc("vehicle_pickup" as any, {
              p_booking_id: booking.id,
              p_km_start: kmValue,
              p_fuel_start: fuel,
              p_photos: uploaded,
              p_lat: coords?.lat ?? null,
              p_lng: coords?.lng ?? null,
            })
          : await supabase.rpc("vehicle_return" as any, {
              p_booking_id: booking.id,
              p_km_end: kmValue,
              p_fuel_end: fuel,
              p_photos: uploaded,
              p_notes: notes.trim() || null,
              p_lat: coords?.lat ?? null,
              p_lng: coords?.lng ?? null,
            });
      if (error) throw error;
      setDone(true);
    } catch (err) {
      const message = err instanceof Error ? err.message : String((err as any)?.message ?? err);
      toast({ title: "Gagal mengirim", description: describeVehicleRpcError(message), variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const shell = (children: React.ReactNode) => (
    <div
      className="min-h-screen bg-background flex flex-col"
      style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      {children}
    </div>
  );

  const messageScreen = (title: string, body: string, actions: React.ReactNode, icon?: React.ReactNode) =>
    shell(
      <div className="flex-1 flex items-center justify-center px-6">
        <div className="max-w-sm w-full text-center space-y-4">
          {icon}
          <h1 className="text-xl font-bold">{title}</h1>
          <p className="text-sm text-muted-foreground">{body}</p>
          <div className="space-y-2">{actions}</div>
        </div>
      </div>
    );

  if (loading) return shell(<div className="flex-1 flex items-center justify-center text-muted-foreground">Memuat...</div>);

  if (done) {
    return messageScreen(
      text.doneTitle,
      text.doneBody,
      <>
        <Button className="w-full" onClick={() => navigate("/employee")}>Kembali ke Home</Button>
        <Button variant="outline" className="w-full" onClick={() => navigate(detailPath)}>Lihat detail peminjaman</Button>
      </>,
      <CheckCircle2 className="h-14 w-14 mx-auto text-primary" />
    );
  }

  const backButton = (
    <Button variant="outline" className="w-full" onClick={() => navigate(booking ? detailPath : "/employee/vehicles/my")}>
      Kembali
    </Button>
  );

  if (!booking) return messageScreen("Peminjaman tidak ditemukan", "Data peminjaman ini tidak tersedia untuk akun Anda.", backButton);
  if (booking.user_id !== user?.id) {
    return messageScreen("Bukan peminjaman Anda", "Hanya peminjam yang dapat melakukan serah terima kendaraan ini.", backButton);
  }

  const action = getBookingNextAction(booking, vehicleTodayWib());
  if (action.mode !== mode) {
    if (action.mode) {
      return messageScreen(
        mode === "pickup" ? "Kunci sudah diambil" : "Kunci belum diambil",
        action.description,
        <>
          <Button className="w-full" onClick={() => navigate(handoverPath(booking.id, action.mode ?? "pickup"), { replace: true })}>
            {action.buttonLabel}
          </Button>
          {backButton}
        </>
      );
    }
    const body =
      action.kind === "pickup_later"
        ? `Kunci baru bisa diambil mulai ${formatVehicleDate(booking.start_date)}.`
        : action.kind === "none" && booking.status === "disetujui"
          ? "Jadwal peminjaman ini sudah lewat, sehingga kunci tidak bisa diambil lagi."
          : action.description || "Peminjaman ini tidak sedang berada pada tahap ini.";
    return messageScreen("Belum bisa dilanjutkan", body, backButton);
  }

  const kmValue = parseKm(km);
  const kmWarning =
    mode === "pickup" && kmValue !== null && booking.vehicles && kmValue < booking.vehicles.current_km
      ? `Angka ini lebih kecil dari catatan terakhir kendaraan (${booking.vehicles.current_km.toLocaleString("id-ID")} km). Periksa lagi; bila memang benar, GA akan menerima tandanya.`
      : null;
  const fuelWarning =
    mode === "return" && fuel !== null && booking.fuel_start !== null && fuel < booking.fuel_start
      ? `BBM lebih sedikit daripada saat diambil (${booking.fuel_start} garis). Ini akan tercatat untuk GA.`
      : null;

  const photoTile = (kind: VehiclePhotoKind, optional = false) => {
    const photo = photos[kind];
    return (
      <div className="space-y-2">
        <p className="text-sm font-medium">
          {PHOTO_LABELS[kind]}
          {optional && <span className="font-normal text-muted-foreground"> (opsional)</span>}
        </p>
        {photo ? (
          <>
            <img src={photo.previewUrl} alt={PHOTO_LABELS[kind]} className="w-full aspect-video object-contain rounded-lg border bg-muted" />
            <Button type="button" variant="outline" size="sm" onClick={() => setCameraKind(kind)}>
              <CameraIcon className="h-4 w-4 mr-2" /> Foto ulang
            </Button>
          </>
        ) : (
          <Button
            variant="outline"
            type="button"
            onClick={() => setCameraKind(kind)}
            aria-label={`Ketuk untuk memotret: ${PHOTO_LABELS[kind]}`}
            className={`w-full rounded-lg border-2 border-dashed border-primary/40 bg-primary/5 text-primary flex flex-col items-center justify-center gap-2 h-auto whitespace-normal ${optional ? "py-5" : "aspect-video"}`}
          >
            <CameraIcon className={optional ? "h-6 w-6" : "h-9 w-9"} />
            <span className="text-sm font-medium">Ketuk untuk memotret</span>
          </Button>
        )}
      </div>
    );
  };

  const summaryRow = (label: string, value: string) => (
    <div className="flex items-start justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium text-right break-words">{value}</span>
    </div>
  );

  return shell(
    <>
      <header className="sticky top-0 z-40 bg-background border-b border-border">
        <div className="mx-auto max-w-lg px-4 py-3 space-y-3">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Tutup"
              disabled={submitting}
              onClick={() => (hasProgress ? setConfirmLeave(true) : navigate(detailPath))}
            >
              <X className="h-5 w-5" />
            </Button>
            <div className="min-w-0 flex-1">
              <h1 className="text-base font-bold leading-tight">{text.title}</h1>
              <p className="text-xs text-muted-foreground truncate">
                {booking.vehicles?.name} — {booking.vehicles?.plate_number}
              </p>
            </div>
            <span className="text-xs font-medium text-muted-foreground shrink-0">
              Langkah {stepIndex + 1} dari {steps.length}
            </span>
          </div>
          <div className="flex gap-1.5">
            {steps.map((s, i) => (
              <div key={s.key} className={`h-1.5 flex-1 rounded-full ${i <= stepIndex ? "bg-primary" : "bg-muted"}`} />
            ))}
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-lg px-4 py-5 pb-28 space-y-5">
        <div>
          <h2 className="text-xl font-bold">{step.title}</h2>
          <p className="text-sm text-muted-foreground">{step.description}</p>
        </div>

        {step.photoKind && photoTile(step.photoKind)}

        {step.field === "km" && (
          <div className="space-y-1.5">
            <Label htmlFor="handover-km">Angka KM di odometer</Label>
            <Input
              id="handover-km"
              inputMode="numeric"
              value={km}
              onChange={(e) => {
                setKm(e.target.value);
                setShowError(false);
              }}
              placeholder="Contoh: 45230"
              className="h-12 text-lg"
            />
            {mode === "return" && booking.km_start !== null && (
              <p className="text-xs text-muted-foreground">KM saat kunci diambil: {booking.km_start.toLocaleString("id-ID")}</p>
            )}
            {kmWarning && (
              <p className="text-xs text-muted-foreground flex gap-1.5"><AlertTriangle className="h-4 w-4 shrink-0" /> {kmWarning}</p>
            )}
          </div>
        )}

        {step.field === "fuel" && (
          <div className="space-y-1.5">
            <Label>Posisi indikator BBM (1–8 garis)</Label>
            <div className="flex gap-1" role="group" aria-label="Posisi indikator BBM">
              {Array.from({ length: 8 }, (_, i) => i + 1).map((level) => (
                <Button
                  variant="outline"
                  key={level}
                  type="button"
                  aria-label={`${level} garis`}
                  aria-pressed={fuel === level}
                  onClick={() => {
                    setFuel(level);
                    setShowError(false);
                  }}
                  className={`flex-1 h-12 p-0 rounded text-sm font-medium border ${
                    fuel !== null && fuel >= level ? "bg-primary text-primary-foreground border-primary" : "bg-muted border-border"
                  }`}
                >
                  {level}
                </Button>
              ))}
            </div>
            {fuelWarning && (
              <p className="text-xs text-muted-foreground flex gap-1.5"><AlertTriangle className="h-4 w-4 shrink-0" /> {fuelWarning}</p>
            )}
          </div>
        )}

        {step.key === "kunci" && (
          <div className="space-y-1.5">
            <Label htmlFor="handover-notes">Catatan kondisi kendaraan (opsional)</Label>
            <Textarea
              id="handover-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              placeholder="Contoh: ban kiri depan agak kempes"
            />
          </div>
        )}

        {step.key === "konfirmasi" && (
          <div className="space-y-4">
            <div className="rounded-lg border p-3 space-y-2">
              {summaryRow("Kendaraan", `${booking.vehicles?.name ?? "-"} — ${booking.vehicles?.plate_number ?? "-"}`)}
              {summaryRow(mode === "pickup" ? "KM awal" : "KM akhir", kmValue !== null ? `${kmValue.toLocaleString("id-ID")} km` : "Belum diisi")}
              {mode === "return" && kmValue !== null && booking.km_start !== null && kmValue >= booking.km_start &&
                summaryRow("Jarak tempuh", `${(kmValue - booking.km_start).toLocaleString("id-ID")} km`)}
              {summaryRow(mode === "pickup" ? "BBM awal" : "BBM akhir", fuel !== null ? `${fuel} / 8 garis` : "Belum dipilih")}
              {mode === "return" && summaryRow("Catatan", notes.trim() || "-")}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {steps
                .filter((s) => s.photoKind)
                .map((s) => {
                  const kind = s.photoKind;
                  if (!kind) return null;
                  const photo = photos[kind];
                  return photo ? (
                    <img key={s.key} src={photo.previewUrl} alt={PHOTO_LABELS[kind]} className="w-full aspect-video object-contain rounded-md border" />
                  ) : (
                    <div key={s.key} className="w-full aspect-video rounded-md border border-dashed flex items-center justify-center text-[10px] text-muted-foreground text-center px-1">
                      Belum difoto
                    </div>
                  );
                })}
            </div>
            {kmWarning && <p className="text-xs text-muted-foreground flex gap-1.5"><AlertTriangle className="h-4 w-4 shrink-0" /> {kmWarning}</p>}
            {fuelWarning && <p className="text-xs text-muted-foreground flex gap-1.5"><AlertTriangle className="h-4 w-4 shrink-0" /> {fuelWarning}</p>}
            {photoTile("kerusakan", true)}
          </div>
        )}

        {showError && stepError && (
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {stepError}
          </p>
        )}
      </main>

      <footer
        className="fixed bottom-0 inset-x-0 z-40 bg-background border-t border-border"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="mx-auto max-w-lg px-4 py-3 flex gap-2">
          {stepIndex > 0 && (
            <Button variant="outline" className="flex-1 h-12" onClick={goBack} disabled={submitting}>
              Sebelumnya
            </Button>
          )}
          {isLast ? (
            <Button className="flex-[2] h-12" onClick={submit} disabled={submitting}>
              {submitting ? text.submitting : text.submit}
            </Button>
          ) : (
            <Button className="flex-[2] h-12" onClick={goNext}>
              Lanjut
            </Button>
          )}
        </div>
      </footer>

      <CameraCapture
        isOpen={cameraKind !== null}
        onClose={() => setCameraKind(null)}
        onCapture={handleCapture}
        title={cameraKind ? PHOTO_LABELS[cameraKind] : "Ambil Foto"}
        instruction={cameraKind ? PHOTO_HINTS[cameraKind] : undefined}
        facingMode="environment"
        allowSwitch
        skipOfficeCheck
      />

      <AlertDialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Keluar dari {text.title.toLowerCase()}?</AlertDialogTitle>
            <AlertDialogDescription>
              Foto dan data yang sudah diisi belum terkirim dan akan hilang. Tahap ini tetap harus diselesaikan nanti.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Lanjutkan mengisi</AlertDialogCancel>
            <AlertDialogAction onClick={() => navigate(detailPath)}>Keluar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default VehicleHandover;
