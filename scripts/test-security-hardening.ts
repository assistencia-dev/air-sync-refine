import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  DBS_CONTROL_ADMIN_ROLES,
  DBS_CONTROL_ALLOWED_ROLES,
  isDbsControlAdminRole,
  isDbsControlRoleAllowed,
} from "../src/lib/dbs-control-role-policy";
import { escapePostgrestLikePattern, INVALID_LOGIN_MESSAGE, parseLoginIdentifier } from "../src/lib/login-security";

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
assert.deepEqual(parseLoginIdentifier("user.suporte@example.com"), { kind: "email", value: "user.suporte@example.com" });
assert.deepEqual(parseLoginIdentifier("12345678901"), { kind: "cpf", value: "12345678901" });
assert.deepEqual(parseLoginIdentifier("123.456.789-01"), { kind: "cpf", value: "12345678901" });
assert.deepEqual(parseLoginIdentifier("ClienteX"), { kind: "username", value: "clientex" });
assert.deepEqual(parseLoginIdentifier("Elias"), { kind: "username", value: "elias" });
assert.deepEqual(parseLoginIdentifier("tecnico_suporte"), { kind: "username", value: "tecnico_suporte" });
assert.equal(escapePostgrestLikePattern("a%b_c\\d"), "a\\%b\\_c\\\\d");
for (const input of ["ab", "with space", "not-an-email@", "a@b", "bad\nname"]) {
  assert.equal(parseLoginIdentifier(input), null, "Invalid login input must be rejected: " + input);
}
assert.equal(parseLoginIdentifier("1234567890")?.kind, "username", "10 dígitos podem ser nome de usuário literal, não CPF");
assert.equal(INVALID_LOGIN_MESSAGE, "Usuário ou senha inválidos.");

const dbsControl = await readFile("src/lib/dbs-control.functions.ts", "utf8");
assert.doesNotMatch(dbsControl, /GESTOR_CONTA|GESTOR_REGIONAL/);
assert.match(dbsControl, /isDbsControlRoleAllowed\(data\.role_key\)/);
assert.match(dbsControl, /const isAdmin = isDbsControlAdminRole\(user\.role_key\)/);
const masterDeltaStart = dbsControl.indexOf("async function persistDbsControlMasterDeltas");
const masterDeltaEnd = dbsControl.indexOf("\nexport const ", masterDeltaStart + 1);
const masterDeltaBlock = dbsControl.slice(masterDeltaStart, masterDeltaEnd === -1 ? undefined : masterDeltaEnd);
assert.match(masterDeltaBlock, /isDbsControlAdminRole\(user\.role_key\)/);
assert.doesNotMatch(masterDeltaBlock, /const isAdmin = user\.role_key\s*!==/);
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
assert.match(auth, /query\.ilike\("email", escapePostgrestLikePattern\(parsed\.value\)\)/);
assert.match(auth, /query\.ilike\("username", escapePostgrestLikePattern\(parsed\.value\)\)/);

assert.match(auth, /if \(lookupError\)[\s\S]*?resolveLoginIdentityFallback/);
assert.ok(auth.includes("auth/v1/token?grant_type=password"));
assert.match(auth, /authResponse\.status === 429/, "Rate limiting must not be reported as an invalid password");
assert.match(auth, /authResponse\.status >= 500/, "Auth outages must not be reported as invalid credentials");
assert.match(auth, /invalid_credentials.*invalid_grant|invalid_grant.*invalid_credentials|invalid login credentials/i);
assert.doesNotMatch(auth, /return\s*\{\s*email\s*:/);
assert.match(auth, /DBS_SUPER_ADMIN_BOOTSTRAP_USERNAME/);
assert.match(auth, /BOOTSTRAP_USERNAME = "DBSASSISTENCIA123"/);
assert.match(auth, /listUsers\(\{\s*page,\s*perPage:\s*1000\s*\}\)/);
assert.ok((auth.match(/throw new Error\(INVALID_LOGIN_MESSAGE\)/g) || []).length >= 2);


assert.match(auth, /dbs_resolve_login_identity/);



assert.ok(auth.indexOf("if (identity.status") > auth.indexOf("if (!identity?.email)"));

const loginPage = await readFile("src/routes/login.tsx", "utf8");
assert.doesNotMatch(loginPage, /DBSASSISTENCIA123|dbsassistencia123@dbsair\.internal/);
const emailBranchStart = loginPage.indexOf('if (normalizedIdentifier.includes("@"))');
const emailBranchEnd = loginPage.indexOf("} else {", emailBranchStart);
assert.ok(emailBranchStart >= 0 && emailBranchEnd > emailBranchStart,
  "E-mail deve ter um caminho de autenticação direto e independente da resolução de usuário/CPF");
assert.match(loginPage.slice(emailBranchStart, emailBranchEnd),
  /supabase\.auth\.signInWithPassword\(\{\s*email:\s*normalizedIdentifier,\s*password,?\s*\}\)/);
const identifierBranch = loginPage.slice(emailBranchEnd);
assert.match(identifierBranch, /resolveLogin\(\{\s*data:\s*\{\s*identifier:\s*normalizedIdentifier,\s*password\s*\}\s*\}\)/,
  "Usuário e CPF devem continuar usando resolução server-side");
assert.match(identifierBranch, /supabase\.auth\.setSession/);

const admin = await readFile("src/lib/admin.functions.ts", "utf8");
assert.ok((admin.match(/console\.error\("\[DBS Air\] Falha ao registrar auditoria/g) || []).length >= 5,
  "Completed administrative actions must log audit failures without returning a false operation failure");
assert.doesNotMatch(admin, /throw new Error\("[^"]*(?:auditoria|auditoria RH)/i);
const server = await readFile("src/server.ts", "utf8");
for (const header of ["X-Frame-Options", "Content-Security-Policy", "Content-Security-Policy-Report-Only", "X-Content-Type-Options", "Referrer-Policy"]) {
  assert.ok(server.includes(header), "Missing HTTP security header: " + header);
}
assert.doesNotMatch(server, /unsafe-inline|unsafe-eval/);

const worker = await readFile("supabase/functions/dbs-control-outbox-worker/index.ts", "utf8");
assert.match(worker, /verify_jwt=true/);
assert.match(worker, /token !== serviceRoleKey/);
assert.doesNotMatch(worker, /function jwtRole/);

const loginMigration = await readFile("supabase/pending-migrations/20261207110000_dbs_login_rate_limit_and_exact_identity.sql", "utf8");
assert.ok(loginMigration.includes("CREATE OR REPLACE FUNCTION public.dbs_resolve_login_identity"));
assert.ok(loginMigration.includes("lower(btrim(coalesce(u.email"));
assert.ok(loginMigration.includes("lower(btrim(coalesce(u.username"));
assert.ok(loginMigration.includes("regexp_replace(coalesce(u.cpf"));
assert.equal(/DROP|TRUNCATE|DELETE FROM/i.test(loginMigration), false);

console.log("Security hardening: DBS Control roles, active RH gate, FieldControl admin boundary, robust exact login fallback, native Supabase Auth rate limiting, non-blocking audit logging, headers and outbox token validation passed.");
