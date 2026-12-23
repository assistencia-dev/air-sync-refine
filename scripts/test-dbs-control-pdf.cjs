const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../public/dbs-control-pdf.js"), "utf8");
const mobileSource = fs.readFileSync(path.join(__dirname, "../public/dbs-control.html"), "utf8");
const mobileShellSource = fs.readFileSync(path.join(__dirname, "../public/dbs-control-shell.html"), "utf8");
const uxSource = fs.readFileSync(path.join(__dirname, "../public/dbs-control-ux.js"), "utf8");
const viewerSource = fs.readFileSync(path.join(__dirname, "../public/dbs-control-os-viewer.js"), "utf8");

const backendSource = fs.readFileSync(path.join(__dirname, "../src/lib/dbs-control.functions.ts"), "utf8");
const routeSource = fs.readFileSync(path.join(__dirname, "../src/routes/_authenticated/dbs-control.tsx"), "utf8");
const responsibilityMigration = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20261207163613_dbs_control_technical_responsibility.sql"), "utf8");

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
  atob: value => Buffer.from(value, "base64").toString("binary"),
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
  const normalizedOrder = { ...order };
  const allowMissingSignature = normalizedOrder.__testAllowMissingSignature === true;
  delete normalizedOrder.__testAllowMissingSignature;
  const completed = /conclu/i.test(String(normalizedOrder.status || normalizedOrder.situacao || ""));
  const hasSignatureSource = [
    normalizedOrder.assinatura,
    normalizedOrder.signature_data,
    normalizedOrder.signatureData,
    normalizedOrder.assinatura_url,
    normalizedOrder.signature_url,
  ].some(value => typeof value === "string" && value.trim());
  // Most PDF cases validate layout/content, not signature enforcement. Model
  // their normal completed-order prerequisite with a test-only signature.
  if (completed && !hasSignatureSource && !normalizedOrder.assinaturaStoragePath
    && !normalizedOrder.assinatura_path && !normalizedOrder.signature_path && !allowMissingSignature) {
    normalizedOrder.assinatura = "data:image/png;base64,VEVTVF9TSUdOQVRVUkU=";
  }
  const state = { ...baseState, ...extraState, ordens: [normalizedOrder] };
  const doc = await windowObject.DbsControlPdf.generate(state, normalizedOrder.id);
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

  await assert.rejects(
    () => render({
      id: "os-15", protocolo: "OS-15", clienteId: "client-1", status: "Concluída",
      __testAllowMissingSignature: true,
    }),
    /A OS OS-15 está concluída, mas a assinatura do cliente não pôde ser carregada/,
    "a PDF for a completed order must never be generated without a customer signature",
  );
  await assert.rejects(
    () => render({
      id: "os-16", protocolo: "OS-16", clienteId: "client-1", status: "Concluída",
      assinaturaStoragePath: "os-16/assinatura/original.png",
      assinatura: "data:image/png;base64,U1R BTEU=",
      signature_data: "data:image/png;base64,U1R BTEU=",
    }),
    /A assinatura original da OS OS-16 está registrada, mas o link seguro da imagem não foi carregado/,
    "a PDF must not reuse a stale in-memory signature when a private Storage path is canonical",
  );
  const hydratedPrivateSignature = await render({
    id: "os-17", protocolo: "OS-17", clienteId: "client-1", status: "Concluída",
    assinaturaStoragePath: "os-17/assinatura/original.png",
    assinatura: "https://gdglototcrehvhkvcqsq.supabase.co/storage/v1/object/sign/dbs-control-os/os-17/assinatura/original.png?token=valid",
  });
  assert.ok(hydratedPrivateSignature.imageCount >= 2,
    "a completed order must render the freshly signed private Storage image in its PDF");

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

  const technicalProfile = {
    version: 1,
    responsible_name: "Eng. Mariana Alves",
    professional_title: "Engenheira Mecânica",
    council: "CREA",
    council_state: "RJ",
    registration_number: "2026.123456-D/RJ",
    art_number: "ART-2026-009876",
    art_service_scope: "pmoc",
    art_client_id: "client-1",
    art_site_id: null,
    art_applies_globally: false,
    art_scope_description: "Manutenção preventiva e operação do sistema de climatização do contrato.",
    art_valid_from: "2026-01-01",
    art_valid_until: "2026-12-31",
  };
  const matchingTechnicalOs = await render({
    id: "os-10", protocolo: "OS-10", clienteId: "client-1", tipo: "PMOC preventiva mensal",
    status: "Concluída", data: "2026-11-30",
    checklist: [{ titulo: "Medir pressão", frequencia: "30 dias", execucao: "66 psi", concluido: true }],
  }, { responsabilidadeTecnica: technicalProfile });

  const wrongClientTechnicalOs = await render({
    id: "os-11", protocolo: "OS-11", clienteId: "client-2", tipo: "PMOC preventiva mensal",
    status: "Concluída", data: "2026-11-30",
  }, { responsabilidadeTecnica: technicalProfile });

  const multiArtProfile = {
    ...technicalProfile,
    art_records: [
      {
        number: "ART-CLIENTE-2",
        serviceScope: "pmoc",
        clientId: "client-2",
        scopeDescription: "PMOC exclusivo do cliente dois.",
        validFrom: "2026-01-01",
        validUntil: "2026-12-31",
      },
      {
        number: "ART-CLIENTE-1",
        serviceScope: "pmoc",
        clientId: "client-1",
        scopeDescription: "PMOC exclusivo do cliente um.",
        validFrom: "2026-01-01",
        validUntil: "2026-12-31",
      },
    ],
  };
  const selectedFromMultipleArts = await render({
    id: "os-13", protocolo: "OS-13", clienteId: "client-1", tipo: "PMOC preventiva mensal",
    status: "Concluída", data: "2026-11-30",
  }, { responsabilidadeTecnica: multiArtProfile });

  const outsideValidityTechnicalOs = await render({
    id: "os-12", protocolo: "OS-12", clienteId: "client-1", tipo: "PMOC preventiva mensal",
    status: "Concluída", data: "2027-01-02",
  }, { responsabilidadeTecnica: technicalProfile });

  const serviceInsideValidityClosedLater = await render({
    id: "os-14", protocolo: "OS-14", clienteId: "client-1", tipo: "PMOC preventiva mensal",
    status: "Concluída", data: "2026-11-30", concluidoEm: "2027-01-05T12:00:00Z",
  }, { responsabilidadeTecnica: technicalProfile });

  const noInternalIdentifiers = await render({
    id: "3b321a51-f1b1-40c7-8dcf-e860b8e1a492",
    employeeId: "7c13d30f-5d2f-4ef9-bc4a-e0ced60d9ef7",
    clienteId: "client-1",
    equipamentos: [{ id: "eq-encoded" }],
    tipo: "Corretiva",
    status: "Concluída",
  }, {
    equipamentos: [{
      id: "eq-encoded",
      tag: "M2IzMjFhNTEtZjFiMS00MGM3LThkY2YtZTg2MGI4ZTFhNDky",
      nome: "Piso teto",
      tipo: "Split",
      ambiente: "N2MxM2QzMGYtNWQyZi00ZWY5LWJjNGEtZTBjZWQ2MGQ5ZWY3",
    }],
  });

  assert.match(noEquipment.text, /Todos os equipamentos da unidade/);
  assert.match(multipleEquipment.text, /TAG-001/);
  assert.match(multipleEquipment.text, /TAG-002/);
  assert.doesNotMatch(correctiveWithoutChecklist.text, /MEDIÇÕES E VERIFICAÇÕES TÉCNICAS/);
  assert.match(preventiveWithChecklist.text, /MEDIÇÕES E VERIFICAÇÕES TÉCNICAS/);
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

  assert.match(matchingTechnicalOs.text, /RESPONSABILIDADE TÉCNICA/);
  assert.match(matchingTechnicalOs.text, /Eng\. Mariana Alves/);
  assert.match(matchingTechnicalOs.text, /CREA\/RJ/);
  assert.match(matchingTechnicalOs.text, /ART-2026-009876/);
  assert.match(matchingTechnicalOs.text, /PROCEDIMENTO \/ VERIFICAÇÃO/);
  assert.match(matchingTechnicalOs.text, /30 dias/);
  assert.match(matchingTechnicalOs.text, /66 psi/);
  assert.match(wrongClientTechnicalOs.text, /Eng\. Mariana Alves/);
  assert.doesNotMatch(wrongClientTechnicalOs.text, /ART-2026-009876/,
    "an ART scoped to another client must not be attached to this OS");
  assert.match(selectedFromMultipleArts.text, /ART-CLIENTE-1/,
    "the PDF must choose the ART linked to the order's client from multiple records");
  assert.doesNotMatch(selectedFromMultipleArts.text, /ART-CLIENTE-2/,
    "the PDF must not include another client's ART");
  assert.doesNotMatch(outsideValidityTechnicalOs.text, /ART-2026-009876/,
    "an expired ART must not be attached to the OS");
  assert.match(serviceInsideValidityClosedLater.text, /ART-2026-009876/,
    "the service date, not a later administrative close timestamp, determines ART validity");
  assert.doesNotMatch(noInternalIdentifiers.text, /3b321a51-f1b1-40c7-8dcf-e860b8e1a492/);
  assert.doesNotMatch(noInternalIdentifiers.text, /7c13d30f-5d2f-4ef9-bc4a-e0ced60d9ef7/);
  assert.doesNotMatch(noInternalIdentifiers.text, /M2IzMjFhNTEtZjFiMS00MGM3LThkY2YtZTg2MGI4ZTFhNDky/);
  assert.doesNotMatch(noInternalIdentifiers.text, /N2MxM2QzMGYtNWQyZi00ZWY5LWJjNGEtZTBjZWQ2MGQ5ZWY3/);
  assert.match(noInternalIdentifiers.text, /Piso teto/);
  assert.doesNotMatch(noInternalIdentifiers.text, /UUID DO COLABORADOR|UUID DA OS|MATRÍCULA\/ID/);
  assert.match(source, /const signatureStoragePath = first\(order\.assinaturaStoragePath/);
  assert.match(source, /isSignedPrivateStorageUrl/);
  assert.match(source, /A assinatura original da OS/);
  assert.match(viewerSource, /const sig = signatureStoragePath/);

  const attachmentHydrator = backendSource.slice(
    backendSource.indexOf("async function hydrateStoredAttachmentUrls"),
    backendSource.indexOf("// A realtime burst"),
  );
  assert.match(attachmentHydrator, /const storedSignaturePath = String\([\s\S]*?copy\.assinaturaStoragePath/);
  assert.match(attachmentHydrator, /copy\.assinatura = signature\.signedUrl \?\? null/,
    "a failed or stale attachment must never preserve an old snapshot signature URL");
  assert.match(attachmentHydrator, /copy\.assinaturaUrlUnavailable = !signature\.signedUrl/,
    "the hydration must expose when the original signature image could not be signed");
  assert.match(attachmentHydrator, /attachments\.find\(\(item\) =>[\s\S]*?String\(item\.storage_path \?\? ""\)\.trim\(\) === storedSignaturePath/,
    "the hydrated signature must match the exact canonical OS storage path");

  assert.match(mobileSource, /id="tab-responsabilidade-tecnica"/,
    "a administração deve ter uma tela em português para cadastrar a responsabilidade técnica uma única vez");
  assert.match(mobileSource, /DBS_CONTROL_SAVE_TECHNICAL_RESPONSIBILITY/,
    "o formulário deve enviar o cadastro para a camada autenticada, não apenas para o navegador");
  assert.match(routeSource, /saveDbsControlTechnicalResponsibilityProfile/,
    "a rota autenticada deve mediar o salvamento do cadastro");
  assert.match(backendSource, /if \(!isDbsControlAdminRole\(user\.role_key\)\)/,
    "somente perfis administrativos podem alterar a responsabilidade técnica");
  assert.match(backendSource, /loadDbsControlTechnicalResponsibility\(scope\.scopeKey\)/,
    "o cadastro deve hidratar a base compartilhada para o técnico e o administrador");
  assert.match(backendSource, /artClientIds/,
    "the server must validate that selected ART clients exist and are active");
  assert.match(backendSource, /artSiteIds/,
    "the server must validate that each selected unit belongs to the selected client");
  assert.match(responsibilityMigration, /art_records jsonb NOT NULL DEFAULT '\[\]'::jsonb/);
  assert.match(responsibilityMigration, /jsonb_array_length\(art_records\) <= 50/);
  assert.match(responsibilityMigration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(responsibilityMigration, /REVOKE ALL ON public\.dbs_control_technical_responsibility_profiles FROM PUBLIC, anon, authenticated/);
  assert.match(responsibilityMigration, /GRANT ALL ON public\.dbs_control_technical_responsibility_profiles TO service_role/);
  assert.doesNotMatch(responsibilityMigration, /\b(DROP|TRUNCATE)\b/i,
    "a migração é exclusivamente aditiva e não pode remover dados existentes");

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

  console.log("DBS Control PDF: equipamentos sem UUID, medições, ART por escopo/validade, assinaturas, evidências e interface móvel aprovados.");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
