const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const assert = require("node:assert/strict");

const calendarSource = fs.readFileSync("src/utils/rhBenefitCalendar.ts", "utf8");
const panel = fs.readFileSync("src/components/RhBenefitPanel.tsx", "utf8");
const rhFunctions = fs.readFileSync("src/lib/rh.functions.ts", "utf8");
const vtTab = fs.readFileSync("src/routes/admin/rh-dashboard/TabValePassagem.tsx", "utf8");
const vaTab = fs.readFileSync("src/routes/admin/rh-dashboard/TabValeAlimentacao.tsx", "utf8");
const employeeRegistry = fs.readFileSync("src/components/RhEmployeeRegistry.tsx", "utf8");
const notificationSettings = fs.readFileSync("src/components/RhBenefitNotificationSettings.tsx", "utf8");
const notificationListener = fs.readFileSync("src/components/TicketNotificationListener.tsx", "utf8");
const notificationMigration = fs.readFileSync("supabase/migrations/20261221160437_rh_vt_renewal_notifications.sql", "utf8");

assert.match(vtTab, /RhBenefitPanel benefitType="passagem"/);
assert.match(vaTab, /RhBenefitPanel benefitType="alimentacao"/);
assert.match(panel, /Vincular do cadastro/);
assert.match(panel, /listRhEmployeeRegistryForBenefits/);
assert.match(panel, /configureRhEmployeeBenefit/);
assert.match(panel, /createRhTopup/);
assert.match(panel, /updateRhTopup/);
assert.match(panel, /listRhTopups/);
assert.match(panel, /Últimos 30 dias/);
assert.match(panel, /Histórico completo/);
assert.match(panel, /Projeção mensal/);
assert.match(panel, /<PassageOverview/);
assert.match(panel, /Radar de renovação/);
assert.match(panel, /Próximos vencimentos/);
assert.match(panel, /Ações frequentes/);
assert.match(panel, /Recargas no mês/);
assert.match(panel, /Total movimentado/);
assert.match(panel, /latestWithCoverage\.slice\(0, 4\)/);
assert.match(panel, /coverage\?\.daysRemaining \?\? 0\) <= 2/);
assert.match(panel, /Investido no período/);
assert.match(panel, /Acumulado geral/);
assert.match(panel, /buildCoverage/);
assert.match(panel, /benefitType === "passagem" \? Math\.max\(1, Number\(employee\.trips_per_day\)/);
assert.match(panel, /"VA: valor diário configurado multiplicado pelos dias úteis de cobertura\."/);

assert.match(rhFunctions, /function isValidBenefitDate/);
assert.match(rhFunctions, /function validateBenefit/);
assert.match(rhFunctions, /const isCentralRegistry = registry !== null/);
assert.match(rhFunctions, /Cadastros auxiliares de benefício não podem ser reutilizados/);
assert.match(rhFunctions, /O funcionário está inativo no Cadastro de Funcionários/);
assert.match(rhFunctions, /O benefício não está vinculado ao Cadastro Central/);
assert.match(rhFunctions, /BENEFICIO_CREDITO_REGISTRADO/);
assert.match(rhFunctions, /BENEFICIO_RECARGA_EDITADA/);
assert.match(employeeRegistry, /saveRhEmployeeRecord/);
assert.match(employeeRegistry, /Esta é a ficha mestre/);
assert.doesNotMatch(vtTab + vaTab, /saveRhEmployeeRecord|createRhEmployee/);
assert.doesNotMatch(panel, /saveRhEmployeeRecord|createRhEmployee/);

assert.match(panel, /<RhBenefitNotificationSettings \/>/);
assert.match(rhFunctions, /export const getRhBenefitNotificationSettings/);
assert.match(rhFunctions, /export const saveRhBenefitNotificationSettings/);
assert.match(notificationSettings, /Emitir notificações automaticamente/);
assert.match(notificationSettings, /Até 2 dias úteis antes/);
assert.match(notificationSettings, /Todos os dias até vencer/);
assert.match(notificationSettings, /Uma única vez/);
assert.match(notificationSettings, /Horário de emissão/);
assert.match(notificationSettings, /useState\(false\)/, "Notification settings should start collapsed.");
assert.match(notificationSettings, /Configurar/, "Settings should open through an explicit compact action.");
assert.match(notificationSettings, /aria-expanded=\{expanded\}/, "Disclosure state must be accessible.");
assert.match(notificationSettings, /draft\.frequency === "daily" \? "diariamente" : "uma vez"/, "Collapsed row should summarize the configured frequency.");
assert.doesNotMatch(notificationSettings, /rounded-lg border border\[#e5e1d7\] bg-white px-3 py-3/, "Settings must not render as the former full-width white card.");
assert.match(notificationSettings, /America\/Sao_Paulo/);
assert.match(notificationListener, /rh_benefit_notifications/);
assert.match(notificationListener, /recipient_user_id=eq/);
assert.match(notificationListener, /persistentId/);
assert.match(notificationMigration, /create table if not exists public\.rh_benefit_notification_settings/);
assert.match(notificationMigration, /create table if not exists public\.rh_benefit_notifications/);
assert.match(notificationMigration, /rh_add_business_days_rio/);
assert.match(notificationMigration, /rh_business_days_remaining_rio/);
assert.match(notificationMigration, /v_settings\.frequency = 'daily'/);
assert.match(notificationMigration, /v_settings\.advance_days/);
assert.match(notificationMigration, /America\/Sao_Paulo/);
assert.match(notificationMigration, /cron\.schedule\(/);
assert.doesNotMatch(notificationMigration, /grant all privileges on all tables in schema cron/i);
assert.doesNotMatch(notificationMigration, /create extension if not exists pg_cron/i);
assert.match(notificationMigration, /dbs-rh-vt-renewal-notifications/);
assert.match(notificationMigration, /on conflict \(employee_id, topup_id, recipient_user_id, reminder_date\) do nothing/);
assert.match(notificationMigration, /app_user\.role_key in \('SUPER_ADMIN', 'ADMIN_OPERACIONAL'\)/);
assert.doesNotMatch(notificationMigration, /\b(drop table|truncate|delete from)\b/i);

const sandbox = { exports: {} };
const compiled = ts.transpileModule(calendarSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
vm.runInNewContext(compiled, sandbox);
const {
  easterSunday,
  isBusinessDayRio,
  addBusinessDaysRio,
  businessDaysRemainingRio,
  businessDaysInRioDeJaneiroMonthFor,
} = sandbox.exports;
const easter2026 = easterSunday(2026);
assert.equal(easter2026.getFullYear(), 2026);
assert.equal(easter2026.getMonth(), 3);
assert.equal(easter2026.getDate(), 5);
assert.equal(isBusinessDayRio("2026-04-03"), false, "Good Friday must be excluded.");
assert.equal(isBusinessDayRio("2026-04-21"), false, "Tiradentes must be excluded.");
assert.equal(isBusinessDayRio("2026-04-23"), false, "São Jorge must be excluded.");
assert.equal(isBusinessDayRio("2026-04-06"), true);
const nextAfterGoodFriday = addBusinessDaysRio("2026-04-02", 1);
assert.equal(nextAfterGoodFriday.getFullYear(), 2026);
assert.equal(nextAfterGoodFriday.getMonth(), 3);
assert.equal(nextAfterGoodFriday.getDate(), 6);
assert.equal(businessDaysRemainingRio("2026-04-06", "2026-04-02"), 1, "The renewal date is not counted as a remaining covered workday.");
assert.equal(businessDaysInRioDeJaneiroMonthFor(2026, 4), 19);

console.log("RH benefits: shared VT/VA workflow, central registry guards, audited top-ups and Rio business-day calendar passed.");
