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
    setTimeout,
  };
  window.parent = window;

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
    navigator,
    values,
    setUploadBehavior(fn) { currentUploadBehavior = fn; },
    fire(type) {
      for (const callback of listeners.get(type) || []) callback();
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
