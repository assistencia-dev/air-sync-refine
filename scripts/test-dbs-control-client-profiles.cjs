const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const read = (path) => fs.readFileSync(path, "utf8");
const html = read("public/dbs-control.html");
const ui = read("public/dbs-control-client-profiles.js");
const quoteNav = read("public/dbs-control-orcamentos-v2.js");
const css = read("public/dbs-control-client-profiles.css");
const route = read("src/routes/_authenticated/dbs-control.tsx");
const functions = read("src/lib/dbs-control.functions.ts");
const migration = read("supabase/migrations/20261222163122_dbs_control_client_profiles.sql");
const aclMigration = read("supabase/migrations/20261222163200_dbs_control_client_profile_service_acl_guard.sql");
const activityMigration = read("supabase/migrations/20261222181022_dbs_control_client_activity_center.sql");

new vm.Script(ui, { filename: "public/dbs-control-client-profiles.js" });

const uxScript = html.indexOf('/dbs-control-ux.js');
const profileScript = html.indexOf('/dbs-control-client-profiles.js');
const employeeGuard = html.indexOf('id="dbs-employee-stability-20261027"');
assert.ok(uxScript >= 0 && profileScript > uxScript && employeeGuard > profileScript,
  "O perfil deve carregar depois do UX atual e antes do guard de colaborador.");

for (const id of [
  "os-filter-cliente", "os-filter-status", "os-filter-tipo",
  "os-filter-empresa", "os-filter-prioridade", "os-filter-from", "os-filter-to",
]) {
  assert.ok(html.includes('id="' + id + '"'), "O filtro global existente precisa permanecer: " + id);
}
assert.match(html, /function limparFiltrosOS\s*\(/,
  "A função original de limpar filtros deve permanecer.");

assert.match(ui, /function addProfileButtons\s*\(/);
assert.match(ui, /function openProfile\s*\(/);
assert.match(ui, /DBS_CONTROL_CLIENT_PROFILE_REQUEST/);
assert.match(ui, /DBS_CONTROL_CLIENT_PROFILE_RESULT/);
assert.match(ui, /function applyOrderFilters\s*\(/);
assert.match(ui, /function ensureClientGridTools\s*\(/);
assert.match(ui, /dbs-cp-client-group/);
assert.match(ui, /dbs-cp-client-sort/);
assert.match(ui, /dbs-cp-client-activity/);
assert.ok(ui.includes('<h2 id="dbs-cp-center-title">Lembretes</h2>'));
assert.ok(ui.includes("window.openDbsClientActivityCenter = openActivityCenterFromMenu"));
assert.ok(quoteNav.includes('data-dbs-client-activity-nav="true"'));
assert.ok(quoteNav.includes("nav.insertBefore(reminderItem, quoteItem.nextSibling)"));
assert.ok(quoteNav.includes("window.openDbsClientActivityCenter()"));
assert.ok(html.includes("dbs-control-orcamentos-v2.js?v=20261222-lembretes-menu-1"));
assert.ok(html.includes("dbs-control-client-profiles.js?v=20261222-lembretes-menu-1"));
assert.ok(route.includes("20261222-lembretes-menu-1"));
assert.match(ui, /function applyClientGridEnhancements\s*\(/);
assert.match(ui, /function openActivityCenter\s*\(/);
assert.match(ui, /function renderActivityCenter\s*\(/);
assert.match(ui, /function renderActivityCenterCreateForm\s*\(/);
assert.match(ui, /function updateActivityCenterClientOptions\s*\(/);
assert.match(ui, /data-cp-center-action="new-note"/);
assert.match(ui, /data-cp-center-action="new-reminder"/);
assert.match(ui, /request\("create_note"/);
assert.match(ui, /request\("create_reminder"/);
assert.match(ui, /dbs-cp-create-client-search/);
assert.match(ui, /central_list/);
assert.match(ui, /update_note/);
assert.match(ui, /list_note_history/);
assert.match(ui, /update_reminder/);
assert.match(ui, /completeActivityReminder/);
assert.match(ui, /activityCenterHistory/);
assert.match(ui, /concluida_com_pendencia/);
assert.match(ui, /getOrders\(activeClient\.id\)/);
assert.match(ui, /window\.abrirVisualizacaoOS/);
assert.doesNotMatch(ui, /dbsOpenOsDetail/);
assert.match(ui, /data-cp-tab="orders"/);
assert.match(ui, /data-cp-tab="notes"/);
assert.match(ui, /data-cp-tab="reminders"/);
assert.match(ui, /data-cp-tab="checklists"/);
assert.match(ui, /data-cp-tab="parts"/);
assert.match(ui, /function startReminderPolling\s*\(/);
assert.match(ui, /Notification\.requestPermission/);
assert.match(ui, /request\("list_due_reminders"/);
assert.match(ui, /Nenhuma movimentação de estoque foi feita/);
assert.doesNotMatch(ui, /localStorage\.(?:clear|removeItem)|indexedDB\.deleteDatabase/);
assert.doesNotMatch(ui, /function renderizarOrdens|window\.renderizarOrdens/,
  "O perfil não deve substituir nem envolver o renderizador global de OS.");

assert.ok(css.includes(".dbs-cp-filter-grid"));
assert.ok(css.includes("@media (max-width:760px)"));
assert.ok(css.includes(".dbs-cp-orders-mobile"));
assert.ok(css.includes(".dbs-cp-center-create-form"));
assert.ok(css.includes(".dbs-cp-center-create-tools"));
assert.doesNotMatch(css, /#tab-ordens|#os-filter-|#os-table|body\s*\{/,
  "O CSS do perfil não deve alterar a grade global de OS.");

for (const table of [
  "dbs_control_client_notes",
  "dbs_control_client_reminders",
  "dbs_control_client_checklists",
  "dbs_control_client_part_followups",
]) {
  assert.match(migration, new RegExp("create table if not exists public\\." + table, "i"),
    "A migração precisa criar a tabela isolada " + table + ".");
  assert.match(migration, new RegExp("alter table public\\." + table + " enable row level security", "i"),
    "RLS precisa ficar habilitado em " + table + ".");
  assert.match(migration, new RegExp("grant select, insert, update on table public\\." + table + " to service_role", "i"),
    "Somente a camada de serviço recebe grants em " + table + ".");
}
assert.doesNotMatch(migration, /\b(?:truncate|delete\s+from|drop\s+table)\b/i);
assert.doesNotMatch(migration, /alter\s+table\s+public\.(?:dbs_control_work_orders|dbs_control_clients|dbs_control_parts|dbs_control_outbox|dbs_control_snapshots)/i,
  "A migração não pode alterar tabelas operacionais existentes.");
assert.match(migration, /on delete restrict/i);
assert.equal((migration.match(/references public\.dbs_control_work_orders\(id\) on delete restrict/gi) || []).length, 4, "As referências ao histórico de OS não podem ser removidas por exclusão física da OS.");
assert.match(migration, /version bigint not null default 1/i);
for (const table of [
  "dbs_control_client_notes",
  "dbs_control_client_reminders",
  "dbs_control_client_checklists",
  "dbs_control_client_part_followups",
]) {
  assert.ok(aclMigration.includes("public." + table), "A ACL complementar deve referenciar " + table + ".");
}
assert.ok(aclMigration.includes("revoke all on table") && aclMigration.includes("from service_role;"), "A ACL deve revogar privilégios anteriores do service_role.");
assert.ok(aclMigration.includes("grant select, insert, update on table") && aclMigration.includes("to service_role;"), "A ACL deve conceder somente leitura/inclusão/atualização.");
assert.doesNotMatch(aclMigration, /grant [^;]*delete|grant [^;]*truncate/i);
assert.match(activityMigration, /add column if not exists updated_at/i);
assert.match(activityMigration, /create table if not exists public\.dbs_control_client_note_revisions/i);
assert.match(activityMigration, /enable row level security/i);
assert.match(activityMigration, /grant select, insert on table public\.dbs_control_client_note_revisions to service_role/i);
assert.match(activityMigration, /after update of content on public\.dbs_control_client_notes/i);
assert.match(activityMigration, /set search_path = pg_catalog, public\s+as \$\$[\s\S]*?end;\s+\$\$;/i);
assert.doesNotMatch(activityMigration, /^\$;$/m);
assert.match(activityMigration, /trg_dbs_control_client_note_revision/i);
assert.match(activityMigration, /revoke all on function public\.dbs_control_client_note_revision_on_update\(\)[\s\S]*from public, anon, authenticated/i);
assert.match(activityMigration, /grant execute on function public\.dbs_control_client_note_revision_on_update\(\)[\s\S]*to service_role/i);
assert.match(activityMigration, /has_function_privilege\('anon', 'public\.dbs_control_client_note_revision_on_update\(\)', 'EXECUTE'\)/i);

assert.doesNotMatch(activityMigration, /\b(?:truncate|delete\s+from|drop\s+table)\b/i);
assert.match(activityMigration, /revoke all on table[\s\S]*from service_role/i);
assert.match(activityMigration, /grant select, insert, update on table[\s\S]*to service_role/i);
assert.doesNotMatch(activityMigration, /grant [^;]*delete|grant [^;]*truncate/i);


const guardStart = functions.indexOf("async function assertDbsControlClientProfileClient");
const actionStart = functions.indexOf("export const manageDbsControlClientProfile");
assert.ok(guardStart >= 0 && actionStart > guardStart, "As validações de acesso do perfil precisam existir antes da ação autenticada.");
const guards = functions.slice(guardStart, actionStart);
const action = functions.slice(actionStart);
assert.match(action, /requireSupabaseAuth/);
assert.match(action, /requireDbsControlUser\(context\)/);
assert.match(action, /isDbsControlAdminRole\(user\.role_key\)/);
assert.match(action, /scope\.scopeKey/);
assert.match(action, /assigned_to_user_id/);
assert.match(action, /assertDbsControlClientProfileWorkOrder/);
assert.match(action, /assertDbsControlClientProfileClient\(user, scope, data\.clientId\)/);
assert.match(guards, /user\.role_key !== "ADMIN_OPERACIONAL"/);
assert.match(guards, /dbs_control_base_clients/);
assert.match(guards, /companyIds\.size !== 1/);

assert.match(action, /\.eq\("version", data\.version\)/,
  "A edição do checklist deve usar controle otimista de versão.");
assert.match(action, /list_due_reminders/);
assert.match(action, /central_list/);
assert.match(action, /getDbsControlClientProfileVisibleIds/);
assert.match(action, /clients: clientRows\.filter/);
assert.match(action, /from\("dbs_control_clients"\)[\s\S]*\.is\("deleted_at", null\)[\s\S]*\.limit\(1000\)/);
assert.match(action, /update_note/);
assert.match(action, /list_note_history/);
assert.match(action, /update_reminder/);
assert.match(action, /dbs_control_client_note_revisions/);
assert.match(action, /assigned_to_user_id", user\.id/);
assert.match(action, /existingById/);
assert.match(action, /lista original não pode ser substituída/);

assert.doesNotMatch(action, /from\("dbs_control_work_orders"\)[\s\S]{0,160}\.update\(/,
  "O perfil não deve alterar registros canônicos de OS.");
assert.doesNotMatch(action, /from\("dbs_control_parts"\)[\s\S]{0,160}\.update\(/,
  "O acompanhamento no perfil não pode alterar estoque/catálogo.");

assert.match(route, /manageDbsControlClientProfile/);
assert.match(route, /DBS_CONTROL_CLIENT_PROFILE_REQUEST/);
assert.match(route, /DBS_CONTROL_CLIENT_PROFILE_RESULT/);
assert.match(route, /employeeModeRef\.current/);

console.log("OK: perfis de clientes isolados, filtros globais preservados, permissões administrativas, lembretes, checklists e acompanhamento de peças sem alterar OS/estoque.");
