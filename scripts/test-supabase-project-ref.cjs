const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const checker = path.join(__dirname, "check-supabase-project-ref.cjs");
const REF = "gdglototcrehvhkvcqsq";
const URL = "https://" + REF + ".supabase.co";
const KEY = "sb_publishable_test_public_key";

function runFixture(options = {}) {
  const legacy = Boolean(options.legacy);
  const strict = Boolean(options.strict);
  const missingEnv = Boolean(options.missingEnv);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dbs-supabase-ref-"));
  try {
    const write = (relative, content) => {
      const target = path.join(root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    };
    write("supabase/config.toml", 'project_id = "' + REF + '"\n');
    write(
      "src/integrations/supabase/project-config.ts",
      'export const DBS_SUPABASE_URL = "' + URL + '";\n' +
      'export const DBS_SUPABASE_PUBLISHABLE_KEY = "' + KEY + '";\n'
    );
    write("src/integrations/supabase/client.ts", 'import { DBS_SUPABASE_URL, DBS_SUPABASE_PUBLISHABLE_KEY } from "./project-config";\n');
    write("src/integrations/supabase/client.server.ts", 'import { DBS_SUPABASE_URL } from "./project-config";\n');

    if (!missingEnv) {
      const envRef = legacy ? ["vtwzs", "uwxjrryagpjfmty"].join("") : REF;
      const envUrl = "https://" + envRef + ".supabase.co";
      write(".env", [
        "SUPABASE_PROJECT_ID=" + envRef,
        "SUPABASE_PUBLISHABLE_KEY=" + KEY,
        "SUPABASE_URL=" + envUrl,
        "VITE_SUPABASE_PROJECT_ID=" + envRef,
        "VITE_SUPABASE_PUBLISHABLE_KEY=" + KEY,
        "VITE_SUPABASE_URL=" + envUrl,
        ""
      ].join("\n"));
    }

    const args = [checker];
    if (strict) args.push("--strict");
    return spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const valid = runFixture();
assert.equal(valid.status, 0, valid.stderr || valid.stdout);

const legacyWarning = runFixture({ legacy: true });
assert.equal(legacyWarning.status, 0, legacyWarning.stderr || legacyWarning.stdout);
assert.match(legacyWarning.stderr, /Aviso: \.env divergente/);

const legacyStrict = runFixture({ legacy: true, strict: true });
assert.notEqual(legacyStrict.status, 0, "modo --strict deve falhar quando .env aponta para o projeto antigo");
assert.match(legacyStrict.stderr, /SUPABASE_PROJECT_ID/);

const missingStrict = runFixture({ missingEnv: true, strict: true });
assert.notEqual(missingStrict.status, 0, "modo --strict deve exigir o .env versionado");
assert.match(missingStrict.stderr, /Arquivo \.env ausente/);

console.log("[DBS AIR] Teste do modo warning/--strict do Supabase: OK.");
