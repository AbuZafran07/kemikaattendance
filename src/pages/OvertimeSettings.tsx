import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ArrowLeft, FileText, Save, Info, Calculator } from "lucide-react";
import { useNavigate } from "react-router-dom";
import DashboardLayout from "@/components/DashboardLayout";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { calculateOvertimePayPP35, formatRupiah, DEFAULT_MAX_HOLIDAY_OVERTIME_HOURS } from "@/lib/payrollCalculation";
import { getFullMonthlyWage, type WageBase } from "@/lib/payrollPolicy";
import { isFixedAttendanceAllowanceActive, withFixedAttendanceForDate } from "@/lib/fixedAttendanceAllowance";
import { getPolicyParameter, loadPolicyEffectiveConfig } from "@/lib/policyParameterData";
import { type BPJSRatesConfig } from "@/lib/payrollCalculation";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { format } from "date-fns";


interface OvertimePolicyConfig {
  min_hours: number;
  max_hours_per_day: number;
  max_hours_per_week: number;
  max_hours_per_month: number;
  require_approval: boolean;
  min_days_advance_request: number;
  weekday_rate_multiplier: number;
  weekend_rate_multiplier: number;
  holiday_rate_multiplier: number;
  allow_weekend_overtime: boolean;
  allow_holiday_overtime: boolean;
  meal_allowance_threshold_hours: number;
  meal_allowance_amount: number;
  transport_allowance_enabled: boolean;
  transport_allowance_amount: number;
  work_days_per_week: 5 | 6;
  holidays: { id: string; name: string; date: string }[];
}

export default function OvertimeSettings() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [overtimeBase, setOvertimeBase] = useState<WageBase>("basic_plus_fixed");
  const [thrBase, setThrBase] = useState<WageBase>("basic_plus_fixed");
  const [config, setConfig] = useState<OvertimePolicyConfig>({
    min_hours: 1,
    max_hours_per_day: 4,
    max_hours_per_week: 14,
    max_hours_per_month: 40,
    require_approval: true,
    min_days_advance_request: 1,
    weekday_rate_multiplier: 1.5,
    weekend_rate_multiplier: 2.0,
    holiday_rate_multiplier: 3.0,
    allow_weekend_overtime: true,
    allow_holiday_overtime: true,
    meal_allowance_threshold_hours: 3,
    meal_allowance_amount: 50000,
    transport_allowance_enabled: true,
    transport_allowance_amount: 30000,
    work_days_per_week: 5,
    holidays: [],
  });

  useEffect(() => {
    fetchSettings();
  }, []);

  const fetchSettings = async () => {
    setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from("system_settings")
        .select("value")
        .eq("key", "overtime_policy")
        .maybeSingle();

      if (error && error.code !== "PGRST116") throw error;
      const { data: bases, error: basesError } = await supabase.rpc("get_payroll_wage_bases");
      if (basesError) throw basesError;
      setOvertimeBase((bases as any)?.overtime_base === "basic_only" ? "basic_only" : "basic_plus_fixed");
      setThrBase((bases as any)?.thr_base === "basic_only" ? "basic_only" : "basic_plus_fixed");

      if (data && data.value) {
        setConfig({ ...config, ...(data.value as unknown as OvertimePolicyConfig) });
      }
    } catch (error) {
      console.error("Error fetching overtime policy:", error);
      toast({
        title: "Gagal Memuat Data",
        description: "Tidak dapat memuat pengaturan kebijakan lembur",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const { data: existingData } = await supabase
        .from("system_settings")
        .select("id")
        .eq("key", "overtime_policy")
        .maybeSingle();

      if (existingData) {
        const { error } = await supabase
          .from("system_settings")
          .update({
            value: config as any,
            updated_at: new Date().toISOString(),
          })
          .eq("key", "overtime_policy");

        if (error) throw error;
      } else {
        const { error } = await supabase.from("system_settings").insert({
          key: "overtime_policy",
          value: config as any,
          description: "Konfigurasi kebijakan lembur",
        });

        if (error) throw error;
      }

      const { error: wageError } = await supabase.rpc("save_payroll_wage_bases", { p_overtime_base: overtimeBase, p_thr_base: thrBase });
      if (wageError) throw wageError;
      toast({
        title: "Berhasil Disimpan",
        description: "Pengaturan kebijakan lembur telah diperbarui",
      });
    } catch (error) {
      console.error("Error saving overtime policy:", error);
      toast({
        title: "Gagal Menyimpan",
        description: "Tidak dapat menyimpan pengaturan kebijakan lembur",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: "IDR",
      minimumFractionDigits: 0,
    }).format(value);
  };

  return (
    <DashboardLayout>
      <div className="space-y-4 sm:space-y-6">
        <div className="flex items-center gap-2 sm:gap-3 px-1">
          <Button variant="ghost" size="icon" className="h-8 w-8 sm:h-10 sm:w-10" onClick={() => navigate("/dashboard/settings")}>
            <ArrowLeft className="h-4 w-4 sm:h-5 sm:w-5" />
          </Button>
          <div>
            <h1 className="text-xl sm:text-3xl font-bold tracking-tight">Kebijakan Lembur</h1>
            <p className="text-xs sm:text-sm text-muted-foreground mt-0.5 sm:mt-1">Atur aturan dan kompensasi lembur</p>
          </div>
        </div>

        {isLoading ? (
          <Card>
            <CardContent className="p-4 sm:p-6">
              <p className="text-sm text-muted-foreground">Memuat pengaturan...</p>
            </CardContent>
          </Card>
        ) : (
          <>
            <section className="border-y border-border py-5 space-y-4">
              <h2 className="font-semibold">Dasar upah lembur & THR</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2"><Label htmlFor="overtime-base">Dasar lembur (PP 35/2021)</Label><Select value={overtimeBase} onValueChange={v => setOvertimeBase(v as WageBase)}><SelectTrigger id="overtime-base"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="basic_plus_fixed">Gaji pokok + tunjangan tetap</SelectItem><SelectItem value="basic_only">Gaji pokok saja (cadangan)</SelectItem></SelectContent></Select><p className="text-xs text-muted-foreground">Upah sebulan penuh ÷ 173; tunjangan jabatan/operasional mengikuti komponen tetap BPJS. Komunikasi tidak termasuk.</p></div>
                <div className="space-y-2"><Label htmlFor="thr-base">Dasar THR mulai 2027 (Permenaker 6/2016)</Label><Select value={thrBase} onValueChange={v => setThrBase(v as WageBase)}><SelectTrigger id="thr-base"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="basic_plus_fixed">Gaji pokok + tunjangan tetap</SelectItem><SelectItem value="basic_only">Gaji pokok saja (cadangan)</SelectItem></SelectContent></Select><p className="text-xs text-muted-foreground">THR 2026 yang sudah dibayar tetap; dasar baru hanya dipakai saat menghitung THR tahun 2027 dan seterusnya.</p></div>
              </div>
            </section>
            {/* Batasan Jam Lembur */}
            <Card>
              <CardHeader className="p-4 sm:p-6">
                <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
                  <FileText className="h-4 w-4 sm:h-5 sm:w-5 flex-shrink-0" />
                  Batasan Jam Lembur
                </CardTitle>
                <CardDescription className="text-xs sm:text-sm">Atur batasan waktu lembur karyawan</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 sm:space-y-6 p-4 sm:p-6 pt-0 sm:pt-0">
                <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="min_hours">Minimal Jam Lembur</Label>
                    <Input
                      id="min_hours"
                      type="number"
                      min="1"
                      max="4"
                      step="0.5"
                      value={config.min_hours}
                      onChange={(e) =>
                        setConfig({ ...config, min_hours: parseFloat(e.target.value) || 1 })
                      }
                    />
                    <p className="text-xs text-muted-foreground">Jam minimal per pengajuan</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="max_hours_day">Maksimal per Hari</Label>
                    <Input
                      id="max_hours_day"
                      type="number"
                      min="1"
                      max="8"
                      value={config.max_hours_per_day}
                      onChange={(e) =>
                        setConfig({ ...config, max_hours_per_day: parseInt(e.target.value) || 4 })
                      }
                    />
                    <p className="text-xs text-muted-foreground">Jam maksimal lembur per hari</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="max_hours_week">Maksimal per Minggu</Label>
                    <Input
                      id="max_hours_week"
                      type="number"
                      min="1"
                      max="30"
                      value={config.max_hours_per_week}
                      onChange={(e) =>
                        setConfig({ ...config, max_hours_per_week: parseInt(e.target.value) || 14 })
                      }
                    />
                    <p className="text-xs text-muted-foreground">Jam maksimal lembur per minggu</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="max_hours_month">Maksimal per Bulan</Label>
                    <Input
                      id="max_hours_month"
                      type="number"
                      min="1"
                      max="80"
                      value={config.max_hours_per_month}
                      onChange={(e) =>
                        setConfig({ ...config, max_hours_per_month: parseInt(e.target.value) || 40 })
                      }
                    />
                    <p className="text-xs text-muted-foreground">Jam maksimal lembur per bulan</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Aturan Pengajuan */}
            <Card>
              <CardHeader className="p-4 sm:p-6">
                <CardTitle className="text-base sm:text-lg">Aturan Pengajuan Lembur</CardTitle>
                <CardDescription className="text-xs sm:text-sm">Konfigurasi aturan dan batasan pengajuan lembur</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 sm:space-y-6 p-4 sm:p-6 pt-0 sm:pt-0">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="work_days_per_week">Hari Kerja per Minggu</Label>
                    <Select
                      value={String(config.work_days_per_week)}
                      onValueChange={(v) => setConfig({ ...config, work_days_per_week: parseInt(v) as 5 | 6 })}
                    >
                      <SelectTrigger id="work_days_per_week" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="5">5 Hari (Senin - Jumat)</SelectItem>
                        <SelectItem value="6">6 Hari (Senin - Sabtu)</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      Mempengaruhi perhitungan multiplier lembur weekend/libur sesuai PP 35/2021
                    </p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="min_days_advance">Minimal Pengajuan (hari sebelumnya)</Label>
                    <Input
                      id="min_days_advance"
                      type="number"
                      min="0"
                      max="7"
                      value={config.min_days_advance_request}
                      onChange={(e) =>
                        setConfig({ ...config, min_days_advance_request: parseInt(e.target.value) || 0 })
                      }
                    />
                    <p className="text-xs text-muted-foreground">0 = bisa di hari yang sama</p>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <Label htmlFor="require_approval" className="cursor-pointer">
                    <div>
                      <p className="font-medium">Perlu Persetujuan Admin</p>
                      <p className="text-sm text-muted-foreground">
                        Semua pengajuan lembur harus disetujui oleh admin sebelum dihitung
                      </p>
                    </div>
                  </Label>
                  <Switch
                    id="require_approval"
                    checked={config.require_approval}
                    onCheckedChange={(checked) => setConfig({ ...config, require_approval: checked })}
                  />
                </div>

                <div className="flex items-center justify-between">
                  <Label htmlFor="allow_weekend" className="cursor-pointer">
                    <div>
                      <p className="font-medium">Izinkan Lembur Weekend</p>
                      <p className="text-sm text-muted-foreground">
                        Karyawan dapat mengajukan lembur di hari Sabtu dan Minggu
                      </p>
                    </div>
                  </Label>
                  <Switch
                    id="allow_weekend"
                    checked={config.allow_weekend_overtime}
                    onCheckedChange={(checked) =>
                      setConfig({ ...config, allow_weekend_overtime: checked })
                    }
                  />
                </div>

                <div className="flex items-center justify-between">
                  <Label htmlFor="allow_holiday" className="cursor-pointer">
                    <div>
                      <p className="font-medium">Izinkan Lembur Hari Libur</p>
                      <p className="text-sm text-muted-foreground">
                        Karyawan dapat mengajukan lembur di hari libur nasional
                      </p>
                    </div>
                  </Label>
                  <Switch
                    id="allow_holiday"
                    checked={config.allow_holiday_overtime}
                    onCheckedChange={(checked) =>
                      setConfig({ ...config, allow_holiday_overtime: checked })
                    }
                  />
                </div>
              </CardContent>
            </Card>

            {/* Kompensasi Lembur */}
            <Card>
              <CardHeader className="p-4 sm:p-6">
                <CardTitle className="text-base sm:text-lg">Multiplier Upah Lembur</CardTitle>
                <CardDescription className="text-xs sm:text-sm">Atur perkalian upah untuk jenis hari lembur</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 sm:space-y-6 p-4 sm:p-6 pt-0 sm:pt-0">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="weekday_rate">Hari Kerja</Label>
                    <Input
                      id="weekday_rate"
                      type="number"
                      min="1"
                      max="5"
                      step="0.1"
                      value={config.weekday_rate_multiplier}
                      onChange={(e) =>
                        setConfig({ ...config, weekday_rate_multiplier: parseFloat(e.target.value) || 1.5 })
                      }
                    />
                    <p className="text-xs text-muted-foreground">Contoh: 1.5x = upah per jam × 1.5</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="weekend_rate">Weekend</Label>
                    <Input
                      id="weekend_rate"
                      type="number"
                      min="1"
                      max="5"
                      step="0.1"
                      value={config.weekend_rate_multiplier}
                      onChange={(e) =>
                        setConfig({ ...config, weekend_rate_multiplier: parseFloat(e.target.value) || 2.0 })
                      }
                    />
                    <p className="text-xs text-muted-foreground">Contoh: 2x = upah per jam × 2</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="holiday_rate">Hari Libur Nasional</Label>
                    <Input
                      id="holiday_rate"
                      type="number"
                      min="1"
                      max="5"
                      step="0.1"
                      value={config.holiday_rate_multiplier}
                      onChange={(e) =>
                        setConfig({ ...config, holiday_rate_multiplier: parseFloat(e.target.value) || 3.0 })
                      }
                    />
                    <p className="text-xs text-muted-foreground">Contoh: 3x = upah per jam × 3</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Tunjangan */}
            <Card>
              <CardHeader className="p-4 sm:p-6">
                <CardTitle className="text-base sm:text-lg">Tunjangan Lembur</CardTitle>
                <CardDescription className="text-xs sm:text-sm">Atur tunjangan tambahan untuk lembur</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 sm:space-y-6 p-4 sm:p-6 pt-0 sm:pt-0">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="meal_threshold">Batas Jam untuk Uang Makan</Label>
                    <Input
                      id="meal_threshold"
                      type="number"
                      min="1"
                      max="8"
                      value={config.meal_allowance_threshold_hours}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          meal_allowance_threshold_hours: parseInt(e.target.value) || 3,
                        })
                      }
                    />
                    <p className="text-xs text-muted-foreground">
                      Lembur minimal berapa jam untuk mendapat uang makan
                    </p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="meal_amount">Besaran Uang Makan</Label>
                    <Input
                      id="meal_amount"
                      type="number"
                      min="0"
                      step="5000"
                      value={config.meal_allowance_amount}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          meal_allowance_amount: parseInt(e.target.value) || 0,
                        })
                      }
                    />
                    <p className="text-xs text-muted-foreground">
                      {formatCurrency(config.meal_allowance_amount)} per lembur
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <Label htmlFor="transport_enabled" className="cursor-pointer">
                    <div>
                      <p className="font-medium">Tunjangan Transport</p>
                      <p className="text-sm text-muted-foreground">
                        Berikan tunjangan transport untuk karyawan yang lembur
                      </p>
                    </div>
                  </Label>
                  <Switch
                    id="transport_enabled"
                    checked={config.transport_allowance_enabled}
                    onCheckedChange={(checked) =>
                      setConfig({ ...config, transport_allowance_enabled: checked })
                    }
                  />
                </div>

                {config.transport_allowance_enabled && (
                  <div className="ml-6 space-y-2">
                    <Label htmlFor="transport_amount">Besaran Tunjangan Transport</Label>
                    <Input
                      id="transport_amount"
                      type="number"
                      min="0"
                      step="5000"
                      value={config.transport_allowance_amount}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          transport_allowance_amount: parseInt(e.target.value) || 0,
                        })
                      }
                      className="w-48"
                    />
                    <p className="text-xs text-muted-foreground">
                      {formatCurrency(config.transport_allowance_amount)} per lembur
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Note: Hari Libur & Event Kantor dipindah ke menu terpisah */}

            {/* Simulasi Perhitungan Lembur PP 35/2021 */}
              <OvertimeSimulator formatCurrency={formatCurrency} base={overtimeBase} />

            <Alert>
              <Info className="h-4 w-4" />
              <AlertDescription>
                Perubahan pengaturan ini akan berlaku untuk pengajuan lembur baru. Pengajuan lembur yang sudah disetujui tidak akan terpengaruh.
                Perhitungan lembur mengacu pada <strong>PP No. 35 Tahun 2021</strong> tentang PKWT, Alih Daya, Waktu Kerja, dan PHK.
              </AlertDescription>
            </Alert>

            <div className="flex justify-end gap-3">
              <Button variant="outline" onClick={() => navigate("/dashboard/settings")}>
                Batal
              </Button>
              <Button onClick={handleSave} disabled={isSaving}>
                <Save className="h-4 w-4 mr-2" />
                {isSaving ? "Menyimpan..." : "Simpan Pengaturan"}
              </Button>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}

function OvertimeSimulator({ formatCurrency, base }: { formatCurrency: (v: number) => string; base: WageBase }) {
  const [employees, setEmployees] = useState<{ id: string; full_name: string; basic_salary: number; tunjangan_jabatan: number; tunjangan_operasional: number; tunjangan_kehadiran_tetap: number }[]>([]);
  // Simulasi memakai upah hari ini: Tunjangan Tetap Kehadiran ikut bila sudah berlaku.
  const [fixedAttendanceActive, setFixedAttendanceActive] = useState(false);
  const [bpjsConfig, setBpjsConfig] = useState<BPJSRatesConfig>();
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>("");
  const [salary, setSalary] = useState<number>(0);
  const [hours, setHours] = useState<number>(3);
  const [dayType, setDayType] = useState<'weekday' | 'weekend' | 'holiday'>('weekday');
  const [workDays, setWorkDays] = useState<5 | 6>(5);
  // Pembagi upah per jam & batas jam lembur hari libur dari Pusat Parameter (berlaku hari ini).
  const [hourlyDivisor, setHourlyDivisor] = useState<number>(173);
  const [maxHoursHoliday, setMaxHoursHoliday] = useState<number | null>(DEFAULT_MAX_HOLIDAY_OVERTIME_HOURS);
  useEffect(() => {
    const today = format(new Date(), "yyyy-MM-dd");
    getPolicyParameter<number>("divisor.hourly_wage", today)
      .then((v) => { if (typeof v === "number" && v > 0) setHourlyDivisor(v); })
      .catch(() => undefined);
    getPolicyParameter<number>("overtime.max_hours_holiday", today)
      .then((v) => setMaxHoursHoliday(typeof v === "number" ? v : null))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const fetchEmployees = async () => {
      const { data } = await supabase
        .from("profiles")
        .select("id, full_name, basic_salary, tunjangan_jabatan, tunjangan_operasional, tunjangan_kehadiran_tetap")
        .order("full_name");
      loadPolicyEffectiveConfig()
        .then((cfg) => setFixedAttendanceActive(isFixedAttendanceAllowanceActive(format(new Date(), "yyyy-MM-dd"), cfg.pp2027_effective_from)))
        .catch(() => setFixedAttendanceActive(false));
      if (data) setEmployees(data.map(e => ({ ...e, basic_salary: Number(e.basic_salary) || 0 })));
      const { data: bpjs } = await supabase.rpc("get_bpjs_config");
      if (bpjs) setBpjsConfig(bpjs as unknown as BPJSRatesConfig);
    };
    fetchEmployees();
  }, []);

  const handleEmployeeChange = (employeeId: string) => {
    setSelectedEmployeeId(employeeId);
    const emp = employees.find(e => e.id === employeeId);
    if (emp) setSalary(getFullMonthlyWage(withFixedAttendanceForDate(emp, fixedAttendanceActive), base, bpjsConfig));
  };
  useEffect(() => {
    const emp = employees.find(e => e.id === selectedEmployeeId);
    if (emp) setSalary(getFullMonthlyWage(withFixedAttendanceForDate(emp, fixedAttendanceActive), base, bpjsConfig));
  }, [base, bpjsConfig, employees, selectedEmployeeId, fixedAttendanceActive]);

  let result: ReturnType<typeof calculateOvertimePayPP35> = { total: 0, breakdown: [] };
  let limitError: string | null = null;
  try {
    result = calculateOvertimePayPP35(salary, hours, dayType, workDays, hourlyDivisor, maxHoursHoliday);
  } catch (e) {
    limitError = e instanceof Error ? e.message : String(e);
  }
  const hourlyRate = salary / hourlyDivisor;

  const dayTypeLabel = {
    weekday: 'Hari Kerja',
    weekend: 'Hari Istirahat (Weekend)',
    holiday: 'Hari Libur Nasional',
  };

  return (
    <Card className="border-primary/20 bg-primary/5">
      <CardHeader className="p-4 sm:p-6">
        <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
          <Calculator className="h-4 w-4 sm:h-5 sm:w-5 flex-shrink-0" />
          Simulasi Perhitungan Lembur
        </CardTitle>
        <CardDescription className="text-xs sm:text-sm">
          Hitung estimasi upah lembur karyawan sesuai <strong>PP 35 Tahun 2021</strong>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 sm:space-y-6 p-4 sm:p-6 pt-0 sm:pt-0">
        {/* Input fields */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="space-y-2">
            <Label>Pilih Karyawan</Label>
            <Select value={selectedEmployeeId} onValueChange={handleEmployeeChange}>
              <SelectTrigger>
                <SelectValue placeholder="Pilih karyawan..." />
              </SelectTrigger>
              <SelectContent>
                {employees.map((emp) => (
                  <SelectItem key={emp.id} value={emp.id}>
                    {emp.full_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Dasar upah penuh: {formatCurrency(salary)}</p>
          </div>
          <div className="space-y-2">
            <Label>Jam Lembur</Label>
            <Input
              type="number"
              min={1}
              max={12}
              value={hours}
              onChange={(e) => setHours(parseInt(e.target.value) || 1)}
            />
          </div>
          <div className="space-y-2">
            <Label>Tipe Hari</Label>
            <Select value={dayType} onValueChange={(v) => setDayType(v as any)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="weekday">Hari Kerja</SelectItem>
                <SelectItem value="weekend">Weekend</SelectItem>
                <SelectItem value="holiday">Hari Libur Nasional</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Hari Kerja / Minggu</Label>
            <Select value={String(workDays)} onValueChange={(v) => setWorkDays(parseInt(v) as 5 | 6)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="5">5 Hari</SelectItem>
                <SelectItem value="6">6 Hari</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <Separator />

        {limitError && (
          <Alert variant="destructive"><AlertDescription>{limitError}</AlertDescription></Alert>
        )}

        {/* Info dasar */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div className="rounded-lg border bg-background p-3">
            <p className="text-xs text-muted-foreground">Upah Per Jam (1/{hourlyDivisor})</p>
            <p className="text-sm font-semibold mt-1">{formatRupiah(Math.round(hourlyRate))}</p>
          </div>
          <div className="rounded-lg border bg-background p-3">
            <p className="text-xs text-muted-foreground">Tipe</p>
            <p className="text-sm font-semibold mt-1">{dayTypeLabel[dayType]}</p>
          </div>
          <div className="rounded-lg border border-primary bg-background p-3 col-span-2 sm:col-span-1">
            <p className="text-xs text-muted-foreground">Total Upah Lembur</p>
            <p className="text-lg font-bold text-primary mt-1">{formatRupiah(result.total)}</p>
          </div>
        </div>

        {/* Breakdown table */}
        {result.breakdown.length > 0 && (
          <div className="rounded-lg border bg-background overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Jam Ke-</TableHead>
                  <TableHead className="text-xs">Multiplier</TableHead>
                  <TableHead className="text-xs">Rumus</TableHead>
                  <TableHead className="text-xs text-right">Upah</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.breakdown.map((row) => (
                  <TableRow key={row.hour}>
                    <TableCell className="text-sm font-medium">Jam {row.hour}</TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="text-xs">{row.multiplier}x</Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      1/{hourlyDivisor} × {formatCurrency(salary)} × {row.multiplier}
                    </TableCell>
                    <TableCell className="text-sm font-medium text-right">
                      {formatRupiah(row.amount)}
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow className="bg-muted/50 font-semibold">
                  <TableCell colSpan={3} className="text-sm">Total</TableCell>
                  <TableCell className="text-sm text-right text-primary">{formatRupiah(result.total)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        )}

        {/* PP 35 Reference */}
        <div className="rounded-lg border bg-muted/30 p-3 sm:p-4 space-y-2">
          <p className="text-xs font-semibold">Referensi PP 35/2021 - Pasal 31:</p>
          <div className="text-xs text-muted-foreground space-y-1">
            <p><strong>Hari Kerja:</strong> Jam 1 = 1,5x upah/jam, Jam 2+ = 2x upah/jam</p>
            <p><strong>Hari Istirahat (5 hari kerja/minggu):</strong> Jam 1-8 = 2x, Jam 9 = 3x, Jam 10+ = 4x</p>
            <p><strong>Hari Istirahat (6 hari kerja/minggu):</strong> Jam 1-7 = 2x, Jam 8 = 3x, Jam 9+ = 4x</p>
            <p><strong>Upah per jam</strong> = 1/{hourlyDivisor} × upah sebulan (parameter divisor.hourly_wage)</p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
