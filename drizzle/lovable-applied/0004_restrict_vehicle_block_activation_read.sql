ALTER POLICY vehicle_block_activation_read
ON public.vehicle_attendance_block_activation
TO authenticated
USING (public.is_vehicle_manager(auth.uid()));