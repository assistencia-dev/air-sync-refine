const assert = require("node:assert/strict");
const fs = require("node:fs");

const fieldControl = fs.readFileSync("src/lib/fieldcontrol.functions.ts", "utf8");
const route = fs.readFileSync("src/routes/_authenticated/dbs-control.tsx", "utf8");
const html = fs.readFileSync("public/dbs-control.html", "utf8");
const serviceWorker = fs.readFileSync("public/sw.js", "utf8");

assert.match(fieldControl, /function isOpaqueFieldControlEnvironment/, "Opaque external environment references must be detected.");
assert.match(fieldControl, /function fieldControlEquipmentEnvironment/, "Environment labels must be resolved to readable names.");
assert.match(fieldControl, /environmentNameByLocationId\.set\(locationId, locationName\)/, "FieldControl location IDs must map to their human-readable names.");
assert.match(fieldControl, /fieldControlEquipmentEnvironment\(eq, environmentNameByLocationId\)/, "Normal synchronization must use the resolved location name.");
assert.doesNotMatch(fieldControl, /environment:\s*normalizeText\(eq\.location\?\.id/, "A raw FieldControl location ID must never be saved as the environment label.");

const actionStart = fieldControl.indexOf("export const reconcileFieldControlEquipmentEnvironments");
assert.ok(actionStart >= 0, "A dedicated environment reconciliation action must exist.");
const reconciliation = fieldControl.slice(actionStart);
assert.match(reconciliation, /\.eq\("provider", "fieldcontrol"\)/, "The reconciliation must use the configured FieldControl provider.");
assert.match(reconciliation, /localClientsByDocument/, "Client matching must prefer exact document identity.");
assert.match(reconciliation, /localClientsByName/, "Client fallback must use exact unique names.");
assert.match(reconciliation, /tagMatches\.length === 1/, "Equipment must be matched by a unique exact TAG.");
assert.match(reconciliation, /serialMatches\.length === 1/, "Equipment may be matched by a unique exact serial.");
assert.match(reconciliation, /summary\.ambiguous/, "Ambiguous equipment must be excluded.");
assert.match(reconciliation, /if \(normalizeText\(matched\.environment\) && !isOpaqueFieldControlEnvironment/, "Existing readable environment labels must be preserved.");
assert.match(reconciliation, /\.update\(\{ environment: resolvedEnvironment, updated_at:/, "The apply path must update only the equipment environment field and timestamp.");
assert.doesNotMatch(reconciliation, /\.from\("dbs_control_work_orders"\)/, "The reconciliation must not write to work orders.");
assert.doesNotMatch(reconciliation, /\.from\("dbs_control_work_order_events"\)/, "The reconciliation must not write to work-order history.");

assert.match(route, /reconcileFieldControlEquipmentEnvironments/, "The authenticated route must expose the reconciliation action.");
assert.match(route, /action === "environment_preview" \|\| action === "environment_apply"/, "Preview and apply must be explicit independent actions.");
assert.match(html, /dbs-fc-env-preview-static/, "The UI must offer a preview before updating existing equipment.");
assert.match(html, /dbs-fc-env-apply-static/, "The UI must provide a dedicated apply control.");
assert.match(html, /Prévia concluída\. Nenhum equipamento foi alterado\./, "The preview must clearly report that it writes no equipment data.");
assert.match(html, /function obterAmbienteEquipamento/, "All screens must normalize readable equipment environment aliases.");
assert.match(html, /e\.location\?\.name/, "A linked location name must be recognized as the equipment environment.");
assert.match(html, /e\.room\?\.name/, "A room name must be recognized as the equipment environment.");
assert.match(html, /employee-equipment-environment-item/, "The technician OS must pair each equipment with its own environment.");
assert.match(html, /Ambiente \/ sala/, "The technician must see an explicit room/environment label.");
assert.match(html, /obterAmbienteEquipamento\(e\)/, "Both equipment selectors must use the same environment resolver.");
assert.match(html, /obterAmbienteEquipamento\(item\)/, "The collaborator equipment registration refresh must use the environment resolver.");
assert.match(html, /background:#f8fafc;color:#64748b/, "The equipment selector environment detail must be visually secondary.");
assert.match(route, /20261218-fieldcontrol-environment-display-2/, "The collaborator shell must cache-bust the environment display update.");

assert.match(route, /20261218-fieldcontrol-environments-1/, "The iframe URL must carry a new shell version.");
assert.match(serviceWorker, /cache\.match\(request, \{ ignoreSearch: STATIC_ASSET\.test\(url\.pathname\) \}\)/, "The service worker must respect query-string versions for the technician shell.");

console.log("FieldControl equipment environment reconciliation contracts passed.");
