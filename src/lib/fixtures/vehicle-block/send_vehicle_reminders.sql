-- Read-only live function snapshot for isolated regression tests. Never deploy this fixture.
CREATE OR REPLACE FUNCTION public.send_vehicle_reminders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_count INT;
BEGIN
  WITH inserted AS (
    INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, related_id, target_role, event_key)
    SELECT user_id, notif_type, title, message, related_id, 'employee', event_key
    FROM public.vehicle_due_reminders()
    ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO v_count FROM inserted;
  RETURN v_count;
END $function$;
