-- DBS Air: exact public login identity resolution + rate limits per IP and identifier.
-- Additive/idempotent. Stores keyed hashes only; never stores raw e-mail, username, CPF or IP.
BEGIN;

CREATE TABLE IF NOT EXISTS public.dbs_login_rate_limit_buckets (
  dimension text NOT NULL CHECK (dimension IN ('identifier', 'ip')),
  key_hash text NOT NULL CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  window_started_at timestamptz NOT NULL,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count > 0),
  PRIMARY KEY (dimension, key_hash)
);

ALTER TABLE public.dbs_login_rate_limit_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.dbs_login_rate_limit_buckets FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.dbs_login_rate_limit_buckets TO service_role;

CREATE OR REPLACE FUNCTION public.dbs_consume_login_attempt(
  p_identifier_hash text,
  p_ip_hash text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_identifier_attempts integer;
  v_ip_attempts integer;
BEGIN
  IF p_identifier_hash IS NULL OR p_identifier_hash !~ '^[a-f0-9]{64}$'
     OR p_ip_hash IS NULL OR p_ip_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'DBS_LOGIN_RATE_LIMIT_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.dbs_login_rate_limit_buckets
    (dimension, key_hash, window_started_at, attempt_count)
  VALUES ('identifier', p_identifier_hash, v_now, 1)
  ON CONFLICT (dimension, key_hash)
  DO UPDATE SET
    window_started_at = CASE
      WHEN public.dbs_login_rate_limit_buckets.window_started_at <= v_now - interval '10 minutes'
      THEN v_now
      ELSE public.dbs_login_rate_limit_buckets.window_started_at
    END,
    attempt_count = CASE
      WHEN public.dbs_login_rate_limit_buckets.window_started_at <= v_now - interval '10 minutes'
      THEN 1
      ELSE public.dbs_login_rate_limit_buckets.attempt_count + 1
    END
  RETURNING attempt_count INTO v_identifier_attempts;

  INSERT INTO public.dbs_login_rate_limit_buckets
    (dimension, key_hash, window_started_at, attempt_count)
  VALUES ('ip', p_ip_hash, v_now, 1)
  ON CONFLICT (dimension, key_hash)
  DO UPDATE SET
    window_started_at = CASE
      WHEN public.dbs_login_rate_limit_buckets.window_started_at <= v_now - interval '10 minutes'
      THEN v_now
      ELSE public.dbs_login_rate_limit_buckets.window_started_at
    END,
    attempt_count = CASE
      WHEN public.dbs_login_rate_limit_buckets.window_started_at <= v_now - interval '10 minutes'
      THEN 1
      ELSE public.dbs_login_rate_limit_buckets.attempt_count + 1
    END
  RETURNING attempt_count INTO v_ip_attempts;

  -- Keep per-account protection strict while avoiding lockouts for teams behind a shared office/mobile IP.
  RETURN v_identifier_attempts <= 10 AND v_ip_attempts <= 100;
END;
$$;

REVOKE ALL ON FUNCTION public.dbs_consume_login_attempt(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dbs_consume_login_attempt(text, text) TO service_role;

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
      (p_kind = 'cpf' AND length(p_identifier) = 11 AND p_identifier !~ '[^0-9]'
        AND regexp_replace(coalesce(u.cpf, ''), '[^0-9]', '', 'g') = p_identifier)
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
