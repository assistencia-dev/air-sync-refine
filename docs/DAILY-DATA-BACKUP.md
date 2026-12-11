# Backup diário da base DBS Air

A rotina de backup lógico exporta as tabelas classificadas para um snapshot JSON e copia os objetos dos buckets privados `dbs-control-os`, `rh-files` e `ticket-files` para `db-backups`. O snapshot e cada documento recebem SHA-256 e são lidos novamente para verificação. O manifesto inclui contagens, classificação das tabelas e inventário dos documentos; nada é publicado como arquivo público.

## Cobertura de tabelas

A cobertura é calculada localmente por `scripts/backup-table-coverage.mjs`, a partir das migrations ativas e da lista de tabelas operacionais já protegidas:

- **REQUIRED:** tabelas essenciais já protegidas. Qualquer erro de leitura interrompe o backup.
- **PENDING_DEPLOY:** tabelas declaradas em migrations do repositório cuja presença em produção não é presumida. São consultadas normalmente quando instaladas; somente os erros `PGRST205` ou HTTP `404` são tratados como “não instalada”. Falhas de permissão, rede, servidor ou consulta interrompem o backup.
- **EXCLUDED:** tabelas cuja última declaração em migration ativa é uma remoção explícita; a justificativa e o arquivo da migration ficam no relatório.

O manifesto registra a situação (`included` ou `not_installed`), a contagem de cada tabela e as listas REQUIRED/PENDING_DEPLOY/EXCLUDED. Tabelas pendentes que já existam são incluídas no snapshot. Tabelas ausentes ficam explicitamente marcadas, sem serem confundidas com falha de leitura. A checagem de cobertura é local e não consulta produção:

```bash
bun run test:backup-coverage
```

## Configuração necessária

No repositório privado do GitHub, em **Settings → Secrets and variables → Actions**, criar:

| Secret | Conteúdo |
|---|---|
| `SUPABASE_URL` | URL do projeto Supabase oficial que alimenta o portal DBS Air |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key do mesmo projeto; nunca colocar no código ou no Lovable |

O workflow `.github/workflows/daily-supabase-backup.yml` executa diariamente às 03:17 UTC e também pode ser iniciado manualmente. A variável `SUPABASE_DOCUMENT_BUCKETS` mantém a cobertura explícita dos três buckets de documentos; se um bucket não existir e houver metadado relacional correspondente, o backup falha fechado.

## Regra de segurança

O bucket deve ser privado. O service role key só fica no secret do GitHub Actions e nunca é exposto ao navegador, frontend, Lovable ou usuário. O backup faz leituras paginadas e grava apenas artefatos no bucket privado e o manifesto operacional existente. A leitura integral pode consumir recursos do banco, mesmo sem alterar registros; não iniciar backup manual durante o expediente sem janela aprovada.

## Verificação e restauração

Uma execução só é válida quando manifesto, snapshot e documentos são gravados e conferidos por SHA-256. O drill de restauração usa PostgreSQL efêmero e compara as contagens com o próprio manifesto; a quantidade de tabelas é dinâmica, sem número fixo nos scripts.

A restauração nunca deve apontar para produção. Qualquer recuperação operacional exige instância separada, comparação com o estado atual, autorização administrativa e registro próprio.

## Worker da outbox do DBS CONTROL

O workflow `.github/workflows/dbs-control-outbox-worker.yml` executa a cada cinco minutos e chama a Edge Function `dbs-control-outbox-worker`. Ele usa os mesmos secrets `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`, processa até 200 eventos por lote, recupera locks abandonados e registra métricas na tabela `dbs_control_sync_metrics`. A chave nunca é enviada ao navegador nem gravada no repositório.
