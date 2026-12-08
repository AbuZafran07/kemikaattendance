REVOKE ALL ON FUNCTION public.vehicle_calendar(UUID, DATE, DATE) FROM anon;
REVOKE ALL ON FUNCTION public.vehicle_due_reminders() FROM anon;
REVOKE ALL ON FUNCTION public.send_vehicle_reminders() FROM anon;