const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const indexRoute = fs.readFileSync("src/routes/index.tsx", "utf8");
const siteRoute = fs.readFileSync("src/routes/site.tsx", "utf8");
const loginRoute = fs.readFileSync("src/routes/login.tsx", "utf8");
const collaboratorNavigation = fs.readFileSync("src/lib/collaborator-navigation.ts", "utf8");
const authenticatedRoute = fs.readFileSync("src/routes/_authenticated/route.tsx", "utf8");
const folhaPontoRoute = fs.readFileSync("src/routes/_authenticated/folha-ponto.tsx", "utf8");
const rhFunctions = fs.readFileSync("src/lib/rh.functions.ts", "utf8");
const adminSurface = fs.readFileSync("src/routes/_authenticated/admin.tsx", "utf8");
const mobileAdminNavigation = fs.readFileSync("src/components/MobileAdminNavigation.tsx", "utf8");
const appStyles = fs.readFileSync("src/styles.css", "utf8");
const treasuryRouteSource = fs.readFileSync("src/routes/_authenticated/treasury.tsx", "utf8");
const financeViewerRoute = fs.readFileSync("src/routes/_authenticated/financeiro-acompanhamento.tsx", "utf8");
const rhDashboardRoute = fs.readFileSync("src/routes/admin/rh-dashboard.tsx", "utf8");
const trainingRoute = fs.readFileSync("src/routes/_authenticated/treinamento.tsx", "utf8");
const trainingGuideMigration = fs.readFileSync("supabase/migrations/20261210143806_restricted_training_guides_private.sql", "utf8");
const rhWorkspace = fs.readFileSync("src/components/HrWorkspace.tsx", "utf8");
const html = fs.readFileSync("public/dbs-control.html", "utf8");
const route = fs.readFileSync("src/routes/_authenticated/dbs-control.tsx", "utf8");
const ux = fs.readFileSync("public/dbs-control-ux.js", "utf8");
const pdf = fs.readFileSync("public/dbs-control-pdf.js", "utf8");
const observations = fs.readFileSync("public/dbs-control-observations.js", "utf8");
const osViewer = fs.readFileSync("public/dbs-control-os-viewer.js", "utf8");
const theme = fs.readFileSync("public/dbs-control-theme.css", "utf8");

const employeeNavigation = fs.readFileSync("public/dbs-control-employee-nav.js", "utf8");

assert.match(html, /Usuários com uma ordem de colunas salva/, "A coluna Prioridade deve entrar na ordem salva sem apagar a preferência do usuário.");
assert.match(theme, /#tab-ordens \.os-table-scroll #os-table[\s\S]*?min-width: 1142px !important/, "A tabela deve preservar todas as colunas em telas estreitas com rolagem horizontal.");


// OS workspace redesign: preserve all filter controls while validating the two-row hierarchy,
// real quick-filter counts, responsive layout, and the added sortable priority column.
assert.match(html, /data-os-filter-count="ATIVAS"/, "A visualização rápida deve exibir o contador real de OS ativas.");
assert.match(html, /data-os-filter-count="URGENTES"/, "A visualização rápida deve exibir o contador de OS urgentes.");
assert.match(html, /placeholder="Buscar por OS, cliente, empresa, TAG ou técnico..."/ , "A busca rápida deve explicar os principais campos pesquisáveis.");
assert.match(html, /id="os-filter-from"[\s\S]*?id="os-filter-to"/, "O período deve preservar os dois limites de data do filtro original.");
assert.match(html, /data-column-key="priority" data-sort-key="priority"/, "A tabela deve expor prioridade como coluna ordenável.");
assert.match(html, /data-column-key="priority" data-label="Prioridade"/, "Cada OS deve exibir a sua prioridade na grade.");
assert.match(html, /os-client-company/, "A coluna de cliente deve identificar também o grupo/empresa quando diferente da unidade.");
assert.match(html, /presetByClassification/, "O estado visual das pills deve refletir a visualização rápida selecionada.");
assert.match(theme, /"search search company status priority"[\s\S]*?"type classification client technician dates"/, "Os filtros devem ficar alinhados em duas linhas no desktop.");
assert.match(theme, /@media \(max-width: 680px\)[\s\S]*?grid-template-columns: minmax\(0, 1fr\)/, "A grade de filtros deve se adaptar ao celular.");
assert.match(ux, /installDbsOsQuickFilterCounts/, "Os contadores rápidos devem ser derivados das OS renderizadas.");
assert.match(html, /20261228-os-workspace-redesign-2/, "A folha visual deve invalidar o cache do navegador.");
assert.match(html, /20261228-os-quick-counts-1/, "A camada UX deve invalidar o cache do navegador.");


assert.match(indexRoute, /beforeLoad:\s*\(\)\s*=>\s*\{\s*throw redirect\(\{ to: ["']\/login["'] \}\);/, "A entrada padrão deve levar o usuário à tela de login, não deixar o app operacional escondido atrás da landing page.");
assert.match(siteRoute, /createFileRoute\(["']\/site["']\)/, "A landing page corporativa deve continuar disponível em /site.");
assert.match(siteRoute, /import \{ Index \} from ["']\.\/index["']/, "A rota /site deve reutilizar a landing page original, sem remover seu conteúdo.");
assert.match(loginRoute, /function resolveAuthenticatedRoleProfile\(authUserId: string\)/, "O login deve centralizar a resolução do perfil autenticado.");
assert.match(loginRoute, /const profile = await getMyProfile\(\)/, "Se a consulta normal de perfil falhar, o login deve tentar o resolvedor autenticado do servidor.");
assert.match(loginRoute, /if \(!profile\?\.role_key\) \{\s*setError\(profileAccessError\);\s*return;/, "Uma falha de perfil não pode encaminhar silenciosamente um administrador ao portal do cliente.");
assert.match(loginRoute, /if \(!profile\?\.role_key\) throw new Error\(profileAccessError\)/, "Após autenticar, o sistema deve explicar quando não conseguiu determinar as permissões.");
assert.match(loginRoute, /href=["']\/site["']/, "O retorno do login deve abrir a landing page preservada em /site, e não voltar para a raiz que redireciona ao login.");
assert.doesNotMatch(loginRoute, /<Link to=["']\/["']/, "O link de retorno do login não pode apontar para a raiz que agora redireciona para /login.");
assert.match(collaboratorNavigation, /Promise\.allSettled/, "O login do colaborador deve consultar Ponto e DBS CONTROL sem uma falha opcional derrubar a outra.");
assert.match(collaboratorNavigation, /if \(pontoEnabled\) return "\/folha-ponto"/, "Colaborador com Ponto deve entrar no shell compartilhado de jornada.");
assert.match(collaboratorNavigation, /if \(controlEnabled\) return "\/dbs-control"/, "Colaborador com somente DBS CONTROL deve entrar direto nas OS.");
assert.match(loginRoute, /resolveCollaboratorLanding/, "O login precisa respeitar o destino por permissão, sem cair no portal do cliente.");
assert.match(authenticatedRoute, /resolveCollaboratorLanding/, "O guard autenticado deve impedir o ciclo mobile portal/folha de ponto.");
assert.match(folhaPontoRoute, /collaborator-topbar/, "O portal do colaborador precisa de shell compacto próprio para mobile.");
assert.match(folhaPontoRoute, /aria-current="page"/, "A navegação mobile deve indicar a área ativa.");
assert.match(adminSurface, /navigate\(\{ to: ["']\/treinamento["'] \}\)/, "O painel administrativo deve oferecer a central de Dúvidas / Treinamento.");
assert.match(adminSurface, /GraduationCap[\s\S]*?Dúvidas \/ Treinamento/, "A central de treinamento deve aparecer com identidade própria no menu.");
assert.match(mobileAdminNavigation, /aria-label="Navegação administrativa"/, "O Super Admin mobile deve ter uma navegação única e acessível.");
assert.match(mobileAdminNavigation, /Dúvidas e treinamento[\s\S]*?Encerrar sessão/, "O menu mobile deve concentrar treinamento e saída sem duplicar a navegação desktop.");
assert.match(adminSurface, /MobileAdminNavigation\s+active=\{requestedTab === "passage"/, "O painel administrativo deve usar o shell mobile unificado.");
assert.match(route, /MobileAdminNavigation active="operation"/, "O DBS CONTROL deve usar a mesma navegação mobile administrativa.");
assert.ok(route.includes('className="flex h-[100dvh] min-h-0 flex-col overflow-hidden admin-mobile-shell'), "O shell administrativo do DBS CONTROL deve ter altura definida para preencher o viewport.");
assert.ok(route.includes('className="relative flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-[#f4f8fc]'), "O shell do colaborador também deve preencher a altura útil da tela.");
assert.ok(appStyles.includes(".treasury-content-frame { height: calc(100dvh - 64px) !important; }"), "O Financeiro deve ocupar a área útil depois de remover o painel superior.");
assert.ok(appStyles.includes(".treasury-content-frame { height: calc(100dvh - 140px) !important; }"), "O Financeiro deve reservar o espaço da navegação mobile sem criar uma faixa vazia.");
assert.equal(appStyles.includes(".admin-mobile-shell > .admin-mobile-iframe"), false, "A regra genérica não deve assumir uma relação pai-filho inexistente.");
assert.match(rhDashboardRoute, /MobileAdminNavigation active="people"/, "O RH deve usar a mesma navegação mobile administrativa.");
assert.match(treasuryRouteSource, /MobileAdminNavigation active="finance"/, "O Treasury deve usar a mesma navegação mobile administrativa.");
assert.match(financeViewerRoute, /MobileAdminNavigation active="finance"/, "A visão financeira deve usar a mesma navegação mobile administrativa.");
assert.match(trainingRoute, /MobileAdminNavigation active="more"/, "A central de treinamento deve retornar ao menu mobile unificado.");
assert.match(treasuryRouteSource, /className="admin-mobile-iframe treasury-content-frame"/, "O Financeiro deve usar o dimensionamento compacto da nova experiência.");
assert.match(trainingRoute, /createFileRoute\(["']\/_authenticated\/treinamento["']\)/, "A central de treinamento precisa ter uma rota autenticada própria.");
assert.match(trainingRoute, /POP operacional DBS Air/, "O POP operacional deve estar disponível na central de treinamento.");
assert.match(trainingGuideMigration, /restricted_training_guides/, "O guia restrito deve usar armazenamento privado do Supabase.");
assert.match(trainingGuideMigration, /restricted_training_guides/, "O guia restrito deve usar armazenamento privado do Supabase.");
assert.match(trainingGuideMigration, /restricted_training_guides/, "O guia restrito deve usar armazenamento privado do Supabase.");
assert.match(trainingGuideMigration, /restricted_training_guides/, "O guia restrito deve usar armazenamento privado do Supabase.");


let parsedInlineScripts = 0;
const scriptTag = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
for (const match of html.matchAll(scriptTag)) {
  const attrs = match[1] || "";
  const source = match[2] || "";
  if (/\bsrc\s*=/.test(attrs) || !source.trim()) continue;
  if (/\btype\s*=\s*["']?(?:application\/json|importmap)/i.test(attrs)) continue;
  if (/\btype\s*=\s*["']?module/i.test(attrs)) continue;
  parsedInlineScripts += 1;
  try {
    new vm.Script(source, { filename: "public/dbs-control.html:inline-script-" + parsedInlineScripts });
  } catch (error) {
    console.error("Falha de sintaxe no script inline #" + parsedInlineScripts + ": " + (error.stack || error.message));
    process.exitCode = 1;
  }
}
assert.ok(parsedInlineScripts > 0, "Nenhum script inline foi validado.");

// OS viewer contract: opening an order is a read-only in-page action. It must
// stay connected to the current ERP_STATE, preserve existing row actions, and
// expose preview/print/download without mutating the work order.
assert.ok(html.includes("dbs-control-os-viewer.js?v="), "O visualizador interno de OS deve continuar carregado pelo HTML operacional.");
assert.ok(html.includes('onclick="abrirVisualizacaoOS('), "As linhas de OS devem abrir a visualização interna, sem obrigar download.");
assert.ok(osViewer.includes("window.abrirVisualizacaoOS = open"), "O visualizador deve expor o handler usado pela tabela de OS.");
assert.ok(osViewer.includes("function open(osId)"), "O handler deve abrir a OS selecionada pelo identificador.");
assert.ok(osViewer.includes("const st = S()"), "A visualização deve usar o estado já hidratado do DBS Control.");
assert.ok(osViewer.includes("L(st.ordens).find"), "A visualização deve localizar a OS no estado relacional já carregado.");
assert.ok(osViewer.includes('data-act="preview"'), "A OS deve oferecer pré-visualização de PDF.");
assert.ok(osViewer.includes('data-act="print"'), "A OS deve oferecer impressão.");
assert.ok(osViewer.includes('data-act="download"'), "O download de PDF deve continuar sendo uma ação explícita.");
assert.ok(osViewer.includes("fotoAntes") && osViewer.includes("fotoDepois"), "A visualização deve preservar as evidências antes/depois.");
assert.ok(osViewer.includes("[...L(o.anexos), ...L(o.attachments)"), "A visualização deve contemplar anexos legados e atuais.");
assert.ok(osViewer.includes("Assinaturas") && osViewer.includes("Histórico"), "A visualização deve manter assinaturas e histórico.");
assert.ok(osViewer.includes('data-act="download-signature"'), "A visualização deve oferecer download do arquivo original da assinatura.");
assert.ok(osViewer.includes("Baixar PNG original"), "O download da assinatura deve ser identificado como arquivo original.");
assert.ok(osViewer.includes("URL.createObjectURL(blob)"), "O download da assinatura deve gerar um arquivo local sem expor o bucket privado.");
assert.ok(osViewer.includes("first(o.assinaturaStoragePath, o.assinatura_path, o.signature_path)"), "A interface deve distinguir assinatura armazenada de link temporário indisponível.");
assert.ok(osViewer.includes("setAttribute('role', 'dialog')"), "A visualização deve ser um diálogo acessível.");
const osViewerMutationMethods = [".insert(", ".update(", ".upsert(", ".delete("];
assert.equal(
  osViewer.includes("localStorage.") || osViewer.includes("sessionStorage.") ||
  osViewer.includes("supabase.") || osViewer.includes("ERP_STATE.ordens =") ||
  osViewerMutationMethods.some((method) => osViewer.includes(method)),
  false,
  "Abrir/visualizar OS não pode gravar dados nem chamar RPCs de alteração.",
);

const firstPartyScripts = [
  "public/dbs-control-ux.js",
  "public/dbs-control-import.js",
  "public/dbs-control-orcamentos-v2.js",
  "public/dbs-control-orcamentos-flex.js",
  "public/dbs-control-orcamentos-pdf.js",
  "public/dbs-control-pdf.js",
  "public/dbs-control-os-viewer.js",
  "public/dbs-control-observations.js",
];

// A previous corrupted deployment inserted a model-output truncation marker
// into the static HTML. The browser then rendered the shell but stopped before
// declaring ERP_STATE/DBS_CONTROL_READY, leaving the operation stuck at
// "Sincronização aguardando". Keep this artifact-level guard in CI so a bad
// publication can never silently replace a working operational build.
for (const [file, source] of [
  ["public/dbs-control.html", html],
  ...firstPartyScripts.map((file) => [file, fs.readFileSync(file, "utf8")]),
]) {
  assert.doesNotMatch(source, /(?:Warning: truncated output|…\d+ tokens truncated…)/, `${file} contém marcador de truncamento de publicação.`);
}

for (const file of firstPartyScripts) {
  const source = fs.readFileSync(file, "utf8");
  try {
    new vm.Script(source, { filename: file });
    parsedInlineScripts += 1;
  } catch (error) {
    console.error("Falha de sintaxe em " + file + ": " + (error.stack || error.message));
    process.exitCode = 1;
  }
}

const tabIds = new Set([...html.matchAll(/\bid=["'](tab-[^"']+)["']/g)].map((m) => m[1]));
const referencedTabs = new Set();
for (const source of [html, ux]) {
  for (const match of source.matchAll(/switchTab\(\s*['"]([^'"]+)['"]/g)) {
    if (match[1].startsWith("tab-")) referencedTabs.add(match[1]);
  }
}
const missingTabs = [...referencedTabs].filter((id) => !tabIds.has(id));
assert.deepEqual(missingTabs, [], "Há ações de navegação para abas inexistentes: " + missingTabs.join(", "));

const cloudFunctions = fs.readFileSync("src/lib/dbs-control.functions.ts", "utf8");
const collaboratorEquipmentStart = cloudFunctions.indexOf("async function persistDbsControlCollaboratorEquipmentCreates");
const collaboratorEquipmentEnd = cloudFunctions.indexOf("async function persistDbsControlMasterDeltas", collaboratorEquipmentStart);
assert.ok(collaboratorEquipmentStart >= 0 && collaboratorEquipmentEnd > collaboratorEquipmentStart,
  "O cadastro de equipamento do colaborador deve ter um fluxo server-side próprio.");
const collaboratorEquipmentWriter = cloudFunctions.slice(collaboratorEquipmentStart, collaboratorEquipmentEnd);
assert.match(collaboratorEquipmentWriter, /collaboratorScope\.baseActive !== true/, "O cadastro deve exigir uma base ativa.");
assert.doesNotMatch(collaboratorEquipmentWriter, /collaboratorScope\.canIssueWorkOrders/, "O cadastro em uma OS já atribuída não deve exigir permissão para emitir novas OS.");
assert.match(collaboratorEquipmentWriter, /allowedClientIds\.has\(clientId\)/, "O cadastro deve aceitar somente clientes vinculados à base do colaborador.");
assert.match(collaboratorEquipmentWriter, /normalizeDbsStatus\(clientResult\.data\.status\)[\s\S]*?clientStatus !== "ativo"/, "Equipamento não pode ser cadastrado em cliente inativo.");
assert.match(collaboratorEquipmentWriter, /siteResult\.data\.client_id[\s\S]*?!== clientId/, "O local informado precisa pertencer ao mesmo cliente do equipamento.");
assert.match(collaboratorEquipmentWriter, /const existingResult = await supabaseAdmin[\s\S]*?\.eq\("id", rawId\)[\s\S]*?matchesExisting/, "Retries devem conferir o UUID e aceitar somente o mesmo cadastro, sem alterar registros existentes.");
assert.match(collaboratorEquipmentWriter, /\.from\("dbs_control_equipment"\)[\s\S]*?\.insert\(\{ id: rawId, \.\.\.payload \}\)/, "O colaborador deve somente inserir um equipamento novo.");
assert.doesNotMatch(collaboratorEquipmentWriter, /\.from\("dbs_control_equipment"\)[\s\S]{0,500}?\.(?:update|upsert)\(/, "O fluxo do colaborador não pode atualizar nem fazer upsert em equipamentos existentes.");
assert.match(collaboratorEquipmentWriter, /\.from\("dbs_control_work_order_equipment"\)[\s\S]*?\.upsert\(\{ work_order_id: orderId, equipment_id: rawId \}/, "O vínculo com a OS deve ser feito por upsert idempotente na tabela de associação.");
assert.match(collaboratorEquipmentWriter, /DBS_EQUIPMENT_TAG_DUPLICATE/, "TAG duplicada no mesmo cliente deve ser bloqueada no servidor.");
assert.match(cloudFunctions, /savedEquipment\.equipmentMap\.forEach/, "O UUID local deve continuar mapeado para vincular uma OS emitida no mesmo delta.");
assert.match(cloudFunctions, /persistDbsControlCollaboratorEquipmentCreates\(/, "O delta do colaborador deve usar o cadastro server-side restrito.");
assert.match(cloudFunctions, /changes\.clientes\?\.length[\s\S]*?changes\.sites\?\.length[\s\S]*?changes\.locais\?\.length[\s\S]*?changes\.servicos\?\.length[\s\S]*?changes\.pecas\?\.length[\s\S]*?changes\.compras\?\.length[\s\S]*?changes\.orcamentos\?\.length/, "Clientes, locais, serviços, peças, compras e orçamentos continuam fora da permissão do colaborador.");
assert.doesNotMatch(
  cloudFunctions.match(/if \(user\.role_key === "COLABORADOR" && \([\s\S]*?\n    \)\) \{[\s\S]*?\n    \}/)?.[0] ?? "",
  /changes\.equipamentos\?\.length/,
  "O cadastro de equipamentos deve ter autorização específica, sem liberar os demais cadastros ao colaborador.",
);
assert.match(route, /DBS_EQUIPMENT_BASE_REQUIRED/, "A tela deve explicar quando falta vínculo de base/permissão para cadastrar equipamento.");
assert.match(route, /DBS_EQUIPMENT_\[A-Z_\]\+/, "Erros permanentes do cadastro não podem virar retries infinitos de sincronização.");
const osAttachmentUploadStart = cloudFunctions.indexOf("export const uploadDbsControlOsAttachment");
const osAttachmentUploadEnd = cloudFunctions.indexOf("export const getDbsControlDashboardSummary", osAttachmentUploadStart);
assert.ok(osAttachmentUploadStart >= 0 && osAttachmentUploadEnd > osAttachmentUploadStart, "O upload de evidências da OS deve permanecer no backend autenticado.");
const osAttachmentUploadHandler = cloudFunctions.slice(osAttachmentUploadStart, osAttachmentUploadEnd);
assert.ok(osAttachmentUploadHandler.includes("employee?.dbs_control_base_id"), "O upload deve reconhecer a base configurada no cadastro RH do colaborador.");
assert.ok(osAttachmentUploadHandler.includes("resolvedBaseId !== configuredBaseId"), "O upload deve falhar fechado se a base RH não puder ser resolvida.");
assert.ok(osAttachmentUploadHandler.includes("collaboratorScope?.baseActive !== true"), "O upload deve bloquear colaboradores sem base ativa.");
assert.ok(osAttachmentUploadHandler.includes("allowedClientIds.has(orderClientId)"), "O upload deve respeitar os clientes vinculados à base, mesmo com ID/protocolo direto.");
assert.ok(osAttachmentUploadHandler.includes("if (!assigned && !technicianMatches)"), "O upload deve continuar restrito à OS do colaborador.");
const fieldControl = fs.readFileSync("src/lib/fieldcontrol.functions.ts", "utf8");
const atomicSnapshotMigration = fs.readFileSync("supabase/migrations/20261016134345_dbs_control_snapshot_atomic_save.sql", "utf8");
const protocolReconciliationMigration = fs.readFileSync("supabase/migrations/20261017222141_dbs_control_snapshot_reconcile_by_protocol.sql", "utf8");
const deltaMigration = fs.readFileSync("supabase/migrations/20261026132126_dbs_control_delta_outbox_v2.sql", "utf8");
const completedOsGuardMigration = fs.readFileSync("supabase/migrations/20261018010515_dbs_control_relational_os_guard.sql", "utf8");
const partsInventoryMigration = fs.readFileSync("supabase/migrations/20261026130000_dbs_control_delta_outbox.sql", "utf8");
const legacyBackfillMigration = fs.readFileSync("supabase/migrations/20261026140453_dbs_control_legacy_relational_backfill.sql", "utf8");
const legacyHistoryRepairMigration = fs.readFileSync("supabase/migrations/20261026141455_dbs_control_legacy_history_repair.sql", "utf8");
const deletedAtMigration = fs.readFileSync("supabase/migrations/20261026141618_dbs_control_deleted_at_backfill.sql", "utf8");
const creatorAttributionMigration = fs.readFileSync("supabase/pending-migrations/20261202190000_dbs_control_work_order_creator_backfill.sql", "utf8");
const protocolMigration = fs.readFileSync("supabase/migrations/20261026151710_dbs_control_autogenerate_protocol.sql", "utf8");
const protocolLookupFixMigration = fs.readFileSync("supabase/migrations/20261026151749_dbs_control_delta_empty_protocol_fix.sql", "utf8");
const timestampMigration = fs.readFileSync("supabase/migrations/20261026153546_dbs_control_normalize_empty_timestamps.sql", "utf8");
const collaboratorIndependentAccessMigration = fs.readFileSync("supabase/migrations/20261026160914_dbs_control_collaborator_independent_access.sql", "utf8");
const collaboratorPrivateScopeMigration = fs.readFileSync("supabase/migrations/20261026161106_dbs_control_private_employee_scope.sql", "utf8");
assert.match(creatorAttributionMigration, /o\.created_at = e\.created_at/, "O backfill de autoria só usa evento no timestamp exato de criação.");
assert.match(creatorAttributionMigration, /having count\(distinct e\.actor_user_id\) = 1/i, "O backfill só aceita um autor inequívoco.");
assert.match(creatorAttributionMigration, /o\.created_by_user_id is null/i, "O backfill nunca substitui autoria já registrada.");
assert.match(cloudFunctions, /export const applyDbsControlDelta/, "A gravação do DBS CONTROL deve usar a API de deltas relacionais.");
assert.match(cloudFunctions, /resolveDbsControlWorkOrderLegacyMap\(scope\.scopeKey, changes\.ordens \?\? \[\]\)/, "A sincronização deve resolver IDs locais de OS pelo mapa legado.");
assert.match(cloudFunctions, /version: mappedCanonical\.version/, "Uma OS já vinculada deve usar sempre a versão canônica mais recente.");
assert.match(cloudFunctions, /const resolvedOrderId = mappedCanonical\?\.id \?\? localOrderId/, "Um draft legado mapeado deve consultar a OS canônica antes de classificar uma emissão de colaborador.");
assert.match(cloudFunctions, /work_order_id: !isNewCollaboratorOrder[\s\S]*?mappedCanonical\?\.id/, "Um draft legado mapeado deve enviar o UUID canônico para atualizar a OS existente.");
assert.match(cloudFunctions, /protocol: \(mappedCanonical\?\.protocol \?\? protocol\) \|\| undefined/, "A atualização mapeada deve preservar o protocolo canônico.");
assert.match(cloudFunctions, /Number\(mappedCanonical\?\.version \?\? expectedVersion\)/, "A atualização mapeada deve enviar a versão atual do banco.");
assert.doesNotMatch(cloudFunctions, /if \(user\.role_key === "COLABORADOR"\)[\s\S]{0,260}workOrderLegacyMap\.delete\(localId\)/, "O fluxo do colaborador não pode descartar um vínculo legado explícito de uma OS já criada.");
assert.doesNotMatch(cloudFunctions, /rpc\("dbs_control_save_snapshot_safe_v2"/, "Nenhum autosave novo pode chamar o RPC de snapshot completo.");
assert.match(atomicSnapshotMigration, /for update/i, "A gravação atômica deve bloquear o snapshot do escopo durante a transação.");
assert.match(atomicSnapshotMigration, /pg_advisory_xact_lock\(hashtextextended\(v_scope_key, 0\)\)/i, "A primeira gravação também deve ser serializada quando ainda não existe snapshot.");
assert.match(atomicSnapshotMigration, /not \(v_key = any\(v_seen_keys\)\)/, "A migração deve preservar OS ausentes de autosaves atrasados.");
assert.match(atomicSnapshotMigration, /grant execute on function public\.dbs_control_save_snapshot_safe\(jsonb\) to service_role/i, "O RPC de snapshot deve ser restrito ao service_role.");
assert.match(cloudFunctions, /function fetchAllDbsControlWorkOrders\s*\(/, "A hidratação precisa buscar todas as OS, não apenas o limite padrão do Supabase.");
assert.match(cloudFunctions, /const merged: Record<string, unknown> = \{ \.\.\.current \};[\s\S]*?for \(const \[key, value\] of Object\.entries\(canonical\)\)/, "Campos canônicos preenchidos no banco devem prevalecer sobre snapshots legados.");
assert.match(cloudFunctions, /preserveCompletedWorkOrderStatus: true/, "A hidratação das OS deve proteger uma conclusão já registrada no snapshot contra status canônico desatualizado.");
assert.match(cloudFunctions, /isCompleted\(item\?\.status\) && !isCompleted\(canonical\?\.status\)/, "Um status canônico antigo não pode reabrir uma OS concluída no snapshot.");
assert.match(cloudFunctions, /status: canonicalCompleted \? "Concluída" : \(snapshotCompleted \? merged\.status : canonical\.status\)/, "Um completed_at antigo ou inconsistente não pode rebaixar o status concluído do snapshot.");
assert.match(cloudFunctions, /\.limit\(pageSize\)[\s\S]*?\.gt\("id", cursor\)/, "A consulta de OS deve usar paginação por cursor para a base completa.");
assert.match(cloudFunctions, /fetchAllDbsControlWorkOrders\(\s*(?:\{\s*\}|\n)/, "A hidratação e a auditoria devem usar a consulta paginada.");
assert.match(fieldControl, /async function preserveUserScopedSnapshotsBeforeCompanyLink\(userId: string, companyId: string\)/, "Vincular o administrador a uma empresa deve verificar snapshots pessoais preexistentes.");
assert.match(fieldControl, /if \(userDbs\.data && companyDbs\.data\)/, "O vínculo deve pausar quando os escopos pessoal e empresarial já têm snapshots DBS divergentes.");
assert.match(fieldControl, /if \(userTreasury\.data && companyTreasury\.data\)/, "O vínculo deve pausar quando os dois escopos financeiros já têm snapshots.");
assert.doesNotMatch(fieldControl, /from\("dbs_control_snapshots"\)\.insert\(/, "O vínculo não pode criar um novo snapshot DBS completo.");
assert.match(fieldControl, /Existe um retrato legado do DBS CONTROL no escopo pessoal/, "Um snapshot DBS legado deve bloquear o vínculo até a reconciliação relacional, sem perder a origem.");
assert.doesNotMatch(fieldControl, /from\("treasury_snapshots"\)\.insert\(/, "O vínculo não pode criar novos snapshots financeiros legados.");
assert.match(fieldControl, /await preserveUserScopedSnapshotsBeforeCompanyLink\(String\(data\.id\), String\(companyId\)\)/, "A preservação deve acontecer antes de atualizar company_id do administrador.");
assert.match(route, /const reconciledInitialState = cloudState/, "Quando existe snapshot compartilhado, a hidratação deve usar somente o estado canônico da nuvem.");
assert.match(route, /if \(!cloudState && !employeeModeRef\.current\) \{[\s\S]*?A base compartilhada não retornou dados[\s\S]*?type: "DBS_CONTROL_CLOUD_STATE", state: initialState, baseState: initialState, allowEmptyBaseBootstrap: true/, "Quando não há dados canônicos, um cache local com dados não pode ser promovido silenciosamente a fonte compartilhada.");
assert.match(html, /const cloudBaseState = msg\.baseState[\s\S]*?let stateForHydration = msg\.state/, "Uma resposta menor da nuvem deve partir do estado canônico e só incorporar linhas de inventário identificadas para recuperação.");
assert.match(html, /dbsControlCollectMissingMasterDeltas/, "A hidratação deve identificar peças/compras locais ausentes antes de renderizar a nuvem.");
assert.match(html, /requestId = 'recovery:inventory:'/, "A recuperação de inventário deve enviar somente deltas idempotentes, nunca o snapshot completo.");
assert.match(html, /Base confirmada · cópia local preservada/, "Uma redução sem linha de inventário recuperável deve preservar a cópia local para auditoria.");
assert.match(html, /dbsControlSubtractCommittedChanges/, "Um lote parcial deve consolidar peças/compras confirmadas mesmo quando outra OS gerar conflito.");
assert.match(route, /function dbsControlStateIsSmallerThan\(/, "A inicialização deve detectar quando a nuvem tem menos registros que a cópia local.");
assert.match(route, /if \(!employeeModeRef\.current && localHasData && dbsControlStateIsSmallerThan\(localState, cloudState\)\)/, "A inicialização deve detectar uma redução administrativa sem comparar o recorte filtrado do colaborador.");
assert.match(route, /const reconciledLatestState = latestCloudState/, "O Realtime deve hidratar somente o estado canônico, sem misturar cache local.");
assert.match(route, /if \(!employeeModeRef\.current && dbsControlStateIsSmallerThan\(localRecoveryStateRef\.current, latestCloudState\)\)/, "A redução do snapshot deve ser registrada para diagnóstico sem bloquear o salvamento administrativo.");
assert.match(route, /pendingChangesRef/, "A fila de salvamento deve transportar somente alterações por registro.");
assert.match(route, /scope: \"dbs-control-sync\"/, "Falhas, retries e reconciliações precisam gerar logs estruturados sem payload operacional.");
assert.match(route, /realtime_status/, "O estado do canal Realtime precisa ser observável no navegador.");
assert.doesNotMatch(html, /if \(msg\.status === 'error'\) DBS_CONTROL_DASHBOARD_LOAD_STATUS = 'error'/, "Uma falha de gravação local não pode apagar os KPIs canônicos do dashboard.");
assert.match(route, /applyDbsControlDelta/, "A rota deve persistir deltas no contrato relacional.");
assert.match(route, /collaboratorVersionConflict/, "Conflito de versão durante a execução do colaborador deve ter caminho de rebase seguro.");
assert.match(route, /DBS_CONTROL_CONFLICT_RECONCILED/, "O rebase do colaborador deve hidratar a versão canônica antes de reenviar o delta.");
assert.match(route, /duplicateProtocolConflicts[\s\S]*?sameClient[\s\S]*?sameDescription[\s\S]*?draftChanges = \{\}/, "Uma OS já criada com o mesmo cliente e descrição deve ser reconhecida sem replay do draft duplicado.");
assert.match(route, /A OS já existe na versão canônica; intenção original preservada em quarentena sem criar duplicata/, "A intenção duplicada deve permanecer auditável em quarentena.");
assert.match(route, /já existe uma os com este protocolo/, "A reconciliação também deve reconhecer a mensagem legada de protocolo já existente.");
assert.match(route, /dbsControlStateOrderIsCompleted/, "O rebase automático nunca pode atravessar a proteção de OS concluída.");
assert.match(cloudFunctions, /export const deleteDbsControlWorkOrder/, "A exclusão de OS deve usar uma intenção relacional própria, sem autosave de snapshot.");
assert.match(cloudFunctions, /event_type: "work_order_deleted"/, "A exclusão deve gerar evento auditável na mesma transação da OS.");
assert.match(cloudFunctions, /patch: \{ deleted_at: deletedAt \}/, "A exclusão deve ser lógica e enviar somente deleted_at.");
assert.match(route, /msg\.type === "DBS_CONTROL_DELETE_WORK_ORDER"/, "A rota deve receber a intenção explícita de exclusão.");
assert.match(html, /const DBS_CONTROL_PENDING_DELETES = new Map\(\)/, "O iframe deve manter rollback local enquanto a exclusão aguarda confirmação.");
assert.match(html, /type: 'DBS_CONTROL_DELETE_WORK_ORDER'/, "A exclusão deve sair do autosave e seguir pelo canal dedicado.");
assert.doesNotMatch(html, /function excluirOSComSeguranca\(osId\) \{[\s\S]*?saveState\(\); renderizarTudo\(\);/, "Excluir uma OS não pode reenviar o snapshot/delta completo.");
assert.match(html, /DBS_CONTROL_DELETE_WORK_ORDER_ACK/, "O fluxo de exclusão deve aguardar ACK antes de consolidar a cópia local.");

assert.match(route, /isCompleted\(localRecord\.status\) && !isCompleted\(cloudRecord\.status\)/, "Uma resposta de nuvem atrasada não pode reabrir uma OS concluída localmente.");
assert.match(route, /"concluidoPorEmployeeId"[\s\S]*?"fotoDepois"/, "A reconciliação deve preservar os campos de execução já preenchidos na OS concluída.");
assert.match(route, /if \(hasValue\(value\) \|\| !hasValue\(combined\[field\]\)\) combined\[field\] = value/, "Dados locais só podem preencher campos vazios da nuvem.");
assert.match(html, /DBS_AIR_ERP_STATE_PRE_CLOUD_HYDRATION/, "O estado local precisa ser copiado antes da hidratação da nuvem.");
assert.match(html, /const collaboratorSession = new URLSearchParams\(window\.location\.search\)\.get\('mode'\) === 'employee';[\s\S]*?const cloudReturnedFewerRecords = !collaboratorSession/, "O modo colaborador deve permitir a hidratação de uma base filtrada sem tratar o recorte autorizado como perda de dados.");
assert.match(html, /Não substitui um backup maior por um estado local menor/, "Um backup local mais completo não deve ser sobrescrito por um estado menor.");
assert.match(html, /function verificarRecuperacaoLocalDBS\s*\(/, "A central de cadastros deve expor recuperação de cópias locais.");
assert.match(html, /DBS_AIR_ERP_STATE_PREVIOUS/, "O fluxo de recuperação deve procurar o backup local anterior.");
assert.match(html, /function mesclarEstadoRecuperacaoDBS\s*\(/, "A recuperação deve mesclar sem remover registros.");
assert.match(html, /atualizarSelects\(\)/, "A troca de aba deve atualizar seletores dos formulários.");
assert.match(html, /safe\(window\.renderizarOrcamentos\)/, "A aba Orçamentos precisa de renderização própria.");
assert.match(fs.readFileSync("public/dbs-control-orcamentos-v2.js", "utf8"), /window\.renderizarOrcamentos/, "O módulo de orçamentos deve expor seu renderizador.");
assert.match(html, /function switchTab\s*\(/, "A navegação principal switchTab precisa existir.");
assert.match(html, /function renderizarAbaAtiva\s*\(/, "O renderizador sob demanda precisa existir.");
assert.match(html, /employeeTab[\s\S]*?tab-dashboard[\s\S]*?tab-pwa[\s\S]*?tab-nova-os/, "O modo colaborador deve permitir apenas dashboard, Minhas OS e emissão autorizada.");
assert.match(html, /data-employee-visible=["']true["']/, "A área do colaborador precisa ter item de navegação explícito.");
assert.match(route, /msg\.type === ["']DBS_CONTROL_SAVE["']/, "A rota deve receber eventos de salvamento do iframe.");
assert.match(route, /msg\.type === ["']DBS_CONTROL_READY["']/, "A rota deve sincronizar o estado inicial do iframe.");
assert.match(route, /const persist = async \(\) => \{[\s\S]*?applyDbsControlDelta/, "O salvamento na nuvem precisa ser processado por deltas.");
assert.match(route, /saveQueueRef = useRef<Promise<void>>\(Promise\.resolve\(\)\)/, "Os salvamentos em um mesmo dispositivo devem ser serializados para evitar gravações fora de ordem.");
assert.match(route, /saveQueueRef\.current = saveQueueRef\.current\.then\(persist, persist\)/, "Cada gravação deve aguardar a anterior mesmo quando a anterior falhar.");
assert.match(route, /v=2026\d{4}-[a-z-]+-\d+/, "A tela do DBS Control deve usar uma versão de URL nova para evitar HTML antigo em cache no celular.");
assert.match(html, /dbs-employee-issue-cta/, "O colaborador autorizado precisa ter uma ação de emissão visível mesmo com o menu lateral recolhido.");
assert.match(html, /dbs-employee-menu-final-20261026/, "O colaborador precisa de um menu único e preenchido, sem uma segunda navegação no cabeçalho.");
assert.match(html, /data-employee-visible=["']true["']/, "O menu do colaborador precisa conter Dashboard e Minhas OS.");
assert.match(html, /data-employee-issue-visible=["']true["']/, "O menu do colaborador precisa conter Emitir OS quando autorizado.");
assert.doesNotMatch(html, /id=["']dbs-employee-context-nav["']/, "A navegação não deve ficar duplicada em um cabeçalho separado.");
assert.doesNotMatch(html, /employee-issue-inline/, "A emissão de OS não deve ser duplicada dentro da tela Minhas OS.");
assert.match(html, /Selecionar todos deste cliente/, "A seleção múltipla de equipamentos deve usar o cliente como único contexto físico da nova OS.");
const employeeDashboardSource = html.slice(html.indexOf("function renderizarEmployeeDashboard"), html.indexOf("function renderizarAbaAtiva"));
assert.doesNotMatch(employeeDashboardSource, /＋ Emitir OS/, "O dashboard não deve duplicar a ação Emitir OS do cabeçalho.");
assert.doesNotMatch(employeeDashboardSource, /tab-nova-os|Emitir nova OS/, "O dashboard não deve duplicar a ação Emitir OS; ela fica no menu único do colaborador.");
assert.match(html, /id=["']dbs-employee-bottom-nav["'][\s\S]*?data-employee-issue-nav=["']true["']/, "O menu móvel deve concentrar a emissão de OS em um único ponto.");
assert.match(employeeNavigation, /issueBottomItems/, "A visibilidade de Emitir OS deve ser sincronizada também no menu móvel.");
assert.match(html, /dbs-control-employee-nav\.js\?v=20261029-ops-workspace-1/, "O menu móvel precisa invalidar o cache do script de navegação após a mudança operacional.");
assert.match(employeeDashboardSource, /base_active/, "A emissão do colaborador deve exigir uma base ativa também no dashboard.");
assert.doesNotMatch(employeeDashboardSource, /Meu dashboard/, "O colaborador deve ter um único rótulo consistente para o painel.");
assert.match(html, /canIssueOs = params\.get\('can_issue_os'\) === '1'[\s\S]*?dbs-employee-issue-cta/, "A ação de emissão deve respeitar a flag de autorização recebida do servidor.");
assert.match(rhFunctions, /let baseActive = false[\s\S]*?baseActive = baseStatus === "ativo" \|\| baseStatus === "active"/, "A autorização do colaborador deve validar o estado da base, não o texto do nome.");
assert.match(rhFunctions, /can_issue_work_orders: Boolean\(resolvedEmployee\.dbs_control_can_issue_work_orders && baseActive\)/, "A permissão de emitir OS deve chegar ao portal quando a base vinculada estiver ativa.");
assert.doesNotMatch(rhFunctions, /can_issue_work_orders:[^\n]*baseName !== null/, "O nome da base não pode bloquear uma permissão já autorizada.");
assert.match(route, /base_active=\$\{access\.data\.employee\?\.base_active \? "1" : "0"\}/, "O shell deve transportar o estado da base sem depender do nome exibido.");
assert.match(route, /handleEmployeeFrameLoad/, "O shell deve reaplicar o título e esconder ações duplicadas quando o CDN entregar o HTML legado.");
assert.match(route, /onLoad=\{handleEmployeeFrameLoad\}/, "A correção visual do colaborador deve ser aplicada no carregamento do iframe.");
assert.match(route, /DBS_CONTROL_PARENT_READY/, "O pai autenticado deve confirmar o handshake do iframe para não perder a hidratação no mobile.");
assert.match(route, /readyHydrationInFlightRef/, "A hidratação inicial deve ser serializada quando o iframe repetir o handshake.");
assert.match(html, /dbs-employee-clean-nav-20261027/, "O painel do colaborador deve carregar o refinamento visual sem depender de cache antigo.");
assert.match(html, /dbs-employee-mobile-stability-20261028/, "O portal mobile deve carregar a camada final de estabilidade sem reflow durante a execução.");
assert.match(html, /notifyDbsControlParentReady/, "O shell deve reenviar o handshake sem criar gravações duplicadas.");
assert.match(html, /DBS_CONTROL_READY_RETRY_ATTEMPTS >= 12/, "O retry do handshake precisa ser limitado para não criar tráfego infinito.");
assert.match(html, /if \(!DBS_CONTROL_READY_SENT\) notifyDbsControlParentReady\(\)/, "O ACK do pai não pode iniciar um loop infinito de READY/ACK.");
assert.match(employeeNavigation, /syncIssueVisibility/, "A navegação deve reaplicar a visibilidade de Emitir OS após o carregamento do iframe.");
assert.match(employeeNavigation, /base_active.*!== '0'/, "A emissão deve continuar bloqueada quando a base vinculada estiver inativa.");
assert.match(html, /<span>Meu painel<\/span>/, "O colaborador deve ver um único ponto de entrada chamado Meu painel.");
assert.doesNotMatch(html, /<span>Dashboard Principal<\/span>/, "O rótulo antigo Dashboard Principal não deve duplicar a experiência do colaborador.");
assert.doesNotMatch(adminSurface, /<p className="text-sm font-bold text-slate-900">Módulo RH<\/p>/, "O admin não deve criar um segundo cabeçalho em cima do centro RH.");
assert.doesNotMatch(rhWorkspace, /Acesso rápido[\s\S]*Cadastrar funcionário[\s\S]*Tratar solicitações/, "O RH não deve repetir o mesmo bloco de ações rápidas duas vezes.");
assert.match(html, /function renderizarEmployeeDashboard\(\)/, "O colaborador precisa de um dashboard próprio de progresso.");
assert.match(html, /await saveStateAndConfirmCloud\(\)/, "A criação da OS do colaborador deve aguardar ACK relacional antes de sair do formulário.");
assert.doesNotMatch(html, /const confirmation = employeeMode\s*\?\s*await saveStateAndConfirmCloud\(\)\s*:\s*\(saveState\(\), \{ ok: true \}\)/, "A emissão administrativa também deve aguardar ACK relacional; não pode confirmar apenas o cache local.");
assert.match(html, /registerPendingIssueDraft\(novaOS\)/, "Falha ou perda de conexão na criação deve preservar o draft local da OS.");
assert.match(html, /id: 'draft-' \+/, "A emissão do colaborador deve usar uma chave local idempotente, nunca um protocolo sequencial fabricado no frontend.");
assert.match(html, /mergePendingIssueDrafts\(mergeCollaboratorCloudState\(stateForHydration\)\)/, "Um rascunho de OS não confirmado deve sobreviver à hidratação após recarregar a página.");
assert.match(html, /const queuedLocally = saveResult\?\.queuedLocally === true/, "A conclusão deve distinguir confirmação relacional de fila local.");
assert.match(html, /renderizarDbsControlCurrentMode\(true\)/, "A conclusão deve renderizar apenas a tela operacional depois do ACK, sem desmontar o shell inteiro.");
assert.match(html, /function dbsControlCompactLocalState\(state\)/, "A cópia local deve compactar evidências binárias para evitar estouro no celular.");
assert.match(html, /function saveExecutionDraft\(osId\)/, "O preenchimento da execução deve ter rascunho durável por OS.");
assert.ok(html.includes("function shouldDeferDbsControlEmployeeExecutionRender(force = false)") && html.includes("document.querySelectorAll('.employee-execution[open]')") && html.includes("document.querySelector('.employee-execution-body:focus-within')") && html.includes('document.querySelector(\'.employee-execution-body canvas.sig-canvas[data-dbs-drawing="true"]\')'), "Eventos de sincronização devem preservar o acordeão aberto, o foco de edição e o canvas de assinatura.");
assert.match(html, /const beforeCompletion = JSON\.parse\(JSON\.stringify\(os\)\)/, "A conclusão deve guardar o estado anterior para rollback seguro.");
assert.match(html, /ERP_STATE\.ordens\[currentIndex\] = beforeCompletion/, "Uma conclusão sem ACK deve restaurar a OS anterior.");
assert.match(html, /mergeCollaboratorCloudState\(stateForHydration\)/, "Leitura atrasada não pode reabrir visualmente uma OS concluída.");
assert.match(html, /a assinatura do cliente é obrigatória para concluir/, "A regra deve exigir relato para registrar e assinatura para concluir.");
assert.doesNotMatch(html, /if \(!observationText\)/, "Observação complementar não pode bloquear a conclusão da OS.");
assert.doesNotMatch(html, /if \(technicalChecklistTotal > 0 && technicalChecklistDone < technicalChecklistTotal\)/, "Checklist técnico não pode bloquear a conclusão da OS.");
assert.doesNotMatch(html, /if \(!hasParts && !noPartsConfirmed\)/, "Peças ou confirmação de ausência de peças não podem bloquear a conclusão da OS.");
assert.doesNotMatch(html, /if \(!beforeFile && !os\.fotoAntes\)/, "Foto antes deve ser opcional.");
assert.doesNotMatch(html, /if \(!afterFile && !os\.fotoDepois\)/, "Foto depois deve ser opcional.");
assert.doesNotMatch(html, /Registre a assinatura do cliente antes de concluir/, "A tela não deve usar a mensagem antiga que bloqueava genericamente o relatório.");
assert.match(html, /const signatureDraft = DBS_SIGNATURE_DRAFTS\.get\(String\(osId\)\)/, "A assinatura recuperada do rascunho local deve ser considerada antes de qualquer envio.");
assert.match(html, /const hasSignature = Boolean\(signatureDraft \|\| canvasHasSignature \|\| existingSignaturePath\)/, "A assinatura deve ser detectada pelo canvas, rascunho ou caminho persistido da OS.");
assert.match(html, /canvas\.dataset\.dbsDrawing = 'true'[\s\S]*?canvas\.dataset\.dbsDrawing = 'false'/, "O desenho da assinatura deve impedir que atualizações realtime desmontem o canvas durante o toque.");
assert.match(html, /Persist the exact client signature locally before starting any network request[\s\S]*?saveExecutionDraft\(osId\)/, "A assinatura deve ser persistida localmente antes de iniciar uploads ou fechar a OS.");
assert.match(html, /uploadOsAttachmentToCloud\(os\.id, 'assinatura', signature, 'assinatura-cliente\.png', 40000\)/, "O upload da assinatura deve usar uma janela de tempo adequada a arquivos maiores.");
assert.match(html, /signatureConfirmedInStorage[\s\S]*?!signatureUpload\?\.result\?\.pendingLocal/, "A conclusão só pode avançar depois que a assinatura estiver confirmada no Storage.");
assert.match(html, /signatureQueuedForOffline[\s\S]*offlineShell[\s\S]*signatureUpload\?\.result\?\.pendingLocal[\s\S]*signatureUpload\?\.result\?\.requestId/,
  "A assinatura pendente só pode acompanhar uma conclusão local no shell offline protegido e com requestId durável.");
// Critical close must never be silently discarded because a stale local
// baseline already labels the same OS as completed.
assert.match(html, /function dbsControlOrderMatchesRequiredId\(order, requiredOrderId\)/,
  "O fechamento crítico precisa identificar a OS exata por ID/protocolo.");
assert.match(html, /function buildDbsControlDelta\(previousState, nextState, forcedOrderId = ''\)/,
  "O construtor de delta deve aceitar a OS explicitamente submetida para fechamento.");
assert.match(html, /if \(key === 'ordens' && forcedOrderId && dbsControlOrderMatchesRequiredId\(row, forcedOrderId\)\) \{\s*changedRows\.push\(dbsControlDeltaRecord\(row, key\)\);\s*return;/,
  "Uma OS submetida criticamente deve ser enviada mesmo se a base local antiga a considera concluída.");
assert.match(html, /const requiredOrderId = String\(options\?\.requiredOrderId \?\? ''\)\.trim\(\)/,
  "O salvamento crítico deve validar o identificador de OS exigido.");
assert.match(html, /if \(!dbsControlDeltaHasRows\(changes\)\) \{\s*if \(requiredOrderId\) \{\s*throw new Error\(/,
  "O fechamento crítico nunca pode retornar noop silenciosamente quando nenhum delta foi gerado.");
assert.match(html, /critical: options\?\.critical === true/,
  "A fila local durável deve preservar a prioridade crítica do fechamento para o shell autenticado.");
assert.match(html, /atendimentoStatus === 'concluida' && !signatureConfirmedInStorage && !signatureQueuedForOffline/,
  "O fluxo online não pode concluir uma OS com assinatura ainda pendente no dispositivo.");
assert.match(html, /employee-execution-body canvas\.sig-canvas\[data-dbs-drawing="true"\]/, "O renderizador deve preservar o formulário enquanto o cliente estiver assinando.");
assert.match(html, /catch\(error => \(\{ field: 'fotoAntes'/, "Falha de upload de foto deve ser tratada sem perder a conclusão da OS.");
assert.match(html, /Preencha o relato técnico e colha a assinatura do cliente para concluir a OS[\s\S]*?Fotos, checklist, observações complementares, peças e localização são opcionais/, "A interface deve distinguir a assinatura obrigatória das evidências complementares opcionais.");
assert.match(html, /switchTab\('tab-dashboard', dashboardNav \|\| undefined\)/, "O login do colaborador deve abrir automaticamente o dashboard de progresso.");
assert.match(route, /className="relative flex h-\[100dvh\] min-h-0 flex-col overflow-hidden/, "O shell autenticado do DBS CONTROL deve ocupar a altura total da tela sem cortar o iframe quando o aviso de sincronização aparece.");
assert.match(route, /className="min-h-0 w-full flex-1 border-0"/, "O iframe do DBS CONTROL deve ocupar o espaço restante em telas móveis.");
assert.match(html, /const collaboratorSession = new URLSearchParams\(window\.location\.search\)\.get\('mode'\) === 'employee';[\s\S]*?if \(collaboratorSession && \(!DBS_CONTROL_CLOUD_READY/, "O modo colaborador deve aguardar a hidratação filtrada antes de renderizar OS do cache local.");
assert.match(html, /Release the filtered view before rendering/, "A hidratação filtrada deve liberar o portal do colaborador antes da renderização da mesma mensagem.");
assert.doesNotMatch(html, /boot\(\)\s*\{\s*injectSiteField\(\);/, "A emissão de OS não deve mais injetar o campo Local de atendimento.");
assert.match(html, /#os-select-site, \.dbs-site-field\{display:none !important\}/, "O campo legado de local deve permanecer oculto mesmo quando um cache antigo carregar o script.");
assert.match(html, /function currentSiteId\(\)\{\s*return '';/, "O equipamento deve ser a única referência física para novas OS.");
const styles = fs.readFileSync("src/styles.css", "utf8");
assert.match(styles, /body:has\(input\[autocomplete=\"username\"\]\)[\s\S]*?\.grid-cols-1\.lg\\:grid-cols-2 > div:first-child \{\s*display: none !important;/, "O login mobile não deve deixar um painel de apresentação vazio acima do formulário.");
assert.match(loginRoute, /autoCapitalize=\"none\"[\s\S]*?autoCorrect=\"off\"[\s\S]*?enterKeyHint=\"next\"/, "O campo de identificação deve respeitar teclado e preenchimento do celular.");
assert.match(loginRoute, /role=\"alert\" aria-live=\"polite\"/, "Falhas de login precisam ser anunciadas de forma acessível no celular.");
assert.match(ux, /DOMContentLoaded/, "A camada UX precisa ter inicialização compatível com carregamento tardio.");
assert.match(html, /dbs-control-theme\.css/, "O tema visual do DBS Control precisa estar carregado.");
assert.doesNotMatch(ux, /quick-flow\{display:none!important\}/, "O guia de fluxo do dashboard não deve ser ocultado.");
assert.doesNotMatch(ux, /table th:nth-child\((?:7|9)\).*display:none/i, "Colunas do dashboard não devem ser removidas da visualização.");
assert.match(ux, /overflow-x:auto!important/, "Tabelas amplas devem usar rolagem horizontal em telas estreitas.");
assert.match(theme, /employee-observation-field/, "O tema deve contemplar a área de observações do colaborador.");
assert.doesNotMatch(html, /<label class="employee-observation-field">/, "A execução mobile deve manter um único campo de relato técnico.");
assert.match(html, /Observações anteriores preservadas no histórico da OS/, "As observações antigas devem continuar preservadas.");
assert.match(cloudFunctions, /mergeAppendOnlyCollaboratorObservations\(/, "A gravação do colaborador deve mesclar observações sem substituir o histórico.");
assert.match(completedOsGuardMigration, /DBS_OS_COMPLETED_LOCKED/, "A guarda relacional deve preservar OS concluída e campos assinados contra autosaves antigos.");
assert.match(deltaMigration, /v_expected is null or v_expected <> v_current\.version/, "A RPC deve rejeitar gravações sem a versão esperada ou com versão antiga.");
assert.match(partsInventoryMigration, /dbs_control_apply_work_order_parts_in_tx/, "Peças e estoque devem ser aplicados no caminho relacional transacional.");
assert.match(partsInventoryMigration, /DBS_OS_STOCK_INSUFFICIENT/, "Estoque insuficiente deve rejeitar a intenção sem desconto parcial.");
assert.match(legacyBackfillMigration, /dbs_control_legacy_id_map/, "A recuperação legada deve manter um mapa estável entre IDs antigos e chaves UUID relacionais.");
assert.doesNotMatch(legacyBackfillMigration, /state->'ordens'\) else .*osHistorico/s, "Eventos históricos não podem ser materializados como novas OS.");
assert.match(legacyHistoryRepairMigration, /event_type,\s*details,\s*idempotency_key/, "O histórico legado deve ser preservado como evento relacional idempotente.");
assert.match(deletedAtMigration, /add column if not exists deleted_at timestamptz/i, "Exclusões antigas devem permanecer auditáveis sem apagar a OS relacional.");
assert.match(cloudFunctions, /buildDbsControlWorkOrderPatch/, "O servidor deve converter registros de UI em patches canônicos.");
assert.match(cloudFunctions, /getDbsControlEmployeeId/, "A resolução de técnico deve priorizar um UUID canônico entre os aliases legados.");
assert.match(cloudFunctions, /validEmployeeIds[\s\S]*?assigned_employee_id/, "A gravação deve validar o funcionário contra rh_employees antes de tocar na FK.");
assert.doesNotMatch(cloudFunctions, /assigned_employee_id: isDbsControlUuid\(rawEmployeeId\) \? rawEmployeeId : null/, "Um UUID legado de técnico não pode ser enviado cegamente para a FK relacional.");
assert.match(cloudFunctions, /sessão de colaborador é a autoridade/, "A emissão pelo colaborador deve usar o vínculo RH canônico da sessão.");
assert.match(cloudFunctions, /dbs_control_apply_work_order_delta/, "A alteração da OS deve passar pelo RPC transacional com versão esperada.");
assert.match(cloudFunctions, /event_type: isRetroactiveCreate \? "work_order_backdated_created" : "work_order_delta"/, "Cada lote de OS deve carregar o evento padrão; a criação retroativa ganha evento auditável próprio.");

const employeeCompletionStart = html.indexOf("async function concluirOSMobile");
const employeeCompletionEnd = html.indexOf("function efetuarLoginPWA", employeeCompletionStart);
assert.ok(employeeCompletionStart >= 0 && employeeCompletionEnd > employeeCompletionStart, "O fluxo de conclusão do técnico deve existir em um único handler verificável.");
const employeeCompletionFlow = html.slice(employeeCompletionStart, employeeCompletionEnd);
assert.match(employeeCompletionFlow, /if \(!relatoTecnico\)/, "O técnico deve registrar relato técnico antes de concluir uma OS.");
assert.match(employeeCompletionFlow, /os\.status = atendimentoStatusLabel/, "A baixa do técnico deve atualizar o status da OS antes do envio.");
assert.match(employeeCompletionFlow, /os\.concluidoEm = atendimentoStatus === 'concluida' \? statusTimestamp : null/, "A conclusão do técnico deve enviar um timestamp explícito para completed_at.");
assert.ok(employeeCompletionFlow.includes("await saveStateAndConfirmCloud({ critical: true, requiredOrderId: osId })"), "A conclusão do técnico deve enviar o fechamento como operação crítica identificada e aguardar o ACK do backend.");
assert.match(employeeCompletionFlow, /OS \$\{osId\} concluída e confirmada na nuvem/, "A interface só pode apresentar a conclusão como confirmada após o ACK da nuvem.");
assert.match(employeeCompletionFlow, /ERP_STATE\.ordens\[currentIndex\] = beforeCompletion/, "Falha na gravação deve restaurar o estado anterior sem mostrar falsa conclusão.");
assert.match(cloudFunctions, /actor_user_id: user\.id/, "O evento de conclusão deve registrar a identidade autenticada que enviou a baixa.");
assert.match(cloudFunctions, /\[\s*"status", "started_at", "completed_at", "technical_opinion"/, "O patch permitido ao técnico deve incluir status e timestamps de conclusão.");
assert.match(deltaMigration, /insert into public\.dbs_control_work_order_events/i, "A transação de OS deve gravar o histórico de eventos relacional.");
assert.match(deltaMigration, /actor_user_id/, "O histórico relacional deve guardar o autor do evento.");
assert.match(deltaMigration, /completed_at = v_candidate\.completed_at/i, "A transação deve persistir o timestamp de conclusão junto com o status.");
const realtimeRefreshStart = route.indexOf("const refreshLatestCloudState = async");
const realtimeRefreshEnd = route.indexOf("const subscribeToCanonicalTables", realtimeRefreshStart);
assert.ok(realtimeRefreshStart >= 0 && realtimeRefreshEnd > realtimeRefreshStart, "A shell autenticada deve ter um único caminho de reconciliação canônica.");
const realtimeRefreshFlow = route.slice(realtimeRefreshStart, realtimeRefreshEnd);
assert.match(realtimeRefreshFlow, /sendDashboardSummary\(\)/, "Toda reconciliação de OS deve atualizar também o resumo do painel da sessão.");
assert.ok(route.includes('table: "dbs_control_work_orders"'), "O Realtime deve observar alterações na tabela canônica de OS.");
assert.ok(route.includes('table: "dbs_control_work_order_events"'), "O Realtime deve observar o histórico de conclusão das OS.");
assert.match(route, /getDbsControlSyncCursor[\s\S]*?refreshLatestCloudState\(true\)/, "A atualização dos painéis deve ter fallback por cursor além do Realtime.");
const employeeDashboardCompletionSource = html.slice(
  html.indexOf("function renderizarEmployeeDashboard"),
  html.indexOf("function renderizarAbaAtiva", html.indexOf("function renderizarEmployeeDashboard")),
);
assert.match(employeeDashboardCompletionSource, /number\('orders_completed'\)/, "O painel do técnico deve exibir a contagem de OS confirmadas no banco.");
assert.match(html, /metric\('orders_completed'\)/, "O painel administrativo deve exibir a contagem relacional de OS concluídas.");
assert.match(html, /aggregate\.recent_orders/, "Os painéis devem renderizar as OS recentes a partir do resumo relacional.");
assert.match(html, /employeeOsTab === 'concluidas'[\s\S]*?isOSConcluida\(o\)/, "A baixa confirmada deve colocar a OS na lista de concluídas do técnico.");
assert.match(cloudFunctions, /const orderLabel = protocol \|\|/, "Uma OS nova deve usar um rótulo transitório sem exigir protocolo no formulário.");
assert.doesNotMatch(cloudFunctions, /Não é possível sincronizar OS sem protocolo/, "O sincronizador não pode bloquear uma OS nova sem protocolo.");
assert.match(protocolMigration, /dbs_control_work_order_protocol_seq/, "A migração deve criar o gerador canônico de protocolos de OS.");
assert.match(protocolMigration, /'DBS-' \|\| to_char\(clock_timestamp\(\), 'YYYY'\)/, "O protocolo automático deve ser legível e gerado no banco.");
assert.match(protocolLookupFixMigration, /v_current_found boolean/, "A correção de protocolo vazio deve declarar estado próprio da consulta encontrada.");
assert.match(protocolLookupFixMigration, /v_current_found := found/, "A correção de protocolo vazio deve proteger o caminho de criação contra falso conflito.");
assert.match(cloudFunctions, /normalizeOptionalTimestamp/, "Campos de data opcionais devem ser normalizados antes do RPC relacional.");
assert.match(cloudFunctions, /scheduled_at: normalizeOptionalTimestamp/, "A data de agendamento vazia deve virar NULL, nunca string vazia.");
assert.match(cloudFunctions, /sla_deadline: normalizeOptionalTimestamp/, "O SLA vazio deve virar NULL, nunca string vazia.");
assert.match(timestampMigration, /dbs_control_normalize_work_order_timestamps/, "A RPC deve normalizar timestamps opcionais no servidor.");
assert.match(timestampMigration, /v_raw := nullif\(btrim\(v_patch->>v_key\), ''\)/, "A migração deve converter timestamps vazios em NULL.");
assert.match(timestampMigration, /exception when others then/, "Timestamp inválido não pode bloquear a sincronização da OS.");
assert.match(pdf, /const M = 10, W = 190/, "O PDF da OS deve usar margem de 10 mm e área A4 compacta.");
assert.match(pdf, /company\.logo_url/, "O PDF deve buscar dinamicamente a logo da empresa.");
assert.match(pdf, /const issuerTitle =/, "O cabeçalho deve apresentar o emissor e o CNPJ.");
assert.match(pdf, /theme\.green/, "O cabeçalho deve preservar a faixa visual azul e verde.");
assert.match(pdf, /Rua Nabor do Rego/, "O cabeçalho deve manter os dados institucionais de fallback.");
assert.match(pdf, /const maskDocument = value =>/, "O PDF deve aplicar máscara de CNPJ/CPF.");
assert.match(pdf, /const maskCep = value =>/, "O PDF deve aplicar máscara de CEP.");
assert.match(pdf, /const equipmentLabel = value =>/, "O PDF deve higienizar placeholders genéricos de equipamentos.");
assert.match(pdf, /Página \$\{pageNumber\} de \$\{totalPages\}/, "O rodapé deve declarar a paginação real do documento.");
assert.match(pdf, /doc\.addPage\(/, "O renderer da OS deve abrir páginas de continuação quando a informação não couber.");
assert.doesNotMatch(pdf, /slice\(0, 3\)/, "O PDF da OS não pode limitar a lista de equipamentos a três itens.");
assert.doesNotMatch(pdf, /não exibido|nao exibido/i, "O PDF não pode anunciar que omitiu informações do atendimento.");
assert.match(pdf, /breakLongLine/, "Textos longos devem quebrar linha sem serem truncados.");
assert.match(observations, /Nenhuma observação registrada\./, "O detalhe administrativo deve exibir um estado vazio explícito.");

const appendHelper = cloudFunctions.match(/function mergeAppendOnlyCollaboratorObservations\(currentOrder: any, incomingOrder: any\) \{[\s\S]*?\n\}\n(?=\nfunction normalizeDbsStatus)/)?.[0];
assert.ok(appendHelper, "A função isolada de merge append-only deve existir.");
const helperForTest = appendHelper
  .replace("currentOrder: any", "currentOrder")
  .replace("incomingOrder: any", "incomingOrder")
  .replace("const merged: Record<string, string> = {};", "const merged = {};") +
  "\nglobalThis.mergeAppendOnlyCollaboratorObservations = mergeAppendOnlyCollaboratorObservations;";
const observationTestContext = vm.createContext({});
vm.runInContext(helperForTest, observationTestContext);
const oldNote = "Nota antiga que deve permanecer.";
const newEntry = "[11/10/2026 13:30 · Técnico] Nota nova.";
const appended = observationTestContext.mergeAppendOnlyCollaboratorObservations(
  { observacao: oldNote },
  { observacao: oldNote + "\n\n" + newEntry },
);
assert.equal(appended.observacao, oldNote + "\n\n" + newEntry, "Uma nota nova deve ser anexada sem substituir o histórico.");
const rejectedOverwrite = observationTestContext.mergeAppendOnlyCollaboratorObservations(
  { observacao: oldNote },
  { observacao: "Tentativa de substituir o histórico." },
);
assert.equal(JSON.stringify(rejectedOverwrite), "{}", "Uma substituição do histórico deve ser ignorada.");
const concurrent = observationTestContext.mergeAppendOnlyCollaboratorObservations(
  { observacao: oldNote + "\n\n[11/10/2026 13:29 · Outro técnico] Nota concorrente." },
  { observacao: oldNote + "\n\n" + newEntry },
);
assert.match(concurrent.observacao, /Nota concorrente\./, "O merge concorrente deve manter a nota já salva no servidor.");
assert.match(concurrent.observacao, /Nota nova\./, "O merge concorrente deve anexar a nova nota do colaborador.");

if (process.exitCode) {
  console.error("DBS CONTROL: smoke checks falharam.");
} else {
  console.log("DBS CONTROL: smoke checks aprovados.");
  console.log("Scripts inline com sintaxe válida: " + parsedInlineScripts);
  console.log("Referências estáticas de navegação verificadas: " + referencedTabs.size);
  console.log("Fluxo de sincronização, renderização e isolamento do colaborador presentes.");
}

assert.match(html, /id=["']ops-overview-grid["']/, "O painel precisa apresentar a fila operacional.");
assert.match(html, /function renderizarResumoOperacional\s*\(/, "Os indicadores operacionais devem ser calculados a partir do estado real.");
assert.match(html, /Sem técnico vinculado/, "O painel deve identificar OS abertas sem técnico.");
assert.match(html, /Vínculos a conferir/, "O painel deve sinalizar referências cadastrais não resolvidas.");
assert.match(html, /safe\(renderizarResumoOperacional\)/, "A fila operacional deve atualizar ao abrir o dashboard.");
assert.match(html, /id=["']os-filter-classificacao["']/, "A gestão de OS deve permitir filtrar por classificação operacional.");
assert.match(html, /id=["']os-filter-cliente["']/, "A gestão de OS deve permitir filtrar por cliente.");
assert.match(html, /id=["']os-filter-tecnico["']/, "A gestão de OS deve permitir filtrar por técnico.");
assert.match(html, /id=["']os-filter-prioridade["']/, "A gestão de OS deve permitir filtrar por prioridade.");

assert.match(html, /id=["']os-filter-tipo["']/, "A gestão de OS deve permitir filtrar por tipo de serviço.");
assert.match(html, /id=["']os-filter-search-cliente["']/, "A gestão de OS deve permitir pesquisar opções de cliente antes de selecionar.");
assert.match(html, /id=["']os-filter-search-tecnico["']/, "A gestão de OS deve permitir pesquisar opções de técnico antes de selecionar.");
assert.match(html, /function filtrarOpcoesFiltroPesquisavel\s*\(/, "Os filtros dinâmicos devem oferecer busca nas opções sem substituir os seletores originais.");
assert.match(html, /id=["']os-filter-search-tipo["']/, "O tipo de OS deve poder ser pesquisado e selecionado no mesmo controle.");
assert.match(ux, /function installOsGridFilterCombos\s*\(/, "Os filtros de tipo, cliente e técnico devem compartilhar busca e seleção em um único combobox.");
assert.match(ux, /aria-haspopup/, "Os comboboxes devem expor a lista suspensa à tecnologia assistiva.");
assert.match(ux, /ArrowDown[\s\S]*?ArrowUp[\s\S]*?Enter/, "Os comboboxes devem permitir navegar e selecionar opções pelo teclado.");
assert.match(ux, /os-filter-native-select/, "Os seletores originais devem continuar como fonte de estado e comportamento.");
assert.match(theme, /os-filter-combo-menu[\s\S]*?os-filter-combo-option/, "A lista pesquisável deve ter estados visuais próprios.");
assert.match(theme, /os-filter-combo-clear\[hidden\][\s\S]*?display:\s*none/, "A ação de limpar o combobox deve aparecer somente quando houver seleção.");
assert.match(theme, /grid-template-areas:[\s\S]*?"search search search search company company status status type type client client"/, "Os filtros devem manter a seleção de empresa junto aos filtros atuais em desktop.");
assert.match(theme, /"company company status status type type"/, "O filtro de empresa deve permanecer acessível em telas médias.");
assert.match(html, /onclick=["']limparFiltrosOS\(\)["'][\s\S]*?onclick=["']resetarOrdemColunasOSTabela\(\)["']/, "Limpar filtros e restaurar colunas devem continuar disponíveis.");
assert.match(html, /onclick=["']alternarArquivoSelecionadas\(\)["'][\s\S]*?onclick=["']excluirSelecionadasOS\(\)["'][\s\S]*?onclick=["']concluirSelecionadasLote\(\)["'][\s\S]*?onclick=["']exportarSelecionadasPDF\(\)["']/, "As ações em lote e a exportação devem continuar disponíveis.");
assert.match(html, /class=["']os-table-scroll["']/, "A tabela completa deve manter rolagem própria sem recortar os menus dos filtros.");
assert.match(html, /dbs-control-ux\.js\?v=20261114-erp-clean-ui-2&rev=20261209-os-filter-combo-ux-1/, "O módulo de filtros deve invalidar cache sem remover seu versionamento base.");
assert.match(route, /20261209-os-filter-combo-ux-1/, "O shell autenticado deve invalidar cache após a melhoria da grade de OS.");
assert.match(html, /id=["']day-filter-tipo["']/, "Atividades do Dia deve permitir filtrar por tipo de OS.");
assert.match(html, /chaveFiltroTipoOS\(o\.tipo \?\? o\.type \?\? o\.tipoOS\) === typeId/, "O filtro de tipo diário deve usar a classificação canônica de OS.");
assert.match(html, /id=["']day-filter-summary["']/, "Atividades do Dia deve resumir os resultados conforme os filtros aplicados.");
assert.match(html, /function limparFiltrosAtividadesDia\s*\(/, "Atividades do Dia deve oferecer limpeza completa dos filtros.");
assert.match(html, /id=["']dash-filter-tipo["']/, "Meu Painel deve permitir selecionar o tipo nas ordens recentes.");
assert.match(html, /id=["']dash-orders-search["']/, "Meu Painel deve manter busca textual nas ordens recentes.");
assert.match(html, /enriquecerDashboardRecentOrders\s*\(/, "A grade do Meu Painel deve apresentar o tipo de OS nas linhas recentes.");
assert.match(html, /dbs-dashboard-type-chip/, "O tipo visível do Meu Painel deve manter a classe usada na atualização da grade.");
assert.match(html, /if \(!item\.closest\('tr'\)\?\.hidden\) item\.checked = Boolean\(master\?\.checked\)/, "Selecionar todas no painel deve respeitar as linhas visíveis após filtrar.");
assert.match(html, /id=["']dispatch-filter-tipo["']/, "O despacho deve permitir filtrar por tipo de serviço.");
assert.match(html, /function chaveFiltroTipoOS\s*\(/, "Os tipos de OS devem ser agrupados usando uma classificação canônica.");
assert.match(html, /data-type-filter=/, "Cada linha da listagem deve carregar a categoria de tipo da OS.");
assert.match(html, /matchType = !typeFilter \|\| osType === typeFilter/, "A listagem deve combinar o tipo com os demais filtros.");
assert.match(html, /chaveFiltroTipoOS\(order\.tipo \?\? order\.type \?\? order\.tipoOS\) === typeFilter/, "O despacho deve aplicar o mesmo filtro de tipo da listagem.");
assert.match(html, /popularSelectTipoFiltroOS\(document\.getElementById\('dispatch-filter-tipo'\)/, "As opções do despacho devem acompanhar os tipos existentes nas OS.");

const typeFilterHelperMatch = html.match(/function chaveFiltroTipoOS\(value\) \{[\s\S]*?\n        \}/);
assert.ok(typeFilterHelperMatch, "O agrupador de tipos deve estar disponível para validação isolada.");
const typeFilterContext = {
  normalizarTextoOperacional: value => String(value ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR')
};
vm.runInNewContext(typeFilterHelperMatch[0] + "\nglobalThis.classifyOsType = chaveFiltroTipoOS;", typeFilterContext);
assert.equal(typeFilterContext.classifyOsType("Manutenção Corretiva"), "CORRETIVA");
assert.equal(typeFilterContext.classifyOsType("PMOC Preventiva · Mensal"), "PREVENTIVA");
assert.equal(typeFilterContext.classifyOsType("Preventiva Trimestral"), "PREVENTIVA");
assert.equal(typeFilterContext.classifyOsType("Visita Técnica"), "VISITA");
assert.equal(typeFilterContext.classifyOsType("Instalação"), "INSTALACAO");
assert.equal(typeFilterContext.classifyOsType("Desinstalação"), "DESINSTALACAO");
assert.equal(typeFilterContext.classifyOsType("Atendimento Especial"), "OUTRO:atendimento especial");
assert.equal(typeFilterContext.classifyOsType(""), "SEM_TIPO");
assert.match(html, /id=["']os-filter-summary["']/, "A gestão de OS deve informar quantos registros estão visíveis após os filtros.");
assert.match(html, /function classificacoesOS\s*\(/, "A classificação deve ser calculada a partir dos campos já registrados na OS.");
assert.match(html, /PENDENCIA_EXECUCAO/, "A classificação deve sinalizar pendência de execução.");
assert.match(html, /function popularFiltrosOS\s*\(/, "Os filtros de cliente e técnico devem acompanhar os cadastros carregados.");
assert.match(html, /data-classifications=/, "Cada linha de OS deve carregar suas classificações para filtragem sem nova consulta.");
assert.match(html, /function agendarFiltrosOS\s*\(/, "A busca textual de OS deve ser levemente desduplicada para evitar re-render a cada tecla.");


const quoteBuilder = fs.readFileSync("public/dbs-control-orcamentos-flex.js", "utf8");
const quotePdf = fs.readFileSync("public/dbs-control-orcamentos-pdf.js", "utf8");
assert.match(html, /dbs-control-orcamentos-flex\.js\?v=/, "O montador flexível de propostas deve estar carregado com versão de cache.");
assert.match(html, /dbs-control-orcamentos-pdf\.js\?v=20261014-pdf-standard-1/, "O renderer comercial padronizado deve estar carregado antes do módulo flexível.");
assert.match(html, /dbs-control-orcamentos-flex\.js\?v=20261204-draft-save-2/, "O módulo comercial precisa invalidar o cache após conectar o novo renderer.");
assert.match(quoteBuilder, /function readItems\(/, "A proposta deve suportar uma lista de itens.");
assert.match(quoteBuilder, /function pdf\(/, "A proposta deve oferecer exportação PDF.");
assert.match(quoteBuilder, /ERP_STATE\.orcamentos\.push\(q\)/, "A proposta nova deve ser salva no estado compartilhado.");
assert.match(quoteBuilder, /Validade e condições|VALIDADE E CONDIÇÕES/, "O PDF deve exibir validade e condições comerciais.");
assert.match(quoteBuilder, /(?:function catalog\s*\(|(?:var|let|const)\s+catalog\s*=\s*function\s*\()/, "A proposta deve consultar o catálogo já cadastrado.");
assert.match(quoteBuilder, /x\.venda/, "O seletor deve usar o preço de venda do cadastro de estoque existente.");
assert.match(quoteBuilder, /oq-quick-product/, "A proposta deve oferecer cadastro rápido de produto.");
assert.match(quoteBuilder, /ERP_STATE\.pecas\.push\(product\)/, "O cadastro rápido deve incluir o produto no cadastro compartilhado de peças.");
assert.match(quoteBuilder, /logo-dbs-air\.jpg/, "O cabeçalho da proposta e o PDF devem usar a logo oficial DBS Air.");

assert.match(quoteBuilder, /DBS AIR REFRIGERACAO LTDA - ME/, "O PDF deve conter a razão social oficial do emissor.");
assert.match(quoteBuilder, /13\.352\.707\/0001-09/, "O PDF deve conter o CNPJ oficial do emissor.");
assert.match(quoteBuilder, /assistencia@dbsair\.com\.br/, "O PDF deve conter o e-mail comercial.");
assert.match(quoteBuilder, /99825-6991/, "O PDF deve conter telefone/WhatsApp comercial.");
assert.match(quoteBuilder, /oq-unit/, "Cada item deve permitir unidade de medida.");
assert.match(quoteBuilder, /subtotalProdutos/, "O orçamento deve discriminar subtotal de produtos.");
assert.match(quoteBuilder, /subtotalServicos/, "O orçamento deve discriminar subtotal de serviços.");
assert.match(quoteBuilder, /function openAcceptance\(/, "A proposta deve permitir aceite web.");
assert.match(quoteBuilder, /oq-accept-approve/, "O aceite web deve oferecer aprovação.");
assert.match(quoteBuilder, /oq-accept-reject/, "O aceite web deve oferecer recusa.");
assert.match(quoteBuilder, /oq-search/, "O menu de orçamentos deve permitir busca por proposta, cliente ou serviço.");
assert.match(quoteBuilder, /oq-accept-status/, "O modal de aceite deve informar o estado da gravação.");
assert.match(quoteBuilder, /saveStateAndConfirmCloud/, "O aceite web deve aguardar a confirmação da nuvem.");
assert.match(quoteBuilder, /acceptanceInFlight/, "O aceite web deve bloquear duplo envio durante a gravação.");
assert.match(quoteBuilder, /signatureCanvas\.toDataURL/, "A assinatura desenhada deve ser registrada na proposta.");

assert.match(quoteBuilder, /function unitsCompatible\(/, "O orçamento deve validar compatibilidade dimensional.");
assert.match(quoteBuilder, /function convertedLine\(/, "O orçamento deve converter unidades antes de calcular.");
assert.match(quoteBuilder, /UNIT_DIM.*mass/s, "O conversor deve reconhecer dimensões físicas.");
assert.match(quoteBuilder, /unidadePreco/, "Cada item deve registrar a unidade usada como base do preço.");
assert.match(quoteBuilder, /invalidUnits/, "A proposta deve bloquear unidades incompatíveis.");
assert.match(quoteBuilder, /function quoteSnapshot\(/, "O aceite deve congelar os dados comerciais aceitos.");
assert.match(quoteBuilder, /hashConteudo/, "O aceite deve registrar uma impressão digital do conteúdo.");
assert.match(quoteBuilder, /historico:/, "O aceite deve preservar histórico de decisões.");
assert.match(quoteBuilder, /if\(compatible\) subtotal \+= line/, "Linhas incompatíveis não podem contaminar o subtotal com NaN.");
assert.doesNotMatch(quoteBuilder, /subtotal \+= line; row\.querySelector\("\.oq-line-total"\)\.textContent = money\(line\)/, "O total inválido não pode sobrescrever o aviso de unidade incompatível.");
assert.match(quoteBuilder, /"M³":1000/, "Um metro cúbico deve equivaler a 1.000 litros na base de conversão.");
assert.match(quoteBuilder, /"ML":"volume","L":"volume","GAL":"volume"/, "Mililitros, litros, galões e metros cúbicos devem compartilhar dimensão de volume.");
assert.match(quoteBuilder, /var lineTotal = Number\.isFinite\(Number\(it\.total\)\)/, "O PDF deve usar o total já convertido salvo no item.");
assert.match(quoteBuilder, /String\(it\.unidadePreco \|\| it\.unidade \|\| "UN"\)/, "O PDF deve mostrar a unidade-base do preço.");
assert.match(quoteBuilder, /window\.DbsControlQuotePdf\.generate/, "A exportação deve delegar ao renderer comercial padronizado.");
assert.match(quoteBuilder, /aceiteWeb && quoteToExport\.aceiteWeb\.snapshot/, "Uma proposta aceita deve exportar o snapshot imutável aprovado.");
assert.match(quoteBuilder, /acceptedSnapshot\.itens/, "As linhas do PDF aceito devem vir do snapshot, não de alterações posteriores.");
assert.match(quotePdf, /function drawHeader\(firstPage\)/, "O orçamento deve usar cabeçalho próprio e repetido em cada página.");
assert.match(quotePdf, /function drawIssuer\(\)/, "O PDF deve preservar razão social, CNPJ e canais oficiais do emissor.");
assert.match(quotePdf, /subtotalProducts[\s\S]*?subtotalServices[\s\S]*?TOTAL DA PROPOSTA/, "O resumo comercial deve manter produtos, serviços e total da proposta.");
assert.match(quotePdf, /Página " \+ page \+ " de " \+ totalPages/, "O orçamento deve mostrar paginação completa.");
assert.match(quotePdf, /doc\.line\(margin, 285, pageWidth - margin, 285\)/, "O rodapé comercial deve alinhar com o padrão da OS.");
assert.match(quotePdf, /Hash do conteúdo aceito/, "O PDF deve identificar o hash do conteúdo congelado no aceite web.");
assert.match(quotePdf, /doc\.rect\(totalBoxX, y - 3\.8, contentWidth, 11, "F"\)/, "O total deve ter uma faixa larga sem sobrepor o rótulo ao valor.");
assert.doesNotMatch(quotePdf, /ERP_STATE|localStorage|saveState/, "O renderer de PDF não deve ler nem gravar o estado comercial.");
assert.match(route, /v=2026\d{4}-[a-z-]+-\d+/, "A rota autenticada deve invalidar o cache dos documentos no mobile e no desktop.");
assert.match(collaboratorIndependentAccessMigration, /create or replace function public\.dbs_my_employee_ids/, "O vínculo DBS do colaborador deve ser independente da Folha de Ponto.");
assert.doesNotMatch(collaboratorIndependentAccessMigration, /where e\.ponto_portal_user_id = public\.current_app_user_id\(\)[\s\S]*?and e\.ponto_access_enabled = true/, "A política DBS não pode exigir a flag da Folha de Ponto.");
assert.match(collaboratorIndependentAccessMigration, /dbs_control_can_issue_work_orders = true/, "A leitura de clientes para emissão deve continuar limitada à permissão explícita.");
assert.match(collaboratorPrivateScopeMigration, /create or replace function private\.dbs_my_employee_ids/, "O helper RLS do colaborador deve ficar fora do schema exposto pela API.");
assert.match(collaboratorPrivateScopeMigration, /revoke all on function public\.dbs_my_employee_ids\(\) from public, anon, authenticated/i, "O helper público de escopo não pode ficar executável pelo endpoint RPC.");


const osPdf = fs.readFileSync("public/dbs-control-pdf.js", "utf8");
const osTheme = fs.readFileSync("public/dbs-control-theme.css", "utf8");
const osUx = fs.readFileSync("public/dbs-control-ux.js", "utf8");
assert.match(osPdf, /statusFill[\s\S]*?statusInk/, "O PDF da OS deve padronizar o status com destaque visual sem alterar o status gravado.");
assert.match(osPdf, /badgeWidth[\s\S]*?roundedRect/, "O cabeçalho do PDF deve apresentar status em selo visual consistente.");
assert.doesNotMatch(osPdf, /const place = first\(order\.localAtendimento/, "O PDF não deve duplicar o local de atendimento quando o equipamento já identifica o ativo.");
assert.strictEqual((osPdf.match(/'Tipo de OS'/g) || []).length, 1, "O PDF deve exibir o tipo de OS uma única vez.");
assert.match(osUx, /removeRedundantOsFields/, "A emissão deve remover os campos duplicados de local, sintoma e orientação.");
assert.match(osUx, /wrapOsDetailWithoutDuplicateLocation/, "A visão administrativa da OS não deve repetir o local físico do equipamento.");
assert.match(html, /dbs-os-clean-layout-20261027/, "A emissão deve usar o layout limpo e responsivo da OS.");
assert.strictEqual((html.match(/<style\b/g) || []).length, (html.match(/<\/style>/g) || []).length, "O HTML do DBS Control deve manter todos os blocos de estilo fechados.");
assert.match(osTheme, /#tab-ordens #os-table thead th/, "A lista de OS deve ter cabeçalho padronizado e legível.");
assert.match(html, /<td data-column-key="select" data-label="Selecionar"/, "A seleção da OS deve permanecer identificada após reordenação.");
assert.match(html, /<td data-column-key="client" data-label="Cliente \/ Empresa"/, "Cada célula da grade deve manter a chave e o rótulo estáveis, incluindo a empresa/grupo.");
assert.match(html, /const cellsByKey = new Map\([\s\S]*?cell\.getAttribute\('data-column-key'\)/, "A reordenação deve associar as células pela chave, não pela posição anterior.");
assert.match(osTheme, /#tab-ordens #os-table\s*\{[\s\S]*?table-layout:\s*fixed/, "A grade desktop deve reservar largura consistente para cada coluna.");
assert.match(osTheme, /@media \(max-width: 640px\)[\s\S]*?grid-template-areas:[\s\S]*?"date date"[\s\S]*?"actions actions"/, "A grade deve virar cartões organizados em telas pequenas.");
assert.match(html, /20261221-os-grid-actions-density-1/, "A página deve carregar a nova versão da camada visual da grade OS.");
assert.match(route, /20261221-os-grid-actions-density-1/, "A rota autenticada deve atualizar o cache após a melhoria da grade.");
assert.match(osTheme, /@media \(max-width: 760px\)/, "A tela de OS deve se adaptar a telas menores.");
assert.match(html, /id="os-table-body"/, "A padronização deve manter o mesmo corpo de tabela ligado aos dados existentes.");
assert.match(html, /baixarPDFIndividual/, "A padronização deve preservar a ação de exportar PDF.");

assert.ok(html.includes("function formatarDataCurtaListaOS(value)"), "A coluna de data deve usar um formatador sem alterar o valor original.");
assert.ok(html.includes("os-id-link os-protocol-text"), "O protocolo deve preservar o handler de abertura e usar uma classe própria para tipografia monoespaçada e truncamento.");
assert.ok(html.includes('class="os-date-secondary"'), "A linha de data deve resumir agendamento e etapa.");
assert.ok(html.includes('title="Agendada: ${escDbsControl(scheduleTooltip)} · Criada: ${escDbsControl(createdAtLabel)} · Início: ${escDbsControl(startedAtLabel)} · Conclusão: ${escDbsControl(completedAtLabel)}"'), "O tooltip da data deve incluir agendamento, criação, início e conclusão.");
assert.ok(html.includes('class="os-client-name" title='), "O nome completo do cliente deve continuar disponível no tooltip.");
assert.ok(html.includes('os-equipment-summary" title="${escDbsControl(equipmentTooltip)}"'), "Todos os equipamentos e metadados devem continuar acessíveis pelo tooltip.");
assert.ok(html.includes('os-type-pill" title='), "O tipo de OS deve ser exibido em pill compacta com o rótulo completo no tooltip.");
assert.ok(html.includes('class="os-value-cell"'), "A coluna de valor deve ter classe de alinhamento tabular à direita.");
assert.ok(html.includes('class="os-status-stack"'), "Os badges de status devem ficar agrupados em uma área compacta.");
assert.ok(html.includes('class="os-action-menu-trigger"'), "Cada linha deve limitar as ações visíveis a Ver, PDF e reticências.");
assert.ok(html.includes('popover="auto" class="os-action-menu-popover"'), "As ações adicionais devem abrir em um popover fora do recorte da tabela.");

const osMenuStart = html.indexOf('popover="auto" class="os-action-menu-popover"');
const archiveMenuAction = html.indexOf("alternarArquivoOS", osMenuStart);
const lifecycleMenuAction = html.indexOf("transicionarStatusOS", osMenuStart);
const deleteMenuAction = html.indexOf("excluirOSComSeguranca", osMenuStart);
assert.ok(osMenuStart >= 0 && archiveMenuAction > osMenuStart && lifecycleMenuAction > archiveMenuAction && deleteMenuAction > lifecycleMenuAction, "O menu deve preservar arquivar/restaurar, iniciar, concluir, cancelar e excluir, nessa ordem.");
assert.ok(html.includes("function toggleOSActionPopover"), "O popover precisa se posicionar junto do botão de reticências.");
assert.ok(osTheme.includes("font-family: ui-monospace"), "O número da OS deve usar fonte monoespaçada.");
assert.ok(osTheme.includes("-webkit-line-clamp: 2"), "Cliente e equipamento devem truncar em duas linhas.");
assert.ok(osTheme.includes("text-overflow: ellipsis"), "Datas, cliente e equipamento devem evitar estouro horizontal.");
assert.ok(osTheme.includes("text-align: right !important;"), "O valor deve ficar alinhado à direita.");
assert.ok(osTheme.includes(".os-action-menu-danger"), "Excluir deve receber estilo de alerta.");
assert.ok(osTheme.includes("overflow-y: auto !important;"), "A área da tabela deve conter a rolagem vertical e horizontal.");
assert.ok(osTheme.includes("position: sticky;"), "O cabeçalho da tabela deve permanecer fixo durante a rolagem.");
assert.ok(osTheme.includes("max-height: calc(100vh - 320px);"), "A altura da grade deve ser limitada para manter o cabeçalho funcional.");




const persistence = fs.readFileSync("src/lib/dbs-control.functions.ts", "utf8");
assert.match(persistence, /sourceOfTruth: "relational_delta"/, "Toda gravação nova deve declarar a fonte relacional de verdade.");
assert.match(persistence, /persistDbsControlLegacyEntityDeltas/, "Compras e orçamentos devem ser preservados como registros relacionais individuais.");
assert.match(persistence, /scope\.scopeKey,/, "A hidratação deve carregar registros legados do escopo administrativo correto.");
assert.match(persistence, /dbs_control_apply_work_order_delta/, "OS deve ser aplicada no RPC transacional com idempotência.");
assert.match(persistence, /expected_version/, "O cliente precisa enviar a versão esperada para rejeitar concorrência silenciosa.");
assert.match(persistence, /pendingChangesRef|buildDbsControlWorkOrderPatch/, "A camada de persistência deve operar em mudanças por registro.");

const attachmentHydrator = persistence.slice(
  persistence.indexOf("async function hydrateStoredAttachmentUrls"),
  persistence.indexOf("// A realtime burst"),
);
assert.ok(attachmentHydrator.includes('from("dbs_control_work_order_attachments")'), "A hidratação deve ler os anexos relacionais já gravados para a OS.");
assert.match(attachmentHydrator, /\.in\("work_order_id", batch\)/, "A leitura dos anexos deve ficar restrita aos IDs de OS já filtrados por escopo.");
assert.match(attachmentHydrator, /\.range\(page \* 500, page \* 500 \+ 499\)/, "A leitura dos anexos deve paginar sem truncar históricos extensos.");
assert.match(persistence, /async function getDbsControlAttachmentSignedUrl\(path: string\)/, "A assinatura de arquivos privados deve usar o helper compartilhado com cache.");
assert.match(persistence, /createSignedUrl\(key, 3600\)/, "O helper deve gerar URLs temporárias assinadas para arquivos privados.");
assert.match(attachmentHydrator, /getDbsControlAttachmentSignedUrl\(path\)/, "A hidratação deve reutilizar o helper de assinatura sem fazer chamadas repetidas ao Storage.");
assert.match(attachmentHydrator, /latest\("assinatura"\)/, "A assinatura relacional mais recente deve ser recuperada mesmo quando o campo da OS estiver vazio.");
assert.match(attachmentHydrator, /latest\("foto_antes"\)[\s\S]*?latest\("foto_depois"\)/, "Fotos antes/depois devem ser ligadas novamente à OS.");
assert.match(attachmentHydrator, /copy\.fotos = existingPhotos\.concat/, "Fotos relacionais antigas devem permanecer na galeria sem substituir fotos legadas.");
assert.match(attachmentHydrator, /copy\.anexos = existingDocs\.concat/, "Anexos relacionais adicionais devem permanecer visíveis no viewer.");
assert.match(attachmentHydrator, /internal_signature_reference_superseded/, "Referências internas substituídas devem ser identificadas pelo histórico auditável.");
assert.match(attachmentHydrator, /superseded_attachment_id/, "A hidratação deve ocultar somente o anexo explicitamente substituído.");
assert.match(attachmentHydrator, /supersededAttachmentPaths/, "O filtro deve identificar referências substituídas também pelo caminho exato do Storage.");
assert.match(attachmentHydrator, /supersededAttachmentNames/, "Snapshots legados sem ID devem poder ser filtrados pelo nome exato do arquivo.");
assert.match(attachmentHydrator, /copy\.fotos = copy\.fotos\.filter/, "A galeria de fotos também deve remover referências substituídas já carregadas.");
assert.match(attachmentHydrator, /copy\.anexos = copy\.anexos\.filter/, "A lista de anexos deve remover referências substituídas já carregadas.");
assert.match(attachmentHydrator, /copy\.attachments = copy\.attachments\.filter/, "A lista alternativa de anexos deve remover referências substituídas já carregadas.");
assert.match(attachmentHydrator, /visibleAttachmentRows = attachmentRows\.filter/, "Anexos substituídos não podem ser hidratados nem aparecer no viewer/PDF.");
assert.match(attachmentHydrator, /if \(!supersessionReadOk\) supersededAttachmentIds\.clear\(\)/, "Falha na consulta do histórico não pode ocultar anexos sem validar a substituição.");
assert.match(attachmentHydrator, /displayedEvidencePaths/, "A galeria não pode duplicar a foto mais recente que já aparece nos campos antes/depois.");
assert.match(attachmentHydrator, /console\.error\("\[DBS Control\] Falha ao carregar anexos relacionais:/, "Uma falha na consulta de anexos não pode derrubar a hidratação operacional inteira.");

const serverAttachmentStripper = persistence.slice(
  persistence.indexOf("function stripStoredAttachmentPayloads"),
  persistence.indexOf("async function hydrateStoredAttachmentUrls"),
);
assert.match(serverAttachmentStripper, /copy\.fotos = stripSignedAttachmentLinks/);
assert.match(serverAttachmentStripper, /copy\.anexos = stripSignedAttachmentLinks/);
assert.match(serverAttachmentStripper, /delete attachment\[field\]/, "URLs assinadas não podem ser persistidas no snapshot do servidor.");

const clientDeltaSerializer = html.slice(
  html.indexOf("function dbsControlDeltaRecord"),
  html.indexOf("function buildDbsControlDelta"),
);
assert.match(clientDeltaSerializer, /copy\.fotos = stripSignedAttachmentLinks/);
assert.match(clientDeltaSerializer, /copy\.anexos = stripSignedAttachmentLinks/);
assert.match(clientDeltaSerializer, /delete nextAttachment\[field\]/, "URLs temporárias não podem entrar nos deltas da OS.");

const localCacheCompactor = html.slice(
  html.indexOf("function dbsControlCompactLocalState"),
  html.indexOf("function persistDbsControlLocalSnapshot"),
);
assert.match(localCacheCompactor, /next\.fotos = stripSignedAttachmentLinks/);
assert.match(localCacheCompactor, /next\.anexos = stripSignedAttachmentLinks/);
assert.match(localCacheCompactor, /delete item\[field\]/, "URLs assinadas não podem ficar no cache local como links expirados.");


assert.match(protocolReconciliationMigration, /latest\.value->>'id'[\s\S]*latest\.value->>'protocolo'/, "SQL reconciliation must fall back from ID to protocol.");
assert.match(protocolReconciliationMigration, /v_seen_ids[\s\S]*v_seen_protocols/, "SQL must deduplicate and preserve records by both ID and protocol.");
assert.match(protocolReconciliationMigration, /'tecnicoId','employeeId','assignedEmployeeId'[\s\S]*'signature_data'[\s\S]*'diagnostico'/, "SQL must protect technician and completed document fields.");
assert.match(protocolReconciliationMigration, /not \(v_latest_id = any\(v_seen_ids\)\)/, "SQL must retain OS omitted by delayed snapshots without creating protocol duplicates.");

const dashboardUx = fs.readFileSync("public/dbs-control-ux.js", "utf8");
assert.match(dashboardUx, /\["dash-client-count","Clientes Base",clients\.length\]/, "O dashboard deve contar clientes do cadastro, não OS abertas.");
assert.match(dashboardUx, /\["dash-equip-count","Equipamentos Mapeados",equipment\.length\]/, "O dashboard deve contar equipamentos do parque, não OS em atendimento.");
assert.match(dashboardUx, /\["dash-os-andamento","OS em Atendimento",active\]/, "O KPI de atendimento deve contar OS ativas.");
assert.match(dashboardUx, /\["dash-os-concluidas","OS Concluídas",done\]/, "O KPI de concluídas deve contar OS concluídas.");

const authFunctions = fs.readFileSync("src/lib/auth.functions.ts", "utf8");
const adminFunctions = fs.readFileSync("src/lib/admin.functions.ts", "utf8");
const ticketFunctions = fs.readFileSync("src/lib/tickets.functions.ts", "utf8");
const profileLookup = authFunctions.slice(authFunctions.indexOf("export const getMyProfile"));
assert.match(
  profileLookup,
  /if \(data\.unit_id\)[\s\S]*?\.from\("units"\)[\s\S]*?\.select\("name, cnpj, address_json"\)[\s\S]*?\.eq\("id", data\.unit_id\)/,
  "O perfil deve carregar a unidade pela consulta canônica usando unit_id.",
);
assert.match(
  profileLookup,
  /if \(data\.company_id\)[\s\S]*?\.from\("companies"\)[\s\S]*?\.select\("legal_name, trade_name"\)[\s\S]*?\.eq\("id", data\.company_id\)/,
  "O perfil deve carregar a empresa pela consulta canônica usando company_id.",
);
assert.ok(adminFunctions.includes("unit:units!users_unit_id_fkey("), "A lista de acessos deve usar a relação real de unidades.");
assert.ok(adminFunctions.includes("company:companies!users_company_id_fkey("), "A lista de acessos deve usar a relação real de empresas.");
assert.ok(ticketFunctions.includes("users:users!tickets_created_by_user_id_fkey("), "Os chamados devem carregar o autor pela FK real.");
assert.ok(ticketFunctions.includes("assumed:users!tickets_assumed_by_fkey("), "Os chamados devem carregar o responsável pela FK real.");
assert.ok(ticketFunctions.includes("unit:units!tickets_unit_id_fkey("), "Os chamados devem carregar unidade pela FK real.");
assert.match(ticketFunctions, /async function requireStaff\(context: \{ userId: string \}\)[\s\S]*?supabaseAdmin[\s\S]*?\.select\("id, role_key, status"\)[\s\S]*?me\.status !== "ativo"/, "Ações de chamados devem verificar perfil ativo e papel pelo backend.");
assert.match(ticketFunctions, /export const createTicket = createServerFn[\s\S]*?supabaseAdmin[\s\S]*?\.select\("id, unit_id, status"\)[\s\S]*?me\.status !== "ativo"/, "Contas inativas não podem criar chamados com uma sessão antiga.");
assert.match(ticketFunctions, /export const reopenTicket = createServerFn[\s\S]*?supabaseAdmin[\s\S]*?\.select\("id, status"\)[\s\S]*?me\.status !== "ativo"/, "Contas inativas não podem reabrir chamados.");
const reopenTicketSource = ticketFunctions.slice(ticketFunctions.indexOf("export const reopenTicket = createServerFn"));
assert.equal((reopenTicketSource.match(/const \{ supabaseAdmin \}/g) || []).length, 1, "A rotina de reabertura deve declarar o cliente administrativo uma única vez.");


assert.match(ticketFunctions, /export const updateTicketStatus = createServerFn[\s\S]*?await requireStaff\(context\)/, "A mudança de status precisa ser autorizada também no servidor.");
assert.match(ticketFunctions, /export const completeTicket = createServerFn[\s\S]*?await requireStaff\(context\)[\s\S]*?\.neq\("status", "concluido"\)[\s\S]*?\.neq\("status", "cancelado"\)[\s\S]*?if \(!updated\)/, "A conclusão deve recusar chamados já encerrados.");
assert.match(ticketFunctions, /export const cancelTicket = createServerFn[\s\S]*?await requireStaff\(context\)[\s\S]*?\.neq\("status", "concluido"\)[\s\S]*?\.neq\("status", "cancelado"\)[\s\S]*?if \(!updated\)/, "O cancelamento deve recusar chamados já encerrados.");

assert.match(ticketFunctions, /const allowed = \["aberto", "atribuido", "em_rota", "em_atendimento", "aguardando_peca", "concluido", "cancelado"\]/, "A API de status deve rejeitar status arbitrários.");
assert.match(ticketFunctions, /\.neq\("status", "concluido"\)[\s\S]*?\.neq\("status", "cancelado"\)[\s\S]*?Este chamado já foi encerrado/, "Chamados encerrados não podem ser reabertos por uma chamada direta à API.");
assert.match(ticketFunctions, /data\.status === "concluido" \|\| data\.status === "cancelado" \? new Date\(\)\.toISOString\(\) : null/, "Conclusão e cancelamento devem gravar a data de encerramento.");

assert.match(ticketFunctions, /async function requirePdfWorkOrder[\s\S]*?ticket_attachments[\s\S]*?application\/pdf[\s\S]*?Anexe a OS em PDF/, "A conclusão deve exigir uma OS em PDF persistida no chamado.");
assert.match(ticketFunctions, /export const completeTicket = createServerFn[\s\S]*?requirePdfWorkOrder\(context\.supabase, data\.id\)/, "A conclusão dedicada deve validar a OS antes de alterar o chamado.");
assert.match(ticketFunctions, /export const updateTicketStatus = createServerFn[\s\S]*?if \(data\.status === "concluido"\) \{[\s\S]*?requirePdfWorkOrder\(context\.supabase, data\.id\)/, "A API genérica de status também deve bloquear conclusão sem OS.");
assert.match(ticketFunctions, /ticket_timeline[\s\S]*?Status alterado para \$\{data\.status\}/, "Mudanças de status devem entrar na timeline do chamado.");
assert.equal(authFunctions.includes("unit:unit_id("), false, "O perfil não pode tratar a coluna unit_id como tabela relacionada.");
assert.equal(authFunctions.includes("company:company_id("), false, "O perfil não pode tratar a coluna company_id como tabela relacionada.");
assert.equal(adminFunctions.includes("unit:unit_id("), false, "A lista de acessos não pode usar uma coluna como tabela relacionada.");
assert.equal(adminFunctions.includes("company:company_id("), false, "A lista de acessos não pode usar uma coluna como tabela relacionada.");
console.log("Admin/Auth: relações de perfil, usuários e chamados verificadas.");

const adminProfile = fs.readFileSync("src/lib/admin-profile.functions.ts", "utf8");
const adminRoute = fs.readFileSync("src/routes/_authenticated/admin.tsx", "utf8");
const passageRoute = fs.readFileSync("src/routes/_authenticated/passage.tsx", "utf8");
const adminManagement = fs.readFileSync("src/lib/admin.functions.ts", "utf8");
assert.ok(adminProfile.includes('const { supabase } = context;'), "O perfil deve usar o cliente da identidade validada no servidor, sem depender do segredo administrativo.");
assert.ok(adminProfile.includes('.eq("auth_id", context.userId)'), "A consulta do perfil deve ficar restrita à identidade autenticada.");
assert.ok(adminProfile.includes("return { ...data, unit, company };"), "O perfil deve preservar os campos originais, incluindo role_key, sem reclassificá-los.");
assert.ok(adminRoute.includes('import { getMyProfile } from "@/lib/admin-profile.functions";'), "O painel administrativo deve usar a leitura de perfil da identidade autenticada.");
assert.ok(adminRoute.includes('<WalletCards className="h-4 w-4" /> RH'), "O item RH deve continuar registrado no menu administrativo.");
assert.ok(adminRoute.includes('<Landmark className="h-4 w-4" /> Financeiro'), "O item Financeiro deve continuar registrado no menu administrativo.");
assert.match(passageRoute, /profile\.data\.role_key === "SUPER_ADMIN"[\s\S]*?profile\.data\.role_key === "ADMIN_OPERACIONAL"/, "O RH direto deve aceitar os mesmos papéis administrativos do menu.");
assert.equal((adminManagement.match(/const adminDb = \(await import\("@\/integrations\/supabase\/client\.server"\)\)\.supabaseAdmin;/g) || []).length, 6, "Todas as seis operações administrativas devem conferir o papel pelo backend autenticado.");
assert.equal(adminManagement.includes("context.supabase"), false, "A autorização administrativa não deve depender de uma leitura RLS que oculta o próprio perfil.");
for (const path of [
  "src/routes/_authenticated/route.tsx",
  "src/routes/_authenticated/passage.tsx",
  "src/routes/_authenticated/folha-ponto.tsx",
  "src/routes/_authenticated/portal.tsx",
  "src/routes/_authenticated/dbs-control.tsx",
  "src/components/TicketNotificationListener.tsx",
  "src/components/RhPontoWorkspace.tsx",
]) {
  assert.ok(fs.readFileSync(path, "utf8").includes('from "@/lib/admin-profile.functions";'), "A tela " + path + " deve usar a leitura de perfil confiável.");
}
console.log("Admin menu: perfil, RH, Financeiro e permissões verificados.");
assert.match(adminManagement, /\.select\("id, role_key, status"\)[\s\S]*?me\.status !== "ativo"/, "Todas as operações privilegiadas devem recusar administradores inativos.");
assert.match(adminManagement, /\.select\("role_key, status"\)[\s\S]*?me\.status !== "ativo"/, "A listagem de empresas/unidades também deve exigir um operador ativo.");
assert.match(ticketFunctions, /async function requireStaff\(context: \{ userId: string \}\)[\s\S]*?supabaseAdmin[\s\S]*?\.select\("id, role_key, status"\)[\s\S]*?me\.status !== "ativo"/, "Ações de chamados devem verificar perfil ativo e papel pelo backend.");
assert.match(ticketFunctions, /export const updateTicketStatus = createServerFn[\s\S]*?await requireStaff\(context\)/, "A mudança de status precisa ser autorizada também no servidor.");
assert.match(ticketFunctions, /const allowed = \["aberto", "atribuido", "em_rota", "em_atendimento", "aguardando_peca", "concluido", "cancelado"\]/, "A API de status deve rejeitar status arbitrários.");
assert.match(ticketFunctions, /\.neq\("status", "concluido"\)[\s\S]*?\.neq\("status", "cancelado"\)[\s\S]*?Este chamado já foi encerrado/, "Chamados encerrados não podem ser reabertos por uma chamada direta à API.");
assert.match(ticketFunctions, /data\.status === "concluido" \|\| data\.status === "cancelado" \? new Date\(\)\.toISOString\(\) : null/, "Conclusão e cancelamento devem gravar a data de encerramento.");
const authHeader = authFunctions.slice(0, authFunctions.indexOf('.handler(async ({ data })'));
assert.doesNotMatch(authHeader, /BOOTSTRAP_PASSWORD|DBS_SUPER_ADMIN_BOOTSTRAP_PASSWORD/, "O segredo de bootstrap não deve ser capturado no escopo superior do módulo.");
assert.match(authFunctions, /\.handler\(async \(\{ data \}\) => \{[\s\S]*?const BOOTSTRAP_PASSWORD = process\.env\.DBS_SUPER_ADMIN_BOOTSTRAP_PASSWORD/, "A variável de senha de bootstrap só pode ser lida dentro do handler servidor.");


const activeAccountRlsMigration = fs.readFileSync("supabase/migrations/20261022203516_active_account_rls_guards.sql", "utf8");
const privateRlsHelperMigration = fs.readFileSync("supabase/migrations/20261022203929_private_rls_helper_functions.sql", "utf8");
const treasuryHtml = fs.readFileSync("public/treasury.html", "utf8");
let parsedTreasuryInlineScripts = 0;
const treasuryScriptTag = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
for (const match of treasuryHtml.matchAll(treasuryScriptTag)) {
  const attrs = match[1] || "";
  const source = match[2] || "";
  if (/\bsrc\s*=/.test(attrs) || !source.trim()) continue;
  if (/\btype\s*=\s*["']?(?:application\/json|importmap)/i.test(attrs)) continue;
  if (/\btype\s*=\s*["']?module/i.test(attrs)) continue;
  try {
    new vm.Script(source, { filename: "public/treasury.html:inline-script" + parsedTreasuryInlineScripts });
    parsedTreasuryInlineScripts += 1;
  } catch (error) {
    console.error("Falha de sintaxe no DBS TREASURY inline #" + parsedTreasuryInlineScripts + ": " + (error.stack || error.message));
    process.exitCode = 1;
  }
}
assert.ok(parsedTreasuryInlineScripts >= 2, "Os scripts de segurança e financeiro do Treasury devem ser validados.");

assert.match(activeAccountRlsMigration, /CREATE OR REPLACE FUNCTION public\.current_role_key\(\)[\s\S]*?SET search_path TO pg_catalog[\s\S]*?u\.status = 'ativo'/, "O papel do usuário deve ficar indisponível para sessões desativadas e a função deve usar search_path restrito.");
assert.match(activeAccountRlsMigration, /CREATE OR REPLACE FUNCTION public\.current_app_user_id\(\)[\s\S]*?u\.status = 'ativo'/, "Sessões desativadas não devem continuar identificando o usuário nas políticas.");
assert.match(activeAccountRlsMigration, /CREATE OR REPLACE FUNCTION public\.is_admin\(\)[\s\S]*?public\.current_role_key\(\)/, "A verificação administrativa deve herdar o bloqueio de conta inativa.");
assert.match(activeAccountRlsMigration, /CREATE POLICY rh_ponto_audit_admin_select[\s\S]*?public\.usuario_esta_ativo\(\)/, "A consulta de auditoria do ponto deve exigir conta ativa.");
assert.match(activeAccountRlsMigration, /CREATE POLICY rh_ponto_records_admin_update[\s\S]*?public\.usuario_esta_ativo\(\)[\s\S]*?WITH CHECK \([\s\S]*?public\.usuario_esta_ativo\(\)/, "Atualizações do ponto devem validar USING e WITH CHECK.");
assert.match(activeAccountRlsMigration, /CREATE POLICY users_self_select[\s\S]*?public\.usuario_esta_ativo\(\)[\s\S]*?OR public\.is_admin\(\)/, "A Data API não deve expor o próprio perfil de uma conta inativa.");
assert.match(privateRlsHelperMigration, /CREATE SCHEMA IF NOT EXISTS private[\s\S]*?REVOKE ALL ON SCHEMA private FROM PUBLIC, anon[\s\S]*?GRANT USAGE ON SCHEMA private TO authenticated, service_role/, "O schema interno não deve ser exposto a usuários anônimos.");
assert.match(privateRlsHelperMigration, /CREATE OR REPLACE FUNCTION private\.current_role_key_internal\(\)[\s\S]*?SECURITY DEFINER[\s\S]*?SET search_path TO pg_catalog[\s\S]*?u\.status = 'ativo'/, "A implementação privilegiada da consulta de papel deve ser privada, ter caminho de busca fixo e exigir conta ativa.");
assert.match(privateRlsHelperMigration, /CREATE OR REPLACE FUNCTION public\.current_role_key\(\)[\s\S]*?SECURITY INVOKER[\s\S]*?SELECT private\.current_role_key_internal\(\)/, "O wrapper público de compatibilidade não deve ser SECURITY DEFINER.");
assert.match(privateRlsHelperMigration, /REVOKE EXECUTE ON FUNCTION private\.is_admin_internal\(\) FROM PUBLIC, anon[\s\S]*?GRANT EXECUTE ON FUNCTION private\.is_admin_internal\(\) TO authenticated, service_role/, "A função interna de autorização deve ter execução restrita.");
assert.match(privateRlsHelperMigration, /REVOKE EXECUTE ON FUNCTION public\.is_admin\(\) FROM PUBLIC, anon[\s\S]*?GRANT EXECUTE ON FUNCTION public\.is_admin\(\) TO authenticated, service_role/, "O wrapper de autorização pública deve estar disponível apenas para os papéis necessários.");

console.log("RLS/Auth: políticas e helpers de conta ativa verificados.");


const treasuryRoute = fs.readFileSync("src/routes/_authenticated/treasury.tsx", "utf8");
assert.ok(authFunctions.includes("process.env.DBS_SUPER_ADMIN_BOOTSTRAP_PASSWORD"), "A senha de bootstrap do Superadministrador deve vir de um segredo privado do servidor.");
assert.doesNotMatch(authFunctions, /123456DBS/, "A senha administrativa padrão não pode ficar gravada no código.");
assert.match(authFunctions, /BOOTSTRAP_PASSWORD\.length < 12/, "O bootstrap deve exigir senha privada com pelo menos 12 caracteres.");
assert.doesNotMatch(treasuryHtml, /123456DBS|SENHA_ADMIN_OPERACIONAL/, "O HTML financeiro não pode conter uma senha administrativa reutilizável.");
assert.match(treasuryHtml, /id="dbs-treasury-auth-frame-guard"/, "O Financeiro deve verificar o contexto de iframe antes de inicializar os dados.");
assert.match(treasuryHtml, /window\.__DBS_TREASURY_ALLOWED_FRAME__ !== true/, "A página Financeira aberta diretamente deve parar antes de ler e renderizar o estado.");
assert.match(treasuryHtml, /window\.parent\.location\.pathname === "\/treasury"/, "O Financeiro embutido deve ser originado pela rota autenticada.");
assert.match(treasuryHtml, /DBS_TREASURY_VERIFY_ADMIN_PASSWORD/, "As alterações retroativas devem solicitar verificação à sessão autenticada.");
assert.match(treasuryHtml, /async function validarDatasRetroativas/, "As validações de datas devem aguardar a reautenticação sem aplicar alterações antes da resposta.");
assert.match(treasuryHtml, /await verifyTreasuryAdminPasswordInParent\(senha\)/, "A senha real do administrador precisa ser validada no portal antes da edição retroativa.");
assert.match(treasuryHtml, /async function alternarFechamentoPeriodo/, "Reabrir um mês financeiro deve aguardar a reautenticação do administrador.");
assert.ok(treasuryRoute.includes('const TREASURY_URL = "/treasury.html?v=20261202-finance-ledger-coherence-1"'), "A tela do Treasury deve invalidar o cache quando a sincronização do iframe mudar.");
assert.match(treasuryRoute, /supabase\.auth\.signInWithPassword/, "A reautenticação deve ser conferida pelo Supabase Auth.");
assert.match(treasuryRoute, /verified\.user\?\.id !== auth\.user\.id/, "A reautenticação só é aceita para a mesma identidade Superadministradora.");
assert.doesNotMatch(treasuryRoute, /treasury_snapshots.*(?:update|insert|upsert)/s, "A rota não pode escrever snapshots financeiros.");
assert.match(treasuryRoute, /DBS_TREASURY_LEDGER_COMMAND/, "A rota deve receber comandos de delta do Ledger.");
assert.match(treasuryRoute, /postTreasuryLedgerEntry\(\{ data: msg\.command \}\)/, "A rota deve encaminhar o comando para o RPC relacional.");
assert.match(treasuryRoute, /cloudReadyRef\.current = false;[\s\S]*?setLoading\(true\);/, "Conflito ou falha de sincronização deve bloquear o financeiro até nova tentativa.");

assert.match(treasuryRoute, /cloudReadyRef\.current = true;[\s\S]*?setCloudError\(null\);\s*setLoading\(false\);/, "O Financeiro só pode liberar a tela depois da hidratação compartilhada bem-sucedida.");
assert.match(treasuryRoute, /setIframeReloadKey\(\(key\) => key \+ 1\)/, "A falha de sincronização precisa permitir uma nova tentativa sem apagar snapshots.");
assert.match(treasuryRoute, /O módulo permanecerá bloqueado para evitar alterações locais que não sejam gravadas na nuvem/, "Falha na sincronização deve bloquear edição local não persistida.");
assert.doesNotMatch(treasuryRoute, /onLoad=\{\(\) => setLoading\(false\)\}/, "O evento load do iframe, sozinho, não pode indicar sincronização pronta.");

assert.match(treasuryRoute, /DBS_TREASURY_ADMIN_PASSWORD_RESULT/, "O portal deve devolver o resultado de reautenticação ao iframe esperado.");
console.log("Financeiro/Auth: senha, reautenticação e bloqueio de acesso direto verificados.");

// Cadastros administrativos: a lista operacional de técnicos vem do RH central.
// Arquivar/excluir remove pessoas das seleções sem apagar OS e históricos vinculados.
assert.match(html, /dbs-admin-catalog-crud-20261209/, "O DBS CONTROL deve carregar a camada atualizada de gestão dos cadastros.");
assert.match(html, /window\.editarTecnico[\s\S]*?DBS_CONTROL_UPDATE_TECHNICIAN/, "Técnicos devem poder ser editados pelo cadastro administrativo.");
assert.match(html, /DBS_CONTROL_ARCHIVE_TECHNICIAN[\s\S]*?DBS_CONTROL_DELETE_TECHNICIAN/, "O técnico deve ter arquivamento e exclusão com confirmação.");
assert.match(html, /removeTechnicianFromOperationalList/, "Arquivar/excluir deve retirar o técnico e seus aliases do catálogo operacional.");
assert.match(html, /if \(action === 'delete'\)[\s\S]*?removeTechnicianFromOperationalList/, "A exclusão deve retirar o técnico da lista operacional e administrativa.");
assert.match(html, /if \(action === 'archive' \|\| isArchived\(row\) \|\| isDeleted\(row\)\)[\s\S]*?removeTechnicianFromOperationalList/, "Arquivar deve retirar o técnico apenas da lista operacional, preservando-o na gestão.");
const technicianDeleteStart = html.indexOf("window.excluirTecnico = function");
const technicianDeleteEnd = html.indexOf("function actionButtons", technicianDeleteStart);
assert.ok(technicianDeleteStart >= 0 && technicianDeleteEnd > technicianDeleteStart, "O handler de exclusão de técnicos deve estar presente.");
assert.doesNotMatch(html.slice(technicianDeleteStart, technicianDeleteEnd), /row\.deleted = true/, "Excluir técnico deve removê-lo da lista, não apenas marcá-lo como inativo.");
assert.match(html, /window\.editarPeca[\s\S]*?window\.arquivarPeca[\s\S]*?window\.excluirPeca/, "Peças devem manter edição, arquivamento e exclusão.");
assert.match(html, /window\.editarServico[\s\S]*?window\.arquivarServico[\s\S]*?window\.excluirServico/, "Serviços devem manter edição, arquivamento e exclusão.");
assert.match(html, /window\.editarCompra[\s\S]*?window\.arquivarCompra[\s\S]*?window\.excluirCompra/, "Compras devem manter edição, arquivamento e exclusão.");
assert.match(cloudFunctions, /tecnicos: canonicalTechnicians/, "A hidratação deve entregar somente técnicos ativos do RH central.");
assert.doesNotMatch(cloudFunctions, /const mergedTechnicians = mergeArray/, "O snapshot legado não pode reintroduzir técnicos duplicados ou sem vínculo.");
assert.match(rhFunctions, /listRhEmployeeRegistryForManagement/, "A tela administrativa do RH deve manter consulta separada aos inativos.");
assert.match(rhFunctions, /registration\.__dbs_control_archived_at/, "A lista operacional deve excluir técnicos arquivados mesmo se o cache estiver ativo.");
assert.match(rhFunctions, /auth\.admin\.deleteUser/, "A exclusão deve remover a identidade de login quando não houver outro vínculo ativo.");
assert.match(rhFunctions, /export const updateDbsControlTechnician/, "O backend deve validar e auditar a edição do técnico.");
assert.match(rhFunctions, /export const archiveDbsControlTechnician/, "O backend deve expor o arquivamento auditável.");
assert.match(rhFunctions, /DBS_CONTROL_TECNICO_ARQUIVADO/, "O arquivamento deve produzir auditoria.");
assert.match(rhFunctions, /export const deleteDbsControlTechnician/, "O backend deve expor a exclusão de técnico.");
assert.match(rhFunctions, /__dbs_control_deleted/, "A exclusão deve deixar o marcador histórico oculto.");
assert.match(route, /DBS_CONTROL_UPDATE_TECHNICIAN/, "A rota autenticada deve encaminhar a edição do técnico ao servidor.");
assert.match(route, /DBS_CONTROL_DELETE_TECHNICIAN/, "A rota autenticada deve encaminhar a exclusão do técnico ao servidor.");
assert.match(html, /var technicianManagementRows = null;/, "A lista administrativa deve ficar separada dos seletores operacionais.");
assert.match(html, /function catalogRows\(kind\)/, "O catálogo administrativo deve ter fonte própria para técnicos.");
assert.match(html, /data\.techniciansForManagement/, "A tela deve receber os técnicos ativos e arquivados para gestão.");
assert.match(html, /showArchived\[kind\] \|\| !isArchived\(row\)/, "O filtro deve permitir exibir e restaurar técnicos arquivados.");
assert.match(route, /listRhEmployeeRegistryForManagement/, "O DBS CONTROL deve carregar a lista administrativa do RH.");
assert.match(route, /employee\.is_active === true \|\| Boolean\(registration\.__dbs_control_archived_at\)/, "O DBS CONTROL deve mostrar apenas ativos e arquivados por esta ação, sem reativar inativos do RH por engano.");
assert.match(route, /techniciansForManagement = \(employees \?\? \[\]\)\.filter/, "A lista administrativa deve ser filtrada separadamente do estado operacional.");
assert.match(rhFunctions, /includeInactive \|\| \(!isArchivedRhEmployeeRecord\(employee\) && employee\.is_active === true\)/, "A consulta administrativa deve incluir arquivados e continuar excluindo excluídos.");
assert.match(route, /20261209-technician-management-2/, "O shell deve receber uma nova versão de cache.");
assert.match(route, /20261209-technician-lifecycle-1/, "O cache anterior da agenda do colaborador deve continuar preservado.");
console.log("Cadastros DBS CONTROL: gestão flexível de técnicos, arquivamento/restauração e preservação do histórico verificados.");

// Agenda do colaborador: agrupamento puro por data, sem alterar OS ou estado.
const employeeScheduleContext = { Date };
vm.runInNewContext(fs.readFileSync("public/dbs-control-employee-days.js", "utf8"), employeeScheduleContext, { filename: "public/dbs-control-employee-days.js" });
const employeeSchedule = employeeScheduleContext.DbsEmployeeSchedule;
const scheduleReference = new Date(2026, 10, 16, 12, 0, 0);
const scheduleOrders = [
  { id: "sem-data", data: "" },
  { id: "amanha", data: "17/11/2026" },
  { id: "ontem", data: "15/11/2026" },
  { id: "futuro", data: "2026-11-18" },
  { id: "hoje-1", data: "16/11/2026" },
  { id: "hoje-2", data: "2026-11-16" },
];
const openDayGroups = Array.from(employeeSchedule.groupOrdersByDay(scheduleOrders, "abertas", scheduleReference));
assert.deepEqual(openDayGroups.map((group) => group.key), [
  "2026-11-15", "2026-11-16", "2026-11-17", "2026-11-18", "sem-data",
], "OS abertas devem ficar no próprio dia, com datas anteriores recentes primeiro e sem data por último.");
assert.equal(openDayGroups[1].title.startsWith("Hoje · "), true, "A agenda deve identificar o dia atual.");
assert.equal(openDayGroups[2].title.startsWith("Amanhã · "), true, "A agenda deve identificar o próximo dia.");
assert.equal(openDayGroups[1].orders.length, 2, "OS da mesma data devem permanecer no mesmo grupo.");
assert.deepEqual(openDayGroups.flatMap((group) => group.orders.map((order) => order.id)).sort(),
  scheduleOrders.map((order) => order.id).sort(),
  "O agrupamento não pode ocultar nem duplicar ordens.");
assert.deepEqual(Array.from(employeeSchedule.filterOrdersForDay(scheduleOrders, "2026-11-16")).map((order) => order.id).sort(),
  ["hoje-1", "hoje-2"],
  "A agenda selecionada deve exibir somente OS programadas para o dia escolhido.");
assert.deepEqual(Array.from(employeeSchedule.filterOrdersForDay(scheduleOrders, "2026-11-18")).map((order) => order.id),
  ["futuro"],
  "Ao mudar a data, nenhuma OS de outro dia pode permanecer visível.");
assert.deepEqual(Array.from(employeeSchedule.filterOrdersForDay(scheduleOrders, "2026-11-19")), [],
  "Um dia sem agendamento deve permanecer vazio; OS sem data não podem aparecer.");
assert.deepEqual(Array.from(employeeSchedule.filterOrdersForDay([{ id: "fallback-date", data: "", scheduled_at: "2026-11-17T12:00:00" }], "2026-11-17")).map((order) => order.id),
  ["fallback-date"],
  "O filtro deve reconhecer o agendamento canônico quando o campo legado estiver vazio.");
assert.equal(employeeSchedule.orderDate({ data: "15/11/2026", scheduledAt: "2026-11-17T12:00:00" }, "abertas"), "2026-11-17", "A agenda aberta deve priorizar a data programada, não a data de criação.");
assert.equal(employeeSchedule.orderDate({ data: "15/11/2026", completedAt: "2026-11-16T16:33:00" }, "concluidas"), "2026-11-16", "O histórico concluído deve agrupar pela data real da conclusão.");
assert.deepEqual(Array.from(employeeSchedule.filterOrdersForDay([{ id: "closed-today", data: "15/11/2026", completedAt: "2026-11-16T16:33:00" }], "2026-11-16", "concluidas")).map((order) => order.id), ["closed-today"], "OS concluída hoje deve aparecer no dia da conclusão mesmo quando criada antes.");
assert.equal(employeeSchedule.localIsoDate(scheduleReference), "2026-11-16", "A data padrão deve usar o dia local, não UTC.");
const completedDayGroups = Array.from(employeeSchedule.groupOrdersByDay(scheduleOrders, "concluidas", scheduleReference));
assert.deepEqual(completedDayGroups.map((group) => group.key), [
  "2026-11-18", "2026-11-17", "2026-11-16", "2026-11-15", "sem-data",
], "O histórico concluído deve mostrar os dias mais recentes primeiro.");
assert.equal(employeeSchedule.normalizeOrderDate("31/02/2026"), "", "Datas inválidas devem ficar sem data, não em um dia incorreto.");
assert.match(html, /dbs-control-employee-days\.js\?v=20261202-activity-dates-2/, "O filtro diário atualizado deve ser carregado na tela de operações.");
assert.match(html, /id=["']employee-agenda-date["']/, "A agenda deve permitir escolher uma data específica.");
assert.match(html, /employeeDayOrders\.map\(o/, "A lista deve renderizar somente as OS do dia selecionado.");
assert.match(html, /data-agenda-step=["']-1["']/, "A agenda deve permitir voltar um dia.");
  assert.match(html, /employee-agenda-today/, "A agenda deve permitir retornar diretamente para hoje.");
assert.doesNotMatch(html, /employeeOrderGroups\.map\(group/, "A tela do colaborador não deve misturar grupos de vários dias.");
assert.match(route, /20261209-technician-lifecycle-1/, "A rota deve invalidar o cache antigo após a correção da agenda diária.");
assert.match(route, /20261209-os-grids-1/, "A rota deve invalidar o cache antigo após a atualização das grades de OS.");
console.log("DBS CONTROL colaborador: agenda diária, ordenação e preservação de OS verificadas.");

// Cadastro de clientes: busca, edição, arquivamento/restauração e exclusão lógica.
assert.match(html, /id="cli-search"[^>]*oninput="renderizarClientes\(\)"/, "O cadastro deve oferecer busca imediata por texto.");
assert.match(html, /id="cli-tab-arquivados"/, "O cadastro deve permitir consultar clientes arquivados.");
assert.match(html, /function editarCliente\(id\)/, "O cadastro deve permitir editar clientes existentes.");
assert.match(html, /function arquivarCliente\(id\)[\s\S]*?archived_at[\s\S]*?status = 'inativo'/, "Arquivar deve ser uma alteração lógica e auditável.");
assert.match(html, /function restaurarCliente\(id\)[\s\S]*?status = 'ativo'[\s\S]*?archived_at = null/, "Clientes arquivados devem poder ser restaurados.");
assert.match(html, /function excluirCliente\(id\)[\s\S]*?deleted_at[\s\S]*?saveState\(\)/, "Excluir deve ser lógico e preservar vínculos históricos.");
assert.match(route, /table: "dbs_control_clients"[\s\S]*?refreshLatestCloudState\(true\)/, "Alterações no cadastro de clientes devem atualizar automaticamente a base do colaborador.");
assert.match(cloudFunctions, /archived_at,deleted_at,updated_at/, "A hidratação canônica deve transportar o ciclo de vida dos clientes.");
assert.ok(["contact_name: row.contact_name", "address: row.address", "archived_at: row.archived_at", "deleted_at: row.deleted_at"].every((fragment) => cloudFunctions.includes(fragment)), "Endereço, contato e status de arquivamento devem chegar ao cliente web.");
assert.ok(["address: String(client?.endereco", "contact_name: String(client?.contato", "archived_at: client?.archived_at", "deleted_at: client?.deleted_at"].every((fragment) => cloudFunctions.includes(fragment)), "Edição e arquivamento devem persistir na base relacional.");
const clientLifecycleMigration = fs.readFileSync("supabase/migrations/20261207191232_dbs_control_client_catalog_lifecycle.sql", "utf8");
  assert.match(clientLifecycleMigration, /ADD COLUMN IF NOT EXISTS address text[\s\S]*?archived_at timestamptz[\s\S]*?deleted_at timestamptz/, "A migração deve adicionar campos de cliente sem apagar dados.");
assert.doesNotMatch(clientLifecycleMigration, /DROP\s+(?:TABLE|COLUMN)|TRUNCATE/i, "A migração não pode remover tabelas, colunas ou dados.");
console.log("DBS CONTROL clientes: filtros, CRUD lógico, campos e sincronização Realtime verificados.");



// Fechamento de OS: assinatura do cliente obrigatória e persistida no Storage.
const signatureRequiredMigration = fs.readFileSync(
  "supabase/migrations/20261209054806_20261209010000_dbs_control_require_customer_signature_to_complete.sql",
  "utf8",
);
assert.match(html, /employee-signature-section[\s\S]*employee-signature-heading[\s\S]*Assinatura do cliente[\s\S]*Obrigatória para concluir[\s\S]*sig-canvas-/,
  "A tela do colaborador deve identificar a assinatura obrigatória dentro de um bloco próprio.");
assert.match(html, /atendimentoStatus === 'concluida' && !hasSignature/,
  "O colaborador não pode concluir a OS sem assinatura capturada ou já salva.");
assert.match(html, /signatureConfirmedInStorage/,
  "A assinatura precisa estar confirmada no Storage antes do fechamento.");
assert.match(html, /!signatureUpload\?\.result\?\.pendingLocal/,
  "Uma assinatura apenas enfileirada no aparelho não pode liberar a conclusão.");
assert.match(signatureRequiredMigration, /DBS_OS_SIGNATURE_REQUIRED/,
  "A RPC relacional deve rejeitar conclusão sem assinatura persistida.");
assert.match(signatureRequiredMigration, /dbs_control_work_order_attachments/,
  "A validação no servidor deve conferir o anexo vinculado à OS.");
assert.ok(signatureRequiredMigration.includes("storage.objects")
  && signatureRequiredMigration.includes("bucket_id = 'dbs-control-os'"),
  "A validação no servidor também deve confirmar que o arquivo físico existe no bucket oficial.");
assert.match(signatureRequiredMigration, /completion_status_code = case when v_candidate_completed/,
  "A mesma transação deve atualizar o código relacional de conclusão.");
assert.doesNotMatch(signatureRequiredMigration, /DROP\s+(?:TABLE|COLUMN)|TRUNCATE/i,
  "A migração deve ser aditiva e não pode remover dados.");
assert.match(route, /20261209-technician-lifecycle-1/,
  "O navegador deve carregar o fluxo com assinatura obrigatória, sem usar cache antigo.");
console.log("DBS CONTROL: assinatura do cliente obrigatória e confirmada no Storage antes da conclusão.");


// Execução do colaborador: uma atualização remota/ACK não pode desmontar
// o formulário enquanto o detalhe "Executar atendimento" estiver aberto.
const executionGuardStart = html.indexOf("function shouldDeferDbsControlEmployeeExecutionRender");
const executionRendererStart = html.indexOf("function renderizarPWAScreen(force = false)");
const employeeOrderCardStart = html.indexOf('<article class="employee-order" data-dbs-order-id="${escHtml(o.id)}"');
assert.ok(executionGuardStart >= 0 && executionRendererStart > executionGuardStart,
  "A proteção da execução precisa ser declarada antes do renderizador PWA.");
assert.ok(html.includes("if (collaboratorSession && shouldDeferDbsControlEmployeeExecutionRender(force)) return;"),
  "O renderizador direto do colaborador também deve respeitar a execução aberta.");
assert.ok(employeeOrderCardStart >= 0,
  "Cada cartão do colaborador deve ter o ID canônico da OS para persistir o rascunho certo.");
assert.ok(html.includes('data-employee-search="${escHtml(['),
  "O cartão da OS precisa manter o ID canônico e também indexar ambiente/equipamento para busca rápida.");
assert.ok(html.includes("document.addEventListener('toggle'") && html.includes("flushDeferredDbsControlEmployeeRender"),
  "Ao fechar a execução, a atualização adiada deve ser liberada de forma controlada.");
assert.ok(html.includes("function hasPendingEmployeeExecutionFiles()") && html.includes("if (hasPendingEmployeeExecutionFiles()) return;"),
  "Fotos escolhidas pelo colaborador devem impedir a desmontagem dos inputs de arquivo.");
assert.ok(html.includes("orderIds.forEach(orderId => saveExecutionDraft(orderId))"),
  "O rascunho deve ser persistido antes de adiar uma reconstrução da tela.");
assert.ok(html.includes("function renderizarDbsControlCurrentMode(force = false)") && html.includes("if (employeeMode) renderizarPWAScreen(force);"),
  "Uma atualização forçada após o envio deve continuar podendo atualizar o estado da OS.");
assert.ok(route.includes("20261211-employee-execution-stability-1"),
  "O iframe do colaborador deve invalidar o cache após esta correção.");
console.log("DBS CONTROL colaborador: proteção da tela de execução contra rerender, ACK e perda de anexos verificada.");


// Atividades do Dia: células contidas, checklist legível, ações preservadas e cópia real do ID.
const dayRendererStart = html.indexOf("function renderizarAtividadesDia()");
const dayRendererEnd = html.indexOf("// Rota auxiliar: lê apenas as OS atualmente visíveis", dayRendererStart);
assert.ok(dayRendererStart >= 0 && dayRendererEnd > dayRendererStart,
  "O renderizador da grade de Atividades do Dia deve continuar disponível.");
const dayRenderer = html.slice(dayRendererStart, dayRendererEnd);
assert.match(dayRenderer, /day-person-value[\s\S]*?title="\$\{escDbsControl\(tec\)\}"/,
  "O nome do colaborador deve ser truncável sem perder seu valor completo no title.");
assert.match(dayRenderer, /day-date-value[\s\S]*?title="\$\{escDbsControl\(activityDateLabel\)\}"/,
  "A data/hora deve ter célula própria e title com o conteúdo completo.");
assert.match(dayRenderer, /data-dbs-copy-os-id[\s\S]*?day-os-id/,
  "O identificador da OS deve continuar em fonte monoespaçada e oferecer cópia pelo botão.");
assert.match(dayRenderer, /navigator\.clipboard\?\.writeText[\s\S]*?document\.execCommand\('copy'\)/,
  "A cópia do ID deve usar Clipboard API e fallback compatível.");
assert.match(dayRenderer, /day-badge-row[\s\S]*?day-type-badge[\s\S]*?day-status/,
  "Os badges de tipo e situação devem ter contêineres próprios para espaçamento.");
assert.match(dayRenderer, /Checklist \$\{checklistDone\}\/\$\{checklistTotal\}/,
  "O checklist deve exibir o progresso numérico inclusive quando está em 0/N.");
assert.match(dayRenderer, /Checklist não configurado/,
  "A grade deve identificar quando não existe checklist configurado.");
assert.match(dayRenderer, /day-check-steps[\s\S]*?Diagnóstico[\s\S]*?Execução[\s\S]*?Assinatura/,
  "A conferência deve manter as três etapas de diagnóstico, execução e assinatura.");
assert.match(dayRenderer, /day-check-evidence/,
  "A conferência deve continuar exibindo evidência fotográfica.");
assert.match(dayRenderer, /day-actions-inline[\s\S]*?abrirVisualizacaoOS[\s\S]*?abrirHistoricoOS[\s\S]*?baixarPDFIndividual/,
  "Ver, Histórico e PDF devem manter seus handlers originais.");
assert.match(theme, /#tab-atividades\.tab-view \.day-execution-cell[\s\S]*?min-width: 150px/,
  "A coluna de checklist deve ter largura mínima para evitar compressão desordenada.");
assert.match(theme, /#tab-atividades\.tab-view \.day-actions-inline[\s\S]*?flex-wrap: nowrap[\s\S]*?flex: 0 0 auto[\s\S]*?white-space: nowrap/,
  "As ações devem permanecer em uma linha, sem encolher ou quebrar seus rótulos.");
assert.match(theme, /#tab-atividades\.tab-view \.day-person-value[\s\S]*?text-overflow: ellipsis[\s\S]*?white-space: nowrap/,
  "Os valores de pessoa e data devem truncar sem invadir outras colunas.");
assert.match(dayRenderer, /day-os-heading[\s\S]*?day-os-copy[\s\S]*?day-type-badge/,
  "O identificador e o tipo da OS devem aparecer agrupados no início de cada linha.");
assert.match(dayRenderer, /colspan="7"/,
  "O estado vazio deve ocupar as sete colunas da lista após agrupar OS e tipo.");
assert.match(theme, /day-table tbody\s*\{\s*display: flex !important;\s*flex-direction: column/,
  "As atividades devem continuar em uma lista vertical de itens.");
assert.match(theme, /grid-template-areas: "os client tech date status progress actions"/,
  "Cada OS deve permanecer organizada como uma linha única em telas amplas.");
assert.match(theme, /day-table tbody tr\s*\{[\s\S]*?border-bottom: 1px solid[\s\S]*?border-radius: 0[\s\S]*?box-shadow: none/,
  "Os itens devem ser separados por divisórias, sem moldura ou sombra de cartão.");
assert.match(theme, /@media \(max-width: 760px\)[\s\S]*?grid-template-areas:[\s\S]*?"os client"[\s\S]*?"tech date"[\s\S]*?"status status"[\s\S]*?"progress progress"[\s\S]*?"actions actions"/,
  "Em telas estreitas, cada OS continua como item de lista com campos reorganizados.");
assert.match(theme, /day-table tbody tr[\s\S]*?padding: 14px 8px/,
  "Cada item da lista deve ter espaçamento interno suficiente.");
assert.match(theme, /day-table-wrap[\s\S]*?padding: 10px 2px 4px/,
  "A lista deve ter respiro superior para não cortar a primeira linha.");
const dayListCssStart = theme.indexOf("/* Atividades do Dia — lista por linhas");
assert.ok(dayListCssStart >= 0, "A camada final de lista deve existir.");
const dayListCss = theme.slice(dayListCssStart);
assert.doesNotMatch(dayListCss, /border-radius: 12px|box-shadow: 0 2px 8px/,
  "O modo card individual não pode voltar para Atividades do Dia.");
assert.match(html, /dbs-control-theme\.css\?v=20261211-day-activities-list-only-1/,
  "A folha da lista deve invalidar o cache após a refatoração.");
assert.match(route, /20261211-day-activities-list-only-1/,
  "O iframe do DBS Control deve carregar a versão atualizada da lista.");
console.log("DBS CONTROL Atividades do Dia: layout responsivo, truncamento, badges, checklist, ID copiável e ações verificados.");
