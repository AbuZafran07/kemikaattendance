DROP POLICY IF EXISTS "Authenticated read policy definitions" ON public.policy_parameter_definitions;
DROP POLICY IF EXISTS "Read public or managed policy definitions" ON public.policy_parameter_definitions;
CREATE POLICY "Read public or managed policy definitions" ON public.policy_parameter_definitions
  FOR SELECT TO authenticated
  USING (is_public OR (SELECT public.can_manage_policy_parameters((SELECT auth.uid()))));
