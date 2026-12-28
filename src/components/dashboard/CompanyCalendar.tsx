import type { Holiday } from "@/lib/holidays";
import { useState, useEffect, useMemo, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Calendar, ChevronLeft, ChevronRight, Star, Palmtree, Clock, Briefcase, Plane, CalendarDays, Plus, Pencil, Trash2, Car, User2, ExternalLink } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { format, startOfMonth, endOfMonth, eachDayOfInterval, getDay, addMonths, subMonths, isToday, parseISO } from "date-fns";
import { id } from "date-fns/locale";
import { VehicleRequestForm, type VehicleRow } from "@/components/vehicle/VehicleRequestForm";
import { VehicleMonthCalendar, type VehicleCalendarRow } from "@/components/VehicleMonthCalendar";
import { VehicleOwnBookingAction } from "@/components/vehicle/VehicleOwnBookingAction";
import { expandBookingDays, getVehicleDayStatus, getVehicleDayColorClass, aggregateVehicleDayStatuses, type VehicleDayStatus } from "@/lib/vehicleBooking";

/** Opsi "Semua mobil" pada pemilih mobil tab Mobil — agregat ketersediaan lintas seluruh armada aktif. */
const ALL_VEHICLES_VALUE = "__all__";


interface SpecialPeriod {
  name: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
  check_in_end?: string;
  check_out_start?: string;
}

interface LeaveDay {
  leave_type: string;
  label: string;
  delegate_name?: string | null;
  delegate_jabatan?: string | null;
  delegation_notes?: string | null;
}

interface TravelDay {
  destination: string;
  purpose: string;
}

interface CompanyEvent {
  id: string;
  title: string;
  description: string | null;
  start_date: string;
  end_date: string;
}

const leaveTypeLabels: Record<string, string> = {
  cuti_tahunan: "Cuti Tahunan",
  izin: "Izin",
  sakit: "Sakit",
  lupa_absen: "Lupa Absen",
  izin_khusus: "Izin Khusus",
};

type CalendarTab = "kalender" | "mobil";

interface CompanyCalendarProps {
  /** Dikontrol dari luar (mis. kartu "Mobil hari ini" di Home membuka tab Mobil). Tanpa ini, tab dikelola sendiri. */
  activeTab?: CalendarTab;
  onTabChange?: (tab: CalendarTab) => void;
}

const CompanyCalendar = ({ activeTab, onTabChange }: CompanyCalendarProps) => {
  const { user, userRole } = useAuth();
  const navigate = useNavigate();
  const isAdmin = userRole === "admin";
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [internalTab, setInternalTab] = useState<CalendarTab>("kalender");
  const resolvedTab = activeTab ?? internalTab;
  const handleTabChange = (tab: string) => {
    setInternalTab(tab as CalendarTab);
    onTabChange?.(tab as CalendarTab);
  };

  const [vehicles, setVehicles] = useState<VehicleRow[]>([]);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>("");
  const [vehicleRefreshKey, setVehicleRefreshKey] = useState(0);
  const [bookingSheetDate, setBookingSheetDate] = useState<Date | null>(null);
  const [vehicleDetailRow, setVehicleDetailRow] = useState<VehicleCalendarRow | null>(null);
  const [isVehicleManager, setIsVehicleManager] = useState(false);
  const [allVehicleRows, setAllVehicleRows] = useState<Map<string, VehicleCalendarRow[]>>(new Map());
  const [loadingAllVehicles, setLoadingAllVehicles] = useState(false);
  const [allVehiclesError, setAllVehiclesError] = useState<string | null>(null);
  const [allVehiclesSelectedDate, setAllVehiclesSelectedDate] = useState<string | null>(null);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [specialPeriods, setSpecialPeriods] = useState<SpecialPeriod[]>([]);
  const [leaveDaysMap, setLeaveDaysMap] = useState<Map<string, LeaveDay[]>>(new Map());
  const [travelDaysMap, setTravelDaysMap] = useState<Map<string, TravelDay[]>>(new Map());
  const [companyEventsMap, setCompanyEventsMap] = useState<Map<string, CompanyEvent[]>>(new Map());
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [addEventDate, setAddEventDate] = useState<Date | null>(null);
  const [newEventTitle, setNewEventTitle] = useState("");
  const [newEventEndDate, setNewEventEndDate] = useState("");
  const [newEventDescription, setNewEventDescription] = useState("");
  const [addingEvent, setAddingEvent] = useState(false);
  const [addMode, setAddMode] = useState<"event" | "holiday">("event");
  const [editingEvent, setEditingEvent] = useState<CompanyEvent | null>(null);
  const [editEventTitle, setEditEventTitle] = useState("");
  const [editEventDescription, setEditEventDescription] = useState("");
  const [editEventStartDate, setEditEventStartDate] = useState("");
  const [editEventEndDate, setEditEventEndDate] = useState("");
  const [editingHoliday, setEditingHoliday] = useState<Holiday | null>(null);
  const [editHolidayName, setEditHolidayName] = useState("");
  const [fullOvertimeConfig, setFullOvertimeConfig] = useState<any>(null);

  useEffect(() => {
    fetchCalendarData();
  }, []);

  useEffect(() => {
    if (user) {
      fetchLeaveData();
      fetchTravelData();
    }
    fetchCompanyEvents();
  }, [user, currentMonth]);

  const fetchCalendarData = async () => {
    const [{ data: overtimeSettings }, { data: specialSettings }] = await Promise.all([
      supabase.from("system_settings").select("value").eq("key", "overtime_policy").single(),
      supabase.from("system_settings").select("value").eq("key", "special_work_hours").single(),
    ]);

    if (overtimeSettings?.value) {
      const val = overtimeSettings.value as any;
      setHolidays(val.holidays || []);
      setFullOvertimeConfig(val);
    }

    if (specialSettings?.value) {
      const val = specialSettings.value as any;
      setSpecialPeriods(val.periods || []);
    }
  };

  const fetchLeaveData = async () => {
    if (!user) return;
    const monthStart = format(startOfMonth(currentMonth), "yyyy-MM-dd");
    const monthEnd = format(endOfMonth(currentMonth), "yyyy-MM-dd");

    const { data } = await supabase
      .from("leave_requests")
      .select("start_date, end_date, leave_type, delegated_to, delegation_notes")
      .eq("user_id", user.id)
      .eq("status", "approved")
      .gte("end_date", monthStart)
      .lte("start_date", monthEnd);

    // Fetch delegate profiles
    const delegateIds = [...new Set((data || []).map((d: any) => d.delegated_to).filter(Boolean))];
    let delegateMap = new Map<string, { full_name: string; jabatan: string }>();
    if (delegateIds.length > 0) {
      const { data: delegates } = await supabase
        .from("profiles")
        .select("id, full_name, jabatan")
        .in("id", delegateIds);
      delegateMap = new Map((delegates || []).map((p) => [p.id, { full_name: p.full_name, jabatan: p.jabatan }]));
    }

    const map = new Map<string, LeaveDay[]>();
    if (data) {
      data.forEach((leave: any) => {
        const start = parseISO(leave.start_date);
        const end = parseISO(leave.end_date);
        const days = eachDayOfInterval({ start, end });
        const delegate = leave.delegated_to ? delegateMap.get(leave.delegated_to) : null;
        days.forEach((d) => {
          const key = format(d, "yyyy-MM-dd");
          const existing = map.get(key) || [];
          existing.push({
            leave_type: leave.leave_type,
            label: leaveTypeLabels[leave.leave_type] || leave.leave_type,
            delegate_name: delegate?.full_name || null,
            delegate_jabatan: delegate?.jabatan || null,
            delegation_notes: leave.delegation_notes || null,
          });
          map.set(key, existing);
        });
      });
    }
    setLeaveDaysMap(map);
  };

  const fetchTravelData = async () => {
    if (!user) return;
    const mStart = format(startOfMonth(currentMonth), "yyyy-MM-dd");
    const mEnd = format(endOfMonth(currentMonth), "yyyy-MM-dd");

    const { data } = await supabase
      .from("business_travel_requests")
      .select("start_date, end_date, destination, purpose")
      .eq("user_id", user.id)
      .eq("status", "approved")
      .gte("end_date", mStart)
      .lte("start_date", mEnd);

    const map = new Map<string, TravelDay[]>();
    if (data) {
      data.forEach((t) => {
        const start = parseISO(t.start_date);
        const end = parseISO(t.end_date);
        eachDayOfInterval({ start, end }).forEach((d) => {
          const key = format(d, "yyyy-MM-dd");
          const existing = map.get(key) || [];
          existing.push({ destination: t.destination, purpose: t.purpose });
          map.set(key, existing);
        });
      });
    }
    setTravelDaysMap(map);
  };
  useEffect(() => {
    if (resolvedTab !== "mobil" || vehicles.length > 0) return;
    const fetchVehicles = async () => {
      const { data, error } = await supabase
        .from("vehicles" as any)
        .select("id, name, plate_number, is_active")
        .eq("is_active", true)
        .order("name");
      const rows = (data as any[]) || [];
      if (!error && rows.length > 0) {
        setVehicles(rows as VehicleRow[]);
        setSelectedVehicleId(rows[0].id);
      }
    };
    fetchVehicles();
  }, [resolvedTab, vehicles.length]);

  // Dipakai untuk menentukan apakah tautan "Buka di Kelola Kendaraan" ditampilkan pada
  // detail pemakai di tab Mobil (hanya untuk admin/HR/petugas GA yang terdaftar).
  useEffect(() => {
    if (!user?.id) return;
    const checkVehicleManager = async () => {
      const { data, error } = await supabase.rpc("is_vehicle_manager" as any, { p_uid: user.id });
      if (!error) setIsVehicleManager(data === true);
    };
    checkVehicleManager();
  }, [user?.id]);

  const fetchAllVehiclesCalendar = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (vehicles.length === 0) return;
      if (!opts?.silent) setLoadingAllVehicles(true);
      setAllVehiclesError(null);
      const from = format(startOfMonth(currentMonth), "yyyy-MM-dd");
      const to = format(endOfMonth(currentMonth), "yyyy-MM-dd");
      const results = await Promise.all(
        vehicles.map(async (v) => {
          const { data, error } = await supabase.rpc("vehicle_calendar" as any, {
            p_vehicle_id: v.id,
            p_from: from,
            p_to: to,
          });
          return { vehicleId: v.id, data: (data as VehicleCalendarRow[]) || [], error };
        })
      );
      const firstError = results.find((r) => r.error);
      setAllVehiclesError(firstError ? firstError.error!.message : null);
      const map = new Map<string, VehicleCalendarRow[]>();
      results.forEach((r) => map.set(r.vehicleId, r.data));
      setAllVehicleRows(map);
      setLoadingAllVehicles(false);
    },
    [vehicles, currentMonth]
  );

  useEffect(() => {
    if (resolvedTab === "mobil" && selectedVehicleId === ALL_VEHICLES_VALUE) {
      fetchAllVehiclesCalendar();
    }
  }, [resolvedTab, selectedVehicleId, fetchAllVehiclesCalendar, vehicleRefreshKey]);

  // Sama seperti VehicleMonthCalendar: muat ulang otomatis tiap 60 detik + saat jendela
  // difokuskan kembali, supaya admin yang membuka mode "Semua mobil" lama tetap melihat
  // data terbaru.
  useEffect(() => {
    if (!(resolvedTab === "mobil" && selectedVehicleId === ALL_VEHICLES_VALUE)) return;
    const interval = setInterval(() => fetchAllVehiclesCalendar({ silent: true }), 60000);
    const handleFocus = () => fetchAllVehiclesCalendar({ silent: true });
    window.addEventListener("focus", handleFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", handleFocus);
    };
  }, [resolvedTab, selectedVehicleId, fetchAllVehiclesCalendar]);

  useEffect(() => {
    setAllVehiclesSelectedDate(null);
  }, [selectedVehicleId, currentMonth]);

  const fetchCompanyEvents = async () => {
    const mStart = format(startOfMonth(currentMonth), "yyyy-MM-dd");
    const mEnd = format(endOfMonth(currentMonth), "yyyy-MM-dd");

    const { data } = await supabase
      .from("company_events")
      .select("id, title, description, start_date, end_date")
      .gte("end_date", mStart)
      .lte("start_date", mEnd);

    const map = new Map<string, CompanyEvent[]>();
    if (data) {
      data.forEach((e: any) => {
        const start = parseISO(e.start_date);
        const end = parseISO(e.end_date);
        eachDayOfInterval({ start, end }).forEach((d) => {
          const key = format(d, "yyyy-MM-dd");
          const existing = map.get(key) || [];
          existing.push({ id: e.id, title: e.title, description: e.description, start_date: e.start_date, end_date: e.end_date });
          map.set(key, existing);
        });
      });
    }
    setCompanyEventsMap(map);
  };

  const monthStart = startOfMonth(currentMonth);
  const monthEnd = endOfMonth(currentMonth);
  const daysInMonth = eachDayOfInterval({ start: monthStart, end: monthEnd });

  const startDayOfWeek = getDay(monthStart);
  const paddingDays = startDayOfWeek;
  const todayDateStr = format(new Date(), "yyyy-MM-dd");

  const holidayMap = useMemo(() => {
    const map = new Map<string, string>();
    holidays.forEach(h => map.set(h.date, h.name));
    return map;
  }, [holidays]);

  /** Tanggal libur/event kantor — ditampilkan sebagai titik kecil abu di tab "Mobil" agar tidak bersaing dengan warna ketersediaan. */
  const vehicleMarkerDates = useMemo(() => {
    const set = new Set<string>();
    holidayMap.forEach((_, dateStr) => set.add(dateStr));
    companyEventsMap.forEach((_, dateStr) => set.add(dateStr));
    return set;
  }, [holidayMap, companyEventsMap]);

  const allVehiclesMondayOffset = (monthStart.getDay() + 6) % 7;

  /** Per tanggal: status agregat ("Semua mobil") + rincian status tiap mobil aktif, dipakai
   * untuk mewarnai grid dan untuk daftar status per mobil saat satu tanggal diklik. */
  const allVehiclesDayInfo = useMemo(() => {
    const map = new Map<
      string,
      { aggregate: VehicleDayStatus; perVehicle: Array<{ vehicle: VehicleRow; status: VehicleDayStatus; rows: VehicleCalendarRow[] }> }
    >();
    daysInMonth.forEach((date) => {
      const dateStr = format(date, "yyyy-MM-dd");
      const perVehicle = vehicles.map((v) => {
        const rows = (allVehicleRows.get(v.id) || []).filter((r) => expandBookingDays(r.start_date, r.end_date).includes(dateStr));
        const status = getVehicleDayStatus(dateStr, todayDateStr, rows.map((r) => r.status));
        return { vehicle: v, status, rows };
      });
      const aggregate = aggregateVehicleDayStatuses(perVehicle.map((p) => p.status));
      map.set(dateStr, { aggregate, perVehicle });
    });
    return map;
  }, [vehicles, allVehicleRows, daysInMonth, todayDateStr]);

  const getSpecialPeriodForDate = (date: Date): SpecialPeriod | null => {
    const dateStr = format(date, "yyyy-MM-dd");
    return specialPeriods.find(p =>
      p.is_active && dateStr >= p.start_date && dateStr <= p.end_date
    ) || null;
  };

  const isWeekend = (date: Date) => {
    const day = getDay(date);
    return day === 0 || day === 6;
  };

  const dayNames = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

  const handleAddEvent = async () => {
    if (!addEventDate || !newEventTitle.trim() || !user) return;
    setAddingEvent(true);
    try {
      const startDate = format(addEventDate, "yyyy-MM-dd");
      const endDate = newEventEndDate || startDate;
      const { error } = await supabase.from("company_events").insert({
        title: newEventTitle.trim(),
        description: newEventDescription.trim() || null,
        start_date: startDate,
        end_date: endDate,
        created_by: user.id,
      });
      if (error) throw error;
      toast.success("Event berhasil ditambahkan");
      setAddEventDate(null);
      fetchCompanyEvents();
    } catch (err: any) {
      toast.error("Gagal menambah event: " + err.message);
    } finally {
      setAddingEvent(false);
    }
  };

  const handleAddHoliday = async () => {
    if (!addEventDate || !newEventTitle.trim()) return;
    setAddingEvent(true);
    try {
      const dateStr = format(addEventDate, "yyyy-MM-dd");
      const newHoliday: Holiday = { id: crypto.randomUUID(), name: newEventTitle.trim(), date: dateStr, type: "libur_nasional" };
      const updatedHolidays = [...holidays, newHoliday];
      const updatedConfig = { ...(fullOvertimeConfig || {}), holidays: updatedHolidays };

      const { data: existingData } = await supabase.from("system_settings").select("id").eq("key", "overtime_policy").maybeSingle();
      if (existingData) {
        const { error } = await supabase.from("system_settings").update({ value: updatedConfig, updated_at: new Date().toISOString() }).eq("key", "overtime_policy");
        if (error) throw error;
      } else {
        const { error } = await supabase.from("system_settings").insert({ key: "overtime_policy", value: updatedConfig, description: "Konfigurasi kebijakan lembur" });
        if (error) throw error;
      }
      setHolidays(updatedHolidays);
      setFullOvertimeConfig(updatedConfig);
      toast.success("Hari libur berhasil ditambahkan");
      setAddEventDate(null);
    } catch (err: any) {
      toast.error("Gagal menambah hari libur: " + err.message);
    } finally {
      setAddingEvent(false);
    }
  };

  const handleDeleteHoliday = async (holidayId: string) => {
    try {
      const updatedHolidays = holidays.filter(h => h.id !== holidayId);
      const updatedConfig = { ...(fullOvertimeConfig || {}), holidays: updatedHolidays };
      const { error } = await supabase.from("system_settings").update({ value: updatedConfig, updated_at: new Date().toISOString() }).eq("key", "overtime_policy");
      if (error) throw error;
      setHolidays(updatedHolidays);
      setFullOvertimeConfig(updatedConfig);
      toast.success("Hari libur berhasil dihapus");
      setSelectedDate(null);
    } catch (err: any) {
      toast.error("Gagal menghapus: " + err.message);
    }
  };

  const handleEditHoliday = async () => {
    if (!editingHoliday || !editHolidayName.trim()) return;
    try {
      const updatedHolidays = holidays.map(h => h.id === editingHoliday.id ? { ...h, name: editHolidayName.trim() } : h);
      const updatedConfig = { ...(fullOvertimeConfig || {}), holidays: updatedHolidays };
      const { error } = await supabase.from("system_settings").update({ value: updatedConfig, updated_at: new Date().toISOString() }).eq("key", "overtime_policy");
      if (error) throw error;
      setHolidays(updatedHolidays);
      setFullOvertimeConfig(updatedConfig);
      toast.success("Hari libur berhasil diperbarui");
      setEditingHoliday(null);
      setSelectedDate(null);
    } catch (err: any) {
      toast.error("Gagal mengubah: " + err.message);
    }
  };

  const handleDeleteEvent = async (eventId: string) => {
    try {
      const { error } = await supabase.from("company_events").delete().eq("id", eventId);
      if (error) throw error;
      toast.success("Event berhasil dihapus");
      setSelectedDate(null);
      fetchCompanyEvents();
    } catch (err: any) {
      toast.error("Gagal menghapus event: " + err.message);
    }
  };

  const handleEditEvent = async () => {
    if (!editingEvent || !editEventTitle.trim()) return;
    try {
      const { error } = await supabase.from("company_events").update({
        title: editEventTitle.trim(),
        description: editEventDescription.trim() || null,
        start_date: editEventStartDate,
        end_date: editEventEndDate,
        updated_at: new Date().toISOString(),
      }).eq("id", editingEvent.id);
      if (error) throw error;
      toast.success("Event berhasil diperbarui");
      setEditingEvent(null);
      setSelectedDate(null);
      fetchCompanyEvents();
    } catch (err: any) {
      toast.error("Gagal mengubah event: " + err.message);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <Calendar className="h-4 w-4" />
            Kalender Perusahaan
          </CardTitle>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setCurrentMonth(subMonths(currentMonth, 1))}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-sm font-medium min-w-[120px] text-center">
              {format(currentMonth, "MMMM yyyy", { locale: id })}
            </span>
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setCurrentMonth(addMonths(currentMonth, 1))}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <Tabs value={resolvedTab} onValueChange={handleTabChange} className="mt-2">
          <TabsList className="w-full">
            <TabsTrigger value="kalender" className="flex-1">Kalender</TabsTrigger>
            <TabsTrigger value="mobil" className="flex-1">
              <Car className="h-3.5 w-3.5 mr-1" /> Kendaraan
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </CardHeader>
      <CardContent className="pt-0">
      {resolvedTab === "kalender" && (
        <>
        {/* Day headers */}
        <div className="grid grid-cols-7 gap-0.5 mb-1">
          {dayNames.map(d => (
            <div key={d} className="text-center text-xs font-medium text-muted-foreground py-1">
              {d}
            </div>
          ))}
        </div>

        {/* Calendar grid */}
        <div className="grid grid-cols-7 gap-0.5">
          {Array.from({ length: paddingDays }).map((_, i) => (
            <div key={`pad-${i}`} className="aspect-square" />
          ))}

          {daysInMonth.map(date => {
            const dateStr = format(date, "yyyy-MM-dd");
            const holidayName = holidayMap.get(dateStr);
            const specialPeriod = getSpecialPeriodForDate(date);
            const weekend = isWeekend(date);
            const today = isToday(date);
            const leaveDays = leaveDaysMap.get(dateStr);
            const travelDays = travelDaysMap.get(dateStr);
            const companyEvents = companyEventsMap.get(dateStr);

            const hasEvent = !!holidayName || !!specialPeriod || !!leaveDays || !!travelDays || !!companyEvents;

            let bgClass = "bg-background hover:bg-accent/50";
            if (today) bgClass = "bg-primary/10 ring-1 ring-primary";
            else if (holidayName) bgClass = "bg-destructive/10";
            else if (companyEvents) bgClass = "bg-blue-500/10";
            else if (travelDays) bgClass = "bg-green-500/10";
            else if (leaveDays) bgClass = "bg-indigo-500/10";
            else if (specialPeriod) bgClass = "bg-chart-4/20";
            else if (weekend) bgClass = "bg-muted/50";

            const handleDateClick = () => {
              if (hasEvent) {
                setSelectedDate(date);
              } else if (isAdmin) {
                setAddEventDate(date);
                setAddMode("event");
                setNewEventTitle("");
                setNewEventEndDate(format(date, "yyyy-MM-dd"));
                setNewEventDescription("");
              }
            };

            const content = (
              <div
                onClick={handleDateClick}
                className={`aspect-square rounded-md flex flex-col items-center justify-center text-[10px] relative transition-colors p-0.5 ${bgClass} ${hasEvent || isAdmin ? "cursor-pointer" : "cursor-default"}`}
              >
                <span className={`font-medium text-xs ${weekend ? "text-destructive/70" : ""} ${holidayName ? "text-destructive" : ""} ${today ? "text-primary font-bold" : ""}`}>
                  {format(date, "d")}
                </span>
                {holidayName && (
                  <span className="text-[7px] leading-tight text-destructive/80 text-center line-clamp-2 mt-0.5 px-0.5">
                    {holidayName}
                  </span>
                )}
                {!holidayName && companyEvents && (
                  <span className="text-[7px] leading-tight text-blue-600 text-center line-clamp-2 mt-0.5 px-0.5">
                    {companyEvents[0].title}
                  </span>
                )}
                {!holidayName && !companyEvents && leaveDays && (
                  <span className="text-[7px] leading-tight text-indigo-600 text-center line-clamp-2 mt-0.5 px-0.5">
                    {leaveDays[0].label}
                  </span>
                )}
                {!holidayName && !companyEvents && !leaveDays && travelDays && (
                  <span className="text-[7px] leading-tight text-green-600 text-center line-clamp-2 mt-0.5 px-0.5">
                    Dinas: {travelDays[0].destination}
                  </span>
                )}
                {!holidayName && !companyEvents && !leaveDays && !travelDays && specialPeriod && (
                  <span className="text-[7px] leading-tight text-chart-4 text-center line-clamp-2 mt-0.5 px-0.5">
                    {specialPeriod.name}
                  </span>
                )}
                {!holidayName && (companyEvents || specialPeriod || leaveDays || travelDays) && (
                  <div className="flex gap-0.5 mt-0.5">
                    {companyEvents && companyEvents.length > 1 && <div className="h-1 w-1 rounded-full bg-blue-500" />}
                    {specialPeriod && companyEvents && <div className="h-1 w-1 rounded-full bg-chart-4" />}
                    {leaveDays && (companyEvents || specialPeriod) && <div className="h-1 w-1 rounded-full bg-indigo-500" />}
                    {travelDays && (companyEvents || leaveDays || specialPeriod) && <div className="h-1 w-1 rounded-full bg-green-500" />}
                  </div>
                )}
              </div>
            );

            if (hasEvent) {
              return (
                <Tooltip key={dateStr}>
                  <TooltipTrigger asChild>{content}</TooltipTrigger>
                  <TooltipContent side="top" className="max-w-[200px]">
                    <div className="space-y-1">
                      <p className="font-medium text-xs">{format(date, "d MMMM yyyy", { locale: id })}</p>
                      {holidayName && (
                        <div className="flex items-center gap-1 text-xs">
                          <Palmtree className="h-3 w-3 text-destructive" />
                          <span>{holidayName}</span>
                        </div>
                      )}
                      {specialPeriod && (
                        <div className="flex items-center gap-1 text-xs">
                          <Clock className="h-3 w-3 text-chart-4" />
                          <span>{specialPeriod.name}</span>
                          {specialPeriod.check_out_start && (
                            <span className="text-muted-foreground">
                              (Pulang: {specialPeriod.check_out_start})
                            </span>
                          )}
                        </div>
                      )}
                      {companyEvents && companyEvents.map((e, i) => (
                        <div key={`ce-${i}`} className="flex items-center gap-1 text-xs">
                          <CalendarDays className="h-3 w-3 text-blue-500" />
                          <span>{e.title}</span>
                          {e.description && <span className="text-muted-foreground">- {e.description}</span>}
                        </div>
                      ))}
                      {leaveDays && leaveDays.map((l, i) => (
                        <div key={i} className="flex items-center gap-1 text-xs">
                          <Briefcase className="h-3 w-3 text-indigo-500" />
                          <span>{l.label}</span>
                        </div>
                      ))}
                      {travelDays && travelDays.map((t, i) => (
                        <div key={`t-${i}`} className="flex items-center gap-1 text-xs">
                          <Plane className="h-3 w-3 text-green-500" />
                          <span>Dinas: {t.destination}</span>
                        </div>
                      ))}
                    </div>
                  </TooltipContent>
                </Tooltip>
              );
            }

            return <div key={dateStr}>{content}</div>;
          })}
        </div>

        {/* Legend */}
        <div className="flex flex-wrap gap-3 mt-3 pt-3 border-t">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <div className="h-2 w-2 rounded-full bg-destructive" />
            Hari Libur
          </div>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <div className="h-2 w-2 rounded-full bg-chart-4" />
            Jam Kerja Khusus
          </div>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <div className="h-2 w-2 rounded-full bg-blue-500" />
            Event Kantor
          </div>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <div className="h-2 w-2 rounded-full bg-indigo-500" />
            Cuti Saya
          </div>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <div className="h-2 w-2 rounded-full bg-green-500" />
            Dinas
          </div>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <div className="h-2 w-2 rounded-full bg-primary" />
            Hari Ini
          </div>
        </div>
        </>
      )}

      {resolvedTab === "mobil" && (
        <>
          {vehicles.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">Belum ada kendaraan aktif.</p>
          ) : (
            <>
              <div className="mb-3">
                <Select value={selectedVehicleId} onValueChange={setSelectedVehicleId}>
                  <SelectTrigger className="h-8 text-sm">
                    <SelectValue placeholder="Pilih kendaraan" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_VEHICLES_VALUE}>Semua kendaraan</SelectItem>
                    {vehicles.map((v) => (
                      <SelectItem key={v.id} value={v.id}>
                        {v.name} — {v.plate_number}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {selectedVehicleId === ALL_VEHICLES_VALUE ? (
                <div>
                  <div className="grid grid-cols-7 gap-1 mb-1">
                    {["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"].map((d) => (
                      <div key={`all-${d}`} className="text-center text-xs font-medium text-muted-foreground py-1">
                        {d}
                      </div>
                    ))}
                  </div>

                  {allVehiclesError && (
                    <p className="text-sm text-destructive bg-destructive/10 rounded-md p-2 mb-2">
                      Gagal memuat kalender semua kendaraan: {allVehiclesError}
                    </p>
                  )}

                  {loadingAllVehicles ? (
                    <p className="text-sm text-muted-foreground text-center py-6">Memuat kalender semua kendaraan...</p>
                  ) : (
                    <div className="grid grid-cols-7 gap-1">
                      {Array.from({ length: allVehiclesMondayOffset }).map((_, i) => (
                        <div key={`all-pad-${i}`} />
                      ))}
                      {daysInMonth.map((date) => {
                        const dateStr = format(date, "yyyy-MM-dd");
                        const info = allVehiclesDayInfo.get(dateStr);
                        const status = info?.aggregate ?? "lampau";
                        const colorClass = getVehicleDayColorClass(status);
                        const clickable = status !== "lampau";
                        return (
                          <div
                            key={`all-${dateStr}`}
                            onClick={() => clickable && setAllVehiclesSelectedDate(dateStr)}
                            className={`min-h-11 rounded-md border flex flex-col items-center justify-center text-xs p-1 transition-colors ${colorClass} ${clickable ? "cursor-pointer" : "cursor-default"} ${dateStr === todayDateStr ? "ring-2 ring-primary" : ""} ${allVehiclesSelectedDate === dateStr ? "ring-2 ring-foreground" : ""}`}
                          >
                            <span className="font-medium">{format(date, "d")}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-3 mt-3 pt-3 border-t">
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <div className="h-2 w-2 rounded-full bg-green-500" /> Ada yang kosong
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <div className="h-2 w-2 rounded-full bg-amber-500" /> Ada yang menunggu
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <div className="h-2 w-2 rounded-full bg-red-500" /> Semua terpakai
                    </div>
                  </div>

                  {allVehiclesSelectedDate && (
                    <div className="mt-4 pt-3 border-t space-y-2">
                      <p className="text-sm font-medium">
                        {format(new Date(`${allVehiclesSelectedDate}T00:00:00`), "EEEE, d MMMM yyyy", { locale: id })}
                      </p>
                      {(allVehiclesDayInfo.get(allVehiclesSelectedDate)?.perVehicle || []).map(({ vehicle, status, rows }) => (
                        <div key={vehicle.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 text-sm">
                          <div className="min-w-0">
                            <p className="font-medium truncate">{vehicle.name} — {vehicle.plate_number}</p>
                            {rows[0] && (
                              <p className="text-xs text-muted-foreground truncate">
                                {rows[0].status === "blokir_servis" ? `Blokir servis: ${rows[0].purpose}` : `${rows[0].borrower_name} — ${rows[0].purpose}`}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Badge variant="outline" className="capitalize">{status === "kosong" ? "Kosong" : status === "menunggu" ? "Menunggu" : status === "blokir" ? "Blokir servis" : "Terpakai"}</Badge>
                            {rows.some((r) => r.status !== "blokir_servis") && (
                              <Button size="sm" variant="outline" onClick={() => {
                                const row = rows.find((r) => r.status !== "blokir_servis");
                                if (row) setVehicleDetailRow(row);
                              }}>Detail</Button>
                            )}
                            {isVehicleManager && status !== "kosong" && status !== "lampau" && (
                              <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => navigate("/dashboard/vehicles")}>
                                <ExternalLink className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <VehicleMonthCalendar
                  vehicleId={selectedVehicleId}
                  month={currentMonth}
                  onMonthChange={setCurrentMonth}
                  onSelectFree={(dateStr) => setBookingSheetDate(new Date(`${dateStr}T00:00:00`))}
                  onSelectBusy={setVehicleDetailRow}
                  refreshKey={vehicleRefreshKey}
                  markerDates={vehicleMarkerDates}
                />
              )}
            </>
          )}
        </>
      )}
      </CardContent>

      {/* Detail Dialog */}
      <Dialog open={!!selectedDate} onOpenChange={(open) => !open && setSelectedDate(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4" />
              {selectedDate && format(selectedDate, "EEEE, d MMMM yyyy", { locale: id })}
            </DialogTitle>
          </DialogHeader>
          {selectedDate && (() => {
            const dateStr = format(selectedDate, "yyyy-MM-dd");
            const holidayName = holidayMap.get(dateStr);
            const holidayObj = holidays.find(h => h.date === dateStr);
            const specialPeriod = getSpecialPeriodForDate(selectedDate);
            const leaveDays = leaveDaysMap.get(dateStr);
            const travelDays = travelDaysMap.get(dateStr);
            const companyEvents = companyEventsMap.get(dateStr);

            return (
              <div className="space-y-3">
                {holidayName && (
                  <div className="flex items-start gap-3 p-3 rounded-lg bg-destructive/10">
                    <Palmtree className="h-5 w-5 text-destructive mt-0.5 shrink-0" />
                    <div className="flex-1">
                      <p className="font-medium text-sm">Hari Libur</p>
                      <p className="text-sm text-muted-foreground">{holidayName}</p>
                    </div>
                    {isAdmin && holidayObj && (
                      <div className="flex gap-1 shrink-0">
                        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => {
                          setEditingHoliday(holidayObj);
                          setEditHolidayName(holidayObj.name);
                          setSelectedDate(null);
                        }}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => handleDeleteHoliday(holidayObj.id)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>
                )}
                {specialPeriod && (
                  <div className="flex items-start gap-3 p-3 rounded-lg bg-chart-4/10">
                    <Clock className="h-5 w-5 text-chart-4 mt-0.5 shrink-0" />
                    <div>
                      <p className="font-medium text-sm">Jam Kerja Khusus</p>
                      <p className="text-sm text-muted-foreground">{specialPeriod.name}</p>
                      {specialPeriod.check_in_end && (
                        <p className="text-xs text-muted-foreground">Masuk: s.d. {specialPeriod.check_in_end}</p>
                      )}
                      {specialPeriod.check_out_start && (
                        <p className="text-xs text-muted-foreground">Pulang: mulai {specialPeriod.check_out_start}</p>
                      )}
                    </div>
                  </div>
                )}
                {companyEvents && companyEvents.map((e, i) => (
                  <div key={`ce-${i}`} className="flex items-start gap-3 p-3 rounded-lg bg-blue-500/10">
                    <CalendarDays className="h-5 w-5 text-blue-500 mt-0.5 shrink-0" />
                    <div className="flex-1">
                      <p className="font-medium text-sm">Event Kantor</p>
                      <p className="text-sm text-foreground">{e.title}</p>
                      {e.description && <p className="text-xs text-muted-foreground mt-1">{e.description}</p>}
                    </div>
                    {isAdmin && (
                      <div className="flex gap-1 shrink-0">
                        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => {
                          setEditingEvent(e);
                          setEditEventTitle(e.title);
                          setEditEventDescription(e.description || "");
                          setEditEventStartDate(e.start_date);
                          setEditEventEndDate(e.end_date);
                          setSelectedDate(null);
                        }}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => handleDeleteEvent(e.id)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
                {leaveDays && leaveDays.map((l, i) => (
                  <div key={`l-${i}`} className="flex items-start gap-3 p-3 rounded-lg bg-indigo-500/10">
                    <Briefcase className="h-5 w-5 text-indigo-500 mt-0.5 shrink-0" />
                    <div className="flex-1">
                      <p className="font-medium text-sm">Cuti / Izin</p>
                      <p className="text-sm text-muted-foreground">{l.label}</p>
                      {l.delegate_name && (
                        <div className="mt-2 pt-2 border-t border-indigo-500/20 space-y-0.5">
                          <p className="text-xs text-muted-foreground">Tugas didelegasikan ke:</p>
                          <p className="text-xs font-medium">
                            {l.delegate_name}
                            {l.delegate_jabatan ? ` - ${l.delegate_jabatan}` : ""}
                          </p>
                          {l.delegation_notes && (
                            <p className="text-xs text-muted-foreground italic mt-1 whitespace-pre-wrap">
                              "{l.delegation_notes}"
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                {travelDays && travelDays.map((t, i) => (
                  <div key={`t-${i}`} className="flex items-start gap-3 p-3 rounded-lg bg-green-500/10">
                    <Plane className="h-5 w-5 text-green-500 mt-0.5 shrink-0" />
                    <div>
                      <p className="font-medium text-sm">Perjalanan Dinas</p>
                      <p className="text-sm text-foreground">{t.destination}</p>
                      <p className="text-xs text-muted-foreground mt-1">{t.purpose}</p>
                    </div>
                  </div>
                ))}
                {!holidayName && !specialPeriod && !companyEvents && !leaveDays && !travelDays && (
                  <p className="text-sm text-muted-foreground text-center py-4">Tidak ada event pada tanggal ini.</p>
                )}

                {/* Admin quick add buttons */}
                {isAdmin && (
                  <div className="flex gap-2 pt-2 border-t">
                    <Button variant="outline" size="sm" className="flex-1" onClick={() => {
                      setAddEventDate(selectedDate);
                      setAddMode("holiday");
                      setNewEventTitle("");
                      setSelectedDate(null);
                    }}>
                      <Palmtree className="h-3.5 w-3.5 mr-1" />
                      Tambah Libur
                    </Button>
                    <Button variant="outline" size="sm" className="flex-1" onClick={() => {
                      setAddEventDate(selectedDate);
                      setAddMode("event");
                      setNewEventTitle("");
                      setNewEventEndDate(format(selectedDate, "yyyy-MM-dd"));
                      setNewEventDescription("");
                      setSelectedDate(null);
                    }}>
                      <CalendarDays className="h-3.5 w-3.5 mr-1" />
                      Tambah Event
                    </Button>
                  </div>
                )}
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Add Event/Holiday Dialog (Admin only) */}
      <Dialog open={!!addEventDate} onOpenChange={(open) => !open && setAddEventDate(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Plus className="h-4 w-4" />
              {addMode === "holiday" ? "Tambah Hari Libur" : "Tambah Event Kantor"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {addEventDate && format(addEventDate, "EEEE, d MMMM yyyy", { locale: id })}
            </p>

            {/* Mode tabs */}
            <div className="flex gap-2">
              <Button variant={addMode === "event" ? "default" : "outline"} size="sm" onClick={() => setAddMode("event")} className="flex-1">
                <CalendarDays className="h-3.5 w-3.5 mr-1" />
                Event Kantor
              </Button>
              <Button variant={addMode === "holiday" ? "default" : "outline"} size="sm" onClick={() => setAddMode("holiday")} className="flex-1">
                <Palmtree className="h-3.5 w-3.5 mr-1" />
                Hari Libur
              </Button>
            </div>

            <div className="space-y-2">
              <Label>{addMode === "holiday" ? "Nama Hari Libur *" : "Judul Event *"}</Label>
              <Input
                placeholder={addMode === "holiday" ? "Contoh: Hari Raya Idul Fitri" : "Contoh: Rapat Bulanan"}
                value={newEventTitle}
                onChange={(e) => setNewEventTitle(e.target.value)}
              />
            </div>

            {addMode === "event" && (
              <>
                <div className="space-y-2">
                  <Label>Tanggal Selesai</Label>
                  <Input
                    type="date"
                    value={newEventEndDate}
                    onChange={(e) => setNewEventEndDate(e.target.value)}
                    min={addEventDate ? format(addEventDate, "yyyy-MM-dd") : undefined}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Deskripsi (opsional)</Label>
                  <Textarea
                    placeholder="Deskripsi event..."
                    value={newEventDescription}
                    onChange={(e) => setNewEventDescription(e.target.value)}
                    rows={3}
                  />
                </div>
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddEventDate(null)}>Batal</Button>
            <Button onClick={addMode === "holiday" ? handleAddHoliday : handleAddEvent} disabled={!newEventTitle.trim() || addingEvent}>
              {addingEvent ? "Menyimpan..." : "Simpan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Holiday Dialog */}
      <Dialog open={!!editingHoliday} onOpenChange={(open) => !open && setEditingHoliday(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="h-4 w-4" />
              Edit Hari Libur
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {editingHoliday && (
              <p className="text-sm text-muted-foreground">{editingHoliday.date}</p>
            )}
            <div className="space-y-2">
              <Label>Nama Hari Libur</Label>
              <Input value={editHolidayName} onChange={(e) => setEditHolidayName(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingHoliday(null)}>Batal</Button>
            <Button onClick={handleEditHoliday} disabled={!editHolidayName.trim()}>Simpan</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Event Dialog */}
      <Dialog open={!!editingEvent} onOpenChange={(open) => !open && setEditingEvent(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="h-4 w-4" />
              Edit Event Kantor
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Judul Event</Label>
              <Input value={editEventTitle} onChange={(e) => setEditEventTitle(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Tanggal Mulai</Label>
                <Input type="date" value={editEventStartDate} onChange={(e) => setEditEventStartDate(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Tanggal Selesai</Label>
                <Input type="date" value={editEventEndDate} onChange={(e) => setEditEventEndDate(e.target.value)} min={editEventStartDate} />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Deskripsi (opsional)</Label>
              <Textarea value={editEventDescription} onChange={(e) => setEditEventDescription(e.target.value)} rows={3} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingEvent(null)}>Batal</Button>
            <Button onClick={handleEditEvent} disabled={!editEventTitle.trim()}>Simpan</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sheet pengajuan peminjaman mobil (tab Mobil, klik sel kosong) */}
      <Sheet open={!!bookingSheetDate} onOpenChange={(open) => !open && setBookingSheetDate(null)}>
        <SheetContent side="bottom" className="max-h-[90vh] overflow-y-auto">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <Car className="h-4 w-4" />
              {bookingSheetDate && format(bookingSheetDate, "EEEE, d MMMM yyyy", { locale: id })}
            </SheetTitle>
          </SheetHeader>
          {bookingSheetDate && (() => {
            const dateStr = format(bookingSheetDate, "yyyy-MM-dd");
            const isHolidayOrWeekend = !!holidayMap.get(dateStr) || isWeekend(bookingSheetDate);
            return (
              <div className="mt-4">
                <VehicleRequestForm
                  vehicles={vehicles}
                  vehicleId={selectedVehicleId}
                  defaultStartDate={dateStr}
                  defaultEndDate={dateStr}
                  warning={isHolidayOrWeekend ? "Hari libur, pengajuan tetap perlu persetujuan GA." : undefined}
                  onSuccess={() => {
                    setBookingSheetDate(null);
                    setVehicleRefreshKey((k) => k + 1);
                    window.dispatchEvent(new Event("vehicle-booking-changed"));
                  }}
                  onError={() => setVehicleRefreshKey((k) => k + 1)}
                  onCancel={() => setBookingSheetDate(null)}
                />
              </div>
            );
          })()}
        </SheetContent>
      </Sheet>

      {/* Dialog detail pemakai (tab Mobil, klik sel kuning/merah) */}
      <Dialog open={!!vehicleDetailRow} onOpenChange={(open) => !open && setVehicleDetailRow(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Car className="h-4 w-4" />
              {vehicleDetailRow && `${format(new Date(`${vehicleDetailRow.start_date}T00:00:00`), "d MMM")} - ${format(new Date(`${vehicleDetailRow.end_date}T00:00:00`), "d MMM yyyy", { locale: id })}`}
            </DialogTitle>
          </DialogHeader>
          {vehicleDetailRow && (
            <div className="flex items-start gap-3 p-3 rounded-lg bg-muted/40">
              <User2 className="h-5 w-5 text-muted-foreground mt-0.5 shrink-0" />
              <div className="flex-1 space-y-0.5">
                {vehicleDetailRow.status === "blokir_servis" ? (
                  <>
                    <p className="font-medium text-sm">Blokir Servis</p>
                    <p className="text-sm text-muted-foreground">{vehicleDetailRow.purpose}</p>
                  </>
                ) : (
                  <>
                    <p className="font-medium text-sm">
                      {vehicleDetailRow.borrower_name}
                      {vehicleDetailRow.departemen ? ` · ${vehicleDetailRow.departemen}` : ""}
                    </p>
                    {vehicleDetailRow.start_time && vehicleDetailRow.end_time && (
                      <p className="text-xs text-muted-foreground">
                        {vehicleDetailRow.start_time.slice(0, 5)}-{vehicleDetailRow.end_time.slice(0, 5)}
                      </p>
                    )}
                    <p className="text-sm text-muted-foreground">{vehicleDetailRow.purpose}</p>
                    <Badge variant="outline" className="capitalize mt-1">
                      {vehicleDetailRow.status.replace(/_/g, " ")}
                    </Badge>
                  </>
                )}
              </div>
            </div>
          )}
          {vehicleDetailRow && vehicleDetailRow.status !== "blokir_servis" && (
            <VehicleOwnBookingAction bookingId={vehicleDetailRow.booking_id} />
          )}
          {vehicleDetailRow && isVehicleManager && (
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => {
                setVehicleDetailRow(null);
                navigate("/dashboard/vehicles");
              }}
            >
              <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
              Buka di Kelola Kendaraan
            </Button>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
};

export default CompanyCalendar;
