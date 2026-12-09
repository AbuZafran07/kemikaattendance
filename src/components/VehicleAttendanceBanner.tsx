import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import '@/i18n/vehicle';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { vehicleTodayWib } from '@/lib/vehicleBooking';
interface BlockStatus { blocked: boolean; warn: boolean; booking_id: string | null; days_overdue: number }
export default function VehicleAttendanceBanner() {
  const { user } = useAuth(); const { t } = useTranslation('vehicle'); const navigate = useNavigate();
  const [status, setStatus] = useState<BlockStatus | null>(null), [error, setError] = useState('');
  useEffect(() => {
    if (!user?.id) return;
    let current = true;
    const fetch = async () => {
      const { data, error } = await supabase.rpc('vehicle_attendance_block_status' as any, { p_user: user.id, p_date: vehicleTodayWib() });
      if (!current) return;
      // The SQL is intentionally pending human application. No client-side enforcement.
      if (error?.code === 'PGRST202') { setStatus(null); setError(''); return; }
      setError(error?.message ?? ''); setStatus(error ? null : data as unknown as BlockStatus);
    };
    void fetch(); const interval = window.setInterval(fetch, 60000);
    window.addEventListener('focus', fetch);
    return () => { current = false; clearInterval(interval); window.removeEventListener('focus', fetch); };
  }, [user?.id]);
  if (error) return <p role="alert" className="text-sm text-destructive break-words">{error}</p>;
  if (!status || (!status.warn && !status.blocked)) return null;
  return <div role="alert" className={`${status.blocked ? 'vehicle-day-busy' : 'vehicle-holiday-note'} border rounded-lg p-4 space-y-3`}><p className="text-sm font-medium">{t(status.blocked ? 'blocked' : 'warning')}</p><Button size="sm" variant="outline" onClick={() => { if (status.booking_id) navigate(`/employee/vehicles/${status.booking_id}`); }}>{t('return')}</Button></div>;
}
