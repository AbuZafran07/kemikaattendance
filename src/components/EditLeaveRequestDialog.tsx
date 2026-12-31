import { useState, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { differenceInDays, parseISO } from "date-fns";
import logger from "@/lib/logger";
import { useTranslation } from "react-i18next";
import { getAllowedLeaveTypes, reasonRequiredError, type EmployeeLeaveType } from "@/lib/leaveEligibility";
import { useLeaveEligibilityBase } from "@/hooks/useLeaveEligibility";
import { LeaveEligibilityNotice } from "@/components/leave/LeaveEligibilityNotice";

// Jenis yang bisa diubah di dialog ini (tanpa isian tambahan); tetap dibatasi hak karyawan (prompt 10).
const EDITABLE_TYPES: EmployeeLeaveType[] = ["cuti_tahunan", "izin", "sakit", "lupa_absen"];
const EDIT_LABEL: Record<string, string> = { cuti_tahunan: "Cuti Tahunan", izin: "Izin", sakit: "Sakit", lupa_absen: "Lupa Absen" };

const describeEditError = (message: string): string | null => {
  const annual = message.match(/CUTI_TAHUNAN_BELUM_TIMBUL_(\d{4}-\d{2}-\d{2})/);
  if (annual) return `Hak cuti tahunan Anda baru aktif mulai ${annual[1]} (Peraturan Perusahaan Pasal 11).`;
  if (message.includes("IZIN_UMUM_TIDAK_BERLAKU")) {
    return "Izin umum tidak berlaku lagi. Gunakan cuti tahunan, izin khusus, atau izin tanpa upah sesuai Peraturan Perusahaan Pasal 15–16.";
  }
  return null;
};

interface LeaveRequest {
  id: string;
  leave_type: string;
  start_date: string;
  end_date: string;
  total_days: number;
  reason: string;
  status: string;
  delegated_to?: string | null;
  delegation_notes?: string | null;
}

interface EditLeaveRequestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: LeaveRequest;
  onUpdated: () => void;
}

interface Colleague {
  id: string;
  full_name: string;
  jabatan: string;
}

export const EditLeaveRequestDialog = ({
  open,
  onOpenChange,
  request,
  onUpdated,
}: EditLeaveRequestDialogProps) => {
  const { profile } = useAuth();
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [leaveType, setLeaveType] = useState(request.leave_type);
  const [startDate, setStartDate] = useState(request.start_date);
  const [endDate, setEndDate] = useState(request.end_date);
  const [reason, setReason] = useState(request.reason);
  const [delegatedTo, setDelegatedTo] = useState(request.delegated_to || "");
  const [delegationNotes, setDelegationNotes] = useState(request.delegation_notes || "");
  const [colleagues, setColleagues] = useState<Colleague[]>([]);
  const eligibilityBase = useLeaveEligibilityBase(profile, startDate);
  const eligibility = useMemo(() => eligibilityBase ? getAllowedLeaveTypes({
    ...eligibilityBase, unpaidLeave: null, longLeaveUsable: false, specialLeaveTypeCount: 0,
  }) : null, [eligibilityBase]);
  const typeOptions = (eligibility?.allowed ?? []).filter((type) => EDITABLE_TYPES.includes(type));
  // Jenis yang tidak lagi sesuai hak dikosongkan sehingga karyawan wajib memilih ulang.
  useEffect(() => {
    if (eligibility && leaveType && !typeOptions.includes(leaveType as EmployeeLeaveType)) setLeaveType("");
  }, [eligibility, leaveType, typeOptions]);

  useEffect(() => {
    const fetchColleagues = async () => {
      if (!profile?.id || !profile?.departemen) return;
      const { data } = await supabase
        .from("profiles")
        .select("id, full_name, jabatan")
        .eq("departemen", profile.departemen)
        .eq("status", "Active")
        .neq("id", profile.id)
        .order("full_name");
      if (data) setColleagues(data);
    };
    if (open) fetchColleagues();
  }, [open, profile?.id, profile?.departemen]);

  const calculateTotalDays = (start: string, end: string) => {
    if (!start || !end) return 0;
    return differenceInDays(parseISO(end), parseISO(start)) + 1;
  };

  const handleSubmit = async () => {
    if (!leaveType || !startDate || !endDate || !reason.trim()) {
      toast.error("Harap lengkapi semua field");
      return;
    }
    if (leaveType !== "lupa_absen" && (!delegatedTo || !delegationNotes.trim())) {
      toast.error("Pendelegasian tugas wajib diisi");
      return;
    }
    const reasonError = reasonRequiredError(leaveType, reason);
    if (reasonError) {
      toast.error(t(reasonError));
      return;
    }

    const totalDays = calculateTotalDays(startDate, endDate);
    if (totalDays <= 0) {
      toast.error("Tanggal selesai harus setelah tanggal mulai");
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase
        .from("leave_requests")
        .update({
          leave_type: leaveType as "cuti_tahunan" | "izin" | "sakit" | "lupa_absen",
          start_date: startDate,
          end_date: endDate,
          total_days: totalDays,
          reason: reason.trim(),
          delegated_to: leaveType === "lupa_absen" ? null : delegatedTo || null,
          delegation_notes: leaveType === "lupa_absen" ? null : delegationNotes.trim() || null,
        } as any)
        .eq("id", request.id);

      if (error) throw error;

      toast.success("Pengajuan cuti berhasil diperbarui");
      onUpdated();
      onOpenChange(false);
    } catch (error) {
      logger.error("Error updating leave request:", error);
      const message = String((error as { message?: string })?.message ?? "");
      toast.error(describeEditError(message) ?? "Gagal memperbarui pengajuan");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Pengajuan Cuti</DialogTitle>
          <DialogDescription>
            Ubah detail pengajuan cuti Anda.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="leave-type">Jenis Cuti</Label>
            <Select value={leaveType} onValueChange={setLeaveType} disabled={!eligibility}>
              <SelectTrigger>
                <SelectValue placeholder="Pilih jenis cuti" />
              </SelectTrigger>
              <SelectContent>
                {typeOptions.map((type) => <SelectItem key={type} value={type}>{EDIT_LABEL[type]}</SelectItem>)}
              </SelectContent>
            </Select>
            {eligibility && <LeaveEligibilityNotice eligibility={eligibility} />}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="start-date">Tanggal Mulai</Label>
              <Input
                id="start-date"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="end-date">Tanggal Selesai</Label>
              <Input
                id="end-date"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          </div>

          {startDate && endDate && (
            <p className="text-sm text-muted-foreground">
              Total: {calculateTotalDays(startDate, endDate)} hari
            </p>
          )}

          <div className="space-y-2">
            <Label htmlFor="reason">Alasan</Label>
            <Textarea
              id="reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("leaveEligibility.reasonPlaceholder")}
              rows={3}
            />
          </div>

          {leaveType !== "lupa_absen" && (
          <div className="border-t pt-3 space-y-3">
            <div>
              <p className="text-sm font-semibold">Pendelegasian Tugas</p>
              <p className="text-xs text-muted-foreground">
                Rekan dari departemen <strong>{profile?.departemen}</strong>.
              </p>
            </div>
            <div className="space-y-2">
              <Label>Karyawan Pengganti</Label>
              <Select value={delegatedTo} onValueChange={setDelegatedTo}>
                <SelectTrigger>
                  <SelectValue placeholder={colleagues.length === 0 ? "Tidak ada rekan" : "Pilih karyawan pengganti"} />
                </SelectTrigger>
                <SelectContent>
                  {colleagues.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.full_name} - {c.jabatan}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Detail Tugas yang Didelegasikan</Label>
              <Textarea
                value={delegationNotes}
                onChange={(e) => setDelegationNotes(e.target.value)}
                placeholder="Tuliskan tugas-tugas yang didelegasikan..."
                rows={3}
              />
            </div>
          </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
            Batal
          </Button>
          <Button onClick={handleSubmit} disabled={loading}>
            {loading ? "Menyimpan..." : "Simpan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
