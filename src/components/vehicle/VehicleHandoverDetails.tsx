import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CheckCircle2, Circle, ImageOff, MapPin } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getVehiclePhotoUrl, type VehiclePhotoKind } from "@/lib/vehiclePhotoUpload";
import { VehicleStageBar } from "@/components/vehicle/VehicleStageBar";
import { PHOTO_LABELS, REQUIRED_PHOTO_KINDS, formatVehicleDate, getVehicleStatusLabel } from "@/lib/vehicleHandover";
import { format } from "date-fns";
import { id as localeId } from "date-fns/locale";

export interface HandoverDetailBooking {
  id: string;
  status: string;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  purpose: string;
  flags: string[] | null;
  km_start: number | null;
  km_end: number | null;
  fuel_start: number | null;
  fuel_end: number | null;
  pickup_at?: string | null;
  return_at?: string | null;
  pickup_lat?: number | null;
  pickup_lng?: number | null;
  return_lat?: number | null;
  return_lng?: number | null;
  return_notes: string | null;
  confirm_notes?: string | null;
  vehicles: { name: string; plate_number: string } | null;
  profiles: { full_name: string; departemen: string | null } | null;
}

interface PhotoRow {
  id: string;
  kind: VehiclePhotoKind;
  storage_path: string;
  created_at: string;
  url: string | null;
}

const fmtDateTime = (iso?: string | null) => (iso ? format(new Date(iso), "d MMM yyyy, HH:mm", { locale: localeId }) : "-");
const fmtKm = (km: number | null) => (km === null || km === undefined ? "-" : `${km.toLocaleString("id-ID")} km`);
const fmtFuel = (fuel: number | null) => (fuel === null || fuel === undefined ? "-" : `${fuel} / 8 garis`);

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="min-w-0">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="text-sm font-medium break-words">{children}</p>
  </div>
);

const MapLink = ({ lat, lng }: { lat?: number | null; lng?: number | null }) =>
  lat != null && lng != null ? (
    <a
      href={`https://www.google.com/maps?q=${lat},${lng}`}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-primary underline underline-offset-2"
    >
      <MapPin className="h-3.5 w-3.5" /> Lihat di peta
    </a>
  ) : (
    <span>Tidak terekam</span>
  );

/** Data & foto serah terima satu peminjaman — dibaca dari catatan yang diunggah peminjam. */
export const VehicleHandoverDetails = ({ booking }: { booking: HandoverDetailBooking }) => {
  const [photos, setPhotos] = useState<PhotoRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setPhotos(null);
    setError(null);
    const load = async () => {
      const { data, error: err } = await supabase
        .from("vehicle_photos" as any)
        .select("id, kind, storage_path, created_at")
        .eq("booking_id", booking.id)
        .order("created_at", { ascending: true });
      if (!active) return;
      if (err) {
        setError(err.message);
        setPhotos([]);
        return;
      }
      const rows = ((data as unknown as Omit<PhotoRow, "url">[]) || []);
      const withUrls = await Promise.all(rows.map(async (r) => ({ ...r, url: await getVehiclePhotoUrl(r.storage_path) })));
      if (active) setPhotos(withUrls);
    };
    load();
    return () => {
      active = false;
    };
  }, [booking.id]);

  const has = (kind: VehiclePhotoKind) => !!photos?.some((p) => p.kind === kind);
  const distance = booking.km_start != null && booking.km_end != null ? booking.km_end - booking.km_start : null;
  const pickedUp = !!booking.pickup_at || booking.km_start != null;
  const returned = !!booking.return_at || booking.km_end != null;

  const groups: Array<{ title: string; kinds: VehiclePhotoKind[] }> = [
    { title: "Foto saat ambil kunci", kinds: REQUIRED_PHOTO_KINDS.pickup },
    { title: "Foto saat pengembalian", kinds: REQUIRED_PHOTO_KINDS.return },
    { title: "Foto kondisi / kerusakan", kinds: ["kerusakan"] },
  ];

  return (
    <div className="space-y-4" data-testid="vehicle-handover-details">
      <div className="rounded-lg border p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium break-words">
              {booking.profiles?.full_name || "-"}
              {booking.profiles?.departemen ? ` · ${booking.profiles.departemen}` : ""}
            </p>
            <p className="text-sm text-muted-foreground break-words">
              {booking.vehicles?.name} ({booking.vehicles?.plate_number}) · {formatVehicleDate(booking.start_date)}
              {booking.end_date !== booking.start_date ? ` – ${formatVehicleDate(booking.end_date)}` : ""}
              {booking.start_time && booking.end_time ? ` · ${booking.start_time.slice(0, 5)}-${booking.end_time.slice(0, 5)}` : ""}
            </p>
            <p className="text-sm text-muted-foreground break-words">Tujuan: {booking.purpose}</p>
          </div>
          <Badge variant="outline">{getVehicleStatusLabel(booking.status)}</Badge>
        </div>
        <VehicleStageBar status={booking.status} />
        {booking.flags && booking.flags.length > 0 && (
          <div className="flex gap-1 flex-wrap">
            {booking.flags.map((f) => (
              <Badge key={f} variant="destructive" className="text-xs">{f.replace(/_/g, " ")}</Badge>
            ))}
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border p-3 space-y-2">
          <p className="text-sm font-semibold">Ambil kunci</p>
          {pickedUp ? (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Waktu">{fmtDateTime(booking.pickup_at)}</Field>
              <Field label="Lokasi"><MapLink lat={booking.pickup_lat} lng={booking.pickup_lng} /></Field>
              <Field label="KM awal">{fmtKm(booking.km_start)}</Field>
              <Field label="BBM awal">{fmtFuel(booking.fuel_start)}</Field>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Peminjam belum mengambil kunci.</p>
          )}
        </div>
        <div className="rounded-lg border p-3 space-y-2">
          <p className="text-sm font-semibold">Pengembalian</p>
          {returned ? (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Waktu">{fmtDateTime(booking.return_at)}</Field>
              <Field label="Lokasi"><MapLink lat={booking.return_lat} lng={booking.return_lng} /></Field>
              <Field label="KM akhir">{fmtKm(booking.km_end)}</Field>
              <Field label="BBM akhir">{fmtFuel(booking.fuel_end)}</Field>
              <Field label="Jarak tempuh">{distance === null ? "-" : `${distance.toLocaleString("id-ID")} km`}</Field>
              <Field label="Catatan peminjam">{booking.return_notes || "-"}</Field>
              {booking.confirm_notes && <Field label="Catatan GA">{booking.confirm_notes}</Field>}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Kendaraan belum dikembalikan.</p>
          )}
        </div>
      </div>

      {error && <p className="text-sm text-destructive">Gagal memuat foto: {error}</p>}
      {photos === null ? (
        <p className="text-sm text-muted-foreground">Memuat foto...</p>
      ) : (
        groups.map((group) => {
          const groupPhotos = photos.filter((p) => group.kinds.includes(p.kind));
          const isRequiredGroup = group.kinds[0] !== "kerusakan";
          if (!isRequiredGroup && groupPhotos.length === 0) return null;
          return (
            <div key={group.title} className="space-y-2">
              <p className="text-sm font-semibold">{group.title}</p>
              {isRequiredGroup && (
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                  {group.kinds.map((kind) => (
                    <li key={kind} className={`flex items-center gap-1 ${has(kind) ? "text-foreground" : "text-muted-foreground"}`}>
                      {has(kind) ? <CheckCircle2 className="h-3.5 w-3.5 text-primary" /> : <Circle className="h-3.5 w-3.5" />}
                      {PHOTO_LABELS[kind]}
                      {!has(kind) && " — belum ada"}
                    </li>
                  ))}
                </ul>
              )}
              {groupPhotos.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {groupPhotos.map((p) => (
                    <figure key={p.id} className="space-y-1">
                      {p.url ? (
                        <a href={p.url} target="_blank" rel="noreferrer" title="Buka foto ukuran penuh">
                          <img
                            src={p.url}
                            alt={PHOTO_LABELS[p.kind]}
                            loading="lazy"
                            className="w-full aspect-video object-cover rounded-md border bg-muted"
                          />
                        </a>
                      ) : (
                        <div className="w-full aspect-video rounded-md border bg-muted flex flex-col items-center justify-center gap-1 text-xs text-muted-foreground">
                          <ImageOff className="h-4 w-4" /> Foto tidak tersedia
                        </div>
                      )}
                      <figcaption className="text-xs text-muted-foreground">
                        {PHOTO_LABELS[p.kind]} · {fmtDateTime(p.created_at)}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
};

interface DialogProps {
  booking: HandoverDetailBooking | null;
  onOpenChange: (open: boolean) => void;
}

export const VehicleHandoverDetailDialog = ({ booking, onOpenChange }: DialogProps) => (
  <Dialog open={!!booking} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Data & Foto Serah Terima</DialogTitle>
        <DialogDescription>Data yang diisi dan foto yang diunggah peminjam saat ambil kunci dan pengembalian.</DialogDescription>
      </DialogHeader>
      {booking && <VehicleHandoverDetails booking={booking} />}
    </DialogContent>
  </Dialog>
);
