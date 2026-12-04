(() => {
  const frameHost = document.getElementById("offline-workspace");
  const form = document.getElementById("offline-unlock-form");
  const pinInput = document.getElementById("offline-pin");
  const status = document.getElementById("offline-status");
  const packageSummary = document.getElementById("offline-package-summary");
  const unlockButton = document.getElementById("offline-unlock-button");
  const returnButton = document.getElementById("offline-return-online");
  const lockButton = document.getElementById("offline-lock-button");
  let payload = null;
  let key = null;
  let frame = null;
  let offlineBatchId = "";
  let hydrationPromise = null;
  let stateHydrated = false;

  function showStatus(message, kind = "info") {
    status.textContent = message;
    status.dataset.kind = kind;
    status.hidden = false;
  }
  function safeText(value) { return String(value || "").slice(0, 160); }
  function buildFrameUrl(identity) {
    const params = new URLSearchParams({
      mode: "employee",
      offline: "1",
      employee_id: safeText(identity.employeeId),
      employee_name: safeText(identity.employeeName),
      employee_email: safeText(identity.employeeEmail),
      can_issue_os: "0",
      base_active: identity.baseActive ? "1" : "0",
      base_name: safeText(identity.baseName),
      v: "20261204-offline-shell-1",
    });
    return "/dbs-control.html?" + params.toString();
  }
  function getOrderKeys(state) {
    const ids = new Set();
    const protocols = new Set();
    for (const order of Array.isArray(state?.ordens) ? state.ordens : []) {
      const id = String(order?.id || "").trim();
      const protocol = String(order?.protocolo || order?.protocol || order?.numero || "").trim().toLocaleLowerCase("pt-BR");
      if (id) ids.add(id);
      if (protocol) protocols.add(protocol);
    }
    return { ids, protocols };
  }
  function validateOfflineChanges(changes) {
    if (!changes || typeof changes !== "object" || Array.isArray(changes)) return false;
    const keys = Object.keys(changes);
    if (keys.length !== 1 || keys[0] !== "ordens" || !Array.isArray(changes.ordens) || !changes.ordens.length) return false;
    const allowed = getOrderKeys(payload.state);
    return changes.ordens.every((order) => {
      const id = String(order?.id || "").trim();
      const protocol = String(order?.protocolo || order?.protocol || order?.numero || "").trim().toLocaleLowerCase("pt-BR");
      return Boolean((id && allowed.ids.has(id)) || (protocol && allowed.protocols.has(protocol)));
    });
  }
  async function sendCloudState() {
    if (!frame?.contentWindow || !payload || stateHydrated) return;
    if (hydrationPromise) {
      try { await hydrationPromise; } catch (_) {}
      return;
    }
    hydrationPromise = (async () => {
      frame.contentWindow.postMessage({ type: "DBS_CONTROL_PARENT_READY" }, location.origin);
      const state = JSON.parse(JSON.stringify(payload.state));
      const pending = await window.DbsControlOfflineSecure.pendingCommands(key);
      for (const command of pending) {
        const changedOrders = Array.isArray(command?.changes?.ordens) ? command.changes.ordens : [];
        const orders = Array.isArray(state.ordens) ? state.ordens : [];
        for (const changed of changedOrders) {
          const id = String(changed?.id || "").trim();
          const protocol = String(changed?.protocolo || changed?.protocol || changed?.numero || "").trim().toLocaleLowerCase("pt-BR");
          const index = orders.findIndex((order) =>
            (id && String(order?.id || "").trim() === id)
            || (protocol && String(order?.protocolo || order?.protocol || order?.numero || "").trim().toLocaleLowerCase("pt-BR") === protocol)
          );
          if (index >= 0) orders[index] = { ...orders[index], ...changed };
        }
        state.ordens = orders;
      }
      frame.contentWindow.postMessage({
        type: "DBS_CONTROL_CLOUD_STATE",
        state,
        // Keep the original server version as the expected_version base. The
        // encrypted offline changes are replayed visually, not promoted to cloud.
        baseState: payload.state,
      }, location.origin);
      frame.contentWindow.postMessage({
        type: "DBS_CONTROL_SYNC_STATUS",
        status: "pending",
        pendingCount: 0,
        error: "Modo offline ativo. Alterações e evidências ficam criptografadas neste aparelho até a sincronização online.",
      }, location.origin);
      if (key) frame.contentWindow.postMessage({ type: "DBS_CONTROL_OFFLINE_UNLOCK", key }, location.origin);
    })();
    try {
      await hydrationPromise;
      stateHydrated = true;
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "Não foi possível reabrir as alterações offline criptografadas. Mantenha o aparelho aberto e reconecte para recuperar a fila.", "error");
    } finally {
      hydrationPromise = null;
    }
  }
  async function handleFrameMessage(event) {
    if (!frame || event.source !== frame.contentWindow || event.origin !== location.origin) return;
    const message = event.data || {};
    if (message.type === "DBS_CONTROL_OFFLINE_READY") {
      if (frame) frame.style.visibility = "visible";
      showStatus("OS autorizadas carregadas neste aparelho. Você pode registrar a execução sem internet.", "success");
      return;
    }
    if (message.type === "DBS_CONTROL_READY") {
      void sendCloudState();
      return;
    }
    if (message.type === "DBS_CONTROL_SAVE") {
      const requestId = safeText(message.requestId);
      if (!requestId || !validateOfflineChanges(message.changes)) {
        frame.contentWindow.postMessage({
          type: "DBS_CONTROL_SAVE_ACK",
          requestId,
          ok: false,
          error: "A alteração não corresponde a uma OS incluída no pacote offline autorizado.",
        }, location.origin);
        return;
      }
      try {
        await window.DbsControlOfflineSecure.storeCommand(offlineBatchId, requestId, message.changes, key);
        frame.contentWindow.postMessage({
          type: "DBS_CONTROL_SAVE_ACK",
          requestId,
          ok: true,
          queuedLocally: true,
          pendingCount: 1,
        }, location.origin);
        showStatus("Alteração guardada com criptografia. A sincronização será feita após o login com internet.", "success");
      } catch (error) {
        frame.contentWindow.postMessage({
          type: "DBS_CONTROL_SAVE_ACK",
          requestId,
          ok: false,
          error: error instanceof Error ? error.message : "Não foi possível guardar a alteração offline.",
        }, location.origin);
        showStatus("Não foi possível preservar a alteração. Não feche o aplicativo; reconecte e tente novamente.", "error");
      }
      return;
    }
    if (message.type === "DBS_CONTROL_UPLOAD_ATTACHMENT") {
      frame.contentWindow.postMessage({
        type: "DBS_CONTROL_UPLOAD_ATTACHMENT_RESULT",
        requestId: message.requestId,
        ok: false,
        error: "network: envio aguardará a autenticação online do DBS Air.",
      }, location.origin);
      return;
    }
  }

  async function refreshSummary() {
    try {
      const metadata = await window.DbsControlOfflineSecure.metadata();
      if (!metadata.exists) {
        packageSummary.textContent = "Este aparelho ainda não foi preparado. Conecte-se à internet e abra o DBS CONTROL para preparar o acesso offline.";
      } else {
        packageSummary.textContent = "Pacote neste aparelho · válido até " + new Date(metadata.expiresAt).toLocaleString("pt-BR");
      }
    } catch (error) {
      packageSummary.textContent = error instanceof Error ? error.message : "Armazenamento offline indisponível.";
    }
  }
  async function unlock(event) {
    event.preventDefault();
    unlockButton.disabled = true;
    showStatus("Validando PIN e abrindo pacote criptografado…");
    try {
      const unlocked = await window.DbsControlOfflineSecure.openPackage(pinInput.value);
      payload = unlocked.payload;
      key = unlocked.key;
      offlineBatchId = "offline:" + safeText(unlocked.payload.identity.employeeId) + ":" + String(unlocked.payload.issuedAt || 0);
      pinInput.value = "";
      const identity = payload.identity || {};
      if (!identity.employeeId || !Array.isArray(payload.state?.ordens)) throw new Error("O pacote não contém o vínculo e as OS autorizadas.");
      form.hidden = true;
      packageSummary.hidden = true;
      frameHost.hidden = false;
      lockButton.hidden = false;
      frame = document.createElement("iframe");
      frame.title = "DBS CONTROL — modo offline";
      frame.allow = "camera; geolocation";
      frame.referrerPolicy = "same-origin";
      frame.style.visibility = "hidden";
      frame.src = buildFrameUrl(identity);
      frame.addEventListener("load", () => {
        stateHydrated = false;
        void sendCloudState();
      });
      frameHost.appendChild(frame);
      showStatus("Acesso offline liberado para " + safeText(identity.employeeName) + ". Novas OS e consultas ao servidor ficam bloqueadas.", "success");
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "Não foi possível abrir o pacote offline.", "error");
    } finally {
      unlockButton.disabled = false;
    }
  }
  function lock() {
    payload = null;
    key = null;
    offlineBatchId = "";
    hydrationPromise = null;
    stateHydrated = false;
    if (frame) frame.remove();
    frame = null;
    frameHost.hidden = true;
    form.hidden = false;
    packageSummary.hidden = false;
    lockButton.hidden = true;
    showStatus("Sessão offline bloqueada. Seus dados criptografados permanecem no aparelho.", "info");
    void refreshSummary();
  }

  form.addEventListener("submit", unlock);
  lockButton.addEventListener("click", lock);
  returnButton.addEventListener("click", () => { location.href = "/login"; });
  window.addEventListener("message", handleFrameMessage);
  window.addEventListener("online", () => {
    showStatus("A internet voltou. Entre normalmente no DBS Air para sincronizar as alterações e evidências pendentes.", "success");
    returnButton.hidden = false;
  });
  if (navigator.onLine === false) returnButton.hidden = true;
  void refreshSummary();
})();