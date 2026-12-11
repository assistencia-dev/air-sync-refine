const fs = require("node:fs");
const path = require("node:path");

const ROOT = process.cwd();
const STRICT = process.argv.includes("--strict");
const OFFICIAL_REF = "gdglototcrehvhkvcqsq";
const OFFICIAL_URL = "https://" + OFFICIAL_REF + ".supabase.co";
const RETIRED_REF = "vtwzsuwxjrryagpjfmty";
const authoritativeFiles = [
  "supabase/config.toml",
  "src/integrations/supabase/project-config.ts",
  "src/integrations/supabase/client.ts",
  "src/integrations/supabase/client.server.ts",
];
const errors = [];

function readRequired(relative) {
  const full = path.join(ROOT, relative);
  if (!fs.existsSync(full)) {
    errors.push("Arquivo obrigatório ausente: " + relative);
    return "";
  }
  return fs.readFileSync(full, "utf8");
}

for (const relative of authoritativeFiles) {
  const content = readRequired(relative);
  if (!content) continue;
  if (content.includes(RETIRED_REF)) errors.push(relative + " ainda referencia o projeto Supabase antigo.");
  if (relative.endsWith("config.toml")) {
    if (!content.includes(OFFICIAL_REF)) errors.push(relative + " não fixa o projeto oficial " + OFFICIAL_REF + ".");
  } else if (relative.endsWith("project-config.ts")) {
    if (!content.includes(OFFICIAL_REF) || !content.includes(OFFICIAL_URL)) {
      errors.push(relative + " não fixa a URL e o identificador do projeto oficial.");
    }
  }
}

const browserClient = fs.existsSync(path.join(ROOT, "src/integrations/supabase/client.ts"))
  ? fs.readFileSync(path.join(ROOT, "src/integrations/supabase/client.ts"), "utf8")
  : "";
const serverClient = fs.existsSync(path.join(ROOT, "src/integrations/supabase/client.server.ts"))
  ? fs.readFileSync(path.join(ROOT, "src/integrations/supabase/client.server.ts"), "utf8")
  : "";

if (!browserClient.includes("DBS_SUPABASE_URL") || !browserClient.includes("DBS_SUPABASE_PUBLISHABLE_KEY") || !browserClient.includes("project-config")) {
  errors.push("O cliente de navegador deve usar a configuração pública canônica versionada.");
}
if (!serverClient.includes("DBS_SUPABASE_URL") || !serverClient.includes("project-config")) {
  errors.push("O cliente SSR deve usar a URL canônica versionada, não uma URL recebida do .env.");
}
if (/import\.meta\.env\.(?:VITE_)?SUPABASE_URL/.test(browserClient + serverClient)) {
  errors.push("O cliente Supabase não pode obter a URL de ambiente VITE/SUPABASE.");
}

function parseEnv(content) {
  const values = Object.create(null);
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

const projectConfigPath = path.join(ROOT, "src/integrations/supabase/project-config.ts");
let publishableKey = "";
if (fs.existsSync(projectConfigPath)) {
  const projectConfig = fs.readFileSync(projectConfigPath, "utf8");
  publishableKey = projectConfig.match(/DBS_SUPABASE_PUBLISHABLE_KEY\s*=\s*"([^"]+)"/)?.[1] || "";
}
if (!publishableKey) errors.push("Não foi possível validar a chave publishable pública de project-config.ts.");

const envPath = path.join(ROOT, ".env");
if (!fs.existsSync(envPath)) {
  const message = "Arquivo .env ausente; AGENTS.md exige o arquivo versionado fixado no projeto oficial.";
  if (STRICT) errors.push(message);
  else console.warn("[DBS AIR] Aviso: " + message);
} else {
  const values = parseEnv(fs.readFileSync(envPath, "utf8"));
  const expected = {
    SUPABASE_PROJECT_ID: OFFICIAL_REF,
    SUPABASE_URL: OFFICIAL_URL,
    VITE_SUPABASE_PROJECT_ID: OFFICIAL_REF,
    VITE_SUPABASE_URL: OFFICIAL_URL,
  };
  if (publishableKey) {
    expected.SUPABASE_PUBLISHABLE_KEY = publishableKey;
    expected.VITE_SUPABASE_PUBLISHABLE_KEY = publishableKey;
  }
  const mismatches = Object.entries(expected)
    .filter(([key, expectedValue]) => values[key] !== expectedValue)
    .map(([key]) => key);
  if (mismatches.length) {
    const message = ".env divergente de project-config.ts/AGENTS.md. Campos a alinhar: " + mismatches.join(", ") + ".";
    if (STRICT) errors.push(message);
    else console.warn("[DBS AIR] Aviso: " + message);
  }
  const privilegedKeys = Object.keys(values).filter((key) => /SERVICE_ROLE/i.test(key));
  if (privilegedKeys.length) errors.push(".env não pode conter chaves service_role.");
}

if (errors.length) {
  console.error("\n[DBS AIR] BUILD BLOQUEADO: configuração Supabase divergente.\n" + errors.map((error) => " - " + error).join("\n"));
  process.exit(1);
}
console.log("[DBS AIR] Supabase target validado: " + OFFICIAL_REF + (STRICT ? " (modo estrito)." : "."));
