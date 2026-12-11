# Arquitetura do DBS Air

**Atualizado em:** 11 de dezembro de 2026  
**Projeto Supabase canônico:** gdglototcrehvhkvcqsq  
**Publicação:** Lovable — https://air-sync-refine.lovable.app/

Este documento descreve o sistema pelo código atual. Para regras obrigatórias de contribuição, prevalece AGENTS.md. Para histórico operacional e decisões já tomadas, consulte DBS_AIR_EXECUTION_REGISTER.md.

## 1. Visão geral

O DBS Air é um ERP operacional B2B para manutenção de climatização. A aplicação combina:

- React + TypeScript, TanStack Start/Router, TanStack Query e Vite;
- Supabase PostgreSQL, Auth, Storage, RPCs e Edge Functions;
- rotas React em src/routes/ e funções server-side por domínio em src/lib/;
- módulos HTML/JavaScript em public/, incluindo a interface legada do DBS Control;
- IndexedDB e service worker para o conjunto limitado de recursos offline.

A aplicação publicada e o código-fonte são o mesmo produto, mas o fluxo de deploy é separado: GitHub main é a fonte da verdade, e a publicação é executada pelo Lovable somente após validação e autorização.

## 2. Camadas e fluxo de requisição

### 2.1 Interface e rotas

src/routes/__root.tsx define o shell React, QueryClientProvider, metadados globais, captura de erro e registro do service worker. TanStack Router usa rotas por arquivo em src/routes/.

A rota pai src/routes/_authenticated/route.tsx valida a sessão Supabase e resolve redirecionamentos para o portal adequado. Rotas administrativas e operacionais consultam perfil, papel e escopo em funções próprias; a rota não é a única barreira de segurança.

### 2.2 Cliente Supabase e middleware

- src/integrations/supabase/project-config.ts contém DBS_SUPABASE_URL e DBS_SUPABASE_PUBLISHABLE_KEY. Esses valores correspondem ao projeto oficial gdglototcrehvhkvcqsq.
- src/integrations/supabase/client.ts cria o cliente browser com a chave publishable e sessão do usuário.
- src/integrations/supabase/auth-middleware.ts recebe Bearer token das server functions, valida a sessão com auth.getUser(token) no Supabase canônico e confirma um perfil ativo em public.users.
- src/integrations/supabase/client.server.ts cria o cliente administrativo server-only com chave secreta obtida do ambiente de hospedagem. Essa chave ignora RLS e nunca pode ir para o navegador, logs de resposta, documentação com valor real ou repositório.

O .env versionado é mantido alinhado ao projeto oficial conforme AGENTS.md, mas os clientes da aplicação leem a configuração pública de project-config.ts. Nunca coloque service_role ou outro segredo no .env público, no .env.example ou no frontend.

### 2.3 Server functions e autorização

As operações de backend vivem em src/lib/*.functions.ts e usam createServerFn do TanStack Start. A autenticação comum é validada por requireSupabaseAuth. Cada domínio também aplica regras próprias — usuário ativo, papel permitido, vínculo de colaborador, cliente, unidade/base e escopo da operação.

Há operações que consultam usando o cliente de usuário e ficam sujeitas a RLS; outras carregam o cliente administrativo do servidor. Como service role ignora RLS, as verificações explícitas de papel e escopo dentro dessas funções são obrigatórias. Não remova helpers de domínio nem simplifique a autorização sem revisar todos os consumidores e testes.

## 3. DBS Control e iframe legado

A rota React src/routes/_authenticated/dbs-control.tsx carrega public/dbs-control.html em um iframe same-origin. O HTML e seus scripts continuam sendo uma interface operacional ativa; não devem ser removidos nem reescritos em uma tarefa de documentação.

O componente React pai coordena sessão, permissões, dados de nuvem, sincronização e ações de domínio. A comunicação usa postMessage com window.location.origin. O listener valida event.origin e também event.source contra contentWindow do iframe. Esse limite evita aceitar mensagens de outro site ou de outra janela.

A UI legada continua responsável por partes da experiência operacional. Funções server-side em src/lib/dbs-control.functions.ts executam leituras e comandos autenticados, inclusive uploads, consultas de OS, histórico, resumos e sincronização.

## 4. Modelo de dados: relacional, snapshot e histórico

O DBS Control não é mais um ERP inteiro armazenado em um único JSON.

O núcleo relacional inclui tabelas como:

- dbs_control_clients, dbs_control_sites e dbs_control_equipment;
- dbs_control_service_catalog e dbs_control_parts;
- dbs_control_work_orders;
- dbs_control_work_order_equipment e dbs_control_work_order_parts;
- estruturas de histórico, anexos/evidências e operação relacionadas às OS.

dbs_control_work_orders é consultada diretamente pelas funções de servidor para leituras operacionais, auditoria e cursor de sincronização. A OS mantém versão e dados de execução; vínculos e evidências não devem ser descartados para simplificar o armazenamento.

O snapshot legado permanece como caminho de compatibilidade/recuperação. A RPC dbs_control_save_snapshot_safe_v2 é um alias/wrapper para a função safe anterior. Não conclua que o snapshot pode ser removido apenas porque as tabelas relacionais existem: primeiro identifique chamadas, consumidores, leitores antigos, importação, recuperação e sincronização.

## 5. Escrita por delta, controle de versão e Outbox

O fluxo de comandos relacionais usa:

1. chave de idempotência para identificar reenvios da mesma intenção;
2. aggregate type / aggregate id e expected_version para evitar aplicar alterações sobre uma versão inesperada;
3. payload e hash para registrar a intenção recebida;
4. estado do comando (aplicado, conflito ou falha) e evento durável de Outbox;
5. histórico e versão canônica da OS como trilha operacional.

As estruturas centrais incluem dbs_control_sync_commands e dbs_control_outbox. O banco controla os comandos com RPCs e transações; o navegador não deve substituir uma versão atual por um snapshot antigo nem descartar silenciosamente conflitos.

### 5.1 Worker

A Edge Function supabase/functions/dbs-control-outbox-worker/index.ts:

- aceita apenas GET/POST;
- depende obrigatoriamente de verify_jwt = true no gateway;
- compara o Bearer recebido com SUPABASE_SERVICE_ROLE_KEY do ambiente;
- reivindica lote pela RPC dbs_control_claim_outbox;
- verifica a versão canônica de agregados de OS;
- confirma processamento pela RPC dbs_control_complete_outbox;
- aplica retry e escreve métricas em dbs_control_sync_metrics.

O worker roda por automação separada. Nunca usar --no-verify-jwt, desativar a validação JWT ou expor a chave de serviço ao cliente.

## 6. Offline, IndexedDB e PWA

src/lib/dbs-control.local-sync.ts implementa a fila local em IndexedDB:

- banco: dbs-control-local-sync;
- store: sync_commands;
- estados: pending, sending, conflict, error e quarantined;
- leaseUntil e nextAttemptAt permitem recuperação e retry controlados;
- Web Locks, quando disponível, evita concorrência entre abas.

putDbsControlLocalSyncCommandDurably exige que a gravação IndexedDB termine antes de confirmar uma intenção offline como persistida. O fallback em memória é apenas compatibilidade de sessão; não é armazenamento durável e não deve ser tratado como confirmação de fila segura.

public/sw.js mantém cache de arquivos estáticos e do shell técnico offline autorizado. O worker não deve guardar respostas API, conteúdo autenticado ou rotas privadas em cache público. O acesso offline é limitado ao fluxo e às telas explicitamente preparadas; não há garantia de que todas as telas ou uma inicialização fria do ERP funcionem sem rede.

## 7. Áreas funcionais

| Área | Entradas principais | Código de referência |
|---|---|---|
| Administração, usuários e chamados | /admin | src/routes/_authenticated/admin.tsx; src/lib/admin.functions.ts; src/lib/tickets.functions.ts |
| DBS Control / OS | /dbs-control | src/routes/_authenticated/dbs-control.tsx; src/lib/dbs-control.functions.ts; public/dbs-control.html |
| Peças, estoque e compras | /dbs-inventory | src/routes/_authenticated/dbs-inventory.tsx; funções DBS Control e Treasury |
| Financeiro / Ledger | /treasury | src/routes/_authenticated/treasury.tsx; src/lib/treasury.functions.ts |
| RH e benefícios | /passage | src/routes/_authenticated/passage.tsx; src/components/HrWorkspace |
| Ponto do colaborador | /folha-ponto | src/routes/_authenticated/folha-ponto.tsx; funções de Ponto e RH |
| Portal | /portal | src/routes/_authenticated/portal.tsx |
| Relacionamento | /relacionamento | src/routes/_authenticated/relacionamento.tsx; src/lib/relationship*.functions.ts |
| Treinamento | /treinamento | src/routes/_authenticated/treinamento.tsx; src/lib/training-guide.functions.ts |

A separação de responsabilidades é intencional: DBS Control é operacional; Treasury/Financeiro concentra aprovações, obrigações e escrituração. Não permita que campos de custo, preço, segredo ou escrituração atravessem para papéis/telas que não têm autorização para eles.

## 8. Segurança, RLS e alterações de schema

- Use apenas o projeto Supabase canônico gdglototcrehvhkvcqsq.
- A autenticação deve ser validada no servidor, e o perfil DBS deve estar ativo.
- RLS limita acesso de clientes autenticados; funções com service role precisam de verificação explícita de papel e escopo.
- Não modifique policy, grant, trigger ou função SECURITY DEFINER sem entender quem chama, papel exigido, escopo de dados e comportamento de rollback.
- Compare migrations locais com o histórico do projeto oficial antes de qualquer alteração.
- Migrations novas devem ser aditivas e idempotentes. Nunca executar DROP, TRUNCATE ou DELETE em dados de produção.
- A policy project_authenticated_select em public.project é documentada como uma questão a revisar. A proposta de remoção está em docs/proposals/ e marcada NÃO APLICAR SEM REVISÃO HUMANA; não está no diretório de migrations e não foi aplicada.

## 9. Build, lockfiles, CI e publicação

### CI principal

.github/workflows/validate.yml usa Bun 1.4.5, bun install --frozen-lockfile, lint, testes por domínio, build e TypeScript. O prebuild de package.json também executa uma suíte ampla de regressões.

### E2E isolado

.github/workflows/dbs-control-browser.yml tem um job específico de E2E offline que instala pnpm 11.25.0 e usa pnpm install --frozen-lockfile. Portanto, bun.lock e pnpm-lock.yaml têm consumidores ativos e ambos devem ser mantidos até migrar esse job e validar a alternativa.

### Publicação

GitHub main é a fonte da verdade. O Lovable deve sincronizar o commit aprovado e publicar no endereço oficial https://air-sync-refine.lovable.app/. Merge não significa autorização automática para disparar deploy. Não mude o domínio nem use Vercel como destino de publicação.

## 10. Referências de manutenção

- AGENTS.md — regras obrigatórias e limites de segurança.
- docs/DBS_AIR_EXECUTION_REGISTER.md — registro mestre de decisões e execução.
- docs/SECURITY_CHECKLIST.md — checklist de segurança e operação.
- docs/DAILY-DATA-BACKUP.md e docs/BACKUP_RESTAURACAO.md — backup e restauração.
- docs/MIGRACOES_DRIFT.md — verificação local/remota de migrations.
- .lovable/plan.md — esta arquitetura atual no topo; diagnóstico antigo abaixo, identificado como histórico.
