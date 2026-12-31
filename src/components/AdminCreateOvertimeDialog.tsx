import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Loader2, AlertTriangle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useTranslation } from "react-i18next";
import { logApprovalAction } from "@/lib/approvalAuditLog";

interface AdminCreateOvertimeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}

const AdminCreateOvertimeDialog = ({ open, onOpenChange, onCreated }: AdminCreateOvertimeDialogProps) => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [employees, setEmployees] = useState<{ id: string; full_name: string; nik: string }[]>([]);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [overtimeDate, setOvertimeDate] = useState("");
  const [hours, setHours] = useState("1");
  const [reason, setReason] = useState("");
  const { t } = useTranslation();
  // Jabatan tanpa upah lembur (PP Pasal 10 ayat 6): admin tetap bisa mencatat sebagai kompensasi khusus
  // atas persetujuan Direksi, dengan catatan wajib.
  const [isExempt, setIsExempt] = useState(false);
  const [specialNote, setSpecialNote] = useState("");

  useEffect(() => {
    if (!selectedUserId || !overtimeDate) { setIsExempt(false); return; }
    let cancelled = false;
    supabase.rpc("is_overtime_exempt", { p_user: selectedUserId, p_date: overtimeDate })
      .then(({ data }) => { if (!cancelled) setIsExempt(data === true); });
    return () => { cancelled = true; };
  }, [selectedUserId, overtimeDate]);

  useEffect(() => {
    if (open) {
      fetchEmployees();
      resetForm();
    }
  }, [open]);

  const resetForm = () => {
    setSelectedUserId("");
    setOvertimeDate("");
    setHours("1");
    setReason("");
    setSpecialNote("");
  };

  const fetchEmployees = async () => {
    const { data } = await supabase
      .from("profiles")
      .select("id, full_name, nik")
      .order("full_name");
    if (data) setEmployees(data);
  };

  const handleSubmit = async () => {
    if (!selectedUserId || !overtimeDate || !reason.trim()) {
      toast({ title: "Lengkapi semua field", variant: "destructive" });
      return;
    }

    const numHours = parseInt(hours);
    if (isNaN(numHours) || numHours < 1) {
      toast({ title: "Jam lembur tidak valid", variant: "destructive" });
      return;
    }

    if (isExempt && specialNote.trim().length < 10) {
      toast({ title: t("overtimeExempt.adminNoteRequired"), variant: "destructive" });
      return;
    }

    setLoading(true);
    try {
      const currentUser = (await supabase.auth.getUser()).data.user;
      const { data, error } = await supabase.from("overtime_requests").insert({
        user_id: selectedUserId,
        overtime_date: overtimeDate,
        hours: numHours,
        reason: reason.trim(),
        status: "approved" as any,
        approved_by: currentUser?.id,
        approved_at: new Date().toISOString(),
        approval_notes: "Dibuat langsung oleh Admin",
        special_compensation: isExempt,
        special_compensation_note: isExempt ? specialNote.trim() : null,
      }).select("id").single();

      if (error) throw error;

      if (currentUser && data) {
        await logApprovalAction({
          request_type: "overtime",
          request_id: data.id,
          action_type: "created_by_admin",
          performed_by: currentUser.id,
          target_user_id: selectedUserId,
          notes: "Dibuat langsung oleh Admin",
          details: { overtime_date: overtimeDate, hours: numHours, special_compensation: isExempt },
        });
      }

      toast({ title: "Berhasil", description: "Lembur karyawan berhasil dibuat" });
      onCreated();
      onOpenChange(false);
    } catch (error: any) {
      toast({ title: "Gagal", description: error.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Buat Lembur Karyawan</DialogTitle>
          <DialogDescription>Admin membuat pengajuan lembur langsung untuk karyawan (otomatis disetujui)</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label>Karyawan</Label>
            <Select value={selectedUserId} onValueChange={setSelectedUserId}>
              <SelectTrigger>
                <SelectValue placeholder="Pilih karyawan" />
              </SelectTrigger>
              <SelectContent>
                {employees.map((emp) => (
                  <SelectItem key={emp.id} value={emp.id}>
                    {emp.full_name} ({emp.nik})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>Tanggal Lembur</Label>
              <Input type="date" value={overtimeDate} onChange={(e) => setOvertimeDate(e.target.value)} />
            </div>
            <div>
              <Label>Jumlah Jam</Label>
              <Input type="number" min="1" max="12" value={hours} onChange={(e) => setHours(e.target.value)} />
            </div>
          </div>
          <div>
            <Label>Alasan</Label>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Alasan lembur..." />
          </div>
          {isExempt && (
            <>
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription className="text-xs">{t("overtimeExempt.adminWarning")}</AlertDescription>
              </Alert>
              <div>
                <Label>{t("overtimeExempt.adminNoteLabel")}</Label>
                <Textarea value={specialNote} onChange={(e) => setSpecialNote(e.target.value)} placeholder={t("overtimeExempt.adminNotePlaceholder")} />
              </div>
            </>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>Batal</Button>
            <Button onClick={handleSubmit} disabled={loading}>
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Buat & Setujui
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default AdminCreateOvertimeDialog;
