import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  DBS_CONTROL_ADMIN_ROLES,
  DBS_CONTROL_ALLOWED_ROLES,
  isDbsControlAdminRole,
  isDbsControlRoleAllowed,
} from "../src/lib/dbs-control-role-policy";
import { INVALID_LOGIN_MESSAGE, parseLoginIdentifier } from "../src/lib/login-security";

for (const role of ["SUPER_ADMIN", "ADMIN_OPERACIONAL"]) {
  assert.equal(isDbsControlAdminRole(role), true);
  assert.equal(isDbsControlRoleAllowed(role), true);
}
assert.equal(isDbsControlAdminRole("COLABORADOR"), false);
assert.equal(isDbsControlRoleAllowed("COLABORADOR"), true);
for (const role of ["GESTOR_CONTA", "GESTOR_REGIONAL", "FINANCEIRO_OPERADOR", "CLIENTE_PF"]) {
  assert.equal(isDbsControlAdminRole(role), false);
  assert.equal(isDbsControlRoleAllowed(role), false);
}
assert.deepEqual([...DBS_CONTROL_ADMIN_ROLES], ["SUPER_ADMIN", "ADMIN_OPERACIONAL"]);
assert.deepEqual([...DBS_CONTROL_ALLOWED_ROLES], ["SUPER_ADMIN", "ADMIN_OPERACIONAL", "COLABORADOR"]);

assert.deepEqual(parseLoginIdentifier("USER@EXAMPLE.COM"), { kind: "email", value: "user@example.com" });
assert.deepEqual(parseLoginIdentifier("12345678901"), { kind: "cpf", value: "12345678901" });
assert.deepEqual(parseLoginIdentifier("123.456.789-01"), { kind: "username", value: "123.456.789-01" },
  "A CPF só é reconhecido quando a entrada tem exatamente 11 dígitos sem pontuação");
assert.deepEqual(parseLoginIdentifier("ClienteX"), { kind: "username", value: "clientex" });
for (const input of ["abc%", "abc_", "a%b@example.com", "abc_def@example.com", "ab", "with space"]) {
  assert.equal(parseLoginIdentifier(input), null, "Invalid/wildcard login input must be rejected: " + input);
}
assert.equal(parseLoginIdentifier("1234567890")?.kind, "username", "10 dígitos podem ser nome de usuário literal, não CPF");
assert.equal(INVALID_LOGIN_MESSAGE, "Usuário ou senha inválidos.");

const dbsControl = await readFile("src/lib/dbs-control.functions.ts", "utf8");
assert.doesNotMatch(dbsControl, /GESTOR_CONTA|GESTOR_REGIONAL/);
assert.match(dbsControl, /isDbsControlRoleAllowed\(data\.role_key\)/);
assert.match(dbsControl, /const isAdmin = isDbsControlAdminRole\(user\.role_key\)/);
const masterDeltaStart = dbsControl.indexOf("async function persistDbsControlMasterDeltas");
const masterDeltaEnd = dbsControl.indexOf("\\nasync function ", masterDeltaStart + 1);
const masterDeltaBlock = dbsControl.slice(masterDeltaStart, masterDeltaEnd === -1 ? undefined : masterDeltaEnd);
assert.match(masterDeltaBlock, /isDbsControlAdminRole\\(user\\.role_key\\)/);
assert.doesNotMatch(masterDeltaBlock, /user\\.role_key\\s*!==\\s*"COLABORADOR"/);
const guardStart = dbsControl.indexOf("async function requireDbsControlUser");
const guardEnd = dbsControl.indexOf("\ntype CollaboratorBaseScope", guardStart);
const guard = dbsControl.slice(guardStart, guardEnd);
assert.match(guard, /user\.role_key === "COLABORADOR"/);
assert.match(guard, /getCollaboratorEmployee\(String\(user\.id\)\)/);
assert.match(guard, /Funcionário sem acesso ativo ao DBS CONTROL/);
for (const endpoint of ["getDbsControlCloudState", "applyDbsControlDelta"]) {
  const start = dbsControl.indexOf("export const " + endpoint + " =");
  assert.notEqual(start, -1, endpoint + " endpoint must exist");
  const next = dbsControl.indexOf("\nexport const ", start + 1);
  const block = dbsControl.slice(start, next === -1 ? undefined : next);
  assert.match(block, /requireDbsControlUser\(context\)/, endpoint + " must invoke the shared role guard");
  assert.match(block, /user\.collaboratorEmployee/, endpoint + " must reuse the active RH link resolved by the guard");
}

const fieldControl = await readFile("src/lib/fieldcontrol.functions.ts", "utf8");
assert.match(fieldControl, /isDbsControlAdminRole\(data\.role_key\)/);
assert.doesNotMatch(fieldControl, /GESTOR_CONTA|GESTOR_REGIONAL/);

const auth = await readFile("src/lib/auth.functions.ts", "utf8");
assert.doesNotMatch(auth, /\.ilike\s*\(/);
assert.doesNotMatch(auth, /return\s*\{\s*email\s*:/);
assert.match(auth, /DBS_SUPER_ADMIN_BOOTSTRAP_USERNAME/);
assert.doesNotMatch(auth, /DBSASSISTENCIA123/);
assert.match(auth, /listUsers\(\{\s*page,\s*perPage:\s*1000\s*\}\)/);
assert.ok((auth.match(/throw new Error\(INVALID_LOGIN_MESSAGE\)/g) || []).length >= 2);
assert.match(auth, /dbs_consume_login_attempt/);
assert.match(auth, /DBS_LOGIN_RATE_LIMIT_HASH_SECRET/);
assert.match(auth, /dbs_resolve_login_identity/);
assert.match(auth, /cf-connecting-ip/);
assert.ok(auth.indexOf("if (identity.status") > auth.indexOf("if (!identity?.email)"));

const loginPage = await readFile("src/routes/login.tsx", "utf8");
assert.doesNotMatch(loginPage, /DBSASSISTENCIA123|dbsassistencia123@dbsair\.internal/);
assert.match(loginPage, /resolveLogin\(\{\s*data:\s*\{\s*identifier:\s*normalizedIdentifier,\s*password\s*\}\s*\}\)/);
assert.match(loginPage, /supabase\.auth\.setSession/);

const admin = await readFile("src/lib/admin.functions.ts", "utf8");
for (const action of ["Status atualizado", "Usuário atualizado", "Usuário criado"]) {
  assert.ok(admin.includes(action), "Missing audit failure propagation for " + action);
}
const server = await readFile("src/server.ts", "utf8");
for (const header of ["X-Frame-Options", "Content-Security-Policy", "Content-Security-Policy-Report-Only", "X-Content-Type-Options", "Referrer-Policy"]) {
  assert.ok(server.includes(header), "Missing HTTP security header: " + header);
}
assert.doesNotMatch(server, /unsafe-inline|unsafe-eval/);

const worker = await readFile("supabase/functions/dbs-control-outbox-worker/index.ts", "utf8");
assert.match(worker, /verify_jwt=true/);
assert.match(worker, /token !== serviceRoleKey/);
assert.doesNotMatch(worker, /function jwtRole/);

const loginMigration = await readFile("supabase/migrations/20261207110000_dbs_login_rate_limit_and_exact_identity.sql", "utf8");
assert.match(loginMigration, /ENABLE ROW LEVEL SECURITY/);
assert.match(loginMigration, /FROM PUBLIC, anon, authenticated/);
assert.match(loginMigration, /TO service_role/);
assert.match(loginMigration, /lower\(btrim\(coalesce\(u\.email/);
assert.match(loginMigration, /lower\(btrim\(coalesce\(u\.username/);
assert.match(loginMigration, /regexp_replace\(coalesce\(u\.cpf/);
assert.doesNotMatch(loginMigration, /\b(DROP|TRUNCATE|DELETE FROM)\b/i);

const revisionPolicyMigration = await readFile("supabase/migrations/20261207120000_dbs_control_revisions_admin_role_boundary.sql", "utf8");
assert.match(revisionPolicyMigration, /AS RESTRICTIVE/i);
assert.match(revisionPolicyMigration, /SUPER_ADMIN/);
assert.match(revisionPolicyMigration, /ADMIN_OPERACIONAL/);
assert.doesNotMatch(revisionPolicyMigration, /GESTOR_CONTA|GESTOR_REGIONAL|\b(DROP|TRUNCATE|DELETE FROM)\b/i);

console.log("Security hardening: DBS Control roles, active RH gate, FieldControl admin boundary, exact login, rate limits, generic errors, audit logging, headers, outbox token validation and additive RLS boundary passed.");
