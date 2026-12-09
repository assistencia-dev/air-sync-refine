const fs = require("node:fs");
const path = require("node:path");

const ROOT = process.cwd();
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

for (const relative of authoritativeFiles) {
  const full = path.join(ROOT, relative);
  if (!fs.existsSync(full)) {
    errors.push("Arquivo obrigatório ausente: " + relative);
    continue;
  }
  const content = fs.readFileSync(full, "utf8");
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

const legacyEnv = path.join(ROOT, ".env");
if (fs.existsSync(legacyEnv)) {
  const content = fs.readFileSync(legacyEnv, "utf8");
  if (content.includes(RETIRED_REF)) {
    console.warn("[DBS AIR] Aviso: .env contém valores legados, mas não é a fonte de configuração dos clientes Supabase do aplicativo. O arquivo foi preservado sem alterações.");
  }
}

if (errors.length) {
  console.error("\n[DBS AIR] BUILD BLOQUEADO: configuração Supabase divergente.\n" + errors.map((error) => " - " + error).join("\n"));
  process.exit(1);
}
console.log("[DBS AIR] Supabase target validado: " + OFFICIAL_REF);
