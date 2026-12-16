const fs = require("node:fs");
const assert = require("node:assert/strict");

const read = (path) => fs.readFileSync(path, "utf8");
const includes = (source, value, message) => assert.ok(source.includes(value), message);
const excludes = (source, value, message) => assert.ok(!source.includes(value), message);

const uploadPolicy = read("src/lib/upload-validation.ts");
const ticketUpload = read("src/lib/attachments.functions.ts");
const benefitUpload = read("src/lib/rh-requests.functions.ts");
const employeePdfUpload = read("src/lib/rh.functions.ts");
const osUpload = read("src/lib/dbs-control.functions.ts");
const ticketPicker = read("src/components/TicketAttachments.tsx");
const benefitPicker = read("src/components/BenefitRequestsPanel.tsx");

includes(uploadPolicy, "hasValidSignature", "Upload policy must inspect file signatures.");
includes(uploadPolicy, "profile.allowedFor.includes(purpose)", "Upload policy must use per-purpose allowlists.");
for (const [source, purpose, label, verifiedMimeField] of [
  [ticketUpload, '"ticket"', "ticket attachment", "verifiedMime"],
  [benefitUpload, '"benefit-request"', "RH benefit attachment", "verifiedMime"],
  [employeePdfUpload, '"employee-pdf"', "employee PDF", "verifiedMime"],
  [osUpload, '"dbs-image"', "DBS Control OS evidence", "verifiedContentType"],
]) {
  includes(source, "validateUploadFile", label + " must validate file content on the server.");
  includes(source, purpose, label + " must use the correct upload policy.");
  includes(source, verifiedMimeField, label + " must store the verified MIME type.");
}
includes(ticketPicker, "accept=", "Ticket picker must advertise the supported types.");
includes(benefitPicker, "accept=", "RH picker must advertise the supported types.");

const rhEmployeeFunctions = read("src/lib/rh.functions.ts");
includes(rhEmployeeFunctions, "RH_EMPLOYEE_REGISTRATION_ALLOWED_FIELDS", "Employee registration must use a server-side field allowlist.");
includes(rhEmployeeFunctions, "sanitizeRhEmployeeRegistrationInput(input.registration_data)", "Employee registration input must be filtered before persistence.");
includes(rhEmployeeFunctions, "Object.prototype.hasOwnProperty.call(input, key)", "Only explicitly allowlisted registration keys may be copied from the request.");
const saveEmployeeStart = rhEmployeeFunctions.indexOf("export const saveRhEmployeeRecord");
const saveEmployeeEnd = rhEmployeeFunctions.indexOf("/**", saveEmployeeStart);
assert.ok(saveEmployeeStart >= 0 && saveEmployeeEnd > saveEmployeeStart, "The employee registry save handler must remain present.");
const saveEmployeeSource = rhEmployeeFunctions.slice(saveEmployeeStart, saveEmployeeEnd);
excludes(saveEmployeeSource, "return { ...input", "Employee registry validation must not spread untrusted top-level fields.");
includes(saveEmployeeSource, "...currentRegistration,\n        ...data.registration_data", "Employee updates must preserve stored legacy metadata while applying only validated request fields.");

const auth = read("src/lib/auth.functions.ts");
const login = read("src/routes/login.tsx");
const middleware = read("src/integrations/supabase/auth-middleware.ts");
const authCheck = auth.indexOf('if (identity.status && identity.status !== "ativo")');
const tokenCheck = auth.indexOf('typeof authPayload?.access_token !== "string"');
assert.ok(tokenCheck >= 0 && authCheck > tokenCheck, "Blocked-account status must be checked only after password authentication.");
includes(auth, "throw new Error(INVALID_LOGIN_MESSAGE);", "Blocked accounts must not receive a distinct public login message.");
includes(login, '.select("role_key,status")', "Login routing must retrieve active profile status.");
includes(login, "await supabase.auth.signOut()", "Inactive sessions must be signed out.");
includes(middleware, '.select("id,status")', "Authenticated server functions must check current account status.");
includes(middleware, 'profile.status !== "ativo"', "Inactive accounts must fail closed centrally.");

const rhDp = read("src/lib/rh.dp.functions.ts");
const rhUi = read("src/components/RhDpTools.tsx");
includes(rhDp, "requireRhMasterDataAdmin", "RH master data must have a stronger permission gate.");
for (const marker of [
  "saveRhDepartment=createServerFn",
  "saveRhPosition=createServerFn",
  "saveRhWorkSchedule=createServerFn",
]) {
  const index = rhDp.indexOf(marker);
  assert.ok(index >= 0, marker + " must remain present.");
  const handler = rhDp.slice(index, rhDp.indexOf("});", index) > 0 ? rhDp.indexOf("});", index) : index + 1000);
  includes(handler, "requireRhMasterDataAdmin(context)", marker + " must use the administrator-only permission gate.");
}
includes(rhDp, 'insert({employee_id:data.employee_id,full_name:data.full_name', "Dependent creation must explicitly whitelist persisted fields.");
excludes(rhDp, "insert({...data,full_name:", "Dependent creation must not spread untrusted fields.");
includes(rhDp, 'insert({employee_id:data.employee_id,start_date:data.start_date', "Vacation requests must explicitly whitelist persisted fields.");
excludes(rhDp, 'insert({...data,status:"solicitada"})', "Vacation requests must not spread untrusted fields.");
includes(rhUi, "canManageMasterData", "RH UI must receive the server-side master-data permission.");

const intake = read("supabase/functions/relationship-public-intake/index.ts");
const dispatch = read("supabase/functions/relationship-dispatch/index.ts");
const pushPolicy = read("supabase/functions/_shared/push-endpoint.ts");
includes(intake, "isAllowedPushEndpoint(subscription.endpoint)", "Public intake must validate push provider destinations.");
includes(intake, '.eq("unsubscribe_token", token)', "Unsubscribe must operate on the exact bearer token row.");
includes(intake, '.is("verified_at", null)', "Email verification must claim the token only once.");
includes(intake, '.eq("contact_id", contactId).eq("channel", "push")', "Push ownership updates must be scoped to the exact contact.");
excludes(intake, 'onConflict: "endpoint"', "Push subscriptions must not be reassigned through endpoint upsert.");
includes(pushPolicy, "ALLOWED_PUSH_HOSTS", "Push endpoint allowlist must be explicit.");
includes(dispatch, "isAllowedPushEndpoint(sub.endpoint)", "Dispatcher must revalidate stored push endpoints before sending.");
const conversation = read("supabase/functions/relationship-public-conversation/index.ts");
includes(conversation, '.eq("contact_id", thread.contact_id)', "Public notification reads must be limited to the token owner's contact.");
includes(conversation, '.eq("conversation_id", thread.id)', "Public messages must be limited to the token owner's conversation.");

const quoteV2 = read("public/dbs-control-orcamentos-v2.js");
const quoteLegacy = read("public/dbs-control-orcamentos.js");
for (const [source, name] of [[quoteV2, "active v2 quote script"], [quoteLegacy, "legacy quote script"]]) {
  includes(source, "function esc(value)", name + " must escape untrusted HTML values.");
  includes(source, "data-quote-action", name + " must use delegated actions rather than dynamic inline handlers.");
  excludes(source, 'onclick="window.quoteStatus', name + " must not generate inline approval handlers.");
  excludes(source, 'onclick="window.quoteToOs', name + " must not generate inline conversion handlers.");
  includes(source, "esc(c.nome", name + " must escape customer names.");
  includes(source, "esc(s.nome", name + " must escape service names.");
  excludes(source, "new Function(", name + " must not construct executable code dynamically.");
  excludes(source, "eval(", name + " must not evaluate dynamic JavaScript.");
}
const quoteFlex = read("public/dbs-control-orcamentos-flex.js");
includes(quoteFlex, "var esc = function", "Flexible quote form must keep its existing HTML escaping helper.");

const guideFunctions = read("src/lib/training-guide.functions.ts");
const guideMigration = read("supabase/migrations/20261210143806_restricted_training_guides_private.sql");
includes(guideFunctions, "restricted_training_guides", "Training guide must load from private server storage.");
includes(guideFunctions, 'profile.status !== "ativo"', "Training guide must reject inactive accounts.");
includes(guideFunctions, 'profile.role_key === "SUPER_ADMIN"', "Training guide must check privileged roles.");
includes(guideMigration.toLowerCase(), "enable row level security", "Training guide table must have RLS enabled.");
includes(guideMigration.toLowerCase(), "from public, anon, authenticated", "Training guide table must revoke public client access.");
includes(guideMigration.toLowerCase(), "to service_role", "Training guide must only grant the privileged server role.");

const attachmentFunctions = read("src/lib/attachments.functions.ts");
includes(attachmentFunctions, "Somente o administrador pode remover um anexo.", "Attachment deletion must describe the attachment, not an OS.");
excludes(attachmentFunctions, "Somente o administrador pode remover uma OS.", "Attachment deletion must not report the wrong resource.");

const triggerAclMigration = read("supabase/migrations/20261216150000_dbs_control_trigger_function_execute_restrictions.sql");
const triggerOnlyDefiners = [
  ["dbs_control_enforce_os_attachment_actor", "trg_dbs_control_os_attachment_actor"],
  ["dbs_control_enforce_os_event_actor", "trg_dbs_control_os_event_actor"],
  ["dbs_control_log_os_attachment", "trg_dbs_control_log_os_attachment"],
  ["dbs_control_protect_work_order_document", "dbs_control_work_order_document_guard"],
  ["dbs_control_validate_quote_cost_center", "trg_dbs_quote_cost_center"],
];
includes(triggerAclMigration, "BEGIN;", "Trigger privilege hardening must run transactionally.");
includes(triggerAclMigration, "COMMIT;", "Trigger privilege hardening must commit atomically.");
includes(triggerAclMigration, "$preflight$", "Trigger hardening must verify the existing trigger/function wiring before changing privileges.");
includes(triggerAclMigration, "$postflight$", "Trigger hardening must verify the effective grants after the change.");
for (const [fn, trigger] of triggerOnlyDefiners) {
  includes(
    triggerAclMigration,
    `REVOKE ALL ON FUNCTION public.${fn}()\n  FROM PUBLIC, anon, authenticated;`,
    `${fn} must not be directly executable by public client roles.`,
  );
  includes(
    triggerAclMigration,
    `GRANT EXECUTE ON FUNCTION public.${fn}()\n  TO service_role;`,
    `${fn} must remain available to the trusted server role.`,
  );
  includes(triggerAclMigration, `tgname = '${trigger}'`, `${fn} must remain attached to its existing trigger.`);
  includes(triggerAclMigration, `COMMENT ON FUNCTION public.${fn}()`, `${fn} must be documented as trigger-only.`);
}
assert.equal(
  [...triggerAclMigration.matchAll(/REVOKE ALL ON FUNCTION public\./g)].length,
  triggerOnlyDefiners.length,
  "The migration must restrict exactly the five identified trigger handlers.",
);
assert.doesNotMatch(triggerAclMigration, /\b(?:CREATE|DROP|ALTER)\s+TRIGGER\b/i,
  "The hardening migration must not recreate, drop or alter any operational trigger.");
assert.doesNotMatch(triggerAclMigration, /\b(?:CREATE\s+OR\s+REPLACE\s+FUNCTION|DROP\s+FUNCTION|ALTER\s+FUNCTION)\b/i,
  "The hardening migration must not change trigger function bodies or ownership.");
assert.doesNotMatch(triggerAclMigration, /\b(?:INSERT\s+INTO|UPDATE\s+[a-z_]+|DELETE\s+FROM|TRUNCATE|DROP\s+(?:TABLE|SCHEMA))\b/i,
  "The hardening migration must not mutate operational records or schemas.");
for (const businessRpc of [
  "dbs_control_approve_quote_and_create_work_order",
  "dbs_control_approve_quote_by_number",
  "dbs_control_assign_gas_cylinder",
  "dbs_control_assign_gas_cylinder_weighted",
  "dbs_control_confirm_quote_installation",
  "dbs_control_consume_car_stock_item",
  "dbs_control_initialize_existing_gas_cylinder_weights",
  "dbs_control_list_my_car_stock",
  "dbs_control_list_my_gas_cylinders",
  "dbs_control_list_work_order_quote_items",
  "dbs_control_refill_gas_cylinder",
  "dbs_control_register_gas_usage",
  "dbs_control_register_gas_usage_weighted",
  "dbs_control_save_quote",
  "dbs_control_transfer_to_car_stock",
]) {
  excludes(triggerAclMigration, businessRpc, `Business RPC ${businessRpc} must keep its existing authenticated access contract.`);
}


const actorIdentityMigration = read("supabase/migrations/20261216170000_dbs_control_actor_identity_mapping.sql");
const actorIdentityFunctions = [
  "dbs_control_assign_gas_cylinder",
  "dbs_control_initialize_existing_gas_cylinder_weights",
  "dbs_control_list_my_car_stock",
  "dbs_control_list_my_gas_cylinders",
  "dbs_control_list_work_order_quote_items",
  "dbs_control_refill_gas_cylinder",
  "dbs_control_consume_car_stock_item",
  "dbs_control_register_gas_usage",
  "dbs_control_transfer_to_car_stock",
  "dbs_control_confirm_quote_installation",
  "dbs_control_register_gas_usage_weighted",
];
includes(actorIdentityMigration, "BEGIN;", "Actor identity migration must run transactionally.");
includes(actorIdentityMigration, "COMMIT;", "Actor identity migration must commit atomically.");
includes(actorIdentityMigration, "$preflight$", "Actor identity migration must validate all target RPCs before replacement.");
includes(actorIdentityMigration, "$postflight$", "Actor identity migration must validate identity mapping after replacement.");
assert.equal(
  [...actorIdentityMigration.matchAll(/CREATE OR REPLACE FUNCTION public\./g)].length,
  actorIdentityFunctions.length,
  "Actor identity migration must replace exactly the eleven audited RPCs.",
);
for (const fn of actorIdentityFunctions) {
  includes(actorIdentityMigration, `CREATE OR REPLACE FUNCTION public.${fn}(`, `${fn} must keep its original RPC name and contract.`);
}
for (const fn of actorIdentityFunctions) {
  const start = actorIdentityMigration.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
  const nextFunction = actorIdentityMigration.indexOf("CREATE OR REPLACE FUNCTION public.", start + 1);
  const postflight = actorIdentityMigration.indexOf("$postflight$", start);
  const endCandidates = [nextFunction, postflight].filter((value) => value >= 0);
  const end = endCandidates.length ? Math.min(...endCandidates) : actorIdentityMigration.length;
  const functionDefinition = actorIdentityMigration.slice(start, end);
  assert.doesNotMatch(
    functionDefinition,
    /dbs_control_is_admin_actor\(v_actor\)|u\.id\s*=\s*v_actor/i,
    `${fn} must not confuse auth.uid() with public.users.id.`,
  );
}
assert.doesNotMatch(
  actorIdentityMigration,
  /\b(?:DROP\s+FUNCTION|DROP\s+TRIGGER|ALTER\s+TABLE|TRUNCATE)\b/i,
  "Actor identity hardening must not drop triggers, tables, or operational data.",
);
includes(actorIdentityMigration, "WHERE auth_id = v_actor AND status = 'ativo'", "Every updated RPC must map the JWT subject to an active internal user.");
assert.match(
  actorIdentityMigration,
  /'work-order-car-stock:'\\s*\\|\\|\\s*v_key,\\s*v_user\\.id,\\s*'posted'/,
  "Treasury ledger actor references must use the internal user ID.",
);
includes(actorIdentityMigration, "confirmed_by, result", "Quote installation audit must retain the confirmer.");
includes(actorIdentityMigration, "v_user.id, v_result", "Quote installation must store the internal user ID.");
includes(actorIdentityMigration, "AND employee_id = v_employee", "Weighted gas replay must validate cylinder ownership before returning stored details.");
includes(actorIdentityMigration, "OR v_existing.employee_id <> v_employee", "Weighted gas replay must not disclose a prior technician's usage record after reassignment.");

console.log("Security hardening static regression checks passed.");
