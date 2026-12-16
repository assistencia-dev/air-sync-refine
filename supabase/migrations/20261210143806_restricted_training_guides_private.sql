-- Private storage for the restricted operational training guide.
-- Intentionally seeded out-of-band after deployment: no guide text is committed
-- to the public Git repository or exposed through anon/authenticated SQL grants.
create table if not exists public.restricted_training_guides (
  guide_key text primary key,
  sections jsonb not null,
  updated_at timestamptz not null default now(),
  constraint restricted_training_guides_sections_array
    check (jsonb_typeof(sections) = 'array')
);

alter table public.restricted_training_guides enable row level security;

revoke all on table public.restricted_training_guides from public, anon, authenticated;
grant select, insert, update, delete on table public.restricted_training_guides to service_role;

comment on table public.restricted_training_guides is
  'Private server-only content for restricted DBS operational guides. No anon/authenticated policies.';
