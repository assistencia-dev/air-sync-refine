const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("public/dbs-control-import.js", "utf8");
new vm.Script(source, { filename: "public/dbs-control-import.js" });
const start = source.indexOf("    function client(name){");
const end = source.indexOf("    function esc(v)", start);
assert.ok(start >= 0 && end > start, "Os resolvedores de cliente/equipamento devem existir.");
const helpers = source.slice(source.indexOf("    const norm="), start);
const resolverSource = helpers + source.slice(start, end) + `
this.resolveClient = client;
this.resolveEquipment = equipment;
this.equipmentCandidates = equipmentCandidates;
this.importKey = key;
this.existingKey = recordKey;
this.duplicateImportRows = duplicateImportRows;
`;
const context = {
  ERP_STATE: {
    clientes: [
      { id: "client-a", nome: "Empresa Árvore Ltda", nomeFantasia: "Árvore", cnpj: "12.345.678/0001-90" },
      { id: "client-b", nome: "Empresa Horizonte Ltda", nomeFantasia: "Horizonte", cnpj: "98.765.432/0001-10" },
      { id: "client-c", nome: "Empresa Árvore Ltda", cnpj: "11.111.111/0001-11" },
    ],
    equipamentos: [
      { id: "eq-a", clienteId: "client-a", tag: "COND-01", serie: "SER-A" },
      { id: "eq-b", clienteId: "client-b", tag: "COND-01", serie: "SER-B" },
    ],
  },
};
vm.runInNewContext(resolverSource, context);

assert.equal(context.resolveClient("12345678000190").id, "client-a", "CNPJ sem pontuação deve localizar o cliente.");
assert.equal(context.resolveClient("12.345.678/0001-90").id, "client-a", "CNPJ formatado deve localizar o mesmo cliente.");
assert.equal(context.resolveClient("arvore").id, "client-a", "Nome fantasia deve ser localizado sem acento.");
assert.equal(context.resolveClient("Empresa Árvore Ltda"), null, "Nome empresarial duplicado deve ser tratado como ambíguo.");
assert.equal(context.resolveEquipment({ cliente: "Árvore", tag: "COND-01" }).id, "eq-a", "A TAG deve ser procurada dentro do cliente informado.");
assert.equal(context.resolveEquipment({ cliente: "Horizonte", tag: "COND-01" }).id, "eq-b", "A mesma TAG em outro cliente não pode cruzar vínculos.");
assert.equal(context.resolveEquipment({ cliente: "Árvore", serie: "SER-B" }), null, "Série de outro cliente não pode ser vinculada.");
assert.notEqual(
  context.importKey("equipamentos", { cliente: "Árvore", tag: "COND-01" }),
  context.importKey("equipamentos", { cliente: "Horizonte", tag: "COND-01" }),
  "A chave de importação deve incluir o cliente para evitar colisão entre clientes.",
);
assert.equal(
  context.resolveEquipment({ cliente: "Árvore", tag: "TAG-RENOMEADA", serie: "SER-A" }).id,
  "eq-a",
  "A série exata deve localizar o equipamento existente mesmo quando a TAG da planilha foi alterada.",
);
assert.equal(
  context.resolveEquipment({ cliente: "Árvore", tag: "COND-01", serie: "SER-OUTRA" }).id,
  "eq-a",
  "Uma TAG exata única pode localizar o mesmo equipamento quando a série foi atualizada.",
);
context.ERP_STATE.equipamentos.push({ id: "eq-c", clienteId: "client-a", tag: "COND-03", serie: "SER-C" });
assert.equal(
  context.resolveEquipment({ cliente: "Árvore", tag: "COND-01", serie: "SER-C" }),
  null,
  "TAG e série que apontam para equipamentos diferentes devem ser bloqueadas como ambíguas.",
);
assert.equal(
  context.duplicateImportRows([
    { cliente: "Árvore", tag: "TAG-DUP", serie: "SER-01" },
    { cliente: "Árvore", tag: "TAG-DUP", serie: "SER-02" },
  ], "equipamentos").size,
  1,
  "TAG repetida no mesmo cliente deve ser bloqueada, mesmo com série diferente.",
);
assert.equal(
  context.duplicateImportRows([
    { cliente: "Árvore", tag: "TAG-01", serie: "SER-DUP" },
    { cliente: "Árvore", tag: "TAG-02", serie: "SER-DUP" },
  ], "equipamentos").size,
  1,
  "Série repetida no mesmo cliente deve ser bloqueada, mesmo com TAG diferente.",
);
assert.equal(
  context.existingKey("equipamentos", context.ERP_STATE.equipamentos[0]),
  "client-a|cond-01",
  "A chave de equipamento existente deve incluir o cliente proprietário.",
);
context.ERP_STATE.equipamentos.push({ id: "eq-a-duplicate", clienteId: "client-a", tag: "COND-01", serie: "SER-A2" });
assert.equal(context.equipmentCandidates({ cliente: "Árvore", tag: "COND-01" }).length, 2, "Correspondências múltiplas no mesmo cliente devem ser detectadas.");
assert.equal(context.resolveEquipment({ cliente: "Árvore", tag: "COND-01" }), null, "Correspondências ambíguas não podem ser escolhidas automaticamente.");

assert.match(source, /cliente não encontrado ou ambíguo/);
assert.match(source, /TAG\/série corresponde a mais de um equipamento deste cliente/);
assert.match(source, /const map=new Map\(list\.map\(x=>\[recordKey\(t,x\),x\]\)/);
assert.ok(source.includes("x=t==='equipamentos'?equipment(r):map.get(k)"), "Equipamentos existentes devem ser localizados por TAG ou série antes de inserir.");
assert.match(source, /Nenhum registro existente foi apagado/);
console.log("OK: importação de equipamentos mantém o vínculo por cliente, normaliza CNPJ/nome e bloqueia correspondências ambíguas.");
