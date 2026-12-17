const fs = require("node:fs");
const assert = require("node:assert/strict");
const vm = require("node:vm");

const source = fs.readFileSync("public/dbs-control-offline-evidence.js", "utf8");
const sampleDataUrl = "data:image/png;base64,iVBORw0KGgo=";
const wait = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

function createHarness({ online = false, failWrites = false, uploadBehavior = async () => ({ storagePath: "stored/path", signedUrl: "https://example.invalid/signed" }) } = {}) {
  const values = new Map();
  const listeners = new Map();
  const elements = new Map();
  let currentUploadBehavior = uploadBehavior;
  const postedMessages = [];

  const fakeButton = {
    hidden: false,
    textContent: "",
    style: {},
    addEventListener() {},
  };

  const document = {
    getElementById(id) {
      return elements.get(id) || null;
    },
    createElement() {
      const element = {
        id: "",
        style: {},
        hidden: false,
        textContent: "",
        title: "",
        children: [],
        setAttribute() {},
        addEventListener() {},
        append(...children) {
          this.children.push(...children);
          for (const child of children) {
            if (child && child.id) elements.set(child.id, child);
          }
        },
        querySelector() {
          return fakeButton;
        },
      };
      return element;
    },
    body: {
      appendChild(element) {
        if (element && element.id) elements.set(element.id, element);
        for (const child of element?.children || []) {
          if (child && child.id) elements.set(child.id, child);
        }
      },
    },
  };

  const objectStoreDefinition = {
    createIndex() {},
  };

  function createTransactionStore(tx) {
    return {
      createIndex() {},
      put(item) {
        const request = { result: item?.id };
        setTimeout(() => {
          if (failWrites) {
            const error = new Error("QuotaExceededError");
            request.error = error;
            tx.error = error;
            request.onerror?.();
            tx.onerror?.();
            tx.onabort?.();
            return;
          }
          values.set(item.id, structuredClone(item));
          request.onsuccess?.();
          tx.oncomplete?.();
        }, 0);
        return request;
      },
      delete(id) {
        const request = { result: undefined };
        setTimeout(() => {
          values.delete(id);
          request.onsuccess?.();
          tx.oncomplete?.();
        }, 0);
        return request;
      },
      getAll() {
        const request = { result: undefined };
        setTimeout(() => {
          request.result = [...values.values()].map((item) => structuredClone(item));
          request.onsuccess?.();
        }, 0);
        return request;
      },
    };
  }

  const database = {
    objectStoreNames: { contains: () => true },
    createObjectStore() { return objectStoreDefinition; },
    transaction() {
      const tx = {
        error: null,
        objectStore() { return createTransactionStore(tx); },
        oncomplete: null,
        onerror: null,
        onabort: null,
      };
      return tx;
    },
    close() {},
  };

  const indexedDB = {
    open() {
      const request = { result: database, error: null };
      setTimeout(() => {
        request.onupgradeneeded?.();
        request.onsuccess?.();
      }, 0);
      return request;
    },
  };

  const navigator = { onLine: online };
  const window = { indexedDB,
    __DBS_OFFLINE_EVIDENCE_READY: false,
    crypto: { randomUUID: () => "stable-offline-request-id" },
    location: { origin: "https://air-sync-refine.lovable.app", search: "" },
    parent: null,
    uploadOsAttachmentToCloud: (...args) => currentUploadBehavior(...args),
    addEventListener(type, callback) {
      const bucket = listeners.get(type) || [];
      bucket.push(callback);
      listeners.set(type, bucket);
    },
    removeEventListener(type, callback) {
      listeners.set(type, (listeners.get(type) || []).filter((item) => item !== callback));
    },
    postMessage(message) { postedMessages.push(message); },
    setTimeout,
  };
  const parentWindow = { postMessage(message) { postedMessages.push(message); } };
  window.parent = parentWindow;

  const context = {
    window,
    navigator,
    document,
    indexedDB,
    console,
    setTimeout,
    clearTimeout,
    Promise,
    Map,
    Error,
    Math,
    Date,
    String,
    Number,
    structuredClone,
    URLSearchParams,
  };
  vm.runInNewContext(source, context, { timeout: 2000 });

  return {
    window,
    parentWindow,
    navigator,
    values,
    postedMessages,
    setUploadBehavior(fn) { currentUploadBehavior = fn; },
    fire(type, event = {}) {
      for (const callback of listeners.get(type) || []) callback(event);
    },
    async waitUntil(predicate, message) {
      for (let i = 0; i < 100; i += 1) {
        if (predicate()) return;
        await wait(10);
      }
      assert.fail(message || "A condição esperada não foi atingida.");
    },
  };
}

async function run() {
  // Offline capture: the file must reach IndexedDB before the wrapper confirms it.
  const offline = createHarness({ online: false });
  const localResult = await offline.window.uploadOsAttachmentToCloud(
    "OS-TEST-001", "assinatura", sampleDataUrl, "assinatura.png",
  );
  assert.equal(localResult.pendingLocal, true);
  assert.equal(offline.values.size, 1);
  const queuedItem = [...offline.values.values()][0];
  assert.equal(queuedItem.orderId, "OS-TEST-001");
  assert.equal(queuedItem.attachmentType, "assinatura");
  assert.equal(queuedItem.dataUrl, sampleDataUrl);
  assert.ok(queuedItem.requestId);

  // Reconnection: exactly the same request ID is used and the queue is removed
  // only after the authenticated uploader returns success.
  let uploadedArgs = null;
  offline.setUploadBehavior(async (...args) => {
    uploadedArgs = args;
    return { storagePath: "OS-TEST-001/assinatura/file.png", signedUrl: "signed" };
  });
  offline.navigator.onLine = true;
  offline.fire("online");
  await offline.waitUntil(() => offline.values.size === 0, "A fila não foi removida após o upload confirmado.");
  assert.equal(uploadedArgs[0], "OS-TEST-001");
  assert.equal(uploadedArgs[1], "assinatura");
  assert.equal(uploadedArgs[5], queuedItem.requestId);

  // Offline recovery must upload signatures before optional photos and expose
  // whether the mandatory dependency has been confirmed in Storage.
  const dependencyHarness = createHarness({ online: false });
  await dependencyHarness.window.uploadOsAttachmentToCloud(
    "OS-TEST-005", "foto_antes", sampleDataUrl, "antes.png", 40000, "photo-request-005",
  );
  await dependencyHarness.window.uploadOsAttachmentToCloud(
    "OS-TEST-005", "assinatura", sampleDataUrl, "assinatura.png", 40000, "signature-request-005",
  );
  const uploadOrder = [];
  dependencyHarness.setUploadBehavior(async (...args) => {
    uploadOrder.push(args[1]);
    if (args[1] === "foto_antes") throw new Error("Failed to fetch");
    return { storagePath: "OS-TEST-005/assinatura/file.png", signedUrl: "signed" };
  });
  dependencyHarness.navigator.onLine = true;
  dependencyHarness.fire("message", {
    source: dependencyHarness.parentWindow,
    origin: "https://air-sync-refine.lovable.app",
    data: { type: "DBS_CONTROL_OFFLINE_EVIDENCE_SYNC" },
  });
  await dependencyHarness.waitUntil(
    () => dependencyHarness.postedMessages.some((item) => item.type === "DBS_CONTROL_OFFLINE_EVIDENCE_SYNC_RESULT"),
    "A fila deve devolver ao shell o resultado do envio das assinaturas.",
  );
  const dependencyResult = dependencyHarness.postedMessages.find((item) => item.type === "DBS_CONTROL_OFFLINE_EVIDENCE_SYNC_RESULT");
  assert.equal(uploadOrder[0], "assinatura", "A assinatura obrigatória deve ser enviada antes da foto opcional.");
  assert.equal(dependencyResult.pendingSignatureCount, 0, "A foto pendente não pode bloquear assinatura já confirmada.");
  assert.equal(dependencyResult.pendingCount, 1, "A foto opcional deve permanecer na fila sem bloquear conclusão.");
  dependencyHarness.setUploadBehavior(async (...args) => ({
    storagePath: "stored/" + args[1],
    signedUrl: "signed",
  }));
  dependencyHarness.fire("online");
  await dependencyHarness.waitUntil(
    () => dependencyHarness.values.size === 0,
    "A foto opcional deve continuar tentando depois da assinatura confirmada.",
  );

  const blockedSignature = createHarness({
    online: false,
    uploadBehavior: async () => { throw new Error("Failed to fetch"); },
  });
  await blockedSignature.window.uploadOsAttachmentToCloud(
    "OS-TEST-006", "assinatura", sampleDataUrl, "assinatura.png", 40000, "signature-request-006",
  );
  blockedSignature.navigator.onLine = true;
  blockedSignature.fire("message", {
    source: blockedSignature.parentWindow,
    origin: "https://air-sync-refine.lovable.app",
    data: { type: "DBS_CONTROL_OFFLINE_EVIDENCE_SYNC" },
  });
  await blockedSignature.waitUntil(
    () => blockedSignature.postedMessages.some((item) => item.type === "DBS_CONTROL_OFFLINE_EVIDENCE_SYNC_RESULT"),
    "A falha do upload obrigatório deve ser informada ao shell.",
  );
  const blockedResult = blockedSignature.postedMessages.find((item) => item.type === "DBS_CONTROL_OFFLINE_EVIDENCE_SYNC_RESULT");
  assert.equal(blockedResult.pendingSignatureCount, 1, "Sem Storage confirmado, a assinatura deve continuar bloqueando a conclusão.");
  assert.equal(blockedSignature.values.size, 1, "A assinatura não pode ser descartada após falha.");

  blockedSignature.setUploadBehavior(async () => ({
    storagePath: "OS-TEST-006/assinatura/file.png",
    signedUrl: "signed",
  }));
  blockedSignature.fire("online");
  await blockedSignature.waitUntil(
    () => blockedSignature.values.size === 0,
    "A assinatura deve continuar tentando e concluir o envio após a conexão estabilizar.",
  );

  // A manual evidence-sync request arriving during an automatic upload must
  // wait for that same run and receive its final ACK instead of timing out.
  const concurrent = createHarness({ online: false });
  await concurrent.window.uploadOsAttachmentToCloud(
    "OS-TEST-007", "assinatura", sampleDataUrl, "assinatura.png", 40000, "signature-request-007",
  );
  let releaseConcurrentUpload;
  let concurrentUploadStarted = false;
  concurrent.setUploadBehavior(async () => {
    concurrentUploadStarted = true;
    await new Promise((resolve) => { releaseConcurrentUpload = resolve; });
    return { storagePath: "OS-TEST-007/assinatura/file.png", signedUrl: "signed" };
  });
  concurrent.navigator.onLine = true;
  concurrent.fire("online");
  await concurrent.waitUntil(() => concurrentUploadStarted, "O envio automático deveria iniciar.");
  concurrent.fire("message", {
    source: concurrent.parentWindow,
    origin: "https://air-sync-refine.lovable.app",
    data: { type: "DBS_CONTROL_OFFLINE_EVIDENCE_SYNC" },
  });
  await wait(20);
  assert.equal(
    concurrent.postedMessages.some((item) => item.type === "DBS_CONTROL_OFFLINE_EVIDENCE_SYNC_RESULT"),
    false,
    "O ACK não pode declarar sucesso antes de o upload em andamento terminar.",
  );
  releaseConcurrentUpload();
  await concurrent.waitUntil(
    () => concurrent.postedMessages.some((item) => item.type === "DBS_CONTROL_OFFLINE_EVIDENCE_SYNC_RESULT"),
    "Uma solicitação concorrente precisa receber o ACK ao terminar o envio já em andamento.",
  );
  const concurrentResult = concurrent.postedMessages.find((item) => item.type === "DBS_CONTROL_OFFLINE_EVIDENCE_SYNC_RESULT");
  assert.equal(concurrentResult.pendingSignatureCount, 0);
  assert.equal(concurrent.values.size, 0);

  // A transient failure while online must be queued, not discarded.
  const transient = createHarness({
    online: true,
    uploadBehavior: async () => { throw new Error("Failed to fetch"); },
  });
  const transientResult = await transient.window.uploadOsAttachmentToCloud(
    "OS-TEST-002", "foto_antes", sampleDataUrl, "antes.png",
  );
  assert.equal(transientResult.pendingLocal, true);
  assert.equal(transient.values.size, 1);
  transient.setUploadBehavior(async () => ({ storagePath: "stored", signedUrl: "signed" }));
  transient.fire("online");
  await transient.waitUntil(() => transient.values.size === 0, "A evidência não foi reenviada após a recuperação da conexão.");

  // Permanent authorization/business failures must not be hidden as offline success.
  const permanent = createHarness({
    online: true,
    uploadBehavior: async () => { throw new Error("Forbidden"); },
  });
  await assert.rejects(
    permanent.window.uploadOsAttachmentToCloud("OS-TEST-003", "assinatura", sampleDataUrl, "assinatura.png"),
    /Forbidden/,
  );
  assert.equal(permanent.values.size, 0);

  // IndexedDB quota/write failures must fail closed: never report pendingLocal
  // when the evidence has not been durably stored.
  const storageFailure = createHarness({ online: false, failWrites: true });
  await assert.rejects(
    storageFailure.window.uploadOsAttachmentToCloud("OS-TEST-004", "assinatura", sampleDataUrl, "assinatura.png"),
    /Não foi possível guardar a evidência neste aparelho/,
  );
  assert.equal(storageFailure.values.size, 0);

  console.log("DBS CONTROL offline evidence: captura offline, persistência IndexedDB, retry, reconexão e falha de armazenamento aprovados.");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
