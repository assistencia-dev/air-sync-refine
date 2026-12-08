-- DBS Air | Relacionamento: camada comercial e de comunicação isolada.
-- Somente objetos relationship_* são criados. Cadastro operacional, tickets,
-- OS, autenticação e tabelas de outros módulos não são alterados.
begin;

create table if not exists public.relationship_contacts (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (char_length(btrim(full_name)) between 2 and 160),
  email text,
  email_normalized text generated always as (nullif(lower(btrim(email)), '')) stored,
  company_name text,
  phone text,
  website text,
  website_domain text generated always as (
    nullif(
      lower(
        regexp_replace(
          regexp_replace(split_part(regexp_replace(btrim(coalesce(website, '')), '^https?://', '', 'i'), '/', 1), '^www\.', '', 'i'),
          ':[0-9]+$', ''
        )
      ), ''
    )
  ) stored,
  lifecycle_status text not null default 'prospect'
    check (lifecycle_status in ('prospect','customer','inactive')),
  funnel_status text not null default 'new'
    check (funnel_status in ('new','qualified','meeting','proposal','won','lost')),
  source_type text not null default 'manual'
    check (source_type in ('website_chat','site_form','radar_keyword','manual','referral','imported')),
  source_url text,
  search_keyword text,
  search_location text,
  context_snippet text,
  lead_score integer not null default 0 check (lead_score between 0 and 100),
  internal_notes text,
  linked_client_id uuid references public.dbs_control_clients(id) on delete set null,
  last_activity_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists relationship_contacts_email_unique_idx
  on public.relationship_contacts(email_normalized)
  where email_normalized is not null;
create index if not exists relationship_contacts_funnel_created_idx
  on public.relationship_contacts(funnel_status, created_at desc);
create index if not exists relationship_contacts_source_created_idx
  on public.relationship_contacts(source_type, created_at desc);
create index if not exists relationship_contacts_website_domain_idx
  on public.relationship_contacts(website_domain)
  where website_domain is not null;

create table if not exists public.relationship_conversations (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid references public.relationship_contacts(id) on delete set null,
  ticket_id uuid references public.tickets(id) on delete set null,
  public_access_token_hash text unique,
  thread_type text not null default 'commercial'
    check (thread_type in ('commercial','relationship','support_link')),
  subject text not null default 'Conversa com a DBS',
  status text not null default 'open'
    check (status in ('open','waiting_dbs','waiting_contact','closed')),
  assigned_user_id uuid references public.users(id) on delete set null,
  source_type text not null default 'website_chat',
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists relationship_conversations_status_activity_idx
  on public.relationship_conversations(status, last_message_at desc);
create index if not exists relationship_conversations_contact_idx
  on public.relationship_conversations(contact_id, last_message_at desc);
create unique index if not exists relationship_conversations_ticket_unique_idx
  on public.relationship_conversations(ticket_id) where ticket_id is not null;

create table if not exists public.relationship_conversation_access_links (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.relationship_conversations(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists relationship_conversation_access_links_expiry_idx
  on public.relationship_conversation_access_links(conversation_id, expires_at desc);

create table if not exists public.relationship_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.relationship_conversations(id) on delete cascade,
  sender_type text not null check (sender_type in ('visitor','client','admin','system')),
  sender_user_id uuid references public.users(id) on delete set null,
  body text not null check (char_length(btrim(body)) between 1 and 12000),
  visibility text not null default 'public' check (visibility in ('public','internal')),
  created_at timestamptz not null default now()
);
create index if not exists relationship_messages_conversation_created_idx
  on public.relationship_messages(conversation_id, created_at asc);

create table if not exists public.relationship_contact_consents (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.relationship_contacts(id) on delete cascade,
  channel text not null check (channel in ('email_marketing','browser_push')),
  granted boolean not null default true,
  consented_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  source text not null default 'website',
  evidence jsonb not null default '{}'::jsonb,
  unique(contact_id, channel)
);

create table if not exists public.relationship_subscriptions (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.relationship_contacts(id) on delete cascade,
  channel text not null check (channel in ('email','push')),
  email text,
  endpoint text,
  p256dh text,
  auth_key text,
  active boolean not null default true,
  email_verified_at timestamptz,
  unsubscribe_token text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint relationship_subscription_channel_shape check (
    (channel = 'email' and email is not null and endpoint is null and p256dh is null and auth_key is null)
    or
    (channel = 'push' and endpoint is not null and p256dh is not null and auth_key is not null)
  )
);
create unique index if not exists relationship_subscriptions_email_unique_idx
  on public.relationship_subscriptions(contact_id, lower(email))
  where channel = 'email';
create unique index if not exists relationship_subscriptions_push_endpoint_unique_idx
  on public.relationship_subscriptions(endpoint);
create index if not exists relationship_subscriptions_active_channel_idx
  on public.relationship_subscriptions(channel, active);

create table if not exists public.relationship_email_verifications (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.relationship_subscriptions(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.relationship_publications (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 3 and 180),
  summary text,
  body text not null check (char_length(btrim(body)) between 1 and 12000),
  cta_text text,
  cta_url text,
  audience text not null default 'all'
    check (audience in ('all','subscribers','leads','customers','specific_contact')),
  target_contact_id uuid references public.relationship_contacts(id) on delete set null,
  send_email boolean not null default false,
  send_push boolean not null default false,
  status text not null default 'draft' check (status in ('draft','published','archived')),
  published_at timestamptz,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint relationship_publications_specific_target_check
    check (audience <> 'specific_contact' or target_contact_id is not null)
);
create index if not exists relationship_publications_status_created_idx
  on public.relationship_publications(status, created_at desc);

create table if not exists public.relationship_notifications (
  id uuid primary key default gen_random_uuid(),
  publication_id uuid references public.relationship_publications(id) on delete set null,
  contact_id uuid references public.relationship_contacts(id) on delete cascade,
  title text not null,
  body text not null,
  cta_text text,
  cta_url text,
  created_at timestamptz not null default now()
);
create index if not exists relationship_notifications_contact_created_idx
  on public.relationship_notifications(contact_id, created_at desc);

create table if not exists public.relationship_notification_reads (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.relationship_notifications(id) on delete cascade,
  contact_id uuid references public.relationship_contacts(id) on delete cascade,
  user_id uuid references public.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  constraint relationship_notification_read_identity_check
    check (contact_id is not null or user_id is not null)
);
create unique index if not exists relationship_notification_reads_contact_unique_idx
  on public.relationship_notification_reads(notification_id, contact_id) where contact_id is not null;
create unique index if not exists relationship_notification_reads_user_unique_idx
  on public.relationship_notification_reads(notification_id, user_id) where user_id is not null;

create table if not exists public.relationship_email_outbox (
  id uuid primary key default gen_random_uuid(),
  event_type text not null check (event_type in ('new_lead','conversation_reply','visitor_message','email_verification','campaign')),
  recipient_email text,
  subject text not null,
  payload jsonb not null default '{}'::jsonb,
  idempotency_key text not null unique,
  status text not null default 'pending' check (status in ('pending','processing','sent','failed')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  worker_id text,
  provider_message_id text,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists relationship_email_outbox_pending_idx
  on public.relationship_email_outbox(status, available_at, created_at)
  where status in ('pending','failed');

create table if not exists public.relationship_push_outbox (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.relationship_subscriptions(id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  idempotency_key text not null unique,
  status text not null default 'pending' check (status in ('pending','processing','sent','failed')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  worker_id text,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists relationship_push_outbox_pending_idx
  on public.relationship_push_outbox(status, available_at, created_at)
  where status in ('pending','failed');

create table if not exists public.relationship_radar_searches (
  id uuid primary key default gen_random_uuid(),
  keyword text not null check (char_length(btrim(keyword)) between 2 and 180),
  location text,
  results_count integer not null default 0,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists relationship_radar_searches_created_idx
  on public.relationship_radar_searches(created_at desc);

create table if not exists public.relationship_blocked_domains (
  id uuid primary key default gen_random_uuid(),
  domain text not null,
  domain_normalized text generated always as (
    lower(regexp_replace(regexp_replace(regexp_replace(btrim(domain), '^https?://', '', 'i'), '^www\.', '', 'i'), '/.*$', ''))
  ) stored,
  category text not null default 'other'
    check (category in ('job_board','news','directory','competitor','other')),
  reason text,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint relationship_blocked_domain_nonempty check (char_length(btrim(domain)) between 3 and 253),
  unique(domain_normalized)
);

create table if not exists public.relationship_settings (
  id boolean primary key default true check (id = true),
  chat_online boolean not null default true,
  welcome_message text not null default 'Olá! Como podemos ajudar sua empresa?',
  offline_message text not null default 'Nossa equipe está temporariamente indisponível. Deixe sua mensagem e retornaremos.',
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.relationship_settings(id) values (true)
on conflict (id) do nothing;

create table if not exists public.relationship_intake_rate_limits (
  ip_hash text primary key,
  window_started_at timestamptz not null default now(),
  request_count integer not null default 0,
  updated_at timestamptz not null default now()
);

create or replace function public.relationship_consume_intake_limit(
  p_ip_hash text,
  p_limit integer default 8,
  p_window_minutes integer default 60
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  insert into public.relationship_intake_rate_limits(ip_hash, window_started_at, request_count, updated_at)
  values (p_ip_hash, now(), 1, now())
  on conflict (ip_hash) do update
    set request_count = case
      when public.relationship_intake_rate_limits.window_started_at < now() - make_interval(mins => p_window_minutes) then 1
      else public.relationship_intake_rate_limits.request_count + 1
    end,
    window_started_at = case
      when public.relationship_intake_rate_limits.window_started_at < now() - make_interval(mins => p_window_minutes) then now()
      else public.relationship_intake_rate_limits.window_started_at
    end,
    updated_at = now()
  returning request_count into v_count;
  return v_count <= greatest(1, least(p_limit, 30));
end;
$$;
revoke all on function public.relationship_consume_intake_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.relationship_consume_intake_limit(text, integer, integer) to service_role;

create or replace function public.relationship_touch_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.relationship_enqueue_contact_email()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.source_type = 'site_form' and new.email_normalized is not null then
    insert into public.relationship_email_outbox(
      event_type, recipient_email, subject, payload, idempotency_key
    ) values (
      'new_lead', null, 'Novo contato pelo site DBS Air',
      jsonb_build_object(
        'contact_id', new.id,
        'name', new.full_name,
        'email', new.email,
        'company', new.company_name,
        'phone', new.phone,
        'source', new.source_type,
        'source_url', new.source_url
      ),
      'new-lead/' || new.id::text
    )
    on conflict (idempotency_key) do nothing;
  end if;
  return new;
end;
$$;

create or replace function public.relationship_enqueue_public_reply()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_contact public.relationship_contacts%rowtype;
  v_thread public.relationship_conversations%rowtype;
  v_access_token text;
begin
  if new.sender_type = 'admin' and new.visibility = 'public' then
    select * into v_thread from public.relationship_conversations where id = new.conversation_id;
    if v_thread.contact_id is not null then
      select * into v_contact from public.relationship_contacts where id = v_thread.contact_id;
      if v_contact.email_normalized is not null then
        v_access_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
        insert into public.relationship_conversation_access_links(conversation_id, token_hash, expires_at)
        values (
          v_thread.id,
          encode(extensions.digest(convert_to(v_access_token, 'UTF8'), 'sha256'), 'hex'),
          now() + interval '30 days'
        );
        insert into public.relationship_email_outbox(
          event_type, recipient_email, subject, payload, idempotency_key
        ) values (
          'conversation_reply', v_contact.email,
          'A DBS Air respondeu sua mensagem',
          jsonb_build_object(
            'contact_name', v_contact.full_name,
            'conversation_id', v_thread.id,
            'subject', v_thread.subject,
            'message', new.body,
            'access_token', v_access_token
          ),
          'conversation-reply/' || new.id::text
        )
        on conflict (idempotency_key) do nothing;
      end if;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.relationship_enqueue_visitor_reply()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$$
declare
  v_thread public.relationship_conversations%rowtype;
  v_contact public.relationship_contacts%rowtype;
begin
  if new.sender_type = 'visitor' and new.visibility = 'public' then
    select * into v_thread from public.relationship_conversations where id = new.conversation_id;
    if v_thread.contact_id is not null then
      select * into v_contact from public.relationship_contacts where id = v_thread.contact_id;
      insert into public.relationship_email_outbox(
        event_type, recipient_email, subject, payload, idempotency_key
      ) values (
        'visitor_message', null, 'Nova mensagem recebida pelo site DBS Air',
        jsonb_build_object(
          'contact_id', v_contact.id,
          'name', v_contact.full_name,
          'email', v_contact.email,
          'company', v_contact.company_name,
          'conversation_id', v_thread.id,
          'subject', v_thread.subject,
          'message', new.body
        ),
        'visitor-message/' || new.id::text
      )
      on conflict (idempotency_key) do nothing;
    end if;
  end if;
  return new;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'relationship_contacts_touch_updated_at') then
    create trigger relationship_contacts_touch_updated_at
      before update on public.relationship_contacts
      for each row execute function public.relationship_touch_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'relationship_subscriptions_touch_updated_at') then
    create trigger relationship_subscriptions_touch_updated_at
      before update on public.relationship_subscriptions
      for each row execute function public.relationship_touch_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'relationship_publications_touch_updated_at') then
    create trigger relationship_publications_touch_updated_at
      before update on public.relationship_publications
      for each row execute function public.relationship_touch_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'relationship_enqueue_contact_email_trigger') then
    create trigger relationship_enqueue_contact_email_trigger
      after insert on public.relationship_contacts
      for each row execute function public.relationship_enqueue_contact_email();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'relationship_enqueue_public_reply_trigger') then
    create trigger relationship_enqueue_public_reply_trigger
      after insert on public.relationship_messages
      for each row execute function public.relationship_enqueue_public_reply();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'relationship_enqueue_visitor_reply_trigger') then
    create trigger relationship_enqueue_visitor_reply_trigger
      after insert on public.relationship_messages
      for each row execute function public.relationship_enqueue_visitor_reply();
  end if;
end;
$$;

revoke all on function public.relationship_enqueue_contact_email() from public, anon, authenticated;
revoke all on function public.relationship_enqueue_public_reply() from public, anon, authenticated;
revoke all on function public.relationship_enqueue_visitor_reply() from public, anon, authenticated;
revoke all on function public.relationship_touch_updated_at() from public, anon, authenticated;

do $$
declare
  t text;
  tables text[] := array[
    'relationship_contacts',
    'relationship_conversations',
    'relationship_conversation_access_links',
    'relationship_messages',
    'relationship_contact_consents',
    'relationship_subscriptions',
    'relationship_email_verifications',
    'relationship_publications',
    'relationship_notifications',
    'relationship_notification_reads',
    'relationship_email_outbox',
    'relationship_push_outbox',
    'relationship_radar_searches',
    'relationship_blocked_domains',
    'relationship_settings',
    'relationship_intake_rate_limits'
  ];
begin
  foreach t in array tables loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    if not exists (
      select 1 from pg_policies where schemaname = 'public' and tablename = t
        and policyname = 'relationship_super_admin_all'
    ) then
      execute format(
        'create policy relationship_super_admin_all on public.%I for all to authenticated using ((select public.current_role_key()) = %L::public.role_key) with check ((select public.current_role_key()) = %L::public.role_key)',
        t, 'SUPER_ADMIN', 'SUPER_ADMIN'
      );
    end if;
  end loop;
end;
$$;

commit;
