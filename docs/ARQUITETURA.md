# Arquitetura do DBS Air

**Atualizado em:** 11/12/2026  
**Repositório:** `assistencia-dev/air-sync-refine`  
**Supabase oficial:** `gdglototcrehvhkvcqsq`

Este documento registra o fluxo técnico observado no código versionado. Não substitui o `AGENTS.md`, a revisão de permissões, nem a conferência do schema efetivamente implantado no Supabase.

## 1. Visão geral

O DBS Air é uma aplicação web React com TanStack Router/Start, Vite e React Query. O ponto raiz em `src/routes/__root.tsx` configura o contexto de consulta, rotas, scripts e tratamento de erros. As páginas públicas ficam em `src/routes/`; as áreas protegidas ficam em `src/routes/_authenticated/`.

As telas autenticadas cobrem, entre outras áreas, DBS Control, chamados, estoque, Financeiro/Tesouraria, RH, Folha de Ponto, vale-transporte, Relacionamento, treinamento e administração de usuários.

## 2. Estrutura do código

| Caminho | Responsabilidade |
|---|---|
| `src/routes/` | Rotas React/TanStack Router e composição das páginas. |
| `src/routes/_authenticated/` | Páginas que exigem sessão e perfil autorizado. |
| `src/components/` | Componentes e telas reutilizáveis. |
| `src/lib/*.functions.ts` | Funções de servidor organizadas por domínio. |
| `src/integrations/supabase/` | Clientes Supabase, middleware, configuração e tipos gerados. |
| `public/` | Recursos estáticos e interface legada do DBS Control. |
| `supabase/migrations/` | Histórico versionado de alterações SQL, funções, índices e políticas. |
| `scripts/` | Testes de comportamento/regressão, validações e rotinas auxiliares. |
| `.github/workflows/` | Validação CI, smoke tests e rotinas operacionais. |
| `docs/` | Documentação técnica, operação, backups e decisões. |

## 3. Navegador, React e interface legada

A página React `src/routes/_authenticated/dbs-control.tsx` atua como shell do DBS Control. Ela monta `/dbs-control.html` em iframe de mesma origem e integra a tela legada às funções autenticadas do servidor.

A comunicação entre shell e iframe usa `window.postMessage`. O destino de mensagens deve ser a origem atual (`window.location.origin`); o listener deve validar a origem recebida e manter a validação de `event.source` contra a janela do iframe esperado. Não reintroduzir o curinga `*` nem relaxar essas verificações.

A interface legada e seus scripts ficam em `public/`. Alterações de comportamento devem preservar o contrato de mensagens, compatibilidade offline, assinaturas, documentos e fluxos atuais. A migração gradual de telas para React não autoriza remover a interface legada nem duplicar a lógica de persistência.

## 4. Autenticação e autorização

O fluxo padrão de funções de servidor usa `requireSupabaseAuth`, em `src/integrations/supabase/auth-middleware.ts`:

1. Lê o Bearer token da requisição.
2. Valida a sessão com `supabase.auth.getUser(token)` no projeto oficial.
3. Confirma que existe perfil DBS correspondente em `public.users` e que o status está ativo.
4. Encaminha o contexto autenticado (`userId`) à função de servidor.

A autenticação não substitui a autorização. Cada função também precisa aplicar as regras do domínio: papel permitido, vínculo de colaborador, empresa/base, cliente e escopo do registro, conforme a operação. Os helpers específicos (por exemplo, os de RH, DBS Control e Financeiro) carregam regras de escopo que não podem ser substituídas por uma checagem genérica de administrador.

### Clientes Supabase

- `src/integrations/supabase/client.ts`: cliente de navegador, com URL e publishable key públicas provenientes de `project-config.ts`. As chamadas de usuário permanecem sujeitas à autenticação e às políticas RLS aplicáveis.
- `src/integrations/supabase/client.server.ts`: cliente administrativo com chave secreta de servidor. Essa chave **ignora RLS**; deve existir apenas no ambiente seguro de execução do servidor e nunca ser enviada ao navegador ou versionada.
- `src/integrations/supabase/project-config.ts`: fixa a URL e a chave pública do projeto DBS oficial.

O projeto oficial é `gdglototcrehvhkvcqsq` (`https://gdglototcrehvhkvcqsq.supabase.co`). Não trocar a configuração para um projeto de preview. Não copiar secrets para `.env`, código, logs ou variáveis `VITE_*`.

## 5. Persistência do DBS Control

O DBS Control tem uma camada legada de snapshot para compatibilidade e recuperação, mas o fluxo normal de novas alterações de OS é relacional e por delta.

### Alterações relacionais de OS

O shell chama as funções de domínio em `src/lib/dbs-control.functions.ts`, incluindo `applyDbsControlDelta`. A atualização envia a versão esperada do registro (`expected_version`) e uma chave de idempotência. A camada SQL valida a concorrência, aplica a alteração e mantém o histórico/eventos relacionados na transação. Uma versão incompatível gera conflito explícito, em vez de sobrescrever silenciosamente uma alteração mais recente.

O modelo inclui tabelas relacionais para OS e itens, comandos de sincronização, eventos e outbox. O estado de exclusão da OS é lógico; a OS e seu histórico são preservados para auditoria. Não substituir esse fluxo por um `upsert` de snapshot completo.

### Snapshot legado

`dbs_control_snapshots` permanece no código e no schema como compatibilidade/recuperação de dados legados e para fluxos que ainda dependem desse estado. Os testes de regressão protegem o caminho de delta contra a volta do autosave de snapshot completo. Antes de alterar a estratégia, conferir os testes existentes e o registro de execução.

## 6. Sincronização e operação offline

O módulo `src/lib/dbs-control.local-sync.ts` mantém uma fila local no IndexedDB:

- banco: `dbs-control-local-sync`;
- object store: `sync_commands`;
- estados previstos: `pending`, `sending`, `conflict`, `error` e `quarantined`.

A fila conserva as alterações aguardando envio, tentativas, horários de próxima tentativa e informações de conflito. O shell tenta reenviar comandos elegíveis; erros transitórios são tratados como recuperáveis. A confirmação de que uma alteração offline foi guardada de forma durável depende da gravação bem-sucedida no IndexedDB; o fallback em memória não é garantia de persistência após fechar a página.

Não limpar manualmente o IndexedDB nem descartar comandos com conflito/erro como forma de resolver sincronização sem antes preservar e investigar o estado local.

## 7. Outbox

A migration `20261026130000_dbs_control_delta_outbox.sql` define comandos de sincronização, outbox e a emissão de eventos ligados às atualizações relacionais. O evento é produzido no contexto transacional da alteração. A outbox registra chave de idempotência, agregado, versão, payload, estado, tentativas e erros.

O workflow/worker de outbox processa os itens pendentes. A rotina de worker deve ser monitorada separadamente dos testes de interface. Não editar diretamente tabelas internas da fila para “corrigir” uma OS; usar o fluxo transacional previsto e preservar o histórico.

## 8. Financeiro, estoque, RH e demais domínios

Os domínios possuem funções e políticas próprias, por exemplo:

- Financeiro/Tesouraria: `treasury.functions.ts`, `treasury-viewer.functions.ts` e rotas relacionadas;
- Estoque e garantias: `dbs-inventory`, funções de estoque e funções de garantia;
- RH e benefícios: `rh.functions.ts`, `rh.employee.functions.ts`, `rh.finance.functions.ts`, `rh-requests.functions.ts` e rotas de RH/ponto;
- Chamados e anexos: `tickets.functions.ts` e `attachments.functions.ts`;
- Relacionamento: `relationship.functions.ts` e `relationship-client.functions.ts`.

Os dados e permissões de cada módulo não devem ser reunidos em uma autorização genérica. Em especial, o DBS Control operacional deve continuar separado das informações de custos e aprovações financeiras, conforme os limites de acesso existentes.

## 9. Migrations e segurança de schema

As migrations em `supabase/migrations/` são o histórico versionado. A existência de um arquivo no repositório não prova que a alteração está aplicada em produção. Antes de qualquer mudança:

1. Leia `AGENTS.md` e os registros em `docs/`.
2. Compare o histórico local com `supabase migration list` e o catálogo do projeto oficial, por uma pessoa autorizada.
3. Verifique tabelas, funções, policies, grants e consumidores envolvidos.
4. Prefira migrations aditivas e idempotentes.
5. Não use `DROP`, `TRUNCATE` ou `DELETE` para limpar dados de produção; não altere RLS/grants sem revisão explícita.
6. Nunca aplique migration deste documento ou de uma branch diretamente em produção sem o procedimento e aprovação correspondentes.

## 10. Backups e recuperação

A cobertura do backup é declarada em `scripts/backup-table-coverage.mjs` e validada com `bun run test:backup-coverage`. O workflow de backup usa secrets do GitHub Actions e grava artefatos no bucket privado previsto. O drill de restauração usa PostgreSQL efêmero; ele não é uma autorização para restaurar sobre produção.

Consulte:

- [Backup diário](DAILY-DATA-BACKUP.md)
- [Backup e restauração](BACKUP_RESTAURACAO.md)
- [Drift de migrations](MIGRACOES_DRIFT.md)
- [Registro de execução](DBS_AIR_EXECUTION_REGISTER.md)

## 11. Verificações de desenvolvimento

A validação principal no CI usa Bun 1.4.5. O job Playwright offline isolado do workflow `dbs-control-browser.yml` configura pnpm 11.25.0 e executa `pnpm install --frozen-lockfile`; por isso o repositório mantém `bun.lock` e `pnpm-lock.yaml`. Comandos usuais para desenvolvimento e validação principal:

```bash
bun install --frozen-lockfile
bun run lint
bun run test:dbs-control
bun run test:dbs-control-offline
bun run test:backup-coverage
bun run build
```

`bun run build` executa o `prebuild`, que roda a suíte de regressões configurada em `package.json`. Os workflows de GitHub Actions podem executar testes adicionais por domínio; veja `.github/workflows/validate.yml`.

## 12. Limites deste documento

Este documento descreve a arquitetura do código versionado e as migrations do repositório. Ele não confirma, por si só, se todas as migrations, Edge Functions, secrets, buckets ou policies estão instalados/configurados no Supabase oficial. Para esse cruzamento, use uma reconciliação de produção autorizada; não faça inferências a partir apenas dos arquivos locais.
