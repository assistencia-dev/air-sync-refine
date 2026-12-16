-- DBS Air | Radar comercial: guarda vários meios de contato com origem por campo.
-- Migration aditiva; não modifica contatos, OS ou módulos operacionais.
begin;

create table if not exists public.relationship_contact_methods (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.relationship_contacts(id) on delete cascade,
  method_type text not null check (method_type in ('email','phone')),
  value text not null check (char_length(btrim(value)) between 3 and 254),
  value_normalized text generated always as (lower(btrim(value))) stored,
  source_type text not null default 'company_website'
    check (source_type in ('serper_search','serper_places','company_website','manual')),
  source_url text,
  source_label text,
  confidence smallint not null default 70 check (confidence between 0 and 100),
  discovered_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint relationship_contact_methods_unique
    unique (contact_id, method_type, value_normalized)
);

create index if not exists relationship_contact_methods_contact_idx
  on public.relationship_contact_methods(contact_id, method_type, created_at desc);
create index if not exists relationship_contact_methods_value_idx
  on public.relationship_contact_methods(method_type, value_normalized);

alter table public.relationship_contact_methods enable row level security;
revoke all on table public.relationship_contact_methods from public, anon, authenticated;
grant select, insert, update, delete on table public.relationship_contact_methods to service_role;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'relationship_contact_methods'
      and policyname = 'relationship_contact_methods_service_role_only'
  ) then
    create policy relationship_contact_methods_service_role_only
      on public.relationship_contact_methods
      as permissive for all to service_role
      using (true) with check (true);
  end if;
end;
$$;

commit;
