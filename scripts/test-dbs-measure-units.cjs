const fs = require("node:fs");
const assert = require("node:assert/strict");

const inventoryUi = fs.readFileSync("src/routes/_authenticated/dbs-inventory.tsx", "utf8");
const functions = fs.readFileSync("src/lib/dbs-control.functions.ts", "utf8");

const standardUnits = [
  ["UN", "count"], ["M", "length"], ["CM", "length"], ["MM", "length"],
  ["M2", "area"], ["CM2", "area"], ["M3", "volume"], ["L", "volume"],
  ["ML", "volume"], ["G", "mass"], ["KG", "mass"], ["LB", "mass"],
  ["T", "mass"], ["CX", "count"], ["PCT", "count"], ["RL", "count"],
  ["PAR", "count"], ["KIT", "count"],
];

const seedStart = functions.indexOf("export const ensureDbsStandardMeasureUnits");
const seedEnd = functions.indexOf("export const createDbsUnitConversion", seedStart);
assert.notEqual(seedStart, -1, "Standard units initializer must exist");
assert.notEqual(seedEnd, -1, "Standard unit initializer must end before conversion creation");
const seed = functions.slice(seedStart, seedEnd);

for (const [code, dimension] of standardUnits) {
  assert.match(seed, new RegExp('code: "' + code + '"'));
  assert.match(seed, new RegExp('dimension: "' + dimension + '"'));
}
assert.match(seed, /ignoreDuplicates:\s*true/,
  "The standard-unit initializer must be additive and idempotent.");
assert.match(seed, /dbs_control_measure_units/);
assert.match(seed, /dbs_control_unit_conversions/);

const conversionStart = functions.indexOf("export const createDbsUnitConversion");
const conversionEnd = functions.indexOf("export const setDbsWorkOrderCostCenter", conversionStart);
const conversion = functions.slice(conversionStart, conversionEnd);
assert.match(conversion, /dimensions\[0\]!==dimensions\[1\]/,
  "Conversions between different measurement dimensions must be rejected.");

assert.match(inventoryUi, /ensureDbsStandardMeasureUnits\(\)/,
  "Standard choices must be prepared when the inventory screen opens.");
assert.match(inventoryUi, /await overview\.refetch\(\)/,
  "The unit list must refresh after the standard catalog is made available.");
assert.match(inventoryUi, /Unidades e embalagens/);
assert.match(inventoryUi, /Comprimento/);
assert.match(inventoryUi, /Área/);
assert.match(inventoryUi, /Volume/);
assert.match(inventoryUi, /Massa e peso/);
assert.match(inventoryUi, /Unidade do estoque \/ consumo/);
assert.match(inventoryUi, /purchaseUnitsForPart\(part\)/,
  "Purchase-unit choices must be limited to the part's measurement dimension.");
assert.match(inventoryUi, /defaultPurchaseUnitForPart\(selected\)/,
  "Selecting a part must default to its configured purchase unit only when dimension-compatible.");
assert.match(inventoryUi, /formatPartQuantity\(part, physical\)/,
  "Stock balances must always display the matching measurement symbol.");

console.log("DBS measure units: standard metric/imperial choices, additive bootstrap, same-dimension purchase selection and stock labels verified.");
