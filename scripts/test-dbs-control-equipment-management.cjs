const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const html=fs.readFileSync("public/dbs-control.html","utf8");
const backend=fs.readFileSync("src/lib/dbs-control.functions.ts","utf8");
const pkg=JSON.parse(fs.readFileSync("package.json","utf8"));
for(const id of ["eq-filter-loja","eq-filter-marca","eq-filter-modelo","eq-filter-tag","eq-data-instalacao","eq-ambiente","eq-status","eq-gas","eq-observacoes","eq-edit-id","eq-cancel-edit","eq-submit-button"])
  assert.match(html,new RegExp('id="'+id+'"'),"Campo ausente: "+id);
assert.doesNotMatch(html,/id="eq-select-local"/,"O cadastro não deve mais pedir Loja / unidade para cada equipamento.");
assert.doesNotMatch(html,/label for="eq-select-local">Loja \/ unidade/,"A relação operacional com a unidade não deve aparecer no formulário do equipamento.");
assert.ok(html.includes("siteId=String(existing?.siteId??existing?.localId??existing?.site_id??'')"),
  "Editar um equipamento legado deve preservar eventual vínculo de unidade; novos cadastros não recebem esse vínculo.");
assert.ok(html.includes("siteId:siteId||null,localId:siteId||null"),
  "O salvamento deve manter os vínculos antigos sem criar novas associações de unidade.");
const osFormatStart=html.indexOf("        function normalizarBuscaEquipamentoOS(value) {");
const osFormatEnd=html.indexOf("        function renderizarOpcoesEquipamentosOS(query)",osFormatStart);
assert.ok(osFormatStart>=0&&osFormatEnd>osFormatStart,"A formatação de equipamentos para a OS deve existir.");
const osFormatContext={};
vm.runInNewContext(html.slice(osFormatStart,osFormatEnd)+"\\nthis.formatEquipment=formatarEquipamentoOS;",osFormatContext);
const formattedEquipment=osFormatContext.formatEquipment({
  tipo:"Split Hi-Wall",tag:"AC-CAIXA-01",marca:"Midea",modelo:"42ZQVE60M5",
  capacidade:"60.000 BTU/h",ambiente:"Caixa 01",serie:"SERIE-001"
});
assert.equal(formattedEquipment.environment,"Caixa 01","O nome do ambiente deve ficar disponível como campo independente.");
assert.ok(!formattedEquipment.meta.includes("Caixa 01"),"O ambiente não deve ficar perdido no texto técnico combinado.");
assert.ok(formattedEquipment.searchText.includes("caixa 01"),"A pesquisa por ambiente deve continuar funcionando.");
assert.ok((html.match(/item\\.environment \\? '<span class="dbs-equipment-environment"/g)||[]).length>=2,
  "O ambiente deve aparecer destacado nas opções e também no equipamento selecionado para a OS.");
assert.match(html,/\\.dbs-equipment-environment\\{/,"O ambiente precisa de estilo visual próprio e destacado.");
assert.match(html,/function editarEquipamento\(equipmentId\)/);
assert.match(html,/function cancelarEdicaoEquipamento\(\)/);
assert.match(html,/await saveStateAndConfirmCloud\(\)/);
assert.match(html,/Mantém o mesmo UUID até confirmação/);
assert.match(html,/Pendente neste dispositivo/);
const start=html.indexOf("        function normalizarBuscaFiltroEquipamentos(value) {");
const end=html.indexOf("\n        function atualizarFiltroLojaEquipamentos()",start);
assert.ok(start>=0&&end>start);
const context={ERP_STATE:{sites:[{id:"store-a",nome:"Centro",clienteId:"c1"},{id:"store-b",nome:"Norte",clienteId:"c1"}],equipamentos:[
{id:"1",clienteId:"c1",siteId:"store-a",tag:"TAG-01",marca:"Daikin",modelo:"VRV X"},
{id:"2",clienteId:"c1",siteId:"store-b",tag:"TAG-02",marca:"Carrier",modelo:"30XA"},
{id:"3",clienteId:"c1",siteId:null,tag:"TAG-SEM-LOJA",marca:"Daikin",modelo:"Split"}
]}};
vm.runInNewContext(html.slice(start,end)+"\nthis.filter=obterEquipamentosFiltrados;",context);
const ids=f=>Array.from(context.filter(f),x=>x.id);
assert.deepEqual(ids({loja:"store-a"}),["1"]);
assert.deepEqual(ids({marca:"daik"}),["1","3"]);
assert.deepEqual(ids({modelo:"30x"}),["2"]);
assert.deepEqual(ids({tag:"tag-02"}),["2"]);
assert.deepEqual(ids({loja:"__sem_loja__"}),["3"]);
assert.deepEqual(ids({loja:"store-a",marca:"DAIKIN",modelo:"vrv",tag:"01"}),["1"]);
assert.equal(context.ERP_STATE.equipamentos.length,3);
for(const field of ["client_id:clientId","site_id:resolvedSiteId","tag_code:","equipment_type:","brand:","model:","serial_number:","capacity:","environment:","installation_date:","status:equipmentStatus","technical_notes:technicalNotes"])
 assert.ok(backend.replace(/\s/g,"").includes(field.replace(/\s/g,"")),"Backend não mapeia "+field);
assert.ok(backend.includes("const normalizedInstallationDate = normalizeDbsControlEquipmentInstallationDate(installationDateValue);"),
  "O fluxo administrativo deve normalizar a data antes de chamar o PostgREST.");
assert.ok(backend.includes('.select("client_id,installation_date")'),
  "O fluxo administrativo deve ler a data atual do equipamento para preservar o valor persistido.");
assert.ok(backend.includes("installation_date: normalizedInstallationDate ?? existingInstallationDate"),
  "Data vazia deve preservar a data existente e continuar NULL para equipamentos novos.");
assert.ok(backend.includes("const installationDateValue = [equipment?.dataInstalacao, equipment?.installation_date]"),
  "O fluxo administrativo deve aceitar os dois nomes de campo e ignorar strings vazias.");
const dateHelperStart=backend.indexOf("function normalizeDbsControlEquipmentInstallationDate(");
const dateReturn=backend.indexOf("return iso;",dateHelperStart);
const dateHelperEnd=backend.indexOf("}",dateReturn)+1;
assert.ok(dateHelperStart>=0&&dateReturn>dateHelperStart&&dateHelperEnd>dateReturn,"A normalização compartilhada de data deve existir no backend.");
const dateHelperSource=backend.slice(dateHelperStart,dateHelperEnd);
const ts=require("typescript");
const dateHelperJs=ts.transpile(dateHelperSource,{target:ts.ScriptTarget.ES2020});
const dateHelperContext={};
vm.runInNewContext(dateHelperJs,dateHelperContext);
assert.equal(dateHelperContext.normalizeDbsControlEquipmentInstallationDate(""),null,"Data vazia precisa virar NULL, nunca string vazia.");
assert.equal(dateHelperContext.normalizeDbsControlEquipmentInstallationDate("   "),null,"Data composta só por espaços precisa virar NULL.");
assert.equal(dateHelperContext.normalizeDbsControlEquipmentInstallationDate("2026-12-16"),"2026-12-16");
assert.equal(dateHelperContext.normalizeDbsControlEquipmentInstallationDate("16/12/2026"),"2026-12-16");
assert.throws(()=>dateHelperContext.normalizeDbsControlEquipmentInstallationDate("31/02/2026"),/DBS_EQUIPMENT_INVALID_DATE/);
assert.throws(()=>dateHelperContext.normalizeDbsControlEquipmentInstallationDate("data inválida"),/DBS_EQUIPMENT_INVALID_DATE/);
assert.match(backend,/DBS_EQUIPMENT_SITE_CLIENT_MISMATCH/);
assert.match(backend,/DBS_EQUIPMENT_CLIENT_CHANGE_HAS_ORDERS/);
assert.match(backend,/Gás refrigerante:/);
assert.equal(pkg.scripts["test:dbs-control-equipment-management"],"node scripts/test-dbs-control-equipment-management.cjs");
assert.match(pkg.scripts.prebuild,/test-dbs-control-equipment-management\.cjs/);
console.log("DBS CONTROL equipment management: filters, combined search, store-less filter, complete editor, confirmed saves and relational guards passed.");
