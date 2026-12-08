-- DBS Air | Visitantes do Site
-- Armazena somente sessões pseudonimizadas após escolha explícita de analytics.
-- Sem IP completo, User-Agent bruto, GPS, conteúdo de formulário ou fingerprint.
begin;

create table if not exists public.relationship_visitor_sessions (
  id uuid primary key default gen_random_uuid(),
  session_hash text not null unique check (char_length(session_hash) = 64),
  visitor_hash text not null check (char_length(visitor_hash) = 64),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  landing_path text not null check (char_length(landing_path) between 1 and 300),
  last_path text not null check (char_length(last_path) between 1 and 300),
  visited_paths text[] not null default '{}'::text[],
  page_views integer not null default 1 check (page_views between 1 and 2000),
  referrer_host text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  device_class text not null default 'unknown'
    check (device_class in ('desktop','mobile','tablet','unknown')),
  browser_family text not null default 'other'
    check (browser_family in ('chrome','edge','firefox','safari','opera','other')),
  consent_version text not null default 'website-analytics-v1',
  analytics_consent_at timestamptz not null default now(),
  contact_intent boolean not null default false,
  contact_intent_at timestamptz,
  contact_intent_type text
    check (contact_intent_type is null or contact_intent_type in ('whatsapp','chat_widget')),
  identified_contact_id uuid references public.relationship_contacts(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists relationship_visitor_sessions_last_seen_idx
  on public.relationship_visitor_sessions(last_seen_at desc);
create index if not exists relationship_visitor_sessions_visitor_idx
  on public.relationship_visitor_sessions(visitor_hash, last_seen_at desc);
create index if not exists relationship_visitor_sessions_contact_idx
  on public.relationship_visitor_sessions(identified_contact_id)
  where identified_contact_id is not null;

alter table public.relationship_visitor_sessions enable row level security;
revoke all on table public.relationship_visitor_sessions from public, anon, authenticated;
grant select, insert, update, delete on table public.relationship_visitor_sessions to service_role;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'relationship_visitor_sessions'
      and policyname = 'relationship_visitor_sessions_service_role_only'
  ) then
    create policy relationship_visitor_sessions_service_role_only
      on public.relationship_visitor_sessions
      as permissive for all to service_role
      using (true) with check (true);
  end if;
end;
$$;

create or replace function public.relationship_visitor_record_event(
  p_action text,
  p_session_hash text,
  p_visitor_hash text,
  p_path text,
  p_referrer_host text,
  p_utm_source text,
  p_utm_medium text,
  p_utm_campaign text,
  p_device_class text,
  p_browser_family text,
  p_consent_version text,
  p_intent_type text
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  if p_action = 'session_start' then
    if p_consent_version <> 'website-analytics-v1' or p_path is null then
      return false;
    end if;

    insert into public.relationship_visitor_sessions (
      session_hash, visitor_hash, landing_path, last_path, visited_paths,
      referrer_host, utm_source, utm_medium, utm_campaign,
      device_class, browser_family, consent_version, analytics_consent_at
    ) values (
      p_session_hash, p_visitor_hash, p_path, p_path, array[p_path],
      p_referrer_host, p_utm_source, p_utm_medium, p_utm_campaign,
      p_device_class, p_browser_family, p_consent_version, now()
    )
    on conflict (session_hash) do update
      set last_seen_at = now(), last_path = excluded.last_path
      where public.relationship_visitor_sessions.visitor_hash = excluded.visitor_hash
    returning id into v_id;

    return v_id is not null;
  elsif p_action = 'page_view' then
    update public.relationship_visitor_sessions as session
    set last_seen_at = now(),
        last_path = p_path,
        page_views = least(session.page_views + 1, 2000),
        visited_paths = case
          when p_path is null or p_path = any(session.visited_paths) then session.visited_paths
          else (
            select coalesce(array_agg(recent.path order by recent.ordinality), '{}'::text[])
            from (
              select pages.path, pages.ordinality
              from unnest(session.visited_paths || array[p_path]) with ordinality as pages(path, ordinality)
              order by pages.ordinality desc
              limit 20
            ) as recent
          )
        end
    where session.session_hash = p_session_hash
      and session.visitor_hash = p_visitor_hash
      and session.analytics_consent_at is not null;
    return found;
  elsif p_action = 'contact_intent' then
    update public.relationship_visitor_sessions
    set last_seen_at = now(),
        contact_intent = true,
        contact_intent_at = coalesce(contact_intent_at, now()),
        contact_intent_type = p_intent_type
    where session_hash = p_session_hash
      and visitor_hash = p_visitor_hash
      and analytics_consent_at is not null;
    return found;
  end if;

  return false;
end;
$$;

revoke all on function public.relationship_visitor_record_event(
  text, text, text, text, text, text, text, text, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.relationship_visitor_record_event(
  text, text, text, text, text, text, text, text, text, text, text, text
) to service_role;

create or replace function public.relationship_visitor_analytics_summary(
  p_since timestamptz default now() - interval '30 days',
  p_limit integer default 100
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with scoped as (
    select *
    from public.relationship_visitor_sessions
    where last_seen_at >= coalesce(p_since, now() - interval '30 days')
  ),
  metrics as (
    select
      count(distinct visitor_hash)::integer as unique_visitors,
      count(*)::integer as sessions,
      coalesce(sum(page_views), 0)::integer as page_views,
      count(distinct visitor_hash) filter (where contact_intent)::integer as intent_visitors,
      count(distinct identified_contact_id) filter (where identified_contact_id is not null)::integer as identified_contacts
    from scoped
  ),
  recent as (
    select
      session.id,
      session.first_seen_at,
      session.last_seen_at,
      session.landing_path,
      session.last_path,
      session.visited_paths,
      session.page_views,
      session.referrer_host,
      session.utm_source,
      session.utm_medium,
      session.utm_campaign,
      session.device_class,
      session.browser_family,
      session.contact_intent,
      session.contact_intent_at,
      session.contact_intent_type,
      contact.full_name as contact_name,
      contact.company_name
    from scoped as session
    left join public.relationship_contacts as contact
      on contact.id = session.identified_contact_id
    order by session.last_seen_at desc
    limit greatest(1, least(coalesce(p_limit, 100), 100))
  )
  select jsonb_build_object(
    'uniqueVisitors', metrics.unique_visitors,
    'sessions', metrics.sessions,
    'pageViews', metrics.page_views,
    'intentVisitors', metrics.intent_visitors,
    'identifiedContacts', metrics.identified_contacts,
    'recentSessions', coalesce(
      (select jsonb_agg(to_jsonb(recent) order by recent.last_seen_at desc) from recent),
      '[]'::jsonb
    )
  )
  from metrics;
$$;

revoke all on function public.relationship_visitor_analytics_summary(timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.relationship_visitor_analytics_summary(timestamptz, integer)
  to service_role;

commit;
