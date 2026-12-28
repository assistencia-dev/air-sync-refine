-- Assinatura digital interna do Termo de Ciência de Jornada 5x2.
-- Modelo aditivo: não altera cadastros, ponto, folha, OS, autenticação ou RLS existentes.

CREATE TABLE IF NOT EXISTS public.rh_document_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_key text NOT NULL UNIQUE,
  title text NOT NULL,
  company_name text NOT NULL,
  company_cnpj text NOT NULL,
  effective_date date NOT NULL,
  document_version text NOT NULL,
  company_signature_name text,
  company_signature_data text,
  company_signed_at timestamptz,
  company_signed_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rh_document_campaigns_company_signature_pair_check
    CHECK (
      (company_signature_name IS NULL AND company_signature_data IS NULL AND company_signed_at IS NULL)
      OR
      (company_signature_name IS NOT NULL AND company_signature_data IS NOT NULL AND company_signed_at IS NOT NULL)
    )
);

CREATE TABLE IF NOT EXISTS public.rh_document_acknowledgements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.rh_document_campaigns(id) ON DELETE RESTRICT,
  employee_id uuid NOT NULL REFERENCES public.rh_employees(id) ON DELETE RESTRICT,
  employee_name_snapshot text NOT NULL,
  employee_cpf_snapshot text,
  status text NOT NULL DEFAULT 'pendente',
  employee_signature_data text,
  employee_signed_at timestamptz,
  employee_signed_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  final_pdf_storage_path text,
  pdf_generated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rh_document_acknowledgements_status_check
    CHECK (status IN ('pendente', 'assinado')),
  CONSTRAINT rh_document_acknowledgements_signature_pair_check
    CHECK (
      (status = 'pendente' AND employee_signature_data IS NULL AND employee_signed_at IS NULL)
      OR
      (status = 'assinado' AND employee_signature_data IS NOT NULL AND employee_signed_at IS NOT NULL)
    ),
  CONSTRAINT rh_document_acknowledgements_campaign_employee_key
    UNIQUE (campaign_id, employee_id)
);

CREATE INDEX IF NOT EXISTS rh_document_acknowledgements_campaign_status_idx
  ON public.rh_document_acknowledgements(campaign_id, status, employee_name_snapshot);

CREATE INDEX IF NOT EXISTS rh_document_acknowledgements_employee_idx
  ON public.rh_document_acknowledgements(employee_id, created_at DESC);

ALTER TABLE public.rh_document_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rh_document_acknowledgements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.rh_document_campaigns FROM anon, authenticated;
REVOKE ALL ON TABLE public.rh_document_acknowledgements FROM anon, authenticated;
GRANT ALL ON TABLE public.rh_document_campaigns TO service_role;
GRANT ALL ON TABLE public.rh_document_acknowledgements TO service_role;

COMMENT ON TABLE public.rh_document_campaigns IS
  'Campanhas de documentos RH assinados. Acesso somente por funções de servidor com autorização DBS.';
COMMENT ON TABLE public.rh_document_acknowledgements IS
  'Ciência individual por colaborador. O PDF final só é salvo após assinatura da empresa e do colaborador.';
