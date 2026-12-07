import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { AlertTriangle, Clock } from "lucide-react";

interface LateReasonDialogProps {
  open: boolean;
  type: "terlambat" | "pulang_cepat";
  durationText: string;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
  isSubmitting?: boolean;
  deadlineHours?: number;
  /** When set (>0), the reason is mandatory before the dialog can be confirmed,
   * and the Batal/X/outside-click/Esc paths all cancel instead of being inert. */
  minLength?: number;
}

const LateReasonDialog = ({
  open,
  type,
  durationText,
  onConfirm,
  onCancel,
  isSubmitting = false,
  deadlineHours,
  minLength = 0,
}: LateReasonDialogProps) => {
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (open) setReason("");
  }, [open]);

  const isLate = type === "terlambat";
  const title = isLate ? "Keterangan Terlambat" : "Keterangan Pulang Cepat";
  const trimmedLength = reason.trim().length;
  const meetsMinLength = minLength > 0 ? trimmedLength >= minLength : reason.trim().length > 0;
  const description = isLate
    ? minLength > 0
      ? `Anda akan tercatat terlambat check-in. Alasan wajib diisi (minimal ${minLength} karakter) sebelum absen ini tersimpan.`
      : `Anda terdeteksi terlambat check-in. Alasan wajib dikirim maksimal ${deadlineHours ?? "sesuai pengaturan batas waktu"}${deadlineHours ? " jam setelah check-in" : ""}. Setelah batas waktu lewat, hubungi HR.`
    : minLength > 0
      ? `Anda akan tercatat pulang lebih awal. Alasan wajib diisi (minimal ${minLength} karakter) sebelum check-out ini tersimpan.`
      : "Anda terdeteksi pulang lebih awal. Silakan isi alasan pulang cepat Anda.";

  const handleCancel = () => {
    if (isSubmitting) return;
    setReason("");
    onCancel();
  };

  const handleConfirm = () => {
    if (meetsMinLength && !isSubmitting) {
      onConfirm(reason.trim());
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) handleCancel();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-destructive" />
            {title}
          </DialogTitle>
          <DialogDescription className="space-y-2">
            <span>{description}</span>
            <span className="flex items-center gap-1.5 mt-2 font-medium text-foreground">
              <Clock className="h-4 w-4" />
              {durationText}
            </span>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Textarea
            placeholder={isLate ? "Contoh: Ban bocor di jalan, macet, dll..." : "Contoh: Anak sakit, ada keperluan keluarga, dll..."}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="min-h-[100px]"
            maxLength={500}
            disabled={isSubmitting}
          />
          <p className="text-xs text-muted-foreground text-right">
            {minLength > 0 ? `${trimmedLength}/${minLength} (maks 500)` : `${reason.length}/500`}
          </p>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={isSubmitting} onClick={handleCancel}>
            Batal
          </Button>
          <Button onClick={handleConfirm} disabled={!meetsMinLength || isSubmitting}>
            {isSubmitting ? "Mengirim..." : "Kirim & Lanjutkan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default LateReasonDialog;
