-- Strict tenant RLS isolation & revoke public execution on SECURITY DEFINER helper
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'entities','facts','edges','invariants',
    'epistemic_questions','evaluations','decisions','reviewer_config'
  ]
  LOOP
    EXECUTE format('DELETE FROM public.%I WHERE user_id IS NULL', tbl);
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN user_id SET NOT NULL', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_auth_policy', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()))',
      tbl || '_auth_policy',
      tbl
    );
  END LOOP;
END $$;

REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
