(() => {
  if (window.DbsControlOfflineSecure) return;
  const DB_NAME = "dbs-control-offline-secure";
  const DB_VERSION = 1;
  const ITERATIONS = 310000;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function bytesToBase64(bytes) {
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    return btoa(binary);
  }
  function base64ToBytes(value) {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  function openDb() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) return reject(new Error("Armazenamento offline indisponível neste navegador."));
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        for (const store of ["packages", "commands", "evidence"]) {
          if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Não foi possível abrir o armazenamento offline."));
      request.onblocked = () => reject(new Error("Feche outras abas do DBS Control para preparar o modo offline."));
    });
  }
  async function read(storeName, id) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readonly");
        const request = tx.objectStore(storeName).get(id);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error("Falha na leitura do pacote offline."));
      });
    } finally { db.close(); }
  }
  async function all(storeName) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readonly");
        const request = tx.objectStore(storeName).getAll();
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error || new Error("Falha ao consultar a fila offline."));
      });
    } finally { db.close(); }
  }
  async function write(storeName, item) {
    const db = await openDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).put(item);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error("Falha ao gravar o pacote offline."));
        tx.onabort = () => reject(tx.error || new Error("Gravação offline cancelada."));
      });
    } finally { db.close(); }
  }
  async function remove(storeName, id) {
    const db = await openDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).delete(id);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error("Falha ao limpar a fila offline."));
        tx.onabort = () => reject(tx.error || new Error("Limpeza offline cancelada."));
      });
    } finally { db.close(); }
  }
  function validatePin(pin) {
    const value = String(pin || "");
    if (!/^\d{8,12}$/.test(value) || /^(\d)\1+$/.test(value)) {
      throw new Error("Use um PIN de 8 a 12 números, sem repetir o mesmo dígito.");
    }
    return value;
  }
  async function deriveKey(pin, salt) {
    const material = await crypto.subtle.importKey("raw", encoder.encode(validatePin(pin)), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  }
  async function encrypt(value, key) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(value)));
    return { iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(encrypted)) };
  }
  async function decrypt(record, key) {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(record.iv) },
      key,
      base64ToBytes(record.ciphertext),
    );
    return JSON.parse(decoder.decode(plain));
  }

  async function createPackage(payload, pin) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await deriveKey(pin, salt);
    const encrypted = await encrypt(payload, key);
    const now = Date.now();
    const expiresAt = now + 72 * 60 * 60 * 1000;
    await write("packages", {
      id: "active",
      version: 1,
      salt: bytesToBase64(salt),
      ...encrypted,
      createdAt: now,
      expiresAt,
    });
    return { key, expiresAt };
  }
  async function openPackage(pin, options = {}) {
    const stored = await read("packages", "active");
    if (!stored) {
      const error = new Error("Ainda não existe um pacote offline neste aparelho.");
      error.code = "OFFLINE_PACKAGE_NOT_FOUND";
      throw error;
    }
    if (Number(stored.expiresAt) <= Date.now() && options.allowExpired !== true) {
      const error = new Error("O pacote offline expirou. Conecte-se à internet e atualize o acesso.");
      error.code = "OFFLINE_PACKAGE_EXPIRED";
      throw error;
    }
    const key = await deriveKey(pin, base64ToBytes(stored.salt));
    let payload;
    try { payload = await decrypt(stored, key); }
    catch (_) { throw new Error("PIN incorreto ou pacote offline inválido."); }
    if (!payload || payload.version !== 1 || !payload.state || !payload.identity) {
      throw new Error("O pacote offline está incompleto. Atualize-o enquanto estiver conectado.");
    }
    return { payload, key, expiresAt: stored.expiresAt };
  }
  async function metadata() {
    const stored = await read("packages", "active");
    return stored ? { exists: true, expiresAt: stored.expiresAt, createdAt: stored.createdAt } : { exists: false };
  }
  async function storeCommand(id, requestId, changes, key) {
    if (!key) throw new Error("Chave offline não liberada.");
    if (!changes || typeof changes !== "object" || Array.isArray(changes)) throw new Error("Alteração offline inválida.");
    const batchId = String(id);
    const incomingRequestId = String(requestId);
    const existingRecord = await read("commands", batchId);
    const previous = existingRecord ? await decrypt(existingRecord, key) : null;
    const mergedChanges = { ...(previous?.changes || {}) };
    for (const [kind, rows] of Object.entries(changes)) {
      if (!Array.isArray(rows)) continue;
      const existingRows = Array.isArray(mergedChanges[kind]) ? mergedChanges[kind] : [];
      const identityOf = (row) => String(row?.id || row?.protocolo || row?.protocol || row?.numero || "").trim().toLocaleLowerCase("pt-BR");
      const byId = new Map(existingRows.map((row) => [identityOf(row), row]));
      for (const row of rows) {
        const identity = identityOf(row);
        if (!identity) throw new Error("Uma OS offline não possui identificador estável.");
        byId.set(identity, row);
      }
      mergedChanges[kind] = [...byId.values()];
    }
    const now = Date.now();
    const requestIds = [...new Set([...(previous?.requestIds || []), incomingRequestId])];
    const payload = {
      id: batchId,
      requestIds,
      changes: mergedChanges,
      status: "pending",
      attempts: Number(previous?.attempts || 0),
      createdAt: Number(previous?.createdAt || now),
      updatedAt: now,
      nextAttemptAt: now,
      leaseUntil: null,
      lastError: "Alterações registradas offline; aguardando autenticação e sincronização.",
    };
    const encrypted = await encrypt(payload, key);
    await write("commands", { id: batchId, createdAt: payload.createdAt, ...encrypted });
    return true;
  }
  async function pendingCommands(key) {
    if (!key) throw new Error("Chave offline não liberada.");
    const records = await all("commands");
    const output = [];
    for (const record of records) output.push(await decrypt(record, key));
    return output;
  }
  async function storeEvidence(item, key) {
    if (!key) throw new Error("Chave offline não liberada.");
    if (!item || !item.id || !item.dataUrl) throw new Error("Evidência offline inválida.");
    const encrypted = await encrypt(item, key);
    await write("evidence", { id: String(item.id), createdAt: Number(item.createdAt || Date.now()), ...encrypted });
    return true;
  }

  window.DbsControlOfflineSecure = Object.freeze({
    createPackage,
    openPackage,
    metadata,
    storeCommand,
    pendingCommands,
    storeEvidence,
    decrypt,
    all,
    remove,
  });
})();