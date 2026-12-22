-- DBS Control · Central de atividades de clientes
-- Extensão aditiva: mantém notas e lembretes existentes e registra versões anteriores das anotações.

alter table public.dbs_control_client_notes
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists updated_by_user_id uuid null references public.users(id) on delete restrict;

create table if not exists public.dbs_control_client_note_revisions (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null references public.dbs_control_client_notes(id) on delete restrict,
  scope_key text not null,
  client_id uuid not null references public.dbs_control_clients(id) on delete restrict,
  work_order_id uuid null references public.dbs_control_work_orders(id) on delete restrict,
  previous_content text not null check (char_length(btrim(previous_content)) between 1 and 6000),
  changed_by_user_id uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create index if not exists idx_dbs_control_client_note_revisions_note_created
  on public.dbs_control_client_note_revisions(note_id, created_at desc);

alter table public.dbs_control_client_note_revisions enable row level security;

drop policy if exists dbs_control_client_note_revisions_service_role
  on public.dbs_control_client_note_revisions;
create policy dbs_control_client_note_revisions_service_role
  on public.dbs_control_client_note_revisions
  for all to service_role using (true) with check (true);

revoke all on table public.dbs_control_client_note_revisions
  from public, anon, authenticated, service_role;
grant select, insert on table public.dbs_control_client_note_revisions to service_role;

create or replace function public.dbs_control_client_note_revision_on_update()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if old.content is distinct from new.content then
    insert into public.dbs_control_client_note_revisions (
      note_id, scope_key, client_id, work_order_id, previous_content, changed_by_user_id
    ) values (
      old.id, old.scope_key, old.client_id, old.work_order_id, old.content,
      coalesce(new.updated_by_user_id, old.created_by_user_id)
    );
  end if;
  return new;
end;
$$;

drop trigger if exists trg_dbs_control_client_note_revision
  on public.dbs_control_client_notes;
create trigger trg_dbs_control_client_note_revision
  after update of content on public.dbs_control_client_notes
  for each row
  when (old.content is distinct from new.content)
  execute function public.dbs_control_client_note_revision_on_update();

-- Reaplica a ACL mínima sem conceder DELETE ou TRUNCATE às tabelas do perfil.
revoke all on table
  public.dbs_control_client_notes,
  public.dbs_control_client_reminders,
  public.dbs_control_client_checklists,
  public.dbs_control_client_part_followups
from service_role;

grant select, insert, update on table
  public.dbs_control_client_notes,
  public.dbs_control_client_reminders,
  public.dbs_control_client_checklists,
  public.dbs_control_client_part_followups
to service_role;
