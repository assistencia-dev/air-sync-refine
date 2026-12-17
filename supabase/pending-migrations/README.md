# Migrations pendentes — não aplicar automaticamente

Este diretório guarda SQL que ainda não está registrado como aplicado no Supabase de produção. Os arquivos são preservados e cobertos pelos testes, mas ficam fora de `supabase/migrations/` para que o GitHub/Supabase não os execute automaticamente durante uma publicação de correção do aplicativo.

## Itens retidos

- `20261202190000_dbs_control_work_order_creator_backfill.sql`: preflight somente leitura identificou 174 OS elegíveis para preenchimento de `created_by_user_id`. É uma alteração de dados históricos e requer aprovação específica antes de ser promovida.
- `20261207110000_dbs_login_rate_limit_and_exact_identity.sql`: cria uma RPC de resolução de identidade. O código atual já mantém uma consulta alternativa quando a RPC não existe; portanto, a criação pode ser liberada em implantação de banco separada.

Para promover qualquer item, revisar novamente o SQL e o estado do banco, obter autorização e mover o arquivo de volta para `supabase/migrations/` em uma alteração própria.
