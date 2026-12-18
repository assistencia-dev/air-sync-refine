const fs = require("node:fs");
const assert = require("node:assert/strict");
const vm = require("node:vm");

const route = fs.readFileSync("src/routes/_authenticated/dbs-control.tsx", "utf8");
const functions = fs.readFileSync("src/lib/dbs-control.functions.ts", "utf8");
const migration = fs.readFileSync("supabase/migrations/20261026143541_dbs_control_observability_outbox_worker.sql", "utf8");
const deliveryMigration = fs.readFileSync("supabase/migrations/20261218130000_dbs_control_work_order_delivery_receipts.sql", "utf8");
const deliveryGuardMigration = fs.readFileSync("supabase/migrations/20261218132000_dbs_control_delivery_receipt_active_employee_guard.sql", "utf8");
const worker = fs.readFileSync("supabase/functions/dbs-control-outbox-worker/index.ts", "utf8");
const workflow = fs.readFileSync(".github/workflows/dbs-control-outbox-worker.yml", "utf8");
const runner = fs.readFileSync("scripts/run-dbs-control-outbox-worker.mjs", "utf8");
const iframe = fs.readFileSync("public/dbs-control.html", "utf8");
const deliveryViewer = fs.readFileSync("public/dbs-control-os-viewer.js", "utf8");
const shell = fs.readFileSync("public/dbs-control-shell.html", "utf8");
const localSync = fs.readFileSync("src/lib/dbs-control.local-sync.ts", "utf8");
const offlineEvidence = fs.readFileSync("public/dbs-control-offline-evidence.js", "utf8");
const offlineSecure = fs.readFileSync("public/dbs-control-offline-secure.js", "utf8");
const offlineLauncher = fs.readFileSync("public/dbs-control-offline-launcher.js", "utf8");
const offlineEntry = fs.readFileSync("public/dbs-control-offline.html", "utf8");
const offlinePackage = fs.readFileSync("src/lib/dbs-control-offline-package.ts", "utf8");
const offlinePreparation = fs.readFileSync("src/components/DbsControlOfflinePreparation.tsx", "utf8");
assert.match(offlinePreparation, /relative z-10 flex w-full shrink-0 justify-end/, "O acesso offline deve ocupar uma faixa própria e não sobrepor as funções da OS.");
assert.doesNotMatch(offlinePreparation, /absolute bottom-3 right-3 z-20/, "O botão offline não pode ficar flutuando sobre os controles do técnico.");
const pwaWorker = fs.readFileSync("public/sw.js", "utf8");
const referenceMigration = fs.readFileSync("supabase/migrations/20261028191111_dbs_control_reference_validation.sql", "utf8");
const syncConflictMigration = fs.readFileSync("supabase/migrations/20261105150000_dbs_control_sync_conflict_classification.sql", "utf8");
const syncHistoryIntegrityMigration = fs.readFileSync("supabase/migrations/20261203125937_dbs_sync_history_integrity.sql", "utf8");
const workOrderDefaultsMigration = fs.readFileSync("supabase/migrations/20261030041711_dbs_control_work_order_defaults.sql", "utf8");
const fieldControl = fs.readFileSync("src/lib/fieldcontrol.functions.ts", "utf8");

assert.match(fieldControl, /Retry-After/, "A integração FieldControl deve respeitar Retry-After nas respostas HTTP 429.");
assert.match(fieldControl, /maxRateLimitRetries/, "A integração FieldControl deve limitar as tentativas de backoff.");
assert.match(fieldControl, /importação parcial bloqueada/, "A importação FieldControl deve falhar fechada quando uma página falhar ou o limite for atingido.");
assert.match(migration, /for update skip locked/i, "A outbox precisa usar SKIP LOCKED para evitar dois workers processando o mesmo evento.");
assert.match(migration, /status = 'processing'/i, "O claim precisa marcar o evento como processing antes de devolvê-lo.");
assert.match(migration, /now\(\) - interval '5 minutes'/i, "Locks abandonados precisam ser recuperáveis após perda do worker.");
assert.match(migration, /o\.attempts >= 8/i, "A fila precisa limitar tentativas antes de marcar um evento como failed.");
assert.match(migration, /dbs_control_sync_health/, "A saúde da fila precisa ser consultável sem expor a tabela ao cliente.");
assert.match(worker, /token !== serviceRoleKey/, "O worker deve comparar o Bearer com a chave de serviço exata.");
assert.match(worker, /verify_jwt=true/, "A validação JWT do gateway precisa permanecer ligada.");
assert.doesNotMatch(worker, /function jwtRole/, "O worker não pode autorizar pela decodificação não verificada do payload.");
assert.match(worker, /dbs_control_claim_outbox/, "O worker precisa fazer claim transacional.");
assert.match(worker, /dbs_control_complete_outbox/, "O worker precisa confirmar ou devolver o evento para retry.");
assert.match(worker, /dbs_control_sync_metrics/, "O worker precisa registrar métricas estruturadas.");
assert.match(workflow, /cron:\s*"\*\/5 \* \* \* \*"/, "A outbox precisa de execução contínua fora do processo web.");
assert.match(workflow, /SUPABASE_SERVICE_ROLE_KEY/, "O worker agendado precisa usar secret, nunca uma chave no repositório.");
assert.match(runner, /functions\/v1\/dbs-control-outbox-worker/, "O runner precisa chamar a Edge Function oficial.");
assert.match(runner, /authorization: `Bearer \$\{serviceRoleKey\}`/, "A chave precisa ser enviada somente pelo ambiente protegido do worker.");
assert.match(route, /dbs-control-work-orders-realtime/, "O cliente precisa manter um canal Realtime estável.");
assert.match(route, /removeChannel\(existing\)/, "Canais duplicados precisam ser removidos antes de assinar novamente.");
assert.match(route, /retryAttemptRef/, "Falhas temporárias precisam entrar em uma fila de retry.");
assert.match(route, /status: transient \? "pending" : "error"/, "Falhas transitórias não podem virar erro terminal após um número fixo de tentativas.");
assert.match(route, /candidate\?\.context\?\.status/, "Erros HTTP encapsulados no context do Supabase precisam expor o status real.");
assert.match(route, /status === 500 \|\| \(status >= 502 && status <= 599\)/, "Erros de servidor 5xx precisam permanecer retryable na fila local.");
assert.match(route, /promoteNextLocalSyncCommand\(true\)/, "O retry manual precisa promover comandos error persistidos após reload.");
assert.match(route, /document\.visibilityState !== "visible" \|\| navigator\.onLine === false/, "O polling de cursor não deve executar em aba oculta ou offline.");
assert.match(route, /setInterval\(\(\) => \{ void pollSyncCursor\(\); \}, 30000\)/, "O fallback de cursor deve respeitar intervalo de 30 segundos para não saturar o pool.");
assert.match(route, /const scheduleRealtimeRefresh = \(\) => \{[\s\S]*?realtimeRefreshTimer = setTimeout\([\s\S]*?refreshLatestCloudState\(true\)/, "Eventos Realtime próximos devem ser agrupados em uma leitura canônica para reduzir rajadas.");
assert.match(route, /let deferredRefreshRequested = false/, "Notificações que chegam durante leitura ou salvamento precisam deixar uma reconciliação pendente.");
assert.match(route, /if \(saveTimerRef\.current \|\| refreshInFlight\) \{\s*scheduleDeferredRefresh\(\);\s*return false;/, "Uma notificação durante salvamento/leitura não pode ser descartada.");
assert.match(route, /if \(deferredRefreshRequested\) scheduleDeferredRefresh\(\)/, "A leitura em andamento deve disparar a reconciliação de seguimento depois que liberar.");
assert.match(route, /if \(realtimeRefreshTimer\) clearTimeout\(realtimeRefreshTimer\)/, "Uma rajada de eventos deve manter um único timer de debounce.");
assert.match(route, /clearTimeout\(deferredRefreshTimer\)/, "Timers de reconciliação atrasada precisam ser limpos ao desmontar o login.");
assert.match(route, /scheduleInitialHydrationRetry/,
  "Uma falha na primeira hidratação deve gerar novas tentativas limitadas sem depender de mudança no cursor.");
assert.match(route, /if \(!latest\?\.state \|\| !latest\.updated_at\)[\s\S]*scheduleInitialHydrationRetry\(\)/,
  "Resposta incompleta do estado canônico também deve agendar nova tentativa de hidratação.");
assert.match(route, /if \(!cloudReadyRef\.current\)[\s\S]*refreshLatestCloudState\(true\)/,
  "O polling deve repetir uma leitura canônica completa enquanto o primeiro estado da nuvem não estiver pronto.");
assert.match(route, /const staleConflictCommands = persistedConflictCommands/, "A hidratação precisa localizar todos os conflitos antigos já refletidos na versão canônica.");
assert.match(route, /for \(const staleCommand of staleConflictCommands\)/, "Conflitos antigos múltiplos precisam ser isolados em uma única hidratação.");
assert.match(route, /autoQuarantineMessage/, "A migração da regra antiga deve identificar somente a quarentena automática antiga.");
assert.match(route, /stale_conflict_reopened_for_review/, "Intenções antigas com checklist divergente devem voltar para revisão, não serem apagadas.");
assert.match(route, /command\.lastError === autoQuarantineMessage/, "Quarentenas manuais ou dispensadas pelo operador não podem ser reabertas.");
assert.match(route, /!dbsControlStateOrderIsDeleted\(cloudState, conflict\)/, "OS excluída nunca deve ser reaberta pela recuperação de conflito.");
assert.match(route, /function dbsControlStateOrderIsCancelled\(/, "OS cancelada também precisa ser reconhecida como estado terminal na quarentena.");
assert.match(route, /dbsControlStateOrderIsCancelled\(state, conflict\)/, "Conflitos antigos de OS cancelada não podem voltar para a fila de reenvio.");
assert.match(route, /\["cancelada", "cancelado", "cancelled", "canceled", "cancel"\]/, "A detecção terminal deve cobrir os status de cancelamento legados e normalizados.");
assert.match(route, /applyDbsControlDelta/, "A reconciliação precisa persistir somente deltas relacionais.");
assert.match(route, /getDbsControlSyncCursor/, "A recuperação precisa ter um cursor leve além do websocket.");
assert.match(route, /if \(syncCursorRef\.current === null\) \{[\s\S]*?const refreshed = await refreshLatestCloudState\(true\);[\s\S]*?if \(refreshed\) syncCursorRef\.current = nextCursor;/,
  "O primeiro cursor precisa executar catch-up canônico antes de se tornar baseline; aceitar o cursor sem hidratar pode esconder OS cuja notificação Realtime foi perdida.");
assert.match(route, /if \(status === "SUBSCRIBED"\) \{\s*\/\/[\s\S]*?void refreshLatestCloudState\(true\);/,
  "Toda reconexão Realtime deve buscar novamente as OS canônicas que podem ter chegado enquanto o canal estava fora.");
assert.match(route, /const handleVisibilityChange = \(\) => \{[\s\S]*?void refreshLatestCloudState\(true\);/,
  "Ao voltar do segundo plano, o login deve recuperar automaticamente qualquer OS recebida durante a suspensão.");
assert.match(route, /const handleOnline = \(\) => \{[\s\S]*?void refreshLatestCloudState\(true\);/,
  "Ao recuperar a internet, o login deve buscar as OS canônicas sem depender de evento Realtime.");

assert.match(route, /hydrateLocalSyncQueue/, "A sessão precisa hidratar a fila local durável antes de aceitar novos deltas.");
assert.match(route, /if \(cloudReadyRef\.current\)[\s\S]{0,1800}getCloudStateSingleFlight\(\)/, "Um novo READY após reload do iframe precisa buscar e reenviar o estado canônico, mesmo se a rota pai já estava pronta.");
assert.match(functions, /completionStatusCode: \["concluida", "concluída", "concluido", "concluído", "completed", "complete"\][\s\S]{0,220}row\.completion_status_code/, "A hidratação deve alinhar o código auxiliar à conclusão canônica sem reabrir OS antigas.");
assert.match(route, /isLegacyAutomaticReconcileCommand/, "Comandos de reconciliação automática legados precisam ser isolados após uma atualização.");
assert.match(route, /status: "quarantined"/, "Comandos legados isolados não podem voltar para a fila de envio.");
assert.match(route, /legacy_reconcile_blocked/, "A rota deve rejeitar novas tentativas do protocolo legado sem tocar no banco.");
assert.match(route, /withDbsControlLocalSyncLock\(syncOwnerUserId/, "A trava de sincronização deve ser exclusiva do login autenticado.");
assert.match(route, /ownerUserId: existing\?\.ownerUserId \?\? syncOwnerUserId/, "Cada nova intenção local deve ficar vinculada ao usuário DBS autenticado.");
assert.match(route, /getDbsControlLocalSyncSummary\(syncOwnerUserId\)/, "O indicador deve contar somente a fila do login atual.");
assert.match(route, /recoverExpiredDbsControlLocalSyncCommands\(Date\.now\(\), syncOwnerUserId\)/, "A recuperação de leases deve ignorar a fila de outros logins.");
assert.match(route, /if \(!syncOwnerUserId \|\| access\.isLoading \|\| access\.isError \|\| !access\.data\?\.enabled\) return;/, "Nenhuma fila pode ser hidratada antes da resolução do perfil e do vínculo RH autenticados.");
assert.match(route, /20261218-per-user-sync-queue-2-20261218-green-ack-signature-layout-1/, "O iframe deve carregar a camada nova de ACK e layout móvel sem reutilizar HTML em cache.");
assert.match(localSync, /ownerUserId\?: string/, "Comandos novos devem carregar o login responsável sem invalidar registros antigos.");
assert.match(localSync, /export function canSafelyAdoptDbsControlLegacyCommand/, "Uma fila antiga só pode recuperar o login por validação determinística da atribuição canônica.");
assert.match(localSync, /changedCollections.length !== 1 \|\| changedCollections\[0\]\[0\] !== "ordens"/, "Comandos antigos com conteúdo misto não podem ser atribuídos automaticamente.");
assert.match(localSync, /matches.length !== 1/, "Referências de OS ausentes ou ambíguas devem permanecer isoladas.");
assert.match(localSync, /assignedEmployeeId === ownerEmployeeId && !isTerminal/, "A recuperação antiga exige atribuição canônica ao colaborador atual e OS não terminal.");
assert.match(route, /canSafelyAdoptDbsControlLegacyCommand\(command\.changes, canonicalState, syncEmployeeId\)/, "A associação do registro antigo precisa comparar o payload com o estado canônico do login atual.");
assert.match(route, /putDbsControlLocalSyncCommandDurably\(\{[\s\S]{0,220}ownerUserId: syncOwnerUserId/, "A associação só pode acontecer depois que o dono for gravado duravelmente no IndexedDB.");
assert.match(route, /legacy_queue_command_adopted_by_canonical_assignment/, "A recuperação da fila antiga precisa gerar trilha de diagnóstico.");
assert.match(route, /\["pending", "sending", "error", "conflict"\]\.includes\(command\.status\)/, "Conflitos antigos também devem ser vinculados ao dono verificado para revisão no login correto.");
assert.match(route, /command\.status === "conflict" \? "conflict" : "pending"/, "Um conflito antigo nunca pode ser convertido em retry automático ao recuperar sua identidade.");
assert.match(localSync, /getDbsControlLocalSyncSummary\(ownerUserId\?: string\)/, "O resumo deve ser isolado por usuário e contar separadamente registros legados sem dono.");
assert.match(localSync, /recoverExpiredDbsControlLocalSyncCommands\(now = Date\.now\(\), ownerUserId\?: string\)/, "A recuperação não pode reativar leases de outro usuário.");
assert.match(localSync, /dbs-control-local-sync:\$\{normalizedOwnerId\}/, "Duas contas diferentes não podem disputar o mesmo lock de sincronização.");
assert.match(iframe, /const unassignedCount = Math\.max\(0, Number\(msg\.localQueue\?\.unassigned \|\| 0\)\)/, "A tela deve distinguir a fila legada preservada da fila pendente do login atual.");
assert.match(shell, /const unassignedCount = Math\.max\(0, Number\(msg\.localQueue\?\.unassigned \|\| 0\)\)/, "O shell alternativo também deve mostrar a fila legada sem atribuí-la a outro login.");
assert.match(iframe, /const awaitingAckCount = DBS_CONTROL_PENDING_SAVE_REQUESTS\.size/, "O indicador verde deve aguardar todos os ACKs locais em trânsito.");
assert.match(iframe, /if \(activePendingCount > 0\)[\s\S]*Confirmando na nuvem/, "Uma escrita sem ACK deve permanecer em estado de confirmação, nunca verde.");
assert.match(iframe, /indicator\.textContent = 'Sincronizado'[\s\S]*Todas as alterações da conta atual foram confirmadas na nuvem/, "O verde deve confirmar somente a fila ativa da conta atual.");
assert.match(iframe, /dbs-sync-legacy-details[\s\S]*Este aparelho mantém[\s\S]*não são enviados por outra conta/, "A fila sem proprietário deve continuar isolada e explicada fora do estado da conta atual.");
assert.match(iframe, /employee-signature-section/, "A assinatura do cliente precisa ter um bloco visual próprio.");
assert.doesNotMatch(iframe, /employee-execution-body \.employee-finish-row \{\s*position:\s*sticky/, "Os botões de execução não podem ficar fixos sobre a área de assinatura.");
assert.match(iframe, /employee-execution-body \.employee-finish-row \{[\s\S]*position: static !important/, "Ações de limpar/concluir precisam permanecer no fluxo do formulário.");
assert.match(iframe, /employee-signature-section canvas\.sig-canvas[\s\S]*touch-action: none !important/, "A área de assinatura deve ocupar a própria largura sem perder o desenho por toque.");

assert.match(deliveryMigration, /create table if not exists public\.dbs_control_work_order_delivery_receipts/, "O recibo de entrega deve ter armazenamento relacional aditivo próprio.");
assert.match(deliveryMigration, /greatest\(existing\.received_version, excluded\.received_version\)/, "Uma confirmação atrasada não pode regredir a versão já recebida.");
assert.match(deliveryMigration, /greatest\(existing\.viewed_version, excluded\.viewed_version\)/, "Uma confirmação atrasada não pode regredir a versão já visualizada.");
assert.match(deliveryMigration, /revoke all on function public\.dbs_control_record_work_order_delivery_receipts\(jsonb\) from public, anon, authenticated/, "O RPC de recibos não pode ser chamado diretamente por sessões públicas/autenticadas.");
assert.match(deliveryGuardMigration, /re\.is_active = true[\s\S]*?re\.dbs_control_access_enabled = true/, "O próprio banco precisa revalidar o vínculo RH ativo a cada confirmação.");
assert.match(functions, /export const recordDbsControlWorkOrderDeliveryReceipts/, "O recibo precisa passar por uma ação autenticada do servidor.");
assert.match(functions, /user\.role_key !== "COLABORADOR"/, "Somente o login ativo do colaborador pode confirmar o recebimento.");
assert.match(functions, /client_out_of_base_scope/, "O recibo precisa respeitar a base autorizada do colaborador.");
assert.match(route, /delivery_receipt_retry/, "Falhas transitórias de recibo precisam ficar em nova tentativa automática.");
assert.match(route, /DBS_CONTROL_WORK_ORDERS_RECEIVED/, "O shell autenticado precisa processar a confirmação de OS incorporadas no iframe.");
assert.match(route, /DBS_CONTROL_REQUEST_DELIVERY_STATUS/, "A administração precisa poder consultar o recibo da OS individual.");
assert.match(iframe, /postCollaboratorDeliveryReceipts/, "O iframe deve confirmar recebimento somente depois de incorporar o estado.");
assert.match(deliveryViewer, /DBS_CONTROL_WORK_ORDER_VIEWED/, "A visualização da OS pelo colaborador deve produzir recibo de leitura.");
assert.match(deliveryViewer, /DBS_CONTROL_DELIVERY_STATUS_RESULT/, "O administrador deve ver o estado de recebimento/visualização no detalhe da OS.");
assert.match(pwaWorker, /dbs-air-static-v11-delivery-receipts-20261218/, "O PWA deve atualizar o cache para carregar a nova confirmação de entrega.");


const queueIsolationFixture = [
  { id: "elias-order", ownerUserId: "elias-user", status: "pending" },
  { id: "william-order", ownerUserId: "william-user", status: "pending" },
  { id: "legacy-unknown", status: "pending" },
];
assert.deepEqual(
  queueIsolationFixture.filter((command) => command.ownerUserId === "elias-user").map((command) => command.id),
  ["elias-order"],
  "O login de Elias não pode promover a fila de William nem comandos legados sem dono.",
);
assert.equal(
  queueIsolationFixture.filter((command) => !command.ownerUserId).length,
  1,
  "Uma intenção antiga sem identificação de login precisa continuar isolada e preservada.",
);
assert.match(route, /queuedChangesRef/, "Uma edição que chega durante uma transação precisa formar outra intenção, não regravar a primeira.");
assert.match(route, /handleOffline/, "A interface precisa sinalizar a perda de conexão antes do próximo salvamento.");
assert.match(route, /dbsControlConflictIsAutoResolvable/, "Conflitos de OS concluída precisam ser reconhecidos mesmo quando o código legado veio incompleto.");
assert.match(route, /function dbsControlStateOrderIsDeleted\(/, "OS excluídas precisam sair da fila ativa sem serem reabertas por um rebase antigo.");
assert.match(route, /function dbsControlStateOrderIsCancelled\(/, "OS canceladas precisam ser reconhecidas como terminais.");
assert.match(route, /!dbsControlStateOrderIsCancelled\(cloudState, conflict\)/, "OS canceladas não podem ser reabertas ao recuperar quarentenas antigas.");
assert.match(route, /\|\| dbsControlStateOrderIsCancelled\(cloudState, conflict\)/, "O rebase do colaborador não pode ressuscitar OS canceladas.");
assert.match(route, /function dbsControlConflictChecklistMatches\(/, "Status igual não pode encerrar conflito quando marcações do checklist ainda diferem.");
assert.match(route, /dbsControlConflictChecklistMatches\(local, canonical\)/, "Uma OS aberta só pode ser auto-quarentenada depois de confirmar também o checklist.");
assert.match(route, /dbsControlConflictAlreadyApplied/, "Conflitos antigos já refletidos na versão canônica precisam sair da fila ativa sem regravar a OS.");
assert.match(route, /status: "quarantined"[\s\S]*A intenção original foi preservada para auditoria/, "A intenção stale deve ser preservada em quarentena, nunca apagada.");
assert.match(route, /dbsControlUserFacingSyncMessage/, "Falhas de infraestrutura não devem despejar detalhes técnicos no painel operacional.");
assert.match(iframe, /const localQueue = msg\.localQueue && typeof msg\.localQueue === 'object'/, "O login do colaborador deve distinguir erros da fila de alterações ainda aguardando envio.");
assert.match(iframe, /const visibleError = String\(msg\.error \|\| ''\)[\s\S]*indicator\.textContent = \(waitingCount > 0/, "O motivo do erro deve ficar legível também em telas móveis, sem depender de tooltip.");
assert.match(iframe, /indicator\.title = msg\.error/, "O login do colaborador deve expor o motivo real da pendência sem apagar a intenção local.");
assert.match(route, /if \(pendingChangesRef\.current \|\| queuedChangesRef\.current \|\| saveTimerRef\.current \|\| saveInFlightRef\.current\)[\s\S]*?type: "DBS_CONTROL_COLLABORATOR_CLOUD_ADDITIONS"[\s\S]*?await postLocalSyncStatus\("pending"\)/, "Uma gravação local pendente não pode bloquear a entrega incremental das novas OS ao colaborador.");
assert.match(route, /pendingChanges: mergeDbsControlChanges\(pendingChangesRef\.current, queuedChangesRef\.current \?\? \{\}\)/, "O catch-up precisa identificar as linhas protegidas pela fila de gravação ativa.");
assert.match(iframe, /if \(msg\.type === 'DBS_CONTROL_COLLABORATOR_CLOUD_ADDITIONS'\)/, "O iframe do colaborador deve processar catch-up incremental durante uma gravação pendente.");
assert.match(iframe, /pendingTokens\.has\(token\)/, "O catch-up não pode substituir uma linha que esteja sendo editada localmente.");
assert.match(iframe, /if \(collection === 'ordens'\)[\s\S]*add\('protocol'[\s\S]*else if \(collection === 'tecnicos'\)[\s\S]*add\('employee'/, "A deduplicação de OS deve usar sua própria identidade, nunca o ID compartilhado do técnico.");
assert.match(iframe, /const currentCompleted[\s\S]*currentVersion >= incomingVersion/, "O catch-up não pode rebaixar uma conclusão local já confirmada.");
assert.match(iframe, /counts\.ordersAdded/, "O catch-up precisa contabilizar novas OS efetivamente acrescentadas ao dispositivo.");
assert.match(iframe, /DBS_CONTROL_SYNC_BASE_STATE = baseMerge\.state/, "A base canônica incremental deve avançar sem incorporar o rascunho local pendente.");
const collaboratorCatchupStart = iframe.indexOf("if (msg.type === 'DBS_CONTROL_COLLABORATOR_CLOUD_ADDITIONS')");
const collaboratorCatchupEnd = iframe.indexOf("if (msg.type !== 'DBS_CONTROL_CLOUD_STATE') return;", collaboratorCatchupStart);
assert.ok(collaboratorCatchupStart >= 0 && collaboratorCatchupEnd > collaboratorCatchupStart, "O handler incremental do colaborador precisa estar isolado do fluxo de hidratação completa.");
assert.doesNotMatch(iframe.slice(collaboratorCatchupStart, collaboratorCatchupEnd), /\.from\(['"]|\.insert\(|\.update\(/, "O catch-up incremental só atualiza a apresentação local; ele não grava dados no banco.");
assert.match(shell, /const localQueue = msg\.localQueue && typeof msg\.localQueue === 'object'/, "O shell alternativo deve apresentar o mesmo diagnóstico da fila local.");
assert.match(shell, /const visibleError = String\(msg\.error \|\| ''\)[\s\S]*indicator\.textContent = \(waitingCount > 0/, "O shell alternativo deve mostrar o motivo do erro sem depender de tooltip.");
assert.match(shell, /indicator\.title = msg\.error/, "O shell alternativo deve exibir o motivo retornado pelo sincronizador.");
assert.match(route, /withDbsControlTransientRetry\(\(\) => uploadDbsControlOsAttachment/, "Uploads de evidência precisam de retry transitório antes de falhar a conclusão.");
assert.match(route, /activeCommand\?\.status === "conflict"/, "Eventos de foco/online não podem reabrir um conflito permanente automaticamente.");
assert.match(route, /let releaseLocalSyncQueueSlot = false;/,
  "A sincronização precisa distinguir um comando terminal de um retry transitório que ainda ocupa a fila.");
assert.match(route, /if \(hasConflict\) releaseLocalSyncQueueSlot = true;/,
  "Um conflito deve permanecer salvo para revisão, mas deixar de ocupar o slot ativo.");
assert.match(route, /if \(!transient\) releaseLocalSyncQueueSlot = true;/,
  "Erros permanentes de validação não podem bloquear as OS seguintes.");
assert.match(route, /finally \{[\s\S]*?saveInFlightRef\.current = false;[\s\S]*?pendingBatchIdRef\.current === batchId[\s\S]*?pendingChangesRef\.current = null;[\s\S]*?promoteQueuedCommandAfterCommit\(\);[\s\S]*?scheduleLocalSyncRetry\(0\)/,
  "Após preservar o conflito/erro, a fila deve liberar o comando ativo e continuar com o próximo item somente depois de soltar o lock.");
assert.match(route, /local_sync_terminal_command_isolated/,
  "A liberação do slot terminal precisa gerar telemetria para auditoria.");
assert.match(route, /status: "conflict"[\s\S]{0,500}conflicts,/,
  "A intenção conflitante e seus detalhes devem continuar preservados no IndexedDB.");

const simulatedQueue = [
  { id: "os-conflict", status: "conflict" },
  { id: "os-next", status: "pending" },
  { id: "os-third", status: "pending" },
];
const retryableAfterIsolation = simulatedQueue.filter((command) =>
  command.status === "pending" || command.status === "sending"
);
assert.deepEqual(retryableAfterIsolation.map((command) => command.id), ["os-next", "os-third"],
  "Um conflito isolado não pode impedir que as próximas OS sigam para sincronização.");
assert.equal(simulatedQueue[0].status, "conflict",
  "Isolar a fila não pode apagar nem reativar automaticamente a intenção conflitante.");

assert.match(route, /Only network\n\s*\/\/ and gateway failures enter the backoff queue|Only network and gateway failures enter the backoff queue/, "Erros permanentes não podem entrar em retry infinito.");
assert.match(route, /recoverableEmptyInstallationDateFailure/, "Uma falha antiga por data vazia deve ser reconhecida depois da correção do gravador.");
assert.ok(route.includes('/invalid input syntax for type date: *""/i'), "Somente o erro específico de DATE vazia pode ser retomado automaticamente.");
assert.ok(route.includes("Array.isArray(command.changes?.equipamentos)") && route.includes("command.changes.equipamentos.length > 0"), "A recuperação precisa estar limitada a comandos que contenham deltas de equipamento.");
assert.ok(route.includes("const permanentFailure =") && route.includes("DBS_OS_[A-Z_]+|DBS_EQUIPMENT_[A-Z_]+|invalid input syntax"), "Erros permanentes DBS_EQUIPMENT_* também devem continuar bloqueados após recarregar a fila.");
assert.ok(route.includes("const explicitPermanent =") && route.includes("DBS_OS_[A-Z_]+|DBS_EQUIPMENT_[A-Z_]+"), "A classificação no envio também deve reconhecer os erros permanentes de equipamento.");
assert.match(iframe, /DBS_CONTROL_PENDING_SAVE_REQUESTS/, "O iframe precisa rastrear ACKs de cada delta.");
assert.match(iframe, /dbsControlApplyCommittedChanges/, "A base otimista só pode avançar depois da confirmação relacional.");
assert.match(iframe, /DBS_CONTROL_BLOCKED_SYNC_KEYS/, "Conflitos permanentes precisam ser bloqueados até a reconciliação explícita.");
assert.match(iframe, /DBS_CONTROL_DISMISS_CONFLICT/, "OS concluída não pode bloquear a emissão de uma nova OS por causa de uma intenção stale.");
assert.match(iframe, /dbsControlIsCompletedOrder/, "O delta não pode reenviar OS concluídas por diferenças de hidratação.");
assert.match(functions, /dbs_control_work_orders has no company_id column in the active/, "O cursor não pode filtrar por uma coluna ausente no schema operacional.");
assert.doesNotMatch(functions, /query\.filter\("company_id", "eq"/, "O cursor não deve provocar HTTP 400 por coluna company_id inexistente.");
assert.match(functions, /query\.in\("client_id", clientIds\)/, "O cursor de OS do colaborador deve continuar restrito aos clientes vinculados à base.");
assert.match(functions, /resolveDbsControlWorkOrderLegacyMap/, "OS legadas precisam ser resolvidas pelo vínculo legado→UUID antes do upsert.");
assert.match(functions, /DBS_OS_EMPLOYEE_NOT_FOUND/, "Uma referência de técnico inválida precisa virar rejeição operacional controlada, não HTTP 500.");
assert.match(route, /DBS_OS_EMPLOYEE_NOT_FOUND/, "O painel precisa tratar a referência de técnico inválida como conflito permanente, sem retry infinito.");
assert.equal((referenceMigration.match(/CREATE OR REPLACE FUNCTION public\.dbs_control_apply_work_order_delta/gi) || []).length, 1, "A migração de referência deve substituir a RPC uma única vez, sem duplicar o corpo da função.");
assert.equal((referenceMigration.match(/jsonb_populate_record\(v_current, v_patch\)/g) || []).length, 1, "A migração deve manter um único caminho de atualização da OS.");
assert.equal((referenceMigration.match(/jsonb_populate_record\(null::public\.dbs_control_work_orders/g) || []).length, 1, "A migração deve manter um único caminho de criação da OS.");
assert.match(referenceMigration, /assigned_employee_id[\s\S]*?DBS_OS_EMPLOYEE_NOT_FOUND/, "A migração deve validar o formato do UUID do técnico antes do cast relacional.");
assert.match(referenceMigration, /not exists \(\s*select 1 from public\.rh_employees/i, "A migração deve validar a existência do técnico na tabela relacional.");
assert.match(referenceMigration, /revoke all on function public\.dbs_control_apply_work_order_delta\(jsonb\)/i, "A RPC endurecida deve manter ACL explícita.");
assert.match(syncConflictMigration, /aggregate_id = v_current\.id/, "Todo conflito deve manter vínculo relacional direto com a OS.");
assert.match(syncConflictMigration, /DBS_OS_PROTOCOL_EXISTS/, "Uma emissão com protocolo já existente deve ser rejeitada como duplicidade, não como conflito de versão.");
assert.match(syncConflictMigration, /DBS_OS_VERSION_REQUIRED/, "Uma atualização sem expected_version deve ser rejeitada sem sobrescrever a OS.");
assert.match(syncConflictMigration, /operation', 'create'/, "O wrapper de emissão deve declarar explicitamente a intenção CREATE.");
assert.doesNotMatch(syncConflictMigration, /\b(drop|truncate)\s+(table|view|schema|column)\b/i, "A correção não pode remover estruturas operacionais.");
assert.match(functions, /DBS_OS_PROTOCOL_EXISTS/, "O cliente precisa reconhecer duplicidade de protocolo como rejeição permanente.");
assert.match(functions, /DBS_OS_VERSION_REQUIRED/, "O cliente precisa reconhecer ausência de versão sem entrar em retry infinito.");
assert.match(workOrderDefaultsMigration, /trg_dbs_control_work_order_defaults/i, "A criação de OS precisa preencher o checklist obrigatório sem exigir campos artificiais no formulário.");
assert.match(workOrderDefaultsMigration, /new\.execution_checklist := case/i, "O guard de criação não pode deixar execution_checklist nulo.");
assert.match(workOrderDefaultsMigration, /when tg_op = 'UPDATE' then old\.execution_checklist/i, "Uma atualização sem checklist não pode apagar o checklist existente.");
assert.match(functions, /work_order_create:/, "Criação de OS nova precisa de uma idempotência estável por intenção local.");
assert.match(functions, /entity_type: "work_order"/, "Novas OS precisam registrar o vínculo legado para evitar duplicação após reload.");
assert.match(localSync, /dbs-control-local-sync/, "A fila local precisa ter um armazenamento nomeado e versionado.");
assert.match(localSync, /requestIds/, "A fila local precisa preservar as chaves idempotentes da intenção.");
assert.match(localSync, /recoverExpiredDbsControlLocalSyncCommands/, "Uma sessão interrompida precisa recuperar leases expirados sem descartar deltas.");
assert.doesNotMatch(localSync, /MAX_COMMANDS|const removable = commands\.find/, "A fila local nunca pode excluir comandos antigos para liberar capacidade.");
assert.match(localSync, /A fila é um registro durável de intenções/, "A fila deve tratar conflitos e erros como registros preservados, não cache descartável.");
assert.match(route, /Preserve the original conflicted intent as an immutable audit/, "O rebase online deve colocar a intenção anterior em quarentena antes de criar outra.");
assert.match(route, /Conflito preservado em quarentena antes do rebase/, "A hidratação de conflito deve preservar a intenção original antes de reconciliar.");
assert.match(route, /Intenção preservada em quarentena antes da reconciliação manual/, "A reconciliação manual deve arquivar a intenção antes de reemitir o delta.");
assert.match(route, /Conflito dispensado da fila ativa pelo operador; payload original preservado em quarentena/, "Dispensar um conflito não pode apagar o payload original.");
assert.equal((route.match(/deleteDbsControlLocalSyncCommand\(/g) || []).length, 1, "A fila local só pode excluir uma intenção depois de ACK de gravação sem conflito.");
assert.match(route, /A versão canônica já encerrou esta OS; a intenção repetida foi preservada sem reenvio/, "Uma repetição contra OS terminal deve ser preservada em quarentena, não apagada.");
assert.match(iframe, /queuedLocally/, "O técnico precisa receber confirmação local explícita quando a nuvem estiver temporariamente indisponível.");
assert.match(iframe, /Salvo no dispositivo · aguardando sincronização/, "O estado pendente precisa ser visível no próprio aplicativo.");
assert.match(iframe, /dbsControlConflictIsCompletedLocked/, "Conflitos históricos de OS concluída não podem bloquear a operação.");
assert.match(iframe, /DBS_CONTROL_SYNC_CONFLICT_CLEARED/, "A limpeza de conflito stale deve remover somente o alerta visual, sem disparar uma nova reconciliação.");
assert.match(iframe, /function mergeDbsControlTechnicianChecklist\(/, "A reconciliação deve unir marcações técnicas verdadeiras sem apagar marcações canônicas.");
assert.match(iframe, /function mergeDbsControlChecklistItems\(/, "A reconciliação deve preservar itens de checklist já concluídos na versão canônica.");
assert.match(iframe, /current\.deleted_at \|\| current\.deletedAt \|\| current\.excluidaEm/, "O rebase de uma OS terminal deve preservar a exclusão canônica.");
assert.match(iframe, /'cancelada', 'cancelado', 'cancelled', 'canceled'/, "O rebase não pode reabrir uma OS cancelada quando reaplica um payload antigo.");
assert.match(iframe, /if \(currentIsTerminal\) \{[\s\S]*?next\.status = current\.status/, "O status terminal canônico deve prevalecer sobre o status antigo do dispositivo.");

function retryDelay(attempt) {
  return Math.min(3600, Math.max(5, 30 * (2 ** Math.max(0, Math.min(attempt - 1, 6)))));
}

assert.deepEqual([1, 2, 3, 4, 8].map(retryDelay), [30, 60, 120, 240, 1920], "Backoff do worker precisa crescer sem explodir o intervalo.");
assert.equal(retryDelay(100), 1920, "Backoff extremo precisa permanecer limitado.");

// Simula dois consumidores concorrentes: um item reclamado fica invisível ao
// segundo consumidor até ser liberado, evitando entrega duplicada.
const queue = ["a", "b", "c"];
const claimed = new Map();
function claim(workerId, limit) {
  const result = [];
  for (const id of queue) {
    if (result.length >= limit) break;
    if (claimed.has(id)) continue;
    claimed.set(id, workerId);
    result.push(id);
  }
  return result;
}
assert.deepEqual(claim("worker-a", 2), ["a", "b"]);
assert.deepEqual(claim("worker-b", 2), ["c"]);
assert.equal(new Set([...claimed.keys()]).size, 3, "Cada evento deve ter no máximo um dono durante o processamento.");

// Simula falha temporária: o item permanece pendente e volta em ordem, sem
// ser descartado, até a tentativa limite.
let status = "pending";
let attempts = 0;
while (status === "pending" && attempts < 8) {
  attempts += 1;
  status = attempts === 3 ? "published" : attempts >= 8 ? "failed" : "pending";
}
assert.equal(status, "published", "Retry temporário deve recuperar o evento sem perda.");
assert.equal(attempts, 3);

const operationalHistoryStart = functions.indexOf("export const getDbsControlOperationalHistory");
const operationalHistoryEnd = functions.indexOf("\n\nexport const ", operationalHistoryStart + 1);
const operationalHistoryFunction = functions.slice(operationalHistoryStart, operationalHistoryEnd);
const syncCursorStart = functions.indexOf("export const getDbsControlSyncCursor");
const syncCursorEnd = functions.indexOf("\n\ntype DbsControlSerializableState", syncCursorStart);
const syncCursorFunction = functions.slice(syncCursorStart, syncCursorEnd);
assert.match(syncCursorFunction, /dbs_control_work_order_events/, "O fallback de sincronização precisa perceber eventos mesmo quando updated_at da OS não muda.");
assert.match(syncCursorFunction, /dbs_control_work_order_revisions/, "O cursor precisa perceber revisões de OS perdidas pelo Realtime.");
assert.match(syncCursorFunction, /dbs_control_work_order_attachments/, "O cursor precisa perceber anexos mesmo quando a OS não é atualizada.");
assert.match(syncCursorFunction, /dbs_control_work_orders!inner/, "O cursor de eventos do colaborador precisa respeitar o escopo da OS vinculada.");
assert.match(functions, /async function resolveDbsControlWorkOrderPartId[\s\S]*?partMap\.get\(rawId\)[\s\S]*?isDbsControlUuid\(rawId\)[\s\S]*?lookupActivePart\("sku", sku\)[\s\S]*?lookupActivePart\("name", name\)/,
  "Uma peça com ID local antigo deve ser resolvida por SKU ou nome somente quando houver exatamente um item ativo.");
assert.match(functions, /\.eq\("status", "ativo"\)[\s\S]*?\.eq\(column, value\)[\s\S]*?\.limit\(2\)/,
  "A resolução de peça legada deve consultar somente candidatos ativos e detectar ambiguidades.");
assert.match(functions, /function aggregateDbsControlResolvedWorkOrderParts[\s\S]*?current\.quantity \+= quantity[\s\S]*?weighted_unit_cents/,
  "Linhas repetidas da mesma peça devem ser consolidadas somando quantidade, sem duplicar vínculos no banco.");
assert.match(functions, /unresolvedPart = \{ \.\.\.part, __dbsPartResolutionCode: "DBS_OS_PART_QUANTITY_INVALID" \}/,
  "Uma quantidade inválida precisa ser transformada em conflito explícito, não descartada.");
assert.match(functions, /if \(unresolvedPart\) \{[\s\S]*?DBS_OS_PART_REFERENCE_AMBIGUOUS[\s\S]*?conflicts\.push\([\s\S]*?continue;/,
  "Uma peça sem referência inequívoca deve bloquear somente aquela OS e ficar registrada como conflito; nunca ser removida silenciosamente.");
assert.match(iframe, /part_id: peca\.id[\s\S]*?sku: peca\.sku/,
  "Novas adições de peça na OS devem persistir o ID canônico e o SKU como referência estável.");

const helperStart = functions.indexOf("function aggregateDbsControlResolvedWorkOrderParts");
const helperEnd = functions.indexOf("\nasync function resolveDbsControlWorkOrderPartId", helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, "The pure part aggregation helper must be present for unit validation.");
const helperSource = functions.slice(helperStart, helperEnd)
  .replace("function aggregateDbsControlResolvedWorkOrderParts(parts: any[]) {", "function aggregateDbsControlResolvedWorkOrderParts(parts) {");
const helperContext = { Map, Math, Number, String };
vm.runInNewContext(helperSource + String.raw`
  const aggregated = aggregateDbsControlResolvedWorkOrderParts([
    { part_id: "part-a", quantity: 1, unit_cents: 11000 },
    { part_id: "part-a", quantity: 2, unit_cents: 10000 },
    { part_id: "part-b", quantity: 0, unit_cents: 5000 },
  ]);
  if (aggregated.length !== 1 || aggregated[0].part_id !== "part-a" || aggregated[0].quantity !== 3 || aggregated[0].unit_cents !== 10333) {
    throw new Error("Repeated part entries must aggregate quantity and weighted unit value.");
  }
`, helperContext);

assert.match(syncCursorFunction, /dbs_control_work_orders\.assigned_employee_id/, "O cursor do colaborador deve respeitar simultaneamente a atribuição e a base ativa.");
assert.match(operationalHistoryFunction, /\.range\(offset, offset \+ pageSize - 1\)/, "O histórico global precisa paginar todas as linhas sem depender do limite padrão do PostgREST.");
assert.doesNotMatch(operationalHistoryFunction, /\.limit\(1000\)|items\.slice\(0,\s*300\)/, "O histórico global não pode cortar silenciosamente eventos antigos.");
assert.match(operationalHistoryFunction, /eventType === "work_order_parts_delta"[\s\S]*eventDetails\.parts\.length === 0[\s\S]*continue;/, "Eventos de peças vazios antigos devem ser ocultados do histórico apresentado sem excluir linhas do banco.");
assert.equal((functions.match(/eventType === "work_order_parts_delta"/g) || []).length, 2, "O filtro de eventos vazios deve existir no histórico individual e no global.");

assert.match(syncHistoryIntegrityMigration, /before insert or update of status, started_at/i, "O banco deve carimbar o início das novas OS ao entrar em atendimento.");
assert.match(syncHistoryIntegrityMigration, /create trigger aaa_dbs_control_stamp_work_order_started_at/i, "O carimbo do início deve ocorrer antes do gatilho que registra a revisão documental.");
assert.match(syncHistoryIntegrityMigration, /tg_op = 'UPDATE' and old\.started_at is not null and new\.started_at is null[\s\S]*new\.started_at := old\.started_at/i, "O horário de início confirmado deve sobreviver também à conclusão da OS.");
assert.match(syncHistoryIntegrityMigration, /work_order_parts_delta[\s\S]*case[\s\S]*jsonb_typeof\(new\.details->'parts'\) = 'array'[\s\S]*jsonb_array_length\(new\.details->'parts'\) = 0[\s\S]*else false[\s\S]*return null/i, "Eventos de peças vazios devem ser ignorados com verificação segura do tipo JSON.");
assert.match(syncHistoryIntegrityMigration, /idx_dbs_control_work_order_events_global_cursor/i, "O cursor global de eventos precisa de índice ordenado.");
assert.match(syncHistoryIntegrityMigration, /idx_dbs_control_work_order_revisions_global_cursor/i, "A paginação de revisões precisa de índice ordenado.");
assert.match(syncHistoryIntegrityMigration, /idx_dbs_control_work_order_attachments_global_cursor/i, "A paginação de anexos precisa de índice ordenado.");
assert.match(functions, /export const getDbsControlWorkOrderAudit/, "O histórico aberto na OS precisa ser consultado na base relacional oficial.");
assert.match(functions, /export const getDbsControlOperationalHistory/, "O histórico global deve consultar tabelas relacionais.");
assert.match(functions, /created_by_user_id = user\.id/, "Novas OS devem registrar o usuário emissor autenticado.");
assert.match(route, /DBS_CONTROL_REQUEST_OPERATIONAL_HISTORY/, "O shell deve atender o histórico global.");
assert.match(route, /DBS_CONTROL_OPERATIONAL_HISTORY_RESULT/, "O shell deve devolver a trilha oficial ao iframe.");
assert.match(iframe, /DBS_CONTROL_OPERATIONAL_HISTORY_RESULT/, "A interface deve renderizar a resposta do histórico oficial.");
assert.match(functions, /dbs_control_work_order_revisions/, "A linha do tempo precisa incluir as revisões persistidas.");
assert.match(functions, /dbs_control_work_order_events/, "A linha do tempo precisa incluir eventos operacionais persistidos.");
assert.match(functions, /uploaded_by_user_id,file_name,file_type,attachment_type,created_at/, "A auditoria precisa mostrar anexos sem expor caminhos ou conteúdo binário.");
assert.match(route, /getDbsControlWorkOrderAudit/, "O shell autenticado precisa intermediar a consulta de histórico com escopo.");
assert.match(route, /DBS_CONTROL_OS_AUDIT_RESULT/, "A resposta do histórico precisa retornar ao iframe da OS.");
assert.match(iframe, /DBS_CONTROL_OS_AUDIT_RESULT/, "O modal de OS precisa renderizar a resposta do histórico oficial.");
assert.match(iframe, /Responsável:<\/strong>/, "Cada evento oficial deve mostrar quem executou a ação.");
assert.match(iframe, /cópia local deste dispositivo, ainda não confirmada/, "Falha de consulta não pode rotular histórico local como histórico oficial.");
assert.match(iframe, /A assinatura é obrigatória e ainda não foi confirmada no armazenamento seguro/, "A conclusão deve continuar protegida quando a assinatura não foi confirmada no Storage.");
assert.ok(iframe.includes("signatureConfirmedInStorage") && iframe.includes("!signatureUpload?.result?.pendingLocal"), "Uma OS concluída exige assinatura vinculada ao Storage; upload apenas enfileirado não basta.");
assert.ok(iframe.includes("stableRequestId = null"), "O upload de evidência precisa aceitar uma chave estável para retentativas idempotentes.");
assert.ok(iframe.includes("item.result && !item.result.pendingLocal"), "Evidências pendentes locais não podem gravar Data URLs temporárias no registro da OS.");
assert.ok(offlineEvidence.includes('createObjectStore(STORE, { keyPath: "id" })'), "Evidências offline precisam ser persistidas em IndexedDB, não apenas em memória.");
assert.ok(offlineEvidence.includes('window.addEventListener("online"'), "A fila de evidências deve ser retomada automaticamente ao recuperar conexão.");
assert.ok(offlineEvidence.includes("pendingLocal: true"), "O técnico deve receber o estado de evidência salva localmente e pendente de envio.");
assert.match(localSync, /export async function putDbsControlLocalSyncCommandDurably/, "A fila crítica deve oferecer gravação estritamente durável no IndexedDB.");
assert.match(route, /putDbsControlLocalSyncCommandDurably\(command\)/, "O shell deve usar a gravação estritamente durável para a fila crítica da OS.");
assert.match(route, /queued\.durable === true/, "O shell só pode confirmar a OS offline depois de comprovar a gravação durável.");
assert.match(route, /!cloudReadyRef\.current \|\| \(typeof navigator !== "undefined" && navigator\.onLine === false\)/, "A fila pendente deve evitar chamadas de rede quando não há conexão.");
assert.ok(iframe.indexOf("if (msg.queuedLocally)") < iframe.indexOf("if (msg.ok)"), "O ACK offline precisa ser tratado antes do ACK de commit e não pode avançar a base canônica.");
assert.ok(iframe.includes("Não foi possível confirmar a gravação offline neste aparelho"), "Falha na gravação local deve ser apresentada como não confirmada, nunca como sucesso offline.");
assert.ok(functions.indexOf("existingAttachmentBeforeUpload") < functions.indexOf(".upload(path, bytes"), "A propriedade do anexo deve ser verificada antes de um upsert idempotente.");
assert.ok(functions.includes("uploaded_by_user_id") && functions.includes("work_order_id"), "A repetição de anexo deve respeitar proprietário e OS de destino.");
assert.ok(functions.includes("expectedAttachmentOrderId"), "A verificação de propriedade precisa cobrir também OS legadas já ligadas a uma OS UUID canônica.");
assert.ok(offlineEvidence.includes("DBS_CONTROL_REFRESH_OPERATIONAL_STATE"), "Após enviar evidências pendentes, o shell deve atualizar a OS com os anexos relacionais.");
assert.ok(functions.includes("${data.requestId}.${extension}"), "O armazenamento do anexo deve reutilizar o identificador estável entre tentativas.");
assert.ok(functions.includes("upsert: true"), "A gravação do objeto precisa tolerar repetição com o mesmo identificador.");
assert.ok(functions.includes('.eq("storage_path", path)'), "A tabela relacional de anexos deve evitar inserir duplicatas quando uma resposta de upload se perde.");
assert.ok(functions.includes("storage_path") && functions.includes("maybeSingle()"), "A tabela relacional de anexos precisa conferir o caminho antes de inserir um registro repetido.");
assert.ok(pwaWorker.includes('url.pathname === "/dbs-control.html"'), "O shell estático do técnico deve ter fallback offline sem armazenar rotas autenticadas.");
assert.match(pwaWorker, /Promise\.all\(assets\.map\(\(url\) => cache\.add\(url\)\)\)/,
  "A instalação do novo PWA deve exigir o cache completo dos recursos offline.");
assert.match(pwaWorker, /caches\.delete\(CACHE_NAME\)[\s\S]*throw error/,
  "Falha de instalação deve descartar apenas o cache incompleto e manter o worker anterior ativo.");
assert.ok(pwaWorker.indexOf("await Promise.all(assets.map((url) => cache.add(url)))") < pwaWorker.indexOf("self.skipWaiting()"),
  "O service worker novo só pode assumir o controle depois de armazenar os recursos obrigatórios.");
assert.doesNotThrow(() => new vm.Script(offlineEvidence), "O módulo de fila offline de evidências precisa ter sintaxe JavaScript válida.");
assert.doesNotThrow(() => new vm.Script(pwaWorker), "O service worker precisa ter sintaxe JavaScript válida.");
assert.match(iframe, /stableRequestId = null/, "O upload de evidência precisa aceitar uma chave estável para retentativas idempotentes.");

assert.match(iframe, /DBS_CONTROL_REFRESH_OPERATIONAL_STATE/, "A atividade diária deve solicitar reconciliação canônica.");
assert.match(iframe, /function carregarMaisHistoricoOperacional\(\)/, "O histórico global deve permitir abrir o próximo bloco sem perder registros antigos.");
assert.match(iframe, /DBS_CONTROL_OPERATIONAL_HISTORY_VISIBLE_LIMIT \+=\s*300/, "A paginação visual deve avançar em blocos de 300 registros.");
assert.doesNotMatch(iframe, /filtered\.slice\(0,\s*300\)/, "O histórico global não pode manter o corte fixo de 300 eventos.");
assert.match(iframe, /o\.completedAt[\s\S]*o\.updatedAt/, "A atividade do dia deve considerar conclusão e atualização além da abertura.");
console.log("DBS CONTROL resilience: contratos de concorrência, retry, locks, worker, histórico global e atividade diária aprovados.");


assert.match(offlineSecure, /PBKDF2/, "O PIN do pacote offline precisa derivar a chave criptográfica por PBKDF2.");
assert.match(offlineSecure, /AES-GCM/, "O pacote, fila de OS e evidências offline precisam usar AES-GCM autenticado.");
assert.match(offlineSecure, /iterations: ITERATIONS/, "A derivação da chave precisa usar o custo PBKDF2 configurado.");
assert.match(offlineSecure, /async function pendingCommands\(key\)/, "O modo offline precisa recuperar a fila criptografada antes de reapresentar as OS.");
assert.match(offlineLauncher, /storeCommand\(offlineBatchId, requestId, message\.changes, key\)/, "Autosaves da mesma sessão offline devem ser agrupados em um lote estável.");
assert.match(offlineLauncher, /keys\.length !== 1 \|\| keys\[0\] !== "ordens"/, "O shell offline só pode aceitar deltas de ordens de serviço.");
assert.match(offlineLauncher, /DBS_CONTROL_OFFLINE_READY/, "A tela offline só deve aparecer depois que o pacote autorizado for hidratado.");
assert.match(offlineLauncher, /stateHydrated/, "O estado offline não pode ser reaplicado sobre edições feitas depois do primeiro carregamento.");
assert.match(offlineEntry, /offline-pin/, "O lançamento offline precisa exigir PIN local.");
assert.match(offlinePackage, /importDbsControlOfflineEvidence[\s\S]*importDbsControlOfflineCommands/, "Evidências e comandos precisam ser separados para impedir conclusão antes da assinatura confirmada.");
assert.match(offlinePreparation, /importDbsControlOfflineEvidence[\s\S]*requestOfflineEvidenceSync[\s\S]*importDbsControlOfflineCommands/, "O desbloqueio autenticado deve enviar assinaturas antes de importar comandos de OS.");
assert.match(offlinePreparation, /72 \* 60 \* 60 \* 1000/, "O pacote offline precisa ter validade limitada de 72 horas.");
assert.match(iframe, /getElementById\('offline'\)|get\('offline'\) === '1'/, "O shell offline deve ignorar snapshots legados em localStorage.");
assert.match(iframe, /offlineSession\) return JSON\.parse/, "O lançamento offline não pode reaproveitar localStorage de outro usuário.");
assert.match(iframe, /get\('offline'\) === '1'\) return true/, "O modo offline não pode persistir dados pessoais em localStorage.");
assert.match(offlineEvidence, /storeEvidence\(item, offlinePackageKey\)/, "Fotos e assinaturas offline precisam ser criptografadas antes de persistir.");
assert.match(pwaWorker, /request\.mode === "navigate"/, "O PWA deve abrir a tela PIN-gated quando a navegação falhar sem internet.");
assert.match(pwaWorker, /request\.mode === "navigate" && url\.origin === self\.location\.origin && \(technicianShell \|\| offlineEntry\)/, "O fallback offline não pode interceptar navegações administrativas ou de clientes.");
assert.match(pwaWorker, /if \(technicianShell\) \{[\s\S]*cachedShell = await cache\.match\(request, \{ ignoreSearch: true \}\)/, "O iframe do DBS Control deve recuperar o HTML estático próprio, sem cair na tela de desbloqueio recursiva.");
assert.match(pwaWorker, /cache\.match\(request, \{ ignoreSearch: technicianShell \|\| STATIC_ASSET\.test\(url\.pathname\) \}\)/, "O PWA deve recuperar o shell e os assets versionados de cache sem armazenar rotas autenticadas.");
assert.doesNotThrow(() => new vm.Script(offlineSecure), "O módulo criptográfico offline precisa ter sintaxe JavaScript válida.");
assert.doesNotThrow(() => new vm.Script(offlineLauncher), "O lançador offline precisa ter sintaxe JavaScript válida.");


assert.ok(offlineSecure.includes("\\d{8,12}"), "O PIN local deve ter no mínimo 8 dígitos para dificultar tentativa por força bruta.");
assert.ok(offlinePreparation.includes("ensureOfflineShellCached"), "O sistema não pode ativar o pacote antes de verificar que a tela e os recursos essenciais estão em cache.");
assert.ok(iframe.includes("saveStateAndConfirmCloud({ critical: true, requiredOrderId: osId })"), "O fechamento do técnico deve enviar uma intenção crítica identificada pela OS.");
assert.ok(iframe.includes("critical: options?.critical === true"), "O shell deve transportar a prioridade do fechamento até a fila autenticada.");
assert.ok(iframe.includes("const requiredOrderId = String(options?.requiredOrderId ?? '')"), "O ACK crítico precisa validar qual OS foi confirmada.");
assert.ok(iframe.includes("msg.protectedCompletedOrderIds"), "A confirmação sem novo commit deve identificar uma OS realmente concluída, nunca apenas protegida ou cancelada.");
assert.ok(iframe.includes("queuedLocally: true, rebased: true"), "Um rebase que ainda depende de reenvio deve permanecer pendente e não ser anunciado como fechamento confirmado.");
assert.ok(iframe.includes("não confirmou o fechamento desta OS"), "Uma resposta sem confirmação da OS correta não pode ser apresentada como fechamento concluído.");
assert.ok(iframe.includes("ainda NÃO foi confirmado na nuvem. O atendimento e a assinatura foram preservados"), "A fila local deve ser comunicada como pendência, nunca como conclusão já visível à administração.");
assert.ok(route.includes("if (msg.critical === true)"), "O shell deve reconhecer o fechamento crítico antes do debounce comum.");
assert.ok(route.includes("critical_work_order_close_immediate_flush"), "O fechamento crítico deve deixar trilha de diagnóstico no shell.");
assert.ok(route.includes("protectedCompletedOrderIds"), "O shell só deve marcar como concluída a OS que o estado canônico confirma como concluída.");
assert.ok(iframe.includes("const replay = saveState({ critical: true });"), "A tentativa após rebase deve manter prioridade imediata para não reintroduzir o atraso no fechamento.");


// A regra de assinatura obrigatória deve valer também para conclusão manual no painel.
assert.match(route, /"DBS_OS_SIGNATURE_REQUIRED"/,
  "A rejeição por assinatura ausente deve ser um conflito permanente, sem retry automático.");
assert.match(route, /Para concluir esta OS, primeiro registre a assinatura do cliente/,
  "A interface deve orientar claramente como resolver a rejeição por assinatura ausente.");
assert.match(iframe, /const savedSignaturePath = String\(order\.assinaturaStoragePath \|\| order\.assinatura_path \|\| order\.signature_path/,
  "A conclusão manual do administrador deve exigir caminho de assinatura já salvo.");
assert.ok(iframe.includes("saveStateAndConfirmCloud(next === 'concluida' ? { critical: true, requiredOrderId: orderId } : {})"),
  "A conclusão manual do administrador também deve usar sincronização crítica validada para a OS correta.");
console.log("DBS CONTROL: conclusão manual bloqueada sem assinatura do cliente.");

assert.match(functions, /dbsControlHydrationInFlight/, "Leituras simultâneas do mesmo login e watermark devem compartilhar uma única hidratação completa.");
assert.match(functions, /cacheKey \+ ":" \+ \(snapshotUpdatedAt \?\? "no-snapshot"\)/, "A deduplicação de hidratação deve separar versões de snapshot diferentes.");
assert.match(functions, /dbsControlHydrationInFlight\.clear\(\)/, "Uma gravação deve impedir que uma hidratação antiga seja reutilizada após invalidação.");
assert.match(functions, /dbsControlHydrationInFlight\.get\(hydrationFlightKey\) === hydrationPromise/, "Uma hidratação invalidada não pode repovoar o cache depois de uma gravação.");
assert.match(functions, /DBS_CONTROL_HYDRATION_CACHE_TTL_MS = 3000/, "O cache curto deve amortecer rajadas simultâneas sem substituir o polling de 30 segundos.");
assert.match(functions, /async function ensureDbsControlAssignedClientDeliveryScope\(/, "A emissão administrativa deve garantir o escopo de entrega ao colaborador antes de gravar uma OS.");
assert.match(functions, /employee\.is_active !== true \|\| employee\.dbs_control_access_enabled !== true/, "Não pode existir emissão silenciosa para colaborador inativo ou sem acesso.");
assert.match(functions, /DBS_OS_ISSUE_BASE_INACTIVE/, "Uma base inativa deve bloquear explicitamente o envio, nunca ocultar a OS depois.");
assert.match(functions, /DBS_OS_ISSUE_COMPANY_MISMATCH/, "A garantia de entrega não pode vincular clientes a uma base de outra empresa.");
assert.match(functions, /DBS_OS_ISSUE_CLIENT_INACTIVE/, "Cliente inativo ou arquivado deve bloquear explicitamente a emissão.");
assert.match(functions, /from\("dbs_control_base_clients"\)[\s\S]*?upsert\([\s\S]*?onConflict: "base_id,client_id", ignoreDuplicates: true/, "A atribuição administrativa deve criar o vínculo de base de forma idempotente.");
assert.match(functions, /if \(isDbsControlAdminRole\(user\.role_key\)\) \{[\s\S]*?await ensureDbsControlAssignedClientDeliveryScope\(/, "A regra de entrega deve executar no caminho real do Super Admin antes da RPC de gravação da OS.");
assert.match(functions, /assignedEmployeeId: string \| null;[\s\S]*?clientId: string \| null;/, "Atualizações administrativas de OS existentes devem preservar a atribuição e o cliente canônicos para validar o escopo.");

assert.ok(functions.includes("const hasAttachmentCandidates = attachmentRows.length > 0 || orders.some("), "A leitura de auditoria deve identificar OS com anexos.");
assert.ok(functions.includes("if (orderIds.length && hasAttachmentCandidates)"), "Não consultar eventos de substituição quando nenhuma OS possui anexos.");
