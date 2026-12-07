-- Gestão do cadastro de clientes: campos aditivos para endereço, contato e ciclo de vida.
-- Não remove nem altera clientes, OS, equipamentos, unidades ou vínculos existentes.
ALTER TABLE public.dbs_control_clients
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS contact_name text,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS dbs_control_clients_active_updated_idx
  ON public.dbs_control_clients (updated_at DESC)
  WHERE deleted_at IS NULL;

COMMENT ON COLUMN public.dbs_control_clients.archived_at IS
  'Data de arquivamento lógico do cliente; referências históricas são preservadas.';
COMMENT ON COLUMN public.dbs_control_clients.deleted_at IS
  'Data de exclusão lógica do cadastro; nenhum vínculo ou histórico é removido.';
