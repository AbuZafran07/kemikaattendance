import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { describeVehicleRpcError } from "@/lib/vehicleBooking";
import { format } from "date-fns";

export interface VehicleRow {
  id: string;
  name: string;
  plate_number: string;
  is_active: boolean;
}

const todayStr = () => format(new Date(), "yyyy-MM-dd");

interface VehicleRequestFormProps {
  vehicles: VehicleRow[];
  vehicleId: string;
  /** Bila diisi, mobil ditampilkan sebagai Select yang bisa diganti. Bila tidak, ditampilkan sebagai teks statis. */
  onVehicleIdChange?: (id: string) => void;
  defaultStartDate?: string;
  defaultEndDate?: string;
  /** Peringatan tambahan (mis. tanggal ini hari libur/akhir pekan) ditampilkan di atas tombol submit. */
  warning?: string;
  onSuccess: () => void;
  /** Dipanggil saat RPC gagal (mis. BENTROK_JADWAL) — dipakai pemanggil untuk me-refresh kalender. */
  onError?: (message: string) => void;
  onCancel?: () => void;
  submitLabel?: string;
  /** Mode ubah: isi form dengan data pengajuan yang masih "menunggu" dan kirim lewat RPC vehicle_update_request. */
  editBooking?: {
    id: string;
    startDate: string;
    endDate: string;
    startTime: string;
    endTime: string;
    purpose: string;
    passengers: number;
  };
}

/**
 * Form pengajuan peminjaman mobil (RPC vehicle_request_booking), dipakai ulang di
 * halaman /employee/vehicles dan di Sheet pengajuan pada tab "Mobil" (Kalender Perusahaan).
 */
export const VehicleRequestForm = ({
  vehicles,
  vehicleId,
  onVehicleIdChange,
  defaultStartDate,
  defaultEndDate,
  warning,
  onSuccess,
  onError,
  onCancel,
  submitLabel,
  editBooking,
}: VehicleRequestFormProps) => {
  const { toast } = useToast();
  const [startDate, setStartDate] = useState(editBooking?.startDate || defaultStartDate || todayStr());
  const [endDate, setEndDate] = useState(editBooking?.endDate || defaultEndDate || defaultStartDate || todayStr());
  const [startTime, setStartTime] = useState(editBooking?.startTime?.slice(0, 5) || "08:00");
  const [endTime, setEndTime] = useState(editBooking?.endTime?.slice(0, 5) || "17:00");
  const [purpose, setPurpose] = useState(editBooking?.purpose || "");
  const [passengers, setPassengers] = useState(editBooking?.passengers || 1);
  const buttonLabel = submitLabel ?? (editBooking ? "Simpan Perubahan" : "Ajukan Peminjaman");
  const [submitting, setSubmitting] = useState(false);

  const selectedVehicleLabel = vehicles.find((v) => v.id === vehicleId);

  const handleSubmit = async () => {
    if (!vehicleId) {
      toast({ title: "Pilih kendaraan terlebih dahulu", variant: "destructive" });
      return;
    }
    if (purpose.trim().length < 5) {
      toast({ title: "Tujuan peminjaman minimal 5 karakter", variant: "destructive" });
      return;
    }
    if (endDate < startDate) {
      toast({ title: "Tanggal selesai tidak boleh sebelum tanggal mulai", variant: "destructive" });
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        p_start_date: startDate,
        p_end_date: endDate,
        p_start_time: startTime,
        p_end_time: endTime,
        p_purpose: purpose.trim(),
        p_passengers: passengers,
      };
      const { error } = editBooking
        ? await supabase.rpc("vehicle_update_request" as any, { p_booking_id: editBooking.id, ...payload })
        : await supabase.rpc("vehicle_request_booking" as any, { p_vehicle_id: vehicleId, ...payload });
      if (error) throw error;
      if (editBooking) {
        toast({ title: "Pengajuan diperbarui", description: "Masih menunggu persetujuan GA." });
      } else {
        toast({ title: "Pengajuan terkirim", description: "Menunggu persetujuan GA." });
        setPurpose("");
        setPassengers(1);
      }
      onSuccess();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      toast({ title: editBooking ? "Gagal menyimpan perubahan" : "Gagal mengajukan peminjaman", description: describeVehicleRpcError(message), variant: "destructive" });
      onError?.(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label>Kendaraan</Label>
        {onVehicleIdChange ? (
          <Select value={vehicleId} onValueChange={onVehicleIdChange}>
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
        ) : (
          <p className="text-sm font-medium px-3 py-2 rounded-md border bg-muted/30">
            {selectedVehicleLabel ? `${selectedVehicleLabel.name} — ${selectedVehicleLabel.plate_number}` : "-"}
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label>Tanggal mulai</Label>
          <Input type="date" min={todayStr()} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Tanggal selesai</Label>
          <Input type="date" min={startDate} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Jam mulai</Label>
          <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Jam selesai</Label>
          <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label>Jumlah penumpang</Label>
        <Input type="number" min={1} value={passengers} onChange={(e) => setPassengers(Number(e.target.value) || 1)} />
      </div>

      <div className="space-y-1.5">
        <Label>Tujuan peminjaman</Label>
        <Textarea
          placeholder="Contoh: mengantar sampel ke klien area Bekasi"
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          rows={3}
        />
      </div>

      {warning && (
        <div className="flex items-start gap-2 text-xs text-amber-700 bg-amber-500/10 border border-amber-200 rounded-md p-2.5">
          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>{warning}</span>
        </div>
      )}

      <div className="flex gap-2">
        {onCancel && (
          <Button variant="outline" className="flex-1" onClick={onCancel} disabled={submitting}>
            Batal
          </Button>
        )}
        <Button className="flex-1" onClick={handleSubmit} disabled={submitting}>
          {submitting ? "Mengirim..." : buttonLabel}
        </Button>
      </div>
    </div>
  );
};

export default VehicleRequestForm;
