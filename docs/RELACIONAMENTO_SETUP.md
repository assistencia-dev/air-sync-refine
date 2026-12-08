# DBS Air — Módulo Relacionamento

## Escopo desta branch
Esta implementação é aditiva. A camada `relationship_*` não substitui `dbs_control_clients`, `companies`, `users`, `tickets` ou `ticket_timeline`. O fluxo atual do Portal do Cliente e os chamados operacionais permanecem separados.

## Secrets necessários (configurar somente após revisão)
Supabase Edge Functions:
- `RESEND_API_KEY`: chave privada da API Resend.
- `RESEND_FROM_EMAIL`: remetente em domínio verificado no Resend.
- `RELATIONSHIP_INTERNAL_SECRET`: segredo aleatório compartilhado com o servidor do app para autenticar o processamento da fila e push.
- `RELATIONSHIP_ADMIN_EMAIL`: destino de alertas de novos contatos.
- `SEARCH_API_KEY`: chave da Serper para o Radar de Leads.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`: chaves Web Push (private key nunca vai ao browser).

Servidor do app:
- `RELATIONSHIP_INTERNAL_SECRET`: mesmo valor definido no Supabase.
- `RELATIONSHIP_ADMIN_EMAIL`: e-mail do Super Admin que recebe novos leads.

Frontend/build:
- `VITE_RELATIONSHIP_VAPID_PUBLIC_KEY`: chave pública VAPID correspondente; é pública, nunca usar a privada no frontend.

## Ativação
1. Revisar esta branch/PR e a migration aditiva.
2. Configurar os secrets no ambiente de preview isolado e no Supabase somente com autorização.
3. Aplicar a migration no ambiente de teste antes de produção.
4. Fazer deploy das Edge Functions `send-email-notification`, `radar-leads-search` e `send-relationship-push`.
5. Testar captação pública, autorização de e-mail, autorização push, notas internas, deduplicação, filtro de domínios, retries e publicação segmentada.
6. Só então aprovar migration/deploy de produção.

## Segurança e consentimento
- Lead de Radar não é inscrito em campanhas.
- E-mail promocional só é enviado quando `email_opt_in = true`.
- Resposta a uma conversa iniciada pelo usuário é transacional e não habilita campanhas.
- Web Push exige gesto explícito e permissão do navegador.
- Endereços de e-mail extraídos de snippets não são considerados verificados.
- Notas internas nunca entram no e-mail nem na conversa pública.
- O endpoint público usa token aleatório por conversa e honeypot; nunca expõe service role.
