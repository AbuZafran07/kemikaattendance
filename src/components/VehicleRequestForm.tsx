import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import '@/i18n/vehicle';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { describeVehicleRpcError, validateVehicleRequest, vehicleErrorMessage } from '@/lib/vehicleBooking';
interface Props { vehicleId: string; startDate: string; holiday?: boolean; onSuccess: () => void }
export default function VehicleRequestForm({ vehicleId, startDate, holiday, onSuccess }: Props) {
  const { t } = useTranslation('vehicle');
  const [end, setEnd] = useState(startDate), [startTime, setStartTime] = useState('08:00'), [endTime, setEndTime] = useState('17:00');
  const [purpose, setPurpose] = useState(''), [passengers, setPassengers] = useState(1), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [validation, setValidation] = useState<string | null>(null);
  return <form className="space-y-4" onSubmit={async event => {
    event.preventDefault();
    const invalid = validateVehicleRequest(startDate, end, purpose, passengers);
    setValidation(invalid); if (invalid) return;
    setBusy(true); setError('');
    try {
      const { error } = await supabase.rpc('vehicle_request_booking' as any, { p_vehicle_id: vehicleId, p_start_date: startDate, p_end_date: end, p_start_time: startTime, p_end_time: endTime, p_purpose: purpose.trim(), p_passengers: passengers });
      if (error) throw error;
      onSuccess();
    } catch (error) { setError(describeVehicleRpcError(vehicleErrorMessage(error))); }
    finally { setBusy(false); }
  }}>
    {holiday && <p className="vehicle-holiday-note rounded-md p-3 text-sm">{t('holiday')}</p>}
    <div className="grid grid-cols-2 gap-3">
      <div className="space-y-1.5"><Label htmlFor="vehicle-start">{t('start')}</Label><Input id="vehicle-start" type="date" value={startDate} readOnly /></div>
      <div className="space-y-1.5"><Label htmlFor="vehicle-end">{t('end')}</Label><Input id="vehicle-end" type="date" min={startDate} value={end} onChange={e => setEnd(e.target.value)} required /></div>
      <div className="space-y-1.5"><Label htmlFor="vehicle-start-time">{t('startTime')}</Label><Input id="vehicle-start-time" type="time" value={startTime} onChange={e => setStartTime(e.target.value)} required /></div>
      <div className="space-y-1.5"><Label htmlFor="vehicle-end-time">{t('endTime')}</Label><Input id="vehicle-end-time" type="time" value={endTime} onChange={e => setEndTime(e.target.value)} required /></div>
    </div>
    <div className="space-y-1.5"><Label htmlFor="vehicle-passengers">{t('passengers')}</Label><Input id="vehicle-passengers" type="number" min={1} step={1} value={passengers} onChange={e => setPassengers(Number(e.target.value))} required /></div>
    <div className="space-y-1.5"><Label htmlFor="vehicle-purpose">{t('purpose')}</Label><Textarea id="vehicle-purpose" value={purpose} onChange={e => setPurpose(e.target.value)} rows={3} aria-invalid={validation === 'minPurpose'} />{validation === 'minPurpose' && <p role="alert" className="text-destructive text-sm">{t('minPurpose')}</p>}</div>
    {validation && validation !== 'minPurpose' && <p role="alert" className="text-destructive text-sm">{t(validation)}</p>}
    {error && <p role="alert" className="text-destructive text-sm break-words">{error}</p>}
    <Button type="submit" className="w-full" disabled={busy}>{t(busy ? 'sending' : 'request')}</Button>
  </form>;
}
