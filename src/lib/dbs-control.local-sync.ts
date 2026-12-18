export type DbsControlLocalCommandStatus = "pending" | "sending" | "conflict" | "error" | "quarantined";

export type DbsControlLocalChanges = Record<string, unknown[]>;

export interface DbsControlLocalSyncCommand {
  id: string;
  requestIds: string[];
  changes: DbsControlLocalChanges;
  status: DbsControlLocalCommandStatus;
  attempts: number;
  createdAt: number;
  updatedAt: number;
  nextAttemptAt: number;
  leaseUntil?: number | null;
  lastError?: string | null;
  conflicts?: unknown[];
  /** Authenticated DBS user that created this local intent. Missing only on pre-isolation legacy records. */
  ownerUserId?: string;
}

export interface DbsControlLocalSyncSummary {
  pending: number;
  sending: number;
  conflict: number;
  error: number;
  quarantined: number;
  /** Active legacy records with no safe login owner; preserved but never auto-replayed. */
  unassigned: number;
  total: number;
}

const DB_NAME = "dbs-control-local-sync";
const DB_VERSION = 1;
const STORE_NAME = "sync_commands";
const memoryFallback = new Map<string, DbsControlLocalSyncCommand>();

function canUseIndexedDb() {
  return typeof indexedDB !== "undefined";
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!canUseIndexedDb()) {
      reject(new Error("IndexedDB indisponível neste ambiente."));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        const store = database.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("status", "status", { unique: false });
        store.createIndex("nextAttemptAt", "nextAttemptAt", { unique: false });
        store.createIndex("createdAt", "createdAt", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Não foi possível abrir a fila local."));
    request.onblocked = () => reject(new Error("A fila local está bloqueada por outra aba."));
  });
}

function idbRequest<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Falha na fila local."));
  });
}

async function idbRead<T>(operation: (store: IDBObjectStore) => IDBRequest<T>) {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const completed = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () =>
        reject(transaction.error ?? new Error("Falha na leitura da fila local."));
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Leitura da fila local abortada."));
    });
    const value = await idbRequest(operation(transaction.objectStore(STORE_NAME)));
    await completed;
    return value;
  } finally {
    database.close();
  }
}

async function idbWrite<T>(operation: (store: IDBObjectStore) => IDBRequest<T>) {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const completed = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () =>
        reject(transaction.error ?? new Error("Falha na gravação da fila local."));
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Gravação da fila local abortada."));
    });
    const value = await idbRequest(operation(transaction.objectStore(STORE_NAME)));
    await completed;
    return value;
  } finally {
    database.close();
  }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function sortCommands(commands: DbsControlLocalSyncCommand[]) {
  return commands.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

function fallbackCommands() {
  return sortCommands([...memoryFallback.values()].map((command) => clone(command)));
}

function mergeMemoryFallback(commands: DbsControlLocalSyncCommand[]) {
  const byId = new Map(commands.map((command) => [command.id, command]));
  for (const command of memoryFallback.values()) {
    if (!byId.has(command.id)) byId.set(command.id, clone(command));
  }
  return sortCommands([...byId.values()]);
}

export async function listDbsControlLocalSyncCommands() {
  try {
    const commands = await idbRead<DbsControlLocalSyncCommand[]>((store) => store.getAll());
    return mergeMemoryFallback((commands ?? []).map((command) => clone(command)));
  } catch {
    return fallbackCommands();
  }
}

/**
 * Safely identify a pre-isolation local command without guessing its owner.
 * Automatic adoption is allowed only for OS-only deltas whose every OS already
 * exists in the authenticated collaborator's canonical cloud state and is
 * currently assigned to that exact RH employee. Mixed catalog/equipment/client
 * payloads, new local OSs, terminal OSs and ambiguous references stay isolated.
 */
export function canSafelyAdoptDbsControlLegacyCommand(
  changes: DbsControlLocalChanges,
  canonicalState: Record<string, unknown> | null | undefined,
  employeeId: string,
) {
  const ownerEmployeeId = String(employeeId ?? "").trim();
  if (!ownerEmployeeId || !canonicalState || typeof canonicalState !== "object") return false;

  const changedCollections = Object.entries(changes ?? {})
    .filter(([, rows]) => Array.isArray(rows) && rows.length > 0);
  if (changedCollections.length !== 1 || changedCollections[0][0] !== "ordens") return false;

  const changedOrders = changedCollections[0][1].filter(
    (row): row is Record<string, unknown> => Boolean(row) && typeof row === "object" && !Array.isArray(row),
  );
  const canonicalOrders = Array.isArray(canonicalState.ordens)
    ? canonicalState.ordens.filter(
        (row): row is Record<string, unknown> => Boolean(row) && typeof row === "object" && !Array.isArray(row),
      )
    : [];
  if (!changedOrders.length || !canonicalOrders.length || changedOrders.length !== changedCollections[0][1].length) return false;

  const normalize = (value: unknown) => String(value ?? "").trim().toLocaleLowerCase("pt-BR");
  const terminalStatuses = new Set(["concluida", "concluido", "completed", "complete", "cancelada", "cancelado", "cancelled", "canceled"]);
  return changedOrders.every((changedOrder) => {
    const id = normalize(changedOrder.id ?? changedOrder.work_order_id ?? changedOrder.workOrderId);
    const protocol = normalize(changedOrder.protocolo ?? changedOrder.protocol ?? changedOrder.numero);
    if (!id && !protocol) return false;

    const matches = canonicalOrders.filter((canonicalOrder) => {
      const canonicalId = normalize(canonicalOrder.id ?? canonicalOrder.work_order_id ?? canonicalOrder.workOrderId);
      const canonicalProtocol = normalize(canonicalOrder.protocolo ?? canonicalOrder.protocol ?? canonicalOrder.numero);
      return Boolean((!id || canonicalId === id) && (!protocol || canonicalProtocol === protocol));
    });
    if (matches.length !== 1) return false;

    const canonical = matches[0];
    const assignedEmployeeId = String(
      canonical.tecnicoId ?? canonical.employeeId ?? canonical.assigned_employee_id ?? "",
    ).trim();
    const status = normalize(canonical.status ?? canonical.situacao ?? canonical.statusOS)
      .normalize("NFD").replace(/[\\u0300-\\u036f]/g, "");
    const isTerminal = terminalStatuses.has(status)
      || Boolean(canonical.completed_at ?? canonical.completedAt ?? canonical.concluidoEm)
      || Boolean(canonical.deleted_at ?? canonical.deletedAt ?? canonical.excluidaEm);
    return assignedEmployeeId === ownerEmployeeId && !isTerminal;
  });
}

export async function getDbsControlLocalSyncSummary(ownerUserId?: string): Promise<DbsControlLocalSyncSummary> {
  const commands = await listDbsControlLocalSyncCommands();
  const normalizedOwnerId = String(ownerUserId ?? "").trim();
  const unassigned = normalizedOwnerId
    ? commands.filter((command) =>
        !String(command.ownerUserId ?? "").trim()
        && ["pending", "sending", "conflict", "error"].includes(command.status)
      ).length
    : 0;
  // A login sees only its own commands. Pre-isolation records are counted
  // separately so they can be surfaced without ever replaying them as this user.
  const scopedCommands = normalizedOwnerId
    ? commands.filter((command) => String(command.ownerUserId ?? "").trim() === normalizedOwnerId)
    : commands;
  return scopedCommands.reduce<DbsControlLocalSyncSummary>(
    (summary, command) => {
      summary[command.status] += 1;
      summary.total += 1;
      return summary;
    },
    { pending: 0, sending: 0, conflict: 0, error: 0, quarantined: 0, unassigned, total: 0 },
  );
}

/**
 * Critical offline acknowledgement must be backed by IndexedDB, not the
 * in-memory compatibility fallback. Callers may still use the legacy function
 * for best-effort online recovery, but must not tell a technician that an
 * offline OS is safely queued unless this write has completed.
 */
export async function putDbsControlLocalSyncCommandDurably(command: DbsControlLocalSyncCommand) {
  const safeCommand = clone(command);
  await idbWrite((store) => store.put(safeCommand));
  memoryFallback.delete(safeCommand.id);
  return safeCommand;
}

export async function putDbsControlLocalSyncCommand(command: DbsControlLocalSyncCommand) {
  const safeCommand = clone(command);
  try {
    // A fila é um registro durável de intenções, não um cache com capacidade
    // descartável. Nunca remova comandos antigos para abrir espaço: conflitos
    // e erros também são evidência operacional e precisam de decisão explícita.
    await idbWrite((store) => store.put(safeCommand));
    memoryFallback.delete(safeCommand.id);
  } catch (error) {
    if (canUseIndexedDb()) {
      // A browser may reject IndexedDB in private mode or after a quota error.
      // Preserve the command in memory for this session instead of dropping it.
      console.warn("DBS CONTROL: IndexedDB indisponível; fila local em memória.", error);
    }
    memoryFallback.set(safeCommand.id, safeCommand);
  }
  return safeCommand;
}

export async function updateDbsControlLocalSyncCommand(
  id: string,
  patch: Partial<DbsControlLocalSyncCommand>,
) {
  const current = (await listDbsControlLocalSyncCommands()).find((command) => command.id === id);
  if (!current) return null;
  return putDbsControlLocalSyncCommand({ ...current, ...clone(patch), id, updatedAt: Date.now() });
}

export async function deleteDbsControlLocalSyncCommand(id: string) {
  memoryFallback.delete(id);
  try {
    await idbWrite((store) => store.delete(id));
  } catch {
    // The memory fallback was already removed. The next successful IndexedDB
    // write will compact stale entries without touching cloud data.
  }
}

/**
 * A page crash can leave a command in `sending`. Recover only leases that have
 * expired; a second tab must not duplicate a live request.
 */
export async function recoverExpiredDbsControlLocalSyncCommands(now = Date.now(), ownerUserId?: string) {
  const allCommands = await listDbsControlLocalSyncCommands();
  const normalizedOwnerId = String(ownerUserId ?? "").trim();
  const commands = normalizedOwnerId
    ? allCommands.filter((command) => String(command.ownerUserId ?? "").trim() === normalizedOwnerId)
    : allCommands;
  for (const command of commands) {
    if (command.status !== "sending" || Number(command.leaseUntil ?? 0) >= now) continue;
    await updateDbsControlLocalSyncCommand(command.id, {
      status: "pending",
      nextAttemptAt: now,
      leaseUntil: null,
      lastError: "Sessão anterior interrompida; a intenção foi retomada sem descarte.",
    });
  }
  const refreshed = await listDbsControlLocalSyncCommands();
  return normalizedOwnerId
    ? refreshed.filter((command) => String(command.ownerUserId ?? "").trim() === normalizedOwnerId)
    : refreshed;
}

export async function withDbsControlLocalSyncLock<T>(ownerUserId: string, operation: () => Promise<T>) {
  const locks =
    typeof navigator !== "undefined"
      ? (
          navigator as Navigator & {
            locks?: {
              request: (
                name: string,
                options: { ifAvailable: boolean },
                callback: (lock: unknown) => Promise<T>,
              ) => Promise<T>;
            };
          }
        ).locks
      : undefined;
  const normalizedOwnerId = String(ownerUserId ?? "").trim();
  if (!normalizedOwnerId) throw new Error("Não foi possível identificar o login responsável pela fila local.");
  const lockName = `dbs-control-local-sync:${normalizedOwnerId}`;
  if (locks?.request) {
    const result = await locks.request(
      lockName,
      { ifAvailable: true },
      async (lock) => {
        if (!lock)
          throw new Error("Outra aba está sincronizando; a intenção permanece na fila local.");
        return operation();
      },
    );
    return result;
  }
  return operation();
}
