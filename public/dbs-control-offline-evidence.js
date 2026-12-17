/* Offline-first technician evidence queue.
 * Files stay on this device until the authenticated DBS Control shell can upload them.
 * The original upload helper receives a stable request ID, making retries idempotent.
 */
(() => {
  if (window.__DBS_OFFLINE_EVIDENCE_READY) return;
  const originalUpload = window.uploadOsAttachmentToCloud;
  if (typeof originalUpload !== "function") return;
  window.__DBS_OFFLINE_EVIDENCE_READY = true;

  const DB_NAME = "dbs-control-offline-evidence";
  const DB_VERSION = 1;
  const STORE = "attachments";
  const MAX_BYTES = 10 * 1024 * 1024;
  const OFFLINE_SHELL = new URLSearchParams(window.location.search).get("offline") === "1";
  let offlinePackageKey = null;
  let syncing = false;
  const syncWaiters = [];

  window.addEventListener("message", event => {
    if (event.source !== window.parent || event.origin !== window.location.origin) return;
    const message = event.data || {};
    if (message.type === "DBS_CONTROL_OFFLINE_UNLOCK" && message.key) {
      offlinePackageKey = message.key;
      void renderQueueStatus();
    }
    if (message.type === "DBS_CONTROL_OFFLINE_QUEUE_IMPORTED") {
      void syncQueue();
    }
    if (message.type === "DBS_CONTROL_OFFLINE_EVIDENCE_SYNC") {
      void syncQueue();
    }
  });
  let retryTimer = null;

  const makeId = () => (window.crypto && typeof window.crypto.randomUUID === "function")
    ? window.crypto.randomUUID()
    : "evidence-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) return reject(new Error("Este navegador não oferece armazenamento offline seguro."));
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: "id" });
          store.createIndex("createdAt", "createdAt", { unique: false });
          store.createIndex("orderId", "orderId", { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Não foi possível abrir a fila de evidências offline."));
      request.onblocked = () => reject(new Error("Feche outra aba do DBS Control para liberar a fila offline."));
    });
  }

  async function transaction(mode, operation) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const store = tx.objectStore(STORE);
        let result;
        try { result = operation(store); } catch (error) { reject(error); return; }
        tx.oncomplete = () => resolve(result && "result" in result ? result.result : result);
        tx.onerror = () => reject(tx.error || new Error("Falha ao gravar a fila de evidências."));
        tx.onabort = () => reject(tx.error || new Error("Gravação offline cancelada."));
      });
    } finally {
      db.close();
    }
  }

  const put = item => transaction("readwrite", store => store.put(item));
  const remove = id => transaction("readwrite", store => store.delete(id));
  const getAll = async () => {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const request = tx.objectStore(STORE).getAll();
        request.onsuccess = () => resolve((request.result || []).sort((a, b) => a.createdAt - b.createdAt));
        request.onerror = () => reject(request.error || new Error("Não foi possível consultar as evidências pendentes."));
      });
    } finally {
      db.close();
    }
  };

  function dataUrlBytes(dataUrl) {
    if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) throw new Error("A evidência capturada não está em um formato válido.");
    const comma = dataUrl.indexOf(",");
    if (comma < 0) throw new Error("O conteúdo da evidência está incompleto.");
    return Math.floor(dataUrl.slice(comma + 1).length * 3 / 4);
  }

  function isTransient(error) {
    const message = error instanceof Error ? error.message : String(error || "");
    return navigator.onLine === false || /(network|failed to fetch|fetch failed|timeout|timed out|gateway|temporarily unavailable|connection|socket|request aborted|aborterror)/i.test(message);
  }

  function ensureBanner() {
    let banner = document.getElementById("dbs-offline-evidence-banner");
    if (banner) return banner;
    banner = document.createElement("div");
    banner.id = "dbs-offline-evidence-banner";
    banner.setAttribute("role", "status");
    banner.setAttribute("aria-live", "polite");
    banner.style.cssText = "position:fixed;z-index:99999;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));display:none;align-items:center;justify-content:space-between;gap:12px;padding:11px 13px;border:1px solid #fcd34d;border-radius:14px;background:#fffbeb;color:#78350f;box-shadow:0 8px 28px rgba(15,23,42,.16);font:600 12px/1.4 Inter,system-ui,sans-serif;";
    const message = document.createElement("span");
    message.id = "dbs-offline-evidence-message";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Tentar envio";
    retry.style.cssText = "flex:none;border:0;border-radius:9px;background:#92400e;color:white;padding:8px 10px;font:700 11px Inter,system-ui,sans-serif;";
    retry.addEventListener("click", () => { void syncQueue(true); });
    banner.append(message, retry);
    document.body.appendChild(banner);
    return banner;
  }

  async function renderQueueStatus(message) {
    try {
      const items = OFFLINE_SHELL && window.DbsControlOfflineSecure
        ? await window.DbsControlOfflineSecure.all("evidence")
        : await getAll();
      const banner = ensureBanner();
      const label = document.getElementById("dbs-offline-evidence-message");
      const retry = banner.querySelector("button");
      if (!items.length && !message) {
        banner.style.display = "none";
        return;
      }
      banner.style.display = "flex";
      if (label) label.textContent = message || (OFFLINE_SHELL
        ? items.length + " evidência(s) criptografada(s) neste aparelho; sincronize após entrar online."
        : navigator.onLine
          ? items.length + " evidência(s) aguardando envio seguro."
          : items.length + " evidência(s) guardada(s) neste aparelho; aguardando internet.");
      if (retry) retry.hidden = !navigator.onLine || syncing;
    } catch (error) {
      console.warn("DBS Control: não foi possível mostrar o estado da fila offline.", error);
    }
  }

  async function queueEvidence(orderId, type, dataUrl, fileName, requestId) {
    const bytes = dataUrlBytes(dataUrl);
    if (!bytes || bytes > MAX_BYTES) throw new Error("A evidência excede o limite de 10 MB ou está vazia.");
    const item = {
      id: requestId,
      requestId,
      orderId: String(orderId),
      attachmentType: String(type),
      fileName: String(fileName || type).slice(0, 180),
      dataUrl,
      createdAt: Date.now(),
      attempts: 0,
      lastError: null,
    };
    try {
      if (OFFLINE_SHELL) {
        if (!offlinePackageKey || !window.DbsControlOfflineSecure) {
          throw new Error("Desbloqueie o pacote offline antes de guardar fotos ou assinatura.");
        }
        await window.DbsControlOfflineSecure.storeEvidence(item, offlinePackageKey);
      } else {
        await put(item);
      }
    } catch (error) {
      console.error("DBS Control: falha ao persistir evidência offline.", error);
      throw new Error("Não foi possível guardar a evidência neste aparelho. Libere espaço e tente novamente; a OS não será concluída sem preservar o arquivo.");
    }
    await renderQueueStatus();
    return { pendingLocal: true, requestId, storagePath: null, signedUrl: null };
  }

  async function reportEvidenceSyncResult() {
    if (OFFLINE_SHELL || !window.parent || window.parent === window) return;
    try {
      const remaining = await getAll();
      window.parent.postMessage({
        type: "DBS_CONTROL_OFFLINE_EVIDENCE_SYNC_RESULT",
        pendingCount: remaining.length,
        pendingSignatureCount: remaining.filter(item => item.attachmentType === "assinatura").length,
        completedAt: Date.now(),
      }, window.location.origin);
    } catch (error) {
      console.warn("DBS Control: não foi possível confirmar as dependências da fila offline.", error);
    }
  }

  async function syncQueue() {
    if (OFFLINE_SHELL) {
      await renderQueueStatus("Evidências criptografadas neste aparelho. Entre normalmente no DBS Air quando a internet voltar para sincronizar.");
      return;
    }
    if (syncing) {
      // A caller waiting for an explicit ACK must observe the active upload run.
      // The active run reports the final queue state before releasing these waiters.
      await new Promise(resolve => syncWaiters.push(resolve));
      return;
    }
    if (navigator.onLine === false) {
      await renderQueueStatus();
      await reportEvidenceSyncResult();
      return;
    }
    syncing = true;
    let uploadedAny = false;
    try {
      const items = (await getAll()).sort((left, right) => {
        const leftRequired = left.attachmentType === "assinatura" ? 0 : 1;
        const rightRequired = right.attachmentType === "assinatura" ? 0 : 1;
        return leftRequired - rightRequired || left.createdAt - right.createdAt;
      });
      if (!items.length) {
        await renderQueueStatus();
        return;
      }
      await renderQueueStatus("Enviando " + items.length + " evidência(s) guardada(s) no aparelho…");
      for (const item of items) {
        if (navigator.onLine === false) break;
        try {
          await originalUpload(item.orderId, item.attachmentType, item.dataUrl, item.fileName, 40000, item.requestId);
          await remove(item.id);
          uploadedAny = true;
          const remaining = await getAll();
          await renderQueueStatus(remaining.length
            ? remaining.length + " evidência(s) ainda aguardando envio."
            : "Todas as evidências foram sincronizadas com segurança.");
        } catch (error) {
          const updated = {
            ...item,
            attempts: Number(item.attempts || 0) + 1,
            lastError: error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500),
          };
          await put(updated);
          await renderQueueStatus(isTransient(error)
            ? "A conexão caiu durante o envio. As evidências continuam guardadas neste aparelho."
            : "Uma evidência ainda não foi enviada: " + updated.lastError);
          if (isTransient(error)) scheduleRetry();
          break;
        }
      }
    } catch (error) {
      console.warn("DBS Control: fila de evidências offline indisponível.", error);
      await renderQueueStatus("A fila local de evidências não pôde ser lida. Não apague os dados do navegador.");
    } finally {
      if (uploadedAny && window.parent && window.parent !== window) {
        window.parent.postMessage({ type: "DBS_CONTROL_REFRESH_OPERATIONAL_STATE" }, window.location.origin);
      }
      // Keep the mutex until the final queue snapshot has been reported. This
      // prevents a second online/message event from racing the explicit ACK.
      await renderQueueStatus();
      await reportEvidenceSyncResult();
      syncing = false;
      await renderQueueStatus();
      const waiters = syncWaiters.splice(0);
      waiters.forEach(resolve => resolve());
    }
  }

  function scheduleRetry() {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void syncQueue();
    }, 30000);
  }

  window.uploadOsAttachmentToCloud = async function(orderId, attachmentType, dataUrl, fileName, timeoutMs, stableRequestId) {
    const requestId = stableRequestId || makeId();
    if (OFFLINE_SHELL || navigator.onLine === false) return queueEvidence(orderId, attachmentType, dataUrl, fileName, requestId);
    try {
      return await originalUpload(orderId, attachmentType, dataUrl, fileName, timeoutMs, requestId);
    } catch (error) {
      if (!isTransient(error)) throw error;
      return queueEvidence(orderId, attachmentType, dataUrl, fileName, requestId);
    }
  };

  window.addEventListener("online", () => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    void syncQueue();
  });
  window.addEventListener("offline", () => { void renderQueueStatus(); });
  window.addEventListener("dbs:offline-evidence-retry", () => { void syncQueue(); });

  void renderQueueStatus();
  if (navigator.onLine !== false) window.setTimeout(() => { void syncQueue(); }, 1200);
})();
