const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../public/dbs-control-pdf.js"), "utf8");
const mobileSource = fs.readFileSync(path.join(__dirname, "../public/dbs-control.html"), "utf8");
const mobileShellSource = fs.readFileSync(path.join(__dirname, "../public/dbs-control-shell.html"), "utf8");
const uxSource = fs.readFileSync(path.join(__dirname, "../public/dbs-control-ux.js"), "utf8");
const viewerSource = fs.readFileSync(path.join(__dirname, "../public/dbs-control-os-viewer.js"), "utf8");

function createPdfDocument() {
  let pages = 1;
  let fontSize = 8;
  const calls = [];
  return {
    calls,
    internal: { getNumberOfPages: () => pages },
    setProperties() {}, setFont() {}, setFontSize(value) { fontSize = value; },
    setTextColor() {}, setDrawColor() {}, setLineWidth() {}, setFillColor() {},
    rect() {}, roundedRect() {}, line() {},
    addImage() { calls.push({ type: "image" }); },
    addPage() { pages += 1; }, setPage() {},
    getTextWidth(value) { return String(value ?? "").length * fontSize * 0.16; },
    splitTextToSize(value, width) {
      const raw = String(value ?? "");
      const chars = Math.max(8, Math.floor(width / (fontSize * 0.16)));
      const result = [];
      for (let index = 0; index < raw.length; index += chars) result.push(raw.slice(index, index + chars));
      return result.length ? result : [""];
    },
    text(value) {
      calls.push({ type: "text", value: Array.isArray(value) ? value.join(" ") : String(value) });
    },
    addFileToVFS() {}, addFont() {},
  };
}

class FakeImage {
  constructor() {
    this.width = 640;
    this.height = 480;
    this.naturalWidth = 640;
    this.naturalHeight = 480;
  }
  set src(value) {
    this._src = value;
    if (this.onload) this.onload();
  }
}

const windowObject = {
  location: { search: "" },
  jspdf: { jsPDF: function () { return createPdfDocument(); } },
};
const documentObject = {
  createElement() {
    return {
      width: 0,
      height: 0,
      getContext() { return { drawImage() {} }; },
      toDataURL() { return "data:image/png;base64,ZmFrZQ=="; },
    };
  },
};
const context = vm.createContext({
  window: windowObject,
  document: documentObject,
  Image: FakeImage,
  URLSearchParams,
  fetch: async () => ({ ok: false }),
  btoa: value => Buffer.from(value, "binary").toString("base64"),
  console,
  setTimeout,
  clearTimeout,
  Intl,
  Date,
  Promise,
  Uint8Array,
});

vm.runInContext(source, context, { filename: "dbs-control-pdf.js" });

const baseState = {
  company: { legal_name: "DBS AIR", cnpj: "13352707000109", email: "contato@dbsair.com.br" },
  clientes: [{ id: "client-1", nome: "Cliente de Teste", cpf: "12345678901" }],
  tecnicos: [{ id: "tech-1", nome: "Técnico de Teste", matricula: "M-01", cargo: "Técnico" }],
  equipamentos: [],
  servicos: [],
  ordens: [],
};

async function render(order, extraState = {}) {
  const state = { ...baseState, ...extraState, ordens: [order] };
  const doc = await windowObject.DbsControlPdf.generate(state, order.id);
  return {
    text: doc.calls.filter(call => call.type === "text").map(call => call.value).join("\n"),
    imageCount: doc.calls.filter(call => call.type === "image").length,
    pages: doc.internal.getNumberOfPages(),
  };
}

async function main() {
  const noEquipment = await render({
    id: "os-1", protocolo: "OS-1", clienteId: "client-1", tecnicoId: "tech-1",
    tipo: "Corretiva", status: "Em Atendimento",
  });

  const multipleEquipment = await render({
    id: "os-2", protocolo: "OS-2", clienteId: "client-1", tecnicoId: "tech-1",
    equipamentos: [{ id: "eq-1" }, { id: "eq-2" }], tipo: "Corretiva", status: "Em Atendimento",
  }, {
    equipamentos: [
      { id: "eq-1", tag: "TAG-001", tipo: "Split", modelo: "Modelo A" },
      { id: "eq-2", tag: "TAG-002", tipo: "Cassete", modelo: "Modelo B" },
    ],
  });

  const correctiveWithoutChecklist = await render({
    id: "os-3", protocolo: "OS-3", clienteId: "client-1", tipo: "Corretiva", status: "Concluída",
  });

  const preventiveWithChecklist = await render({
    id: "os-4", protocolo: "OS-4", clienteId: "client-1", tipo: "Preventiva", status: "Concluída",
    checklist: [
      { titulo: "Verificar filtros", concluido: true },
      { titulo: "Verificar drenagem", concluido: true },
    ],
    checklistTecnico: { EVAPORADORA: { "Limpeza de filtro de ar": true } },
    pecasUsadas: [{ id: "P-01", nome: "Filtro", qtd: 2, unidade: "UN" }],
  });

  const withPhotos = await render({
    id: "os-5", protocolo: "OS-5", clienteId: "client-1", tipo: "Corretiva", status: "Concluída",
    fotoAntes: "data:image/png;base64,AAAA",
    fotoDepois: "data:image/png;base64,BBBB",
    assinatura: "data:image/png;base64,CCCC",
    assinaturaTecnico: "data:image/png;base64,DDDD",
  });

  const filenameSampleState = {
    ...baseState,
    ordens: [{ id: "os-321", protocolo: "OS-321", clienteId: "client-1" }]
  };
  assert.equal(windowObject.DbsControlPdf.fileName(filenameSampleState, "os-321"), "OS-321 - Cliente de Teste.pdf",
    "the individual PDF filename must include the OS protocol and linked customer name");
  assert.equal(windowObject.DbsControlPdf.fileName({
    ...baseState,
    clientes: [{ id: "client-2", nome: "Drogaria A/B: Loja * Centro" }],
    ordens: [{ id: "os-322", protocolo: "322", clienteId: "client-2" }]
  }, "os-322"), "OS-322 - Drogaria A B Loja Centro.pdf",
    "customer names must be normalized for filesystem-safe PDF filenames");
  assert.equal(windowObject.DbsControlPdf.fileName({
    ...baseState,
    clientes: [],
    ordens: [{ id: "os-323", protocolo: "OS-323", clienteId: "missing" }]
  }, "os-323"), "OS-323 - Cliente não informado.pdf",
    "missing customer records must retain a clear fallback filename");

  const withoutPhotos = await render({
    id: "os-6", protocolo: "OS-6", clienteId: "client-1", tipo: "Corretiva", status: "Concluída",
  });

  // Problem description and technician execution must survive together in the
  // same PDF; execution must never replace the customer's original report.
  const withProblemAndExecution = await render({
    id: "os-7", protocolo: "OS-7", clienteId: "client-1", tipo: "Corretiva", status: "Em Atendimento",
    desc: "Cliente relata que o equipamento não refrigera e apresenta ruído.",
    diagnostico: "Capacitor de partida com falha.",
    trabalhoExecutado: "Realizada inspeção elétrica e substituição do capacitor.",
  });

  // Older OS records may store the original request in sintoma.
  const legacyProblem = await render({
    id: "os-8", protocolo: "OS-8", clienteId: "client-1", tipo: "Corretiva", status: "Em Atendimento",
    sintoma: "Equipamento desarma após alguns minutos de funcionamento.",
    trabalhoExecutado: "Executada medição de corrente e tensão.",
  });

  const duplicateLegacyReportText = "Cortina de com 120x180x210. Tensão 220w.";
  const duplicateLegacyReport = await render({
    id: "os-9", protocolo: "OS-9", clienteId: "client-1", tipo: "Corretiva", status: "Concluída",
    desc: "Equipamento apresentando vazamento.",
    relatoTecnico: duplicateLegacyReportText,
    diagnostico: duplicateLegacyReportText,
    trabalhoExecutado: duplicateLegacyReportText,
  });

  assert.match(noEquipment.text, /Todos os equipamentos da unidade/);
  assert.match(multipleEquipment.text, /TAG-001/);
  assert.match(multipleEquipment.text, /TAG-002/);
  assert.doesNotMatch(correctiveWithoutChecklist.text, /CHECKLIST TÉCNICO \/ INSPEÇÃO PMOC/);
  assert.match(preventiveWithChecklist.text, /CHECKLIST TÉCNICO \/ INSPEÇÃO PMOC/);
  assert.match(preventiveWithChecklist.text, /CONFORME/);
  assert.match(preventiveWithChecklist.text, /PEÇAS, MATERIAIS E INSUMOS/);
  assert.match(preventiveWithChecklist.text, /DESCRIÇÃO DA PEÇA\/MATERIAL/);
  assert.match(withPhotos.text, /Evidência: Antes do Atendimento/);
  assert.match(withPhotos.text, /Evidência: Após Execução/);
  assert.ok(withPhotos.imageCount >= 5, "logo, duas evidências e as duas assinaturas devem ser renderizados");
  assert.doesNotMatch(withoutPhotos.text, /Evidência: Antes do Atendimento/);
  assert.doesNotMatch(withoutPhotos.text, /Evidência: Após Execução/);
  assert.match(withProblemAndExecution.text, /PROBLEMA RELATADO PELO CLIENTE/);
  assert.match(withProblemAndExecution.text, /Cliente relata que o equipamento não refrigera e apresenta ruído\./);
  assert.match(withProblemAndExecution.text, /Capacitor de partida com falha\./);
  assert.match(withProblemAndExecution.text, /Realizada inspeção elétrica e substituição do capacitor\./);
  assert.match(withProblemAndExecution.text, /RELATÓRIO DO TÉCNICO/);
  assert.doesNotMatch(withProblemAndExecution.text, /DIAGNÓSTICO TÉCNICO|AÇÃO \/ PEÇAS/);
  assert.match(legacyProblem.text, /Equipamento desarma após alguns minutos de funcionamento\./);
  assert.match(legacyProblem.text, /Executada medição de corrente e tensão\./);

  assert.equal((duplicateLegacyReport.text.match(/Cortina de com 120x180x210/g) || []).length, 1,
    "a same-text legacy diagnosis and execution must render only once");
  assert.equal((duplicateLegacyReport.text.match(/Tensão 220w/g) || []).length, 1,
    "the technician's report must not repeat the same text");
  assert.doesNotMatch(duplicateLegacyReport.text, /DIAGNÓSTICO TÉCNICO|AÇÃO \/ PEÇAS/);

  const mobileReportFieldCount = (mobileSource.match(/data-testid="technical-report"/g) || []).length;
  const shellReportFieldCount = (mobileShellSource.match(/id="dbs-mob-relato-\$\{o\.id\}"/g) || []).length;
  assert.equal(mobileReportFieldCount, 1, "mobile login must expose one canonical technical report field");
  assert.equal(shellReportFieldCount, 1, "mobile shell must expose one canonical technical report field");
  assert.match(mobileSource, /window\.DbsControlPdf\.fileName\(ERP_STATE, osId\)/,
    "main individual OS downloads must use the customer-aware filename helper");
  assert.match(mobileShellSource, /window\.DbsControlPdf\.fileName\(ERP_STATE, osId\)/,
    "PWA individual OS downloads must use the customer-aware filename helper");
  assert.match(mobileSource, /folder\.file\(window\.DbsControlPdf\.fileName\(ERP_STATE, osId\)/,
    "ZIP entries must use the same customer-aware PDF filename helper");
  assert.match(mobileShellSource, /folder\.file\(window\.DbsControlPdf\.fileName\(ERP_STATE, osId\)/,
    "PWA ZIP entries must use the same customer-aware PDF filename helper");
  assert.doesNotMatch(mobileSource, /<label class="employee-observation-field">/);
  assert.doesNotMatch(mobileShellSource, /<label class="employee-observation-field">/);
  assert.doesNotMatch(uxSource, /dbs-mob-diag-|dbs-mob-work-/,
    "UX enhancements must not inject duplicate diagnosis/work fields");
  assert.doesNotMatch(viewerSource, /T\('Diagnóstico'|T\('Trabalho executado'/,
    "OS viewer must present one technical report instead of separate diagnosis/work fields");

  console.log("DBS Control PDF: equipment, checklist, parts, photo evidence, one technical report, legacy fallback and mobile UI scenarios passed.");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
