const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const html = fs.readFileSync("public/dbs-control.html", "utf8");
const functions = fs.readFileSync("src/lib/dbs-control.functions.ts", "utf8");
const core = fs.readFileSync("supabase/migrations/20260930170000_20260930170000_dbs_control_core.sql", "utf8");
const route = fs.readFileSync("src/routes/_authenticated/dbs-control.tsx", "utf8");
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));

assert.match(core, /tag_code text,/, "A tabela permite TAG opcional; o cadastro do colaborador não pode bloqueá-la.");
assert.match(functions, /DBS_EQUIPMENT_OS_REQUIRED/, "O servidor deve exigir uma OS de origem.");
assert.match(route, /DBS_CONTROL_REGISTER_EQUIPMENT/, "A rota deve aceitar o fluxo direto de cadastro do equipamento.");
assert.match(route, /applyDbsControlDelta\(\{[\s\S]*?changes:\s*\{[\s\S]*?equipamentos:\s*\[equipment\],[\s\S]*?ordens:\s*\[nextOrder\]/, "O cadastro direto deve continuar usando o delta relacional oficial de equipamento + OS.");
assert.match(route, /onlyVersionConflicts[\s\S]*?attempt === 2/, "Conflitos de versão devem reler a OS e tentar novamente com limite definido.");
assert.match(route, /result\?\.ok === true && conflicts\.length === 0[\s\S]*?result\?\.appliedOrders[\s\S]*?canonicalVersion <= 0/, "O ACK exige confirmação relacional do equipamento, vínculo e versão canônica da OS.");
assert.match(route, /orderVersion: committed\.version/, "O ACK deve devolver a versão canônica da OS.");
assert.doesNotMatch(functions, /export const registerDbsControlCollaboratorEquipment/, "Não deve existir um caminho de gravação paralelo sem o evento relacional da OS.");
assert.match(functions, /\.from\("dbs_control_work_orders"\)[\s\S]{0,220}\.select\("id,client_id,site_id,assigned_employee_id,status,completed_at"\)/, "O servidor deve consultar a OS canônica.");
assert.match(functions, /const clientId = String\(workOrder\.client_id/, "O cliente deve ser derivado da OS, não de uma seleção feita pelo colaborador.");
assert.match(functions, /DBS_EQUIPMENT_CLIENT_MISMATCH/, "O servidor deve rejeitar um cliente divergente da OS.");
assert.match(functions, /DBS_EQUIPMENT_OS_NOT_ASSIGNED/, "O servidor deve verificar o responsável atual da OS.");
assert.match(functions, /DBS_EQUIPMENT_OS_CLOSED/, "O servidor deve bloquear cadastro em OS encerrada/cancelada.");
assert.match(functions, /tag_code: tag \|\| null/, "TAG ausente deve ser gravada como NULL, conforme o esquema.");
assert.match(functions, /dbs_control_work_order_equipment"\)[\s\S]{0,220}\.upsert\(\{ work_order_id: orderId, equipment_id: rawId \}/, "O equipamento precisa ser associado à OS na tabela relacional.");
assert.match(functions, /for \(const record of records\)[\s\S]*?await linkEquipmentToOrder\(\)/, "O servidor deve processar e vincular cada equipamento da lista enviada.");
assert.doesNotMatch(functions.slice(functions.indexOf("async function persistDbsControlCollaboratorEquipmentCreates("), functions.indexOf("\nasync function persistDbsControlMasterDeltas(")), /canIssueWorkOrders/, "Cadastro em OS atribuída não depende de permissão para emitir novas OS.");
assert.match(functions, /Gás refrigerante:/, "O tipo de gás precisa sobreviver ao salvamento mesmo sem coluna dedicada.");
assert.match(functions, /gas: refrigerant/, "O tipo de gás deve ser restaurado na hidratação.");

assert.match(html, /id="pwa-eq-add-\$\{o\.id\}"/, "A OS precisa oferecer o botão de adicionar outro equipamento.");
assert.match(html, /＋ Adicionar outro equipamento/, "O botão de adição deve estar visível na tela do colaborador.");
assert.match(html, /pwa-eq-form-\$\{o\.id\}-1/, "A OS precisa começar com um formulário independente.");
assert.match(html, /adicionarFormularioEquipamentoNaOS\('\$\{o\.id\}'\)/, "O botão de + deve criar um novo formulário para a mesma OS.");

const start = html.indexOf("function adicionarFormularioEquipamentoNaOS(osId)");
const end = html.indexOf("\n        function initCanvas(id)", start);
assert.ok(start >= 0 && end > start, "A função assíncrona de cadastro do colaborador deve existir.");
const registrationSource = html.slice(start, end);
assert.match(registrationSource, /await window\.registerDbsControlEquipmentOnWorkOrder\(equipamento\)/, "O cadastro online mantém o envio direto quando existe confirmação.");
assert.match(registrationSource, /usedDirectOnlineRegistration/, "O fallback deve ser restrito à falha do caminho direto online.");
assert.match(registrationSource, /await window\.saveStateAndConfirmCloud\(\{[\s\S]*?requiredOrderId: String\(os\?\.id \|\| osId\)/, "Falha do envio direto precisa entrar na fila durável com a OS correta.");
assert.match(registrationSource, /queued\?\.queuedLocally === true/, "A UI só pode anunciar fila pendente após ACK durável do shell.");
assert.match(registrationSource, /O cadastro continua apenas como cópia local/, "Sem ACK, a UI deve avisar que só existe cópia local.");
assert.match(registrationSource, /await window\.saveStateAndConfirmCloud\(\)/, "O cadastro offline continua usando a fila local durável.");
assert.match(registrationSource, /window\.persistDbsControlLocalStateOnly\?\.\(\)/, "A cópia local deve ser preservada antes da operação remota.");
assert.match(html, /window\.markDbsControlEquipmentRegistrationCommitted = function/,"O formulário deve atualizar a base local sem recarregar a tela.");
assert.match(html, /existingVersion > incomingVersion/, "Um ACK atrasado não pode regredir a versão nem o vínculo de uma OS já sincronizada.");
assert.match(html, /message\.workOrder\?\.id/, "O ACK direto precisa transportar a OS canônica que foi confirmada.");
assert.match(html, /const effectiveVersion = Math\.max[\s\S]*?baseOrder\.version = effectiveVersion[\s\S]*?order\.version = effectiveVersion/, "O ACK deve avançar a versão local da OS sem regredir uma versão mais nova.");
assert.match(html, /canonicalVersion >= currentBaseVersion/, "Um ACK antigo não deve sobrescrever a base local mais recente.");
assert.match(registrationSource, /window\.markDbsControlEquipmentRegistrationCommitted\?\.\(equipamento, os, result\.orderVersion, result\.workOrder\)/, "O ACK direto deve consolidar equipamento, vínculo, versão e estado canônico da OS na base local.");
assert.match(registrationSource, /container\.appendChild\(wrapper\)/, "O botão + deve inserir outro formulário independente.");
assert.match(registrationSource, /async function cadastrarEquipamentoNaOS\(osId, formId = '1'\)/, "Cada formulário precisa salvar por seu próprio identificador.");
assert.match(registrationSource, /os\.equipamentosIds = linkedIds/, "A lista deve usar o nome de campo consumido pelo servidor.");
assert.match(registrationSource, /form\.dataset\.saved = 'true'/, "Um formulário confirmado não pode ser enviado novamente.");
assert.match(registrationSource, /window\.crypto\?\.randomUUID/, "O cadastro deve usar UUID válido, sem fallback incompatível.");
assert.match(registrationSource, /__dbs_control_sync_state === 'pending'/, "Retentativas devem reutilizar o mesmo equipamento pendente.");
assert.doesNotMatch(registrationSource, /saveState\(\);/, "O cadastro não pode declarar sucesso com salvamento fire-and-forget.");
assert.match(html, /equipmentLabel\)\}/, "O cartão da OS deve exibir todos os equipamentos vinculados.");
assert.ok(html.includes("employee-os-search"), "O colaborador precisa localizar sua OS sem percorrer todos os cartões.");
assert.ok(html.includes("data-employee-search"), "Cada OS deve indexar cliente, protocolo, TAG, modelo e ambiente.");
assert.ok(html.includes("window.filtrarAtendimentosColaborador"), "A busca do colaborador deve filtrar a lista sem reconstruir a tela durante a digitação.");
assert.ok(html.includes("e.ambiente, e.environment, e.localizacao, e.setor, e.local"), "A busca da OS deve considerar ambiente/sala dos equipamentos vinculados.");
assert.ok(route.includes("20261216-mobile-equipment-search-1"), "O iframe do colaborador deve invalidar o cache para a pesquisa e rolagem mobile corrigidas.");
assert.match(html, /employee-equipment-environments/, "O cartão do mecânico precisa mostrar uma área própria para os ambientes dos equipamentos.");
assert.match(html, /employee-environment-badge/, "O ambiente deve aparecer em destaque visual no cartão do mecânico.");
assert.match(html, /employee-equipment-environment-field/, "O campo ambiente também precisa ficar destacado no cadastro feito pelo mecânico.");
assert.match(html, /environmentList\.innerHTML = rows\.map/, "O ambiente deve ser atualizado no cartão logo após o cadastro confirmado.");
assert.match(html, /escHtml\(environment\)/, "O texto do ambiente precisa ser escapado antes de entrar no cartão.");
assert.match(route, /20261216-equipment-environment-visibility-1/, "O iframe deve invalidar o cache para exibir ambientes no cartão do mecânico.");
assert.equal(pkg.scripts["test:dbs-employee-equipment-registration"], "node scripts/test-dbs-control-employee-equipment-registration.cjs");
assert.match(pkg.scripts.prebuild, /test-dbs-control-employee-equipment-registration\.cjs/);

const functionCode = registrationSource + "\nthis.adicionarFormularioEquipamentoNaOS = adicionarFormularioEquipamentoNaOS;\nthis.cadastrarEquipamentoNaOS = cadastrarEquipamentoNaOS;";
function createHarness({ saveCloud, registerEquipment, online = true, commitEquipment }) {
  const CLIENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const ORDER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const EXISTING_EQUIPMENT_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const NEW_EQUIPMENT_IDS = [
    "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    "ffffffff-ffff-4fff-8fff-ffffffffffff",
  ];
  const summary = { textContent: "Equipamento anterior" };
  const environments = { innerHTML: "" };
  const equipmentCard = { querySelector: selector => selector === "b" ? summary : selector === ".employee-equipment-environments" ? environments : null };
  const article = { querySelector: selector => selector === ".employee-grid > div:nth-child(3)" ? equipmentCard : summary };
  const elements = new Map();
  const makeElement = tagName => ({
    tagName,
    id: "",
    type: "",
    maxLength: 0,
    placeholder: "",
    value: "",
    textContent: "",
    className: "",
    style: {},
    dataset: {},
    disabled: false,
    children: [],
    listeners: {},
    appendChild(child) { this.children.push(child); return child; },
    setAttribute(key,value) { this[key] = value; },
    addEventListener(name,callback) { this.listeners[name] = callback; },
    closest() { return article; },
    querySelectorAll(selector) {
      const found=[];
      const walk=node=>{
        for(const child of node.children||[]) {
          if(selector==="input" && child.tagName==="input") found.push(child);
          walk(child);
        }
      };
      walk(this);
      return found;
    },
  });
  const registerTree=node=>{
    if(node?.id)elements.set(node.id,node);
    for(const child of node?.children||[])registerTree(child);
  };
  const fields = {
    tipo: { value: "Split Hi-Wall", tagName: "input" },
    modelo: { value: "Modelo X", tagName: "input" },
    gas: { value: "R-410A", tagName: "input" },
    btu: { value: "12.000 BTU/h", tagName: "input" },
    ambiente: { value: "Sala técnica", tagName: "input" },
    marca: { value: "Fabricante", tagName: "input" },
    serie: { value: "SERIE-001", tagName: "input" },
    tag: { value: "", tagName: "input" },
  };
  const form1 = makeElement("div");
  form1.id = "pwa-eq-form-" + ORDER_ID + "-1";
  form1.dataset.saved = "false";
  form1.querySelectorAll = () => Object.values(fields);
  const feedback1 = makeElement("div");
  feedback1.id = "pwa-eq-feedback-" + ORDER_ID + "-1";
  const button1 = makeElement("button");
  button1.id = "pwa-eq-save-" + ORDER_ID + "-1";
  button1.textContent = "Salvar equipamento e vincular à OS";
  button1.dataset = {};
  const formContainer = makeElement("div");
  formContainer.id = "pwa-eq-forms-" + ORDER_ID;
  formContainer.dataset.nextFormId = "1";
  formContainer.appendChild = child => {
    formContainer.children.push(child);
    registerTree(child);
    return child;
  };
  const addButton=makeElement("button");
  addButton.id="pwa-eq-add-"+ORDER_ID;
  const summaryFeedback={textContent:"",style:{},closest:()=>article};
  elements.set(form1.id,form1);
  elements.set(feedback1.id,feedback1);
  elements.set(button1.id,button1);
  elements.set(formContainer.id,formContainer);
  elements.set(addButton.id,addButton);
  for(const [key,value] of Object.entries(fields)) {
    const input=makeElement("input");
    Object.assign(input,value);
    input.id="pwa-eq-"+key+"-"+ORDER_ID+"-1";
    fields[key]=input;
    elements.set(input.id,input);
  }

  const order = {
    id: ORDER_ID,
    clienteId: CLIENT_ID,
    equipamentoId: EXISTING_EQUIPMENT_ID,
    equipamentosIds: [EXISTING_EQUIPMENT_ID],
    status: "Em atendimento",
  };
  const state = {
    clientes: [{ id: CLIENT_ID, nome: "Cliente da OS" }],
    ordens: [order],
    equipamentos: [{
      id: EXISTING_EQUIPMENT_ID,
      clienteId: CLIENT_ID,
      tag: "TAG-ANTIGA",
      tipo: "Chiller",
      ambiente: "Recepção",
    }],
  };
  let createIdCalls = 0;
  const context = {
    navigator: { onLine: online },
    ERP_STATE: state,
    document: {
      getElementById: id => elements.get(id) || null,
      createElement: tagName => makeElement(tagName),
      createTextNode: text => ({ tagName:"#text",textContent:String(text),children:[] }),
    },
    window: {
      crypto: { randomUUID: () => NEW_EQUIPMENT_IDS[createIdCalls++] || "99999999-9999-4999-8999-999999999999" },
      saveStateAndConfirmCloud: (...args) => saveCloud(...args),
      registerDbsControlEquipmentOnWorkOrder: (...args) => registerEquipment(...args),
      markDbsControlEquipmentRegistrationCommitted: (...args) => commitEquipment?.(...args),
      persistDbsControlLocalStateOnly() {},
    },
    isOSConcluida: os => /^(concluida|concluido|finalizada|finalizado)$/i.test(String(os?.status || "")),
    escHtml: value => String(value ?? "").replace(/[&<>"']/g, character => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[character])),
    console: { error() {} },
    Date,
    Set,
    Map,
    String,
    Array,
    Object,
    Promise,
  };
  vm.runInNewContext(functionCode, context, { timeout: 2000 });
  return {
    context,state,order,feedback:feedback1,button:button1,summary,environments,fields,
    elements,formContainer,
    ids:{CLIENT_ID,ORDER_ID,EXISTING_EQUIPMENT_ID,NEW_EQUIPMENT_IDS},
    getCreateIdCalls:()=>createIdCalls,
    registerTree,
  };
}

// Equipment->OS recovery is allowed only through one explicit relationship in
// the same delta; client/technician similarity is intentionally insufficient.
const resolverStart = functions.indexOf("function resolveDbsControlCollaboratorEquipmentOrderId(");
const resolverEnd = functions.indexOf("\nasync function persistDbsControlCollaboratorEquipmentCreates(", resolverStart);
assert.ok(resolverStart >= 0 && resolverEnd > resolverStart, "O resolvedor seguro de OS de equipamento deve existir no backend.");
const resolverSource = functions.slice(resolverStart, resolverEnd)
  .replace(/record: Record<string, any>,\s*orderRows: any\[\],\s*legacyMap: Map<string, string>/, "record, orderRows, legacyMap")
  .replace(/\(value: unknown\)/g, "(value)")
  .replace(/new Set<string>\(/g, "new Set(")
  .replace(/\): string \| null \{/, ") {");
const resolverContext = { Map, Set, String, Array };
vm.runInNewContext(resolverSource + "\nthis.resolve = resolveDbsControlCollaboratorEquipmentOrderId;", resolverContext, { timeout: 2000 });
const equipmentUuid = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const orderUuid = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const otherOrderUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
assert.equal(resolverContext.resolve({ id: equipmentUuid }, [
  { id: orderUuid, equipamentosIds: [equipmentUuid] },
], new Map()), orderUuid, "Uma única OS que lista o UUID do equipamento deve recuperar a origem.");
assert.equal(resolverContext.resolve({ id: equipmentUuid }, [
  { id: orderUuid, equipamentoIds: [equipmentUuid] },
  { id: orderUuid, equipamentoId: equipmentUuid },
], new Map()), orderUuid, "Aliases repetidos da mesma OS não podem criar falsa ambiguidade.");
assert.equal(resolverContext.resolve({ id: equipmentUuid }, [
  { id: orderUuid, equipamentosIds: [equipmentUuid] },
  { id: otherOrderUuid, equipamentoIds: [equipmentUuid] },
], new Map()), null, "Duas OS diferentes associadas ao mesmo equipamento devem continuar bloqueadas.");
assert.equal(resolverContext.resolve({ id: equipmentUuid }, [], new Map()), null, "Sem relação explícita, a origem não pode ser inventada.");
assert.equal(resolverContext.resolve({ id: equipmentUuid, ordemServicoId: "OS-LEGADA-1" }, [
  { id: orderUuid, equipamentosIds: [equipmentUuid] },
], new Map([["OS-LEGADA-1", orderUuid]])), orderUuid, "Uma OS legada só pode ser resolvida por mapeamento canônico existente.");
assert.equal(resolverContext.resolve({ id: equipmentUuid }, [
  { id: "OS-LEGADA-2", equipamentosIds: [equipmentUuid] },
], new Map([["OS-LEGADA-2", orderUuid]])), orderUuid, "A relação explícita com OS legada só vale quando o mapa já resolve seu ID canônico.");
assert.match(functions, /changes\.ordens \?\? \[\],[\s\S]*?workOrderLegacyMap/, "O backend deve receber o mesmo delta de OS e seu mapa legado.");
assert.match(route, /recoverableEquipmentOsRequiredFailure[\s\S]*?hasUnambiguousDbsEquipmentOsReference\(command\.changes\)/,
  "Somente OS_REQUIRED com vínculo único no mesmo delta pode sair de erro terminal.");

const recoveryStart = route.indexOf("const hasUnambiguousDbsEquipmentOsReference =");
const recoveryEnd = route.indexOf("\n    const hydrateLocalSyncQueue", recoveryStart);
assert.ok(recoveryStart >= 0 && recoveryEnd > recoveryStart, "A fila precisa ter um gate explícito de recuperação.");
const recoverySource = route.slice(recoveryStart, recoveryEnd)
  .replace(/\(changes: Record<string, any>\)/, "(changes)")
  .replace(/\(equipment: any\)/g, "(equipment)")
  .replace(/\(value: unknown\)/g, "(value)")
  .replace(/new Set<string>\(/g, "new Set(");
const recoveryContext = { Set, String, Array };
vm.runInNewContext(recoverySource + "\nthis.check = hasUnambiguousDbsEquipmentOsReference;", recoveryContext, { timeout: 2000 });
assert.equal(recoveryContext.check({ equipamentos: [{ id: equipmentUuid }], ordens: [{ id: orderUuid, equipamentosIds: [equipmentUuid] }] }), true,
  "A fila deve poder recuperar a alteração quando a mesma OS UUID lista o equipamento.");
assert.equal(recoveryContext.check({ equipamentos: [{ id: equipmentUuid }], ordens: [{ id: orderUuid, equipamentosIds: [equipmentUuid] }, { id: otherOrderUuid, equipamentosIds: [equipmentUuid] }] }), false,
  "A fila não pode auto-recuperar quando há duas OS candidatas.");
assert.equal(recoveryContext.check({ equipamentos: [{ id: equipmentUuid }], ordens: [] }), false,
  "A fila não pode auto-recuperar sem o delta explícito da OS.");
assert.equal(recoveryContext.check({ equipamentos: [{ id: equipmentUuid }], ordens: [{ id: "OS-LEGADA-1", equipamentosIds: [equipmentUuid] }] }), false,
  "A fila não deve auto-reprocessar OS legada não canônica sem uma resolução validada.");

(async () => {
  // A mesma OS aceita diversos equipamentos, cada um com formulário e UUID próprios.
  let saveCalls = 0;
  let directCalls = 0;
  let baselineCommits = 0;
  const success = createHarness({
    saveCloud: async () => { saveCalls += 1; return { ok: true }; },
    registerEquipment: async record => {
      directCalls += 1;
      return { ok: true, linked: true, equipmentId: record.id, workOrderId: record.ordemServicoId, orderVersion: directCalls + 1, workOrder: { id: record.ordemServicoId, version: directCalls + 1 } };
    },
    commitEquipment: (_equipment, order, version, canonicalOrder) => {
      baselineCommits += 1;
      order.version = version;
      assert.equal(canonicalOrder.id, success.ids.ORDER_ID);
    },
  });
  await success.context.cadastrarEquipamentoNaOS(success.ids.ORDER_ID, "1");
  assert.equal(directCalls, 1, "O cadastro online deve chamar diretamente o endpoint de equipamento.");
  assert.equal(saveCalls, 0, "O cadastro online não deve disputar a fila de autosave das OS.");
  assert.equal(baselineCommits, 1, "O primeiro ACK atualiza a base local sem recarregar a tela.");
  assert.equal(success.order.version, 2, "A OS deve receber a versão canônica para evitar conflito no próximo salvamento.");
  assert.equal(success.state.equipamentos.length, 2, "O primeiro equipamento deve ser criado uma única vez.");
  const firstCreated = success.state.equipamentos.find(item => item.id === success.ids.NEW_EQUIPMENT_IDS[0]);
  assert.ok(firstCreated, "O primeiro novo equipamento deve existir no estado operacional.");
  assert.equal(firstCreated.clienteId, success.ids.CLIENT_ID, "O cliente deve ser o cliente da OS.");
  assert.equal(firstCreated.ordemServicoId, success.ids.ORDER_ID, "A OS de origem deve permanecer registrada.");
  assert.equal(firstCreated.tag, "", "Cadastro sem TAG deve ser aceito.");
  assert.equal(firstCreated.gas, "R-410A", "O gás deve acompanhar o cadastro.");
  assert.deepEqual(Array.from(success.order.equipamentosIds), [success.ids.EXISTING_EQUIPMENT_ID, success.ids.NEW_EQUIPMENT_IDS[0]]);
  assert.equal(success.summary.textContent.includes("Modelo X"), true, "A OS deve mostrar o primeiro equipamento imediatamente.");
  assert.ok(success.environments.innerHTML.includes("Recepção"), "O ambiente do equipamento já vinculado deve continuar visível no cartão do mecânico.");
  assert.ok(success.environments.innerHTML.includes("Sala técnica"), "O ambiente do novo equipamento deve aparecer imediatamente após o cadastro confirmado.");
  assert.equal(firstCreated.__dbs_control_sync_state, undefined, "ACK confirmado deve limpar o marcador pendente.");
  assert.equal(success.elements.get("pwa-eq-form-" + success.ids.ORDER_ID + "-1").dataset.saved, "true");
  assert.equal(success.elements.get("pwa-eq-save-" + success.ids.ORDER_ID + "-1").disabled, true, "O formulário salvo deve ser bloqueado contra reenvio.");
  assert.match(success.feedback.textContent, /base oficial/);

  const secondFormId = success.context.adicionarFormularioEquipamentoNaOS(success.ids.ORDER_ID);
  assert.equal(secondFormId, "2", "O botão + deve criar um segundo formulário.");
  const secondValues = {
    tipo: "Cassete",
    modelo: "Modelo Y",
    gas: "R-32",
    btu: "24.000 BTU/h",
    ambiente: "Salão de vendas",
    marca: "Fabricante B",
    serie: "SERIE-002",
    tag: "TAG-002",
  };
  for (const [key,value] of Object.entries(secondValues)) {
    success.elements.get("pwa-eq-" + key + "-" + success.ids.ORDER_ID + "-2").value = value;
  }
  await success.context.cadastrarEquipamentoNaOS(success.ids.ORDER_ID, secondFormId);
  assert.equal(directCalls, 2, "O segundo equipamento também deve receber confirmação direta da nuvem.");
  assert.equal(baselineCommits, 2, "O segundo ACK também deve consolidar sua alteração local.");
  assert.equal(success.order.version, 3, "O segundo cadastro deve avançar novamente a versão canônica da OS.");
  assert.equal(success.state.equipamentos.length, 3, "Dois equipamentos novos devem existir sem duplicar o anterior.");
  const secondCreated = success.state.equipamentos.find(item => item.id === success.ids.NEW_EQUIPMENT_IDS[1]);
  assert.ok(secondCreated, "O segundo equipamento deve ter UUID independente.");
  assert.equal(secondCreated.clienteId, success.ids.CLIENT_ID, "O segundo equipamento deve herdar o mesmo cliente.");
  assert.equal(secondCreated.ordemServicoId, success.ids.ORDER_ID, "O segundo equipamento deve ficar na mesma OS.");
  assert.equal(secondCreated.modelo, "Modelo Y");
  assert.equal(secondCreated.tag, "TAG-002");
  assert.deepEqual(Array.from(success.order.equipamentosIds), [
    success.ids.EXISTING_EQUIPMENT_ID,
    success.ids.NEW_EQUIPMENT_IDS[0],
    success.ids.NEW_EQUIPMENT_IDS[1],
  ]);
  assert.equal(success.summary.textContent.includes("Modelo X"), true);
  assert.equal(success.summary.textContent.includes("Modelo Y"), true);
  assert.ok(success.environments.innerHTML.includes("Salão de vendas"), "O cartão deve exibir também o ambiente do segundo equipamento.");
  assert.equal(success.elements.get("pwa-eq-form-" + success.ids.ORDER_ID + "-2").dataset.saved, "true");
  // A failed network attempt is preserved and the next click must reuse its UUID.
  let attempt = 0;
  const retryIds = [];
  let retryQueueCalls = 0;
  const retry = createHarness({
    saveCloud: async () => { retryQueueCalls += 1; return { ok: true, queuedLocally: true, pendingCount: 1 }; },
    registerEquipment: async record => {
      attempt += 1;
      retryIds.push(record.id);
      if (attempt === 1) throw new Error("Falha transitória de conexão.");
      return { ok: true, linked: true, equipmentId: record.id, workOrderId: record.ordemServicoId };
    },
  });
  await retry.context.cadastrarEquipamentoNaOS(retry.ids.ORDER_ID, "1");
  assert.equal(retryQueueCalls, 1, "Falha direta online deve persistir a mesma intenção na fila durável.");
  assert.match(retry.feedback.textContent, /fila durável/, "A interface deve diferenciar fila durável de snapshot local.");
  assert.equal(retry.state.equipamentos.length, 2, "A falha de rede não deve descartar o rascunho local.");
  const pendingId = retry.state.equipamentos[1].id;
  assert.equal(retry.state.equipamentos[1].__dbs_control_sync_state, "pending");
  await retry.context.cadastrarEquipamentoNaOS(retry.ids.ORDER_ID, "1");
  assert.equal(attempt, 2);
  assert.equal(retryIds[0], retryIds[1], "A retentativa precisa reutilizar o mesmo UUID no endpoint direto.");
  assert.equal(retry.state.equipamentos.length, 2, "A retentativa não deve duplicar o equipamento.");
  assert.equal(retry.state.equipamentos[1].id, pendingId, "A retentativa deve manter o mesmo UUID idempotente.");
  assert.equal(retry.state.equipamentos[1].__dbs_control_sync_state, undefined);


  // Sem conexão, preservar a intenção usando a fila durável existente; não
  // chamar o endpoint online nem afirmar que a nuvem já confirmou o cadastro.
  let offlineDirectCalls = 0;
  const offline = createHarness({
    online: false,
    saveCloud: async () => ({ ok: true, queuedLocally: true }),
    registerEquipment: async () => { offlineDirectCalls += 1; throw new Error("Não deveria chamar o endpoint offline."); },
  });
  await offline.context.cadastrarEquipamentoNaOS(offline.ids.ORDER_ID, "1");
  assert.equal(offlineDirectCalls, 0, "A sessão offline deve usar somente a fila local durável.");
  assert.equal(offline.state.equipamentos[1].__dbs_control_sync_state, "pending");
  assert.match(offline.feedback.textContent, /fila de sincronização/);

  console.log("DBS CONTROL employee equipment registration: direct online registration, isolated OS sync, multiple devices, automatic client binding, offline durable queue and same-UUID retry passed.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
