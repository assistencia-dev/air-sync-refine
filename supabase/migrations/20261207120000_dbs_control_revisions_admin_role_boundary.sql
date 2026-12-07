-- Close the legacy direct-REST read path for customer manager roles without replacing
-- the existing permissive policy or changing grants. PostgreSQL combines this
-- additive RESTRICTIVE policy with the current SELECT policy using AND.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.dbs_control_work_order_revisions') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM pg_policies
       WHERE schemaname = 'public'
         AND tablename = 'dbs_control_work_order_revisions'
         AND policyname = 'dbs_control_work_order_revisions_admin_role_boundary'
     ) THEN
    CREATE POLICY dbs_control_work_order_revisions_admin_role_boundary
      ON public.dbs_control_work_order_revisions
      AS RESTRICTIVE
      FOR SELECT
      TO authenticated
      USING (
        public.current_role_key() IN (
          'SUPER_ADMIN'::public.role_key,
          'ADMIN_OPERACIONAL'::public.role_key
        )
      );
  END IF;
END
$$;

COMMIT;
