-- Alertas automáticos de renovação do Vale Passagem.
-- Mantém o cálculo alinhado ao calendário útil do Rio já usado pelo painel RH.
-- Todas as alterações são aditivas: nenhum cadastro, crédito ou histórico é regravado.

begin;

create table if not exists public.rh_benefit_notification_settings (
  id boolean primary key default true check (id = true),
  enabled boolean not null default true,
  advance_days smallint not null default 2 check (advance_days between 1 and 2),
  frequency text not null default 'daily' check (frequency in ('daily', 'once')),
  send_time time not null default time '09:00',
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.rh_benefit_notification_settings (
  id, enabled, advance_days, frequency, send_time
) values (true, true, 2, 'daily', time '09:00')
on conflict (id) do nothing;

create table if not exists public.rh_benefit_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references public.users(id) on delete cascade,
  employee_id uuid not null references public.rh_employees(id) on delete restrict,
  topup_id uuid not null references public.rh_topups(id) on delete restrict,
  employee_name text not null,
  employee_unit text not null default '',
  title text not null,
  body text not null,
  renewal_date date not null,
  reminder_date date not null,
  days_before smallint not null check (days_before between 1 and 2),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint rh_benefit_notifications_reminder_unique
    unique (employee_id, topup_id, recipient_user_id, reminder_date)
);

create index if not exists rh_benefit_notifications_recipient_unread_idx
  on public.rh_benefit_notifications(recipient_user_id, created_at desc)
  where read_at is null;

alter table public.rh_benefit_notification_settings enable row level security;
alter table public.rh_benefit_notifications enable row level security;

revoke all on public.rh_benefit_notification_settings from public, anon, authenticated;
grant all on public.rh_benefit_notification_settings to service_role;

revoke all on public.rh_benefit_notifications from public, anon, authenticated;
grant select, update (read_at) on public.rh_benefit_notifications to authenticated;
grant all on public.rh_benefit_notifications to service_role;

do $policies$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'rh_benefit_notifications'
      and policyname = 'rh_benefit_notifications_read_own_admin'
  ) then
    create policy rh_benefit_notifications_read_own_admin
      on public.rh_benefit_notifications
      for select to authenticated
      using (
        exists (
          select 1
          from public.users as app_user
          where app_user.id = recipient_user_id
            and app_user.auth_id = (select auth.uid())
            and app_user.status = 'ativo'
            and app_user.role_key in ('SUPER_ADMIN', 'ADMIN_OPERACIONAL')
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'rh_benefit_notifications'
      and policyname = 'rh_benefit_notifications_update_own_admin'
  ) then
    create policy rh_benefit_notifications_update_own_admin
      on public.rh_benefit_notifications
      for update to authenticated
      using (
        exists (
          select 1
          from public.users as app_user
          where app_user.id = recipient_user_id
            and app_user.auth_id = (select auth.uid())
            and app_user.status = 'ativo'
            and app_user.role_key in ('SUPER_ADMIN', 'ADMIN_OPERACIONAL')
        )
      )
      with check (
        exists (
          select 1
          from public.users as app_user
          where app_user.id = recipient_user_id
            and app_user.auth_id = (select auth.uid())
            and app_user.status = 'ativo'
            and app_user.role_key in ('SUPER_ADMIN', 'ADMIN_OPERACIONAL')
        )
      );
  end if;
end;
$policies$;

-- Réplica para o listener do aplicativo. A leitura permanece limitada ao destinatário pela RLS.
do $publication$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'rh_benefit_notifications'
     ) then
    alter publication supabase_realtime add table public.rh_benefit_notifications;
  end if;
end;
$publication$;

create or replace function public.rh_easter_sunday(p_year integer)
returns date
language plpgsql
immutable
strict
set search_path = pg_catalog
as $$
declare
  v_a integer;
  v_b integer;
  v_c integer;
  v_d integer;
  v_e integer;
  v_f integer;
  v_g integer;
  v_h integer;
  v_i integer;
  v_k integer;
  v_l integer;
  v_m integer;
  v_month integer;
  v_day integer;
begin
  v_a := p_year % 19;
  v_b := p_year / 100;
  v_c := p_year % 100;
  v_d := v_b / 4;
  v_e := v_b % 4;
  v_f := (v_b + 8) / 25;
  v_g := (v_b - v_f + 1) / 3;
  v_h := (19 * v_a + v_b - v_d - v_g + 15) % 30;
  v_i := v_c / 4;
  v_k := v_c % 4;
  v_l := (32 + 2 * v_e + 2 * v_i - v_h - v_k) % 7;
  v_m := (v_a + 11 * v_h + 22 * v_l) / 451;
  v_month := (v_h + v_l - 7 * v_m + 114) / 31;
  v_day := ((v_h + v_l - 7 * v_m + 114) % 31) + 1;
  return make_date(p_year, v_month, v_day);
end;
$$;

create or replace function public.rh_is_business_day_rio(p_day date)
returns boolean
language plpgsql
immutable
strict
set search_path = pg_catalog, public
as $$
declare
  v_easter date;
  v_year integer := extract(year from p_day)::integer;
begin
  if extract(isodow from p_day)::integer in (6, 7) then
    return false;
  end if;

  v_easter := public.rh_easter_sunday(v_year);

  return not (
    p_day = make_date(v_year, 1, 1)
    or p_day = make_date(v_year, 1, 20)
    or p_day = v_easter - 47
    or p_day = v_easter - 2
    or p_day = make_date(v_year, 4, 21)
    or p_day = make_date(v_year, 4, 23)
    or p_day = make_date(v_year, 5, 1)
    or p_day = v_easter + 60
    or p_day = make_date(v_year, 9, 7)
    or p_day = make_date(v_year, 10, 12)
    or p_day = make_date(v_year, 11, 2)
    or p_day = make_date(v_year, 11, 15)
    or p_day = make_date(v_year, 11, 20)
    or p_day = make_date(v_year, 12, 25)
  );
end;
$$;

create or replace function public.rh_add_business_days_rio(
  p_start_date date,
  p_days integer
)
returns date
language plpgsql
immutable
strict
set search_path = pg_catalog, public
as $$
declare
  v_result date := p_start_date;
  v_remaining integer := greatest(p_days, 0);
  v_steps integer := 0;
begin
  while v_remaining > 0 and v_steps < 4000 loop
    v_result := v_result + 1;
    if public.rh_is_business_day_rio(v_result) then
      v_remaining := v_remaining - 1;
    end if;
    v_steps := v_steps + 1;
  end loop;
  return v_result;
end;
$$;

create or replace function public.rh_business_days_remaining_rio(
  p_renewal_date date,
  p_reference_date date
)
returns integer
language plpgsql
immutable
strict
set search_path = pg_catalog, public
as $$
declare
  v_cursor date := p_reference_date;
  v_remaining integer := 0;
begin
  if p_renewal_date <= p_reference_date then
    return 0;
  end if;

  while v_cursor < p_renewal_date loop
    if public.rh_is_business_day_rio(v_cursor) then
      v_remaining := v_remaining + 1;
    end if;
    v_cursor := v_cursor + 1;
  end loop;
  return v_remaining;
end;
$$;

create or replace function public.rh_process_vt_renewal_notifications()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_settings public.rh_benefit_notification_settings%rowtype;
  v_local_now timestamp without time zone;
  v_today date;
  v_local_time time without time zone;
  v_inserted integer := 0;
begin
  select *
    into v_settings
    from public.rh_benefit_notification_settings
   where id = true;

  if not found or v_settings.enabled is not true then
    return jsonb_build_object('ok', true, 'created', 0, 'reason', 'disabled');
  end if;

  v_local_now := clock_timestamp() at time zone 'America/Sao_Paulo';
  v_today := v_local_now::date;
  v_local_time := date_trunc('minute', v_local_now)::time;

  -- O cron roda a cada minuto; executar após o horário configurado também
  -- recupera uma rodada atrasada sem duplicar o alerta do mesmo dia.
  if v_local_time < v_settings.send_time then
    return jsonb_build_object('ok', true, 'created', 0, 'reason', 'before_configured_time');
  end if;

  with latest_topups as (
    select distinct on (topup.employee_id)
      topup.id,
      topup.employee_id,
      topup.amount_cents,
      topup.paid_at
    from public.rh_topups as topup
    where topup.benefit_type = 'passagem'
    order by topup.employee_id, topup.paid_at desc, topup.created_at desc, topup.id desc
  ),
  coverage as (
    select
      employee.id as employee_id,
      topup.id as topup_id,
      employee.full_name as employee_name,
      coalesce(employee.unit, '') as employee_unit,
      public.rh_add_business_days_rio(
        topup.paid_at,
        floor(
          topup.amount_cents::numeric
          / nullif(employee.fare_cents::numeric * greatest(employee.trips_per_day, 1), 0)
        )::integer
      ) as renewal_date
    from public.rh_employees as employee
    join latest_topups as topup on topup.employee_id = employee.id
    where employee.benefit_type = 'passagem'
      and employee.is_active is true
      and employee.benefit_configured is true
      and employee.fare_cents > 0
      and employee.trips_per_day between 1 and 12
      and floor(
        topup.amount_cents::numeric
        / nullif(employee.fare_cents::numeric * greatest(employee.trips_per_day, 1), 0)
      ) between 1 and 4000
      and exists (
        select 1
        from public.rh_employees as registry
        where registry.id = employee.registry_employee_id
          and registry.is_active is true
          and (
            registry.registry_employee_id = registry.id
            or (registry.registry_employee_id is null and registry.benefit_configured is not true)
          )
      )
  ),
  due_soon as (
    select
      coverage.*,
      public.rh_business_days_remaining_rio(coverage.renewal_date, v_today) as days_before
    from coverage
  )
  insert into public.rh_benefit_notifications (
    recipient_user_id,
    employee_id,
    topup_id,
    employee_name,
    employee_unit,
    title,
    body,
    renewal_date,
    reminder_date,
    days_before
  )
  select
    app_user.id,
    due_soon.employee_id,
    due_soon.topup_id,
    due_soon.employee_name,
    due_soon.employee_unit,
    'Renovação de Vale Passagem próxima',
    format(
      'O Vale Passagem de %s (%s) tem renovação prevista para %s — faltam %s dia(s) útil(eis).',
      due_soon.employee_name,
      due_soon.employee_unit,
      to_char(due_soon.renewal_date, 'DD/MM/YYYY'),
      due_soon.days_before
    ),
    due_soon.renewal_date,
    v_today,
    due_soon.days_before
  from due_soon
  join public.users as app_user
    on app_user.status = 'ativo'
   and app_user.role_key in ('SUPER_ADMIN', 'ADMIN_OPERACIONAL')
  where due_soon.days_before between 1 and v_settings.advance_days
    and (
      v_settings.frequency = 'daily'
      or due_soon.days_before = v_settings.advance_days
    )
  on conflict (employee_id, topup_id, recipient_user_id, reminder_date) do nothing;

  get diagnostics v_inserted = row_count;

  return jsonb_build_object(
    'ok', true,
    'created', v_inserted,
    'date', v_today,
    'frequency', v_settings.frequency,
    'advance_days', v_settings.advance_days
  );
end;
$function$;

revoke all on function public.rh_easter_sunday(integer)
  from public, anon, authenticated, service_role;
revoke all on function public.rh_is_business_day_rio(date)
  from public, anon, authenticated, service_role;
revoke all on function public.rh_add_business_days_rio(date, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.rh_business_days_remaining_rio(date, date)
  from public, anon, authenticated, service_role;
revoke all on function public.rh_process_vt_renewal_notifications()
  from public, anon, authenticated, service_role;

grant execute on function public.rh_easter_sunday(integer) to postgres;
grant execute on function public.rh_is_business_day_rio(date) to postgres;
grant execute on function public.rh_add_business_days_rio(date, integer) to postgres;
grant execute on function public.rh_business_days_remaining_rio(date, date) to postgres;
grant execute on function public.rh_process_vt_renewal_notifications() to postgres;

-- pg_cron já está instalado no projeto e a role postgres já possui
-- USAGE no schema, leitura de cron.job e EXECUTE em cron.schedule.
-- Não reconfigurar privilégios globais gerenciados pelo Supabase.

do $schedule$
declare
  v_job_id bigint;
begin
  select job.jobid
    into v_job_id
    from cron.job as job
   where job.jobname = 'dbs-rh-vt-renewal-notifications';

  if v_job_id is null then
    perform cron.schedule(
      'dbs-rh-vt-renewal-notifications',
      '* * * * *',
      'select public.rh_process_vt_renewal_notifications();'
    );
  else
    perform cron.alter_job(
      v_job_id,
      '* * * * *',
      'select public.rh_process_vt_renewal_notifications();',
      current_database(),
      current_user,
      true
    );
  end if;
end;
$schedule$;

commit;
