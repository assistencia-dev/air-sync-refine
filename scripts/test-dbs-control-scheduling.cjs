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

assert.match(html, /id="os-scheduled-at" type="datetime-local" step="60" required/,
  "A emissão precisa permitir escolher data e hora do atendimento com precisão de minuto.");
assert.match(html, /oninput="this\.dataset\.userEdited='true'; atualizarAvisoAgendamentoOS\(\)"/,
  "A escolha manual da data/hora precisa ser identificada.");
assert.match(html, /function preencherDataHoraPadraoOS\(\)/,
  "A abertura da tela deve preencher automaticamente o horário atual.");
assert.match(html, /if \(!input \|\| input\.dataset\.userEdited === 'true'\) return;/,
  "A atualização automática não deve sobrescrever uma escolha manual.");
assert.match(html, /if \(employeeTab === 'tab-nova-os'\)[\s\S]*?preencherDataHoraPadraoOS\(\)/,
  "O horário deve ser atualizado ao entrar na tela de emissão nos dois modos de acesso.");
assert.match(html, /delete scheduledInput\.dataset\.userEdited;/,
  "Após a emissão confirmada, a próxima OS deve voltar ao horário automático.");
assert.match(html, /scheduledInput\.dataset\.userEdited !== 'true'/,
  "O carregamento dos seletores não deve substituir um campo editado manualmente.");
assert.match(html, /function atualizarAvisoAgendamentoOS\(\)/,
  "A tela deve explicar quando o agendamento está no passado ou no futuro.");
assert.match(html, /function agendamentoOSFicouNoPassado\(value, now = new Date\(\)\)/,
  "A comparação de data/hora deve considerar o minuto local.");
assert.match(html, /if \(scheduleInput && scheduleInput\.dataset\.userEdited !== 'true'\)[\s\S]*?formatarDataHoraInputLocal\(new Date\(\)\)/,
  "O horário automático deve ser atualizado no momento do envio quando não houve edição manual.");
assert.match(html, /scheduledAtManuallyEdited: scheduleWasManuallyEdited/,
  "A intenção manual do agendamento deve acompanhar a OS até sincronizar.");
const comparatorStart = html.indexOf("function agendamentoOSFicouNoPassado");
const comparatorEnd = html.indexOf("function atualizarAvisoAgendamentoOS", comparatorStart);
assert.ok(comparatorStart >= 0 && comparatorEnd > comparatorStart, "O comparador de agendamento deve estar isolado para teste.");
const comparatorSource = html.slice(comparatorStart, comparatorEnd) + "\nthis.compareSchedule = agendamentoOSFicouNoPassado;";
const comparatorContext = {};
vm.runInNewContext(comparatorSource, comparatorContext, { filename: "dbs-control-schedule-helper.js" });
const defaultInput = { value: "", dataset: {} };
const defaultContext = {
  document: { getElementById: (id) => id === "os-scheduled-at" ? defaultInput : null },
  formatarDataHoraInputLocal: () => "2026-12-21T19:00",
  atualizarAvisoAgendamentoOS: () => {},
};
const defaultHelperStart = html.indexOf("function preencherDataHoraPadraoOS()");
const defaultHelperEnd = html.indexOf("function agendamentoOSFicouNoPassado", defaultHelperStart);
assert.ok(defaultHelperStart >= 0 && defaultHelperEnd > defaultHelperStart,
  "O preenchimento automático deve estar isolado para teste.");
vm.runInNewContext(
  html.slice(defaultHelperStart, defaultHelperEnd) + "\nthis.fillScheduleDefault = preencherDataHoraPadraoOS;",
  defaultContext,
  { filename: "dbs-control-schedule-default.js" },
);
defaultContext.fillScheduleDefault();
assert.equal(defaultInput.value, "2026-12-21T19:00",
  "Uma nova emissão deve iniciar com o horário local atual.");
defaultInput.value = "2026-12-20T08:15";
defaultInput.dataset.userEdited = "true";
defaultContext.formatarDataHoraInputLocal = () => "2026-12-21T19:01";
defaultContext.fillScheduleDefault();
assert.equal(defaultInput.value, "2026-12-20T08:15",
  "O preenchimento automático não pode sobrescrever a data/hora escolhida pelo usuário.");

const now = new Date("2026-12-16T12:30:45-03:00");
assert.equal(comparatorContext.compareSchedule(new Date("2026-12-16T12:30:00-03:00"), now), false,
  "Uma diferença de segundos dentro do mesmo minuto não deve exigir confirmação.");
assert.equal(comparatorContext.compareSchedule(new Date("2026-12-16T12:29:00-03:00"), now), true,
  "Um agendamento manual em minuto anterior deve exigir confirmação.");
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
assert.match(backend, /const scheduleWasManuallyEdited = order\?\.scheduledAtManuallyEdited === true;/,
  "Somente uma escolha manual explicitamente marcada pode exigir confirmação; rascunhos antigos sem marcador não podem travar a fila.");
assert.match(backend, /Math\.floor\(scheduledTimestamp \/ 60_000\) < Math\.floor\(Date\.now\(\) \/ 60_000\)/,
  "O servidor deve comparar horários pela precisão de minuto do campo.");
assert.match(backend, /code: "DBS_OS_RETROACTIVE_CONFIRMATION_REQUIRED"[\s\S]*?continue;/,
  "Uma OS pendente de confirmação deve ser isolada sem abortar o restante do lote.");
assert.match(route, /"DBS_OS_RETROACTIVE_CONFIRMATION_REQUIRED"/,
  "O cliente deve guardar a confirmação pendente como conflito permanente apenas daquela OS.");
assert.match(route, /recoverableRetroactiveGuardFailure[\s\S]*?DBS_OS_RETROACTIVE_CONFIRMATION_REQUIRED/,
  "Uma intenção antiga parada por este erro deve receber uma tentativa segura com a nova validação isolada.");
assert.match(route, /retroactiveGuardRecovered:/,
  "A recuperação da intenção antiga deve ser registrada no log local sem descartar dados.");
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
assert.match(theme, /#form-nova-os \.os-premium-schedule-panel/,
  "O campo de agendamento deve ter estilo isolado.");
assert.match(theme, /width: min\(100%, 350px\)/,
  "O painel de data/hora deve ter largura compacta.");
assert.match(theme, /min-height: 36px/,
  "O campo de data/hora deve ter altura padrão e discreta.");
assert.match(pkg, /test-dbs-control-scheduling\.cjs/,
  "Os testes de agendamento devem entrar no prebuild.");

console.log("DBS CONTROL OS: agendamento futuro, confirmação retroativa, auditoria administrativa, início/conclusão e PDF sem marcador retroativo verificados.");
