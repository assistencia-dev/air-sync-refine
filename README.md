# DBS Air — portal de operação

O **DBS Air** é o ERP operacional da DBS Air Solutions, empresa de manutenção de ar-condicionado e climatização corporativa. O portal reúne processos de campo, atendimento, cadastro operacional, estoque, compras, financeiro, RH e relacionamento com clientes.

Este repositório é o código-fonte do portal em produção. Não é apenas a landing page institucional.

- **Aplicação publicada:** https://air-sync-refine.lovable.app/
- **Landing page institucional:** /site
- **Editor/publicação:** Lovable — projeto [DBS Air Solutions](https://lovable.dev/projects/ad3dfd84-66c1-403e-9732-79cc4f2d70df)
- **Repositório:** https://github.com/assistencia-dev/air-sync-refine
- **Projeto Supabase oficial:** gdglototcrehvhkvcqsq — https://gdglototcrehvhkvcqsq.supabase.co

## Módulos principais

| Área | Rota / entrada | Responsabilidade |
|---|---|---|
| Login e sessão | /login | Autenticação Supabase e resolução do perfil DBS. |
| Administração | /admin | Painel administrativo, usuários, chamados e abas de RH/atendimento. |
| DBS Control | /dbs-control | Ordens de serviço, execução de técnicos, equipamentos, evidências, assinaturas, histórico e sincronização. |
| Peças, estoque e compras | /dbs-inventory | Catálogo, estoques operacionais, reservas, solicitações, compras, recebimentos e garantias relacionadas. |
| Financeiro / Treasury | /treasury | Ledger, aprovações e consultas financeiras; o acompanhamento somente leitura possui entrada própria. |
| RH e benefícios | /passage e abas administrativas | Cadastro de colaboradores, rotinas de RH, benefícios e gestão de acesso. |
| Ponto do colaborador | /folha-ponto | Portal de jornada, registros de ponto e solicitações do colaborador. |
| Portal | /portal | Área autenticada de clientes e parceiros, conforme permissões da conta. |
| Relacionamento | /relacionamento | Leads, inbox, conversas, publicações e Radar de Leads. |
| Treinamento | /treinamento | Guias e conteúdo operacional com acesso controlado. |

Algumas rotas antigas continuam como redirecionamentos para a tela atual correspondente. A autorização real é determinada pelos guards, funções de servidor e políticas do banco — não apenas pela existência de uma rota.

## Tecnologia e organização

- **Interface:** React + TypeScript.
- **Aplicação e rotas:** TanStack Start / TanStack Router com rotas por arquivo em src/routes/.
- **Dados de interface:** TanStack Query.
- **Build e desenvolvimento:** Vite.
- **Persistência e autenticação:** Supabase (PostgreSQL, Auth, Storage, RPCs e Edge Functions).
- **Módulo DBS Control legado:** HTML/JavaScript em public/, integrado à rota React por iframe same-origin e mensagens validadas.
- **Sincronização offline:** fila local em IndexedDB e service worker limitado ao shell/recursos estáticos autorizados.

O desenho atual do fluxo React, iframe, server functions, Supabase, dados relacionais, snapshot de compatibilidade, Outbox, permissões e offline está em [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

## Ambiente de desenvolvimento

Requisitos usados pelo CI principal: **Bun 1.4.5** e Node.js compatível com a versão do Vite. O projeto também mantém um fluxo E2E isolado que usa pnpm; consulte a seção de lockfiles antes de remover qualquer arquivo.

    git clone https://github.com/assistencia-dev/air-sync-refine.git
    cd air-sync-refine
    bun install --frozen-lockfile
    bun run dev

Para gerar o build de produção:

    bun run build

O ciclo build executa o prebuild definido em package.json, que contém uma suíte ampla de contratos e regressões. Testes adicionais devem ficar em scripts/workflows próprios quando forem pesados; não aumente o prebuild sem necessidade.

## Configuração e variáveis de ambiente

### Supabase da aplicação

O único projeto oficial é **gdglototcrehvhkvcqsq**.

- A configuração pública consumida pelos clientes da aplicação fica em [src/integrations/supabase/project-config.ts](src/integrations/supabase/project-config.ts).
- O .env versionado é mantido alinhado ao projeto oficial por exigência de [AGENTS.md](AGENTS.md). Ele contém somente identificadores, URL e chave **publishable** (pública); não deve conter service_role, senha ou segredo.
- .env.example documenta os mesmos nomes públicos. Overrides locais devem ficar em .env.local ou .env*.local, que são ignorados pelo Git.
- Os clientes browser e SSR usam a URL canônica de project-config.ts; mudar somente o .env não troca o destino da aplicação.
- Verifique o alinhamento com: node scripts/check-supabase-project-ref.cjs --strict.

### Segredos de servidor e automação

Segredos nunca devem ser gravados no repositório, em .env.example, no bundle do navegador ou em documentação com valores reais.

- **Runtime do servidor/Lovable:** o cliente administrativo reconhece DBS_SUPABASE_SERVICE_ROLE_KEY (preferencial) ou DBS_SUPABASE_SECRET_KEY; existem nomes de compatibilidade no código. Configure a chave no gerenciador seguro de secrets do ambiente de hospedagem. O acesso administrativo ignora RLS e exige autorização explícita nas funções de servidor.
- **GitHub Actions — backup e worker:** SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são secrets de workflow, não valores para o frontend.
- **Auditoria remota de migrations:** SUPABASE_DB_URL_READONLY é uma URL de conexão restrita a leitura, configurada somente no ambiente do workflow/manual autorizado.
- **E2E isolado:** DBS_E2E_BASE_URL, DBS_E2E_EMAIL, DBS_E2E_PASSWORD e, para testes de isolamento A/B, DBS_E2E_EMAIL_B / DBS_E2E_PASSWORD_B. A URL deve apontar para uma base de teste, nunca para produção.

Nunca use o antigo projeto Supabase vtwzsuwxjrryagpjfmty. Não altere project-config.ts, supabase/config.toml, tipos gerados ou o alvo da CLI sem seguir AGENTS.md.

## Comandos de validação

### Qualidade geral

    bun run lint -- --max-warnings=0
    bun run prebuild
    bun run build
    bunx tsc --noEmit --pretty false

### Testes por domínio

    bun run test:dbs-control
    bun run test:dbs-resilience
    bun run test:dbs-control-offline
    bun run test:dbs-base-scope
    bun run test:dbs-employee-equipment-registration
    bun run test:relationship
    bun run test:operational
    bun run test:performance
    bun run test:rh-point
    bun run test:rh-benefits
    bun run test:rh-scale
    bun run test:dbs-50-sessions
    bun run test:inventory-financial
    bun run test:treasury-ledger
    bun run test:phase3-ledger-reporting
    bun run test:data-protection
    bun run test:security
    bun run test:interface
    bun run test:dbs-control-pdf
    bun run test:dbs-route-planner
    bun run test:dbs-warranties
    bun run test:dbs-finance-operator
    bun run test:dbs-material-requests
    bun run test:dbs-material-request-fulfillment
    bun run test:dbs-material-request-finance-scope
    bun run test:dbs-operational-material-boundary
    bun run test:dbs-finance-inventory-reversal
    bun run test:dbs-warranty-lifecycle
    bun run test:dbs-pricing-policy
    bun run test:dbs-gas-refill
    bun run test:dbs-operational-collaborator-materials
    bun run test:dbs-gas-cylinder-custody
    bun run test:dbs-tool-custody
    bun run test:dbs-receipt-warranties
    bun run test:dbs-os-lot-traceability
    bun run test:dbs-customer-warranty-completion-policy
    bun run test:dbs-treasury-inventory
    bun run test:dbs-measure-units
    bun run test:dbs-finance-workspace
    bun run test:rh-grid-filters
    bun run test:backup-coverage

O inventário canônico de comandos está no objeto scripts de package.json. O workflow Validate executa instalação frozen, testes de segurança/contrato, lint, testes de domínio, build e TypeScript em PR e push para main. Há workflows separados para smoke de navegador, outbox, backup/restore drill, Ledger e release readiness.

### E2E de navegador e lockfiles

- O workflow principal usa bun install --frozen-lockfile com bun.lock.
- O workflow .github/workflows/dbs-control-browser.yml usa pnpm install --frozen-lockfile no job E2E offline isolado, com pnpm 11.25.0 e pnpm-lock.yaml.
- Portanto, os dois lockfiles estão em uso hoje. Não remova nem regenere um deles sem antes migrar e validar o workflow que depende dele.

## Banco, segurança e dados

- Migrations estão em supabase/migrations/; o histórico inclui reconciliações e arquivos arquivados em supabase/migrations/superseded/.
- Antes de qualquer mudança de schema, compare o histórico local com o projeto oficial e o catálogo real. Não aplique migrations automaticamente durante uma tarefa documental.
- Migrations novas devem ser aditivas e idempotentes. Nunca use DROP, TRUNCATE ou DELETE sobre dados de produção.
- Não altere RLS ou grants existentes sem confirmar o modelo de autorização e revisar o escopo.
- Preserve OS, itens, histórico, evidências, assinaturas, versões, intenções da fila offline e lançamentos imutáveis do Ledger.
- Consulte [docs/SECURITY_CHECKLIST.md](docs/SECURITY_CHECKLIST.md), [docs/ARQUITETURA.md](docs/ARQUITETURA.md) e [docs/MIGRACOES_DRIFT.md](docs/MIGRACOES_DRIFT.md) antes de mudanças de segurança ou banco.

## Documentação

- [AGENTS.md](AGENTS.md) — regras obrigatórias para agentes e contribuições.
- [Registro mestre de execução](docs/DBS_AIR_EXECUTION_REGISTER.md) — decisões e histórico operacional.
- [Arquitetura atual](docs/ARQUITETURA.md) — componentes, fluxos e limites de segurança.
- [Checklist de segurança](docs/SECURITY_CHECKLIST.md) — verificações operacionais e de publicação.
- [Backup diário](docs/DAILY-DATA-BACKUP.md) e [backup/restauração](docs/BACKUP_RESTAURACAO.md).
- [Drift de migrations](docs/MIGRACOES_DRIFT.md) — checagem local e auditoria somente leitura.
- [Ativação do Relacionamento](docs/relationship-activation.md), [Fase 2 de vendas e reservas](docs/phase2-sales-and-os-reservations.md) e [Ledger / DRE / fluxo de caixa](docs/phase3-ledger-dre-cash-flow.md).
- [Plano Lovable](.lovable/plan.md) — o topo descreve a arquitetura atual; o diagnóstico anterior foi preservado como histórico.

## GitHub e publicação

GitHub main é a fonte da verdade do código. O projeto está conectado ao Lovable e sincroniza commits da branch conectada; mantenha cada branch funcionando e nunca reescreva histórico já publicado (sem force-push, rebase, amend ou squash de commits publicados).

A publicação de produção é feita pelo Lovable no endereço oficial acima, depois de validação e aprovação. Não altere o domínio. Não use Vercel como alvo de publicação deste projeto.

Leia [AGENTS.md](AGENTS.md) antes de qualquer tarefa.
