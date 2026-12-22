-- DBS Control · Perfil de clientes
-- Aditivo e isolado: não altera OS, estoque, snapshots nem filas de sincronização.
create table if not exists public.dbs_control_client_notes (
  id uuid primary key default gen_random_uuid(),
  scope_key text not null,
  client_id uuid not null references public.dbs_control_clients(id) on delete restrict,
  work_order_id uuid null references public.dbs_control_work_orders(id) on delete restrict,
  content text not null check (char_length(btrim(content)) between 1 and 6000),
  created_by_user_id uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table if not exists public.dbs_control_client_reminders (
  id uuid primary key default gen_random_uuid(),
  scope_key text not null,
  client_id uuid not null references public.dbs_control_clients(id) on delete restrict,
  work_order_id uuid null references public.dbs_control_work_orders(id) on delete restrict,
  title text not null check (char_length(btrim(title)) between 1 and 180),
  details text null check (details is null or char_length(details) <= 3000),
  due_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending','completed','cancelled')),
  created_by_user_id uuid not null references public.users(id) on delete restrict,
  assigned_to_user_id uuid not null references public.users(id) on delete restrict,
  notified_at timestamptz null,
  completed_at timestamptz null,
  updated_by_user_id uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.dbs_control_client_checklists (
  id uuid primary key default gen_random_uuid(),
  scope_key text not null,
  client_id uuid not null references public.dbs_control_clients(id) on delete restrict,
  work_order_id uuid null references public.dbs_control_work_orders(id) on delete restrict,
  title text not null check (char_length(btrim(title)) between 1 and 180),
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  status text not null default 'active' check (status in ('active','completed','archived')),
  version bigint not null default 1 check (version > 0),
  created_by_user_id uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_by_user_id uuid not null references public.users(id) on delete restrict,
  updated_at timestamptz not null default now()
);

create table if not exists public.dbs_control_client_part_followups (
  id uuid primary key default gen_random_uuid(),
  scope_key text not null,
  client_id uuid not null references public.dbs_control_clients(id) on delete restrict,
  work_order_id uuid null references public.dbs_control_work_orders(id) on delete restrict,
  part_id uuid null references public.dbs_control_parts(id) on delete set null,
  part_label text not null check (char_length(btrim(part_label)) between 1 and 180),
  reference_code text null check (reference_code is null or char_length(reference_code) <= 100),
  quantity numeric(12,3) not null default 1 check (quantity > 0 and quantity <= 999999),
  status text not null default 'pending' check (status in ('pending','requested','received','applied','cancelled')),
  notes text null check (notes is null or char_length(notes) <= 2000),
  created_by_user_id uuid not null references public.users(id) on delete restrict,
  updated_by_user_id uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists dbs_control_client_notes_scope_client_created_idx
  on public.dbs_control_client_notes (scope_key, client_id, created_at desc);
create index if not exists dbs_control_client_reminders_scope_client_due_idx
  on public.dbs_control_client_reminders (scope_key, client_id, due_at);
create index if not exists dbs_control_client_reminders_due_assignee_idx
  on public.dbs_control_client_reminders (assigned_to_user_id, due_at)
  where status = 'pending' and notified_at is null;
create index if not exists dbs_control_client_checklists_scope_client_created_idx
  on public.dbs_control_client_checklists (scope_key, client_id, created_at desc);
create index if not exists dbs_control_client_part_followups_scope_client_created_idx
  on public.dbs_control_client_part_followups (scope_key, client_id, created_at desc);
create index if not exists dbs_control_client_part_followups_work_order_idx
  on public.dbs_control_client_part_followups (work_order_id)
  where work_order_id is not null;

alter table public.dbs_control_client_notes enable row level security;
alter table public.dbs_control_client_reminders enable row level security;
alter table public.dbs_control_client_checklists enable row level security;
alter table public.dbs_control_client_part_followups enable row level security;

revoke all on table public.dbs_control_client_notes from public, anon, authenticated;
revoke all on table public.dbs_control_client_reminders from public, anon, authenticated;
revoke all on table public.dbs_control_client_checklists from public, anon, authenticated;
revoke all on table public.dbs_control_client_part_followups from public, anon, authenticated;

grant select, insert, update on table public.dbs_control_client_notes to service_role;
grant select, insert, update on table public.dbs_control_client_reminders to service_role;
grant select, insert, update on table public.dbs_control_client_checklists to service_role;
grant select, insert, update on table public.dbs_control_client_part_followups to service_role;

drop policy if exists dbs_control_client_notes_service_role on public.dbs_control_client_notes;
create policy dbs_control_client_notes_service_role on public.dbs_control_client_notes
  for all to service_role using (true) with check (true);
drop policy if exists dbs_control_client_reminders_service_role on public.dbs_control_client_reminders;
create policy dbs_control_client_reminders_service_role on public.dbs_control_client_reminders
  for all to service_role using (true) with check (true);
drop policy if exists dbs_control_client_checklists_service_role on public.dbs_control_client_checklists;
create policy dbs_control_client_checklists_service_role on public.dbs_control_client_checklists
  for all to service_role using (true) with check (true);
drop policy if exists dbs_control_client_part_followups_service_role on public.dbs_control_client_part_followups;
create policy dbs_control_client_part_followups_service_role on public.dbs_control_client_part_followups
  for all to service_role using (true) with check (true);
