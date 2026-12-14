# Checklist de segurança e publicação — DBS Air

**Finalidade:** orientar revisão técnica e operacional do repositório. Este documento não declara que controles foram testados na produção; marque cada item somente após conferir evidência atual.

## 1. Regras fundamentais

- [ ] Confirmar que a aplicação, os tipos e a CLI apontam somente para o Supabase oficial: projeto gdglototcrehvhkvcqsq e URL https://gdglototcrehvhkvcqsq.supabase.co.
- [ ] Conferir AGENTS.md antes de mudanças; preservar project-config.ts, supabase/config.toml, histórico, dados, assinaturas e caminhos operacionais.
- [ ] Não colocar service_role, secret key, senha, token de usuário ou credencial de banco em arquivos versionados, frontend, logs ou exemplos.
- [ ] Migrations novas devem ser aditivas e idempotentes. Nunca usar DROP, TRUNCATE ou DELETE de dados em produção.
- [ ] Não alterar RLS, grants, policies, triggers ou funções SECURITY DEFINER sem revisar a autorização real e obter aprovação.

## 2. Autenticação e autorização

- [ ] Confirmar que a sessão é validada pelo Supabase oficial com auth.getUser(token), não apenas decodificando o JWT.
- [ ] Confirmar que operações de servidor exigem perfil DBS ativo antes de executar ações.
- [ ] Verificar papel e escopo por operação: administrador, operador, colaborador, cliente e financeiro não são papéis intercambiáveis.
- [ ] Tratar o cliente com service role como server-only: ele ignora RLS e cada função que o utiliza precisa validar ator, papel, empresa/base e objeto solicitado.
- [ ] Confirmar que dados administrativos/restritos de RH e treinamento não são enviados para usuários sem autorização.
- [ ] Para conversas e chamados, testar isolamento entre usuários A e B em ambiente de teste: A não pode ler nem publicar mensagem em conversa de B.
- [ ] Para guias restritos, testar acesso autorizado e negado com contas de papéis diferentes.

Arquivos de referência: src/integrations/supabase/auth-middleware.ts, src/integrations/supabase/client.server.ts, src/lib/*functions.ts e guards em src/routes/_authenticated/.

## 3. RLS, policies e grants

- [ ] Antes de alterar policy, consultar pg_policies, grants, papel efetivo e helper usado na policy.
- [ ] Conferir se a tabela tem RLS habilitado e se as policies restringem leitura e escrita ao escopo esperado.
- [ ] Conferir que operações de leitura somente leitura não receberam INSERT/UPDATE/DELETE.
- [ ] Comparar migration local, histórico supabase_migrations.schema_migrations e catálogo do projeto oficial antes de propor alteração.
- [ ] Tratar a policy project_authenticated_select em public.project como item de revisão: a migration histórica 20260930180000 a cria com USING (true). A remoção está apenas como proposta em docs/proposals/ e não deve ser aplicada sem revisão humana do uso da tabela e do efeito para usuários autenticados.

Não execute scripts de alteração RLS no banco de produção durante auditoria documental. Para validar o histórico de migrations, use docs/MIGRACOES_DRIFT.md e siga os limites de acesso descritos em AGENTS.md.

## 4. Segredos e configuração

- [ ] Conferir que .env e .env.example contêm somente identificadores, URL pública e chave publishable.
- [ ] Conferir que .env.local e .env*.local estão ignorados pelo Git.
- [ ] Validar o alinhamento do .env com project-config.ts:
  
      node scripts/check-supabase-project-ref.cjs --strict

- [ ] Configurar DBS_SUPABASE_SERVICE_ROLE_KEY ou DBS_SUPABASE_SECRET_KEY no ambiente server-side/Lovable, nunca no bundle browser.
- [ ] Manter SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY como secrets nos workflows que os exigem; não imprimir os valores no log.
- [ ] Usar SUPABASE_DB_URL_READONLY com privilégios de leitura para auditoria remota de migrations; não reaproveitar URL administrativa com escrita.

## 5. Segurança de entradas, HTML e mensagens

- [ ] Validar e normalizar toda entrada não confiável antes de consultar ou persistir.
- [ ] Escapar valores dinâmicos ao montar HTML e atributos.
- [ ] Para imagens, aceitar somente os formatos raster e URLs permitidas pelo helper de segurança; rejeitar javascript:, data:text/html, SVG não confiável e protocolos inesperados.
- [ ] Em postMessage, validar origem e janela de origem (event.origin e event.source); não usar "*" como target origin quando a comunicação é same-origin.
- [ ] Não armazenar tokens, respostas de API ou dados autenticados em cache estático público.
- [ ] Preservar CSP e cabeçalhos de segurança existentes; mudanças devem ser graduais para não quebrar telas legadas.

Testes automatizados de referência:
- node scripts/test-safe-media-url.cjs
- node scripts/test-public-message-security.cjs
- bun scripts/test-security-hardening.ts

## 6. Integridade de OS, sincronização e offline

- [ ] Preservar OS, itens, histórico, anexos, fotos, assinaturas e trilhas de auditoria.
- [ ] Usar versão esperada (expected_version) e chave de idempotência nos comandos relacionais; conflitos não podem ser sobrescritos silenciosamente.
- [ ] Preservar a Outbox, seus estados, leases, retries, métricas e worker autenticado.
- [ ] Nunca confirmar uma intenção offline como persistida sem gravação durável em IndexedDB.
- [ ] Não remover comandos locais em estado conflict/error/quarantined sem processo explícito de resolução.
- [ ] Manter service worker limitado ao shell técnico e arquivos estáticos autorizados; não cachear dados de sessão ou respostas privadas.
- [ ] Verificar que a tela React e o iframe DBS Control continuam usando postMessage com origem e source validados.

Testes de referência:
- bun run test:dbs-control
- bun run test:dbs-resilience
- bun run test:dbs-control-offline
- bun run test:operational
- bun run test:dbs-base-scope

## 7. Financeiro, Ledger e estoque

- [ ] Preservar separação de escopo: DBS Control operacional não deve expor custo/segredo financeiro a papéis sem autorização.
- [ ] Conferir invariantes de débito/crédito e imutabilidade do Ledger.
- [ ] Conferir idempotência em aprovação, recebimento, consumo, reversão e lançamentos.
- [ ] Testar recebimentos e consumo de estoque somente em base isolada ou transação que termine explicitamente em ROLLBACK.
- [ ] Não inventar cadastros, saldos, fornecedores, centros de custo ou valores para fazer o teste passar.

Testes de referência:
- bun run test:inventory-financial
- bun run test:treasury-ledger
- bun run test:phase3-ledger-reporting
- bun run test:data-protection

## 8. Backup e recuperação

- [ ] Confirmar cobertura REQUIRED/PENDING_DEPLOY/EXCLUDED e que nenhuma tabela nova ficou sem classificação.
- [ ] Confirmar SHA-256 de manifesto, snapshot e documentos.
- [ ] Confirmar que o bucket db-backups é privado e as chaves estão apenas em secrets.
- [ ] Verificar o drill de restauração em PostgreSQL efêmero; nunca apontar restore para produção.
- [ ] Não iniciar backup manual completo durante expediente sem janela aprovada, pois a leitura integral pode consumir recursos do banco.

Documentação e teste:
- docs/DAILY-DATA-BACKUP.md
- docs/BACKUP_RESTAURACAO.md
- bun run test:backup-coverage
- bun run verify:backup-restore

## 9. Dependências, CI e publicação

- [ ] Executar bun install --frozen-lockfile, lint, testes, build e TypeScript conforme os workflows.
- [ ] Conferir que Validate, verificar, smoke do DBS Control, Release Readiness e outros gates aplicáveis passaram no SHA do PR.
- [ ] Manter `bun.lock` versionado e executar todos os workflows com instalação frozen; o E2E offline também deve usar Bun e permanecer restrito a uma base isolada, nunca produção.
- [ ] Não acrescentar testes pesados ao prebuild; use workflow/job separado.
- [ ] Conferir o SHA no GitHub main e a sincronização do Lovable.
- [ ] Publicar somente após aprovação explícita; manter https://air-sync-refine.lovable.app/ e não trocar o domínio.
- [ ] Não usar Vercel como destino de publicação deste projeto.

Comandos principais:

    bun run lint -- --max-warnings=0
    bun run test:backup-coverage
    node scripts/check-supabase-project-ref.cjs --strict
    node scripts/test-safe-media-url.cjs
    node scripts/test-public-message-security.cjs
    bun run build
    bunx tsc --noEmit --pretty false

## 10. Resposta a incidentes

1. Registrar o horário, SHA publicado, rota/módulo e impacto observado.
2. Preservar logs, evidências, payloads relevantes e IDs de OS sem expor dados pessoais além do necessário.
3. Não reexecutar comandos, descartar conflitos ou editar registros financeiros por tentativa.
4. Conter o risco por mecanismo autorizado (conta/sessão/feature específica), preservando dados e histórico.
5. Reproduzir em ambiente isolado; preparar correção mínima e teste que falha antes da mudança.
6. Revisar os efeitos, aprovar PR, executar os gates e só então publicar.
7. Registrar causa, correção, verificação e qualquer ação humana pendente.

---
Este documento é uma lista de verificação. Marcar itens exige evidência atual do ambiente; a existência de um arquivo de teste ou de uma policy no repositório não prova, por si só, o estado do banco em produção.
