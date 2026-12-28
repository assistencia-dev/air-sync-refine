const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");

const migration = read("supabase/migrations/20261228160000_rh_journey_5x2_term_signatures.sql");
const server = read("src/lib/rh.journey-term.functions.ts");
const pdf = read("src/lib/rh.journey-term.pdf.ts");
const employeeCard = read("src/components/EmployeeJourneyTermCard.tsx");
const rhPanel = read("src/components/RhJourneyTermPanel.tsx");
const signaturePad = read("src/components/RhSignaturePad.tsx");
const brandLogo = read("src/components/BrandLogo.tsx");
const hrWorkspace = read("src/components/HrWorkspace.tsx");
const pointPortal = read("src/routes/_authenticated/folha-ponto.tsx");
const dbsControlRoute = read("src/routes/_authenticated/dbs-control.tsx");
const fallbackPortal = read("src/routes/_authenticated/portal.tsx");
const packageJson = JSON.parse(read("package.json"));

assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.rh_document_campaigns/i);
assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.rh_document_acknowledgements/i);
assert.match(migration, /UNIQUE \(campaign_id, employee_id\)/i);
assert.match(migration, /CHECK \(status IN \('pendente', 'assinado'\)\)/i);
assert.equal((migration.match(/ENABLE ROW LEVEL SECURITY/gi) || []).length, 2);
assert.match(migration, /REVOKE ALL ON TABLE public\.rh_document_campaigns FROM anon, authenticated/i);
assert.match(migration, /REVOKE ALL ON TABLE public\.rh_document_acknowledgements FROM anon, authenticated/i);
assert.match(migration, /GRANT ALL ON TABLE public\.rh_document_campaigns TO service_role/i);
assert.match(migration, /GRANT ALL ON TABLE public\.rh_document_acknowledgements TO service_role/i);
assert.doesNotMatch(migration, /\bDROP\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i, "A migration do termo deve ser estritamente aditiva.");

assert.match(server, /\.middleware\(\[requireSupabaseAuth\]\)/);
assert.match(server, /\.eq\("auth_id", context\.userId\)/);
assert.match(server, /role_key/);
assert.match(server, /status !== "ativo"/);
assert.match(server, /\["SUPER_ADMIN", "ADMIN_OPERACIONAL"\]/);
assert.match(server, /const DOCUMENT_KEY = "jornada_5x2_2026-12-16_v1"/);
assert.match(server, /\.eq\("employee_id", resolved\.employee\.id\)/, "A leitura e a assinatura do colaborador precisam ficar limitadas ao cadastro vinculado à sessão.");
assert.match(server, /\.eq\("status", "pendente"\)/, "A assinatura individual só pode ser gravada uma vez.");
assert.match(server, /company_signed_at/);
assert.match(server, /confirmation_checked !== true/);
assert.match(server, /validCpf/);
assert.match(server, /rh-journey-terms\//);
assert.match(server, /STORAGE_BUCKET = "rh-files"/);
assert.match(server, /PDF só pode ser exportado depois das duas assinaturas/);
assert.match(server, /createSignedUrl\(storagePath, 600\)/);
assert.match(server, /TERMO_JORNADA_5X2/);
assert.match(server, /TERMO_JORNADA_5X2_ASSINATURA_EMPRESA/);
assert.match(server, /TERMO_JORNADA_5X2_ASSINATURA_COLABORADOR/);
const signHandler = server.slice(server.indexOf("export const signMyRhJourneyTerm"), server.indexOf("export const saveMyRhJourneyTermPdf"));
assert.ok(signHandler.includes('if (ack.status === "assinado")'), "Um segundo envio deve ser tratado como aceite já concluído.");
assert.ok(signHandler.includes('.eq("id", ack.id).eq("status", "pendente")'), "A atualização condicional deve impedir duas assinaturas concorrentes.");

assert.match(employeeCard, /Li o termo completo/);
assert.match(employeeCard, /signMyRhJourneyTerm/);
assert.match(employeeCard, /saveMyRhJourneyTermPdf/);
assert.match(employeeCard, /confirmation_checked: true/);
assert.match(employeeCard, /Gerar PDF final/);
assert.match(employeeCard, /Abrir \/ baixar PDF/);
assert.match(employeeCard, /data\.acknowledgement\?\.status === "assinado"/);
assert.ok(employeeCard.includes("if (signed && existingPdf) return null;"), "Depois das duas assinaturas e do PDF salvo, o termo deve sumir do painel.");
assert.ok(employeeCard.includes("if (signed) {"), "O estado assinado deve ser tratado separadamente do formulário.");
assert.ok(employeeCard.includes("Não é necessário preencher nem assinar novamente."), "O colaborador não deve ser convidado a preencher novamente.");
assert.ok(employeeCard.includes("<BrandLogo"), "A tela do termo deve usar a marca oficial DBS.");
assert.ok(brandLogo.includes("logo-dbs-air.jpg.asset.json"), "O componente de marca deve usar o arquivo oficial DBS.");

assert.match(rhPanel, /signRhJourneyTermForCompany/);
assert.match(rhPanel, /Assinar e liberar para todos/);
assert.match(rhPanel, /has_portal_access/);
assert.match(rhPanel, /Baixar PDF/);
assert.match(rhPanel, /Não é necessário anexar ou informar um PDF/);
assert.match(signaturePad, /onPointerDown/);
assert.match(signaturePad, /onPointerMove/);
assert.match(signaturePad, /toDataURL\("image\/png"\)/);

assert.match(pdf, /De segunda a sexta-feira: das 08h30 às 17h54/);
assert.match(pdf, /das 08h30 às 12h30/);
assert.match(pdf, /limite semanal de 42/);
assert.match(pdf, /employeeSignatureData/);
assert.match(pdf, /companySignatureData/);
assert.match(pdf, /data:application\/pdf;base64/);
assert.ok(pdf.includes('import logoAsset from "@/assets/logo-dbs-air.jpg.asset.json";'), "O PDF deve carregar a logo oficial DBS.");
assert.ok((pdf.split('pdf.addImage(brandLogoDataUrl, "JPEG"').length - 1) >= 2, "As duas páginas do PDF devem conter a logo DBS.");
assert.ok(pdf.includes("DBS AIR REFRIGERACAO LTDA"));

assert.match(hrWorkspace, /label: "Termo 5x2"/);
assert.match(hrWorkspace, /<RhJourneyTermPanel \/>/);
assert.match(pointPortal, /<EmployeeJourneyTermCard \/>/);
assert.match(dbsControlRoute, /<EmployeeJourneyTermCard compact \/>/);
assert.match(fallbackPortal, /<EmployeeJourneyTermCard \/>/);

assert.equal(packageJson.scripts["test:rh-journey-term"], "node scripts/test-rh-journey-term-signatures.cjs");
assert.match(packageJson.scripts.prebuild, /test-rh-journey-term-signatures\.cjs/);

console.log("RH journey term signatures: PASS");
