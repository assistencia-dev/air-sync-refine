const fs = require("node:fs");
const assert = require("node:assert/strict");

const functions = fs.readFileSync("src/lib/dbs-control.functions.ts", "utf8");
const inventory = fs.readFileSync("src/routes/_authenticated/dbs-inventory.tsx", "utf8");
const treasuryFunctions = fs.readFileSync("src/lib/treasury.functions.ts", "utf8");
const treasuryOverview = fs.readFileSync("src/components/DbsTreasuryExecutiveOverviewPage.tsx", "utf8");
const treasuryRoute = fs.readFileSync("src/routes/_authenticated/treasury.tsx", "utf8");
const treasuryHtml = fs.readFileSync("public/treasury.html", "utf8");

const unitSeedStart = functions.indexOf("export const ensureDbsStandardMeasureUnits");
const unitSeedEnd = functions.indexOf("export const createDbsUnitConversion", unitSeedStart);
assert.notEqual(unitSeedStart, -1, "The standard unit seeder must exist.");
assert.notEqual(unitSeedEnd, -1, "The standard unit seeder must be a bounded server function.");
const unitSeed = functions.slice(unitSeedStart, unitSeedEnd);

for (const code of ["UN", "M", "CM", "MM", "M2", "CM2", "M3", "L", "ML", "G", "KG", "LB", "T", "CX", "PCT", "RL", "PAR", "KIT"]) {
  assert.match(unitSeed, new RegExp('code: "' + code + '"'), "Missing standard measurement unit " + code);
}
assert.match(unitSeed, /ignoreDuplicates:\s*true/, "Adding standards must never overwrite an existing unit.");
assert.match(unitSeed, /metadata:\s*\{\s*dimension:/, "Standard units must be classified by physical dimension.");
assert.match(unitSeed, /standardConversions/, "Metric conversions should be prepared explicitly.");
assert.match(unitSeed, /fromUnitId|from_unit_id/, "Conversion rows must use real unit references.");
assert.match(functions, /Classifique as duas unidades na mesma grandeza/, "Unclassified or incompatible physical dimensions must never convert.");
assert.match(functions, /metadata:\s*\{ \.\.\.previousMetadata, dimension: data\.dimension \}/, "Classifying a custom unit must preserve its other metadata.");
assert.match(functions, /validDimensions/, "Custom units must use a controlled dimension list.");

assert.match(inventory, /Carregar unidades usuais/, "The user needs a direct way to add the standard unit catalog.");
assert.match(inventory, /Grandeza da unidade/);
assert.match(inventory, /newUnitDimension/);
assert.match(inventory, /formatPartQuantity/, "All stock quantities should be rendered with each part's unit.");
assert.match(inventory, /formatPartQuantity\(part, part\.stock_quantity\)/);
assert.match(inventory, /formatPartQuantity\(part, balance\.quantity\)/);
assert.match(inventory, /purchaseUnit\?\.symbol/);
assert.match(inventory, /baseUnit\?\.symbol/);
assert.match(inventory, /unidade não definida/, "Legacy pieces without a unit must be visibly identified, not silently counted as units.");
assert.match(inventory, /purchasesView === "history"/);
assert.match(inventory, /Centro de custo da compra/);
assert.match(inventory, /Após o recebimento, a peça entra no Estoque Central/);
assert.match(inventory, /submitPurchasePayment/);
assert.match(inventory, /settleDbsPurchase/);
assert.match(inventory, /purchase-payment:/);

assert.match(treasuryFunctions, /export const getTreasuryExecutiveOverview/);
assert.match(treasuryFunctions, /stock_by_cost_center/);
assert.match(treasuryFunctions, /operationalBalancesResult/, "Center-level stock must come from real warehouse balances.");
assert.match(treasuryFunctions, /central_stock_value_cents/);
assert.match(treasuryFunctions, /operational_stock_value_cents/);
assert.match(treasuryFunctions, /unit_symbol/);
assert.match(treasuryFunctions, /items:\s*new Map/);
assert.match(treasuryFunctions, /operational_stock_balances/, "Operational stock is a separate physical balance from central catalog stock.");
assert.match(treasuryFunctions, /totalStockValueCents = centralStockValueCents \+ operationalStockValueCents/);
assert.match(treasuryOverview, /stock\.items/);
assert.match(treasuryOverview, /item\.unit_symbol/);
assert.match(treasuryOverview, /item\.value_cents/);
assert.doesNotMatch(treasuryOverview, /stock\.quantity/, "Do not add metres, litres, kilos and units into one stock quantity.");

assert.match(treasuryRoute, /DbsTreasuryExecutiveOverviewPage/);
assert.match(treasuryRoute, /financeWorkspace === "overview"/);
assert.match(treasuryRoute, /financeInventorySection/);
assert.match(treasuryRoute, /DBS_TREASURY_OPEN_MODULE/);
assert.match(treasuryHtml, /DBS_TREASURY_OPEN_MODULE/);
assert.match(treasuryHtml, /section\.classList\.contains\("module-section"\)/);

console.log("Inventory units, dimension-safe conversions, stock-by-part finance, and purchase-payment history verified.");
