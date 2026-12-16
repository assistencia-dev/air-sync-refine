const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "public/dbs-control.html"), "utf8");
const theme = fs.readFileSync(path.join(root, "public/dbs-control-theme.css"), "utf8");
const route = fs.readFileSync(path.join(root, "src/routes/_authenticated/dbs-control.tsx"), "utf8");
const packageJson = fs.readFileSync(path.join(root, "package.json"), "utf8");
const moduleSource = fs.readFileSync(path.join(root, "public/dbs-control-company-groups.js"), "utf8");
const context = { window: {} };
vm.runInNewContext(moduleSource, context, { filename: "dbs-control-company-groups.js" });
const groups = context.window.DbsControlCompanyGroups;

assert.ok(groups && typeof groups.groupForClient === "function", "O módulo de grupos de empresa deve expor a resolução de grupo.");
const drogasmi1 = groups.groupForClient({ id: "client-101", nome: "Drogasmi - Filial 101" });
const drogasmi2 = groups.groupForClient({ id: "client-142", nome: "Drogasmi - Filial 142" });
const ibemec = groups.groupForClient({ id: "client-centro", nome: "Ibemec - Unidade Centro" });
assert.equal(drogasmi1.key, drogasmi2.key, "Filiais com o mesmo nome-base devem compartilhar o mesmo grupo.");
assert.equal(drogasmi1.label, "Drogasmi", "O grupo deve retirar apenas o identificador da filial.");
assert.equal(ibemec.label, "Ibemec", "Unidades devem ser agrupadas sob o nome da empresa.");
assert.notEqual(drogasmi1.key, ibemec.key, "Empresas diferentes nunca podem compartilhar o mesmo grupo.");
assert.equal(groups.groupForClient({ id: "c1", company_group: "Rede Exemplo", nome: "Unidade A" }).key,
  groups.groupForClient({ id: "c2", company_group: "Rede Exemplo", nome: "Unidade B" }).key,
  "Um agrupamento empresarial explícito deve prevalecer sobre o nome da filial.");
assert.notEqual(groups.groupForClient({ id: "loja-a", nome: "Loja A" }).key,
  groups.groupForClient({ id: "loja-b", nome: "Loja B" }).key,
  "Clientes sem identificação explícita de grupo devem permanecer separados.");
assert.equal(groups.groupForClient(null).key, "__sem_empresa__", "OS sem cliente vinculado devem ficar em um grupo separado.");

assert.match(html, /dbs-control-company-groups\.js\?v=20261216-company-groups-1/,
  "A tela deve carregar o resolvedor de grupos antes da lógica inline.");
assert.match(html, /id="os-filter-empresa"/, "A lista de OS deve oferecer filtro Empresa / grupo.");
assert.ok(html.includes('data-company-group="' + String.fromCharCode(36) + '{escDbsControl(companyGroup.key)}"'),
  "Cada linha da tabela deve carregar o grupo da empresa sem alterar o cliente original.");
assert.match(html, /const matchCompany = !companyFilter \|\| companyGroup === String\(companyFilter\)/,
  "O filtro de empresa deve atuar no nível de cada OS.");
assert.match(html, /const matches = matchCompany && matchSearch && matchStatus/,
  "O filtro de empresa deve combinar com os filtros atuais, não substituí-los.");
assert.match(html, /'os-filter-empresa'/, "Limpar filtros deve reiniciar também o filtro de empresa.");
assert.match(html, /<table id="os-table"/, "A tabela original de OS deve continuar presente.");
assert.match(theme, /"search search search search company company status status type type client client"/,
  "O filtro empresarial deve ocupar espaço na grade desktop sem remover outros filtros.");
assert.match(theme, /"company"\s*"status"/,
  "A empresa deve permanecer disponível no layout mobile.");
assert.match(route, /20261216-os-company-group-filter-1/,
  "O iframe deve invalidar o cache para carregar o filtro novo.");
assert.match(packageJson, /test-dbs-control-company-groups\.cjs/,
  "O teste do agrupamento deve executar no prebuild.");

console.log("DBS CONTROL OS: filtro por empresa/grupo, agrupamento de filiais e preservação da lista verificados.");
