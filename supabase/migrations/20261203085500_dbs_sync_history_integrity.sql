-- DBS Air | Integridade da sincronização e do histórico operacional.
-- A migração é aditiva: não reaplica comandos, não altera OS existentes,
-- não remove eventos antigos e não toca em assinaturas, estoque ou Treasury.
begin;

-- Uma transição nova para atendimento recebe horário no servidor, mesmo
-- quando um cliente antigo/fora de sincronia envia started_at vazio.
-- Registros já em atendimento não recebem horário retroativo inventado.
create or replace function public.dbs_control_stamp_work_order_started_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
begin
  if tg_op = 'UPDATE' and old.started_at is not null and new.started_at is null then
    -- O horário confirmado é imutável, inclusive quando a OS é concluída.
    new.started_at := old.started_at;
  end if;

  if new.started_at is null
     and lower(btrim(coalesce(new.status, ''))) in ('em_atendimento', 'em atendimento', 'andamento') then
    if tg_op = 'INSERT' or old.status is distinct from new.status then
      new.started_at := clock_timestamp();
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists aaa_dbs_control_stamp_work_order_started_at
  on public.dbs_control_work_orders;
create trigger aaa_dbs_control_stamp_work_order_started_at
before insert or update of status, started_at
on public.dbs_control_work_orders
for each row
execute function public.dbs_control_stamp_work_order_started_at();

-- O delta legado envia parts: [] em atualizações sem movimentação.
-- Esses eventos vazios não representam ação e só poluem a auditoria.
create or replace function public.dbs_control_skip_empty_work_order_parts_event()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
begin
  if new.event_type = 'work_order_parts_delta'
     and (
       case
         when jsonb_typeof(new.details->'parts') = 'array'
           then jsonb_array_length(new.details->'parts') = 0
         else false
       end
     ) then
    return null;
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_dbs_control_skip_empty_work_order_parts_event
  on public.dbs_control_work_order_events;
create trigger trg_dbs_control_skip_empty_work_order_parts_event
before insert
on public.dbs_control_work_order_events
for each row
execute function public.dbs_control_skip_empty_work_order_parts_event();

-- Índices para o cursor leve e a paginação estável dos históricos.
create index if not exists idx_dbs_control_work_order_events_global_cursor
  on public.dbs_control_work_order_events (created_at desc, id desc);
create index if not exists idx_dbs_control_work_order_revisions_global_cursor
  on public.dbs_control_work_order_revisions (recorded_at desc, id desc);
create index if not exists idx_dbs_control_work_order_attachments_global_cursor
  on public.dbs_control_work_order_attachments (created_at desc, id desc);

revoke all on function public.dbs_control_stamp_work_order_started_at()
  from public, anon, authenticated;
revoke all on function public.dbs_control_skip_empty_work_order_parts_event()
  from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
