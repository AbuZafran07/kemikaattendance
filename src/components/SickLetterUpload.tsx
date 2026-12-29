import { useState } from "react";
import { Paperclip, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";

const ERRORS: Record<string, string> = {
  BATAS_UNGGAH_LEWAT: "Batas unggah surat dokter sudah lewat. Hubungi HR.",
  BUKAN_MENUNGGU_SURAT: "Pengajuan ini tidak sedang menunggu surat dokter.",
  LAMPIRAN_TIDAK_DITEMUKAN: "File surat dokter gagal tersimpan. Coba unggah lagi.",
  AKSES_DITOLAK: "Anda tidak berhak mengubah pengajuan ini.",
};

/** Sakit "surat menyusul": karyawan mengunggah surat dokter sampai batas sick_letter_due. */
export function SickLetterUpload({ requestId, userId, dueDate, onUploaded }: {
  requestId: string;
  userId: string;
  dueDate: string | null;
  onUploaded: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const upload = async () => {
    if (!file) return;
    setSaving(true);
    try {
      const ext = file.name.split(".").pop() || "pdf";
      const path = `${userId}/${Date.now()}-surat-dokter.${ext}`;
      const { error: uploadError } = await supabase.storage.from("leave-attachments").upload(path, file);
      if (uploadError) throw uploadError;
      const { error } = await supabase.rpc("attach_sick_letter", { p_request_id: requestId, p_path: path });
      if (error) throw error;
      toast.success("Surat dokter terkirim. Pengajuan menunggu persetujuan.");
      onUploaded();
    } catch (e) {
      const message = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
      const code = Object.keys(ERRORS).find((k) => message.includes(k));
      toast.error(code ? ERRORS[code] : message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-md border border-dashed p-3 mb-2 space-y-2">
      <p className="text-xs font-medium">
        Menunggu surat dokter{dueDate ? `, paling lambat ${dueDate}` : ""}.
      </p>
      <div className="flex items-center gap-2">
        <Paperclip className="h-4 w-4 text-muted-foreground shrink-0" />
        <Input type="file" accept="image/*,.pdf" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        <Button size="sm" onClick={upload} disabled={!file || saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Kirim"}
        </Button>
      </div>
    </div>
  );
}
