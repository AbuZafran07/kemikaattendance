import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ChevronLeft, ChevronRight, AlertCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { expandBookingDays, getVehicleDayStatus, getVehicleDayColorClass, isVehicleDayBookable } from "@/lib/vehicleBooking";
import { format, startOfMonth, endOfMonth, eachDayOfInterval, addMonths, subMonths, isToday } from "date-fns";
import { id } from "date-fns/locale";

export interface VehicleCalendarRow {
  booking_id: string;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  borrower_name: string | null;
  departemen: string | null;
  purpose: string;
  status: string;
}

interface VehicleMonthCalendarProps {
  vehicleId: string;
  month: Date;
  onMonthChange: (month: Date) => void;
  onSelectFree: (date: string) => void;
  onSelectBusy: (row: VehicleCalendarRow) => void;
  /** Naikkan nilai ini untuk memaksa kalender memuat ulang (mis. setelah submit pengajuan). */
  refreshKey?: number;
  /** Tanggal yang mendapat titik kecil abu (libur/event kantor dst) — tidak memengaruhi warna sel. */
  markerDates?: Set<string>;
}

const DAY_NAMES = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

/**
 * Kalender bulanan ketersediaan satu mobil (RPC vehicle_calendar), dipakai bersama oleh
 * /employee/vehicles dan tab "Mobil" pada Kalender Perusahaan. Hijau=kosong (bisa diklik
 * untuk mengajukan), kuning=menunggu, merah=terpakai/diblokir servis, abu=tanggal lampau.
 */
export const VehicleMonthCalendar = ({
  vehicleId,
  month,
  onMonthChange,
  onSelectFree,
  onSelectBusy,
  refreshKey,
  markerDates,
}: VehicleMonthCalendarProps) => {
  const [rows, setRows] = useState<VehicleCalendarRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const monthStart = startOfMonth(month);
  const monthEnd = endOfMonth(month);
  const daysInMonth = eachDayOfInterval({ start: monthStart, end: monthEnd });
  const mondayOffset = (monthStart.getDay() + 6) % 7;
  const todayStr = format(new Date(), "yyyy-MM-dd");

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchCalendar = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!vehicleId) return;
      if (!opts?.silent) setLoading(true);
      setError(null);
      const from = format(monthStart, "yyyy-MM-dd");
      const to = format(monthEnd, "yyyy-MM-dd");
      const { data, error: rpcError } = await supabase.rpc("vehicle_calendar" as any, {
        p_vehicle_id: vehicleId,
        p_from: from,
        p_to: to,
      });
      if (!mountedRef.current) return;
      if (rpcError) {
        setError(rpcError.message);
        setRows([]);
      } else {
        setRows((data as VehicleCalendarRow[]) || []);
      }
      setLoading(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [vehicleId, monthStart.getTime(), monthEnd.getTime()]
  );

  useEffect(() => {
    fetchCalendar();
  }, [fetchCalendar, refreshKey]);

  // Muat ulang otomatis tiap 60 detik dan saat jendela difokuskan kembali, supaya admin/GA
  // yang membuka tab ini lama tetap melihat data terbaru tanpa perlu refresh manual. Pakai
  // mode silent (tanpa "Memuat kalender...") agar tidak mengganggu tampilan yang sudah ada.
  useEffect(() => {
    const interval = setInterval(() => fetchCalendar({ silent: true }), 60000);
    const handleFocus = () => fetchCalendar({ silent: true });
    window.addEventListener("focus", handleFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", handleFocus);
    };
  }, [fetchCalendar]);

  const rowsByDate = useMemo(() => {
    const map = new Map<string, VehicleCalendarRow[]>();
    rows.forEach((row) => {
      expandBookingDays(row.start_date, row.end_date).forEach((d) => {
        const existing = map.get(d) || [];
        existing.push(row);
        map.set(d, existing);
      });
    });
    return map;
  }, [rows]);

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => onMonthChange(subMonths(month, 1))}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <span className="text-sm font-medium capitalize">{format(month, "MMMM yyyy", { locale: id })}</span>
        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => onMonthChange(addMonths(month, 1))}>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>

      {error && (
        <div className="flex items-center gap-2 text-sm text-destructive bg-destructive/10 rounded-md p-2 mb-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>Gagal memuat kalender: {error}</span>
        </div>
      )}

      <div className="grid grid-cols-7 gap-1 mb-1">
        {DAY_NAMES.map((d) => (
          <div key={d} className="text-center text-xs font-medium text-muted-foreground py-1">
            {d}
          </div>
        ))}
      </div>

      {loading ? (
        <p className="text-sm text-muted-foreground text-center py-6">Memuat kalender...</p>
      ) : (
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: mondayOffset }).map((_, i) => (
            <div key={`pad-${i}`} />
          ))}
          {daysInMonth.map((date) => {
            const dateStr = format(date, "yyyy-MM-dd");
            const rowsOnDate = rowsByDate.get(dateStr) || [];
            const status = getVehicleDayStatus(dateStr, todayStr, rowsOnDate.map((r) => r.status));
            const colorClass = getVehicleDayColorClass(status);
            const bookable = isVehicleDayBookable(status);
            const clickable = bookable || (status !== "lampau" && rowsOnDate.length > 0);
            const marker = markerDates?.has(dateStr);

            const handleClick = () => {
              if (bookable) onSelectFree(dateStr);
              else if (clickable) onSelectBusy(rowsOnDate[0]);
            };

            const cell = (
              <div
                onClick={handleClick}
                className={`min-h-11 rounded-md border flex flex-col items-center justify-center text-xs relative p-1 transition-colors ${colorClass} ${clickable ? "cursor-pointer" : "cursor-default"} ${isToday(date) ? "ring-2 ring-primary" : ""}`}
              >
                <span className="font-medium">{format(date, "d")}</span>
                {marker && <div className="h-1 w-1 rounded-full bg-muted-foreground/60 mt-0.5" />}
              </div>
            );

            if (rowsOnDate.length === 0) return <div key={dateStr}>{cell}</div>;

            return (
              <Tooltip key={dateStr}>
                <TooltipTrigger asChild>{cell}</TooltipTrigger>
                <TooltipContent side="top" className="max-w-[200px]">
                  <div className="space-y-1">
                    <p className="font-medium text-xs">{format(date, "d MMMM yyyy", { locale: id })}</p>
                    {rowsOnDate.map((r, i) => (
                      <p key={i} className="text-xs">
                        {r.status === "blokir_servis" ? `Blokir servis: ${r.purpose}` : `${r.borrower_name} — ${r.purpose}`}
                      </p>
                    ))}
                  </div>
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap gap-3 mt-3 pt-3 border-t">
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <div className="h-2 w-2 rounded-full bg-green-500" /> Kosong
        </div>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <div className="h-2 w-2 rounded-full bg-amber-500" /> Menunggu
        </div>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <div className="h-2 w-2 rounded-full bg-red-500" /> Terpakai/Diblokir
        </div>
      </div>
    </div>
  );
};

export default VehicleMonthCalendar;
