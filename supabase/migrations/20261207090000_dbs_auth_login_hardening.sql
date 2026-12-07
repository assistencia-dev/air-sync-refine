-- Public login hardening: service-role-only identity lookup and rate limiting.
-- Additive/idempotent: no existing user, credential, policy or grant is modified.
BEGIN;

CREATE TABLE IF NOT EXISTS public.dbs_auth_login_rate_limits (
  key_hash text PRIMARY KEY,
  window_started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT dbs_auth_login_rate_limits_hash_format CHECK (key_hash ~ '^[0-9a-f]{64}$')
);

ALTER TABLE public.dbs_auth_login_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.dbs_auth_login_rate_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.dbs_auth_login_rate_limits TO service_role;

CREATE OR REPLACE FUNCTION public.dbs_auth_consume_login_attempts(
  p_key_hashes text[],
  p_max_attempts integer DEFAULT 10,
  p_window_seconds integer DEFAULT 600
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_key text;
  v_attempts integer;
  v_limited boolean := false;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF coalesce(cardinality(p_key_hashes), 0) <> 2
     OR coalesce(p_max_attempts, 0) < 1
     OR coalesce(p_window_seconds, 0) < 1
     OR EXISTS (
       SELECT 1 FROM unnest(p_key_hashes) AS candidate(key_hash)
       WHERE candidate.key_hash !~ '^[0-9a-f]{64}$'
     ) THEN
    RAISE EXCEPTION 'invalid_login_rate_limit_input' USING ERRCODE = '22023';
  END IF;

  FOREACH v_key IN ARRAY p_key_hashes LOOP
    INSERT INTO public.dbs_auth_login_rate_limits AS current_row
      (key_hash, window_started_at, attempt_count, updated_at)
    VALUES (v_key, v_now, 1, v_now)
    ON CONFLICT (key_hash) DO UPDATE
      SET window_started_at = CASE
            WHEN current_row.window_started_at <= v_now - make_interval(secs => p_window_seconds)
              THEN v_now
            ELSE current_row.window_started_at
          END,
          attempt_count = CASE
            WHEN current_row.window_started_at <= v_now - make_interval(secs => p_window_seconds)
              THEN 1
            ELSE current_row.attempt_count + 1
          END,
          updated_at = v_now
    RETURNING attempt_count INTO v_attempts;

    IF v_attempts > p_max_attempts THEN
      v_limited := true;
    END IF;
  END LOOP;

  RETURN NOT v_limited;
END;
$function$;

REVOKE ALL ON FUNCTION public.dbs_auth_consume_login_attempts(text[], integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dbs_auth_consume_login_attempts(text[], integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.dbs_auth_resolve_login_identity(
  p_kind text,
  p_value text
)
RETURNS TABLE(email text, status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT u.email::text, u.status::text
  FROM public.users AS u
  WHERE CASE p_kind
    WHEN 'email' THEN lower(u.email) = lower(p_value)
    WHEN 'username' THEN lower(u.username) = lower(p_value)
    WHEN 'cpf' THEN p_value ~ '^[0-9]{11}$'
      AND regexp_replace(coalesce(u.cpf, ''), '[^0-9]', '', 'g') = p_value
    ELSE false
  END
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION public.dbs_auth_resolve_login_identity(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dbs_auth_resolve_login_identity(text, text) TO service_role;

COMMIT;
