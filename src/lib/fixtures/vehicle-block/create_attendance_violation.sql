-- Read-only live function snapshot for isolated regression tests. Never deploy this fixture.
CREATE OR REPLACE FUNCTION public.create_attendance_violation(p_user_id uuid, p_attendance_id uuid, p_violation_date date, p_violation_type text, p_description text DEFAULT NULL::text, p_source text DEFAULT 'system'::text, p_late_reason_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_violation_id uuid;
BEGIN
  IF NOT public.is_discipline_admin() THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  IF p_violation_type NOT IN (
    'late_reason_rejected', 'late_no_reason_submitted', 'absent_without_permission',
    'no_attendance_record', 'permission_rejected', 'leave_rejected'
  ) THEN
    RAISE EXCEPTION 'Invalid violation_type: %', p_violation_type;
  END IF;

  SELECT id INTO v_violation_id
  FROM public.attendance_violations
  WHERE user_id = p_user_id AND violation_date = p_violation_date AND is_counted = true;

  IF v_violation_id IS NULL THEN
    INSERT INTO public.attendance_violations (
      user_id, attendance_id, late_reason_id, violation_date, violation_type,
      description, is_counted, source, created_by
    ) VALUES (
      p_user_id, p_attendance_id, p_late_reason_id, p_violation_date, p_violation_type,
      p_description, true, p_source, auth.uid()
    )
    RETURNING id INTO v_violation_id;

    -- Thresholds and employee notification are handled atomically by the insert trigger.
  END IF;

  RETURN v_violation_id;
END;
$function$;
