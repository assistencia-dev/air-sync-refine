-- DBS Air | Cadastro compartilhado de responsabilidade técnica e ART.
-- Aditivo e idempotente: não altera OS, assinaturas, sincronização, estoque ou Ledger.
BEGIN;

CREATE TABLE IF NOT EXISTS public.dbs_control_technical_responsibility_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_key text NOT NULL UNIQUE CHECK (char_length(btrim(scope_key)) BETWEEN 3 AND 240),
  company_id uuid REFERENCES public.companies(id) ON DELETE RESTRICT,
  owner_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  responsible_name text NOT NULL CHECK (char_length(btrim(responsible_name)) BETWEEN 3 AND 180),
  professional_title text,
  council text NOT NULL CHECK (council IN ('CREA','CRT','CFT','OUTRO')),
  council_state text CHECK (council_state IS NULL OR council_state ~ '^[A-Z]{2}$'),
  registration_number text NOT NULL CHECK (char_length(btrim(registration_number)) BETWEEN 2 AND 80),
  art_number text,
  art_service_scope text CHECK (art_service_scope IS NULL OR art_service_scope IN ('pmoc','instalacao','reforma','todos')),
  art_client_id text,
  art_site_id text,
  art_applies_globally boolean NOT NULL DEFAULT false,
  art_scope_description text,
  art_valid_from date,
  art_valid_until date,
  art_records jsonb NOT NULL DEFAULT '[]'::jsonb,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (art_valid_from IS NULL OR art_valid_until IS NULL OR art_valid_until >= art_valid_from),
  CHECK (jsonb_typeof(art_records) = 'array' AND jsonb_array_length(art_records) <= 50),
  CHECK (
    art_number IS NULL OR (
      art_service_scope IS NOT NULL
      AND char_length(btrim(coalesce(art_scope_description,''))) >= 5
      AND (art_applies_globally OR art_client_id IS NOT NULL)
      AND (art_site_id IS NULL OR art_client_id IS NOT NULL)
      AND (NOT art_applies_globally OR art_service_scope = 'pmoc')
    )
  )
);

ALTER TABLE public.dbs_control_technical_responsibility_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dbs_control_technical_responsibility_profiles FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.dbs_control_technical_responsibility_profiles TO service_role;

COMMENT ON TABLE public.dbs_control_technical_responsibility_profiles IS
  'Cadastro compartilhado do responsável técnico DBS Air e da ART vinculada ao escopo do cliente/unidade/PMOC. Leitura e gravação pelo servidor autenticado, com validação de perfil.';
COMMENT ON COLUMN public.dbs_control_technical_responsibility_profiles.art_applies_globally IS
  'Quando verdadeiro, permite usar a ART apenas em OS identificadas como PMOC/preventiva, respeitando a validade cadastrada.';

NOTIFY pgrst, 'reload schema';
COMMIT;
