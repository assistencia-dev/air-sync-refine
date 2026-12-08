-- DBS Air | Relacionamento
-- Fundação aditiva: captação, conversas, publicações, Radar, consentimentos e fila de e-mail.
-- Não altera nem substitui clientes, usuários, chamados, OS, RH, Financeiro, Ledger ou Outbox operacional.

CREATE TABLE IF NOT EXISTS public.relationship_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL CHECK (char_length(btrim(full_name)) BETWEEN 2 AND 180),
  email text,
  email_normalized text,
  company_name text,
  website text,
  website_normalized text,
  phone text,
  source_type text NOT NULL DEFAULT 'website'
    CHECK (source_type IN ('website', 'radar_keyword', 'manual', 'existing_client')),
  source_keyword text,
  source_url text,
  context_snippet text,
  linked_company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL,
  linked_client_id uuid REFERENCES public.dbs_control_clients(id) ON DELETE SET NULL,
  linked_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  funnel_status text NOT NULL DEFAULT 'new'
    CHECK (funnel_status IN ('new', 'qualified', 'meeting', 'proposal', 'won', 'lost')),
  lead_score integer NOT NULL DEFAULT 0 CHECK (lead_score BETWEEN 0 AND 100),
  email_opt_in boolean NOT NULL DEFAULT false,
  email_opt_in_at timestamptz,
  email_opt_in_source text,
  email_verified_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS relationship_contacts_created_idx
  ON public.relationship_contacts (created_at DESC);
CREATE INDEX IF NOT EXISTS relationship_contacts_pipeline_idx
  ON public.relationship_contacts (funnel_status, lead_score DESC, updated_at DESC);
CREATE INDEX IF NOT EXISTS relationship_contacts_company_idx
  ON public.relationship_contacts (linked_company_id, linked_client_id);
CREATE UNIQUE INDEX IF NOT EXISTS relationship_contacts_email_normalized_uidx
  ON public.relationship_contacts (email_normalized)
  WHERE email_normalized IS NOT NULL AND email_normalized <> '';
CREATE UNIQUE INDEX IF NOT EXISTS relationship_contacts_radar_website_uidx
  ON public.relationship_contacts (website_normalized)
  WHERE source_type = 'radar_keyword' AND website_normalized IS NOT NULL AND website_normalized <> '';

CREATE TABLE IF NOT EXISTS public.relationship_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.relationship_contacts(id) ON DELETE CASCADE,
  subject text NOT NULL DEFAULT 'Novo contato com a DBS',
  thread_type text NOT NULL DEFAULT 'commercial'
    CHECK (thread_type IN ('commercial', 'support', 'customer_success')),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'waiting_contact', 'resolved')),
  priority text NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high', 'critical')),
  assigned_admin_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  related_ticket_id uuid REFERENCES public.tickets(id) ON DELETE SET NULL,
  public_access_token_hash text UNIQUE,
  last_message_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS relationship_threads_inbox_idx
  ON public.relationship_threads (status, last_message_at DESC);
CREATE INDEX IF NOT EXISTS relationship_threads_contact_idx
  ON public.relationship_threads (contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS relationship_threads_ticket_idx
  ON public.relationship_threads (related_ticket_id)
  WHERE related_ticket_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.relationship_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES public.relationship_threads(id) ON DELETE CASCADE,
  sender_type text NOT NULL CHECK (sender_type IN ('visitor', 'client', 'admin', 'system')),
  sender_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  sender_name text NOT NULL,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 12000),
  is_internal_note boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS relationship_messages_thread_idx
  ON public.relationship_messages (thread_id, created_at);

CREATE TABLE IF NOT EXISTS public.relationship_search_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  keyword text NOT NULL CHECK (char_length(btrim(keyword)) BETWEEN 2 AND 180),
  location text,
  results_count integer NOT NULL DEFAULT 0 CHECK (results_count >= 0),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS relationship_search_history_created_idx
  ON public.relationship_search_history (created_at DESC);

CREATE TABLE IF NOT EXISTS public.relationship_blocked_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain text NOT NULL UNIQUE,
  category text NOT NULL DEFAULT 'other'
    CHECK (category IN ('job_board', 'news', 'directory', 'competitor', 'other')),
  reason text,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (domain = lower(domain) AND domain !~ '[/@:]')
);
CREATE INDEX IF NOT EXISTS relationship_blocked_domains_domain_idx
  ON public.relationship_blocked_domains (domain);

CREATE TABLE IF NOT EXISTS public.relationship_publications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 180),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 3 AND 12000),
  cta_text text,
  cta_url text,
  audience text NOT NULL DEFAULT 'subscribers'
    CHECK (audience IN ('all', 'leads', 'clients', 'subscribers')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  published_at timestamptz,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS relationship_publications_status_idx
  ON public.relationship_publications (status, published_at DESC);

CREATE TABLE IF NOT EXISTS public.relationship_publication_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publication_id uuid NOT NULL REFERENCES public.relationship_publications(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES public.relationship_contacts(id) ON DELETE SET NULL,
  channel text NOT NULL CHECK (channel IN ('email', 'push', 'in_app')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'read')),
  sent_at timestamptz,
  read_at timestamptz,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (publication_id, contact_id, channel)
);
CREATE INDEX IF NOT EXISTS relationship_publication_deliveries_publication_idx
  ON public.relationship_publication_deliveries (publication_id, channel, status);

CREATE TABLE IF NOT EXISTS public.relationship_push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.relationship_contacts(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  expiration_time bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS relationship_push_subscriptions_contact_idx
  ON public.relationship_push_subscriptions (contact_id)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.relationship_email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid REFERENCES public.relationship_contacts(id) ON DELETE SET NULL,
  thread_id uuid REFERENCES public.relationship_threads(id) ON DELETE SET NULL,
  publication_id uuid REFERENCES public.relationship_publications(id) ON DELETE SET NULL,
  to_email text NOT NULL,
  subject text NOT NULL,
  html_body text NOT NULL,
  message_kind text NOT NULL CHECK (message_kind IN ('new_lead', 'thread_reply', 'publication')),
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  resend_message_id text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS relationship_email_outbox_pending_idx
  ON public.relationship_email_outbox (created_at)
  WHERE status IN ('pending', 'failed');

CREATE TABLE IF NOT EXISTS public.relationship_module_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id = true),
  chat_online boolean NOT NULL DEFAULT true,
  welcome_message text NOT NULL DEFAULT 'Olá! Como podemos ajudar sua empresa?',
  business_hours_message text NOT NULL DEFAULT 'Recebemos sua mensagem. Nossa equipe responderá assim que possível.',
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.relationship_module_settings (id)
VALUES (true)
ON CONFLICT (id) DO NOTHING;

-- Toda a camada fica protegida. Visitantes escrevem somente por handlers server-side
-- que validam payload, honeypot e token de acesso; nunca recebem acesso direto às tabelas.
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'relationship_contacts',
    'relationship_threads',
    'relationship_messages',
    'relationship_search_history',
    'relationship_blocked_domains',
    'relationship_publications',
    'relationship_publication_deliveries',
    'relationship_push_subscriptions',
    'relationship_email_outbox',
    'relationship_module_settings'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING ((SELECT public.current_role_key()) = %L::public.role_key) WITH CHECK ((SELECT public.current_role_key()) = %L::public.role_key)',
      tbl || '_super_admin_all',
      tbl,
      'SUPER_ADMIN',
      'SUPER_ADMIN'
    );
  END LOOP;
END $$;

COMMENT ON TABLE public.relationship_contacts IS
  'Leads e contatos do módulo Relacionamento. Opt-in de e-mail é separado da origem do lead.';
COMMENT ON TABLE public.relationship_threads IS
  'Conversas próprias do módulo Relacionamento; não substituem public.tickets.';
COMMENT ON TABLE public.relationship_messages IS
  'Mensagens do Relacionamento; notas internas são protegidas por RLS administrativa.';
COMMENT ON TABLE public.relationship_email_outbox IS
  'Fila durável de e-mails transacionais/publicações com chave de idempotência.';
COMMENT ON TABLE public.relationship_push_subscriptions IS
  'Inscrições web push vinculadas a opt-in explícito e contato identificado.';
