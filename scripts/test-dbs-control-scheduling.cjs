const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "public/dbs-control.html"), "utf8");
const backend = fs.readFileSync(path.join(root, "src/lib/dbs-control.functions.ts"), "utf8");
const pdf = fs.readFileSync(path.join(root, "public/dbs-control-pdf.js"), "utf8");
const route = fs.readFileSync(path.join(root, "src/routes/_authenticated/dbs-control.tsx"), "utf8");
const pkg = fs.readFileSync(path.join(root, "package.json"), "utf8");
const theme = fs.readFileSync(path.join(root, "public/dbs-control-theme.css"), "utf8");

assert.match(html, /id="os-scheduled-at" type="datetime-local" required/,
  "A emissão precisa permitir escolher data e hora do atendimento.");
assert.match(html, /os-premium-row os-premium-row-schedule/,
  "O agendamento deve usar a grade padrão do formulário de OS.");
assert.match(html, /class="form-group os-premium-field os-premium-schedule-field"/,
  "O campo de agendamento deve compartilhar o estilo dos demais campos.");
assert.match(html, /oninput="marcarEdicaoAgendamentoOS\(\)" onchange="marcarEdicaoAgendamentoOS\(\)"/,
  "A alteração manual precisa ser identificada para preservar a escolha do operador.");
assert.match(html, /function prepararAgendamentoOSPadrao\(\)/,
  "A data e a hora atuais devem ser preenchidas automaticamente ao abrir Nova OS.");
assert.match(html, /tabId === 'tab-nova-os'\) prepararAgendamentoOSPadrao\(\)/,
  "A abertura da aba Nova OS deve atualizar o horário padrão.");
assert.match(html, /scheduledInput && scheduledInput\.dataset\.userEdited !== 'true'[\s\S]*?scheduledInput\.value = formatarDataHoraInputLocal\(\)/,
  "O horário automático deve ser atualizado novamente no envio quando não houve edição manual.");
assert.match(html, /scheduleInputAfterSave\.dataset\.userEdited = 'false'/,
  "Após salvar, a próxima OS deve voltar ao preenchimento automático.");

const defaultStart = html.indexOf("function prepararAgendamentoOSPadrao()");
const defaultEnd = html.indexOf("function marcarEdicaoAgendamentoOS()", defaultStart);
assert.ok(defaultStart >= 0 && defaultEnd > defaultStart, "O preenchimento automático deve estar isolado para teste.");
let defaultInput = { value: "", dataset: {} };
let defaultNoticeUpdates = 0;
const defaultContext = {
  document: { getElementById: () => defaultInput },
  formatarDataHoraInputLocal: () => "2026-12-16T14:25",
  atualizarAvisoAgendamentoOS: () => { defaultNoticeUpdates += 1; },
};
vm.runInNewContext(
  html.slice(defaultStart, defaultEnd) + "\nthis.prepareDefault = prepararAgendamentoOSPadrao;",
  defaultContext,
  { filename: "dbs-control-schedule-default.js" },
);
defaultContext.prepareDefault();
assert.equal(defaultInput.value, "2026-12-16T14:25", "Um campo sem edição deve receber a data/hora atuais.");
defaultInput = { value: "2027-01-02T08:00", dataset: { userEdited: "true" } };
defaultContext.prepareDefault();
assert.equal(defaultInput.value, "2027-01-02T08:00", "Uma data/hora escolhida manualmente deve ser preservada.");
assert.equal(defaultNoticeUpdates, 2, "O aviso deve ser atualizado nos dois cenários.");
assert.match(html, /function atualizarAvisoAgendamentoOS\(\)/,
  "A tela deve explicar quando o agendamento está no passado ou no futuro.");
assert.match(html, /function agendamentoOSFicouNoPassado\(value, now = new Date\(\)\)/,
  "A comparação de data/hora deve considerar o minuto local.");
const comparatorStart = html.indexOf("function agendamentoOSFicouNoPassado");
const comparatorEnd = html.indexOf("function atualizarAvisoAgendamentoOS", comparatorStart);
assert.ok(comparatorStart >= 0 && comparatorEnd > comparatorStart, "O comparador de agendamento deve estar isolado para teste.");
const comparatorSource = html.slice(comparatorStart, comparatorEnd) + "\nthis.compareSchedule = agendamentoOSFicouNoPassado;";
const comparatorContext = {};
vm.runInNewContext(comparatorSource, comparatorContext, { filename: "dbs-control-schedule-helper.js" });
const now = new Date("2026-12-16T12:30:45-03:00");
assert.equal(comparatorContext.compareSchedule(new Date("2026-12-16T12:30:00-03:00"), now), true,
  "Uma data/hora anterior por segundos também deve exigir confirmação.");
assert.equal(comparatorContext.compareSchedule(new Date("2026-12-16T12:31:00-03:00"), now), false,
  "Um agendamento futuro não deve exigir confirmação.");

assert.match(html, /CONFIRMAR EMISSÃO RETROATIVA/,
  "Uma OS programada no passado deve exigir confirmação explícita.");
assert.match(html, /retroactiveConfirmed,/,
  "A confirmação do usuário deve acompanhar a intenção de criação até o servidor.");
assert.match(html, /scheduledAt: scheduledDate\.toISOString\(\)/,
  "O agendamento deve ser enviado como timestamp, não somente como data.");
assert.match(html, /status: "Pendente"/,
  "Uma OS nova deve aguardar o início real do atendimento.");
assert.match(html, /async function iniciarAtendimentoColaborador\(osId\)/,
  "O colaborador precisa ter uma ação explícita para registrar a hora real de início.");
assert.match(html, /order\.startedAt = new Date\(\)\.toISOString\(\)/,
  "O horário de início deve ser capturado quando o atendimento começa.");
assert.match(html, /employee-start-button/,
  "O botão de início deve estar disponível no cartão do colaborador.");
assert.match(html, /Antes de registrar a execução, toque em/,
  "O colaborador deve registrar o início antes de fechar a execução.");
assert.match(html, /RETROATIVA: 'Emissão retroativa confirmada'/,
  "A administração deve ter uma classificação própria para controlar emissões retroativas.");
assert.match(html, /value="RETROATIVA">Emissões retroativas confirmadas/,
  "A lista administrativa deve permitir filtrar as OS retroativas.");
assert.match(html, /classificationBroadensStatus = \['CONCLUIDA','CONFERIR_CONCLUSAO','CANCELADA','RETROATIVA'\]/,
  "O filtro retroativo deve localizar também OS concluídas.");
assert.match(html, /Criada: \$\{escDbsControl\(createdAtLabel\)\}/,
  "O admin deve ver a hora real de criação.");
assert.match(html, /Início: \$\{escDbsControl\(startedAtLabel\)\}/,
  "O admin deve ver a hora real de início.");
assert.match(html, /Conclusão: \$\{escDbsControl\(completedAtLabel\)\}/,
  "O admin deve ver a hora real de conclusão.");

assert.match(backend, /data: \(row\.scheduled_at \|\| row\.created_at\)/,
  "A data apresentada na OS deve priorizar o agendamento, mantendo created_at separado.");
assert.match(backend, /retroactiveConfirmationsByOrderId/,
  "A marca de retroatividade deve vir da trilha relacional.");
assert.match(backend, /if \(!isScopedCollaborator && orderRows\.length\)/,
  "O marcador administrativo não deve ser enviado à hidratação do colaborador.");
assert.match(backend, /retroactive_confirmation = \{[\s\S]*?confirmed: true[\s\S]*?confirmed_at:[\s\S]*?confirmed_by_user_id:[\s\S]*?scheduled_at:/,
  "A confirmação precisa ser registrada com autor, hora e agendamento.");
assert.match(backend, /DBS_OS_RETROACTIVE_CONFIRMATION_REQUIRED/,
  "O servidor deve rejeitar a criação retroativa sem confirmação.");
assert.match(backend, /event_type: isRetroactiveCreate \? "work_order_backdated_created"/,
  "A emissão retroativa deve deixar evento próprio na trilha.");
assert.match(backend, /work_order_backdated_created[\s\S]*?OS criada retroativamente/,
  "A gestão administrativa deve identificar a emissão retroativa no histórico.");
assert.match(backend, /user\.role_key === "COLABORADOR" && eventType === "work_order_backdated_created"/,
  "O histórico do colaborador não deve revelar o marcador administrativo.");
assert.match(backend, /scheduled_at: normalizeOptionalTimestamp\(order\?\.scheduledAt/,
  "O timestamp de agendamento deve chegar à coluna relacional.");
assert.match(backend, /started_at: normalizeOptionalTimestamp\(order\?\.startedAt/,
  "O timestamp real de início deve chegar à coluna relacional.");
assert.match(backend, /completed_at: \["concluida", "concluida_com_pendencia"\]/,
  "O timestamp real de conclusão deve continuar persistido pelo fluxo oficial.");

assert.match(pdf, /const openedAt = formatDate\(first\(order\.criadoEm, order\.created_at, order\.createdAt\)\)/,
  "O PDF deve manter o horário real de abertura.");
assert.match(pdf, /const scheduledAt = formatDate\(first\(order\.dataHora, order\.scheduled_at, order\.scheduledAt, order\.data\)\)/,
  "O PDF deve mostrar o agendamento completo, inclusive hora.");
assert.match(pdf, /const startedAt = formatDate\(first\(order\.started_at, order\.startedAt\)\)/,
  "O PDF deve mostrar a hora de início.");
assert.match(pdf, /const completedAt = formatDate\(first\(order\.concluidoEm, order\.completed_at, order\.completedAt, order\.fim\)\)/,
  "O PDF deve mostrar a hora da conclusão.");
assert.match(pdf, /label: 'Início', value: startedAt/,
  "O PDF deve apresentar o início real no resumo.");
assert.doesNotMatch(pdf, /retroactiveConfirmed|retroactive_confirmation|Emissão retroativa|OS criada retroativamente/,
  "O PDF do cliente nunca deve revelar a classificação administrativa de retroatividade.");

assert.match(route, /20261216-os-scheduling-backdating-1/,
  "O shell deve invalidar o cache para carregar o agendamento.");
assert.match(theme, /#form-nova-os \.os-premium-row-schedule/,
  "O agendamento deve compartilhar a grade padrão, sem painel visual separado.");
assert.doesNotMatch(theme, /os-premium-schedule-panel/,
  "O painel visual exclusivo de agendamento deve ser removido.");
assert.match(pkg, /test-dbs-control-scheduling\.cjs/,
  "Os testes de agendamento devem entrar no prebuild.");

console.log("DBS CONTROL OS: agendamento futuro, confirmação retroativa, auditoria administrativa, início/conclusão e PDF sem marcador retroativo verificados.");
