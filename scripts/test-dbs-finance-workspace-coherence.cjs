const fs = require("node:fs");
const assert = require("node:assert/strict");

const treasuryRoute = fs.readFileSync("src/routes/_authenticated/treasury.tsx", "utf8");
const materialRequests = fs.readFileSync("src/components/DbsFinanceMaterialRequestsPage.tsx", "utf8");
const executive = fs.readFileSync("src/components/DbsTreasuryExecutiveOverviewPage.tsx", "utf8");
const treasuryFunctions = fs.readFileSync("src/lib/treasury.functions.ts", "utf8");
const treasuryHtml = fs.readFileSync("public/treasury.html", "utf8");

assert.match(treasuryRoute, /Estoque e abastecimento/);
assert.ok(treasuryRoute.includes("/treasury.html?v=20261202-finance-ledger-coherence-1"));
assert.match(treasuryRoute, /Catálogo e estoque/);
assert.match(treasuryRoute, /Abastecimento da operação/);
assert.match(treasuryRoute, /financeInventorySection === "requests"/);
assert.match(treasuryRoute, /<DbsFinanceMaterialRequestsPage \/>/);
assert.doesNotMatch(treasuryRoute, /Solicitações do DBS Control/);
assert.doesNotMatch(treasuryRoute, /financeWorkspace === "requests"/);

assert.match(materialRequests, /Abastecimento da operação/);
assert.match(materialRequests, /SKU correto/);
assert.match(materialRequests, /vincule uma compra/);

assert.match(executive, /Variação líquida de caixa/);
assert.match(executive, /cashNet/);
assert.match(executive, /Resultado por competência/);
assert.match(executive, /stock_valuation_incomplete_count/);
assert.match(executive, /Itens com custo zero ou ausente/);
assert.doesNotMatch(executive, /Resultado operacional/);

assert.match(treasuryFunctions, /stock_valuation_incomplete_count: stockValuationIncompleteCount/);
assert.match(treasuryFunctions, /stockValuationIncompleteCount/);

assert.match(treasuryHtml, /id="ledger-dre-panel"/);
assert.match(treasuryHtml, /id="ledger-cash-net"/);
assert.match(treasuryHtml, /function renderDRE\(\)\s*\{[\s\S]*?renderLedgerDre\(\);/);
assert.doesNotMatch(treasuryHtml, /dre-input-receita|dre-input-impostos|dre-input-custos/);
assert.doesNotMatch(treasuryHtml, /dre-val-ebitda|dre-val-liquido|recBrutaManual|custosDir/);
assert.doesNotMatch(treasuryHtml, /ledger-cash-in|ledger-cash-out/);

console.log("Finance workspace coherence: one Ledger DRE, integrated replenishment, net cash movement and explicit unpriced stock validation verified.");
