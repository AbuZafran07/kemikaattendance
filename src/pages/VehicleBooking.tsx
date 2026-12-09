import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import '@/i18n/vehicle';
import { ArrowLeft, Car, History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmployeeBottomNav } from '@/components/EmployeeBottomNav';
import VehicleBookingBrowser from '@/components/VehicleBookingBrowser';
import logo from '@/assets/logo.png';
export default function VehicleBooking() {
  const navigate = useNavigate(); const { t } = useTranslation('vehicle');
  return <div className="min-h-screen bg-background pb-24">
    <header className="bg-card border-b border-border sticky top-0 z-40 pt-[env(safe-area-inset-top)]"><div className="container mx-auto px-4 py-3 flex items-center gap-3"><Button variant="ghost" size="icon" aria-label={t('cancel')} onClick={() => navigate('/employee/self-service')}><ArrowLeft className="h-5 w-5" /></Button><img src={logo} alt="Kemika" className="h-8 object-contain" /></div></header>
    <main className="mx-auto max-w-lg px-4 py-6 space-y-5"><div className="flex items-center justify-between gap-2"><h1 className="text-xl font-bold flex items-center gap-2"><Car className="h-5 w-5 shrink-0" />{t('title')}</h1><Button variant="outline" size="sm" onClick={() => navigate('/employee/vehicles/my')}><History className="h-4 w-4 mr-1" />{t('history')}</Button></div><VehicleBookingBrowser /></main>
    <EmployeeBottomNav />
  </div>;
}
