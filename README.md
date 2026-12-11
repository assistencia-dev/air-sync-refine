# DBS Air Solutions

ERP interno da DBS Air para operação de climatização corporativa: atendimento, ordens de serviço, cadastro técnico, estoque, financeiro, RH e relacionamento. O projeto está conectado ao Lovable e é mantido em GitHub; a branch `main` é a referência publicada.

- Aplicação: https://air-sync-refine.lovable.app/
- Projeto Lovable: https://lovable.dev/projects/ad3dfd84-66c1-403e-9732-79cc4f2d70df
- Repositório: https://github.com/assistencia-dev/air-sync-refine

## Módulos

As rotas autenticadas ficam em `src/routes/_authenticated/`:

- **DBS Control** — OS, clientes, equipamentos, técnicos, programação, execução e sincronização.
- **Chamados e portal** — atendimento e acompanhamento de solicitações.
- **Estoque e compras** — catálogo e movimentações operacionais, com fronteira de acesso ao Financeiro.
- **Financeiro e Tesouraria** — aprovações, acompanhamento e Ledger.
- **RH e Folha de Ponto** — colaboradores, ponto, benefícios, vale-transporte e rotinas administrativas.
- **Relacionamento** — comunicação, leads e conversas.
- **Treinamento e usuários** — conteúdo interno e administração de acessos.

Os nomes e telas ativos devem ser conferidos nas rotas e permissões do código; a lista acima é um resumo funcional, não uma matriz de autorização.

## Arquitetura e diretórios

- `src/routes/`: rotas React/TanStack Router; `_authenticated/` reúne as áreas protegidas.
- `src/components/`: componentes e telas reutilizáveis.
- `src/lib/*.functions.ts`: funções de servidor por domínio.
- `src/integrations/supabase/`: clientes, autenticação, configuração pública e tipos gerados.
- `public/`: recursos estáticos e telas legadas. O DBS Control é apresentado por um shell React que carrega `/dbs-control.html` em iframe de mesma origem.
- `supabase/migrations/`: histórico versionado de alterações de schema e políticas.
- `scripts/`: testes de regressão, validações e ferramentas operacionais.
- `docs/`: arquitetura, operação, backup, reconciliação e registros técnicos.

Consulte [docs/ARQUITETURA.md](docs/ARQUITETURA.md) para o fluxo de autenticação, persistência relacional, sincronização offline e limites de segurança.

## Desenvolvimento local

Requisito: Bun para o desenvolvimento e a validação principal (Bun 1.4.5 no workflow `validate.yml`). O teste Playwright offline isolado configura pnpm 11.25.0 e usa `pnpm-lock.yaml` no workflow `dbs-control-browser.yml`; mantenha os dois lockfiles.

```bash
git clone https://github.com/assistencia-dev/air-sync-refine.git
cd air-sync-refine
bun install --frozen-lockfile
bun run dev
```

O Vite inicia a aplicação local. Para validar uma alteração:

```bash
bun run lint
bun run build
```

O comando `bun run build` executa também o script `prebuild`, que contém uma suíte extensa de regressões do produto antes da compilação.

## Testes úteis

Os comandos abaixo estão declarados em `package.json`:

```bash
bun run test:dbs-control
bun run test:dbs-control-offline
bun run test:dbs-50-sessions
bun run test:rh-point
bun run test:rh-benefits
bun run test:treasury-ledger
bun run test:inventory-financial
bun run test:data-protection
bun run test:relationship
bun run test:security
bun run test:backup-coverage
```

O workflow [Validate](.github/workflows/validate.yml) usa Bun na validação principal; o job Playwright offline isolado em [DBS Control real browser](.github/workflows/dbs-control-browser.yml) usa pnpm 11.25.0. Os lockfiles correspondentes são mantidos por esses fluxos. Nem todos os testes são executados pelo mesmo comando; consulte `scripts` e `package.json` para a lista atualizada.

## Supabase e configuração

O único projeto Supabase oficial deste repositório é:

- **Project ref:** `gdglototcrehvhkvcqsq`
- **URL:** `https://gdglototcrehvhkvcqsq.supabase.co`

A URL pública e a publishable key do navegador são definidas em `src/integrations/supabase/project-config.ts`. O cliente do navegador usa a chave pública e mantém as requisições sujeitas à autenticação e às políticas RLS.

As operações administrativas usam o cliente de servidor em `src/integrations/supabase/client.server.ts`, que pode ignorar RLS. A chave de servidor deve existir somente como secret no ambiente de hospedagem (preferencialmente `DBS_SUPABASE_SERVICE_ROLE_KEY`); nunca a coloque no frontend, em arquivos versionados ou em variáveis `VITE_*`.

**Não altere** `project-config.ts`, o `.env` versionado ou `supabase/config.toml` para apontar a outro projeto. Siga [AGENTS.md](AGENTS.md). Não use um projeto de preview como destino de produção.

## Regras de mudança e publicação

1. Crie uma branch e um pull request; mantenha `main` como fonte da verdade.
2. Preserve funcionalidades, contas, OS, assinaturas, histórico e dados existentes.
3. Mudanças de schema devem ser aditivas e idempotentes, após comparar o histórico de migrations com o catálogo oficial. Nunca use `DROP`, `TRUNCATE` ou `DELETE` para limpar dados de produção.
4. Não altere políticas RLS ou grants sem validar o modelo de autorização e obter revisão explícita.
5. Não coloque secrets no repositório. Não rode migrations contra produção sem procedimento e aprovação separados.
6. Publique pelo projeto Lovable conectado somente depois da revisão e aprovação do PR.

## Documentação operacional

- [AGENTS.md](AGENTS.md) — regras obrigatórias do repositório.
- [Arquitetura atual](docs/ARQUITETURA.md) — fluxo técnico e fronteiras de segurança.
- [Backup diário](docs/DAILY-DATA-BACKUP.md) — cobertura e execução.
- [Backup e restauração](docs/BACKUP_RESTAURACAO.md) — drill e recuperação segura.
- [Registro de execução](docs/DBS_AIR_EXECUTION_REGISTER.md) — decisões e estado técnico registrado.
- [Drift de migrations](docs/MIGRACOES_DRIFT.md) — divergências conhecidas.
- [Checklist de segurança histórico](docs/SECURITY_CHECKLIST.md) — referência antiga preservada; não é runbook atual.
