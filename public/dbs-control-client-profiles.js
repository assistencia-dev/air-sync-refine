(function installDbsClientProfiles() {
  "use strict";
  if (window.__dbsClientProfilesInstalled) return;
  const params = new URLSearchParams(window.location.search);
  if (params.get("mode") === "employee") return;
  window.__dbsClientProfilesInstalled = true;

  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = "/dbs-control-client-profiles.css?v=20261222-activity-center-1";
  document.head.appendChild(style);

  const state = () => {
    try { return typeof ERP_STATE !== "undefined" && ERP_STATE ? ERP_STATE : {}; }
    catch (_) { return {}; }
  };
  const text = (value) => String(value == null ? "" : value);
  const norm = (value) => text(value).trim().toLocaleLowerCase("pt-BR")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const esc = (value) => text(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
  const moneylessDate = (value) => {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("pt-BR");
  };
  const dateTime = (value) => {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("pt-BR");
  };
  const uid = () => (window.crypto && crypto.randomUUID)
    ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0;
      return (c === "x" ? r : (r & 3 | 8)).toString(16);
    });

  const pending = new Map();
  let activeClient = null;
  let profileData = { notes: [], reminders: [], checklists: [], partFollowups: [] };
  let activeTab = "orders";
  let reminderPollTimer = null;
  let reminderPollInFlight = false;
  let notifiedInSession = new Set();
  let activityCenterData = { clients: [], notes: [], reminders: [] };
  let activityCenterCreateMode = null;
  let activityCenterLoaded = false;
  let activityCenterTab = "reminders";
  let activityCenterFilter = "pending";
  let activityCenterSearch = "";
  let activityCenterEditingNoteId = null;
  let activityCenterEditingReminderId = null;
  let activityCenterHistoryNoteId = null;
  let activityCenterHistory = [];
  let activityCenterMenuReturn = null;

  function request(action, clientId, payload) {
    return new Promise((resolve, reject) => {
      const requestId = uid();
      const timeout = window.setTimeout(() => {
        pending.delete(requestId);
        reject(new Error("O servidor não respondeu ao perfil do cliente. Tente novamente."));
      }, 20000);
      pending.set(requestId, { resolve, reject, timeout });
      window.parent.postMessage({
        type: "DBS_CONTROL_CLIENT_PROFILE_REQUEST",
        requestId,
        action,
        clientId: String(clientId || ""),
        payload: payload || {}
      }, window.location.origin);
    });
  }

  window.addEventListener("message", (event) => {
    if (event.origin !== window.location.origin) return;
    const message = event.data;
    if (!message || message.type !== "DBS_CONTROL_CLIENT_PROFILE_RESULT") return;
    const entry = pending.get(String(message.requestId || ""));
    if (!entry) return;
    pending.delete(String(message.requestId || ""));
    window.clearTimeout(entry.timeout);
    if (message.ok) entry.resolve(message.result || {});
    else entry.reject(new Error(String(message.error || "Falha ao consultar o perfil do cliente.")));
  });

  function getClientFromRow(row) {
    const rows = Array.isArray(state().clientes) ? state().clientes : [];
    const cells = row ? row.querySelectorAll("td") : [];
    if (cells.length < 4) return null;
    const doc = norm(cells[1].textContent);
    if (doc) {
      const matches = rows.filter((client) => norm(client.cnpj || client.documento || client.cpf) === doc);
      if (matches.length === 1) return matches[0];
    }
    const name = norm(cells[0].querySelector("strong")?.textContent || cells[0].textContent);
    const address = norm(cells[2].textContent);
    const matches = rows.filter((client) =>
      norm(client.nome || client.legal_name || client.razaoSocial) === name &&
      (!address || norm(client.endereco || client.address) === address)
    );
    return matches.length === 1 ? matches[0] : null;
  }

  function addProfileButtons() {
    const body = document.getElementById("cli-table-body");
    if (!body) return;
    body.querySelectorAll("tr").forEach((row) => {
      const actionCell = row.querySelector("td:last-child > div");
      if (!actionCell || actionCell.querySelector(".dbs-cp-open")) return;
      const client = getClientFromRow(row);
      if (!client || !client.id) return;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-secondary btn-sm dbs-cp-open";
      button.textContent = "Perfil";
      button.setAttribute("aria-label", "Abrir perfil de " + text(client.nome || client.legal_name));
      button.dataset.clientId = String(client.id);
      actionCell.appendChild(button);
    });
  }

  function clientName(client) {
    return text(client && (client.nome || client.trade_name || client.legal_name || client.razaoSocial || client.nomeFantasia) || "Cliente sem nome");
  }

  function activityClient(clientId) {
    const clients = Array.isArray(state().clientes) ? state().clientes : [];
    return clients.find((client) => String(client.id) === String(clientId)) ||
      activityCenterData.clients.find((client) => String(client.id) === String(clientId)) || null;
  }

  function activityReminderOverdue(reminder) {
    return reminder.status === "pending" && new Date(reminder.due_at).getTime() <= Date.now();
  }

  function updateClientGridActivityBadge() {
    const badge = document.getElementById("dbs-cp-center-badge");
    const hint = document.getElementById("dbs-cp-grid-tools-hint");
    if (!activityCenterLoaded) {
      if (hint) hint.textContent = "Carregando anotações e lembretes…";
      return;
    }
    const pending = activityCenterData.reminders.filter((row) => row.status === "pending").length;
    const overdue = activityCenterData.reminders.filter(activityReminderOverdue).length;
    if (badge) badge.textContent = pending ? String(pending) : "";
    if (hint) hint.textContent = overdue ? overdue + " lembrete(s) vencido(s)" : pending + " lembrete(s) pendente(s)";
  }

  async function loadActivityCenterData() {
    try {
      const result = await request("central_list", "", {});
      activityCenterData = {
        clients: Array.isArray(result.clients) ? result.clients : [],
        notes: Array.isArray(result.notes) ? result.notes : [],
        reminders: Array.isArray(result.reminders) ? result.reminders : []
      };
      activityCenterLoaded = true;
      updateClientGridActivityBadge();
      applyClientGridEnhancements();
      return activityCenterData;
    } catch (error) {
      activityCenterLoaded = false;
      updateClientGridActivityBadge();
      throw error;
    }
  }

  function ensureClientGridTools() {
    const tabs = document.getElementById("cli-tab-ativos")?.parentElement;
    if (!tabs || document.getElementById("dbs-cp-grid-tools")) return;
    const tools = document.createElement("div");
    tools.id = "dbs-cp-grid-tools";
    tools.className = "dbs-cp-grid-tools";
    tools.innerHTML =
      '<label><span>Agrupar</span><select id="dbs-cp-client-group">' +
        '<option value="none">Sem agrupamento</option><option value="initial">Inicial do nome</option>' +
        '<option value="company">Empresa</option><option value="address">Endereço / unidade</option>' +
      '</select></label>' +
      '<label><span>Ordenar</span><select id="dbs-cp-client-sort">' +
        '<option value="name-asc">Nome (A–Z)</option><option value="name-desc">Nome (Z–A)</option>' +
        '<option value="orders-desc">Mais OS</option><option value="equipment-desc">Mais equipamentos</option>' +
        '<option value="activity-desc">Atividade recente</option>' +
      '</select></label>' +
      '<label><span>Atividade</span><select id="dbs-cp-client-activity">' +
        '<option value="all">Todos os clientes</option><option value="notes">Com anotações</option>' +
        '<option value="reminders">Com lembretes pendentes</option><option value="overdue">Com lembretes vencidos</option>' +
      '</select></label>' +
      '<button type="button" class="dbs-cp-center-launch" id="dbs-cp-open-center">Lembretes <span id="dbs-cp-center-badge"></span></button>' +
      '<span class="dbs-cp-grid-tools-hint" id="dbs-cp-grid-tools-hint" role="status">Anotações e lembretes dos clientes</span>';
    tabs.insertAdjacentElement("afterend", tools);
    tools.addEventListener("change", applyClientGridEnhancements);
    tools.querySelector("#dbs-cp-open-center")?.addEventListener("click", () => void openActivityCenter());
  }

  function clientSortValue(client, row, key) {
    if (key === "equipment-desc") {
      const list = Array.isArray(state().equipamentos) ? state().equipamentos : [];
      return list.filter((item) => String(item.clienteId || item.client_id || "") === String(client?.id || "")).length;
    }
    const orders = client?.id ? getOrders(client.id) : [];
    if (key === "orders-desc") return orders.length;
    if (key === "activity-desc") {
      return orders.reduce((latest, order) => Math.max(latest,
        new Date(order.scheduledAt || order.scheduled_at || order.created_at || order.createdAt || order.data || 0).getTime() || 0
      ), 0);
    }
    return norm(client ? clientName(client) : row.querySelector("td:first-child")?.textContent || "");
  }

  function clientGroupLabel(client, row, group) {
    const name = client ? clientName(client) : text(row.querySelector("td:first-child")?.textContent || "Cliente");
    if (group === "initial") return (name.trim().slice(0, 1) || "#").toLocaleUpperCase("pt-BR");
    if (group === "company") return text(client && (client.empresa || client.company || client.company_name || client.companyName || client.empresaNome) || "Sem empresa vinculada");
    if (group === "address") return text(client && (client.endereco || client.address) || "Endereço não informado");
    return "";
  }

  function applyClientGridEnhancements() {
    const body = document.getElementById("cli-table-body");
    if (!body) return;
    const group = document.getElementById("dbs-cp-client-group")?.value || "none";
    const sort = document.getElementById("dbs-cp-client-sort")?.value || "name-asc";
    const activity = document.getElementById("dbs-cp-client-activity")?.value || "all";
    const noteIds = new Set(activityCenterData.notes.map((row) => String(row.client_id)));
    const reminderIds = new Set(activityCenterData.reminders.filter((row) => row.status === "pending").map((row) => String(row.client_id)));
    const overdueIds = new Set(activityCenterData.reminders.filter(activityReminderOverdue).map((row) => String(row.client_id)));
    const entries = [...body.querySelectorAll("tr")].filter((row) => !row.classList.contains("dbs-cp-group-row")).map((row) => {
      const client = getClientFromRow(row);
      if (client?.id) row.dataset.dbsCpClientId = String(client.id);
      const clientId = String(client?.id || row.dataset.dbsCpClientId || "");
      const matches = activity === "all" || !activityCenterLoaded ||
        (activity === "notes" && noteIds.has(clientId)) ||
        (activity === "reminders" && reminderIds.has(clientId)) ||
        (activity === "overdue" && overdueIds.has(clientId));
      row.hidden = !matches;
      return { row, client };
    });
    entries.sort((a, b) => {
      const av = clientSortValue(a.client, a.row, sort);
      const bv = clientSortValue(b.client, b.row, sort);
      if (typeof av === "number" && typeof bv === "number") return bv - av;
      return sort === "name-desc" ? String(bv).localeCompare(String(av), "pt-BR") :
        String(av).localeCompare(String(bv), "pt-BR");
    });
    const fragment = document.createDocumentFragment();
    if (group === "none") {
      entries.forEach((entry) => fragment.appendChild(entry.row));
    } else {
      const groups = new Map();
      for (const entry of entries) {
        const label = clientGroupLabel(entry.client, entry.row, group);
        if (!groups.has(label)) groups.set(label, []);
        groups.get(label).push(entry);
      }
      [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], "pt-BR")).forEach(([label, groupEntries]) => {
        const visibleCount = groupEntries.filter((entry) => !entry.row.hidden).length;
        const heading = document.createElement("tr");
        heading.className = "dbs-cp-group-row";
        heading.hidden = visibleCount === 0;
        const cell = document.createElement("td");
        cell.colSpan = 7;
        cell.textContent = label + " · " + visibleCount + (visibleCount === 1 ? " cliente" : " clientes");
        heading.appendChild(cell);
        fragment.appendChild(heading);
        groupEntries.forEach((entry) => fragment.appendChild(entry.row));
      });
    }
    body.replaceChildren(fragment);
    updateClientGridActivityBadge();
  }

  function ensureActivityCenterModal() {
    let modal = document.getElementById("dbs-client-activity-center");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.id = "dbs-client-activity-center";
    modal.className = "dbs-cp-center-overlay";
    modal.hidden = true;
    modal.innerHTML =
      '<section class="dbs-cp-center-panel" role="dialog" aria-modal="true" aria-labelledby="dbs-cp-center-title">' +
        '<header class="dbs-cp-center-header"><div><div class="dbs-cp-eyebrow">DBS CONTROL · RELACIONAMENTO</div>' +
          '<h2 id="dbs-cp-center-title">Lembretes</h2><p>Acompanhe lembretes e anotações dos clientes em um só lugar.</p></div>' +
          '<button type="button" class="dbs-cp-close" data-cp-center-action="close" aria-label="Fechar central">×</button></header>' +
        '<div id="dbs-cp-center-stats" class="dbs-cp-center-stats"></div>' +
        '<div class="dbs-cp-center-create-tools"><button type="button" class="dbs-cp-primary" data-cp-center-action="new-note">+ Nova anotação</button>' +
          '<button type="button" class="dbs-cp-secondary" data-cp-center-action="new-reminder">+ Novo lembrete</button></div>' +
        '<div id="dbs-cp-center-create-host" class="dbs-cp-center-create-host"></div>' +
        '<nav class="dbs-cp-center-tabs" aria-label="Atividades"><button type="button" data-cp-center-tab="reminders" class="active">Lembretes</button>' +
          '<button type="button" data-cp-center-tab="notes">Anotações</button></nav>' +
        '<div class="dbs-cp-center-filters"><label class="dbs-cp-field"><span>Pesquisar</span>' +
          '<input id="dbs-cp-center-search" type="search" placeholder="Cliente, texto ou número da OS"></label>' +
          '<label class="dbs-cp-field"><span>Exibir</span><select id="dbs-cp-center-filter"></select></label>' +
          '<button type="button" class="dbs-cp-secondary" data-cp-center-action="refresh">Atualizar</button></div>' +
        '<main id="dbs-cp-center-content" class="dbs-cp-center-content"><div class="dbs-cp-loading">Carregando atividades…</div></main>' +
      '</section>';
    document.body.appendChild(modal);
    modal.addEventListener("click", (event) => {
      if (event.target === modal) { closeActivityCenter(); return; }
      const tab = event.target.closest("[data-cp-center-tab]");
      if (tab) {
        activityCenterTab = tab.dataset.cpCenterTab === "notes" ? "notes" : "reminders";
        activityCenterFilter = activityCenterTab === "notes" ? "all" : "pending";
        activityCenterEditingNoteId = null;
        activityCenterEditingReminderId = null;
        renderActivityCenter();
        return;
      }
      const action = event.target.closest("[data-cp-center-action]");
      if (!action) return;
      const kind = action.dataset.cpCenterAction;
      if (kind === "close") closeActivityCenter();
      else if (kind === "refresh") void refreshActivityCenter();
      else if (kind === "new-note" || kind === "new-reminder") {
        activityCenterCreateMode = kind === "new-note" ? "note" : "reminder";
        renderActivityCenterCreateForm();
        modal.querySelector("#dbs-cp-create-client-search")?.focus();
      } else if (kind === "cancel-create") {
        activityCenterCreateMode = null;
        renderActivityCenterCreateForm();
      } else if (kind === "open-client") {
        const clientId = action.dataset.clientId;
        closeActivityCenter();
        if (clientId) void openProfile(clientId);
      } else if (kind === "edit-note") {
        activityCenterEditingNoteId = action.dataset.noteId;
        activityCenterHistoryNoteId = null;
        renderActivityCenter();
      } else if (kind === "cancel-edit") {
        activityCenterEditingNoteId = null;
        activityCenterEditingReminderId = null;
        renderActivityCenter();
      } else if (kind === "history-note") {
        void loadActivityNoteHistory(action.dataset.noteId, action.dataset.clientId);
      } else if (kind === "edit-reminder") {
        activityCenterEditingReminderId = action.dataset.reminderId;
        renderActivityCenter();
      } else if (kind === "complete-reminder") {
        void completeActivityReminder(action.dataset.reminderId, action.dataset.clientId);
      } else if (kind === "cancel-reminder") {
        void cancelActivityReminder(action.dataset.reminderId, action.dataset.clientId);
      }
    });
    modal.addEventListener("input", (event) => {
      if (event.target.id === "dbs-cp-center-search") {
        activityCenterSearch = event.target.value || "";
        renderActivityCenter();
        const input = modal.querySelector("#dbs-cp-center-search");
        if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
      } else if (event.target.id === "dbs-cp-create-client-search") {
        updateActivityCenterClientOptions(event.target.closest("form"));
      }
    });
    modal.addEventListener("change", (event) => {
      if (event.target.id === "dbs-cp-center-filter") {
        activityCenterFilter = event.target.value || "all";
        renderActivityCenter();
      }
    });
    modal.addEventListener("submit", onActivityCenterSubmit);
    return modal;
  }

  function closeActivityCenter() {
    const modal = document.getElementById("dbs-client-activity-center");
    if (modal) modal.hidden = true;
    document.body.classList.remove("dbs-cp-modal-open");
    if (activityCenterMenuReturn) {
      document.querySelectorAll(".nav-menu .nav-item").forEach((item) => {
        item.classList.remove("active");
        item.removeAttribute("aria-current");
      });
      const returnItem = activityCenterMenuReturn.item;
      if (returnItem && returnItem.isConnected) {
        returnItem.classList.add("active");
        returnItem.setAttribute("aria-current", "page");
      }
      const title = document.getElementById("view-title");
      const subtitle = document.getElementById("view-subtitle");
      if (title && activityCenterMenuReturn.title !== null) title.textContent = activityCenterMenuReturn.title;
      if (subtitle && activityCenterMenuReturn.subtitle !== null) subtitle.textContent = activityCenterMenuReturn.subtitle;
      activityCenterMenuReturn = null;
    }
  }

  async function openActivityCenter() {
    const modal = ensureActivityCenterModal();
    modal.hidden = false;
    document.body.classList.add("dbs-cp-modal-open");
    activityCenterTab = "reminders";
    activityCenterFilter = "pending";
    activityCenterSearch = "";
    activityCenterEditingNoteId = null;
    activityCenterEditingReminderId = null;
    activityCenterCreateMode = null;
    renderActivityCenterCreateForm();
    const search = modal.querySelector("#dbs-cp-center-search");
    if (search) search.value = "";
    const content = modal.querySelector("#dbs-cp-center-content");
    if (content) content.innerHTML = '<div class="dbs-cp-loading">Carregando lembretes e anotações…</div>';
    await refreshActivityCenter();
  }

  function openActivityCenterFromMenu() {
    const menuItem = document.querySelector('.nav-menu .nav-item[data-dbs-client-activity-nav="true"]');
    if (menuItem && !activityCenterMenuReturn) {
      const title = document.getElementById("view-title");
      const subtitle = document.getElementById("view-subtitle");
      activityCenterMenuReturn = {
        item: document.querySelector(".nav-menu .nav-item.active"),
        title: title ? title.textContent : null,
        subtitle: subtitle ? subtitle.textContent : null,
      };
      document.querySelectorAll(".nav-menu .nav-item").forEach((item) => {
        item.classList.remove("active");
        item.removeAttribute("aria-current");
      });
      menuItem.classList.add("active");
      menuItem.setAttribute("aria-current", "page");
      if (title) title.textContent = "Lembretes";
      if (subtitle) subtitle.textContent = "Acompanhe anotações e lembretes dos clientes.";
    }
    void openActivityCenter();
  }

  window.openDbsClientActivityCenter = openActivityCenterFromMenu;

  async function refreshActivityCenter() {
    const content = document.getElementById("dbs-cp-center-content");
    if (content) content.innerHTML = '<div class="dbs-cp-loading">Atualizando central…</div>';
    try {
      await loadActivityCenterData();
      renderActivityCenterCreateForm();
      activityCenterHistoryNoteId = null;
      activityCenterHistory = [];
      renderActivityCenter();
    } catch (error) {
      if (content) content.innerHTML = '<div class="dbs-cp-error"><strong>Não foi possível carregar a central.</strong><p>' +
        esc(error.message || "Falha ao consultar as atividades.") + '</p><button type="button" class="dbs-cp-secondary" data-cp-center-action="refresh">Tentar novamente</button></div>';
    }
  }

  function renderActivityCenterCreateForm() {
    const host = document.getElementById("dbs-cp-center-create-host");
    if (!host) return;
    if (!activityCenterCreateMode) {
      host.innerHTML = "";
      return;
    }
    const isNote = activityCenterCreateMode === "note";
    const formKind = isNote ? "create-note" : "create-reminder";
    const existingForm = host.querySelector("form[data-cp-center-form]");
    if (existingForm && existingForm.dataset.cpCenterForm === formKind) {
      updateActivityCenterClientOptions(existingForm);
      return;
    }
    const dueAt = toLocalDateTime();
    host.innerHTML =
      '<form class="dbs-cp-center-create-form" data-cp-center-form="' + formKind + '">' +
        '<div class="dbs-cp-center-create-heading"><div><strong>' + (isNote ? "Nova anotação" : "Novo lembrete") + '</strong>' +
          '<span>Escolha o cliente aqui mesmo, sem abrir o perfil.</span></div>' +
          '<button type="button" class="dbs-cp-center-create-dismiss" data-cp-center-action="cancel-create" aria-label="Fechar formulário">×</button></div>' +
        '<label class="dbs-cp-field"><span>Localizar cliente</span>' +
          '<input id="dbs-cp-create-client-search" type="search" autocomplete="off" placeholder="Digite nome, nome fantasia ou CNPJ" required></label>' +
        '<label class="dbs-cp-field"><span>Cliente</span><select name="clientId" required>' +
          '<option value="">Digite acima para localizar o cliente</option></select></label>' +
        (isNote
          ? '<label class="dbs-cp-field"><span>Anotação</span><textarea name="content" rows="4" maxlength="6000" required placeholder="Registre contexto, decisões, riscos ou próximos passos…"></textarea></label>'
          : '<div class="dbs-cp-center-create-fields"><label class="dbs-cp-field"><span>Título</span><input name="title" maxlength="180" required placeholder="Ex.: Cobrar retorno sobre compressor"></label>' +
            '<label class="dbs-cp-field"><span>Data e hora</span><input name="dueAt" type="datetime-local" required value="' + esc(dueAt) + '"></label></div>' +
            '<label class="dbs-cp-field"><span>Detalhes (opcional)</span><textarea name="details" rows="3" maxlength="3000" placeholder="O que precisa ser acompanhado?"></textarea></label>') +
        '<div class="dbs-cp-center-create-footer"><button class="dbs-cp-primary" type="submit">' + (isNote ? "Salvar anotação" : "Criar lembrete") + '</button>' +
          '<button class="dbs-cp-secondary" type="button" data-cp-center-action="cancel-create">Cancelar</button></div>' +
      '</form>';
    updateActivityCenterClientOptions(host.querySelector("form"));
  }

  function updateActivityCenterClientOptions(form) {
    if (!form) return;
    const search = norm(form.querySelector("#dbs-cp-create-client-search")?.value || "");
    const select = form.querySelector('select[name="clientId"]');
    if (!select) return;
    const selectedClientId = select.value;
    const clients = activityCenterData.clients.slice();
    const digitSearch = search.replace(/\D/g, "");
    const filtered = search.length ? clients.filter((client) => {
      const textMatch = norm([client.trade_name, client.legal_name, client.address].join(" ")).includes(search);
      const documentMatch = digitSearch.length >= 3 && text(client.cnpj).replace(/\D/g, "").includes(digitSearch);
      return textMatch || documentMatch;
    }).sort((a, b) => clientName(a).localeCompare(clientName(b), "pt-BR")) : [];
    const shown = filtered.slice(0, 60);
    select.innerHTML = '<option value="">' +
      (search.length ? (shown.length ? "Selecione o cliente encontrado" : "Nenhum cliente encontrado") : "Digite acima para localizar o cliente") +
      '</option>' +
      shown.map((client) => {
        const label = clientName(client);
        const detail = [client.legal_name && client.trade_name && client.legal_name !== client.trade_name ? client.legal_name : "", client.cnpj].filter(Boolean).join(" · ");
        return '<option value="' + esc(client.id) + '">' + esc(label + (detail ? " — " + detail : "")) + '</option>';
      }).join("") +
      (filtered.length > shown.length ? '<option value="" disabled>Mais de 60 resultados. Refine a busca.</option>' : "");
    if (selectedClientId && shown.some((client) => String(client.id) === selectedClientId)) {
      select.value = selectedClientId;
    }
  }

  function renderActivityCenter() {
    const modal = document.getElementById("dbs-client-activity-center");
    if (!modal) return;
    const content = modal.querySelector("#dbs-cp-center-content");
    const filter = modal.querySelector("#dbs-cp-center-filter");
    const search = norm(activityCenterSearch);
    const reminders = activityCenterData.reminders.slice();
    const notes = activityCenterData.notes.slice();
    const pending = reminders.filter((row) => row.status === "pending").length;
    const overdue = reminders.filter(activityReminderOverdue).length;
    const completed = reminders.filter((row) => row.status === "completed").length;
    const stats = modal.querySelector("#dbs-cp-center-stats");
    if (stats) stats.innerHTML =
      '<div><strong>' + pending + '</strong><span>Pendentes</span></div>' +
      '<div><strong data-tone="warning">' + overdue + '</strong><span>Vencidos</span></div>' +
      '<div><strong>' + completed + '</strong><span>Concluídos</span></div>' +
      '<div><strong>' + notes.length + '</strong><span>Anotações</span></div>';
    modal.querySelectorAll("[data-cp-center-tab]").forEach((button) => {
      const active = button.dataset.cpCenterTab === activityCenterTab;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    if (filter) {
      const options = activityCenterTab === "reminders"
        ? [["pending","Pendentes"],["overdue","Vencidos"],["all","Todos"],["completed","Concluídos"],["cancelled","Cancelados"]]
        : [["all","Todas as anotações"],["with-order","Vinculadas a OS"],["without-order","Sem OS"]];
      filter.innerHTML = options.map(([value,label]) => '<option value="' + value + '">' + label + '</option>').join("");
      filter.value = activityCenterFilter;
      if (!options.some(([value]) => value === activityCenterFilter)) {
        activityCenterFilter = "all";
        filter.value = "all";
      }
    }
    if (!content) return;
    if (activityCenterTab === "notes") {
      const filtered = notes.filter((note) => {
        const client = activityClient(note.client_id);
        const order = note.work_order_id ? getOrders(note.client_id).find((row) => String(row.id) === String(note.work_order_id)) : null;
        const haystack = norm([note.content, clientName(client), order ? osLabel(order) : ""].join(" "));
        return (!search || haystack.includes(search)) &&
          (activityCenterFilter === "all" ||
            (activityCenterFilter === "with-order" && Boolean(note.work_order_id)) ||
            (activityCenterFilter === "without-order" && !note.work_order_id));
      }).sort((a,b) => new Date(b.updated_at || b.created_at).getTime() - new Date(a.updated_at || a.created_at).getTime());
      content.innerHTML = filtered.length ? filtered.map((note) => {
        const client = activityClient(note.client_id);
        const order = note.work_order_id ? getOrders(note.client_id).find((row) => String(row.id) === String(note.work_order_id)) : null;
        const editing = String(activityCenterEditingNoteId) === String(note.id);
        const historyOpen = String(activityCenterHistoryNoteId) === String(note.id);
        return '<article class="dbs-cp-center-card"><div class="dbs-cp-center-card-head"><div><strong>' + esc(clientName(client)) +
          '</strong><span>' + (order ? 'OS ' + esc(osLabel(order)) : 'Anotação geral do cliente') + '</span></div><time>' +
          esc(dateTime(note.updated_at || note.created_at)) + '</time></div>' +
          (editing
            ? '<form class="dbs-cp-center-edit" data-cp-center-form="note" data-note-id="' + esc(note.id) + '" data-client-id="' + esc(note.client_id) + '">' +
              '<label class="dbs-cp-field"><span>Editar anotação</span><textarea name="content" rows="4" maxlength="6000" required>' + esc(note.content) + '</textarea></label>' +
              '<div><button class="dbs-cp-primary" type="submit">Salvar alterações</button><button class="dbs-cp-secondary" type="button" data-cp-center-action="cancel-edit">Cancelar</button></div></form>'
            : '<p class="dbs-cp-center-note-text">' + esc(note.content).replace(/\n/g, "<br>") + '</p>') +
          (historyOpen ? '<div class="dbs-cp-center-history"><strong>Versões anteriores</strong>' +
            (activityCenterHistory.length ? activityCenterHistory.map((revision) =>
              '<div><time>' + esc(dateTime(revision.created_at)) + '</time><p>' + esc(revision.previous_content).replace(/\n/g, "<br>") + '</p></div>'
            ).join("") : '<p>Não há versões anteriores registradas.</p>') + '</div>' : '') +
          '<div class="dbs-cp-center-actions"><button type="button" data-cp-center-action="open-client" data-client-id="' + esc(note.client_id) + '">Abrir cliente</button>' +
          '<button type="button" data-cp-center-action="edit-note" data-note-id="' + esc(note.id) + '">' + (editing ? "Continuar editando" : "Editar") + '</button>' +
          '<button type="button" data-cp-center-action="history-note" data-note-id="' + esc(note.id) + '" data-client-id="' + esc(note.client_id) + '">Histórico</button></div></article>';
      }).join("") : '<div class="dbs-cp-empty">Nenhuma anotação corresponde aos filtros.</div>';
      return;
    }
    const filtered = reminders.filter((reminder) => {
      const client = activityClient(reminder.client_id);
      const order = reminder.work_order_id ? getOrders(reminder.client_id).find((row) => String(row.id) === String(reminder.work_order_id)) : null;
      const haystack = norm([reminder.title, reminder.details, clientName(client), order ? osLabel(order) : ""].join(" "));
      const statusMatch = activityCenterFilter === "all" ||
        (activityCenterFilter === "pending" && reminder.status === "pending") ||
        (activityCenterFilter === "overdue" && activityReminderOverdue(reminder)) ||
        (activityCenterFilter === "completed" && reminder.status === "completed") ||
        (activityCenterFilter === "cancelled" && reminder.status === "cancelled");
      return statusMatch && (!search || haystack.includes(search));
    }).sort((a,b) => {
      const ap = a.status === "pending" ? 0 : 1;
      const bp = b.status === "pending" ? 0 : 1;
      if (ap !== bp) return ap - bp;
      return new Date(a.due_at).getTime() - new Date(b.due_at).getTime();
    });
    content.innerHTML = filtered.length ? filtered.map((reminder) => {
      const client = activityClient(reminder.client_id);
      const order = reminder.work_order_id ? getOrders(reminder.client_id).find((row) => String(row.id) === String(reminder.work_order_id)) : null;
      const overdueNow = activityReminderOverdue(reminder);
      const editing = String(activityCenterEditingReminderId) === String(reminder.id);
      const tone = reminder.status === "completed" ? "success" : reminder.status === "cancelled" ? "muted" : overdueNow ? "warning" : "info";
      const statusLabel = reminder.status === "completed" ? "Concluído" : reminder.status === "cancelled" ? "Cancelado" : overdueNow ? "Vencido" : "Pendente";
      return '<article class="dbs-cp-center-card" data-due="' + (overdueNow ? "true" : "false") + '">' +
        '<div class="dbs-cp-center-card-head"><div><strong>' + esc(reminder.title) + '</strong><span>' + esc(clientName(client)) +
        (order ? ' · OS ' + esc(osLabel(order)) : '') + '</span></div><span class="dbs-cp-status" data-tone="' + tone + '">' + statusLabel + '</span></div>' +
        (editing
          ? '<form class="dbs-cp-center-edit" data-cp-center-form="reminder" data-reminder-id="' + esc(reminder.id) + '" data-client-id="' + esc(reminder.client_id) + '">' +
            '<label class="dbs-cp-field"><span>Título</span><input name="title" maxlength="180" required value="' + esc(reminder.title) + '"></label>' +
            '<label class="dbs-cp-field"><span>Detalhes</span><textarea name="details" rows="2" maxlength="3000">' + esc(reminder.details || "") + '</textarea></label>' +
            '<label class="dbs-cp-field"><span>Data e hora</span><input name="dueAt" type="datetime-local" required value="' + esc(toLocalDateTime(reminder.due_at)) + '"></label>' +
            '<label class="dbs-cp-field"><span>Situação</span><select name="reminderStatus"><option value="pending">Pendente / reagendar</option><option value="cancelled"' + (reminder.status === "cancelled" ? " selected" : "") + '>Cancelado</option></select></label>' +
            '<div><button class="dbs-cp-primary" type="submit">Salvar lembrete</button><button class="dbs-cp-secondary" type="button" data-cp-center-action="cancel-edit">Cancelar</button></div></form>'
          : '<p class="dbs-cp-center-note-text">' + esc(reminder.details || "Sem detalhes adicionais.") + '</p><div class="dbs-cp-center-due">Data: ' + esc(dateTime(reminder.due_at)) + '</div>') +
        '<div class="dbs-cp-center-actions"><button type="button" data-cp-center-action="open-client" data-client-id="' + esc(reminder.client_id) + '">Abrir cliente</button>' +
        (reminder.status === "pending" ? '<button type="button" data-cp-center-action="edit-reminder" data-reminder-id="' + esc(reminder.id) + '">Editar / reagendar</button>' +
          '<button type="button" data-cp-center-action="complete-reminder" data-reminder-id="' + esc(reminder.id) + '" data-client-id="' + esc(reminder.client_id) + '">Concluir</button>' +
          '<button type="button" data-cp-center-action="cancel-reminder" data-reminder-id="' + esc(reminder.id) + '" data-client-id="' + esc(reminder.client_id) + '">Cancelar lembrete</button>' : '') +
        '</div></article>';
    }).join("") : '<div class="dbs-cp-empty">Nenhum lembrete corresponde aos filtros.</div>';
  }

  async function loadActivityNoteHistory(noteId, clientId) {
    const note = activityCenterData.notes.find((row) => String(row.id) === String(noteId));
    if (!note || String(note.client_id) !== String(clientId)) return;
    try {
      const result = await request("list_note_history", clientId, { noteId });
      activityCenterHistoryNoteId = String(noteId);
      activityCenterHistory = Array.isArray(result.revisions) ? result.revisions : [];
      renderActivityCenter();
    } catch (error) {
      toast(error.message || "Não foi possível carregar o histórico.", "error");
    }
  }

  async function completeActivityReminder(reminderId, clientId) {
    try {
      await request("complete_reminder", clientId, { reminderId });
      const reminder = activityCenterData.reminders.find((row) => String(row.id) === String(reminderId));
      if (reminder) { reminder.status = "completed"; reminder.completed_at = new Date().toISOString(); }
      renderActivityCenter();
      applyClientGridEnhancements();
      toast("Lembrete concluído.", "success");
    } catch (error) { toast(error.message || "Não foi possível concluir o lembrete.", "error"); }
  }

  async function cancelActivityReminder(reminderId, clientId) {
    const reminder = activityCenterData.reminders.find((row) => String(row.id) === String(reminderId));
    if (!reminder || !window.confirm("Cancelar este lembrete? O registro será preservado no histórico.")) return;
    try {
      const result = await request("update_reminder", clientId, {
        reminderId, title: reminder.title, details: reminder.details || "",
        dueAt: reminder.due_at, reminderStatus: "cancelled"
      });
      Object.assign(reminder, result.reminder);
      renderActivityCenter();
      applyClientGridEnhancements();
      toast("Lembrete cancelado sem apagar o registro.", "success");
    } catch (error) { toast(error.message || "Não foi possível cancelar o lembrete.", "error"); }
  }

  async function onActivityCenterSubmit(event) {
    const form = event.target.closest("form[data-cp-center-form]");
    if (!form) return;
    event.preventDefault();
    const data = new FormData(form);
    const submit = form.querySelector('button[type="submit"]');
    let createSaved = false;
    if (submit) { submit.disabled = true; submit.textContent = "Salvando…"; }
    try {
      const clientId = form.dataset.clientId || String(data.get("clientId") || "");
      if (form.dataset.cpCenterForm === "create-note") {
        if (!clientId) throw new Error("Selecione o cliente antes de salvar a anotação.");
        await request("create_note", clientId, { content: String(data.get("content") || "") });
        createSaved = true;
        activityCenterCreateMode = null;
        activityCenterTab = "notes";
        activityCenterFilter = "all";
        toast("Anotação criada para o cliente.", "success");
      } else if (form.dataset.cpCenterForm === "create-reminder") {
        if (!clientId) throw new Error("Selecione o cliente antes de criar o lembrete.");
        const dueAt = new Date(String(data.get("dueAt") || ""));
        if (!Number.isFinite(dueAt.getTime())) throw new Error("Informe uma data e hora válidas.");
        await request("create_reminder", clientId, {
          title: String(data.get("title") || ""),
          details: String(data.get("details") || ""),
          dueAt: dueAt.toISOString()
        });
        createSaved = true;
        activityCenterCreateMode = null;
        activityCenterTab = "reminders";
        activityCenterFilter = "pending";
        toast("Lembrete criado e vinculado ao cliente.", "success");
      } else if (form.dataset.cpCenterForm === "note") {
        await request("update_note", clientId, {
          noteId: form.dataset.noteId,
          content: String(data.get("content") || "")
        });
        activityCenterEditingNoteId = null;
        activityCenterHistoryNoteId = null;
        toast("Anotação atualizada. A versão anterior foi preservada no histórico.", "success");
      } else if (form.dataset.cpCenterForm === "reminder") {
        const dueAt = new Date(String(data.get("dueAt") || ""));
        if (!Number.isFinite(dueAt.getTime())) throw new Error("Informe uma data e hora válidas.");
        await request("update_reminder", clientId, {
          reminderId: form.dataset.reminderId,
          title: String(data.get("title") || ""),
          details: String(data.get("details") || ""),
          dueAt: dueAt.toISOString(),
          reminderStatus: String(data.get("reminderStatus") || "pending")
        });
        activityCenterEditingReminderId = null;
        toast("Lembrete atualizado.", "success");
      }
      await loadActivityCenterData();
      renderActivityCenterCreateForm();
      renderActivityCenter();
    } catch (error) {
      if (createSaved) {
        activityCenterCreateMode = null;
        renderActivityCenterCreateForm();
        toast("Registro salvo, mas a lista não atualizou. Use Atualizar para conferir.", "warning");
        return;
      }
      toast(error.message || "Não foi possível salvar as alterações.", "error");
      if (submit) { submit.disabled = false; submit.textContent = "Tentar novamente"; }
    }
  }

  function installClientRenderHook() {
    if (typeof window.renderizarClientes === "function" && !window.__dbsClientProfilesRenderWrapped) {
      const original = window.renderizarClientes;
      window.renderizarClientes = function () {
        const result = original.apply(this, arguments);
        window.requestAnimationFrame(() => { addProfileButtons(); applyClientGridEnhancements(); });
        return result;
      };
      window.__dbsClientProfilesRenderWrapped = true;
    }
    addProfileButtons();
    ensureClientGridTools();
    applyClientGridEnhancements();
    if (!window.__dbsCpCentralDataStarted) {
      window.__dbsCpCentralDataStarted = true;
      void loadActivityCenterData().catch((error) => console.warn("DBS activity center preload:", error));
    }
    const body = document.getElementById("cli-table-body");
    if (body && !body.dataset.dbsCpObserver) {
      body.dataset.dbsCpObserver = "1";
      const observer = new MutationObserver(() => { addProfileButtons(); });
      observer.observe(body, { childList: true });
    }
  }

  function getOrders(clientId) {
    return (Array.isArray(state().ordens) ? state().ordens : [])
      .filter((order) => String(order.clienteId || order.client_id || "") === String(clientId))
      .filter((order) => !(order.deleted_at || order.deletedAt || order.excluidaEm))
      .slice()
      .sort((a, b) => {
        const at = new Date(a.scheduledAt || a.scheduled_at || a.dataAgendamento || a.created_at || a.createdAt || 0).getTime();
        const bt = new Date(b.scheduledAt || b.scheduled_at || b.dataAgendamento || b.created_at || b.createdAt || 0).getTime();
        return bt - at;
      });
  }

  function statusKey(order) {
    return norm(order.status || order.situacao || order.statusOS).replace(/[\s-]+/g, "_");
  }
  function isCompleted(order) {
    return ["concluida", "concluido", "concluida_com_pendencia", "completed", "complete"].includes(statusKey(order));
  }
  function isCancelled(order) {
    return ["cancelada", "cancelado", "cancelled", "canceled", "cancel"].includes(statusKey(order));
  }
  function isWaitingPart(order) {
    return /peca|peça|material/.test(statusKey(order));
  }
  function statusLabel(order) {
    return text(order.status || order.situacao || order.statusOS || "Aberta") || "Aberta";
  }
  function statusTone(order) {
    if (isCompleted(order)) return "success";
    if (isCancelled(order)) return "muted";
    if (isWaitingPart(order)) return "warning";
    return "info";
  }
  function orderDate(order) {
    return order.scheduledAt || order.scheduled_at || order.dataAgendamento || order.created_at || order.createdAt || order.data || null;
  }
  function technicianName(order) {
    const list = Array.isArray(state().tecnicos) ? state().tecnicos : [];
    const id = String(order.tecnicoId || order.employeeId || order.assigned_employee_id || "");
    const tech = list.find((row) => String(row.id || row.employeeId || row.employee_id || "") === id);
    return tech ? text(tech.nome || tech.full_name) : "Não atribuído";
  }
  function serviceName(order) {
    const list = Array.isArray(state().servicos) ? state().servicos : [];
    const id = String(order.servicoId || order.service_id || "");
    const service = list.find((row) => String(row.id) === id);
    return text(service?.nome || service?.name || order.tipo || order.type || "Atendimento");
  }
  function siteName(order) {
    const list = [...(Array.isArray(state().sites) ? state().sites : []), ...(Array.isArray(state().locais) ? state().locais : [])];
    const id = String(order.siteId || order.site_id || "");
    const site = list.find((row) => String(row.id) === id);
    return text(site?.nome || site?.name || order.localAtendimento || order.ambiente || order.local || "—");
  }
  function osLabel(order) {
    return text(order.protocolo || order.protocol || order.numero || order.id || "OS");
  }
  function linkedOrderOptions() {
    return getOrders(activeClient.id).map((order) =>
      '<option value="' + esc(order.id) + '">' + esc(osLabel(order)) + " · " + esc(statusLabel(order)) + "</option>"
    ).join("");
  }

  function ensureModal() {
    let modal = document.getElementById("dbs-client-profile-modal");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.id = "dbs-client-profile-modal";
    modal.className = "dbs-cp-overlay";
    modal.hidden = true;
    modal.innerHTML = '<section class="dbs-cp-panel" role="dialog" aria-modal="true" aria-labelledby="dbs-cp-title">' +
      '<header class="dbs-cp-header"><div><div class="dbs-cp-eyebrow">DBS CONTROL · RELACIONAMENTO</div><h2 id="dbs-cp-title">Perfil do cliente</h2></div>' +
      '<div class="dbs-cp-header-actions"><span id="dbs-cp-save-state" role="status" aria-live="polite"></span><button type="button" class="dbs-cp-close" aria-label="Fechar perfil">×</button></div></header>' +
      '<div id="dbs-cp-client-summary" class="dbs-cp-client-summary"></div>' +
      '<div id="dbs-cp-metrics" class="dbs-cp-metrics"></div>' +
      '<nav class="dbs-cp-tabs" aria-label="Seções do perfil">' +
      '<button type="button" data-cp-tab="orders" class="active">Ordens de serviço</button>' +
      '<button type="button" data-cp-tab="notes">Anotações</button>' +
      '<button type="button" data-cp-tab="reminders">Lembretes</button>' +
      '<button type="button" data-cp-tab="checklists">Checklists</button>' +
      '<button type="button" data-cp-tab="parts">Peças</button></nav>' +
      '<main id="dbs-cp-content" class="dbs-cp-content"><div class="dbs-cp-loading">Carregando perfil…</div></main>' +
      '</section>';
    document.body.appendChild(modal);
    modal.addEventListener("click", (event) => {
      if (event.target === modal || event.target.closest(".dbs-cp-close")) closeProfile();
      const tabButton = event.target.closest("[data-cp-tab]");
      if (tabButton) setTab(tabButton.dataset.cpTab);
      const orderButton = event.target.closest("[data-cp-order]");
      if (orderButton) {
        const order = getOrders(activeClient.id).find((row) => String(row.id) === String(orderButton.dataset.cpOrder));
        closeProfile();
        if (order && typeof window.abrirVisualizacaoOS === "function") window.abrirVisualizacaoOS(order.id);
      }
      const doneButton = event.target.closest("[data-cp-reminder-done]");
      if (doneButton) void completeReminder(doneButton.dataset.cpReminderDone);
      const checklistToggle = event.target.closest("[data-cp-checklist-item]");
      if (checklistToggle) void toggleChecklistItem(checklistToggle.dataset.checklistId, checklistToggle.dataset.cpChecklistItem);
    });
    modal.addEventListener("submit", onFormSubmit);
    modal.addEventListener("change", onControlChange);
    return modal;
  }

  function toast(message, kind) {
    let node = document.getElementById("dbs-cp-toast");
    if (!node) {
      node = document.createElement("div");
      node.id = "dbs-cp-toast";
      node.className = "dbs-cp-toast";
      node.setAttribute("role", "status");
      document.body.appendChild(node);
    }
    node.textContent = message;
    node.dataset.kind = kind || "info";
    node.classList.add("visible");
    window.clearTimeout(node._timer);
    node._timer = window.setTimeout(() => node.classList.remove("visible"), 3800);
  }

  function setSaveState(message) {
    const node = document.getElementById("dbs-cp-save-state");
    if (node) node.textContent = message || "";
  }

  function summaryHtml(client) {
    const sites = [...(Array.isArray(state().sites) ? state().sites : []), ...(Array.isArray(state().locais) ? state().locais : [])]
      .filter((site) => String(site.clienteId || site.client_id || "") === String(client.id));
    const locationText = sites.length ? sites.map((site) => site.nome || site.name).filter(Boolean).slice(0, 4).join(" · ") : "";
    return '<div class="dbs-cp-client-identity"><div class="dbs-cp-avatar">' +
      esc((client.nome || client.legal_name || client.trade_name || "C").trim().slice(0, 1).toUpperCase()) +
      '</div><div class="dbs-cp-client-copy"><div class="dbs-cp-client-name">' +
      esc(client.nome || client.trade_name || client.legal_name || "Cliente") +
      '</div><div class="dbs-cp-client-meta">' +
      [client.cnpj || client.documento, client.contato || client.contact_name, client.telefone || client.phone || client.email || client.emailPrincipal, locationText]
        .filter(Boolean).map(esc).join('<span aria-hidden="true"> · </span>') +
      '</div></div></div><div class="dbs-cp-client-address">' + esc(client.endereco || client.address || "Endereço não informado") + '</div>';
  }

  function metricsHtml() {
    const orders = getOrders(activeClient.id);
    const open = orders.filter((order) => !isCompleted(order) && !isCancelled(order)).length;
    const completed = orders.filter(isCompleted).length;
    const waiting = orders.filter(isWaitingPart).length;
    const partsPending = profileData.partFollowups.filter((part) => ["pending", "requested"].includes(part.status)).length;
    const list = [
      ["OS no histórico", orders.length, "neutral"],
      ["Em aberto", open, "info"],
      ["Aguardando peça", waiting + partsPending, "warning"],
      ["Concluídas", completed, "success"]
    ];
    return list.map(([label, value, tone]) =>
      '<div class="dbs-cp-metric"><span>' + esc(label) + '</span><strong data-tone="' + tone + '">' + esc(value) + '</strong></div>'
    ).join("");
  }

  function renderOrders() {
    const orders = getOrders(activeClient.id);
    const root = document.getElementById("dbs-cp-content");
    if (!root) return;
    root.innerHTML = '<section class="dbs-cp-section">' +
      '<div class="dbs-cp-section-heading"><div><h3>Histórico de atendimento</h3><p>Ordens emitidas para este cliente, sem alterar os filtros gerais de OS.</p></div><span id="dbs-cp-order-count" class="dbs-cp-result-count"></span></div>' +
      '<div class="dbs-cp-filter-grid">' +
      '<label class="dbs-cp-field dbs-cp-search-field"><span>Pesquisar</span><input id="dbs-cp-os-search" type="search" placeholder="Nº da OS, serviço, local ou descrição"></label>' +
      '<label class="dbs-cp-field"><span>Situação</span><select id="dbs-cp-os-status"><option value="">Todas</option><option value="open">Em aberto</option><option value="waiting">Aguardando peça</option><option value="completed">Concluídas</option><option value="cancelled">Canceladas</option></select></label>' +
      '<label class="dbs-cp-field"><span>Tipo</span><select id="dbs-cp-os-type"><option value="">Todos os tipos</option>' +
      [...new Set(orders.map((order) => text(order.tipo || order.type || "Atendimento")))].sort().map((value) => '<option value="' + esc(value) + '">' + esc(value) + '</option>').join("") +
      '</select></label>' +
      '<label class="dbs-cp-field"><span>Unidade / local</span><select id="dbs-cp-os-site"><option value="">Todos</option>' +
      [...new Set(orders.map(siteName).filter((value) => value !== "—"))].sort().map((value) => '<option value="' + esc(value) + '">' + esc(value) + '</option>').join("") +
      '</select></label>' +
      '<label class="dbs-cp-field"><span>Técnico</span><select id="dbs-cp-os-tech"><option value="">Todos</option>' +
      [...new Set(orders.map(technicianName))].sort().map((value) => '<option value="' + esc(value) + '">' + esc(value) + '</option>').join("") +
      '</select></label>' +
      '<label class="dbs-cp-field"><span>De</span><input id="dbs-cp-os-from" type="date"></label>' +
      '<label class="dbs-cp-field"><span>Até</span><input id="dbs-cp-os-to" type="date"></label>' +
      '<button type="button" class="dbs-cp-clear-filters" data-cp-action="clear-order-filters">Limpar filtros</button>' +
      '</div><div id="dbs-cp-filter-state" class="dbs-cp-filter-state"></div>' +
      '<div class="dbs-cp-table-wrap"><table class="dbs-cp-orders-table"><thead><tr><th>OS</th><th>Data</th><th>Serviço</th><th>Unidade / local</th><th>Técnico</th><th>Situação</th><th></th></tr></thead><tbody id="dbs-cp-orders-body"></tbody></table></div>' +
      '<div id="dbs-cp-orders-mobile" class="dbs-cp-orders-mobile"></div>' +
      '<div id="dbs-cp-orders-empty" class="dbs-cp-empty" hidden>Nenhuma OS encontrada com os filtros selecionados.</div>' +
      '</section>';
    root.querySelectorAll("#dbs-cp-os-search,#dbs-cp-os-status,#dbs-cp-os-type,#dbs-cp-os-site,#dbs-cp-os-tech,#dbs-cp-os-from,#dbs-cp-os-to")
      .forEach((control) => control.addEventListener("input", applyOrderFilters));
    root.querySelector('[data-cp-action="clear-order-filters"]').addEventListener("click", () => {
      root.querySelectorAll("#dbs-cp-os-search,#dbs-cp-os-status,#dbs-cp-os-type,#dbs-cp-os-site,#dbs-cp-os-tech,#dbs-cp-os-from,#dbs-cp-os-to")
        .forEach((control) => { control.value = ""; });
      applyOrderFilters();
    });
    applyOrderFilters();
  }

  function applyOrderFilters() {
    const root = document.getElementById("dbs-cp-content");
    if (!root) return;
    const search = norm(root.querySelector("#dbs-cp-os-search")?.value);
    const status = root.querySelector("#dbs-cp-os-status")?.value || "";
    const type = root.querySelector("#dbs-cp-os-type")?.value || "";
    const site = root.querySelector("#dbs-cp-os-site")?.value || "";
    const tech = root.querySelector("#dbs-cp-os-tech")?.value || "";
    const from = root.querySelector("#dbs-cp-os-from")?.value || "";
    const to = root.querySelector("#dbs-cp-os-to")?.value || "";
    const rows = getOrders(activeClient.id).filter((order) => {
      const date = orderDate(order);
      const isoDate = date ? String(date).slice(0, 10) : "";
      const haystack = norm([
        osLabel(order), order.tipo, order.type, serviceName(order), siteName(order),
        technicianName(order), order.desc, order.description, order.observacao, order.diagnostico
      ].join(" "));
      const statusMatch = !status ||
        (status === "open" && !isCompleted(order) && !isCancelled(order)) ||
        (status === "waiting" && isWaitingPart(order)) ||
        (status === "completed" && isCompleted(order)) ||
        (status === "cancelled" && isCancelled(order));
      return (!search || haystack.includes(search)) && statusMatch &&
        (!type || text(order.tipo || order.type || "Atendimento") === type) &&
        (!site || siteName(order) === site) &&
        (!tech || technicianName(order) === tech) &&
        (!from || (isoDate && isoDate >= from)) &&
        (!to || (isoDate && isoDate <= to));
    });
    const body = root.querySelector("#dbs-cp-orders-body");
    const mobile = root.querySelector("#dbs-cp-orders-mobile");
    const rowHtml = (order) => {
      const status = statusLabel(order);
      return '<tr><td><strong>' + esc(osLabel(order)) + '</strong></td><td>' + esc(moneylessDate(orderDate(order))) +
        '</td><td>' + esc(serviceName(order)) + '</td><td>' + esc(siteName(order)) + '</td><td>' + esc(technicianName(order)) +
        '</td><td><span class="dbs-cp-status" data-tone="' + statusTone(order) + '">' + esc(status) +
        '</span></td><td><button type="button" class="dbs-cp-link-btn" data-cp-order="' + esc(order.id) + '">Abrir OS</button></td></tr>';
    };
    body.innerHTML = rows.map(rowHtml).join("");
    mobile.innerHTML = rows.map((order) =>
      '<article class="dbs-cp-order-card"><div class="dbs-cp-order-card-top"><strong>' + esc(osLabel(order)) +
      '</strong><span class="dbs-cp-status" data-tone="' + statusTone(order) + '">' + esc(statusLabel(order)) +
      '</span></div><div class="dbs-cp-order-card-title">' + esc(serviceName(order)) +
      '</div><div class="dbs-cp-order-card-meta">' + esc(moneylessDate(orderDate(order))) + ' · ' + esc(siteName(order)) +
      ' · ' + esc(technicianName(order)) + '</div><button type="button" class="dbs-cp-link-btn" data-cp-order="' + esc(order.id) + '">Abrir ordem de serviço</button></article>'
    ).join("");
    const count = root.querySelector("#dbs-cp-order-count");
    if (count) count.textContent = rows.length + " de " + getOrders(activeClient.id).length + " OS";
    const empty = root.querySelector("#dbs-cp-orders-empty");
    if (empty) empty.hidden = rows.length > 0;
    const summary = root.querySelector("#dbs-cp-filter-state");
    if (summary) summary.textContent = rows.length === getOrders(activeClient.id).length
      ? "Exibindo todo o histórico deste cliente."
      : "Filtros aplicados · " + rows.length + " resultado(s).";
  }

  function renderNotes() {
    const root = document.getElementById("dbs-cp-content");
    root.innerHTML = '<section class="dbs-cp-section"><div class="dbs-cp-section-heading"><div><h3>Anotações internas</h3><p>Registros de acompanhamento compartilhados com a administração da mesma empresa.</p></div></div>' +
      '<form class="dbs-cp-form" data-cp-form="note"><label class="dbs-cp-field"><span>Nova anotação</span><textarea name="content" rows="3" maxlength="6000" required placeholder="Contexto do cliente, decisões, riscos, contatos e próximos passos…"></textarea></label>' +
      '<div class="dbs-cp-form-footer"><label class="dbs-cp-field dbs-cp-inline-field"><span>Vincular à OS (opcional)</span><select name="workOrderId"><option value="">Sem OS específica</option>' + linkedOrderOptions() + '</select></label>' +
      '<button class="dbs-cp-primary" type="submit">Salvar anotação</button></div></form>' +
      '<div class="dbs-cp-record-list">' + (profileData.notes.length ? profileData.notes.map((note) =>
        '<article class="dbs-cp-record"><div class="dbs-cp-record-top"><strong>' + (note.work_order_id ? "Anotação · OS " + esc(orderTitle(note.work_order_id)) : "Anotação do cliente") +
        '</strong><time>' + esc(dateTime(note.created_at)) + '</time></div><p>' + esc(note.content).replace(/\n/g, "<br>") + '</p></article>'
      ).join("") : '<div class="dbs-cp-empty">Nenhuma anotação registrada para este cliente.</div>') + '</div></section>';
  }

  function orderTitle(orderId) {
    const order = getOrders(activeClient.id).find((row) => String(row.id) === String(orderId));
    return order ? osLabel(order) : "histórica";
  }

  function toLocalDateTime(value) {
    const date = value ? new Date(value) : new Date(Date.now() + 60 * 60 * 1000);
    const offset = date.getTimezoneOffset();
    return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 16);
  }

  function renderReminders() {
    const root = document.getElementById("dbs-cp-content");
    root.innerHTML = '<section class="dbs-cp-section"><div class="dbs-cp-section-heading"><div><h3>Lembretes e próximos passos</h3><p>Os alertas aparecem no DBS Control e, com permissão do navegador, também como notificação.</p></div><button type="button" class="dbs-cp-secondary" data-cp-action="enable-notifications">Ativar notificações</button></div>' +
      '<form class="dbs-cp-form" data-cp-form="reminder"><div class="dbs-cp-form-grid"><label class="dbs-cp-field"><span>Lembrete</span><input name="title" maxlength="180" required placeholder="Ex.: Cobrar retorno sobre compressor"></label>' +
      '<label class="dbs-cp-field"><span>Data e hora</span><input name="dueAt" type="datetime-local" value="' + esc(toLocalDateTime()) + '" required></label></div>' +
      '<label class="dbs-cp-field"><span>Detalhes (opcional)</span><textarea name="details" rows="2" maxlength="3000" placeholder="Informações úteis para quem fará o acompanhamento."></textarea></label>' +
      '<div class="dbs-cp-form-footer"><label class="dbs-cp-field dbs-cp-inline-field"><span>Vincular à OS</span><select name="workOrderId"><option value="">Sem OS específica</option>' + linkedOrderOptions() + '</select></label><button class="dbs-cp-primary" type="submit">Criar lembrete</button></div></form>' +
      '<div class="dbs-cp-record-list">' + (profileData.reminders.length ? profileData.reminders.map((reminder) => {
        const due = reminder.status === "pending" && new Date(reminder.due_at).getTime() <= Date.now();
        return '<article class="dbs-cp-record dbs-cp-reminder" data-due="' + (due ? "true" : "false") + '"><div class="dbs-cp-record-top"><div><strong>' + esc(reminder.title) +
          '</strong><span class="dbs-cp-status" data-tone="' + (reminder.status === "completed" ? "success" : due ? "warning" : "info") + '">' +
          (reminder.status === "completed" ? "Concluído" : due ? "Vencido / devido" : reminder.status === "cancelled" ? "Cancelado" : "Agendado") +
          '</span></div><time>' + esc(dateTime(reminder.due_at)) + '</time></div>' +
          (reminder.details ? '<p>' + esc(reminder.details) + '</p>' : '') +
          (reminder.work_order_id ? '<small>Vinculado à OS ' + esc(orderTitle(reminder.work_order_id)) + '</small>' : '') +
          (reminder.status === "pending" ? '<div class="dbs-cp-record-actions"><button type="button" class="dbs-cp-link-btn" data-cp-reminder-done="' + esc(reminder.id) + '">Marcar como concluído</button></div>' : '') +
          '</article>';
      }).join("") : '<div class="dbs-cp-empty">Nenhum lembrete cadastrado.</div>') + '</div></section>';
  }

  function renderChecklists() {
    const root = document.getElementById("dbs-cp-content");
    root.innerHTML = '<section class="dbs-cp-section"><div class="dbs-cp-section-heading"><div><h3>Checklists do cliente</h3><p>Crie rotinas de acompanhamento e marque cada etapa concluída.</p></div></div>' +
      '<form class="dbs-cp-form" data-cp-form="checklist"><div class="dbs-cp-form-grid"><label class="dbs-cp-field"><span>Nome do checklist</span><input name="title" maxlength="180" required placeholder="Ex.: Pendências para renovação do contrato"></label>' +
      '<label class="dbs-cp-field"><span>Vincular à OS</span><select name="workOrderId"><option value="">Checklist geral do cliente</option>' + linkedOrderOptions() + '</select></label></div>' +
      '<label class="dbs-cp-field"><span>Itens (um por linha)</span><textarea name="items" rows="3" required placeholder="Confirmar disponibilidade de acesso&#10;Validar retorno do responsável&#10;Registrar evidências"></textarea></label>' +
      '<div class="dbs-cp-form-footer"><span class="dbs-cp-hint">Até 30 itens por checklist.</span><button class="dbs-cp-primary" type="submit">Criar checklist</button></div></form>' +
      '<div class="dbs-cp-checklist-list">' + (profileData.checklists.length ? profileData.checklists.map((checklist) => {
        const items = Array.isArray(checklist.items) ? checklist.items : [];
        const done = items.filter((item) => item.completed === true).length;
        return '<article class="dbs-cp-checklist"><div class="dbs-cp-record-top"><div><strong>' + esc(checklist.title) +
          '</strong><span class="dbs-cp-checklist-progress">' + done + " de " + items.length + ' concluídos</span></div><time>' + esc(dateTime(checklist.created_at)) + '</time></div>' +
          (checklist.work_order_id ? '<small>OS ' + esc(orderTitle(checklist.work_order_id)) + '</small>' : '') +
          '<div class="dbs-cp-checklist-items">' + items.map((item) =>
            '<label class="dbs-cp-check-item"><input type="checkbox" data-checklist-id="' + esc(checklist.id) + '" data-cp-checklist-item="' + esc(item.id) + '"' + (item.completed ? " checked" : "") + '><span>' + esc(item.label) + '</span></label>'
          ).join("") + '</div></article>';
      }).join("") : '<div class="dbs-cp-empty">Nenhum checklist criado.</div>') + '</div></section>';
  }

  function renderParts() {
    const root = document.getElementById("dbs-cp-content");
    const catalog = Array.isArray(state().pecas) ? state().pecas : [];
    root.innerHTML = '<section class="dbs-cp-section"><div class="dbs-cp-section-heading"><div><h3>Identificação e acompanhamento de peças</h3><p>Controle de pendências por cliente e OS. Este registro não movimenta estoque nem confirma consumo na OS.</p></div></div>' +
      '<form class="dbs-cp-form" data-cp-form="part"><div class="dbs-cp-form-grid"><label class="dbs-cp-field"><span>Descrição da peça</span><input name="partLabel" maxlength="180" required placeholder="Ex.: Compressor, contatora, motor ventilador"></label>' +
      '<label class="dbs-cp-field"><span>Identificador / código</span><input name="referenceCode" maxlength="100" placeholder="TAG, SKU ou código da peça"></label></div>' +
      '<div class="dbs-cp-form-grid"><label class="dbs-cp-field"><span>Catálogo (opcional)</span><select name="partId"><option value="">Sem vínculo ao catálogo</option>' +
      catalog.map((part) => '<option value="' + esc(part.id) + '">' + esc(part.nome || part.name || "Peça") + (part.sku ? " · " + esc(part.sku) : "") + '</option>').join("") +
      '</select></label><label class="dbs-cp-field"><span>Quantidade</span><input name="quantity" type="number" min="0.001" max="999999" step="0.001" value="1" required></label></div>' +
      '<div class="dbs-cp-form-grid"><label class="dbs-cp-field"><span>OS vinculada (opcional)</span><select name="workOrderId"><option value="">Sem OS específica</option>' + linkedOrderOptions() + '</select></label>' +
      '<label class="dbs-cp-field"><span>Observação</span><input name="notes" maxlength="2000" placeholder="Ex.: Aguardando cotação / confirmação"></label></div>' +
      '<div class="dbs-cp-form-footer"><span class="dbs-cp-hint">Novo registro inicia como pendente.</span><button class="dbs-cp-primary" type="submit">Registrar peça</button></div></form>' +
      '<div class="dbs-cp-parts-list">' + (profileData.partFollowups.length ? profileData.partFollowups.map((part) =>
        '<article class="dbs-cp-record dbs-cp-part"><div class="dbs-cp-record-top"><div><strong>' + esc(part.part_label) + '</strong><span class="dbs-cp-status" data-tone="' +
        (part.status === "applied" ? "success" : part.status === "pending" ? "warning" : "info") + '">' +
        ({ pending: "Pendente", requested: "Solicitada", received: "Recebida", applied: "Aplicada", cancelled: "Cancelada" }[part.status] || "Pendente") +
        '</span></div><strong class="dbs-cp-part-qty">Qtd. ' + esc(part.quantity) + '</strong></div>' +
        '<div class="dbs-cp-record-meta">' + (part.reference_code ? "Código: " + esc(part.reference_code) + " · " : "") +
        (part.work_order_id ? "OS " + esc(orderTitle(part.work_order_id)) : "Sem OS vinculada") + '</div>' +
        (part.notes ? '<p>' + esc(part.notes) + '</p>' : '') +
        '<label class="dbs-cp-field dbs-cp-status-field"><span>Atualizar situação</span><select data-cp-part-status="' + esc(part.id) + '">' +
        ['pending','requested','received','applied','cancelled'].map((status) => '<option value="' + status + '"' + (part.status === status ? " selected" : "") + '>' +
          ({ pending: "Pendente", requested: "Solicitada", received: "Recebida", applied: "Aplicada", cancelled: "Cancelada" }[status]) + '</option>').join("") +
        '</select></label></article>'
      ).join("") : '<div class="dbs-cp-empty">Nenhuma peça pendente ou acompanhada para este cliente.</div>') + '</div></section>';
  }

  function setTab(tab) {
    activeTab = ["orders", "notes", "reminders", "checklists", "parts"].includes(tab) ? tab : "orders";
    document.querySelectorAll("#dbs-client-profile-modal [data-cp-tab]").forEach((button) => {
      const active = button.dataset.cpTab === activeTab;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    if (activeTab === "orders") renderOrders();
    if (activeTab === "notes") renderNotes();
    if (activeTab === "reminders") renderReminders();
    if (activeTab === "checklists") renderChecklists();
    if (activeTab === "parts") renderParts();
  }

  function refreshSummary() {
    const summary = document.getElementById("dbs-cp-client-summary");
    const metrics = document.getElementById("dbs-cp-metrics");
    if (summary) summary.innerHTML = summaryHtml(activeClient);
    if (metrics) metrics.innerHTML = metricsHtml();
  }

  async function openProfile(clientId) {
    const clients = Array.isArray(state().clientes) ? state().clientes : [];
    activeClient = clients.find((client) => String(client.id) === String(clientId));
    if (!activeClient) {
      toast("Este cliente não está disponível na lista atual. Atualize o cadastro e tente novamente.", "error");
      return;
    }
    profileData = { notes: [], reminders: [], checklists: [], partFollowups: [] };
    activeTab = "orders";
    const modal = ensureModal();
    modal.hidden = false;
    document.body.classList.add("dbs-cp-modal-open");
    const summary = modal.querySelector("#dbs-cp-client-summary");
    const metrics = modal.querySelector("#dbs-cp-metrics");
    const title = modal.querySelector("#dbs-cp-title");
    if (title) title.textContent = activeClient.nome || activeClient.legal_name || "Perfil do cliente";
    if (summary) summary.innerHTML = summaryHtml(activeClient);
    if (metrics) metrics.innerHTML = metricsHtml();
    setTab("orders");
    const content = modal.querySelector("#dbs-cp-content");
    if (content) content.innerHTML = '<div class="dbs-cp-loading">Carregando anotações, lembretes, checklists e peças…</div>';
    setSaveState("Carregando dados");
    try {
      profileData = await request("load", activeClient.id, {});
      profileData.notes = Array.isArray(profileData.notes) ? profileData.notes : [];
      profileData.reminders = Array.isArray(profileData.reminders) ? profileData.reminders : [];
      profileData.checklists = Array.isArray(profileData.checklists) ? profileData.checklists : [];
      profileData.partFollowups = Array.isArray(profileData.partFollowups) ? profileData.partFollowups : [];
      refreshSummary();
      setTab(activeTab);
      void pollDueReminders();
      setSaveState("Dados atualizados");
    } catch (error) {
      if (content) content.innerHTML = '<div class="dbs-cp-error"><strong>Não foi possível carregar o perfil.</strong><p>' +
        esc(error.message) + '</p><p>O cadastro do cliente e as ordens de serviço não foram alterados.</p><button type="button" class="dbs-cp-secondary" data-cp-action="retry-load">Tentar novamente</button></div>';
      setSaveState("");
    }
    void pollDueReminders();
  }

  function closeProfile() {
    const modal = document.getElementById("dbs-client-profile-modal");
    if (modal) modal.hidden = true;
    document.body.classList.remove("dbs-cp-modal-open");
    activeClient = null;
  }

  async function pollDueReminders() {
    if (reminderPollInFlight) return;
    reminderPollInFlight = true;
    try {
      const result = await request("list_due_reminders", "", {});
      const due = Array.isArray(result.reminders) ? result.reminders : [];
      const fresh = due.filter((reminder) =>
        !reminder.notified_at && !notifiedInSession.has(String(reminder.id))
      );
      if (!fresh.length) return;
      const permission = "Notification" in window ? Notification.permission : "unsupported";
      for (const reminder of fresh) {
        const client = (Array.isArray(state().clientes) ? state().clientes : [])
          .find((row) => String(row.id) === String(reminder.client_id));
        const clientName = client?.nome || client?.legal_name || client?.trade_name || "Cliente DBS Air";
        const order = getOrders(reminder.client_id).find((row) => String(row.id) === String(reminder.work_order_id));
        const osText = reminder.work_order_id ? " · OS " + (order ? osLabel(order) : "vinculada") : "";
        let delivered = false;
        try {
          const title = "Lembrete DBS Air · " + reminder.title;
          const options = {
            body: clientName + " · " + (reminder.details || "Acompanhamento agendado") + osText,
            tag: "dbs-client-reminder-" + reminder.id,
            renotify: false
          };
          if (permission === "granted") {
            const registration = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : null;
            if (registration && typeof registration.showNotification === "function") await registration.showNotification(title, options);
            else new Notification(title, options);
            delivered = true;
          } else {
            toast("Lembrete: " + reminder.title + " · " + clientName + osText, "warning");
            delivered = true;
          }
        } catch (error) {
          console.warn("DBS client reminder notification:", error);
        }
        if (!delivered) continue;
        notifiedInSession.add(String(reminder.id));
        try {
          await request("mark_reminder_notified", reminder.client_id, { reminderId: reminder.id });
          reminder.notified_at = new Date().toISOString();
          if (activeClient && String(activeClient.id) === String(reminder.client_id)) {
            const inProfile = profileData.reminders.find((row) => String(row.id) === String(reminder.id));
            if (inProfile) inProfile.notified_at = reminder.notified_at;
          }
        } catch (error) {
          console.warn("DBS reminder notification acknowledgement:", error);
        }
      }
      renderRemindersIfActive();
    } catch (error) {
      console.warn("DBS client reminder polling:", error);
    } finally {
      reminderPollInFlight = false;
    }
  }

  function startReminderPolling() {
    if (reminderPollTimer) return;
    window.setTimeout(() => void pollDueReminders(), 1500);
    reminderPollTimer = window.setInterval(() => void pollDueReminders(), 60000);
  }

  function renderRemindersIfActive() {
    if (activeTab === "reminders" && activeClient) renderReminders();
    if (activeClient) {
      const metrics = document.getElementById("dbs-cp-metrics");
      if (metrics) metrics.innerHTML = metricsHtml();
    }
  }

  async function completeReminder(id) {
    if (!activeClient) return;
    try {
      await request("complete_reminder", activeClient.id, { reminderId: id });
      const reminder = profileData.reminders.find((row) => String(row.id) === String(id));
      if (reminder) {
        reminder.status = "completed";
        reminder.completed_at = new Date().toISOString();
      }
      renderRemindersIfActive();
      toast("Lembrete concluído.", "success");
    } catch (error) { toast(error.message, "error"); }
  }

  async function toggleChecklistItem(checklistId, itemId) {
    if (!activeClient) return;
    const checklist = profileData.checklists.find((row) => String(row.id) === String(checklistId));
    if (!checklist || !Array.isArray(checklist.items)) return;
    const items = checklist.items.map((item) => String(item.id) === String(itemId)
      ? { ...item, completed: !item.completed }
      : { ...item });
    try {
      const result = await request("update_checklist", activeClient.id, {
        checklistId: checklist.id, version: Number(checklist.version), items
      });
      Object.assign(checklist, result.checklist);
      renderChecklists();
      toast("Checklist atualizado.", "success");
    } catch (error) {
      toast(error.message, "error");
      try {
        const result = await request("load", activeClient.id, {});
        profileData = { ...profileData, ...result };
        renderChecklists();
      } catch (_) {}
    }
  }

  async function onFormSubmit(event) {
    const form = event.target.closest("form[data-cp-form]");
    if (!form || !activeClient) return;
    event.preventDefault();
    const formData = new FormData(form);
    const workOrderId = String(formData.get("workOrderId") || "") || undefined;
    const submit = form.querySelector('button[type="submit"]');
    if (submit) { submit.disabled = true; submit.textContent = "Salvando…"; }
    setSaveState("Salvando");
    try {
      if (form.dataset.cpForm === "note") {
        const result = await request("create_note", activeClient.id, {
          content: String(formData.get("content") || ""),
          workOrderId
        });
        profileData.notes.unshift(result.note);
        form.reset();
        toast("Anotação salva.", "success");
        renderNotes();
      } else if (form.dataset.cpForm === "reminder") {
        const localValue = String(formData.get("dueAt") || "");
        const dueAt = new Date(localValue);
        if (!Number.isFinite(dueAt.getTime())) throw new Error("Informe uma data e hora válidas.");
        const result = await request("create_reminder", activeClient.id, {
          title: String(formData.get("title") || ""),
          details: String(formData.get("details") || ""),
          dueAt: dueAt.toISOString(),
          workOrderId
        });
        profileData.reminders.push(result.reminder);
        form.reset();
        const dateInput = form.querySelector('[name="dueAt"]');
        if (dateInput) dateInput.value = toLocalDateTime();
        toast("Lembrete criado. O alerta será exibido no DBS Control quando chegar o horário.", "success");
        renderReminders();
      } else if (form.dataset.cpForm === "checklist") {
        const items = String(formData.get("items") || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        if (items.length > 30) throw new Error("O checklist aceita até 30 itens.");
        if (!items.length) throw new Error("Informe ao menos um item.");
        const result = await request("create_checklist", activeClient.id, {
          title: String(formData.get("title") || ""), checklistItems: items, workOrderId
        });
        profileData.checklists.unshift(result.checklist);
        form.reset();
        toast("Checklist criado.", "success");
        renderChecklists();
      } else if (form.dataset.cpForm === "part") {
        const result = await request("create_part_followup", activeClient.id, {
          partLabel: String(formData.get("partLabel") || ""),
          referenceCode: String(formData.get("referenceCode") || ""),
          partId: String(formData.get("partId") || "") || undefined,
          quantity: Number(formData.get("quantity") || 1),
          notes: String(formData.get("notes") || ""),
          workOrderId
        });
        profileData.partFollowups.unshift(result.partFollowup);
        form.reset();
        const qty = form.querySelector('[name="quantity"]');
        if (qty) qty.value = "1";
        toast("Peça registrada para acompanhamento. Nenhuma movimentação de estoque foi feita.", "success");
        renderParts();
      }
      refreshSummary();
      setSaveState("Salvo");
    } catch (error) {
      toast(error.message || "Não foi possível salvar.", "error");
      setSaveState("Não salvo");
    } finally {
      if (submit) { submit.disabled = false; submit.textContent = ({
        note: "Salvar anotação", reminder: "Criar lembrete", checklist: "Criar checklist", part: "Registrar peça"
      })[form.dataset.cpForm] || "Salvar"; }
    }
  }

  async function onControlChange(event) {
    const select = event.target.closest("[data-cp-part-status]");
    if (!select || !activeClient) return;
    const part = profileData.partFollowups.find((row) => String(row.id) === String(select.dataset.cpPartStatus));
    if (!part) return;
    select.disabled = true;
    try {
      const result = await request("update_part_followup", activeClient.id, {
        partFollowupId: part.id,
        status: select.value,
        notes: part.notes || ""
      });
      Object.assign(part, result.partFollowup);
      toast("Situação da peça atualizada.", "success");
      refreshSummary();
      renderParts();
    } catch (error) {
      select.value = part.status;
      toast(error.message, "error");
    } finally { select.disabled = false; }
  }

  document.addEventListener("click", (event) => {
    const openButton = event.target.closest(".dbs-cp-open");
    if (openButton) void openProfile(openButton.dataset.clientId);
    const action = event.target.closest("[data-cp-action]");
    if (!action) return;
    if (action.dataset.cpAction === "enable-notifications") {
      if (!("Notification" in window)) {
        toast("Este navegador não oferece notificações para o DBS Control.", "warning");
        return;
      }
      Notification.requestPermission().then((permission) => {
        if (permission === "granted") {
          toast("Notificações ativadas neste navegador.", "success");
          void pollDueReminders();
        } else toast("A permissão de notificação não foi concedida.", "warning");
      });
    } else if (action.dataset.cpAction === "retry-load" && activeClient) {
      void openProfile(activeClient.id);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!document.getElementById("dbs-client-activity-center")?.hidden) closeActivityCenter();
    else if (!document.getElementById("dbs-client-profile-modal")?.hidden) closeProfile();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      installClientRenderHook();
      startReminderPolling();
    }, { once: true });
  } else {
    installClientRenderHook();
    startReminderPolling();
  }
  window.addEventListener("load", () => {
    installClientRenderHook();
    startReminderPolling();
  }, { once: true });
  [120, 500, 1200].forEach((delay) => window.setTimeout(installClientRenderHook, delay));
  window.dbsOpenClientProfile = openProfile;
})();