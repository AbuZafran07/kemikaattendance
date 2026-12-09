import { useEffect, useState } from 'react';
import { addMonths, startOfMonth, endOfMonth, format, eachDayOfInterval } from 'date-fns';
import { id, enUS } from 'date-fns/locale';
import { useTranslation } from 'react-i18next';
import '@/i18n/vehicle';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { CalendarRow, getVehicleDayStatus, vehicleTodayWib } from '@/lib/vehicleBooking';
import { cn } from '@/lib/utils';
interface Props {
  vehicleId: string; month: Date; onMonthChange: (month: Date) => void;
  onSelectFree: (date: string) => void; onSelectBusy: (row: CalendarRow) => void;
  refreshKey?: number; markedDates?: Set<string>;
}
const dayClasses = { free: 'vehicle-day-free', pending: 'vehicle-day-pending', busy: 'vehicle-day-busy', past: 'vehicle-day-past' };
export default function VehicleMonthCalendar({ vehicleId, month, onMonthChange, onSelectFree, onSelectBusy, refreshKey, markedDates }: Props) {
  const { t, i18n } = useTranslation('vehicle');
  const [rows, setRows] = useState<CalendarRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const from = format(startOfMonth(month), 'yyyy-MM-dd'), to = format(endOfMonth(month), 'yyyy-MM-dd');
  useEffect(() => {
    let current = true;
    setLoading(true); setError(''); setRows([]);
    if (!vehicleId) { setLoading(false); return; }
    Promise.resolve(supabase.rpc('vehicle_calendar' as any, { p_vehicle_id: vehicleId, p_from: from, p_to: to })).then(({ data, error }) => {
      if (!current) return;
      if (error) setError(error.message);
      else setRows((data ?? []) as unknown as CalendarRow[]);
      setLoading(false);
    }).catch(() => { if (current) { setError(t('loadFailed')); setLoading(false); } });
    return () => { current = false; };
  }, [vehicleId, from, to, refreshKey, retry, t]);
  const days = eachDayOfInterval({ start: startOfMonth(month), end: endOfMonth(month) });
  const padding = (startOfMonth(month).getDay() + 6) % 7;
  const today = vehicleTodayWib();
  const weekdays = t('weekdays', { returnObjects: true }) as string[];
  return <div className="space-y-3 min-w-0" aria-label={t('title')}>
    <div className="flex items-center justify-between gap-2">
      <Button variant="ghost" size="icon" aria-label={t('previous')} title={t('previous')} onClick={() => onMonthChange(addMonths(month, -1))}><ChevronLeft className="h-4 w-4" /></Button>
      <h3 className="font-semibold text-base capitalize">{format(month, 'MMMM yyyy', { locale: i18n.language.startsWith('en') ? enUS : id })}</h3>
      <Button variant="ghost" size="icon" aria-label={t('next')} title={t('next')} onClick={() => onMonthChange(addMonths(month, 1))}><ChevronRight className="h-4 w-4" /></Button>
    </div>
    {error && <div role="alert" className="text-sm text-destructive break-words">{t('loadFailed')}: {error}<Button size="sm" variant="outline" className="ml-2" onClick={() => setRetry(x => x + 1)}>{t('retry')}</Button></div>}
    <div className="grid grid-cols-7 gap-1" aria-busy={loading}>
      {weekdays.map(day => <div key={day} className="text-center text-xs text-muted-foreground py-1">{day}</div>)}
      {Array.from({ length: padding }, (_, i) => <div key={`pad-${i}`} />)}
      {days.map(day => {
        const date = format(day, 'yyyy-MM-dd');
        const state = getVehicleDayStatus(date, rows, today);
        return <Button key={date} variant="outline" disabled={loading || !!error || state.status === 'past' || !vehicleId}
          aria-label={`${date} — ${t(state.status)}`} aria-current={date === today ? 'date' : undefined}
          className={cn('relative h-12 min-h-11 w-full min-w-0 p-0 rounded-md text-sm border disabled:opacity-100', dayClasses[state.status], date === today && 'ring-2 ring-primary ring-offset-1 ring-offset-card')}
          onClick={() => state.row ? onSelectBusy(state.row) : onSelectFree(date)}>
          {day.getDate()}{markedDates?.has(date) && <span className="absolute bottom-1 h-1 w-1 rounded-full bg-muted-foreground" />}
        </Button>;
      })}
    </div>
    {loading && <p role="status" className="flex gap-2 items-center text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t('loading')}</p>}
    <div className="flex flex-wrap gap-x-3 gap-y-2 text-xs pt-2 border-t">{(['free', 'pending', 'busy'] as const).map(status => <span key={status} className="flex items-center gap-1.5"><span className={cn('h-3 w-3 rounded-sm border', dayClasses[status])} />{t(status)}</span>)}</div>
  </div>;
}
