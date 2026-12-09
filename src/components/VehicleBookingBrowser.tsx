import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import '@/i18n/vehicle';
import { format } from 'date-fns';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import VehicleMonthCalendar from '@/components/VehicleMonthCalendar';
import VehicleRequestForm from '@/components/VehicleRequestForm';
import { CalendarRow, vehicleTodayWib } from '@/lib/vehicleBooking';
interface Vehicle { id: string; name: string; plate_number: string }
interface Props { month?: Date; onMonthChange?: (date: Date) => void; markedDates?: Set<string>; holidayDates?: Set<string> }
export default function VehicleBookingBrowser({ month: externalMonth, onMonthChange, markedDates, holidayDates }: Props) {
  const { t } = useTranslation('vehicle'); const { toast } = useToast();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]), [vehicle, setVehicle] = useState('');
  const [month, setMonth] = useState(() => new Date(`${vehicleTodayWib()}T12:00:00`));
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [retry, setRetry] = useState(0);
  const [date, setDate] = useState<string | null>(null), [detail, setDetail] = useState<CalendarRow | null>(null), [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let current = true; setLoading(true); setError('');
    Promise.resolve(supabase.from('vehicles' as any).select('id,name,plate_number').eq('is_active', true).order('name')).then(({ data, error }) => {
      if (!current) return;
      if (error) setError(error.message);
      else { const rows = (data ?? []) as unknown as Vehicle[]; setVehicles(rows); setVehicle(rows[0]?.id ?? ''); }
      setLoading(false);
    }).catch(() => { if (current) { setError(t('loadFailed')); setLoading(false); } });
    return () => { current = false; };
  }, [retry, t]);
  const holiday = date ? holidayDates?.has(date) || [0, 6].includes(new Date(`${date}T12:00:00`).getDay()) : false;
  return <div className="space-y-4 min-w-0">
    {loading ? <p role="status" className="text-sm text-muted-foreground">{t('loading')}</p> : error ? <p role="alert" className="text-destructive text-sm break-words">{t('loadFailed')}: {error}<Button variant="outline" size="sm" onClick={() => setRetry(x => x + 1)}>{t('retry')}</Button></p> : vehicles.length === 0 ? <p className="text-sm text-muted-foreground">{t('empty')}</p> : <>
      <div className="space-y-1.5"><Label>{t('cars')}</Label><Select value={vehicle} onValueChange={setVehicle}><SelectTrigger aria-label={t('select')}><SelectValue placeholder={t('select')} /></SelectTrigger><SelectContent>{vehicles.map(v => <SelectItem key={v.id} value={v.id}>{v.name} — {v.plate_number}</SelectItem>)}</SelectContent></Select></div>
      <VehicleMonthCalendar vehicleId={vehicle} month={externalMonth ?? month} onMonthChange={onMonthChange ?? setMonth} onSelectFree={setDate} onSelectBusy={setDetail} refreshKey={refresh} markedDates={markedDates} />
    </>}
    <Sheet open={!!date} onOpenChange={open => { if (!open) setDate(null); }}><SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto max-w-lg mx-auto rounded-t-lg pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <SheetHeader className="mb-4 text-left"><SheetTitle>{t('request')}</SheetTitle><SheetDescription>{vehicles.find(v => v.id === vehicle)?.name}</SheetDescription></SheetHeader>
      {date && <VehicleRequestForm key={`${vehicle}-${date}`} vehicleId={vehicle} startDate={date} holiday={holiday} onSuccess={() => { setDate(null); setRefresh(x => x + 1); toast({ title: t('sent'), description: t('waiting') }); }} />}
    </SheetContent></Sheet>
    <Dialog open={!!detail} onOpenChange={open => { if (!open) setDetail(null); }}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>{t('detail')}</DialogTitle><DialogDescription>{vehicles.find(v => v.id === vehicle)?.name}</DialogDescription></DialogHeader>{detail && <dl className="space-y-3 text-sm break-words">
      <div><dt className="text-muted-foreground">{t('borrower')}</dt><dd>{detail.status === 'blokir_servis' ? t('service') : detail.borrower_name ?? '—'}</dd></div>
      <div><dt className="text-muted-foreground">{t('department')}</dt><dd>{detail.departemen ?? '—'}</dd></div>
      <div><dt className="text-muted-foreground">{t('start')} / {t('end')}</dt><dd>{detail.start_date} — {detail.end_date}<br />{detail.start_time?.slice(0, 5)} — {detail.end_time?.slice(0, 5)}</dd></div>
      <div><dt className="text-muted-foreground">{t('purpose')}</dt><dd>{detail.purpose}</dd></div><div><dt className="text-muted-foreground">{t('status')}</dt><dd>{detail.status.replaceAll('_', ' ')}</dd></div>
    </dl>}</DialogContent></Dialog>
  </div>;
}
