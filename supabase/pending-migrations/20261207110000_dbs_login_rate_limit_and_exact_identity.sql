-- DBS Air: exact server-side identity resolution for e-mail, username and CPF.
-- Additive and idempotent. No login bucket table or new hosting secret is required.
BEGIN;

CREATE OR REPLACE FUNCTION public.dbs_resolve_login_identity(
  p_kind text,
  p_identifier text
) RETURNS TABLE (email text, status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH matched AS MATERIALIZED (
    SELECT u.email::text AS email, u.status::text AS status
    FROM public.users u
    WHERE
      (p_kind = 'email' AND lower(btrim(coalesce(u.email, ''))) = lower(btrim(p_identifier)))
      OR
      (p_kind = 'username' AND lower(btrim(coalesce(u.username, ''))) = lower(btrim(p_identifier)))
      OR
      (p_kind = 'cpf' AND length(regexp_replace(coalesce(p_identifier, ''), '[^0-9]', '', 'g')) = 11
        AND regexp_replace(coalesce(u.cpf, ''), '[^0-9]', '', 'g') =
            regexp_replace(coalesce(p_identifier, ''), '[^0-9]', '', 'g'))
  )
  SELECT m.email, m.status
  FROM matched m
  WHERE (SELECT count(*) FROM matched) = 1
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.dbs_resolve_login_identity(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dbs_resolve_login_identity(text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
