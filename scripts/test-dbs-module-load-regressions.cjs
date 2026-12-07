const fs = require("node:fs");
const assert = require("node:assert/strict");

const inventory = fs.readFileSync("src/lib/dbs-control.functions.ts", "utf8");
const warranty = fs.readFileSync("src/lib/dbs-warranty.functions.ts", "utf8");
const treasuryRoute = fs.readFileSync("src/routes/_authenticated/treasury.tsx", "utf8");
const treasuryHtml = fs.readFileSync("public/treasury.html", "utf8");
const operationalUi = fs.readFileSync("src/components/DbsOperationalInventoryPage.tsx", "utf8");
const migration = fs.readFileSync("supabase/migrations/20261130123000_dbs_global_parts_catalog_scope_fix.sql", "utf8");

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `Missing source marker: ${start}`);
  const to = end ? source.indexOf(end, from + start.length) : source.length;
  assert.ok(to === -1 || to > from, `Invalid end marker for: ${start}`);
  return source.slice(from, to === -1 ? source.length : to);
}

// dbs_control_parts is intentionally a shared catalog. Only balances,
// reservations, purchases, movements and requests are tenant-scoped.
const operationalOverview = section(
  inventory,
  "export const getDbsOperationalInventoryOverview",
  "export const createDbsSupplier",
);
const operationalPartQueryStart = operationalOverview.indexOf('from("dbs_control_parts")');
assert.notEqual(operationalPartQueryStart, -1);
const operationalPartQuery = operationalOverview.slice(operationalPartQueryStart, operationalOverview.indexOf(".limit(1000)", operationalPartQueryStart));
assert.match(operationalPartQuery, /select\("id,sku,name,description,stock_quantity,reserved_quantity,status,version"\)/);
assert.doesNotMatch(operationalPartQuery, /\.eq\("scope_key"/i);

const materialRequest = section(inventory, "export const createDbsMaterialRequest", "export const ");
const requestPartQueryStart = materialRequest.indexOf('from("dbs_control_parts")');
assert.notEqual(requestPartQueryStart, -1);
const requestPartQuery = materialRequest.slice(requestPartQueryStart, materialRequest.indexOf(".maybeSingle()", requestPartQueryStart));
assert.match(requestPartQuery, /select\("id,name,status"\)\.eq\("id", data\.partId\)/);
assert.doesNotMatch(requestPartQuery, /\.eq\("scope_key"/i);

const warrantyPartQueries = [...warranty.matchAll(/from\("dbs_control_parts"\)([\s\S]{0,320}?)(?:\.limit\(\d+\)|\.maybeSingle\(\))/g)]
  .map((match) => match[0]);
assert.equal(warrantyPartQueries.length, 3, "Expected exactly the warranty overview, policy and supplier-warranty part lookups.");
for (const query of warrantyPartQueries) {
  assert.doesNotMatch(query, /\.eq\("scope_key"/i, "Global parts catalog queries must not filter by scope_key.");
}
assert.match(warrantyPartQueries[0], /select\("id,sku,name,status"\)\.eq\("status", "ativo"\)/);
assert.match(warrantyPartQueries[1], /select\("id,status"\)\.eq\("id", data\.partId\)/);
assert.match(warrantyPartQueries[2], /select\("id,supplier_id,status"\)\.eq\("id", data\.partId\)/);

// Legacy OS protocol labels must never be sent to the UUID foreign key of
// relational attachments. Signed URLs are cached shorter than their expiry.
assert.match(inventory, /orders\.map\(\(order\) => String\(order\?\.id \?\? ""\)\.trim\(\)\)\.filter\(\(id\) => isDbsControlUuid\(id\)\)/);
assert.match(inventory, /DBS_CONTROL_ATTACHMENT_URL_TTL_MS = 50 \* 60 \* 1000/);
assert.match(inventory, /getDbsControlAttachmentSignedUrl\(path\)/);
assert.match(inventory, /dbsControlAttachmentUrlCache = new Map/);

// Treasury must stop showing an endless spinner while still refusing to
// enable writes before the authoritative cloud state has loaded.
assert.match(treasuryRoute, /DBS_TREASURY_READY/);
assert.match(treasuryRoute, /treasuryCloudLoadInFlight/);
assert.match(treasuryRoute, /Promise\.race\([\s\S]*?20_000/);
assert.match(treasuryRoute, /não respondeu à inicialização/);
assert.match(treasuryRoute, /Tentar sincronizar novamente|setIframeReloadKey/);
assert.match(treasuryRoute, /cloudReadyRef\.current = true/);
assert.match(treasuryRoute, /if \(!cloudReadyRef\.current\) throw new Error/);
assert.match(treasuryHtml, /treasuryPost\('DBS_TREASURY_READY'/);

// Reservation from an already-released operational stock is an operational
// action. It must not require the Finance role or expose cost/accounting data.
const reserveHandler = section(
  inventory,
  "export const reserveDbsOperationalStockForWorkOrder",
  "export const ",
);
assert.match(reserveHandler, /requireDbsInventoryAdmin\(context\)/);
assert.match(reserveHandler, /rpc\("dbs_control_operational_stock_reserve"/);
assert.doesNotMatch(reserveHandler, /requireDbsInventoryFinanceAdmin/);
assert.match(operationalUi, /reserveDbsOperationalStockForWorkOrder/);
assert.match(operationalUi, /Peça reservada para a OS/);

const roleGuard = inventory.slice(0, inventory.indexOf("export const reserveDbsOperationalStockForWorkOrder"));
assert.match(roleGuard, /DBS_INVENTORY_ADMIN_ROLES = \["SUPER_ADMIN", "ADMIN_OPERACIONAL"\]/);
assert.doesNotMatch(roleGuard, /GESTOR_CONTA|GESTOR_REGIONAL/);

// Gas-refill fulfillment keeps the Finance approval, receipt, idempotency,
// stock movement and Ledger protections, but resolves the global part by ID.
assert.match(migration, /^--[^\n]*\n--[^\n]*\n--[^\n]*\nBEGIN;/);
assert.match(migration, /WHERE id=v_request\.part_id AND status='ativo'\s+FOR UPDATE;/);
assert.doesNotMatch(migration, /WHERE id=v_request\.part_id AND scope_key=v_scope/);
assert.match(migration, /dbs_control_is_inventory_finance_actor/);
assert.match(migration, /DBS_GAS_REFILL_PURCHASE_NOT_RECEIVED/);
assert.match(migration, /DBS_GAS_REFILL_RECEIPT_LINE_QUANTITY_UNAVAILABLE/);
assert.match(migration, /post_treasury_ledger_entry/);
assert.match(migration, /dbs_control_inventory_movements/);
assert.match(migration, /dbs_control_inventory_outbox/);
assert.match(migration, /REVOKE ALL ON FUNCTION public\.dbs_control_fulfill_gas_refill_request/i);
assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.dbs_control_fulfill_gas_refill_request/i);
assert.equal((migration.match(/\bBEGIN;/g) || []).length, 1);
assert.equal((migration.match(/\bCOMMIT;/g) || []).length, 1);
assert.doesNotMatch(migration, /\b(DROP TABLE|DROP COLUMN|DELETE FROM|TRUNCATE)\b/i);

// OS identification: include protocol, scoped client display name, type and date
// without broadening the caller's already-filtered OS/client set.
assert.match(inventory, /select\("id,protocol,status,type,client_id,assigned_employee_id,created_at,scheduled_at"\)/);
assert.match(inventory, /select\("id,protocol,status,type,client_id,created_by_user_id,created_at,scheduled_at"\)/);
assert.match(inventory, /const workOrderClientIds = \[\.\.\.new Set\(/);
assert.match(inventory, /from\("dbs_control_clients"\)[\s\S]{0,120}select\("id,legal_name,trade_name"\)\.in\("id", workOrderClientIds\)/);
assert.match(inventory, /client_name: workOrderClientNames\.get/);
assert.match(operationalUi, /function workOrderOptionLabel\(order: any\)/);
assert.match(operationalUi, /order\?\.client_name/);
assert.match(operationalUi, /order\?\.scheduled_at/);
assert.match(operationalUi, /selectedUseWorkOrder\.client_name/);
assert.doesNotMatch(operationalUi, /<Send className="h-4 w-4" \/> Solicitar material/,
  "The duplicate standalone material-request tab must be removed.");
assert.match(operationalUi, /Nova solicitação/);
assert.match(operationalUi, /Voltar às solicitações/);

// A material-request shortcut must open the visible Peças tab, not mount
// the request form under the hidden Compras tab.
const controlRoute = fs.readFileSync("src/routes/_authenticated/dbs-control.tsx", "utf8");
const controlUx = fs.readFileSync("public/dbs-control-ux.js", "utf8");
assert.match(controlRoute, /const section: DbsMaterialsSection = drawer === "purchase" \? "purchases" : "parts"/);
const quickPartStart = controlUx.indexOf("function quickPart(workOrderId)");
const quickPartEnd = controlUx.indexOf("function addInlineButtons", quickPartStart);
assert.ok(quickPartStart >= 0 && quickPartEnd > quickPartStart);
const quickPart = controlUx.slice(quickPartStart, quickPartEnd);
assert.match(quickPart, /switchTab\("tab-pecas"/);
assert.doesNotMatch(quickPart, /switchTab\("tab-compras"/);

// Treasury bootstrap is replayable after iframe load, its listener is attached
// before the child message, and only transient/expired-session reads are retried.
assert.match(treasuryRoute, /useLayoutEffect/);
assert.match(treasuryRoute, /onLoad=\{\(\) => \{/);
assert.match(treasuryRoute, /DBS_TREASURY_REQUEST_READY/);
assert.match(treasuryRoute, /getTreasuryCloudStateWithRecovery/);
assert.match(treasuryRoute, /supabase\.auth\.refreshSession\(\)/);
assert.match(treasuryHtml, /msg\.type === "DBS_TREASURY_REQUEST_READY"/);
assert.match(treasuryHtml, /treasuryPost\("DBS_TREASURY_READY",/);

console.log("DBS module load regressions: catalog, attachments, operational OS reservation, client-aware OS selectors, single request flow and replayable Treasury handshake verified.");
