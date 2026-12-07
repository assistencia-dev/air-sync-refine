const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const read = file => fs.readFileSync(file, "utf8");

(async () => {
  const roles = await import("../src/lib/dbs-control-role-guard.mjs");
  const login = await import("../src/lib/login-identifier.mjs");
  const f = read("src/lib/dbs-control.functions.ts");
  const auth = read("src/lib/auth.functions.ts");
  const admin = read("src/lib/admin.functions.ts");
  const loginRoute = read("src/routes/login.tsx");
  const migration = read("supabase/migrations/20261207090000_dbs_auth_login_hardening.sql");
  const server = read("src/server.ts");
  const worker = read("supabase/functions/dbs-control-outbox-worker/index.ts");
  const workflow = read(".github/workflows/validate.yml");

  for (const role of ["SUPER_ADMIN", "ADMIN_OPERACIONAL", "COLABORADOR"]) {
    assert.doesNotThrow(() => roles.assertDbsControlRoleAllowed(role));
  }
  for (const role of ["GESTOR_CONTA", "GESTOR_REGIONAL", "FINANCEIRO_OPERADOR", "CLIENTE_PF", "FINANCEIRO_LEITURA", "UNKNOWN"]) {
    assert.throws(() => roles.assertDbsControlRoleAllowed(role), /Acesso ao DBS CONTROL não autorizado\./);
  }
  assert.equal(roles.isDbsControlAdminRole("SUPER_ADMIN"), true);
  assert.equal(roles.isDbsControlAdminRole("ADMIN_OPERACIONAL"), true);
  assert.equal(roles.isDbsControlAdminRole("COLABORADOR"), false);
  assert.equal(roles.isDbsControlAdminRole("GESTOR_CONTA"), false);
  assert.match(f, /assertDbsControlRoleAllowed\(data\.role_key\)/);
  assert.doesNotMatch(f, /GESTOR_CONTA|GESTOR_REGIONAL/);
  assert.match(f, /const isAdmin = isDbsControlAdminRole\(user\.role_key\)/);
  assert.match(f, /const DBS_INVENTORY_ADMIN_ROLES = \["SUPER_ADMIN", "ADMIN_OPERACIONAL"\]/);
  function exportBlock(name) {
    const start = f.indexOf("export const " + name + " =");
    assert.notEqual(start, -1, "Missing function: " + name);
    const next = f.indexOf("\nexport const ", start + 1);
    return f.slice(start, next < 0 ? f.length : next);
  }
  for (const name of ["getDbsControlCloudState","applyDbsControlDelta","deleteDbsControlWorkOrder","auditDbsControlDatabase","getDbsControlProductivity"]) {
    assert.ok(exportBlock(name).includes("requireDbsControlUser(context)"), name + " must use the role guard");
  }
  assert.ok(exportBlock("getDbsControlCatalogMasterData").includes("requireDbsInventoryAdmin(context)"));
  const inventoryAdminStart = f.indexOf("async function requireDbsInventoryAdmin(");
  const inventoryAdminEnd = f.indexOf("\n}", inventoryAdminStart);
  assert.ok(inventoryAdminStart >= 0 && inventoryAdminEnd > inventoryAdminStart);
  assert.ok(f.slice(inventoryAdminStart, inventoryAdminEnd).includes("requireDbsControlUser(context)"));
  assert.match(f, /user\.role_key !== "FINANCEIRO_OPERADOR"/);

  assert.deepEqual(login.normalizeLoginIdentifier("Operador@EXEMPLO.COM"), {kind:"email",value:"operador@exemplo.com"});
  assert.deepEqual(login.normalizeLoginIdentifier(" Técnico DBS "), {kind:"username",value:"técnico dbs"});
  assert.deepEqual(login.normalizeLoginIdentifier("123.456.789-01"), {kind:"cpf",value:"12345678901"});
  assert.equal(login.normalizeLoginIdentifier("1234567890").kind, "username");
  assert.equal(login.normalizeLoginIdentifier("user%"), null);
  assert.equal(login.normalizeLoginIdentifier("user_name"), null);
  assert.equal(login.normalizeLoginIdentifier("x".repeat(255)), null);
  assert.doesNotMatch(auth,/\.ilike\(/);
  assert.match(auth,/dbs_auth_resolve_login_identity/);
  assert.match(auth,/dbs_auth_consume_login_attempts/);
  assert.match(auth,/p_max_attempts: 10/);
  assert.match(auth,/p_window_seconds: 600/);
  assert.match(auth,/hmacHex\(secret, "ip:"/);
  assert.match(auth,/hmacHex\(secret, "identifier:"/);
  assert.match(auth,/const INVALID_LOGIN_ERROR = "Usuário ou senha inválidos\."/);
  assert.doesNotMatch(auth,/DBSASSISTENCIA123/);
  assert.doesNotMatch(loginRoute,/DBSASSISTENCIA123|dbsassistencia123@dbsair\.internal/);
  assert.ok(auth.includes('password: typeof input?.password === "string" ? input.password : ""'));
  assert.ok(auth.includes("access_token: data.session.access_token"));
  assert.ok(auth.includes("refresh_token: data.session.refresh_token"));
  assert.ok(!auth.includes("return { email:"));
  assert.ok(loginRoute.includes("resolveLogin({ data: { identifier: normalizedIdentifier, password } })"));
  assert.ok(loginRoute.includes("supabase.auth.setSession"));
  assert.match(auth,/if \(found\.status && found\.status !== "ativo"\)[\s\S]{0,160}Acesso suspenso/);
  assert.match(auth,/DBS_SUPER_ADMIN_BOOTSTRAP_USERNAME/);
  assert.match(auth,/listUsers\(\{ page, perPage \}\)/);
  assert.match(admin,/\.range\(offset, offset \+ pageSize - 1\)/);
  assert.equal((admin.match(/const \{ error: auditError \} = await supabaseAdmin\.from\("audit_log"\)\.insert/g)||[]).length,4);
  assert.equal((admin.match(/if \(auditError\) throw new Error/g)||[]).length,4);

  assert.match(migration,/CREATE TABLE IF NOT EXISTS public\.dbs_auth_login_rate_limits/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY/);
  assert.match(migration,/REVOKE ALL ON TABLE public\.dbs_auth_login_rate_limits FROM PUBLIC, anon, authenticated/);
  assert.match(migration,/GRANT SELECT, INSERT, UPDATE ON TABLE public\.dbs_auth_login_rate_limits TO service_role/);
  assert.match(migration,/REVOKE ALL ON FUNCTION public\.dbs_auth_consume_login_attempts[\s\S]*?FROM PUBLIC, anon, authenticated/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.dbs_auth_consume_login_attempts[\s\S]*?TO service_role/);
  assert.match(migration,/lower\(u\.email\) = lower\(p_value\)/);
  assert.match(migration,/lower\(u\.username\) = lower\(p_value\)/);
  assert.match(migration,/p_value ~ '\^\[0-9\]\{11\}\$'/);
  assert.doesNotMatch(migration,/\b(?:DROP|TRUNCATE|DELETE)\b/i);

  for (const header of [
    '"X-Frame-Options": "SAMEORIGIN"',
    '"Content-Security-Policy": "frame-ancestors \'self\'"',
    '"X-Content-Type-Options": "nosniff"',
    '"Referrer-Policy": "strict-origin-when-cross-origin"',
    '"Content-Security-Policy-Report-Only"',
  ]) assert.ok(server.includes(header), "Missing response header: " + header);
  assert.match(worker,/constantTimeTokenMatches\(token, serviceRoleKey\)/);
  assert.doesNotMatch(worker,/function jwtRole|jwtRole\(token\)/);
  assert.match(worker,/verify_jwt(?: setting)? enabled/i);
  assert.match(read("README.md"),/verify_jwt = true/);

  const publicDir = path.join(process.cwd(),"public");
  const files = fs.readdirSync(publicDir).filter(name => /\.(?:html|js)$/i.test(name)).map(name => path.join(publicDir,name));
  const wildcard = /\.postMessage\s*\([\s\S]{0,1200}?,\s*(['"])\*\1\s*\)/;
  for (const file of files) {
    const source = read(file);
    assert.doesNotMatch(source,wildcard,path.basename(file) + " has wildcard postMessage target");
    const remote = source.match(/<script\b[^>]*\bsrc=["']https?:\/\/[^"']+["'][^>]*>/gi) || [];
    for (const tag of remote) assert.match(tag,/\bintegrity=["'][^"']+["']/i,path.basename(file) + " has remote script without SRI");
    if (/addEventListener\s*\(\s*["']message["']/.test(source)) {
      assert.match(source,/event\.origin\s*!==?\s*(?:window\.)?location\.origin|event\.origin\s*!==?\s*window\.location\.origin/,path.basename(file) + " must validate message origin");
      assert.match(source,/event\.source\s*!==?\s*(?:window\.parent|frame\.contentWindow)|event\.source\s*!==?\s*window\.parent/,path.basename(file) + " must validate message source");
    }
  }
  const html = read("public/dbs-control.html");
  for (const page of [html,read("public/dbs-control-shell.html")]) {
    assert.match(page,/\/vendor\/jszip\.min\.js/);
    assert.match(page,/\/vendor\/xlsx\.full\.min\.js/);
  }
  assert.match(html,/DBS_CONTROL_REGISTER_TECHNICIAN/);
  assert.ok(fs.statSync("public/vendor/jszip.min.js").size > 50000);
  assert.ok(fs.statSync("public/vendor/xlsx.full.min.js").size > 500000);
  assert.ok(fs.existsSync("public/vendor/JSZIP-LICENSE.txt"));
  assert.ok(fs.existsSync("public/vendor/SHEETJS-LICENSE.txt"));
  assert.ok(!fs.existsSync("pnpm-lock.yaml"));
  assert.ok(fs.existsSync("public/dbs-control-os-viewer.js"),"Read-only OS viewer must remain present");
  assert.match(workflow,/bun-version: ["']1\.4\.5["']/);
  console.log("Security hardening regression checks passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });
