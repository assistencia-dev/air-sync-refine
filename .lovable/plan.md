# Arquitetura atual — DBS Air (2026-12-11)

Esta seção descreve o desenho que está no código atual e substitui, para fins de operação, as descrições arquiteturais antigas abaixo. O restante do documento foi preservado como **histórico**; não use recomendações antigas como retrato do sistema atual sem revalidá-las.

## Visão geral

O DBS Air é uma aplicação React + TypeScript com TanStack Start/Router, rotas por arquivo em src/routes/, TanStack Query para estado de consultas e Vite para build. O Supabase oficial fornece PostgreSQL, autenticação, Storage, RPCs e Edge Functions.

A interface operacional DBS Control ainda usa a tela estática public/dbs-control.html, carregada dentro de um iframe same-origin pela rota React src/routes/_authenticated/dbs-control.tsx. O React hospeda o contexto autenticado, coordena ações e conversa com o iframe por postMessage; o listener verifica tanto event.origin quanto event.source. A tela legada permanece em uso e não deve ser reescrita ou removida como parte de uma tarefa documental.

## Fluxo de requisição e autenticação

1. O usuário entra por /login; o cliente Supabase do navegador usa a URL e a chave publishable de src/integrations/supabase/project-config.ts.
2. As rotas sob /_authenticated verificam a sessão Supabase e resolvem o destino segundo o perfil e as permissões. O portal de colaborador respeita os acessos independentes de Ponto e DBS Control.
3. As operações de servidor ficam em módulos src/lib/*.functions.ts e usam TanStack Start createServerFn. A camada requireSupabaseAuth exige um Bearer token, valida-o com supabase.auth.getUser(token) no projeto canônico e confirma que existe perfil DBS ativo em public.users.
4. As funções que precisam de operações privilegiadas carregam o cliente server-only de src/integrations/supabase/client.server.ts. Esse cliente usa uma chave secreta do ambiente de hospedagem e ignora RLS; portanto, cada função ainda precisa verificar usuário, papel e escopo antes de ler ou alterar dados.
5. Consultas feitas com o cliente autenticado normal continuam sujeitas às políticas RLS do Supabase. Guard de rota não substitui autorização no servidor nem RLS no banco.

O único projeto de produção autorizado é gdglototcrehvhkvcqsq, em https://gdglototcrehvhkvcqsq.supabase.co. O arquivo project-config.ts é a configuração consumida pelos clientes da aplicação. O .env versionado é mantido alinhado por compatibilidade e validação, mas não é a fonte de URL/chave dos clientes.

## Dados operacionais do DBS Control

O DBS Control não é mais um único documento JSON que representa todo o ERP.

- Cadastros relacionais incluem clientes, locais/unidades, equipamentos, catálogo de serviços e peças.
- Ordens de serviço usam public.dbs_control_work_orders; os vínculos com equipamentos e peças ficam em estruturas relacionais próprias, além de histórico, evidências/anexos e registros operacionais.
- As atualizações críticas de OS usam comandos/deltas com chave de idempotência e expected_version. O backend compara a versão esperada com a versão canônica; conflito é resultado explícito, não uma autorização para sobrescrever silenciosamente a versão mais nova.
- O histórico de OS e os registros de evidência permanecem separados da representação exibida na tela. Assinaturas e anexos são preservados pelos fluxos específicos de upload e persistência.
- O snapshot legado continua no repositório como mecanismo de compatibilidade/recuperação. A RPC dbs_control_save_snapshot_safe_v2 é um wrapper de compatibilidade para a função safe anterior. Não remova snapshot, wrapper, tabelas antigas nem caminhos de leitura sem mapear todos os consumidores e comprovar a migração.

## Delta e Outbox

O caminho de comandos relacionais registra a intenção, sua chave de idempotência, tipo de agregado, expected_version, payload/hash e estado de processamento em dbs_control_sync_commands. A conclusão da operação gera evento durável em dbs_control_outbox dentro do fluxo transacional correspondente.

A Edge Function dbs-control-outbox-worker:

- exige verify_jwt = true no gateway;
- compara o Bearer recebido com a chave de serviço configurada no ambiente;
- reivindica lote limitado por RPC;
- verifica a versão canônica de agregados de OS antes do ack;
- confirma sucesso/falha por RPC, aplica política de retry e grava métricas em dbs_control_sync_metrics.

A automação do worker é separada dos navegadores; o frontend não deve receber a chave de serviço. Nunca publique essa Edge Function com --no-verify-jwt nem retire a validação do gateway.

## Offline e service worker

A fila de comandos local fica em IndexedDB (dbs-control-local-sync, store sync_commands) e acompanha estados como pending, sending, conflict, error e quarantined. A recuperação respeita leases expirados; quando disponível, Web Locks evita que duas abas processem a mesma fila simultaneamente.

O caminho de confirmação offline confiável usa putDbsControlLocalSyncCommandDurably, que só retorna após a gravação em IndexedDB. O fallback em memória preserva uma intenção durante a sessão, mas não equivale a armazenamento durável e não deve ser apresentado ao técnico como confirmação offline persistente.

O service worker em public/sw.js mantém cache de recursos estáticos e do shell técnico offline autorizado. Ele não deve armazenar respostas de API, dados autenticados ou rotas internas como se fossem cache público. A tela de entrada offline é um fluxo separado e protegido; o cache estático não significa que um início frio de toda a aplicação funcione sem rede.

## Áreas do portal

As rotas atuais estão em src/routes/ e incluem administração/chamados/usuários, DBS Control, estoque e compras, Treasury, RH, Ponto, portal, Relacionamento e treinamento. Funções por domínio ficam em src/lib/; Edge Functions ficam em supabase/functions/; a interface legada e seus scripts estão em public/.

A separação funcional deve continuar respeitada: DBS Control é o fluxo operacional; Treasury/Financeiro controla aprovações, obrigações e escrituração. Não passe custo/segredo financeiro para interfaces ou papéis operacionais apenas para simplificar uma consulta.

## Permissões e mudanças de banco

- Identidade autenticada é validada contra o Supabase oficial e perfil ativo.
- Papéis e escopos também são verificados dentro das funções de servidor.
- RLS e grants continuam sendo barreiras no banco; não os altere por inferência baseada apenas nas telas.
- O histórico de migrations precisa ser comparado com supabase_migrations.schema_migrations antes de qualquer alteração de schema.
- Migrations novas devem ser aditivas e idempotentes. Não use DROP, TRUNCATE ou DELETE em dados de produção; não aplique migrations sem validação humana do alvo e do drift.
- A policy histórica project_authenticated_select sobre public.project é tratada apenas em uma proposta documental marcada **NÃO APLICAR SEM REVISÃO HUMANA**, fora de supabase/migrations/.

## Build, lockfiles e publicação

- O workflow principal de validação usa Bun 1.4.5 com bun install --frozen-lockfile e bun.lock.
- O workflow de E2E offline em `dbs-control-browser.yml` foi migrado para Bun 1.4.5 (`bun install --frozen-lockfile` e `bunx playwright test`). O `bun.lock` passa a ser o único lockfile de dependências. A execução continua bloqueada para produção e depende de credenciais/base isolada.
- O GitHub main é a fonte da verdade do código. O projeto está conectado ao Lovable, mas publicação de produção é uma ação separada e exige validação e autorização.
- O endereço publicado oficial é https://air-sync-refine.lovable.app/. Não altere o domínio e não use Vercel como alvo de deploy.

## Mapa de leitura do código

| Assunto | Arquivos de referência |
|---|---|
| Shell, rotas e sessão | src/routes/__root.tsx, src/routes/_authenticated/route.tsx, src/routes/login.tsx |
| Cliente e middleware Supabase | src/integrations/supabase/project-config.ts, client.ts, client.server.ts, auth-middleware.ts |
| Tela React/iframe DBS Control | src/routes/_authenticated/dbs-control.tsx, public/dbs-control.html |
| Lógica de OS e dados relacionais | src/lib/dbs-control.functions.ts, migrations 20260930170000_* e 20261026130000_* |
| Fila offline | src/lib/dbs-control.local-sync.ts, public/dbs-control-offline*.js |
| Cache PWA | public/sw.js |
| Worker Outbox | supabase/functions/dbs-control-outbox-worker/index.ts |
| Regras obrigatórias | AGENTS.md |
| Backup e recuperação | docs/DAILY-DATA-BACKUP.md, docs/BACKUP_RESTAURACAO.md |
| Drift de schema | docs/MIGRACOES_DRIFT.md |

---

# Histórico — Auditoria DBS CONTROL e plano incremental

Nada foi alterado. Este é o diagnóstico baseado no código atual e um plano em fases. Nenhuma fase apaga dados.

## 1. Diagnóstico

### O que funciona
- **Acesso**: `/dbs-control` exige login. Administrador e Admin Operacional entram em modo completo. O colaborador só entra se o RH tiver liberado o acesso (cadastro de funcionário ativo, com acesso ao ponto e ao DBS CONTROL). Cliente não tem acesso.
- **Ponte com a nuvem**: o módulo envia `READY` com o estado local. A nuvem responde com `CLOUD_STATE`: o estado salvo na nuvem vence, a menos que esteja vazio e o local tenha dados. Cada alteração envia `SAVE`, que é gravado depois de 450 ms.
- **Colaborador**: o servidor filtra o que ele recebe (só as próprias OS, clientes, equipamentos e peças ligados a elas, sem compras). Ao salvar, o servidor mescla apenas os campos de execução da OS e ajusta o estoque. Essa proteção é boa.
- **Importação** (`dbs-control-import.js`): aceita CSV e Excel de clientes, equipamentos, técnicos, serviços e peças, com prévia. Não apaga registros, e campos vazios não sobrescrevem dados. Há um único nível de "desfazer" e o resultado chega à nuvem pelo mesmo caminho do `SAVE`.
- **PDF**: gerado com jsPDF, carregado de um servidor externo (CDN).

### O que é apenas um bloco de dados (JSON) ou armazenamento do navegador
- Todo o ERP é um único bloco de dados por empresa, guardado no snapshot do DBS CONTROL. O navegador também guarda cópias locais: o estado atual, o anterior, um backup de dados corrompidos e o backup da importação.
- As tabelas organizadas do DBS CONTROL (clientes, locais, equipamentos, catálogo, peças, OS e itens da OS) **existem no banco, mas nenhum código as usa**.
- Vale o último que salvar: o bloco inteiro é regravado, sem controle de versão. Duas abas ou dois administradores ao mesmo tempo podem apagar o trabalho um do outro.

### Limitações
- **OS com vários equipamentos**: cada OS guarda um único equipamento. A tabela que permitiria ligar vários equipamentos a uma OS existe no banco, mas não é usada.
- **Checklist**: é escolhido pelo texto do tipo da OS. Preventiva/PMOC recebe um checklist padrão, e Corretiva não recebe nenhum. O checklist é opcional: uma OS pode ser concluída sem ele. Também não fica ligado a cada equipamento.
- **PDF**: só tem o título em texto. Não tem logo, nem identidade azul e branca. O logo existe apenas na tela de login.
- **Arquivo sem uso**: `dbs-control-orcamentos.js` (v1) existe, mas não é carregado pela página. A v2 é a usada.

### Campos que faltam
- **Clientes** (hoje só nome, CNPJ, endereço e contato): faltam razão social e nome fantasia separados, e-mail, telefone, endereço dividido (CEP, cidade, UF), unidades/locais, situação, observações e o código do cliente no FieldControl.
- **Equipamentos** (hoje cliente, TAG, tipo, marca, modelo, série, capacidade, ambiente): faltam local/unidade, data de instalação, situação, fluido refrigerante, periodicidade PMOC, última manutenção, observações técnicas e o código no FieldControl.

### FieldControl (verificado no projeto Field Order Creator)
- Endereço usado: `https://carchost.fieldcontrol.com.br`, com chave enviada no cabeçalho `X-Api-Key`.
- Leituras com paginação (`limit=100&offset`): `customers`, `orders`, `tasks`, `services`, `employees`.
- Escrita: criação de `orders` (com `tasks`). Download do PDF da OS em `orders/{id}/pdf`.
- **Não há nenhum uso de equipamentos ou de histórico de equipamento.** Com o que está comprovado, dá para importar clientes, OS, tarefas, serviços e funcionários. Equipamentos e histórico **não estão confirmados**.
- O DBS Air não tem hoje nenhuma integração com o FieldControl.

### Riscos para dados e permissões
1. Vale o último que salvar no bloco inteiro: risco real de perda entre administradores.
2. As permissões do servidor aceitam Gestor de Conta e Gestor Regional. Se eles receberem acesso, recebem **o bloco completo, sem filtro**, porque o filtro só existe para Colaborador.
3. Administradores recebem tudo, incluindo custos e preços. Não há corte por campo.
4. Há duas migrações diferentes para o snapshot, com regras de acesso que conflitam. É preciso confirmar qual está ativa no banco.
5. jsPDF, jszip e o leitor de Excel vêm de servidores externos, sem verificação de integridade. Se esses servidores falharem, o PDF e a importação param.
6. O "desfazer" da importação existe só no navegador e só para a última importação.

## 2. Plano incremental (priorizado e sem apagar nada)

**Fase 0: Segurança dos dados (rápida)**
- Gravar com controle de versão: só salvar se a versão na nuvem não mudou. Se mudou, avisar e recarregar.
- Guardar um histórico de snapshots, apenas acrescentando registros, para poder restaurar.
- Restringir as permissões do servidor aos mesmos papéis do controle de acesso, ou aplicar o filtro também aos gestores.

**Fase 1: Experiência imediata (sem mudar o banco)**
- PDF com o logo DBS AIR, cabeçalho azul e branco, dados do cliente e do equipamento, checklist e assinatura.
- Checklist obrigatório para concluir uma OS Preventiva/PMOC. Checklist curto opcional para Corretiva.
- Novos campos de cliente e equipamento, aceitos tanto no bloco de dados quanto na importação (o modelo da planilha é atualizado).

**Fase 2: OS com vários equipamentos**
- Trocar o equipamento único da OS por uma lista de equipamentos, mantendo a leitura das OS antigas.
- Checklist por equipamento, aparecendo também no PDF.

**Fase 3: Passar para as tabelas organizadas**
- Copiar clientes, locais, equipamentos e OS do bloco de dados para as tabelas que já existem, mantendo o snapshot como reserva.
- Ler das tabelas com o snapshot como reserva, e depois desligar a gravação no snapshot quando tudo estiver validado.

**Fase 4: FieldControl**
- Importação no servidor de clientes, serviços, funcionários e OS/tarefas para o DBS CONTROL, sem duplicar registros (pelo código do FieldControl, CNPJ ou e-mail).
- Equipamentos e histórico só depois de confirmar os pontos abaixo.

## 3. A confirmar antes das fases correspondentes
- Se a API do FieldControl tem algum recurso de equipamentos (por exemplo `equipments`) e de histórico de equipamento.
- Quais campos vêm em `customers`, como endereço e documento, e se há locais por cliente.
- Os limites de uso da API e se a chave usada no Field Order Creator pode ser usada no DBS Air.
- Qual regra de acesso do snapshot está realmente ativa no banco.
- Se os gestores devem ter acesso ao DBS CONTROL.

## Detalhes técnicos
- Acesso: `hasMyDbsControlAccess` em `src/lib/rh.functions.ts` (linhas 833-855) e `requireDbsControlUser` em `src/lib/dbs-control.functions.ts` (linhas 12-26).
- Filtro e mescla do colaborador: `filterCollaboratorState` e `mergeCollaboratorOrderState` (linhas 92-220). A gravação na nuvem é um `upsert` por `scope_key` (linhas 295-299).
- Na página do DBS CONTROL: OS com um único equipamento (linhas 1345 e 2217-2243), checklist (linhas 1877-1935) e PDF (linhas 1338-1355).
- Na Fase 0, a versão do estado seria comparada antes de gravar. As tabelas do DBS CONTROL e os tipos do banco já estão gerados.
- Identidade visual: azul DBS AIR e branco.
