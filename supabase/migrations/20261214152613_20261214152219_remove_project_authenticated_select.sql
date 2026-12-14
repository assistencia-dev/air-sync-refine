-- DBS Air: remove one overly broad SELECT policy from the unused template table.
-- Scope: public.project / project_authenticated_select only.
-- The migration aborts if the live policy definition differs from the audited one.
-- It does not change grants, table structure, rows, or any other policy.

BEGIN;

DO $guard$
DECLARE
  current_policy record;
BEGIN
  IF to_regclass('public.project') IS NULL THEN
    RAISE EXCEPTION 'public.project is missing; refusing to apply this migration.';
  END IF;

  SELECT permissive, roles::text AS roles, cmd, qual, with_check
    INTO current_policy
    FROM pg_policies
   WHERE schemaname = 'public'
     AND tablename = 'project'
     AND policyname = 'project_authenticated_select';

  IF FOUND AND (
    current_policy.permissive IS DISTINCT FROM 'PERMISSIVE'
    OR current_policy.roles IS DISTINCT FROM '{authenticated}'
    OR current_policy.cmd IS DISTINCT FROM 'SELECT'
    OR current_policy.qual IS DISTINCT FROM 'true'
    OR current_policy.with_check IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'project_authenticated_select differs from the audited definition; refusing to remove it.';
  END IF;
END
$guard$;

DROP POLICY IF EXISTS project_authenticated_select ON public.project;

DO $verify$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'project'
       AND policyname = 'project_authenticated_select'
  ) THEN
    RAISE EXCEPTION 'project_authenticated_select still exists after removal.';
  END IF;
END
$verify$;

COMMIT;
