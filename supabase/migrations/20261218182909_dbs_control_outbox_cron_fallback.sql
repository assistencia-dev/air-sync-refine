-- DBS CONTROL: acionador independente para a Outbox.
-- O GitHub Actions continua como worker externo; o pg_cron reduz a dependência
-- de um único agendador e usa os mesmos RPCs transacionais já existentes.
-- Nenhuma OS, assinatura, evidência, histórico ou payload é apagado/reescrito.
begin;

create or replace function public.dbs_control_process_outbox_cron(
  p_limit integer default 200
)
returns jsonb
language plpgsql
security definer
set search_path to public, pg_temp
as $function$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 200), 200));
  v_worker_id text := 'pg-cron-outbox:' || gen_random_uuid()::text;
  v_started_at timestamptz := clock_timestamp();
  v_row public.dbs_control_outbox%rowtype;
  v_canonical_version bigint;
  v_validation_error text;
  v_failure_message text;
  v_completed boolean;
  v_retry_seconds integer;
  v_claimed_count integer := 0;
  v_success_count integer := 0;
  v_failure_count integer := 0;
  v_retry_count integer := 0;
  v_duration_ms integer;
  v_metric_status text;
  v_failures jsonb := '[]'::jsonb;
begin
  for v_row in
    select claimed.*
    from public.dbs_control_claim_outbox(v_worker_id, v_limit) as claimed
  loop
    v_claimed_count := v_claimed_count + 1;
    v_validation_error := null;
    v_canonical_version := null;

    if coalesce(v_row.aggregate_type, '') = 'work_order'
       and v_row.aggregate_id is not null then
      select work_order.version
        into v_canonical_version
        from public.dbs_control_work_orders as work_order
       where work_order.id = v_row.aggregate_id;

      if not found then
        v_validation_error := 'aggregate_missing';
      elsif coalesce(v_canonical_version, 0) < coalesce(v_row.aggregate_version, 0) then
        v_validation_error := 'aggregate_version_behind';
      end if;
    end if;

    v_retry_seconds := least(
      3600,
      greatest(
        5,
        (30 * power(2, greatest(0, least(coalesce(v_row.attempts, 1) - 1, 6))))::integer
      )
    );

    v_completed := public.dbs_control_complete_outbox(
      v_row.id,
      v_worker_id,
      v_validation_error is null,
      v_validation_error,
      v_retry_seconds
    );

    if v_completed is not true then
      v_failure_count := v_failure_count + 1;
      v_retry_count := v_retry_count + 1;
      v_failure_message := coalesce(v_validation_error, 'outbox_ack_not_applied');
    elsif v_validation_error is null then
      v_success_count := v_success_count + 1;
      v_failure_message := null;
    else
      v_failure_count := v_failure_count + 1;
      -- O RPC canônico controla o limite real de tentativas e a DLQ.
      if coalesce(v_row.attempts, 1) < 4 then
        v_retry_count := v_retry_count + 1;
      end if;
      v_failure_message := v_validation_error;
    end if;

    if v_failure_message is not null and jsonb_array_length(v_failures) < 20 then
      v_failures := v_failures || jsonb_build_array(
        jsonb_build_object('id', v_row.id, 'error', v_failure_message)
      );
    end if;
  end loop;

  v_duration_ms := greatest(
    0,
    floor(extract(epoch from clock_timestamp() - v_started_at) * 1000)::integer
  );
  v_metric_status := case
    when v_failure_count = 0 then 'ok'
    when v_success_count > 0 then 'warning'
    else 'error'
  end;

  insert into public.dbs_control_sync_metrics (
    worker_id,
    metric_name,
    status,
    duration_ms,
    claimed_count,
    success_count,
    failure_count,
    retry_count,
    details
  ) values (
    v_worker_id,
    'outbox_worker',
    v_metric_status,
    v_duration_ms,
    v_claimed_count,
    v_success_count,
    v_failure_count,
    v_retry_count,
    jsonb_build_object('limit', v_limit, 'failures', v_failures, 'scheduler', 'pg_cron')
  );

  return jsonb_build_object(
    'ok', v_failure_count = 0,
    'workerId', v_worker_id,
    'claimed', v_claimed_count,
    'published', v_success_count,
    'failed', v_failure_count,
    'retries', v_retry_count,
    'durationMs', v_duration_ms
  );
end;
$function$;

comment on function public.dbs_control_process_outbox_cron(integer) is
  'Worker alternativo da Outbox DBS Control acionado pelo pg_cron; usa claim/complete transacionais e valida a versão canônica da OS.';

revoke all on function public.dbs_control_process_outbox_cron(integer)
  from public, anon, authenticated, service_role;
grant execute on function public.dbs_control_process_outbox_cron(integer)
  to postgres;

do $schedule$
declare
  v_job_id bigint;
begin
  select job.jobid
    into v_job_id
    from cron.job as job
   where job.jobname = 'dbs-control-outbox-worker-fallback';

  if v_job_id is null then
    perform cron.schedule(
      'dbs-control-outbox-worker-fallback',
      '* * * * *',
      'select public.dbs_control_process_outbox_cron(200);'
    );
  else
    perform cron.alter_job(
      v_job_id,
      '* * * * *',
      'select public.dbs_control_process_outbox_cron(200);',
      current_database(),
      current_user,
      true
    );
  end if;
end;
$schedule$;

commit;
