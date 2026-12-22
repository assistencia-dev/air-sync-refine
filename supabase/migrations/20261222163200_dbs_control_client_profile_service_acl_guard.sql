-- DBS Control · Perfil de clientes · ACL guard
-- Reaplica o conjunto mínimo de privilégios após os privilégios padrão do schema.
-- Não altera dados nem políticas de tabelas operacionais existentes.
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
