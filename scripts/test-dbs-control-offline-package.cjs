const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");

const source = fs.readFileSync("public/dbs-control-offline-secure.js", "utf8");
const offlinePackageSource = fs.readFileSync("src/lib/dbs-control-offline-package.ts", "utf8");
const offlinePreparationSource = fs.readFileSync("src/components/DbsControlOfflinePreparation.tsx", "utf8");
const offlineEvidenceSource = fs.readFileSync("public/dbs-control-offline-evidence.js", "utf8");
const databases = new Map();

function createFakeIndexedDB() {
  return {
    open(name) {
      const request = { result: null, error: null };
      setTimeout(() => {
        let database = databases.get(name);
        if (!database) {
          const stores = new Map();
          database = {
            objectStoreNames: {
              contains: (storeName) => stores.has(storeName),
            },
            createObjectStore(storeName) {
              if (!stores.has(storeName)) stores.set(storeName, new Map());
              return {};
            },
            transaction(storeName) {
              if (!stores.has(storeName)) throw new Error("Object store ausente: " + storeName);
              const tx = {
                error: null,
                objectStore() {
                  const store = stores.get(storeName);
                  return {
                    get(id) {
                      const req = { result: null, error: null };
                      setTimeout(() => {
                        req.result = store.get(id) || null;
                        req.onsuccess?.();
                      }, 0);
                      return req;
                    },
                    getAll() {
                      const req = { result: null, error: null };
                      setTimeout(() => {
                        req.result = [...store.values()].map((item) => structuredClone(item));
                        req.onsuccess?.();
                      }, 0);
                      return req;
                    },
                    put(item) {
                      setTimeout(() => {
                        store.set(item.id, structuredClone(item));
                        tx.oncomplete?.();
                      }, 0);
                    },
                    delete(id) {
                      setTimeout(() => {
                        store.delete(id);
                        tx.oncomplete?.();
                      }, 0);
                    },
                  };
                },
                oncomplete: null,
                onerror: null,
                onabort: null,
              };
              return tx;
            },
            close() {},
            __stores: stores,
          };
          databases.set(name, database);
          request.result = database;
          request.onupgradeneeded?.();
        } else {
          request.result = database;
        }
        request.onsuccess?.();
      }, 0);
      return request;
    },
  };
}

async function main() {
  const indexedDB = createFakeIndexedDB();
  const window = { indexedDB };
  const context = {
    window,
    indexedDB,
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Map,
    Promise,
    Error,
    Date,
    JSON,
    Math,
    String,
    Number,
    Object,
    Array,
    btoa: (value) => Buffer.from(value, "binary").toString("base64"),
    atob: (value) => Buffer.from(value, "base64").toString("binary"),
    setTimeout,
    clearTimeout,
    structuredClone,
  };
  vm.runInNewContext(source, context, { timeout: 2000 });
  const api = window.DbsControlOfflineSecure;
  assert.ok(api, "O módulo criptográfico offline precisa estar disponível.");

  const payload = {
    version: 1,
    issuedAt: Date.now(),
    expiresAt: Date.now() + 72 * 60 * 60 * 1000,
    identity: { employeeId: "employee-private-01", employeeName: "Técnico DBS" },
    state: {
      ordens: [{ id: "order-private-01", protocolo: "OS-TEST-001", version: 7, diagnostico: "diagnóstico privado" }],
      clientes: [{ id: "client-private-01", nome: "Cliente restrito" }],
    },
  };
  const created = await api.createPackage(payload, "24681024");
  assert.ok(created.expiresAt > Date.now(), "O pacote precisa receber validade futura.");

  const metadata = await api.metadata();
  assert.equal(metadata.exists, true);
  const secureDb = databases.get("dbs-control-offline-secure");
  const packageRecord = secureDb.__stores.get("packages").get("active");
  const packageRecordText = JSON.stringify(packageRecord);
  assert.equal(packageRecordText.includes("order-private-01"), false, "O pacote não pode guardar OS em texto aberto.");
  assert.equal(packageRecordText.includes("diagnóstico privado"), false, "O pacote não pode guardar relato em texto aberto.");

  await assert.rejects(api.openPackage("13579024"), /PIN incorreto|pacote offline inválido/);
  await assert.rejects(api.createPackage(payload, "11111111"), /PIN de 8 a 12 números/);
  const unlocked = await api.openPackage("24681024");
  assert.equal(unlocked.payload.state.ordens[0].protocolo, "OS-TEST-001");

  const batchId = "offline:employee-private-01:session-123";
  await api.storeCommand(batchId, "request-1", {
    ordens: [{ id: "order-private-01", protocolo: "OS-TEST-001", version: 7, diagnostico: "primeiro relato" }],
  }, unlocked.key);
  await api.storeCommand(batchId, "request-2", {
    ordens: [{ id: "order-private-01", protocolo: "OS-TEST-001", version: 7, diagnostico: "relato mais recente" }],
  }, unlocked.key);

  const commandRecords = await api.all("commands");
  assert.equal(commandRecords.length, 1, "Autosaves da mesma sessão devem formar um único lote.");
  assert.equal(JSON.stringify(commandRecords[0]).includes("relato mais recente"), false, "A fila de OS também precisa permanecer criptografada.");
  const pendingCommands = await api.pendingCommands(unlocked.key);
  assert.equal(pendingCommands.length, 1);
  assert.deepEqual(Array.from(pendingCommands[0].requestIds), ["request-1", "request-2"]);
  assert.equal(pendingCommands[0].changes.ordens[0].diagnostico, "relato mais recente");
  assert.equal(pendingCommands[0].changes.ordens[0].version, 7, "O lote precisa preservar a versão-base original.");

  const secretDataUrl = "data:image/png;base64,VERY_PRIVATE_SIGNATURE_BYTES";
  await api.storeEvidence({
    id: "evidence-request-1",
    requestId: "evidence-request-1",
    orderId: "order-private-01",
    attachmentType: "assinatura",
    fileName: "assinatura.png",
    dataUrl: secretDataUrl,
    createdAt: Date.now(),
  }, unlocked.key);
  const evidenceRecords = await api.all("evidence");
  assert.equal(evidenceRecords.length, 1);
  assert.equal(JSON.stringify(evidenceRecords[0]).includes("VERY_PRIVATE_SIGNATURE_BYTES"), false, "Fotos e assinaturas não podem ficar em texto aberto.");
  const decryptedEvidence = await api.decrypt(evidenceRecords[0], unlocked.key);
  assert.equal(decryptedEvidence.dataUrl, secretDataUrl);

  packageRecord.expiresAt = Date.now() - 1;
  await assert.rejects(api.openPackage("24681024"), /expirou/);
  const expiredRecovery = await api.openPackage("24681024", { allowExpired: true });
  assert.equal(expiredRecovery.payload.identity.employeeId, "employee-private-01", "Pacote expirado ainda precisa permitir recuperar a fila após login online.");

  assert.match(offlinePackageSource, /export async function importDbsControlOfflineEvidence/,
    "Evidências precisam ser importadas separadamente para garantir upload antes da conclusão.");
  assert.match(offlinePackageSource, /export async function importDbsControlOfflineCommands/,
    "Comandos precisam ser importados separadamente após as assinaturas.");
  assert.match(offlinePreparationSource, /importDbsControlOfflineEvidence[\s\S]*requestOfflineEvidenceSync[\s\S]*importDbsControlOfflineCommands/,
    "A preparação precisa confirmar assinaturas no Storage antes de importar comandos de conclusão.");
  assert.match(offlinePreparationSource, /pendingSignatureCount/,
    "Uma assinatura ainda pendente deve bloquear a importação dos comandos.");
  assert.match(offlineEvidenceSource, /pendingSignatureCount/,
    "A fila deve reportar assinaturas pendentes separadamente das fotos.");
  assert.match(offlineEvidenceSource, /DBS_CONTROL_OFFLINE_EVIDENCE_SYNC_RESULT/,
    "O shell deve receber um ACK explícito das dependências de evidência.");
  console.log("DBS CONTROL offline package: PIN, AES-GCM, validade, autosaves e dependência de assinatura aprovados.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});