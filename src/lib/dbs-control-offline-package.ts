export interface DbsControlOfflineIdentity {
  employeeId: string;
  employeeName: string;
  employeeEmail?: string | null;
  baseActive?: boolean;
  baseName?: string | null;
}

export interface DbsControlOfflinePayload {
  version: 1;
  issuedAt: number;
  expiresAt: number;
  identity: DbsControlOfflineIdentity;
  state: Record<string, unknown>;
}

interface SecureRecord {
  id: string;
  createdAt: number;
  iv: string;
  ciphertext: string;
}

const SECURE_DB = "dbs-control-offline-secure";
const SECURE_DB_VERSION = 1;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function openSecureDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(SECURE_DB, SECURE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const store of ["packages", "commands", "evidence"]) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Não foi possível abrir o pacote offline."));
    request.onblocked = () => reject(new Error("Feche outras abas do DBS Control para liberar o pacote offline."));
  });
}

async function readSecureRecord<T>(storeName: string, id: string): Promise<T | null> {
  const db = await openSecureDb();
  try {
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const request = tx.objectStore(storeName).get(id);
      request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error("Falha ao ler a fila offline."));
    });
  } finally {
    db.close();
  }
}

async function readSecureRecords<T>(storeName: string): Promise<T[]> {
  const db = await openSecureDb();
  try {
    return await new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const request = tx.objectStore(storeName).getAll();
      request.onsuccess = () => resolve((request.result as T[] | undefined) ?? []);
      request.onerror = () => reject(request.error ?? new Error("Falha ao consultar a fila offline."));
    });
  } finally {
    db.close();
  }
}

async function writeRecord(db: IDBDatabase, storeName: string, value: unknown) {
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Falha ao importar uma intenção offline."));
    tx.onabort = () => reject(tx.error ?? new Error("Importação offline cancelada."));
  });
}

async function deleteRecord(db: IDBDatabase, storeName: string, id: string) {
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Falha ao concluir a importação offline."));
    tx.onabort = () => reject(tx.error ?? new Error("Limpeza da fila offline cancelada."));
  });
}

async function decryptRecord<T>(record: SecureRecord, key: CryptoKey): Promise<T> {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(record.iv) },
    key,
    base64ToBytes(record.ciphertext),
  );
  return JSON.parse(decoder.decode(plain)) as T;
}

async function openTargetDb(name: string, storeName: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(storeName)) {
        request.result.createObjectStore(storeName, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Não foi possível abrir a fila de sincronização."));
    request.onblocked = () => reject(new Error("Feche outra aba antes de importar as alterações offline."));
  });
}

/**
 * Imports encrypted offline intentions only after the technician unlocks the
 * package while authenticated online. The canonical sync worker then applies
 * its usual server-side employee/OS checks and optimistic version controls.
 */
export async function importDbsControlOfflineEvidence(key: CryptoKey) {
  const secureEvidence = await readSecureRecords<SecureRecord>("evidence");
  let evidenceImported = 0;
  if (secureEvidence.length) {
    const target = await openTargetDb("dbs-control-offline-evidence", "attachments");
    try {
      for (const record of secureEvidence) {
        const evidence = await decryptRecord<Record<string, unknown>>(record, key);
        if (!evidence.id || !evidence.orderId || !evidence.dataUrl) {
          throw new Error("Uma evidência offline está incompleta; nada foi descartado.");
        }
        await writeRecord(target, "attachments", evidence);
        evidenceImported += 1;
      }
    } finally {
      target.close();
    }
    // Preserve the encrypted source until every durable target write completed.
    const secure = await openSecureDb();
    try {
      for (const record of secureEvidence) await deleteRecord(secure, "evidence", record.id);
    } finally {
      secure.close();
    }
  }
  return { evidenceImported };
}

export async function importDbsControlOfflineCommands(key: CryptoKey) {
  const secureCommands = await readSecureRecords<SecureRecord>("commands");
  let commandsImported = 0;
  if (secureCommands.length) {
    const target = await openTargetDb("dbs-control-local-sync", "sync_commands");
    try {
      for (const record of secureCommands) {
        const command = await decryptRecord<Record<string, unknown>>(record, key);
        if (!command.id || !command.changes || !Array.isArray(command.requestIds)) {
          throw new Error("Uma alteração offline está incompleta; nada foi descartado.");
        }
        await writeRecord(target, "sync_commands", command);
        commandsImported += 1;
      }
    } finally {
      target.close();
    }
    // Commands are acknowledged only after durable IndexedDB writes succeed.
    const secure = await openSecureDb();
    try {
      for (const record of secureCommands) await deleteRecord(secure, "commands", record.id);
    } finally {
      secure.close();
    }
  }
  return { commandsImported };
}

/** Backwards-compatible combined import. New online recovery must import evidence,
 * confirm required signatures in Storage, and only then import commands.
 */
export async function importDbsControlOfflineQueue(key: CryptoKey) {
  const evidence = await importDbsControlOfflineEvidence(key);
  const commands = await importDbsControlOfflineCommands(key);
  return { ...commands, ...evidence };
}

export async function getDbsControlOfflinePackageMetadata() {
  const record = await readSecureRecord<{ createdAt: number; expiresAt: number }>("packages", "active");
  return record ? { exists: true, createdAt: record.createdAt, expiresAt: record.expiresAt } : { exists: false };
}