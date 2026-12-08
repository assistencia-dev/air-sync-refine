# Ativação do módulo Relacionamento — DBS Air

Este documento descreve a ativação da implementação da branch `fix/relationship-chat-support-identity-20261208`.
A implementação é aditiva. A migração **não deve ser aplicada** até aprovação explícita e validação do PR.

## Projeto obrigatório

- Supabase canônico: `gdglototcrehvhkvcqsq`
- URL do site publicada: `https://air-sync-refine.lovable.app`
- Não altere `src/integrations/supabase/project-config.ts`, arquivos de ambiente, nem `supabase/config.toml`.

## Segredo SSR do aplicativo

As funções administrativas do módulo também executam no servidor TanStack do portal e reutilizam o cliente seguro já existente. Esse runtime precisa ter `DBS_SUPABASE_SERVICE_ROLE_KEY` configurado como Secret do servidor no ambiente de hospedagem do portal (valor do projeto canônico). Não use prefixo `VITE_` e nunca disponibilize essa chave ao navegador. Caso esse Secret já esteja configurado para os módulos administrativos atuais, não é necessário criar outro.

## Secrets necessários (configurar diretamente no Supabase)

Nunca coloque esses valores em arquivos versionados, prompts públicos ou no frontend.

| Secret | Uso |
|---|---|
| `RESEND_API_KEY` | Chave privada da API do Resend, lida somente por `relationship-dispatch` |
| `RELATIONSHIP_FROM_EMAIL` | Remetente pertencente a um domínio verificado no Resend |
| `RELATIONSHIP_ADMIN_EMAIL` | Caixa que recebe novos contatos e mensagens de visitantes |
| `RELATIONSHIP_SITE_URL` | URL pública oficial, sem barra final |
| `RELATIONSHIP_ALLOWED_ORIGINS` | Origens exatas separadas por vírgula (por padrão apenas o domínio Lovable oficial; inclua outros domínios apenas se aprovados) |
| `RELATIONSHIP_RATE_LIMIT_SALT` | Segredo aleatório forte usado para gerar hash do IP no limite de captação |
| `SEARCH_API_KEY` | Chave privada do Serper.dev para o Radar de Leads |
| `RELATIONSHIP_VAPID_PUBLIC_KEY` | Chave pública VAPID, entregue ao navegador |
| `RELATIONSHIP_VAPID_PRIVATE_KEY` | Chave privada VAPID, usada somente por `relationship-dispatch` |
| `RELATIONSHIP_VAPID_SUBJECT` | Identificação de contato do operador Push, normalmente `mailto:` com endereço monitorado |

O Supabase fornece `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` ao runtime das Edge Functions. Não copie a service role key para o frontend.

## Pré-requisitos externos

1. No Resend, verificar o domínio/remetente e publicar os registros DNS SPF e DKIM recomendados pelo provedor; publicar também política DMARC apropriada ao domínio.
2. Criar uma chave de API do Serper.dev para o Radar. O Radar só pesquisa quando `SEARCH_API_KEY` existe.
3. Gerar um par VAPID (por exemplo, com `npx web-push generate-vapid-keys`) e guardar a chave privada somente nos Secrets. Push permanece desabilitado até existir um par válido.
4. Escolher a caixa do Super Admin que receberá alertas e informar em `RELATIONSHIP_ADMIN_EMAIL`.

## Enriquecimento do Radar de Leads

- A busca web continua usando a API de pesquisa do Serper.
- Quando a pesquisa contém uma região, o Radar também consulta o endpoint Places para obter telefones e sites de perfis locais. Essa segunda chamada consome um crédito adicional do Serper por pesquisa regional.
- Para até 8 resultados por busca, o Radar visita somente a página inicial e até duas páginas públicas de contato do mesmo domínio, procurando e-mail e telefone publicados.
- O enriquecimento aceita somente HTTPS, limita cada página a 384 KiB e 4 segundos, não envia formulários nem tenta acessar áreas autenticadas.
- Telefones e e-mails são sugestões extraídas de fontes públicas e permanecem identificados como não verificados. A equipe deve confirmar o contato antes de iniciar campanhas.

## Pesquisa de conteúdo técnico e newsletter

A Edge Function `relationship-content-research` reutiliza a mesma `SEARCH_API_KEY` da Serper e consulta uma vertical por ação: `/news`, `/scholar` ou `/search`. O resultado contém título, trecho, veículo/autor, data e URL original. Uma pesquisa usa uma chamada da Serper; a resposta informa os créditos do provedor quando disponíveis. A pesquisa não copia páginas completas nem cria afirmações técnicas sem fonte.

A tela de Publicações permite selecionar referências e preparar um rascunho editorial com links para os materiais originais. O rascunho começa com o envio desativado e o público "Inscritos ativos"; o Super Admin precisa abrir as fontes, revisar e decidir quando publicar.

A fila existente do Resend só enfileira campanhas para inscrições de e-mail ativas, verificadas e com consentimento `email_marketing` concedido. Os e-mails públicos do Radar são contatos de prospecção separados e não são inscritos automaticamente. A pesquisa/seleção de conteúdo ainda não agenda sozinha uma rotina recorrente; a publicação aprovada pode disparar a campanha pelo fluxo atual.

## Vários contatos por empresa (Radar comercial)

A migration adicional `20261208150000_relationship_contact_methods.sql` cria a tabela privada `relationship_contact_methods`. Ela armazena vários e-mails e telefones ligados à mesma empresa, com tipo de fonte, URL de evidência, indicador de confiança e data de descoberta. O campo primário antigo `relationship_contacts.email/phone` permanece para compatibilidade com o CRM; a nova tabela complementa, não substitui, esses campos.

Fontes identificadas:
- `serper_search`: dado visível no resultado de pesquisa;
- `serper_places`: telefone público de perfil local do Google;
- `company_website`: dado extraído do site e de páginas públicas de contato;
- `manual`: dado corrigido/informado pela equipe.

O indicador de confiança descreve a natureza da fonte, não verifica se o endereço recebe e-mail. Todo contato importado continua marcado como público e não verificado; a equipe deve conferir antes de qualquer abordagem. A tabela só concede acesso ao papel interno de serviço e não fica acessível diretamente ao navegador.

## Migração aditiva

Arquivos: `supabase/migrations/20261208040000_relationship_foundation.sql` e `supabase/migrations/20261208093000_relationship_chat_identity_support.sql`

A migração inicial cria somente tabelas, índices, funções e triggers `relationship_*`. A segunda adiciona `portal_user_id`, índices de unicidade para continuidade segura e amplia a notificação de mensagens para incluir clientes autenticados. Nenhuma delas remove tabelas/linhas do cadastro de clientes, chamados, OS, assinaturas, estoque, Financeiro, RH, Treasury ou Outbox operacional.

Aplicar somente após aprovação e confirmação do alvo `gdglototcrehvhkvcqsq`. Não aplicar em outro projeto.

## Edge Functions

Deploy no projeto Supabase canônico somente após aprovação:

- Com autenticação JWT desabilitada no gateway porque são endpoints públicos com validação própria: `relationship-public-intake`, `relationship-public-conversation`, `relationship-public-config`. O acesso a conversas exige token aleatório de alta entropia; e-mail/push requerem consentimento; captação tem honeypot e rate limit.
- Manter verificação JWT habilitada: `relationship-radar-search` e `relationship-dispatch`. O Radar confere o usuário autenticado e o papel `SUPER_ADMIN`; o despachante só aceita Super Admin ou chamada interna com service role.

Não desabilite a verificação JWT do Radar nem do despachante.

## Validação antes de liberar

1. Confirmar migração e RLS em todas as tabelas `relationship_*`; leitura/escrita de usuários comuns deve ser negada.
2. Confirmar que um envio público gera lead, conversa e mensagem, além de alerta na fila para o Super Admin.
3. Confirmar que nota interna não aparece no endpoint público e não cria e-mail de resposta.
4. Confirmar que resposta pública gera link de acesso temporário, com token armazenado apenas como hash e prazo de 30 dias.
5. Confirmar que o Portal do Cliente lista apenas avisos destinados ao cadastro autenticado e abre o conteúdo integral do artigo publicado.
6. Confirmar que o cliente consegue marcar o aviso como lido e que a contagem de não lidas é atualizada.
7. Confirmar que um push abre o aviso e artigo correspondentes; quando o site já estiver aberto, a aba existente deve navegar para o conteúdo.
8. Confirmar que cliente não consegue consultar artigo por ID de notificação pertencente a outro contato nem conteúdo em rascunho/arquivado.
9. Confirmar o link de primeiro acesso por e-mail, retomada por e-mail sem novo lead e persistência da conversa no mesmo navegador após confirmação.
10. Confirmar que clientes autenticados veem somente conversas dos chamados criados por seu próprio usuário; respostas públicas devem aparecer no portal e alertar o Super Admin.
11. Confirmar que a fila mantém falhas e permite reprocessamento Resend sem duplicar o lead ou a conversa.
12. Confirmar inscrição de e-mail apenas após opt-in e verificação; cancelamento interrompe campanhas.
13. Confirmar push somente depois de clique/permissão explícita e consentimento separado.
14. Confirmar que Radar bloqueia domínios permanentes e exclusões temporárias no servidor, rejeita duplicados e diferencia chave inválida, quota, limite e indisponibilidade da Serper.
15. Confirmar o vínculo de um lead a um cliente existente sem criar ou alterar o registro de `dbs_control_clients`.
16. Conferir desktop/mobile e confirmar que Treinamento continua como último item do menu principal.

## Importante

Código na branch não significa que o portal publicado já esteja ativo. A migração, deploy das Edge Functions e configuração de Secrets são etapas separadas. Nenhuma delas foi executada por esta implementação.
