const fs = require("node:fs");
const assert = require("node:assert/strict");

const migration = fs.readFileSync("supabase/migrations/20261201124349_dbs_purchase_receipt_stock_destination.sql", "utf8");
const functions = fs.readFileSync("src/lib/dbs-control.functions.ts", "utf8");
const inventory = fs.readFileSync("src/routes/_authenticated/dbs-inventory.tsx", "utf8");

assert.match(migration, /dbs_control_receive_purchase_items_with_destination/i);
assert.match(migration, /dbs_control_is_inventory_finance_actor/i);
assert.match(migration, /cost_center_id=v_purchase\.cost_center_id/i);
assert.match(migration, /dbs_control_receive_purchase_items_with_warranties/i);
assert.match(migration, /dbs_control_operational_stock_transfer/i);
assert.match(migration, /md5\(p_idempotency_key/i);
assert.match(migration, /NOTIFY pgrst/i);
assert.match(functions, /destinationStockId\?: string \| null/);
assert.match(functions, /p_destination_stock_id: data\.destinationStockId/);
assert.match(functions, /dbs_control_receive_purchase_items_with_destination/);
assert.match(inventory, /Destino físico do recebimento/);
assert.match(inventory, /purchaseReceiptDestinations/);
assert.match(inventory, /Estoque Central/);
assert.match(inventory, /stock\.cost_center_id/);
assert.match(inventory, /destinationStockId/);
console.log("Purchase receipt stock destination regression checks passed.");
