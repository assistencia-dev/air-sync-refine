-- DBS Air | Security hardening: trigger-only SECURITY DEFINER functions.
-- Restricts direct API execution without recreating triggers, changing function bodies,
-- altering rows, or removing server-side service_role execution.
BEGIN;

DO $preflight$
BEGIN
  IF to_regprocedure('public.dbs_control_enforce_os_attachment_actor()') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc
        WHERE oid = to_regprocedure('public.dbs_control_enforce_os_attachment_actor()')
          AND prosecdef
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_trigger
        WHERE tgname = 'trg_dbs_control_os_attachment_actor'
          AND tgfoid = to_regprocedure('public.dbs_control_enforce_os_attachment_actor()')
          AND NOT tgisinternal
     ) THEN
    RAISE EXCEPTION 'DBS_SECURITY_TRIGGER_PREFLIGHT_FAILED: OS attachment actor trigger';
  END IF;

  IF to_regprocedure('public.dbs_control_enforce_os_event_actor()') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc
        WHERE oid = to_regprocedure('public.dbs_control_enforce_os_event_actor()')
          AND prosecdef
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_trigger
        WHERE tgname = 'trg_dbs_control_os_event_actor'
          AND tgfoid = to_regprocedure('public.dbs_control_enforce_os_event_actor()')
          AND NOT tgisinternal
     ) THEN
    RAISE EXCEPTION 'DBS_SECURITY_TRIGGER_PREFLIGHT_FAILED: OS event actor trigger';
  END IF;

  IF to_regprocedure('public.dbs_control_log_os_attachment()') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc
        WHERE oid = to_regprocedure('public.dbs_control_log_os_attachment()')
          AND prosecdef
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_trigger
        WHERE tgname = 'trg_dbs_control_log_os_attachment'
          AND tgfoid = to_regprocedure('public.dbs_control_log_os_attachment()')
          AND NOT tgisinternal
     ) THEN
    RAISE EXCEPTION 'DBS_SECURITY_TRIGGER_PREFLIGHT_FAILED: OS attachment audit trigger';
  END IF;

  IF to_regprocedure('public.dbs_control_protect_work_order_document()') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc
        WHERE oid = to_regprocedure('public.dbs_control_protect_work_order_document()')
          AND prosecdef
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_trigger
        WHERE tgname = 'dbs_control_work_order_document_guard'
          AND tgfoid = to_regprocedure('public.dbs_control_protect_work_order_document()')
          AND NOT tgisinternal
     ) THEN
    RAISE EXCEPTION 'DBS_SECURITY_TRIGGER_PREFLIGHT_FAILED: OS document protection trigger';
  END IF;

  IF to_regprocedure('public.dbs_control_validate_quote_cost_center()') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc
        WHERE oid = to_regprocedure('public.dbs_control_validate_quote_cost_center()')
          AND prosecdef
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_trigger
        WHERE tgname = 'trg_dbs_quote_cost_center'
          AND tgfoid = to_regprocedure('public.dbs_control_validate_quote_cost_center()')
          AND NOT tgisinternal
     ) THEN
    RAISE EXCEPTION 'DBS_SECURITY_TRIGGER_PREFLIGHT_FAILED: quote cost-center trigger';
  END IF;
END;
$preflight$;

-- These five functions are internal trigger handlers, not callable application RPCs.
-- Keep service_role for trusted server operations; remove client/public EXECUTE grants.
REVOKE ALL ON FUNCTION public.dbs_control_enforce_os_attachment_actor()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dbs_control_enforce_os_attachment_actor()
  TO service_role;

REVOKE ALL ON FUNCTION public.dbs_control_enforce_os_event_actor()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dbs_control_enforce_os_event_actor()
  TO service_role;

REVOKE ALL ON FUNCTION public.dbs_control_log_os_attachment()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dbs_control_log_os_attachment()
  TO service_role;

REVOKE ALL ON FUNCTION public.dbs_control_protect_work_order_document()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dbs_control_protect_work_order_document()
  TO service_role;

REVOKE ALL ON FUNCTION public.dbs_control_validate_quote_cost_center()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dbs_control_validate_quote_cost_center()
  TO service_role;

COMMENT ON FUNCTION public.dbs_control_enforce_os_attachment_actor()
  IS 'Internal SECURITY DEFINER trigger handler. Direct EXECUTE is restricted to service_role; client roles must not call it as an RPC.';
COMMENT ON FUNCTION public.dbs_control_enforce_os_event_actor()
  IS 'Internal SECURITY DEFINER trigger handler. Direct EXECUTE is restricted to service_role; client roles must not call it as an RPC.';
COMMENT ON FUNCTION public.dbs_control_log_os_attachment()
  IS 'Internal SECURITY DEFINER trigger handler. Direct EXECUTE is restricted to service_role; client roles must not call it as an RPC.';
COMMENT ON FUNCTION public.dbs_control_protect_work_order_document()
  IS 'Internal SECURITY DEFINER trigger handler. Direct EXECUTE is restricted to service_role; client roles must not call it as an RPC.';
COMMENT ON FUNCTION public.dbs_control_validate_quote_cost_center()
  IS 'Internal SECURITY DEFINER trigger handler. Direct EXECUTE is restricted to service_role; client roles must not call it as an RPC.';

DO $postflight$
BEGIN
  IF has_function_privilege('anon', 'public.dbs_control_enforce_os_attachment_actor()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.dbs_control_enforce_os_attachment_actor()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.dbs_control_enforce_os_attachment_actor()', 'EXECUTE') THEN
    RAISE EXCEPTION 'DBS_SECURITY_TRIGGER_POSTFLIGHT_FAILED: OS attachment actor';
  END IF;

  IF has_function_privilege('anon', 'public.dbs_control_enforce_os_event_actor()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.dbs_control_enforce_os_event_actor()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.dbs_control_enforce_os_event_actor()', 'EXECUTE') THEN
    RAISE EXCEPTION 'DBS_SECURITY_TRIGGER_POSTFLIGHT_FAILED: OS event actor';
  END IF;

  IF has_function_privilege('anon', 'public.dbs_control_log_os_attachment()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.dbs_control_log_os_attachment()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.dbs_control_log_os_attachment()', 'EXECUTE') THEN
    RAISE EXCEPTION 'DBS_SECURITY_TRIGGER_POSTFLIGHT_FAILED: OS attachment audit';
  END IF;

  IF has_function_privilege('anon', 'public.dbs_control_protect_work_order_document()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.dbs_control_protect_work_order_document()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.dbs_control_protect_work_order_document()', 'EXECUTE') THEN
    RAISE EXCEPTION 'DBS_SECURITY_TRIGGER_POSTFLIGHT_FAILED: OS document protection';
  END IF;

  IF has_function_privilege('anon', 'public.dbs_control_validate_quote_cost_center()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.dbs_control_validate_quote_cost_center()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.dbs_control_validate_quote_cost_center()', 'EXECUTE') THEN
    RAISE EXCEPTION 'DBS_SECURITY_TRIGGER_POSTFLIGHT_FAILED: quote cost-center';
  END IF;
END;
$postflight$;

NOTIFY pgrst, 'reload schema';
COMMIT;
