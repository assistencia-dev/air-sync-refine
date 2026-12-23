import { DBS_CONTROL_ADMIN_ROLES, isDbsControlAdminRole, isDbsControlRoleAllowed } from "@/lib/dbs-control-role-policy";
import { createServerFn } from "@tanstack/react-start";
import { isValidIsoCalendarDate, normalizeBrazilianTaxId } from "@/lib/dbs-inventory.validation";
import { validateUploadFile } from "@/lib/upload-validation";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin as typedSupabaseAdmin } from "@/integrations/supabase/client.server";

// Loosely typed on purpose: the generated types.ts is regenerated from the connected Cloud
// backend, which lacks tables/RPCs of the official schema. Runtime errors are still surfaced
// explicitly by each query's `error` result, so typing drift never breaks the build.
const supabaseAdmin = typedSupabaseAdmin as unknown as SupabaseClient<any, any, any>;

type DbsControlUser = {
  id: string;
  company_id: string | null;
  role_key: string;
  status: string;
  created_by?: string | null;
  collaboratorEmployee?: any;
};

type DeleteDbsControlWorkOrderInput = {
  requestId?: string;
  workOrderId?: string;
  protocol?: string;
};

async function requireDbsControlUser(context: { userId: string }) {
  const { data, error } = await supabaseAdmin
    .from("users")
    .select("id, company_id, role_key, status, created_by")
    .eq("auth_id", context.userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data || data.status !== "ativo") throw new Error("Usuário inativo ou não encontrado.");

  if (!isDbsControlRoleAllowed(data.role_key)) throw new Error("Acesso ao DBS CONTROL não autorizado.");

  const user = data as DbsControlUser;
  if (user.role_key === "COLABORADOR") {
    user.collaboratorEmployee = await getCollaboratorEmployee(String(user.id));
    if (!user.collaboratorEmployee) throw new Error("Funcionário sem acesso ativo ao DBS CONTROL.");
  }
  return user;
}

const DBS_CONTROL_TECHNICAL_RESPONSIBILITY_TABLE = "dbs_control_technical_responsibility_profiles";

async function loadDbsControlTechnicalResponsibility(scopeKey: string) {
  const { data, error } = await (supabaseAdmin as any)
    .from(DBS_CONTROL_TECHNICAL_RESPONSIBILITY_TABLE)
    .select("id,scope_key,responsible_name,professional_title,council,council_state,registration_number,art_number,art_service_scope,art_client_id,art_site_id,art_applies_globally,art_scope_description,art_valid_from,art_valid_until,art_records,version,updated_at")
    .eq("scope_key", scopeKey)
    .maybeSingle();

  if (error) {
    const code = String(error.code ?? "");
    const message = String(error.message ?? "");
    // A tela operacional continua abrindo enquanto a migração aditiva ainda
    // não foi aplicada no projeto oficial. A gravação informa que falta habilitar.
    if (code === "42P01" || code === "PGRST205" || /could not find the table|schema cache.*dbs_control_technical_responsibility_profiles/i.test(message)) return null;
    throw new Error("Falha ao carregar a responsabilidade técnica: " + message);
  }
  return data ?? null;
}


type CollaboratorBaseScope = {
  baseId: string | null;
  baseName: string | null;
  baseActive: boolean;
  canIssueWorkOrders: boolean;
  clientIds: string[];
  companyId: string | null;
};

async function resolveDbsControlScope(user: DbsControlUser, collaboratorScope?: Pick<CollaboratorBaseScope, "companyId"> | null) {
  if (user.company_id) return { scopeKey: `company:${user.company_id}`, ownerUserId: user.id, companyId: user.company_id };
  if (user.role_key !== "COLABORADOR") return { scopeKey: `user:${user.id}`, ownerUserId: user.id, companyId: null as string | null };
  // A collaborator can legitimately have users.company_id NULL while the RH
  // employee is bound to an active operational base. The base is the canonical
  // scope in that case; do not fall back to an arbitrary snapshot/admin.
  if (collaboratorScope?.companyId) {
    return {
      scopeKey: `company:${collaboratorScope.companyId}`,
      ownerUserId: user.created_by ?? user.id,
      companyId: collaboratorScope.companyId,
    };
  }
  if (user.created_by) {
    const { data: creator, error } = await supabaseAdmin.from("users").select("id, company_id, role_key, status").eq("id", user.created_by).maybeSingle();
    if (error) throw new Error(error.message);
    if (creator && creator.status === "ativo" && isDbsControlAdminRole(creator.role_key)) {
      return creator.company_id
        ? { scopeKey: `company:${creator.company_id}`, ownerUserId: creator.id, companyId: creator.company_id as string }
        : { scopeKey: `user:${creator.id}`, ownerUserId: creator.id, companyId: null as string | null };
    }
  }
  const { data: admins, error: adminError } = await supabaseAdmin.from("users").select("id, company_id, role_key").eq("status", "ativo").in("role_key", [...DBS_CONTROL_ADMIN_ROLES]);
  if (adminError) throw new Error(adminError.message);
  const ids = (admins ?? []).map((a: any) => String(a.id));
  const { data: snapshots, error: snapshotError } = ids.length
    ? await supabaseAdmin.from("dbs_control_snapshots").select("scope_key, owner_user_id, company_id, updated_at").in("owner_user_id", ids).order("updated_at", { ascending: false })
    : { data: [], error: null };
  if (snapshotError) throw new Error(snapshotError.message);
  const candidates = (snapshots ?? []).filter((row: any) => {
    const owner: any = (admins ?? []).find((a: any) => String(a.id) === String(row.owner_user_id));
    return !user.company_id || String(row.company_id ?? owner?.company_id ?? "") === String(user.company_id);
  });
  if (candidates.length === 1) {
    const row: any = candidates[0];
    const owner: any = (admins ?? []).find((a: any) => String(a.id) === String(row.owner_user_id));
    return { scopeKey: String(row.scope_key), ownerUserId: String(row.owner_user_id), companyId: (row.company_id ?? owner?.company_id ?? null) as string | null };
  }
  if (candidates.length > 1) throw new Error("Há mais de uma base administrativa possível. Vincule o colaborador à empresa correta no RH.");
  throw new Error("A base compartilhada ainda não foi criada pela administração. Os dados locais foram preservados.");
}

function normalizeState(state: Record<string, unknown>) {
  return {
    ...state,
    tecnicos: Array.isArray(state.tecnicos) ? state.tecnicos : [],
    clientes: Array.isArray(state.clientes) ? state.clientes : [],
    equipamentos: Array.isArray(state.equipamentos) ? state.equipamentos : [],
    pecas: Array.isArray(state.pecas) ? state.pecas : [],
    servicos: Array.isArray(state.servicos) ? state.servicos : [],
    compras: Array.isArray(state.compras) ? state.compras : [],
    ordens: Array.isArray(state.ordens) ? state.ordens : [],
    sites: Array.isArray(state.sites) ? state.sites : [],
    locais: Array.isArray(state.locais) ? state.locais : [],
  };
}

async function getCollaboratorEmployee(userId: string) {
  const { data: user, error: userError } = await supabaseAdmin
    .from("users")
    .select("id, email, company_id")
    .eq("id", userId)
    .maybeSingle();
  if (userError) throw new Error(userError.message);

  const direct = await supabaseAdmin
    .from("rh_employees")
    .select("id, full_name, unit, is_active, registration_data, dbs_control_base_id, dbs_control_can_issue_work_orders")
    .eq("ponto_portal_user_id", userId)
    .eq("dbs_control_access_enabled", true)
    .eq("is_active", true)
    .order("updated_at", { ascending: false })
    .limit(1);

  if (direct.error) throw new Error(direct.error.message);

  let data = direct.data?.[0] ?? null;
  if (!data) {
    const access = await supabaseAdmin
      .from("rh_employee_access")
      .select("employee_id")
      .eq("user_id", userId)
      .eq("access_enabled", true)
      .order("updated_at", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(1);

    if (access.error) throw new Error(access.error.message);
    if (access.data?.[0]?.employee_id) {
      const fallback = await supabaseAdmin
        .from("rh_employees")
        .select("id, full_name, unit, is_active, registration_data, dbs_control_access_enabled, dbs_control_base_id, dbs_control_can_issue_work_orders")
        .eq("id", access.data[0].employee_id)
        .eq("is_active", true)
        .order("updated_at", { ascending: false })
        .limit(1);
      if (fallback.error) throw new Error(fallback.error.message);
      if (fallback.data?.[0]?.dbs_control_access_enabled) {
        data = fallback.data[0];
      }
    }
  }

  if (!data) return null;
  const registrationEmail = String((data.registration_data as Record<string, unknown> | null)?.email ?? "").trim().toLowerCase();
  return {
    ...data,
    login_email: String(user?.email ?? "").trim().toLowerCase() || registrationEmail || null,
    user_company_id: user?.company_id ?? null,
  };
}

async function getCollaboratorBaseScope(employee: any) {
  const baseId = String(employee?.dbs_control_base_id ?? "").trim();
  if (!baseId) return { baseId: null, baseName: null, baseActive: false, canIssueWorkOrders: false, clientIds: [] as string[], companyId: employee?.user_company_id ?? null };
  const [baseResult, linksResult] = await Promise.all([
    (supabaseAdmin as any).from("dbs_control_bases").select("id, company_id, name, status").eq("id", baseId).maybeSingle(),
    (supabaseAdmin as any).from("dbs_control_base_clients").select("client_id").eq("base_id", baseId),
  ]);
  if (baseResult.error) throw new Error(baseResult.error.message);
  if (linksResult.error) throw new Error(linksResult.error.message);
  if (baseResult.data?.company_id && employee?.user_company_id && String(baseResult.data.company_id) !== String(employee.user_company_id)) {
    // A configured base from another company is not equivalent to no base.
    // Keep its ID bound so downstream filters enforce an empty scope instead
    // of falling back to legacy assigned-work-order access.
    return { baseId, baseName: null, baseActive: false, canIssueWorkOrders: false, clientIds: [] as string[], companyId: null };
  }
  // Status é normalizado para tolerar valores legados com caixa/espaços
  // diferentes sem relaxar a regra de base ativa.
  const active = normalizeDbsStatus(baseResult.data?.status) === "ativo";
  const clientIds: string[] = active
    ? [...new Set<string>((linksResult.data ?? [])
      .map((row: any) => String(row.client_id ?? "").trim())
      .filter(Boolean))]
    : [];
  return {
    // Preserve the configured base ID even when it is inactive. The caller
    // must be able to distinguish “no base configured” from “base disabled”
    // and must not fall back to showing assigned OS from another scope.
    baseId,
    baseName: active ? String(baseResult.data?.name ?? "").trim() : null,
    baseActive: active,
    canIssueWorkOrders: Boolean(active && employee?.dbs_control_can_issue_work_orders),
    clientIds,
    companyId: (baseResult.data?.company_id ?? employee?.user_company_id ?? null) as string | null,
  };
}

function isWorkOrderHiddenFromCollaborator(order: any): boolean {
  if (!order || typeof order !== "object") return true;
  if (order.deleted_at || order.deletedAt || order.excluidaEm || order.arquivadaEm) return true;
  const status = String(order.status ?? order.situacao ?? order.statusOS ?? "")
    .trim()
    .toLocaleLowerCase("pt-BR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  return status.includes("cancelad");
}

function stripOperationalCostFields(record: any) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return record;

  const {
    custo,
    cost,
    cost_cents,
    costCents,
    unit_cost,
    unit_cost_cents,
    unitCostCents,
    total_cost_cents,
    parts_cost_cents,
    partsCostCents,
    custoPecas,
    lucroBruto,
    revenue_cents,
    revenueCents,
    financial_status,
    revenue_entry_id,
    revenue_reversal_entry_id,
    venda,
    sale_cents,
    saleCents,
    unit_cents,
    unitCents,
    unit_sale_cents,
    total_cents,
    totalCents,
    valor,
    stock_quantity,
    stockQuantity,
    reserved_quantity,
    reservedQuantity,
    // `qtd` is the quantity actually used on this OS part link; retain it.
    ...safe
  } = record;

  return safe;
}

function stripCollaboratorPartCatalogBalances(record: any) {
  const safe = stripOperationalCostFields(record);
  if (!safe || typeof safe !== "object" || Array.isArray(safe)) return safe;
  const catalog: Record<string, any> = { ...(safe as any) };
  // "qtd" is stock quantity on the catalogue row, but is the consumed
  // quantity on an OS part link; strip it only from the catalogue projection.
  delete catalog.qtd;
  return catalog;
}

function filterCollaboratorState(
  state: Record<string, unknown>,
  employeeId: string,
  loginEmail?: string | null,
  scope: { baseId?: string | null; baseActive?: boolean; clientIds?: string[]; canIssueWorkOrders?: boolean } = {},
) {
  const normalized = normalizeState(state);
  const normalizedEmail = String(loginEmail ?? "").trim().toLowerCase();
  const technicians = (normalized.tecnicos as any[]).filter((tech) =>
    String(tech?.employeeId ?? "") === employeeId ||
    (normalizedEmail && String(tech?.email ?? "").trim().toLowerCase() === normalizedEmail)
  );
  const technicianIds = new Set(technicians.map((tech) => String(tech.id)));

  // employeeId é a referência canônica. tecnicoId continua sendo aceito para
  // preservar OS antigas que ainda não receberam o vínculo central do RH.
  const hasBoundBase = Boolean(String(scope.baseId ?? "").trim());
  const baseIsActive = scope.baseActive !== false;
  const scopedClientIds = new Set((scope.clientIds ?? []).map((id) => String(id).trim()).filter(Boolean));
  const orders = (normalized.ordens as any[])
    .filter((order) =>
      !isWorkOrderHiddenFromCollaborator(order) && (
        String(order?.employeeId ?? "") === employeeId ||
        technicianIds.has(String(order?.tecnicoId))
      )
    )
    .filter((order) => {
      // A collaborator with a configured base may only see OS whose client is
      // explicitly linked to that base. An inactive base is an empty scope.
      if (!hasBoundBase) return true;
      if (!baseIsActive) return false;
      const clientId = String(order?.clienteId ?? order?.client_id ?? "").trim();
      return clientId.length > 0 && scopedClientIds.has(clientId);
    })
    .map((order) => ({
      ...stripOperationalCostFields(order),
      employeeId: String(order?.employeeId ?? "") === employeeId
        ? order.employeeId
        : employeeId,
      pecasUsadas: (Array.isArray(order?.pecasUsadas) ? order.pecasUsadas : [])
        .map((part: any) => stripOperationalCostFields(part)),
    }));
  const clientIds = new Set([
    ...orders.map((order) => String(order?.clienteId)).filter(Boolean),
    ...(scope.canIssueWorkOrders ? (scope.clientIds ?? []).map(String) : []),
  ]);
  const equipmentIds = new Set<string>();
  for (const order of orders) {
    if (order?.equipamentoId != null) equipmentIds.add(String(order.equipamentoId));
    for (const equipmentId of Array.isArray(order?.equipamentosIds) ? order.equipamentosIds : []) {
      if (equipmentId != null) equipmentIds.add(String(equipmentId));
    }
  }
  const serviceIds = new Set(orders.map((order) => String(order?.servicoId)).filter(Boolean));

  const partsUsed = new Set<string>();
  for (const order of orders) {
    for (const part of Array.isArray(order?.pecasUsadas) ? order.pecasUsadas : []) {
      if (part?.id != null) partsUsed.add(String(part.id));
    }
  }

  return {
    ...normalized,
    tecnicos: technicians,
    ordens: orders,
    clientes: (normalized.clientes as any[]).filter((item) => clientIds.has(String(item?.id))),
    equipamentos: (normalized.equipamentos as any[]).filter((item) => {
      const clientId = String(item?.clienteId ?? item?.client_id ?? "").trim();
      if (hasBoundBase && (!baseIsActive || !scopedClientIds.has(clientId))) return false;
      return equipmentIds.has(String(item?.id)) || (scope.canIssueWorkOrders && clientIds.has(clientId));
    }),
    servicos: scope.canIssueWorkOrders
      ? (normalized.servicos as any[])
      : (normalized.servicos as any[]).filter((item) => serviceIds.has(String(item?.id))),
    sites: (normalized.sites as any[]).filter((item) => {
      const clientId = String(item?.clienteId ?? item?.client_id ?? "").trim();
      return (!hasBoundBase || (baseIsActive && scopedClientIds.has(clientId))) && clientIds.has(clientId);
    }),
    locais: (normalized.locais as any[]).filter((item) => {
      const clientId = String(item?.clienteId ?? item?.client_id ?? "").trim();
      return (!hasBoundBase || (baseIsActive && scopedClientIds.has(clientId))) && clientIds.has(clientId);
    }),
    pecas: (normalized.pecas as any[])
      .filter((item) => partsUsed.has(String(item?.id)))
      .map((item) => stripCollaboratorPartCatalogBalances(item)),
    compras: [],
  };
}

function mergeAppendOnlyCollaboratorObservations(currentOrder: any, incomingOrder: any) {
  const merged: Record<string, string> = {};
  const fields = ["observacao", "observacaoTecnico", "observacaoComplementarTecnico"];

  for (const field of fields) {
    const currentValue = currentOrder?.[field];
    const incomingValue = incomingOrder?.[field];
    if (currentValue != null && typeof currentValue !== "string") continue;
    if (typeof incomingValue !== "string") continue;

    const existing = String(currentValue ?? "").trim();
    const incoming = incomingValue.trim();
    if (!incoming || incoming === existing) continue;

    // Normal client update: the submitted history extends the stored history.
    if (existing ? incoming.startsWith(`${existing}\n\n[`) : incoming.startsWith("[")) {
      merged[field] = incoming;
      continue;
    }

    // Concurrent update: keep the server history and append only new timestamped entries.
    const knownEntries = new Set(existing.split(/\n\n/).map((entry) => entry.trim()).filter(Boolean));
    const additions = incoming
      .split(/\n\n/)
      .map((entry) => entry.trim())
      .filter((entry) => /^\[[^\]]+\]\s+/.test(entry) && !knownEntries.has(entry));
    if (additions.length) merged[field] = [existing, ...additions].filter(Boolean).join("\n\n");
  }

  return merged;
}

function normalizeDbsStatus(value: unknown): string {
  return String(value ?? "").trim().toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function mergeDbsRecord(canonical: Record<string, unknown>, current: Record<string, unknown> | undefined) {
  if (!current) return { ...canonical };
  // A tabela operacional é a fonte de verdade para campos que ela armazena.
  // O snapshot legado só pode completar campos canônicos vazios; nunca pode
  // substituir status, conclusão, assinatura ou observação já gravados no banco.
  const merged: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(canonical)) {
    if (value !== null && value !== undefined && !(typeof value === "string" && value.trim() === "")) {
      merged[key] = value;
    } else if (!(key in merged) || merged[key] === null || merged[key] === undefined || (typeof merged[key] === "string" && (merged[key] as string).trim() === "")) {
      merged[key] = value;
    }
  }
  return merged;
}

type DbsControlHydrationScope = {
  employeeId?: string;
  baseId?: string | null;
  baseActive?: boolean;
  clientIds?: string[];
  canIssueWorkOrders?: boolean;
};

async function fetchAllDbsControlWorkOrders(scope: DbsControlHydrationScope = {}) {
  // Keyset/cursor pagination: never use offset for the operational list. UUID
  // ordering is stable and avoids scanning/skipping thousands of rows as the
  // operation receives new OS records.
  const rows: any[] = [];
  const pageSize = 500;
  let cursor: string | null = null;

  for (;;) {
    let query = supabaseAdmin
      .from("dbs_control_work_orders")
      .select("id,protocol,protocolo,client_id,site_id,assigned_employee_id,created_by_user_id,service_id,type,priority,status,scheduled_at,started_at,completed_at,sla_deadline,description,technical_opinion,diagnostico,observation,servico_executado,latitude,longitude,signature_name,signature_data,assinatura_path,signature_path,execution_checklist,completion_status_code,geolocation_captured_at,total_cents,version,idempotency_key,deleted_at,created_at,updated_at")
      .order("id", { ascending: true })
      .limit(pageSize);

    if (scope.employeeId) query = query.eq("assigned_employee_id", scope.employeeId);
    if (scope.baseId) {
      const scopedClientIds = (scope.baseActive === false ? [] : (scope.clientIds ?? []))
        .map(String)
        .filter(Boolean);
      // The base scope is a server-side data boundary. Do not fetch an OS
      // outside the linked client IDs and hope to hide it later in React.
      if (!scopedClientIds.length) return { data: [], error: null };
      query = query.in("client_id", scopedClientIds);
    }
    if (cursor) query = query.gt("id", cursor);

    const { data, error } = await query;
    if (error) return { data: null, error };

    const page = data ?? [];
    rows.push(...page);
    if (page.length < pageSize) break;

    const nextCursor = String(page[page.length - 1]?.id ?? "").trim();
    if (!nextCursor || nextCursor === cursor) {
      return { data: null, error: new Error("Paginação por cursor não avançou; leitura interrompida por segurança.") };
    }
    cursor = nextCursor;
  }

  return { data: rows, error: null };
}

async function hydrateDbsControlStateFromCanonicalDb(
  state: Record<string, unknown>,
  companyId: string | null,
  scopeKey?: string,
  collaboratorScope?: DbsControlHydrationScope,
) {
  if (!companyId && !scopeKey) return normalizeState(state);

  // Em modo colaborador, primeiro buscamos somente as OS atribuídas. Os IDs
  // dos clientes dessas OS são adicionados ao escopo da base antes das demais
  // consultas, evitando transportar milhares de clientes/equipamentos do
  // administrativo para um celular que precisa de dezenas.
  const scopedEmployeeId = String(collaboratorScope?.employeeId ?? "").trim();
  const isScopedCollaborator = Boolean(scopedEmployeeId);
  const ordersResult = await fetchAllDbsControlWorkOrders(
    isScopedCollaborator
      ? {
          employeeId: scopedEmployeeId,
          baseId: collaboratorScope?.baseId ?? null,
          baseActive: collaboratorScope?.baseActive,
          clientIds: collaboratorScope?.clientIds ?? [],
        }
      : {},
  );
  if (ordersResult.error) throw new Error(ordersResult.error.message);
  const orderRows = ordersResult.data ?? [];
  const scopedClientIds = isScopedCollaborator
    ? [...new Set([
        ...(collaboratorScope?.clientIds ?? []).map(String),
        // Legacy collaborators without a configured base can still execute
        // only their assigned OS. Once a base exists, never expand the scope
        // from OS rows returned by the database.
        ...(!collaboratorScope?.baseId
          ? orderRows.map((row: any) => String(row?.client_id ?? "")).filter(Boolean)
          : []),
      ])]
    : [];
  const scopedOrderIds = isScopedCollaborator ? orderRows.map((row: any) => String(row.id)) : [];
  const scopedServiceIds = isScopedCollaborator ? [...new Set(orderRows.map((row: any) => String(row?.service_id ?? "")).filter(Boolean))] : [];
  const noRows = { data: [], error: null };
  const inScope = (values: string[]) => values.length > 0;

  const [
    clientsResult,
    sitesResult,
    equipmentResult,
    servicesResult,
    partsResult,
    employeesResult,
    orderEquipmentResult,
    orderPartsResult,
    purchasesResult,
    purchaseItemsResult,
    workOrderFinancialsResult,
    legacyRecordsResult,
    legacyMapResult,
  ] = await Promise.all([
    (() => {
      const query = supabaseAdmin.from("dbs_control_clients")
        .select("id,legal_name,trade_name,cnpj,phone,email,notes,address,contact_name,status,archived_at,deleted_at,updated_at");
      return isScopedCollaborator
        ? (inScope(scopedClientIds) ? query.in("id", scopedClientIds) : noRows)
        : query;
    })(),
    (async () => {
      const baseSelect = "id,client_id,name,address_json,contact_name,contact_phone,contact_email,notes,status,updated_at";
      const mapSelect = "id,client_id,name,address_json,map_latitude,map_longitude,map_geocoded_at,map_geocode_provider,map_geocode_status,contact_name,contact_phone,contact_email,notes,status,updated_at";
      const querySites = (columns: string) => {
        const query = supabaseAdmin.from("dbs_control_sites").select(columns);
        return isScopedCollaborator
          ? (inScope(scopedClientIds) ? query.in("client_id", scopedClientIds) : noRows)
          : query;
      };
      const withMapCoordinates = await querySites(mapSelect);
      if (!withMapCoordinates.error) return withMapCoordinates;

      // Keep the current DBS CONTROL available during an additive rollout:
      // older databases do not have the optional map cache columns yet.
      const message = String(withMapCoordinates.error.message ?? "");
      const missingCoordinatesSchema =
        /map_(?:latitude|longitude|geocoded_at|geocode_provider|geocode_status)/i.test(message)
        && /(column|schema cache|does not exist|could not find|not found)/i.test(message);
      return missingCoordinatesSchema ? querySites(baseSelect) : withMapCoordinates;
    })(),
    (() => {
      const query = supabaseAdmin.from("dbs_control_equipment")
        .select("id,client_id,site_id,tag_code,equipment_type,brand,model,serial_number,capacity,environment,installation_date,status,technical_notes,updated_at");
      return isScopedCollaborator
        ? (inScope(scopedClientIds) ? query.in("client_id", scopedClientIds) : noRows)
        : query;
    })(),
    (() => {
      const query = supabaseAdmin.from("dbs_control_service_catalog")
        .select("id,name,description,estimated_hours,table_value_cents,status,updated_at");
      if (!isScopedCollaborator) return query;
      // Emissão precisa do catálogo ativo; execução sem emissão só precisa dos
      // serviços já vinculados às OS atribuídas.
      const ids = scopedServiceIds;
      if (!collaboratorScope?.canIssueWorkOrders && !inScope(ids)) return noRows;
      if (collaboratorScope?.canIssueWorkOrders && !inScope(ids)) return query.eq("status", "ativo");
      return collaboratorScope?.canIssueWorkOrders
        ? query.or(`status.eq.ativo,id.in.(${ids.join(",")})`)
        : query.in("id", ids);
    })(),
    (() => {
      const query = supabaseAdmin.from("dbs_control_parts")
        .select("id,sku,name,description,stock_quantity,cost_cents,sale_cents,supplier_id,measure_unit_id,status,updated_at");
      return isScopedCollaborator ? noRows : query;
    })(),
    (() => {
      const query = supabaseAdmin.from("rh_employees")
        .select("id,full_name,is_active,source_system,source_key,registration_data,registry_employee_id,benefit_configured,updated_at");
      return isScopedCollaborator ? query.eq("id", scopedEmployeeId) : query;
    })(),
    (() => {
      const query = supabaseAdmin.from("dbs_control_work_order_equipment")
        .select("work_order_id,equipment_id");
      return isScopedCollaborator
        ? (inScope(scopedOrderIds) ? query.in("work_order_id", scopedOrderIds) : noRows)
        : query;
    })(),
    (() => {
      const query = supabaseAdmin.from("dbs_control_work_order_parts")
        .select(isScopedCollaborator
          ? "work_order_id,part_id,quantity,unit_cents,consumption_status"
          : "work_order_id,part_id,quantity,unit_cents,cost_cents,consumption_status");
      return isScopedCollaborator
        ? (inScope(scopedOrderIds) ? query.in("work_order_id", scopedOrderIds) : noRows)
        : query;
    })(),
    (() => {
      const query = (supabaseAdmin as any).from("dbs_control_purchases")
        .select("id,supplier_name,document_number,purchase_date,status,payment_status,approval_status,approved_by,approved_at,rejected_by,rejected_at,rejection_reason,version,total_cents,paid_cents,ledger_entry_id,receipt_ledger_entry_id,idempotency_key,legacy_key,created_at,updated_at");
      return isScopedCollaborator ? noRows : query.eq("scope_key", scopeKey);
    })(),
    (() => {
      const query = (supabaseAdmin as any).from("dbs_control_purchase_items")
        .select("purchase_id,part_id,quantity,unit_cost_cents,total_cents");
      return isScopedCollaborator ? noRows : query;
    })(),
    (() => {
      const query = (supabaseAdmin as any).from("dbs_control_work_order_financials")
        .select(isScopedCollaborator
          ? "work_order_id,status,updated_at"
          : "work_order_id,revenue_cents,parts_cost_cents,status,revenue_entry_id,revenue_reversal_entry_id,updated_at");
      if (!isScopedCollaborator) return query;
      return inScope(scopedOrderIds) ? query.in("work_order_id", scopedOrderIds) : noRows;
    })(),
    scopeKey
      ? supabaseAdmin.from("dbs_control_entity_records")
        .select("entity_type,record_key,payload,version,updated_at")
        .eq("scope_key", scopeKey)
        .is("deleted_at", null)
      : Promise.resolve({ data: [], error: null }),
    scopeKey
      ? supabaseAdmin.from("dbs_control_legacy_id_map")
        .select("entity_type,legacy_key,canonical_id")
        .eq("scope_key", scopeKey)
      : Promise.resolve({ data: [], error: null }),
  ]);

  // Colaboradores não recebem o catálogo inteiro. Buscamos somente as peças
  // já referenciadas nas OS filtradas por funcionário/base; assim o celular
  // exibe nome e SKU sem revelar custos, preços, saldo ou fornecedores globais.
  let scopedPartsResult: any = partsResult;
  if (isScopedCollaborator) {
    const scopedPartIds = [...new Set((orderPartsResult.data ?? [])
      .map((row: any) => String(row?.part_id ?? "").trim())
      .filter(Boolean))];
    scopedPartsResult = scopedPartIds.length
      ? await supabaseAdmin.from("dbs_control_parts")
        .select("id,sku,name,description,status,updated_at")
        .in("id", scopedPartIds)
      : noRows;
  }

  const results = [
    clientsResult,
    sitesResult,
    equipmentResult,
    servicesResult,
    scopedPartsResult,
    employeesResult,
    ordersResult,
    orderEquipmentResult,
    orderPartsResult,
    purchasesResult,
    purchaseItemsResult,
    workOrderFinancialsResult,
    legacyRecordsResult,
    legacyMapResult,
  ];
  const firstError = results.find((result) => result.error)?.error;
  if (firstError) throw new Error(firstError.message);

  // A classificação retroativa é um metadado administrativo vindo da trilha append-only.
  // A hidratação do colaborador não recebe esse marcador.
  const retroactiveConfirmationsByOrderId = new Map<string, Record<string, unknown>>();
  if (!isScopedCollaborator && orderRows.length) {
    const orderIds = orderRows.map((row: any) => String(row.id)).filter(Boolean);
    for (let offset = 0; offset < orderIds.length; offset += 100) {
      const batch = orderIds.slice(offset, offset + 100);
      const { data: retroactiveEvents, error: retroactiveError } = await (supabaseAdmin as any)
        .from("dbs_control_work_order_events")
        .select("work_order_id,details,created_at")
        .eq("event_type", "work_order_backdated_created")
        .in("work_order_id", batch);
      if (retroactiveError) throw new Error("Falha ao carregar os indicadores administrativos de emissão retroativa: " + retroactiveError.message);
      for (const event of retroactiveEvents ?? []) {
        const details = event?.details && typeof event.details === "object" ? event.details as Record<string, unknown> : {};
        const patch = details.patch && typeof details.patch === "object" ? details.patch as Record<string, unknown> : {};
        const confirmation = patch.retroactive_confirmation && typeof patch.retroactive_confirmation === "object"
          ? patch.retroactive_confirmation as Record<string, unknown> : {};
        if (confirmation.confirmed === true) {
          retroactiveConfirmationsByOrderId.set(String(event.work_order_id), {
            confirmed: true,
            confirmedAt: String(confirmation.confirmed_at || event.created_at || ""),
            scheduledAt: String(confirmation.scheduled_at || ""),
          });
        }
      }
    }
  }

  const legacyIdMap = new Map<string, string>(
    (legacyMapResult.data ?? []).map((row: any) => [
      `${String(row.entity_type)}:${String(row.legacy_key)}`,
      String(row.canonical_id),
    ]),
  );
  const mapLegacyId = (entityType: string, value: unknown) => {
    const raw = String(value ?? "").trim();
    return raw ? (legacyIdMap.get(`${entityType}:${raw}`) ?? raw) : raw;
  };
  const remapLegacyState = (source: Record<string, unknown>) => {
    const next = { ...source } as Record<string, any>;
    const remap = (key: string, entityType: string, transform?: (item: any) => any) => {
      if (!Array.isArray(next[key])) return;
      next[key] = next[key].map((item: any) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return item;
        const mapped = { ...item, id: mapLegacyId(entityType, item.id) };
        return transform ? transform(mapped) : mapped;
      });
    };
    remap("clientes", "client");
    remap("sites", "site", (item) => ({ ...item, clienteId: mapLegacyId("client", item.clienteId ?? item.client_id) }));
    remap("locais", "site", (item) => ({ ...item, clienteId: mapLegacyId("client", item.clienteId ?? item.client_id) }));
    remap("equipamentos", "equipment", (item) => ({
      ...item,
      clienteId: mapLegacyId("client", item.clienteId ?? item.client_id),
      client_id: mapLegacyId("client", item.client_id ?? item.clienteId),
      siteId: mapLegacyId("site", item.siteId ?? item.localId ?? item.site_id),
      localId: mapLegacyId("site", item.localId ?? item.siteId ?? item.site_id),
    }));
    remap("servicos", "service");
    remap("pecas", "part");
    const remapOrder = (item: any) => ({
      ...item,
      id: mapLegacyId("work_order", item.id),
      clienteId: mapLegacyId("client", item.clienteId ?? item.client_id),
      client_id: mapLegacyId("client", item.client_id ?? item.clienteId),
      siteId: mapLegacyId("site", item.siteId ?? item.localId ?? item.site_id),
      localId: mapLegacyId("site", item.localId ?? item.siteId ?? item.site_id),
      servicoId: mapLegacyId("service", item.servicoId ?? item.service_id),
      equipamentoId: mapLegacyId("equipment", item.equipamentoId),
      equipamentosIds: Array.isArray(item.equipamentosIds)
        ? item.equipamentosIds.map((id: unknown) => mapLegacyId("equipment", id))
        : item.equipamentosIds,
      pecasUsadas: Array.isArray(item.pecasUsadas)
        ? item.pecasUsadas.map((part: any) => ({ ...part, id: mapLegacyId("part", part?.id) }))
        : item.pecasUsadas,
    });
    if (Array.isArray(next.ordens)) next.ordens = next.ordens.map(remapOrder);
    if (Array.isArray(next.osHistorico)) next.osHistorico = next.osHistorico.map(remapOrder);
    return next;
  };
  const current = remapLegacyState(normalizeState(state));
  const byId = (items: unknown[]): Map<string, any> => {
    const entries: Array<[string, any]> = [];
    for (const item of items as any[]) {
      const id = String(item?.id ?? "");
      if (id) entries.push([id, item]);
    }
    return new Map<string, any>(entries);
  };
  const mergeArray = (
    currentItems: unknown[],
    incomingItems: unknown[],
    options: { preserveCompletedWorkOrderStatus?: boolean } = {},
  ) => {
    const incomingById = byId(incomingItems);
    const result = (currentItems as any[]).map((item) => {
      const canonical = incomingById.get(String(item?.id ?? "")) ?? {};
      const merged = mergeDbsRecord(canonical, item);
      if (options.preserveCompletedWorkOrderStatus) {
        const isCompleted = (value: unknown) =>
          ["concluída", "concluida", "concluído", "concluido"].includes(
            String(value ?? "").trim().toLocaleLowerCase("pt-BR"),
          );
        // Uma conclusão já presente no snapshot não pode ser rebaixada por uma
        // linha canônica ainda desatualizada. Se o banco também confirma conclusão,
        // o status canônico continua prevalecendo.
        if (isCompleted(item?.status) && !isCompleted(canonical?.status)) {
          merged.status = item.status;
        }
      }
      return merged;
    });
    const currentIds = new Set(result.map((item) => String(item?.id ?? "")));
    for (const item of incomingItems as any[]) {
      const id = String(item?.id ?? "");
      if (id && !currentIds.has(id)) result.push(item);
    }
    return result;
  };

  const canonicalClients = (clientsResult.data ?? []).map((row: any) => ({
    id: String(row.id),
    nome: row.trade_name || row.legal_name || "Cliente sem nome",
    razaoSocial: row.legal_name || row.trade_name || "",
    nomeFantasia: row.trade_name || "",
    cnpj: row.cnpj || "",
    contato: row.contact_name || row.phone || row.email || "",
    telefone: row.phone || "",
    email: row.email || "",
    endereco: row.address || "",
    address: row.address || "",
    contact_name: row.contact_name || "",
    status: row.status || "ativo",
    archived_at: row.archived_at || null,
    deleted_at: row.deleted_at || null,
    observacoes: row.notes || "",
  }));

  const canonicalSites = (sitesResult.data ?? []).map((row: any) => ({
    id: String(row.id),
    clienteId: String(row.client_id),
    nome: row.name || "Local",
    // Preserve the original JSON address payload for route planners. The display
    // string below remains backward-compatible with existing forms and exports.
    address_json: row.address_json ?? null,
    endereco: row.address_json && typeof row.address_json === "object"
      ? String(row.address_json.texto || row.address_json.endereco || row.address_json.address || [
          row.address_json.logradouro || row.address_json.rua || row.address_json.street || row.address_json.street_name,
          row.address_json.numero || row.address_json.number || row.address_json.street_number,
          row.address_json.complemento || row.address_json.complement,
          row.address_json.bairro || row.address_json.neighborhood || row.address_json.district,
          row.address_json.cidade || row.address_json.city || row.address_json.municipio,
          row.address_json.uf || row.address_json.state || row.address_json.province,
          row.address_json.cep || row.address_json.postal_code || row.address_json.zip,
        ].filter(Boolean).join(", ")).trim()
      : String(row.address_json || ""),
    latitude: row.map_latitude == null ? null : Number(row.map_latitude),
    longitude: row.map_longitude == null ? null : Number(row.map_longitude),
    mapGeocodedAt: row.map_geocoded_at || null,
    mapGeocodeProvider: row.map_geocode_provider || null,
    mapGeocodeStatus: row.map_geocode_status || "pending",
    contato: row.contact_name || "",
    telefone: row.contact_phone || "",
    email: row.contact_email || "",
    observacoes: row.notes || "",
    status: row.status || "ativo",
  }));

  const canonicalEquipment = (equipmentResult.data ?? []).map((row: any) => {
    const technicalNotes = String(row.technical_notes || "");
    const refrigerant = technicalNotes.match(/(?:^|\r?\n)Gás refrigerante:\s*([^\r\n]+)/i)?.[1] || "";
    return {
      id: String(row.id),
      clienteId: String(row.client_id),
      siteId: row.site_id ? String(row.site_id) : null,
      localId: row.site_id ? String(row.site_id) : null,
      tag: row.tag_code || "",
      patrimonio: row.tag_code || "",
      codigo: row.tag_code || "",
      tipo: row.equipment_type || "",
      nome: row.equipment_type || row.model || "Equipamento",
      descricao: technicalNotes,
      marca: row.brand || "",
      fabricante: row.brand || "",
      modelo: row.model || "",
      serie: row.serial_number || "",
      numeroSerie: row.serial_number || "",
      capacidade: row.capacity || "",
      gas: refrigerant,
      tipoGas: refrigerant,
      ambiente: row.environment || "",
      localizacao: row.environment || "",
      dataInstalacao: row.installation_date || "",
      status: row.status || "ativo",
      observacoes: technicalNotes,
    };
  });

  const canonicalServices = (servicesResult.data ?? []).map((row: any) => ({
    id: String(row.id),
    nome: row.name || "Serviço",
    descricao: row.description || "",
    valor: Number(row.table_value_cents || 0) / 100,
    valorTabela: Number(row.table_value_cents || 0) / 100,
    horasEstimadas: row.estimated_hours ?? null,
    status: row.status || "ativo",
  }));

  const canonicalParts = (scopedPartsResult.data ?? []).map((row: any) => ({
    id: String(row.id),
    sku: row.sku || "",
    nome: row.name || "Peça",
    name: row.name || "Peça",
    descricao: row.description || "",
    ...(isScopedCollaborator ? {} : {
      qtd: Number(row.stock_quantity || 0),
      stock_quantity: Number(row.stock_quantity || 0),
      custo: Number(row.cost_cents || 0) / 100,
      venda: Number(row.sale_cents || 0) / 100,
      supplier_id: row.supplier_id ? String(row.supplier_id) : null,
      measure_unit_id: row.measure_unit_id ? String(row.measure_unit_id) : null,
    }),
    stock_source: "relational",
    status: row.status || "ativo",
  }));

  const canonicalPartById = new Map<string, any>(canonicalParts.map((part: any) => [String(part.id), part] as const));
  const purchaseItemsByPurchaseId = new Map<string, any[]>();
  for (const item of (purchaseItemsResult as any).data ?? []) {
    const purchaseId = String(item?.purchase_id ?? "").trim();
    if (!purchaseId) continue;
    const partId = String(item?.part_id ?? "").trim();
    const part = canonicalPartById.get(partId);
    const list = purchaseItemsByPurchaseId.get(purchaseId) ?? [];
    list.push({
      part_id: partId,
      sku: part?.sku || "",
      item: part?.nome || part?.name || "Peça",
      qtd: Number(item?.quantity || 0),
      quantity: Number(item?.quantity || 0),
      unit_cost_cents: Number(item?.unit_cost_cents || 0),
      total_cents: Number(item?.total_cents || 0),
    });
    purchaseItemsByPurchaseId.set(purchaseId, list);
  }

  // O cadastro central do RH é a única fonte de técnicos selecionáveis.
  // O snapshot legado pode conter pessoas repetidas, arquivadas ou sem vínculo;
  // preservamos OS e seus IDs, mas não reintroduzimos esses registros no catálogo.
  const technicianByEmployeeId = new Map<string, any>();
  for (const row of employeesResult.data ?? []) {
    const registration = row.registration_data && typeof row.registration_data === "object"
      ? row.registration_data as Record<string, unknown>
      : {};
    const isCentral = row.registry_employee_id === row.id
      || (!row.registry_employee_id && row.benefit_configured !== true);
    if (!isCentral || row.is_active !== true
      || registration.__deleted_at || registration.__dbs_control_deleted
      || registration.__dbs_control_archived_at) continue;
    const employeeId = String(row.id ?? "").trim();
    if (!employeeId) continue;
    technicianByEmployeeId.set(employeeId, {
      id: employeeId,
      employeeId,
      nome: row.full_name || "Colaborador",
      email: String(registration.email || "").trim().toLowerCase(),
      fone: registration.phone || registration.telefone || "",
      telefone: registration.phone || registration.telefone || "",
      posicao: registration.position || registration.cargo || "Técnico",
      sourceSystem: row.source_system || "",
      fieldControlId: row.source_key || "",
    });
  }
  const canonicalTechnicians = [...technicianByEmployeeId.values()];

  const statusMap: Record<string, string> = {
    pendente: "Pendente",
    aberta: "Aberta",
    em_atendimento: "Em atendimento",
    andamento: "Em atendimento",
    concluida: "Concluída",
    concluída: "Concluída",
    concluido: "Concluída",
    concluído: "Concluída",
    concluida_com_pendencia: "Concluída com pendência",
    concluída_com_pendência: "Concluída com pendência",
    pendencia: "Concluída com pendência",
    aguardando_peca: "Aguardando peça",
    aguardando_peça: "Aguardando peça",
    aguardando_aprovacao: "Aguardando aprovação",
    aguardando_aprovação: "Aguardando aprovação",
    retorno_necessario: "Retorno necessário",
    retorno_necessário: "Retorno necessário",
    cancelada: "Cancelada",
    cancelado: "Cancelada",
    aguardando_cliente: "Aguardando cliente",
  };

  const equipmentLinks = new Map<string, string[]>();
  for (const link of orderEquipmentResult.data ?? []) {
    const orderId = String((link as any).work_order_id);
    const equipmentId = String((link as any).equipment_id);
    const list = equipmentLinks.get(orderId) ?? [];
    if (!list.includes(equipmentId)) list.push(equipmentId);
    equipmentLinks.set(orderId, list);
  }

  const partLinks = new Map<string, any[]>();
  for (const link of orderPartsResult.data ?? []) {
    const orderId = String((link as any).work_order_id);
    const list = partLinks.get(orderId) ?? [];
    list.push({
      id: String((link as any).part_id),
      qtd: Number((link as any).quantity || 0),
      quantity: Number((link as any).quantity || 0),
      venda: Number((link as any).unit_cents || 0) / 100,
      unit_cents: (link as any).unit_cents ?? null,
      custo: Number((link as any).cost_cents || 0) / 100,
      cost_cents: (link as any).cost_cents ?? 0,
      consumption_status: (link as any).consumption_status || 'consumed',
    });
    partLinks.set(orderId, list);
  }

  const financialsByOrderId = new Map<string, any>();
  for (const financial of (workOrderFinancialsResult as any).data ?? []) {
    financialsByOrderId.set(String(financial?.work_order_id), financial);
  }

  const canonicalOrders = (ordersResult.data ?? []).map((row: any) => {
    const equipmentIds = equipmentLinks.get(String(row.id)) ?? [];
    const financial = financialsByOrderId.get(String(row.id));
    const revenueCents = financial ? Number(financial.revenue_cents || 0) : 0;
    const partsCostCents = financial ? Number(financial.parts_cost_cents || 0) : 0;
    const assignedEmployeeId = row.assigned_employee_id ? String(row.assigned_employee_id) : null;
    const mappedStatus = statusMap[String(row.status || "").trim().toLowerCase()] || row.status || "Em Atendimento";
    return {
      id: String(row.id),
      protocolo: row.protocolo || row.protocol || "",
      data: (row.scheduled_at || row.created_at) ? new Date(row.scheduled_at || row.created_at).toLocaleDateString("pt-BR") : "",
      dataCriacao: row.created_at || "",
      createdAt: row.created_at || null,
      retroactiveConfirmed: retroactiveConfirmationsByOrderId.has(String(row.id)),
      retroactiveConfirmation: retroactiveConfirmationsByOrderId.get(String(row.id)) || null,
      updatedAt: row.updated_at || null,
      createdByUserId: row.created_by_user_id || null,
      created_by_user_id: row.created_by_user_id || null,
      clienteId: String(row.client_id),
      siteId: row.site_id ? String(row.site_id) : null,
      localId: row.site_id ? String(row.site_id) : null,
      equipamentoId: equipmentIds[0] || null,
      equipamentosIds: equipmentIds,
      pecasUsadas: partLinks.get(String(row.id)) ?? [],
      tecnicoId: assignedEmployeeId,
      employeeId: assignedEmployeeId,
      servicoId: row.service_id ? String(row.service_id) : null,
      tipo: row.type || "corretiva",
      prioridade: row.priority || "normal",
      status: mappedStatus,
      scheduledAt: row.scheduled_at || null,
      startedAt: row.started_at || null,
      completedAt: row.completed_at || null,
      sla: row.sla_deadline || null,
      desc: row.description || "",
      diagnostico: row.diagnostico || row.technical_opinion || "",
      observacao: row.servico_executado || row.observation || "",
      trabalhoExecutado: row.servico_executado || row.observation || "",
      latitude: row.latitude ?? null,
      longitude: row.longitude ?? null,
      checklistTecnico: row.execution_checklist?.checklistTecnico ?? {},
      checklist: Array.isArray(row.execution_checklist?.checklist) ? row.execution_checklist.checklist : [],
      parametrosOperacionais: row.execution_checklist?.parametrosOperacionais ?? {},
      // O status relacional e o timestamp de conclusão são a fonte de
      // verdade. Algumas OS antigas têm completion_status_code desatualizado
      // mesmo com status=concluida e trilha de evento confirmando o fechamento.
      // Corrige a projeção de leitura sem reabrir nem alterar o documento.
      completionStatusCode: ["concluida", "concluída", "concluido", "concluído", "completed", "complete"]
        .includes(String(row.status ?? "").trim().toLocaleLowerCase("pt-BR"))
        ? "concluida"
        : (row.completion_status_code || null),
      geolocationCapturedAt: row.geolocation_captured_at || null,
      signature_name: row.signature_name || null,
      assinaturaStoragePath: row.assinatura_path || row.signature_path || null,
      assinatura: row.assinatura_path || row.signature_path ? null : (row.signature_data || null),
      deleted_at: row.deleted_at || null,
      excluidaEm: row.deleted_at || null,
      version: Number(row.version || 1),
      idempotency_key: row.idempotency_key || null,
      valor: Number(row.total_cents || 0) / 100,
      revenue_cents: revenueCents,
      parts_cost_cents: partsCostCents,
      custoPecas: partsCostCents / 100,
      lucroBruto: (revenueCents - partsCostCents) / 100,
      financial_status: financial?.status || "pending",
      revenue_entry_id: financial?.revenue_entry_id || null,
      revenue_reversal_entry_id: financial?.revenue_reversal_entry_id || null,
    };
  });

  const sites = mergeArray(Array.isArray((current as any).sites) ? (current as any).sites : [], canonicalSites);
  const locais = mergeArray(Array.isArray((current as any).locais) ? (current as any).locais : [], canonicalSites);

  // O snapshot conserva campos legados, mas não pode apagar uma conclusão já
  // registrada no banco operacional. O status canônico concluído sempre prevalece.
  const mergedOrders = mergeArray(current.ordens as unknown[], canonicalOrders, { preserveCompletedWorkOrderStatus: true }).map((merged: any) => {
    const canonical = canonicalOrders.find((order: any) =>
      String(order.id) === String(merged?.id) ||
      (String(order.protocolo ?? "").trim() &&
        String(order.protocolo ?? "").trim() === String(merged?.protocolo ?? "").trim())
    ) as any;
    if (!canonical) return merged;
    const canonicalCompleted = String(canonical.status ?? "").trim() === "Concluída";
    const snapshotCompleted = ["concluída", "concluida", "concluído", "concluido"].includes(
      String(merged?.status ?? "").trim().toLocaleLowerCase("pt-BR")
    );
    return {
      ...merged,
      status: canonicalCompleted ? "Concluída" : (snapshotCompleted ? merged.status : canonical.status),
      scheduledAt: canonical.scheduledAt ?? merged.scheduledAt ?? null,
      startedAt: canonical.startedAt ?? merged.startedAt ?? null,
      completedAt: canonical.completedAt ?? merged.completedAt ?? null,
      concluidoEm: canonical.completedAt ?? merged.concluidoEm ?? merged.completedAt ?? null,
      retroactiveConfirmed: canonical.retroactiveConfirmed === true,
      retroactiveConfirmation: canonical.retroactiveConfirmation ?? null,
      diagnostico: canonical.diagnostico || merged.diagnostico || "",
      observacao: canonical.observacao || merged.observacao || "",
      assinatura: canonical.assinatura || merged.assinatura || null,
      signature_name: canonical.signature_name || merged.signature_name || null,
      valor: canonical.valor ?? merged.valor,
    };
  });

  const legacyCompras = (legacyRecordsResult.data ?? [])
    .filter((row: any) => row.entity_type === "compra")
    .map((row: any) => ({ ...(row.payload && typeof row.payload === "object" ? row.payload : {}), version: row.version }));
  const relationalCompras = ((purchasesResult as any).data ?? []).map((row: any) => ({
    ...(() => {
      const items = purchaseItemsByPurchaseId.get(String(row.id)) ?? [];
      const first = items[0] ?? null;
      return {
        part_id: first?.part_id || null,
        itens: items,
        qtd: items.reduce((sum: number, item: any) => sum + Number(item?.quantity || 0), 0),
      };
    })(),
    // Keep the local legacy key as the UI identity so the canonical
    // relational row replaces (rather than duplicates) the optimistic row.
    id: String(row.legacy_key || row.id),
    purchase_id: String(row.id),
    fornecedor: row.supplier_name || "Fornecedor",
    item: purchaseItemsByPurchaseId.get(String(row.id))?.[0]?.item || row.document_number || "Compra de peças",
    valor: Number(row.total_cents || 0) / 100,
    status: row.status || "received",
    payment_status: row.payment_status || "unpaid",
    paid_cents: Number(row.paid_cents || 0),
    purchase_date: row.purchase_date || null,
    ledger_entry_id: row.ledger_entry_id || null,
    idempotency_key: row.idempotency_key || null,
    legacy_key: row.legacy_key || null,
    version: 1,
  }));
  const legacyOrcamentos = (legacyRecordsResult.data ?? [])
    .filter((row: any) => row.entity_type === "orcamento")
    .map((row: any) => ({ ...(row.payload && typeof row.payload === "object" ? row.payload : {}), version: row.version }));



  return {
    ...current,
    clientes: mergeArray(current.clientes as unknown[], canonicalClients),
    equipamentos: mergeArray(current.equipamentos as unknown[], canonicalEquipment),
    servicos: mergeArray(current.servicos as unknown[], canonicalServices),
    pecas: mergeArray(current.pecas as unknown[], canonicalParts),
    tecnicos: canonicalTechnicians,
    ordens: mergedOrders,
    compras: mergeArray(current.compras as unknown[], [...legacyCompras, ...relationalCompras]),
    orcamentos: mergeArray(Array.isArray((current as any).orcamentos) ? (current as any).orcamentos : [], legacyOrcamentos),
    sites,
    locais,
  };
}


const DBS_CONTROL_ATTACHMENT_BUCKET = "dbs-control-os";
const DBS_CONTROL_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
const DBS_CONTROL_ATTACHMENT_URL_TTL_MS = 50 * 60 * 1000;
const dbsControlAttachmentUrlCache = new Map<string, { url: string | null; expiresAt: number }>();

async function getDbsControlAttachmentSignedUrl(path: string) {
  const key = String(path ?? "").trim();
  if (!key) return null;
  const now = Date.now();
  const cached = dbsControlAttachmentUrlCache.get(key);
  if (cached && cached.expiresAt > now + 30_000) return cached.url;

  const { data, error } = await supabaseAdmin.storage
    .from(DBS_CONTROL_ATTACHMENT_BUCKET)
    .createSignedUrl(key, 3600);
  if (error) return null;

  const url = data?.signedUrl ?? null;
  if (url) {
    dbsControlAttachmentUrlCache.set(key, { url, expiresAt: now + DBS_CONTROL_ATTACHMENT_URL_TTL_MS });
    if (dbsControlAttachmentUrlCache.size > 2000) {
      for (const [cachedPath, entry] of dbsControlAttachmentUrlCache) {
        if (entry.expiresAt <= now) dbsControlAttachmentUrlCache.delete(cachedPath);
      }
      while (dbsControlAttachmentUrlCache.size > 2000) {
        const oldest = dbsControlAttachmentUrlCache.keys().next().value;
        if (!oldest) break;
        dbsControlAttachmentUrlCache.delete(oldest);
      }
    }
  }
  return url;
}
const DBS_CONTROL_ATTACHMENT_TYPES: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
};

function stripStoredAttachmentPayloads(state: Record<string, unknown>) {
  const next = normalizeState(state);
  next.ordens = (next.ordens as any[]).map((order) => {
    const copy = { ...order };
    if (copy.assinaturaStoragePath) copy.assinatura = null;
    if (copy.fotoAntesStoragePath) copy.fotoAntes = null;
    if (copy.fotoDepoisStoragePath) copy.fotoDepois = null;
    const stripSignedAttachmentLinks = (items: unknown) => Array.isArray(items) ? items.map((item: any) => {
      const attachment = { ...item };
      const storagePath = String(attachment.storagePath ?? attachment.storage_path ?? "").trim();
      if (storagePath) {
        for (const field of ["url", "signedUrl", "signed_url", "publicUrl", "public_url", "src", "dataUrl", "data_url", "data", "base64"]) {
          delete attachment[field];
        }
      }
      return attachment;
    }) : items;
    copy.fotos = stripSignedAttachmentLinks(copy.fotos);
    copy.anexos = stripSignedAttachmentLinks(copy.anexos);
    copy.attachments = stripSignedAttachmentLinks(copy.attachments);
    return copy;
  });
  return next;
}

async function hydrateStoredAttachmentUrls(state: Record<string, unknown>) {
  const next = normalizeState(state);
  const orders = Array.isArray(next.ordens) ? next.ordens as any[] : [];
  const orderIds = [...new Set(orders.map((order) => String(order?.id ?? "").trim()).filter((id) => isDbsControlUuid(id)))];

  // Keep the established storage-path hydration for legacy records and add
  // the relational attachment table as the durable source for photos/files.
  // IDs come only from the already scope-filtered work-order result, including
  // the employee/base boundary applied by fetchAllDbsControlWorkOrders.
  const attachmentRows: any[] = [];
  if (orderIds.length) {
    for (let offset = 0; offset < orderIds.length; offset += 100) {
      const batch = orderIds.slice(offset, offset + 100);
      for (let page = 0; ; page += 1) {
        const { data, error } = await supabaseAdmin
          .from("dbs_control_work_order_attachments")
          .select("id,work_order_id,storage_path,file_name,file_type,attachment_type,created_at")
          .in("work_order_id", batch)
          .order("created_at", { ascending: true })
          .range(page * 500, page * 500 + 499);
        if (error) {
          // Attachment hydration must never prevent the operational OS list
          // from loading. Existing path-based signatures/photos are still
          // hydrated below; the next cloud refresh retries this read.
          console.error("[DBS Control] Falha ao carregar anexos relacionais:", error.message);
          attachmentRows.length = 0;
          offset = orderIds.length;
          break;
        }
        const rows = data ?? [];
        attachmentRows.push(...rows);
        if (rows.length < 500) break;
      }
    }
  }

  // Superseded internal-reference attachments stay immutable in the audit trail,
  // but must not be shown beside the active replacement in the normal OS viewer/PDF.
  const supersededAttachmentIds = new Set<string>();
  let supersessionReadOk = true;
  // Não consulte a trilha de eventos para cada OS quando nenhuma das ordens
  // possui anexos que precisem ser comparados. Mantém a consulta completa
  // sempre que houver anexo relacional ou legado no snapshot.
  const hasAttachmentCandidates = attachmentRows.length > 0 || orders.some((order) =>
    [order?.fotos, order?.anexos, order?.attachments].some((items) =>
      Array.isArray(items) && items.length > 0
    )
  );
  if (orderIds.length && hasAttachmentCandidates) {
    for (let offset = 0; offset < orderIds.length; offset += 100) {
      const batch = orderIds.slice(offset, offset + 100);
      for (let page = 0; ; page += 1) {
        const { data, error } = await supabaseAdmin
          .from("dbs_control_work_order_events")
          .select("details")
          .in("work_order_id", batch)
          .eq("event_type", "internal_signature_reference_superseded")
          .order("created_at", { ascending: true })
          .range(page * 500, page * 500 + 499);
        if (error) {
          console.error("[DBS Control] Falha ao carregar substituições de anexos:", error.message);
          supersessionReadOk = false;
          break;
        }
        const rows = data ?? [];
        for (const event of rows) {
          const details = event?.details && typeof event.details === "object"
            ? event.details as Record<string, unknown>
            : {};
          const attachmentId = String(details.superseded_attachment_id ?? "").trim();
          if (isDbsControlUuid(attachmentId)) supersededAttachmentIds.add(attachmentId);
        }
        if (rows.length < 500) break;
      }
      if (!supersessionReadOk) break;
    }
  }
  // On a read failure, preserve the existing display instead of hiding an
  // attachment without being able to verify its replacement event.
  if (!supersessionReadOk) supersededAttachmentIds.clear();

  // Some legacy snapshots already contain the same attachment without its relational ID.
  // Resolve the superseded row's exact storage path and file name so every copied
  // representation can be filtered without deleting the immutable audit record.
  const supersededAttachmentPaths = new Set(
    attachmentRows
      .filter((attachment) => supersededAttachmentIds.has(String(attachment?.id ?? "").trim()))
      .map((attachment) => String(attachment?.storage_path ?? "").trim())
      .filter(Boolean),
  );
  const supersededAttachmentNames = new Set(
    attachmentRows
      .filter((attachment) => supersededAttachmentIds.has(String(attachment?.id ?? "").trim()))
      .map((attachment) => String(attachment?.file_name ?? "").trim().toLocaleLowerCase())
      .filter(Boolean),
  );
  const isSupersededAttachment = (item: any) => {
    const id = String(item?.id ?? item?.attachment_id ?? "").trim();
    const path = String(item?.storagePath ?? item?.storage_path ?? item?.path ?? "").trim();
    const name = String(item?.name ?? item?.file_name ?? item?.fileName ?? "").trim().toLocaleLowerCase();
    return (
      supersededAttachmentIds.has(id)
      || (!!path && supersededAttachmentPaths.has(path))
      || (!!name && supersededAttachmentNames.has(name))
    );
  };
  const visibleAttachmentRows = attachmentRows.filter((attachment) =>
    !supersededAttachmentIds.has(String(attachment?.id ?? "").trim()),
  );
  const signedRows: any[] = [];
  for (let offset = 0; offset < visibleAttachmentRows.length; offset += 40) {
    const batch = visibleAttachmentRows.slice(offset, offset + 40);
    signedRows.push(...await Promise.all(batch.map(async (attachment) => {
      const path = String(attachment?.storage_path ?? "").trim();
      if (!path) return { ...attachment, signedUrl: null };
      const signedUrl = await getDbsControlAttachmentSignedUrl(path);
      return { ...attachment, signedUrl };
    })));
  }

  const attachmentsByOrder = new Map<string, any[]>();
  for (const attachment of signedRows) {
    const orderId = String(attachment?.work_order_id ?? "");
    const list = attachmentsByOrder.get(orderId) ?? [];
    list.push(attachment);
    attachmentsByOrder.set(orderId, list);
  }

  next.ordens = await Promise.all(orders.map(async (order) => {
    const copy = { ...order };
    if (Array.isArray(copy.fotos)) {
      copy.fotos = copy.fotos.filter((item: any) => !isSupersededAttachment(item));
    }
    if (Array.isArray(copy.anexos)) {
      copy.anexos = copy.anexos.filter((item: any) => !isSupersededAttachment(item));
    }
    if (Array.isArray(copy.attachments)) {
      copy.attachments = copy.attachments.filter((item: any) => !isSupersededAttachment(item));
    }
    const fields = [["assinaturaStoragePath", "assinatura"], ["fotoAntesStoragePath", "fotoAntes"], ["fotoDepoisStoragePath", "fotoDepois"]] as const;
    for (const [pathField, valueField] of fields) {
      const path = String(copy[pathField] ?? "").trim();
      if (!path) continue;
      const signedUrl = await getDbsControlAttachmentSignedUrl(path);
      if (signedUrl) {
        copy[valueField] = signedUrl;
        if (pathField === "assinaturaStoragePath") copy.assinaturaUrlUnavailable = false;
      } else if (pathField === "assinaturaStoragePath") {
        // Never retain a snapshot's stale signature URL when the canonical
        // private object could not be signed. The original path remains intact.
        copy.assinatura = null;
        copy.assinaturaUrlUnavailable = true;
      }
    }

    const attachments = attachmentsByOrder.get(String(copy.id)) ?? [];
    const latest = (type: string) => [...attachments].reverse().find((item) => item.attachment_type === type);
    const storedSignaturePath = String(
      copy.assinaturaStoragePath ?? copy.assinatura_path ?? copy.signature_path ?? "",
    ).trim();
    // The relational OS path is authoritative. Do not replace it with a
    // different, newer-looking attachment from the same order's history.
    const signature = storedSignaturePath
      ? attachments.find((item) =>
          item.attachment_type === "assinatura"
          && String(item.storage_path ?? "").trim() === storedSignaturePath
        )
      : latest("assinatura");
    if (signature?.storage_path) {
      copy.assinaturaStoragePath = String(signature.storage_path);
      copy.assinatura_path = String(signature.storage_path);
      copy.signature_path = String(signature.storage_path);
      // Null is intentional on failure: never fall back to an old snapshot image.
      copy.assinatura = signature.signedUrl ?? null;
      copy.assinaturaUrlUnavailable = !signature.signedUrl;
    } else if (storedSignaturePath && !copy.assinatura) {
      copy.assinaturaUrlUnavailable = true;
    }

    const before = latest("foto_antes");
    if (before?.storage_path) {
      copy.fotoAntesStoragePath = String(before.storage_path);
      if (before.signedUrl) copy.fotoAntes = before.signedUrl;
    }
    const after = latest("foto_depois");
    if (after?.storage_path) {
      copy.fotoDepoisStoragePath = String(after.storage_path);
      if (after.signedUrl) copy.fotoDepois = after.signedUrl;
    }

    const displayedEvidencePaths = new Set(
      [copy.fotoAntesStoragePath, copy.fotoDepoisStoragePath].map((value) => String(value ?? "")).filter(Boolean),
    );
    const photoFiles = attachments
      .filter((item) =>
        (item.attachment_type === "foto_antes" || item.attachment_type === "foto_depois")
        && !displayedEvidencePaths.has(String(item.storage_path ?? "")),
      )
      .map((item) => ({
        id: String(item.id),
        name: String(item.file_name ?? "Foto da OS"),
        type: String(item.file_type ?? "image/*"),
        url: item.signedUrl ?? null,
        signedUrl: item.signedUrl ?? null,
        storagePath: String(item.storage_path ?? ""),
        attachmentType: String(item.attachment_type),
        createdAt: item.created_at ?? null,
      }));
    if (photoFiles.length) {
      const existingPhotos = Array.isArray(copy.fotos) ? copy.fotos : [];
      const existingPaths = new Set(existingPhotos.map((item: any) => String(item?.storagePath ?? item?.storage_path ?? "")));
      copy.fotos = existingPhotos.concat(photoFiles.filter((item) => !existingPaths.has(item.storagePath)));
    }

    const otherFiles = attachments
      .filter((item) => !["assinatura", "foto_antes", "foto_depois"].includes(String(item.attachment_type)))
      .map((item) => ({
        id: String(item.id),
        name: String(item.file_name ?? "Anexo da OS"),
        type: String(item.file_type ?? ""),
        url: item.signedUrl ?? null,
        signedUrl: item.signedUrl ?? null,
        storagePath: String(item.storage_path ?? ""),
        createdAt: item.created_at ?? null,
      }));
    if (otherFiles.length) {
      const existingDocs = Array.isArray(copy.anexos) ? copy.anexos : [];
      const existingPaths = new Set(existingDocs.map((item: any) => String(item?.storagePath ?? item?.storage_path ?? "")));
      copy.anexos = existingDocs.concat(otherFiles.filter((item) => !existingPaths.has(item.storagePath)));
    }
    return copy;
  }));
  return next;
}

// A realtime burst, a focus event and a post-save refresh can arrive in the
// same event loop turn.  Hydrating the complete relational read model for
// each request would fan out into a dozen PostgREST requests and exhaust the
// gateway even when every individual SQL query is fast.  This short-lived
// server cache is only a coalescing layer: writes invalidate it, failures are
// never cached, and the TTL is deliberately below the UI refresh interval.
type DbsControlHydrationCacheEntry = {
  snapshotUpdatedAt: string | null;
  state: Record<string, unknown>;
  hasCanonicalRecords: boolean;
  expiresAt: number;
};

const DBS_CONTROL_HYDRATION_CACHE_TTL_MS = 3000;
type DbsControlHydrationResult = Pick<DbsControlHydrationCacheEntry, "state" | "hasCanonicalRecords">;
const dbsControlHydrationCache = new Map<string, DbsControlHydrationCacheEntry>();
// Deduplicate a cold hydration across requests for the same authenticated scope.
// The key includes the snapshot watermark, and invalidation drops in-flight joins
// so a post-write request never attaches itself to a pre-write read.
const dbsControlHydrationInFlight = new Map<string, Promise<DbsControlHydrationResult>>();

function invalidateDbsControlHydrationCache() {
  dbsControlHydrationCache.clear();
  dbsControlHydrationInFlight.clear();
}

function dbsControlHydrationCacheKey(
  user: DbsControlUser,
  scope: { scopeKey: string },
  collaboratorEmployee: any,
  collaboratorScope: any,
) {
  return [
    user.role_key,
    user.id,
    scope.scopeKey,
    String(collaboratorEmployee?.id ?? ""),
    String(collaboratorScope?.baseId ?? ""),
  ].join(":");
}

export const uploadDbsControlOsAttachment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: {
    orderId: string; attachmentType: "foto_antes" | "foto_depois" | "assinatura";
    fileName: string; contentType: string; dataBase64: string; requestId: string;
  }) => {
    if (!input?.orderId || !input?.fileName || !input?.dataBase64 || !input?.requestId) throw new Error("OS, nome, arquivo e identificador da solicitação são obrigatórios.");
    if (!/^[a-zA-Z0-9_-]{1,160}$/.test(input.requestId)) throw new Error("Identificador idempotente do anexo inválido.");
    if (!["foto_antes", "foto_depois", "assinatura"].includes(input.attachmentType)) throw new Error("Tipo de anexo inválido.");
    if (!DBS_CONTROL_ATTACHMENT_TYPES[input.contentType]) throw new Error("Formato inválido. Use JPEG, PNG ou WebP.");
    if (input.dataBase64.length > Math.ceil(DBS_CONTROL_ATTACHMENT_MAX_BYTES * 4 / 3) + 32) throw new Error("O arquivo excede o limite de 10 MB.");
    return input;
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsControlUser(context);
    const collaboratorEmployee = user.role_key === "COLABORADOR" ? user.collaboratorEmployee ?? null : null;
    if (user.role_key === "COLABORADOR" && !collaboratorEmployee) {
      throw new Error("Funcionário sem acesso ativo ao DBS CONTROL.");
    }
    const collaboratorScope = collaboratorEmployee ? await getCollaboratorBaseScope(collaboratorEmployee) : null;
    const scope = await resolveDbsControlScope(user, collaboratorScope);
    let state: Record<string, unknown> | null = null;
    let order: any = null;
    let canonicalOrderId: string | null = null;
    if (DBS_CONTROL_UUID_RE.test(data.orderId)) {
      const canonical = await supabaseAdmin.from("dbs_control_work_orders")
        .select("id,protocol,assigned_employee_id,status,client_id,site_id")
        .eq("id", data.orderId).maybeSingle();
      if (canonical.error) throw new Error(canonical.error.message);
      if (canonical.data) {
        order = canonical.data;
        canonicalOrderId = String(canonical.data.id);
      }
    }
    if (!order) {
      const canonical = await supabaseAdmin.from("dbs_control_work_orders")
        .select("id,protocol,assigned_employee_id,status,client_id,site_id")
        .eq("protocol", data.orderId).limit(1).maybeSingle();
      if (canonical.error) throw new Error(canonical.error.message);
      if (canonical.data) {
        order = canonical.data;
        canonicalOrderId = String(canonical.data.id);
      }
    }
    // Compatibilidade de leitura para OS ainda não migrada: nunca grava snapshot;
    // apenas permite localizar o registro legado enquanto a administração o reconcilia.
    if (!order) {
      const { data: snapshot, error: snapshotError } = await supabaseAdmin.from("dbs_control_snapshots")
        .select("state").eq("scope_key", scope.scopeKey).maybeSingle();
      if (snapshotError) throw new Error(snapshotError.message);
      state = snapshot?.state as Record<string, unknown> | null;
      const orders = Array.isArray(state?.ordens) ? state.ordens as any[] : [];
      order = orders.find((item) => String(item?.id ?? "") === data.orderId ||
        String(item?.protocolo ?? item?.protocol ?? item?.numero ?? "") === data.orderId);
    }
    if (!order) throw new Error("OS não encontrada na base compartilhada.");
    if (user.role_key === "COLABORADOR") {
      const employee = collaboratorEmployee;
      if (!employee) throw new Error("Funcionário sem acesso ativo ao DBS CONTROL.");
      // Match the same base boundary used by OS hydration: an assigned OS from
      // another client/base must not accept evidence uploads through a direct
      // UUID or protocol request that bypasses the filtered list.
      const configuredBaseId = String(employee?.dbs_control_base_id ?? "").trim();
      if (configuredBaseId) {
        const resolvedBaseId = String(collaboratorScope?.baseId ?? "").trim();
        const allowedClientIds = new Set((collaboratorScope?.clientIds ?? []).map((id: unknown) => String(id).trim()).filter(Boolean));
        const orderClientId = String(order?.client_id ?? order?.clienteId ?? "").trim();
        if (resolvedBaseId !== configuredBaseId || collaboratorScope?.baseActive !== true ||
            !orderClientId || !allowedClientIds.has(orderClientId)) {
          throw new Error("Esta OS não pertence à base ativa vinculada ao seu acesso.");
        }
      }
      const assigned = String(order?.employeeId ?? order?.assignedEmployeeId ?? order?.assigned_employee_id ?? "") === String(employee.id);
      const techs = Array.isArray(state?.tecnicos) ? state!.tecnicos as any[] : [];
      const technicianMatches = techs.some((item) => String(item?.id ?? "") === String(order?.tecnicoId ?? "") &&
        (String(item?.employeeId ?? "") === String(employee.id) ||
         String(item?.email ?? "").trim().toLowerCase() === String(employee.login_email ?? "").trim().toLowerCase()));
      if (!assigned && !technicianMatches) throw new Error("Você não tem permissão para anexar arquivos a esta OS.");
    }
    const raw = data.dataBase64.replace(/^data:[^;]+;base64,/, "");
    let bytes: Uint8Array;
    try { bytes = Uint8Array.from(atob(raw), (character) => character.charCodeAt(0)); }
    catch { throw new Error("O conteúdo do arquivo está inválido."); }
    if (!bytes.byteLength || bytes.byteLength > DBS_CONTROL_ATTACHMENT_MAX_BYTES) throw new Error("O arquivo está vazio ou excede o limite de 10 MB.");
    const verifiedContentType = validateUploadFile(bytes, data.fileName, data.contentType, "dbs-image");
    const extension = DBS_CONTROL_ATTACHMENT_TYPES[verifiedContentType];
    const path = `${data.orderId.replace(/[^a-zA-Z0-9_-]/g, "_")}/${data.attachmentType}/${data.requestId}.${extension}`;
    // Check ownership before an idempotent upsert. A repeated request may reuse
    // its own object, but it must never overwrite an attachment already owned
    // by another user or linked to another OS.
    const expectedAttachmentOrderId = canonicalOrderId || (DBS_CONTROL_UUID_RE.test(String(order?.id ?? "")) ? String(order.id) : null);
    const existingAttachmentBeforeUpload = await supabaseAdmin.from("dbs_control_work_order_attachments")
      .select("id,work_order_id,uploaded_by_user_id")
      .eq("storage_path", path)
      .maybeSingle();
    if (existingAttachmentBeforeUpload.error) {
      throw new Error("Não foi possível verificar a propriedade do anexo antes do envio: " + existingAttachmentBeforeUpload.error.message);
    }
    if (existingAttachmentBeforeUpload.data && (
      String(existingAttachmentBeforeUpload.data.uploaded_by_user_id) !== String(user.id)
      || (expectedAttachmentOrderId && String(existingAttachmentBeforeUpload.data.work_order_id) !== String(expectedAttachmentOrderId))
    )) {
      throw new Error("O identificador deste anexo já está vinculado a outro registro; nenhum arquivo foi sobrescrito.");
    }
    // Reusing the same requestId after a dropped response reuses the same object
    // path. This makes a queued offline upload safe to retry without creating a
    // second physical file for the same captured evidence.
    const { error: uploadError } = await supabaseAdmin.storage.from(DBS_CONTROL_ATTACHMENT_BUCKET)
      .upload(path, bytes, { contentType: verifiedContentType, cacheControl: "3600", upsert: true });
    if (uploadError) throw new Error(`Falha no upload do anexo: ${uploadError.message}`);
    const { data: signed, error: signedError } = await supabaseAdmin.storage.from(DBS_CONTROL_ATTACHMENT_BUCKET).createSignedUrl(path, 300);
    if (signedError || !signed?.signedUrl) {
      await supabaseAdmin.storage.from(DBS_CONTROL_ATTACHMENT_BUCKET).remove([path]);
      throw new Error("O arquivo foi enviado, mas não foi possível preparar a leitura segura.");
    }
    // Registra o anexo na tabela relacional quando a OS já tem chave canônica.
    // OS legadas continuam compatíveis: a referência também é persistida no snapshot.
    let canonicalOrder: { id: string } | null = canonicalOrderId ? { id: canonicalOrderId } : null;
    const orderUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.orderId);
    if (orderUuid) {
      const found = await supabaseAdmin.from("dbs_control_work_orders").select("id").eq("id", data.orderId).maybeSingle();
      if (found.error) throw new Error("O arquivo foi enviado, mas a OS relacional não pôde ser verificada: " + found.error.message);
      canonicalOrder = found.data;
    }
    if (!canonicalOrder) {
      const protocol = String(order?.protocolo ?? order?.protocol ?? order?.numero ?? "").trim();
      if (protocol) {
        const found = await supabaseAdmin.from("dbs_control_work_orders").select("id").eq("protocol", protocol).limit(1).maybeSingle();
        if (found.error) throw new Error("O arquivo foi enviado, mas a OS relacional não pôde ser verificada: " + found.error.message);
        canonicalOrder = found.data;
      }
    }
    if (canonicalOrder) {
      const existingAttachment = await supabaseAdmin.from("dbs_control_work_order_attachments")
        .select("id,work_order_id,uploaded_by_user_id")
        .eq("storage_path", path)
        .maybeSingle();
      if (existingAttachment.error) throw new Error("O arquivo foi enviado, mas a idempotência do anexo não pôde ser verificada: " + existingAttachment.error.message);
      if (existingAttachment.data) {
        if (String(existingAttachment.data.work_order_id) !== String(canonicalOrder.id)
            || String(existingAttachment.data.uploaded_by_user_id) !== String(user.id)) {
          throw new Error("O identificador deste anexo já está vinculado a outro registro; nenhum dado foi sobrescrito.");
        }
      } else {
        const { error: attachmentError } = await supabaseAdmin.from("dbs_control_work_order_attachments").insert({
          work_order_id: canonicalOrder.id,
          uploaded_by_user_id: user.id,
          storage_path: path,
          file_name: data.fileName.slice(0, 180),
          file_type: data.contentType,
          attachment_type: data.attachmentType,
        });
        if (attachmentError) {
          await supabaseAdmin.storage.from(DBS_CONTROL_ATTACHMENT_BUCKET).remove([path]);
          throw new Error("Falha ao registrar o anexo da OS: " + attachmentError.message);
        }
      }
      invalidateDbsControlHydrationCache();
    }
    return { storagePath: path, signedUrl: signed.signedUrl, fileName: data.fileName.slice(0, 180),
      contentType: verifiedContentType, attachmentType: data.attachmentType };
  });


type DbsControlOsAuditItem = {
  id: string;
  createdAt: string;
  actorName: string;
  title: string;
  detail: string;
  kind: "event" | "revision" | "attachment";
  changes?: Array<{ label: string; before: string; after: string }>;
};

const DBS_CONTROL_OS_AUDIT_FIELD_LABELS: Record<string, string> = {
  protocol: "Protocolo",
  protocolo: "Protocolo",
  assigned_employee_id: "Responsável técnico",
  status: "Status",
  type: "Tipo de atendimento",
  priority: "Prioridade",
  scheduled_at: "Agendamento",
  started_at: "Início do atendimento",
  completed_at: "Conclusão",
  description: "Descrição",
  technical_opinion: "Parecer técnico",
  diagnostico: "Diagnóstico",
  observation: "Observação",
  servico_executado: "Serviço executado",
  signature_name: "Nome informado na assinatura",
  signature_data: "Evidência de assinatura",
  signature_path: "Arquivo de assinatura",
  assinatura_path: "Arquivo de assinatura",
  execution_checklist: "Checklist de execução",
  completion_status_code: "Resultado do atendimento",
  deleted_at: "Arquivamento lógico",
};

function formatDbsControlOsAuditValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "Não informado";
  if (field === "assigned_employee_id") return value ? "Responsável definido" : "Sem responsável";
  if (field === "signature_data") return value ? "Presente" : "Removida";
  if (field === "signature_path" || field === "assinatura_path") return value ? "Arquivo registrado" : "Sem arquivo";
  if (field === "execution_checklist") {
    const items = Array.isArray(value) ? value : (value && typeof value === "object" ? Object.values(value as Record<string, unknown>) : []);
    const done = items.filter((item: any) => Boolean(item?.completed ?? item?.concluido ?? item?.checked)).length;
    return `${done} de ${items.length} itens conferidos`;
  }
  if (field.endsWith("_at") && typeof value === "string") {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date.toLocaleString("pt-BR");
  }
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  if (typeof value === "object") return "Atualizado";
  const text = String(value).trim();
  return text.length > 180 ? `${text.slice(0, 177)}…` : text;
}

function describeDbsControlOsAuditEvent(event: any): { title: string; detail: string } {
  const type = String(event?.event_type ?? "");
  const details = event?.details && typeof event.details === "object" ? event.details as Record<string, unknown> : {};
  if (type === "work_order_created") return { title: "OS criada", detail: "Ordem de serviço registrada na base oficial." };
  if (type === "work_order_backdated_created") {
    const patch = details.patch && typeof details.patch === "object" ? details.patch as Record<string, unknown> : {};
    const confirmation = patch.retroactive_confirmation && typeof patch.retroactive_confirmation === "object"
      ? patch.retroactive_confirmation as Record<string, unknown> : {};
    return {
      title: "OS criada retroativamente",
      detail: confirmation.scheduled_at
        ? "Agendamento anterior confirmado: " + new Date(String(confirmation.scheduled_at)).toLocaleString("pt-BR") + "."
        : "Emissão com agendamento anterior confirmada pelo usuário responsável.",
    };
  }
  if (type === "work_order_parts_delta") {
    const parts = Array.isArray(details.parts) ? details.parts.length : 0;
    return { title: "Peças da OS atualizadas", detail: parts ? `${parts} item(ns) enviados na atualização.` : "Movimentação de peças registrada." };
  }
  if (type === "attachment_added") return { title: "Anexo registrado", detail: "Evidência vinculada à ordem de serviço." };
  if (type === "work_order_updated" || type === "work_order_delta") {
    const patch = details.patch && typeof details.patch === "object" ? details.patch as Record<string, unknown> : {};
    const fields = Object.keys(patch).filter((key) => DBS_CONTROL_OS_AUDIT_FIELD_LABELS[key]);
    return {
      title: "Dados da OS atualizados",
      detail: fields.length ? `Campos registrados: ${fields.map((key) => DBS_CONTROL_OS_AUDIT_FIELD_LABELS[key]).join(", ")}.` : "Alteração operacional registrada.",
    };
  }
  const safeType = type.replace(/[_-]+/g, " ").trim();
  return { title: safeType ? safeType.charAt(0).toUpperCase() + safeType.slice(1) : "Evento da OS", detail: "Evento registrado na base oficial." };
}

export const getDbsControlWorkOrderAudit = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { orderId: string }) => {
    const orderId = String(input?.orderId ?? "").trim();
    if (!orderId || orderId.length > 160) throw new Error("Informe uma OS válida para consultar o histórico.");
    return { orderId };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsControlUser(context);
    const employee = user.role_key === "COLABORADOR" ? await getCollaboratorEmployee(user.id) : null;
    if (user.role_key === "COLABORADOR" && !employee) {
      throw new Error("Funcionário sem acesso ativo ao DBS CONTROL.");
    }
    const collaboratorScope = employee ? await getCollaboratorBaseScope(employee) : null;

    let orderQuery = supabaseAdmin
      .from("dbs_control_work_orders")
      .select("id,protocol,status,client_id,assigned_employee_id")
      .limit(1);
    if (DBS_CONTROL_UUID_RE.test(data.orderId)) orderQuery = orderQuery.eq("id", data.orderId);
    else orderQuery = orderQuery.eq("protocol", data.orderId);

    if (employee) {
      orderQuery = orderQuery.eq("assigned_employee_id", employee.id);
      if (collaboratorScope?.baseId) {
        const clientIds = collaboratorScope.baseActive
          ? (collaboratorScope.clientIds ?? []).map(String).filter(Boolean)
          : [];
        if (!clientIds.length) throw new Error("Esta OS está fora da base ativa vinculada ao seu acesso.");
        orderQuery = orderQuery.in("client_id", clientIds);
      }
    }

    const orderResult = await orderQuery.maybeSingle();
    if (orderResult.error) throw new Error(orderResult.error.message);
    const order = orderResult.data as any;
    if (!order) throw new Error("OS não encontrada ou fora do seu escopo de acesso.");

    const loadRows = async (table: string, select: string, timestampColumn: string) => {
      const all: any[] = [];
      for (let offset = 0; ; offset += 500) {
        const { data: rows, error } = await (supabaseAdmin as any)
          .from(table)
          .select(select)
          .eq("work_order_id", order.id)
          .order(timestampColumn, { ascending: true })
          .range(offset, offset + 499);
        if (error) throw new Error(error.message);
        const page = rows ?? [];
        all.push(...page);
        if (page.length < 500) break;
      }
      return all;
    };

    const [events, revisions, attachments] = await Promise.all([
      loadRows("dbs_control_work_order_events", "id,actor_user_id,event_type,old_status,new_status,details,created_at", "created_at"),
      loadRows("dbs_control_work_order_revisions", "id,actor_user_id,action,before_data,after_data,recorded_at", "recorded_at"),
      loadRows("dbs_control_work_order_attachments", "id,uploaded_by_user_id,file_name,file_type,attachment_type,created_at", "created_at"),
    ]);

    const revisionTimes = new Set(revisions.map((revision) => String(revision.recorded_at ?? "")));
    const actorIds = [...new Set([
      ...events.map((item) => item.actor_user_id),
      ...revisions.map((item) => item.actor_user_id),
      ...attachments.map((item) => item.uploaded_by_user_id),
    ].map((value) => String(value ?? "").trim()).filter(Boolean))];
    const actorsById = new Map<string, string>();
    if (actorIds.length) {
      const { data: actors, error: actorError } = await supabaseAdmin
        .from("users")
        .select("id,full_name,username")
        .in("id", actorIds);
      if (actorError) throw new Error(actorError.message);
      for (const actor of actors ?? []) {
        const name = String(actor.full_name ?? actor.username ?? "").trim();
        actorsById.set(String(actor.id), name || "Usuário cadastrado");
      }
    }
    const actorName = (id: unknown) => actorsById.get(String(id ?? "")) || "Usuário não identificado";

    const items: DbsControlOsAuditItem[] = [];
    for (const revision of revisions) {
      const before = revision.before_data && typeof revision.before_data === "object"
        ? revision.before_data as Record<string, unknown> : {};
      const after = revision.after_data && typeof revision.after_data === "object"
        ? revision.after_data as Record<string, unknown> : {};
      const changes: Array<{ label: string; before: string; after: string }> = [];
      for (const [field, label] of Object.entries(DBS_CONTROL_OS_AUDIT_FIELD_LABELS)) {
        if (before[field] === undefined && after[field] === undefined) continue;
        if (JSON.stringify(before[field] ?? null) === JSON.stringify(after[field] ?? null)) continue;
        changes.push({
          label,
          before: formatDbsControlOsAuditValue(field, before[field]),
          after: formatDbsControlOsAuditValue(field, after[field]),
        });
      }
      const action = String(revision.action ?? "").toUpperCase();
      items.push({
        id: `revision:${revision.id}`,
        createdAt: String(revision.recorded_at),
        actorName: actorName(revision.actor_user_id),
        title: action === "INSERT" ? "OS criada" : "Dados da OS alterados",
        detail: changes.length ? `${changes.length} campo(s) alterado(s) nesta revisão.` : "Revisão documental registrada.",
        kind: "revision",
        changes,
      });
    }

    for (const event of events) {
      const eventType = String(event.event_type ?? "");
      const eventDetails = event.details && typeof event.details === "object"
        ? event.details as Record<string, unknown> : {};
      if (eventType === "attachment_added") continue;
      // Linhas vazias antigas permanecem no banco para auditoria, mas não são
      // apresentadas como movimentações reais de peças.
      if (eventType === "work_order_parts_delta"
          && Array.isArray(eventDetails.parts) && eventDetails.parts.length === 0) continue;
      if (["work_order_created", "work_order_updated", "work_order_delta"].includes(eventType)
          && revisionTimes.has(String(event.created_at ?? ""))) continue;
      const description = user.role_key === "COLABORADOR" && eventType === "work_order_backdated_created"
        ? { title: "OS criada", detail: "Ordem de serviço registrada na base oficial." }
        : describeDbsControlOsAuditEvent(event);
      const statusDetail = event.old_status || event.new_status
        ? `Status: ${String(event.old_status ?? "—")} → ${String(event.new_status ?? "—")}.`
        : "";
      items.push({
        id: `event:${event.id}`,
        createdAt: String(event.created_at),
        actorName: actorName(event.actor_user_id),
        title: description.title,
        detail: [description.detail, statusDetail].filter(Boolean).join(" "),
        kind: "event",
      });
    }

    const attachmentLabels: Record<string, string> = {
      assinatura: "Assinatura do cliente",
      foto_antes: "Foto antes",
      foto_depois: "Foto depois",
    };
    for (const attachment of attachments) {
      const attachmentType = String(attachment.attachment_type ?? "");
      const title = attachmentLabels[attachmentType] ?? "Anexo da OS";
      items.push({
        id: `attachment:${attachment.id}`,
        createdAt: String(attachment.created_at),
        actorName: actorName(attachment.uploaded_by_user_id),
        title: `${title} registrada`,
        detail: String(attachment.file_name ?? "Arquivo anexado"),
        kind: "attachment",
      });
    }

    items.sort((a, b) => {
      const time = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      return time || a.id.localeCompare(b.id);
    });

    return {
      order: {
        id: String(order.id),
        protocol: String(order.protocol ?? data.orderId),
        status: String(order.status ?? ""),
      },
      items,
      source: "relational_audit",
    };
  });


export const getDbsControlOperationalHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = await requireDbsControlUser(context);
    const employee = user.role_key === "COLABORADOR" ? await getCollaboratorEmployee(user.id) : null;
    if (user.role_key === "COLABORADOR" && !employee) {
      throw new Error("Funcionário sem acesso ativo ao DBS CONTROL.");
    }
    const collaboratorScope = employee ? await getCollaboratorBaseScope(employee) : null;
    const ordersResult = await fetchAllDbsControlWorkOrders(employee ? {
      employeeId: String(employee.id),
      baseId: collaboratorScope?.baseId ?? null,
      baseActive: collaboratorScope?.baseActive,
      clientIds: collaboratorScope?.clientIds ?? [],
    } : {});
    if (ordersResult.error) throw new Error(ordersResult.error.message);

    const orders = (ordersResult.data ?? []) as any[];
    const ordersById = new Map(orders.map((order) => [String(order.id), order]));
    const orderIds = [...ordersById.keys()];
    if (!orderIds.length) return { items: [], source: "relational_audit" };

    const loadRows = async (table: string, select: string, timestampColumn: string) => {
      const pageSize = 500;
      const loadPages = async (makeQuery: () => any) => {
        const pagedRows: any[] = [];
        for (let offset = 0; ; offset += pageSize) {
          const result = await makeQuery()
            .order(timestampColumn, { ascending: false })
            .order("id", { ascending: false })
            .range(offset, offset + pageSize - 1);
          if (result.error) throw new Error(result.error.message);
          const page = result.data ?? [];
          pagedRows.push(...page);
          if (page.length < pageSize) break;
        }
        return pagedRows;
      };

      if (!employee) {
        // Administrador: pagina toda a trilha; o limite padrão do PostgREST
        // não pode transformar um histórico antigo em uma lista incompleta.
        return loadPages(() => (supabaseAdmin as any).from(table).select(select));
      }

      // Colaborador: preserva o escopo das OS e pagina cada lote de IDs.
      const rows: any[] = [];
      for (let offset = 0; offset < orderIds.length; offset += 100) {
        const ids = orderIds.slice(offset, offset + 100);
        const batchRows = await loadPages(() =>
          (supabaseAdmin as any).from(table).select(select).in("work_order_id", ids),
        );
        rows.push(...batchRows);
      }
      return rows;
    };

    const [events, revisions, attachments] = await Promise.all([
      loadRows("dbs_control_work_order_events", "id,work_order_id,actor_user_id,event_type,old_status,new_status,details,created_at", "created_at"),
      loadRows("dbs_control_work_order_revisions", "id,work_order_id,actor_user_id,action,before_data,after_data,recorded_at", "recorded_at"),
      loadRows("dbs_control_work_order_attachments", "id,work_order_id,uploaded_by_user_id,file_name,file_type,attachment_type,created_at", "created_at"),
    ]);

    const revisionTimes = new Set(revisions.map((item: any) =>
      String(item.work_order_id) + ":" + String(item.recorded_at ?? ""),
    ));
    const actorIds = [...new Set([
      ...events.map((item: any) => item.actor_user_id),
      ...revisions.map((item: any) => item.actor_user_id),
      ...attachments.map((item: any) => item.uploaded_by_user_id),
    ].map((value) => String(value ?? "").trim()).filter(Boolean))];
    const actorsById = new Map<string, string>();
    for (let offset = 0; offset < actorIds.length; offset += 200) {
      const result = await supabaseAdmin.from("users").select("id,full_name,username")
        .in("id", actorIds.slice(offset, offset + 200));
      if (result.error) throw new Error(result.error.message);
      for (const actor of result.data ?? []) {
        const name = String(actor.full_name ?? actor.username ?? "").trim();
        actorsById.set(String(actor.id), name || "Usuário cadastrado");
      }
    }
    const actorName = (value: unknown) => actorsById.get(String(value ?? "")) || "Usuário não identificado";
    const items: Array<{
      id: string; createdAt: string; osId: string; protocolo: string;
      clienteId: string; tecnicoId: string; evento: string; detalhe: string; actorName: string;
    }> = [];
    const pushItem = (workOrderId: unknown, id: string, createdAt: unknown, actorId: unknown, title: string, detail: string) => {
      const order = ordersById.get(String(workOrderId ?? ""));
      if (!order) return;
      const actor = actorName(actorId);
      items.push({
        id, createdAt: String(createdAt ?? ""), osId: String(order.id),
        protocolo: String(order.protocol ?? order.protocolo ?? order.id),
        clienteId: String(order.client_id ?? ""), tecnicoId: String(order.assigned_employee_id ?? ""),
        evento: title, detalhe: [detail, "Responsável pela ação: " + actor].filter(Boolean).join(" "),
        actorName: actor,
      });
    };

    for (const event of events) {
      const workOrderId = String(event.work_order_id ?? "");
      const eventType = String(event.event_type ?? "");
      const eventDetails = event.details && typeof event.details === "object"
        ? event.details as Record<string, unknown> : {};
      if (eventType === "attachment_added") continue;
      // Linhas vazias antigas permanecem no banco para auditoria, mas não são
      // apresentadas como movimentações reais de peças.
      if (eventType === "work_order_parts_delta"
          && Array.isArray(eventDetails.parts) && eventDetails.parts.length === 0) continue;
      if (["work_order_created", "work_order_updated", "work_order_delta"].includes(eventType)
          && revisionTimes.has(workOrderId + ":" + String(event.created_at ?? ""))) continue;
      const description = employee && eventType === "work_order_backdated_created"
        ? { title: "OS criada", detail: "Ordem de serviço registrada na base oficial." }
        : describeDbsControlOsAuditEvent(event);
      const statusDetail = event.old_status || event.new_status
        ? "Status: " + String(event.old_status ?? "—") + " → " + String(event.new_status ?? "—") + "."
        : "";
      pushItem(workOrderId, "event:" + String(event.id), event.created_at, event.actor_user_id,
        description.title, [description.detail, statusDetail].filter(Boolean).join(" "));
    }

    for (const revision of revisions) {
      const before = revision.before_data && typeof revision.before_data === "object"
        ? revision.before_data as Record<string, unknown> : {};
      const after = revision.after_data && typeof revision.after_data === "object"
        ? revision.after_data as Record<string, unknown> : {};
      const changes: string[] = [];
      for (const [field, label] of Object.entries(DBS_CONTROL_OS_AUDIT_FIELD_LABELS)) {
        if (before[field] === undefined && after[field] === undefined) continue;
        if (JSON.stringify(before[field] ?? null) === JSON.stringify(after[field] ?? null)) continue;
        changes.push(label + ": " + formatDbsControlOsAuditValue(field, before[field])
          + " → " + formatDbsControlOsAuditValue(field, after[field]));
      }
      const action = String(revision.action ?? "").toUpperCase();
      pushItem(revision.work_order_id, "revision:" + String(revision.id), revision.recorded_at,
        revision.actor_user_id, action === "INSERT" ? "OS criada" : "Dados da OS alterados",
        changes.length ? changes.slice(0, 8).join("; ") : "Revisão documental registrada.");
    }

    const attachmentLabels: Record<string, string> = {
      assinatura: "Assinatura do cliente", foto_antes: "Foto antes", foto_depois: "Foto depois",
    };
    for (const attachment of attachments) {
      const type = String(attachment.attachment_type ?? "");
      pushItem(attachment.work_order_id, "attachment:" + String(attachment.id), attachment.created_at,
        attachment.uploaded_by_user_id, (attachmentLabels[type] ?? "Anexo da OS") + " registrado",
        String(attachment.file_name ?? "Arquivo anexado"));
    }
    items.sort((a, b) => {
      const time = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      return time || b.id.localeCompare(a.id);
    });
    return { items, source: "relational_audit" };
  });

export const getDbsControlDashboardSummary = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = await requireDbsControlUser(context);
    const employee = user.role_key === "COLABORADOR" ? await getCollaboratorEmployee(user.id) : null;
    const collaboratorScope = employee ? await getCollaboratorBaseScope(employee) : null;
    const { data, error } = await supabaseAdmin.rpc("dbs_control_dashboard_summary_scoped", {
      p_employee_id: employee?.id ?? undefined,
      p_base_id: collaboratorScope?.baseId ?? undefined,
      p_company_id: user.company_id ?? collaboratorScope?.companyId ?? employee?.user_company_id ?? null,
    });
    if (error) throw new Error(error.message);
    const summary = data && typeof data === "object" && !Array.isArray(data)
      ? data as Record<string, unknown>
      : {};
    // These fields are resolved on the server for display only. They never
    // grant access; the RPC already limits the relational rows by scope.
    return {
      ...summary,
      role_key: user.role_key,
      employee_name: employee?.full_name ?? undefined,
      base_name: collaboratorScope?.baseName ?? (typeof summary.base_name === "string" ? summary.base_name : undefined),
      base_active: collaboratorScope?.baseActive ?? summary.base_active ?? null,
      can_issue_work_orders: collaboratorScope?.canIssueWorkOrders ?? false,
    };
  });

/**
 * Lightweight authoritative cursor used by the client fallback poller.
 * Realtime is a latency optimization; this query is the correctness path when
 * a mobile browser sleeps, a tab is suspended, or a websocket event is lost.
 * It reads only one indexed row and never hydrates the full ERP state.
 */
export const getDbsControlSyncCursor = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = await requireDbsControlUser(context);
    const collaboratorEmployee = user.role_key === "COLABORADOR" ? user.collaboratorEmployee ?? null : null;
    const collaboratorScope = collaboratorEmployee ? await getCollaboratorBaseScope(collaboratorEmployee) : null;

    // dbs_control_work_orders has no company_id column in the active production schema.
    // The cursor is a metadata-only watermark across OS, events, revisions and
    // attachments; it never returns operational content from another scope.
    let query = supabaseAdmin
      .from("dbs_control_work_orders")
      .select("id,updated_at,version")
      .order("updated_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .limit(1);

    let scopedClientIds: string[] | null = null;
    if (collaboratorEmployee) {
      if (collaboratorScope?.baseId) {
        const clientIds = collaboratorScope.baseActive === false
          ? []
          : (collaboratorScope.clientIds ?? []).map(String).filter(Boolean);
        scopedClientIds = clientIds;
        if (!clientIds.length) return { cursor: null, updated_at: null, version: null };
        query = query.in("client_id", clientIds)
          .eq("assigned_employee_id", String(collaboratorEmployee.id));
      } else {
        query = query.eq("assigned_employee_id", String(collaboratorEmployee.id));
      }
    }

    const readLatest = async (table: string, timestampColumn: string) => {
      const select = collaboratorEmployee
        ? `id,work_order_id,${timestampColumn},dbs_control_work_orders!inner(assigned_employee_id,client_id)`
        : `id,work_order_id,${timestampColumn}`;
      let latestQuery = (supabaseAdmin as any).from(table)
        .select(select)
        .order(timestampColumn, { ascending: false, nullsFirst: false })
        .order("id", { ascending: false })
        .limit(1);

      // O filtro é feito na relação com a OS: o colaborador só compara
      // alterações de ordens atribuídas ou pertencentes à sua base ativa.
      if (collaboratorEmployee) {
        if (scopedClientIds) {
          latestQuery = latestQuery
            .in("dbs_control_work_orders.client_id", scopedClientIds)
            .eq("dbs_control_work_orders.assigned_employee_id", String(collaboratorEmployee.id));
        } else {
          latestQuery = latestQuery.eq(
            "dbs_control_work_orders.assigned_employee_id",
            String(collaboratorEmployee.id),
          );
        }
      }

      const result = await latestQuery;
      if (result.error) throw new Error(result.error.message);
      return (result.data ?? [])[0] as { id?: string; [key: string]: unknown } | undefined;
    };

    const [ordersResult, eventRow, revisionRow, attachmentRow] = await Promise.all([
      query,
      readLatest("dbs_control_work_order_events", "created_at"),
      // Revisões são criadas pelo gatilho da própria OS; no colaborador,
      // updated_at da OS já é o watermark dessa revisão. A tabela de revisões
      // não possui FK para PostgREST fazer join seguro por escopo.
      collaboratorEmployee
        ? Promise.resolve(undefined)
        : readLatest("dbs_control_work_order_revisions", "recorded_at"),
      readLatest("dbs_control_work_order_attachments", "created_at"),
    ]);
    if (ordersResult.error) throw new Error(ordersResult.error.message);

    const order = (ordersResult.data ?? [])[0] as {
      id?: string; updated_at?: string | null; version?: number | null;
    } | undefined;
    const updatedAt = order?.updated_at ?? null;
    const version = Number(order?.version ?? 0);
    const cursorParts = [
      `orders:${String(updatedAt ?? "")}:${version}:${String(order?.id ?? "")}`,
      `events:${String(eventRow?.created_at ?? "")}:${String(eventRow?.id ?? "")}`,
      `revisions:${String(revisionRow?.recorded_at ?? "")}:${String(revisionRow?.id ?? "")}`,
      `attachments:${String(attachmentRow?.created_at ?? "")}:${String(attachmentRow?.id ?? "")}`,
    ];
    const hasAnyCursor = Boolean(order?.id || eventRow?.id || revisionRow?.id || attachmentRow?.id);

    return {
      cursor: hasAnyCursor ? cursorParts.join("|") : null,
      updated_at: updatedAt,
      version,
    };
  });

type DbsControlSerializableState = {
  tecnicos: any[];
  ordens: any[];
  clientes: any[];
  equipamentos: any[];
  servicos: any[];
  sites: any[];
  locais: any[];
  pecas: any[];
  compras: any[];
};

type DbsControlCloudStatePayload = {
  state: DbsControlSerializableState;
  state_version: number;
  updated_at: string;
  fallback_source?: string;
  collaboratorScope?: {
    baseId: string | null;
    baseName: string | null;
    baseActive: boolean;
    canIssueWorkOrders: boolean;
    clientCount: number;
  };
};



export const saveDbsControlTechnicalResponsibilityProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: {
    responsibleName: string;
    professionalTitle?: string;
    council: "CREA" | "CRT" | "CFT" | "OUTRO";
    councilState?: string;
    registrationNumber: string;
    artRecords?: Array<{
      number?: string;
      serviceScope?: string;
      clientId?: string;
      siteId?: string;
      appliesGlobally?: boolean;
      scopeDescription?: string;
      validFrom?: string;
      validUntil?: string;
    }>;
    expectedVersion: number;
  }) => {
    const responsibleName = String(input?.responsibleName ?? "").trim();
    const professionalTitle = String(input?.professionalTitle ?? "").trim().slice(0, 120);
    const council = String(input?.council ?? "").trim().toUpperCase();
    const councilState = String(input?.councilState ?? "").trim().toUpperCase();
    const registrationNumber = String(input?.registrationNumber ?? "").trim();
    const rawArtRecords = Array.isArray(input?.artRecords) ? input.artRecords : [];

    if (responsibleName.length < 3 || responsibleName.length > 180) throw new Error("Informe o nome completo do responsável técnico.");
    if (!["CREA", "CRT", "CFT", "OUTRO"].includes(council)) throw new Error("Selecione o conselho profissional.");
    if (registrationNumber.length < 2 || registrationNumber.length > 80) throw new Error("Informe o número de registro profissional.");
    if (councilState && !/^[A-Z]{2}$/.test(councilState)) throw new Error("Informe uma UF válida para o registro profissional.");
    if (!Number.isSafeInteger(input?.expectedVersion) || input.expectedVersion < 0) throw new Error("Versão do cadastro inválida. Atualize a tela.");
    if (rawArtRecords.length > 50) throw new Error("O cadastro aceita até 50 documentos de responsabilidade técnica.");

    const seenArtNumbers = new Set<string>();
    const artRecords = rawArtRecords.flatMap((record, index) => {
      const number = String(record?.number ?? "").trim();
      const serviceScope = String(record?.serviceScope ?? "").trim().toLowerCase();
      const clientId = String(record?.clientId ?? "").trim();
      const siteId = String(record?.siteId ?? "").trim();
      const appliesGlobally = record?.appliesGlobally === true;
      const scopeDescription = String(record?.scopeDescription ?? "").trim();
      const validFrom = String(record?.validFrom ?? "").trim();
      const validUntil = String(record?.validUntil ?? "").trim();
      const hasOtherValues = Boolean(serviceScope || clientId || siteId || appliesGlobally || scopeDescription || validFrom || validUntil);

      if (!number && !hasOtherValues) return [];
      if (number.length < 2 || number.length > 100) throw new Error("Informe um número de ART válido no documento " + (index + 1) + ".");
      if (seenArtNumbers.has(number.toLowerCase())) throw new Error("Há números de ART repetidos no cadastro. Confira os documentos.");
      seenArtNumbers.add(number.toLowerCase());
      if (!["pmoc", "instalacao", "reforma", "todos"].includes(serviceScope)) throw new Error("Selecione a abrangência da ART " + number + ".");
      if (!appliesGlobally && !clientId) throw new Error("Associe a ART " + number + " a um cliente ou marque que ela cobre o PMOC de toda a base.");
      if (appliesGlobally && serviceScope !== "pmoc") throw new Error("A ART de abrangência geral só pode ser aplicada ao PMOC.");
      if (siteId && !clientId) throw new Error("Selecione o cliente antes de vincular uma unidade à ART " + number + ".");
      if (scopeDescription.length < 5) throw new Error("Descreva os serviços ou o contrato abrangidos pela ART " + number + ".");
      if (validFrom && !isValidIsoCalendarDate(validFrom)) throw new Error("A data inicial da ART " + number + " é inválida.");
      if (validUntil && !isValidIsoCalendarDate(validUntil)) throw new Error("A data final da ART " + number + " é inválida.");
      if (validFrom && validUntil && validUntil < validFrom) throw new Error("A validade final da ART " + number + " não pode ser anterior à inicial.");

      return [{
        number,
        serviceScope,
        clientId: clientId ? clientId.slice(0, 160) : null,
        siteId: siteId ? siteId.slice(0, 160) : null,
        appliesGlobally,
        scopeDescription: scopeDescription.slice(0, 1000),
        validFrom: validFrom || null,
        validUntil: validUntil || null,
      }];
    });

    return {
      responsibleName,
      professionalTitle,
      council,
      councilState: councilState || null,
      registrationNumber,
      artRecords,
      expectedVersion: input.expectedVersion,
    };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsControlUser(context);
    if (!isDbsControlAdminRole(user.role_key)) {
      throw new Error("Somente a administração pode cadastrar ou alterar a responsabilidade técnica.");
    }
    const scope = await resolveDbsControlScope(user);
    const admin = supabaseAdmin as any;
    const existing = await admin
      .from(DBS_CONTROL_TECHNICAL_RESPONSIBILITY_TABLE)
      .select("id,version")
      .eq("scope_key", scope.scopeKey)
      .maybeSingle();

    if (existing.error) {
      const code = String(existing.error.code ?? "");
      if (code === "42P01" || code === "PGRST205") {
        throw new Error("O cadastro ainda não está habilitado na base oficial. A migração de responsabilidade técnica precisa ser aplicada antes de salvar.");
      }
      throw new Error("Falha ao conferir a versão do cadastro: " + existing.error.message);
    }
    const currentVersion = Number(existing.data?.version ?? 0);
    if (currentVersion !== data.expectedVersion) {
      throw new Error("O cadastro foi alterado em outro acesso. Atualize a tela e confira os dados antes de salvar.");
    }

    const artClientIds = [...new Set(data.artRecords.map((record) => record.clientId).filter(Boolean))] as string[];
    const artSiteIds = [...new Set(data.artRecords.map((record) => record.siteId).filter(Boolean))] as string[];
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (artClientIds.some((id) => !uuidPattern.test(id)) || artSiteIds.some((id) => !uuidPattern.test(id))) {
      throw new Error("Cliente ou unidade vinculados à ART possuem um identificador inválido. Atualize os cadastros e tente novamente.");
    }
    if (artClientIds.length) {
      const clients = await admin.from("dbs_control_clients")
        .select("id,status").in("id", artClientIds);
      if (clients.error) throw new Error("Não foi possível validar os clientes das ARTs: " + clients.error.message);
      const activeClients = new Set((clients.data ?? [])
        .filter((row: any) => normalizeDbsStatus(row.status) === "ativo")
        .map((row: any) => String(row.id)));
      if (artClientIds.some((id) => !activeClients.has(id))) {
        throw new Error("Uma das ARTs está vinculada a um cliente inexistente ou inativo. Atualize a seleção antes de salvar.");
      }
    }
    if (artSiteIds.length) {
      const sites = await admin.from("dbs_control_sites")
        .select("id,client_id,status").in("id", artSiteIds);
      if (sites.error) throw new Error("Não foi possível validar as unidades das ARTs: " + sites.error.message);
      const activeSites = new Map((sites.data ?? [])
        .filter((row: any) => normalizeDbsStatus(row.status) === "ativo")
        .map((row: any) => [String(row.id), String(row.client_id)]));
      for (const record of data.artRecords) {
        if (!record.siteId) continue;
        if (activeSites.get(record.siteId) !== record.clientId) {
          throw new Error("A unidade vinculada à ART " + record.number + " não pertence ao cliente selecionado ou está inativa.");
        }
      }
    }

    const primaryArt = data.artRecords[0] ?? null;
    const payload = {
      scope_key: scope.scopeKey,
      company_id: scope.companyId,
      owner_user_id: scope.ownerUserId,
      responsible_name: data.responsibleName,
      professional_title: data.professionalTitle || null,
      council: data.council,
      council_state: data.councilState,
      registration_number: data.registrationNumber,
      art_number: primaryArt?.number ?? null,
      art_service_scope: primaryArt?.serviceScope ?? null,
      art_client_id: primaryArt?.clientId ?? null,
      art_site_id: primaryArt?.siteId ?? null,
      art_applies_globally: primaryArt?.appliesGlobally ?? false,
      art_scope_description: primaryArt?.scopeDescription ?? null,
      art_valid_from: primaryArt?.validFrom ?? null,
      art_valid_until: primaryArt?.validUntil ?? null,
      art_records: data.artRecords,
      version: currentVersion + 1,
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    };

    const selectedColumns = "id,scope_key,responsible_name,professional_title,council,council_state,registration_number,art_number,art_service_scope,art_client_id,art_site_id,art_applies_globally,art_scope_description,art_valid_from,art_valid_until,art_records,version,updated_at";
    const saved = existing.data
      ? await admin.from(DBS_CONTROL_TECHNICAL_RESPONSIBILITY_TABLE)
          .update(payload).eq("id", existing.data.id).eq("version", currentVersion)
          .select(selectedColumns).maybeSingle()
      : await admin.from(DBS_CONTROL_TECHNICAL_RESPONSIBILITY_TABLE)
          .insert({ ...payload, created_by: user.id })
          .select(selectedColumns).maybeSingle();

    if (saved.error) {
      if (saved.error.code === "23505") throw new Error("Outro administrador salvou o cadastro ao mesmo tempo. Atualize a tela e confira a versão.");
      throw new Error("Não foi possível salvar a responsabilidade técnica: " + saved.error.message);
    }
    if (!saved.data) throw new Error("O cadastro foi alterado em outro acesso. Atualize a tela antes de tentar novamente.");
    // Invalida a leitura compartilhada para que outros administradores e os
    // celulares dos colaboradores recebam o cadastro atualizado no próximo GET.
    invalidateDbsControlHydrationCache();
    return saved.data;
  });

export const getDbsControlCloudState = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = await requireDbsControlUser(context);
    const collaboratorEmployee = user.role_key === "COLABORADOR" ? user.collaboratorEmployee ?? null : null;
    if (user.role_key === "COLABORADOR" && !collaboratorEmployee) {
      throw new Error("Funcionário sem acesso ativo ao DBS CONTROL.");
    }
    const collaboratorScope = collaboratorEmployee ? await getCollaboratorBaseScope(collaboratorEmployee) : null;
    const scope = await resolveDbsControlScope(user, collaboratorScope);

    const { data, error } = await supabaseAdmin
      .from("dbs_control_snapshots")
      .select("state, state_version, updated_at")
      .eq("scope_key", scope.scopeKey)
      .maybeSingle();

    if (error) throw new Error(error.message);

    // O snapshot é uma camada de cache, não a única fonte de leitura.
    // Se estiver ausente, consultar as tabelas operacionais sem gravar nem
    // recriar snapshot automaticamente. Só declarar fallback válido se houver
    // registros canônicos; isso evita substituir cache local por estado vazio.
    const snapshotState = data?.state && typeof data.state === "object" && !Array.isArray(data.state)
      ? data.state as Record<string, unknown>
      : {};
    const cacheKey = dbsControlHydrationCacheKey(user, scope, collaboratorEmployee, collaboratorScope);
    const snapshotUpdatedAt = data?.updated_at ?? null;
    const cached = dbsControlHydrationCache.get(cacheKey);
    let hydratedState: Record<string, unknown>;
    let hasCanonicalRecords: boolean;
    if (cached && cached.expiresAt > Date.now() && cached.snapshotUpdatedAt === snapshotUpdatedAt) {
      hydratedState = cached.state;
      hasCanonicalRecords = cached.hasCanonicalRecords;
    } else {
      // Concurrent tabs/devices using the same login and snapshot watermark share
      // one relational + attachment hydration instead of fanning out duplicate
      // reads across OS, event, attachment and catalog tables.
      const hydrationFlightKey = cacheKey + ":" + (snapshotUpdatedAt ?? "no-snapshot");
      let hydrationPromise = dbsControlHydrationInFlight.get(hydrationFlightKey);
      if (!hydrationPromise) {
        hydrationPromise = (async (): Promise<DbsControlHydrationResult> => {
          const canonicalHydratedState = await hydrateDbsControlStateFromCanonicalDb(
            snapshotState,
            scope.companyId,
            scope.scopeKey,
            collaboratorEmployee
              ? {
                  employeeId: String(collaboratorEmployee.id),
                  baseId: collaboratorScope?.baseId ?? null,
                  baseActive: collaboratorScope?.baseActive,
                  clientIds: collaboratorScope?.clientIds ?? [],
                  canIssueWorkOrders: collaboratorScope?.canIssueWorkOrders ?? false,
                }
              : undefined,
          );
          const hydrated = await hydrateStoredAttachmentUrls(canonicalHydratedState);
          const hasRecords = [
            hydrated.clientes,
            hydrated.equipamentos,
            hydrated.tecnicos,
            hydrated.ordens,
            hydrated.sites,
            hydrated.locais,
            hydrated.servicos,
            hydrated.pecas,
            hydrated.compras,
          ].some((items) => Array.isArray(items) && items.length > 0);
          return { state: hydrated, hasCanonicalRecords: hasRecords };
        })();
        dbsControlHydrationInFlight.set(hydrationFlightKey, hydrationPromise);
      }

      try {
        const hydrated = await hydrationPromise;
        hydratedState = hydrated.state;
        hasCanonicalRecords = hydrated.hasCanonicalRecords;
        const currentCache = dbsControlHydrationCache.get(cacheKey);
        const incomingAt = snapshotUpdatedAt ? Date.parse(snapshotUpdatedAt) : null;
        const currentAt = currentCache?.snapshotUpdatedAt ? Date.parse(currentCache.snapshotUpdatedAt) : null;
        const notOlderThanCached = !currentCache
          || currentCache.snapshotUpdatedAt === snapshotUpdatedAt
          || currentAt === null
          || (incomingAt !== null && Number.isFinite(incomingAt) && Number.isFinite(currentAt) && incomingAt >= currentAt);
        // A write invalidates the map while this promise is running. In that
        // case the old result may finish for its original caller, but cannot
        // repopulate the cache or block the next request from rehydrating.
        if (dbsControlHydrationInFlight.get(hydrationFlightKey) === hydrationPromise && notOlderThanCached) {
          dbsControlHydrationCache.set(cacheKey, {
            snapshotUpdatedAt,
            state: hydratedState,
            hasCanonicalRecords,
            expiresAt: Date.now() + DBS_CONTROL_HYDRATION_CACHE_TTL_MS,
          });
        }
      } finally {
        if (dbsControlHydrationInFlight.get(hydrationFlightKey) === hydrationPromise) {
          dbsControlHydrationInFlight.delete(hydrationFlightKey);
        }
      }
    }

    const technicalResponsibility = await loadDbsControlTechnicalResponsibility(scope.scopeKey);
    if (!data && !hasCanonicalRecords && !technicalResponsibility) return null;

    const stateWithTechnicalResponsibility = {
      ...hydratedState,
      responsabilidadeTecnica: technicalResponsibility,
    };

    const hydrated: DbsControlCloudStatePayload = {
      state: stateWithTechnicalResponsibility as unknown as DbsControlSerializableState,
      state_version: Number(data?.state_version ?? 1),
      updated_at: data?.updated_at ?? new Date().toISOString(),
      ...(data ? {} : { fallback_source: "canonical_tables" }),
    };

    if (user.role_key !== "COLABORADOR") return hydrated;

    return {
      ...hydrated,
      state: filterCollaboratorState(stateWithTechnicalResponsibility, collaboratorEmployee!.id, collaboratorEmployee!.login_email, collaboratorScope!) as DbsControlSerializableState,
      collaboratorScope: {
        baseId: collaboratorScope!.baseId,
        baseName: collaboratorScope!.baseName,
        baseActive: collaboratorScope!.baseActive,
        canIssueWorkOrders: collaboratorScope!.canIssueWorkOrders,
        clientCount: collaboratorScope!.clientIds.length,
      },
    };
  });


const DBS_CONTROL_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type DbsControlDeltaChanges = {
  clientes?: any[];
  sites?: any[];
  locais?: any[];
  equipamentos?: any[];
  servicos?: any[];
  pecas?: any[];
  compras?: any[];
  orcamentos?: any[];
  ordens?: any[];
};

type DbsControlDeltaInput = {
  requestId?: string;
  changes: DbsControlDeltaChanges;
};

async function resolveCollaboratorClientIdMap(
  scopeKey: string,
  changes: DbsControlDeltaChanges,
) {
  const rawIds = [...new Set((changes.ordens ?? [])
    .map((order: any) => String(order?.clienteId ?? order?.client_id ?? "").trim())
    .filter(Boolean))];
  const resolved = new Map<string, string>();
  const legacyIds: string[] = [];
  for (const rawId of rawIds) {
    if (DBS_CONTROL_UUID_RE.test(rawId)) resolved.set(rawId, rawId);
    else legacyIds.push(rawId);
  }
  // A collaborator cannot write client master data. This is read-only
  // canonicalization for old snapshots whose client id is still legacy.
  if (legacyIds.length && scopeKey) {
    const result = await supabaseAdmin
      .from("dbs_control_legacy_id_map")
      .select("legacy_key, canonical_id")
      .eq("scope_key", scopeKey)
      .eq("entity_type", "client")
      .in("legacy_key", legacyIds);
    if (result.error) throw new Error(result.error.message);
    for (const row of result.data ?? []) {
      const legacy = String((row as any).legacy_key ?? "").trim();
      const canonical = String((row as any).canonical_id ?? "").trim();
      if (legacy && canonical && DBS_CONTROL_UUID_RE.test(canonical)) resolved.set(legacy, canonical);
    }
  }
  return resolved;
}

async function resolveDbsControlWorkOrderLegacyMap(
  scopeKey: string,
  orders: any[],
) {
  const keys = [...new Set(orders.flatMap((order) => [
    order?.id,
    order?.protocolo,
    order?.protocol,
    order?.numero,
  ]).map((value) => String(value ?? "").trim()).filter((value) => value && !isDbsControlUuid(value)))];
  const resolved = new Map<string, string>();
  if (!keys.length || !scopeKey) return resolved;
  const result = await supabaseAdmin
    .from("dbs_control_legacy_id_map")
    .select("legacy_key, canonical_id")
    .eq("scope_key", scopeKey)
    .eq("entity_type", "work_order")
    .in("legacy_key", keys);
  if (result.error) throw new Error(result.error.message);
  for (const row of result.data ?? []) {
    const legacy = String((row as any).legacy_key ?? "").trim();
    const canonical = String((row as any).canonical_id ?? "").trim();
    if (legacy && isDbsControlUuid(canonical)) resolved.set(legacy, canonical);
  }
  return resolved;
}

function isDbsControlUuid(value: unknown) {
  return DBS_CONTROL_UUID_RE.test(String(value ?? ""));
}

function getDbsControlEmployeeId(order: any) {
  const candidates = [
    order?.employeeId,
    order?.employee_id,
    order?.assignedEmployeeId,
    order?.assigned_employee_id,
    order?.tecnicoId,
  ]
    .map((value) => String(value ?? "").trim())
    .filter(Boolean);
  // Snapshots antigos podem preencher primeiro um identificador legado. Dê
  // preferência a qualquer UUID canônico presente nos aliases antes de
  // considerar o valor legado (que será descartado pela validação da FK).
  return candidates.find((value) => isDbsControlUuid(value)) ?? candidates[0] ?? "";
}

function deltaRecordKey(record: any, fallback: string) {
  return String(record?.id ?? record?.codigo ?? record?.numero ?? record?.protocolo ?? fallback).trim();
}

function normalizeDbsControlDelta(input: DbsControlDeltaInput): DbsControlDeltaChanges {
  const source = input?.changes;
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new Error("Alterações do DBS CONTROL inválidas.");
  }
  const allowed: Array<keyof DbsControlDeltaChanges> = [
    "clientes", "sites", "locais", "equipamentos", "servicos", "pecas", "compras", "orcamentos", "ordens",
  ];
  const normalized: DbsControlDeltaChanges = {};
  let total = 0;
  for (const key of allowed) {
    const values = source[key];
    if (values === undefined) continue;
    if (!Array.isArray(values)) throw new Error(`Delta ${key} inválido: esperado array de registros.`);
    if (values.length > 2000) throw new Error(`Delta ${key} excede o limite seguro de 2.000 registros.`);
    total += values.length;
    normalized[key] = values.map((value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error(`Delta ${key} contém um registro inválido.`);
      }
      return value;
    });
  }
  if (total > 6000) throw new Error("O lote de alterações excede o limite seguro; sincronize em lotes menores.");
  const serialized = JSON.stringify(normalized);
  if (serialized.length > 8 * 1024 * 1024) throw new Error("O lote de alterações excede 8 MB.");
  return normalized;
}

function storedDeltaRecord(record: any) {
  const normalized = stripStoredAttachmentPayloads({ ordens: [record] });
  return (normalized.ordens as any[])[0] ?? record;
}

async function persistDbsControlLegacyEntityDeltas(
  scopeKey: string,
  userId: string,
  entityType: "compra" | "orcamento",
  records: any[],
  requestId: string,
) {
  let applied = 0;
  for (const record of records) {
    const recordKey = deltaRecordKey(record, `${requestId}:${entityType}:${applied}`);
    if (!recordKey) throw new Error(`Registro de ${entityType} sem identificador estável.`);
    const idempotencyKey = `${requestId}:${entityType}:${recordKey}`.slice(0, 240);
    const existingResult = await supabaseAdmin
      .from("dbs_control_entity_records")
      .select("id,version,idempotency_key")
      .eq("scope_key", scopeKey)
      .eq("entity_type", entityType)
      .eq("record_key", recordKey)
      .maybeSingle();
    if (existingResult.error) throw new Error(existingResult.error.message);
    const existing = existingResult.data;
    if (existing?.idempotency_key === idempotencyKey) continue;
    const expectedVersion = Number(record?.version);
    if (existing && Number.isFinite(expectedVersion) && expectedVersion > 0 && expectedVersion !== Number(existing.version)) {
      throw new Error(`Conflito de versão no registro ${entityType}/${recordKey}; recarregue antes de salvar.`);
    }
    const payload = storedDeltaRecord(record) as Record<string, unknown>;
    if (!existing) {
      const inserted = await supabaseAdmin.from("dbs_control_entity_records").insert({
        scope_key: scopeKey,
        entity_type: entityType,
        record_key: recordKey,
        payload: payload as any,
        version: 1,
        idempotency_key: idempotencyKey,
        updated_by: userId,
        deleted_at: record?.deleted ? new Date().toISOString() : null,
      } as any).select("id").single();
      if (inserted.error) throw new Error(inserted.error.message);
    } else {
      const updated = await supabaseAdmin.from("dbs_control_entity_records").update({
        payload: payload as any,
        version: Number(existing.version) + 1,
        idempotency_key: idempotencyKey,
        updated_by: userId,
        deleted_at: record?.deleted ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      } as any).eq("id", existing.id).eq("version", existing.version).select("id").maybeSingle();
      if (updated.error) throw new Error(updated.error.message);
      if (!updated.data) throw new Error(`Conflito de versão no registro ${entityType}/${recordKey}; nenhum dado foi sobrescrito.`);
    }
    applied += 1;
  }
  return applied;
}

function dbsControlPartPayload(
  record: any,
  userId: string,
  requestId: string,
  scopeKey: string,
) {
  const rawId = String(record?.id ?? '').trim();
  const costRaw = record?.cost_cents ?? record?.custo;
  const saleRaw = record?.sale_cents ?? record?.venda;
  const cost = Number(costRaw ?? 0);
  const sale = Number(saleRaw ?? 0);
  return {
    actor_user_id: userId,
    id: isDbsControlUuid(rawId) ? rawId : undefined,
    sku: String(record?.sku ?? '').trim(),
    name: String(record?.name ?? record?.nome ?? '').trim(),
    description: String(record?.description ?? record?.descricao ?? '').trim(),
    supplier_id: isDbsControlUuid(String(record?.supplier_id ?? record?.supplierId ?? '').trim()) ? String(record?.supplier_id ?? record?.supplierId).trim() : null,
    measure_unit_id: isDbsControlUuid(String(record?.measure_unit_id ?? record?.measureUnitId ?? '').trim()) ? String(record?.measure_unit_id ?? record?.measureUnitId).trim() : null,
    require_master_data: record?.require_master_data === true || record?.requireMasterData === true,
    cost_cents: Number.isFinite(cost)
      ? (record?.cost_cents !== undefined ? Math.round(cost) : Math.round(cost * 100))
      : 0,
    sale_cents: Number.isFinite(sale)
      ? (record?.sale_cents !== undefined ? Math.round(sale) : Math.round(sale * 100))
      : 0,
    // The UI uses both "arquivado" and "inativo" while the relational
    // catalogue intentionally has only active/inactive states. Never turn an
    // archived/deleted row back into an active part during a retry or
    // hydration.
    status: ['inativo', 'inativa', 'arquivado', 'arquivada', 'excluido', 'excluida', 'deleted']
      .includes(String(record?.status ?? 'ativo').trim().toLocaleLowerCase('pt-BR'))
      ? 'inativo'
      : 'ativo',
    scope_key: scopeKey,
    idempotency_key: `${requestId}:part:${rawId || record?.sku || crypto.randomUUID()}`.slice(0, 240),
  };
}

async function persistDbsControlPartDelta(
  record: any,
  userId: string,
  requestId: string,
  scope: { scopeKey: string; companyId: string | null },
) {
  const payload = dbsControlPartPayload(record, userId, requestId, scope.scopeKey);
  if (!payload.sku || !payload.name) throw new Error('Peça sem SKU ou nome; o registro não foi gravado.');
  // The safe wrapper records the request hash and replays the original result
  // on retries. Calling the legacy function directly used to increment the
  // part version on every network retry, making a successful purchase look
  // like a disappearing/duplicated catalogue change.
  const result = await (supabaseAdmin as any).rpc('dbs_control_upsert_part_safe', { p_payload: payload });
  if (result.error) throw new Error(result.error.message);
  const data = result.data as Record<string, unknown> | null;
  const partId = String(data?.part_id ?? '').trim();
  if (!partId) throw new Error('A peça foi processada, mas o banco não retornou o identificador relacional.');

  // Importações antigas podem trazer saldo no campo `opening_quantity`. Esse
  // saldo não é descartado e também não é escrito diretamente na tabela de
  // peças: entra como ajuste imutável, com Ledger e Outbox, protegido pela
  // mesma chave de idempotência em todos os retries.
  const legacyOpeningQuantity = record?.opening_quantity ?? record?.saldoInicial
    ?? (record?.stock_source === undefined && record?.stock_quantity === undefined ? record?.qtd : 0);
  const openingQuantity = Number(legacyOpeningQuantity ?? 0);
  if (Number.isFinite(openingQuantity) && openingQuantity > 0) {
    const openingCostRaw = Number(record?.opening_unit_cost_cents ?? record?.custoInicial ?? record?.cost_cents ?? record?.custo ?? 0);
    const openingUnitCostCents = Number.isFinite(openingCostRaw)
      ? (record?.opening_unit_cost_cents !== undefined || record?.cost_cents !== undefined
          ? Math.round(openingCostRaw)
          : Math.round(openingCostRaw * 100))
      : 0;
    const opening = await (supabaseAdmin as any).rpc('dbs_control_apply_opening_balance', {
      p_payload: {
        actor_user_id: userId,
        company_id: scope.companyId,
        scope_key: scope.scopeKey,
        part_id: partId,
        quantity: openingQuantity,
        unit_cost_cents: Math.max(0, openingUnitCostCents),
        idempotency_key: `opening-balance:${scope.scopeKey}:${partId}`.slice(0, 240),
      },
    });
    if (opening.error) throw new Error(opening.error.message);
  }
  return { ...data, part_id: partId };
}

function purchasePartId(record: any, partMap?: Map<string, string>) {
  const raw = String(record?.part_id ?? record?.partId ?? record?.pecaId ?? '').trim();
  if (!raw) return '';
  return partMap?.get(raw) ?? raw;
}

function purchaseLineItems(record: any, partMap?: Map<string, string>) {
  const source = Array.isArray(record?.itens) && record.itens.length > 0
    ? record.itens
    : [record];
  const fallbackPartId = purchasePartId(record, partMap);
  return source.map((line: any) => {
    const partId = purchasePartId(line, partMap) || fallbackPartId;
    const partSku = String(line?.part_sku ?? line?.partSku ?? line?.sku
      ?? record?.part_sku ?? record?.partSku ?? record?.sku ?? '').trim();
    const quantity = Number(line?.quantity ?? line?.qtd ?? record?.quantity ?? record?.qtd ?? 0);
    const unitRaw = Number(line?.unit_cost_cents ?? line?.unitCost ?? line?.custoUnitario
      ?? record?.unit_cost_cents ?? record?.unitCost ?? record?.custoUnitario ?? 0);
    const totalRaw = Number(line?.total_cents ?? line?.valor ?? record?.total_cents ?? record?.valor ?? 0);
    const unitCostCents = Number.isFinite(unitRaw) && unitRaw > 0
      ? (line?.unit_cost_cents !== undefined || record?.unit_cost_cents !== undefined
        ? Math.round(unitRaw)
        : Math.round(unitRaw * 100))
      : (Number.isFinite(totalRaw) ? Math.round((line?.total_cents !== undefined || record?.total_cents !== undefined ? totalRaw : totalRaw * 100) / Math.max(quantity, 1)) : 0);
    return {
      part_id: partId,
      part_sku: partSku,
      quantity,
      unit_cost_cents: Math.max(0, unitCostCents),
    };
  }).filter((line: any) => Number.isFinite(line.quantity) && line.quantity > 0);
}

async function resolveDbsPurchasePartIds(items: any[], partMap?: Map<string, string>) {
  const candidateIds = [...new Set(items
    .map((line: any) => partMap?.get(String(line.part_id ?? '').trim()) ?? String(line.part_id ?? '').trim())
    .filter((id: string) => isDbsControlUuid(id)))];
  const skus = [...new Set(items.map((line: any) => String(line.part_sku ?? '').trim()).filter(Boolean))];
  const [byIdResult, bySkuResult] = await Promise.all([
    candidateIds.length
      ? supabaseAdmin.from('dbs_control_parts').select('id').in('id', candidateIds)
      : Promise.resolve({ data: [], error: null } as any),
    skus.length
      ? supabaseAdmin.from('dbs_control_parts').select('id,sku').in('sku', skus)
      : Promise.resolve({ data: [], error: null } as any),
  ]);
  if (byIdResult.error) throw new Error(byIdResult.error.message);
  if (bySkuResult.error) throw new Error(bySkuResult.error.message);
  const validIds = new Set((byIdResult.data ?? []).map((row: any) => String(row.id)));
  const skuMatches = new Map<string, string>();
  const ambiguousSkus = new Set<string>();
  for (const row of bySkuResult.data ?? []) {
    const sku = String(row.sku ?? '').trim();
    const id = String(row.id ?? '').trim();
    if (!sku || !id) continue;
    const existing = skuMatches.get(sku);
    if (existing && existing !== id) ambiguousSkus.add(sku);
    else skuMatches.set(sku, id);
  }
  return items.map((line: any) => {
    const rawId = String(partMap?.get(String(line.part_id ?? '').trim()) ?? line.part_id ?? '').trim();
    const sku = String(line.part_sku ?? '').trim();
    let partId = isDbsControlUuid(rawId) && validIds.has(rawId) ? rawId : '';
    if (!partId && sku) {
      if (ambiguousSkus.has(sku)) throw new Error(`SKU ${sku} está duplicado no catálogo; selecione a peça pelo identificador correto.`);
      partId = skuMatches.get(sku) ?? '';
    }
    if (!partId) {
      const reference = sku || rawId || 'sem SKU/ID';
      throw new Error(`A compra não foi integrada: a peça ${reference} não foi encontrada no catálogo relacional. Atualize o cadastro da peça e tente novamente.`);
    }
    return { ...line, part_id: partId };
  });
}

async function persistDbsControlPurchaseDelta(
  record: any,
  user: DbsControlUser,
  scope: { scopeKey: string; companyId: string | null },
  requestId: string,
  partMap?: Map<string, string>,
) {
  const items = purchaseLineItems(record, partMap);
  if (!items.length) return null;
  // Historical rows without any part reference remain in the legacy read model.
  // A purchase that does reference a part must never silently fall back: it is
  // either resolved to the canonical relational UUID or fails visibly.
  if (!items.some((line: any) => String(line.part_id ?? '').trim() || String(line.part_sku ?? '').trim())) return null;
  const resolvedItems = await resolveDbsPurchasePartIds(items, partMap);
  const quantity = resolvedItems.reduce((sum: number, line: any) => sum + Number(line.quantity || 0), 0);
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('A quantidade da compra precisa ser maior que zero.');
  const purchaseDate = String(record?.purchase_date ?? record?.data ?? record?.date ?? '').trim();
  const normalizedDate = purchaseDate && /^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)
    ? purchaseDate
    : new Date().toISOString().slice(0, 10);
  const legacyKey = String(record?.legacy_key ?? record?.id ?? '').trim() || null;
  const idempotencyKey = `${requestId}:purchase:${legacyKey ?? items[0].part_id}`.slice(0, 240);
  const registered = await (supabaseAdmin as any).rpc('dbs_control_register_purchase', {
    p_payload: {
      actor_user_id: user.id,
      company_id: scope.companyId,
      scope_key: scope.scopeKey,
      supplier_name: String(record?.supplier_name ?? record?.fornecedor ?? '').trim(),
      document_number: String(record?.document_number ?? record?.nota ?? record?.numeroNota ?? '').trim() || null,
      purchase_date: normalizedDate,
      payment_status: 'unpaid',
      idempotency_key: idempotencyKey,
      legacy_key: legacyKey,
      items: resolvedItems.map(({ part_sku: _partSku, ...line }: any) => line),
    },
  });
  if (registered.error) throw new Error(registered.error.message);
  const purchase = registered.data as Record<string, unknown>;
  const purchaseId = String(purchase?.purchase_id ?? '').trim();
  if (!isDbsControlUuid(purchaseId)) throw new Error('Compra registrada sem identificador relacional válido.');

  const requestedStatus = String(record?.status ?? '').trim().toLocaleLowerCase('pt-BR')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const shouldReceive = ['received', 'recebido', 'recebida'].includes(requestedStatus)
    || String(purchase?.status ?? '').trim().toLowerCase() === 'received';
  if (!shouldReceive) return purchase;

  const received = await (supabaseAdmin as any).rpc('dbs_control_receive_registered_purchase', {
    p_purchase_id: purchaseId,
    p_actor_user_id: user.id,
    p_idempotency_key: `${requestId}:purchase-receive:${purchaseId}`.slice(0, 240),
  });
  if (received.error) throw new Error(received.error.message);
  return { ...purchase, ...(received.data as Record<string, unknown>), purchase_id: purchaseId };
}

function normalizeDbsControlEquipmentInstallationDate(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;

  const br = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const iso = br ? br[3] + "-" + br[2] + "-" + br[1] : raw;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    throw new Error("DBS_EQUIPMENT_INVALID_DATE: informe uma data de instalação válida.");
  }

  const [year, month, day] = iso.split("-").map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new Error("DBS_EQUIPMENT_INVALID_DATE: informe uma data de instalação válida.");
  }
  return iso;
}

async function persistDbsControlCollaboratorEquipmentCreates(
  records: any[],
  employee: any,
  collaboratorScope: {
    baseId?: string | null;
    baseActive?: boolean;
    clientIds?: string[];
    companyId?: string | null;
  } | null,
  changedOrders: any[] = [],
  workOrderLegacyMap: Map<string, string> = new Map(),
) {
  if (!Array.isArray(records) || records.length === 0) {
    return { equipmentMap: new Map<string, string>(), applied: 0 };
  }

  const employeeId = String(employee?.id ?? "").trim();
  const allowedClientIds = new Set((collaboratorScope?.clientIds ?? [])
    .map((id) => String(id).trim())
    .filter((id) => DBS_CONTROL_UUID_RE.test(id)));

  if (!employeeId || !collaboratorScope?.baseId
    || collaboratorScope.baseActive !== true || allowedClientIds.size === 0) {
    throw new Error("DBS_EQUIPMENT_BASE_REQUIRED: o cadastro exige uma base ativa e um cliente vinculado a ela.");
  }

  const equipmentMap = new Map<string, string>();
  let applied = 0;
  const clientStatusById = new Map<string, string>();
  const siteClientById = new Map<string, string>();

  const normalizeTag = (value: unknown) => String(value ?? "")
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR");

  const normalizeDate = normalizeDbsControlEquipmentInstallationDate;

  const equipmentPayload = (record: any, clientId: string, siteId: string | null) => {
    const tag = String(record?.tag ?? record?.patrimonio ?? record?.codigo ?? record?.tag_code ?? "").trim();
    if (tag.length > 120) throw new Error("DBS_EQUIPMENT_TAG_INVALID: a TAG deve ter no máximo 120 caracteres.");
    const refrigerant = String(record?.gas ?? record?.tipoGas ?? record?.refrigerant_type ?? "").trim();
    const notes = String(record?.observacoes ?? record?.descricao ?? record?.technical_notes ?? "").trim();
    const technicalNotes = [
      notes,
      refrigerant ? "Gás refrigerante: " + refrigerant : "",
    ].filter(Boolean).join("\n") || null;
    // A coluna tag_code aceita NULL. A TAG é opcional no cadastro do técnico.
    // O colaborador não controla o status: novos ativos entram ativos.
    return {
      client_id: clientId,
      site_id: siteId,
      tag_code: tag || null,
      equipment_type: String(record?.tipo ?? record?.type ?? record?.equipment_type ?? "").trim() || null,
      brand: String(record?.marca ?? record?.fabricante ?? record?.brand ?? "").trim() || null,
      model: String(record?.modelo ?? record?.model ?? "").trim() || null,
      serial_number: String(record?.serie ?? record?.numeroSerie ?? record?.serial_number ?? "").trim() || null,
      capacity: String(record?.capacidade ?? record?.capacity ?? "").trim() || null,
      environment: String(record?.ambiente ?? record?.localizacao ?? record?.environment ?? "").trim() || null,
      installation_date: normalizeDate(record?.dataInstalacao ?? record?.installation_date),
      status: "ativo",
      technical_notes: technicalNotes,
    };
  };

  const matchesExisting = (row: any, expected: Record<string, unknown>) =>
    Object.entries(expected).every(([key, value]) => (row as any)?.[key] === value);

  for (const record of records) {
    const rawId = String(record?.id ?? "").trim();
    let orderId = String(record?.ordemServicoId ?? record?.workOrderId ?? record?.work_order_id ?? "").trim();
    if (!DBS_CONTROL_UUID_RE.test(rawId)) {
      throw new Error("DBS_EQUIPMENT_ID_INVALID: não foi possível identificar o equipamento para sincronizar.");
    }
    if (!DBS_CONTROL_UUID_RE.test(orderId)) {
      // Alguns clientes offline antigos preservam o vínculo na OS, mas não
      // repetem ordemServicoId dentro do registro de equipamento. Só derive a
      // origem quando exatamente uma OS do mesmo delta referencia este ID;
      // a consulta canônica abaixo ainda valida atribuição, cliente e status.
      const linkedOrders = changedOrders.filter((order: any) => {
        const linkedIds = [
          ...(Array.isArray(order?.equipamentosIds) ? order.equipamentosIds : []),
          ...(Array.isArray(order?.equipamentoIds) ? order.equipamentoIds : []),
          ...(order?.equipamentoId ? [order.equipamentoId] : []),
        ].map((id: unknown) => String(id ?? "").trim());
        return linkedIds.includes(rawId);
      });
      if (linkedOrders.length === 1) {
        const linkedOrderId = String(linkedOrders[0]?.id ?? "").trim();
        orderId = DBS_CONTROL_UUID_RE.test(linkedOrderId)
          ? linkedOrderId
          : String(workOrderLegacyMap.get(linkedOrderId) ?? "").trim();
      }
    }
    if (!DBS_CONTROL_UUID_RE.test(orderId)) {
      throw new Error("DBS_EQUIPMENT_OS_REQUIRED: não foi possível identificar a OS de origem do equipamento.");
    }

    // O cliente é obtido da OS canônica no banco, nunca escolhido pelo colaborador.
    const workOrderResult = await supabaseAdmin
      .from("dbs_control_work_orders")
      .select("id,client_id,site_id,assigned_employee_id,status,completed_at")
      .eq("id", orderId)
      .maybeSingle();
    if (workOrderResult.error) {
      throw new Error("Falha ao validar a OS do equipamento: " + workOrderResult.error.message);
    }
    const workOrder = workOrderResult.data;
    if (!workOrder) {
      throw new Error("DBS_EQUIPMENT_OS_NOT_FOUND: a OS de origem não existe mais na base oficial.");
    }
    if (String(workOrder.assigned_employee_id ?? "") !== employeeId) {
      throw new Error("DBS_EQUIPMENT_OS_NOT_ASSIGNED: somente o colaborador responsável pela OS pode cadastrar equipamento nela.");
    }
    const orderStatus = normalizeDbsStatus(workOrder.status).replace(/\s+/g, "_");
    const closedStatuses = ["concluida", "concluido", "finalizada", "finalizado", "encerrada", "encerrado", "fechada", "fechado", "cancelada", "cancelado", "cancelled", "completed", "complete"];
    if (workOrder.completed_at || closedStatuses.includes(orderStatus)) {
      throw new Error("DBS_EQUIPMENT_OS_CLOSED: não é permitido cadastrar equipamento em uma OS encerrada ou cancelada.");
    }

    const clientId = String(workOrder.client_id ?? "").trim();
    const declaredClientId = String(record?.clienteId ?? record?.client_id ?? "").trim();
    if (declaredClientId && declaredClientId !== clientId) {
      throw new Error("DBS_EQUIPMENT_CLIENT_MISMATCH: o cliente informado não corresponde ao cliente oficial desta OS.");
    }
    if (!DBS_CONTROL_UUID_RE.test(clientId) || !allowedClientIds.has(clientId)) {
      throw new Error("DBS_EQUIPMENT_CLIENT_OUT_OF_SCOPE: o cliente desta OS não pertence à base ativa do colaborador.");
    }

    let clientStatus = clientStatusById.get(clientId);
    if (!clientStatus) {
      const clientResult = await supabaseAdmin
        .from("dbs_control_clients")
        .select("id,status")
        .eq("id", clientId)
        .maybeSingle();
      if (clientResult.error) throw new Error("Falha ao validar o cliente do equipamento: " + clientResult.error.message);
      if (!clientResult.data) {
        throw new Error("DBS_EQUIPMENT_CLIENT_NOT_FOUND: o cliente desta OS não foi encontrado na base oficial.");
      }
      clientStatus = normalizeDbsStatus(clientResult.data.status);
      clientStatusById.set(clientId, clientStatus);
    }
    if (clientStatus !== "ativo") {
      throw new Error("DBS_EQUIPMENT_CLIENT_INACTIVE: não é permitido cadastrar equipamento em cliente inativo.");
    }

    // Quando a OS possui local cadastrado, esse local é herdado automaticamente.
    const siteRawId = String(record?.siteId ?? record?.localId ?? record?.site_id ?? workOrder.site_id ?? "").trim();
    let siteId: string | null = null;
    if (siteRawId) {
      if (!DBS_CONTROL_UUID_RE.test(siteRawId)) {
        throw new Error("DBS_EQUIPMENT_SITE_INVALID: selecione um local cadastrado para este cliente.");
      }
      const knownSiteClient = siteClientById.get(siteRawId);
      if (knownSiteClient) {
        if (knownSiteClient !== clientId) {
          throw new Error("DBS_EQUIPMENT_SITE_CLIENT_MISMATCH: o local selecionado pertence a outro cliente.");
        }
      } else {
        const siteResult = await supabaseAdmin
          .from("dbs_control_sites")
          .select("id,client_id,status")
          .eq("id", siteRawId)
          .maybeSingle();
        if (siteResult.error) throw new Error("Falha ao validar o local do equipamento: " + siteResult.error.message);
        if (!siteResult.data || String(siteResult.data.client_id) !== clientId
          || normalizeDbsStatus(siteResult.data.status) !== "ativo") {
          throw new Error("DBS_EQUIPMENT_SITE_INVALID: o local herdado da OS não está ativo ou não pertence ao cliente.");
        }
        siteClientById.set(siteRawId, clientId);
      }
      siteId = siteRawId;
    }

    const payload = equipmentPayload(record, clientId, siteId);
    const linkEquipmentToOrder = async () => {
      const linkResult = await supabaseAdmin
        .from("dbs_control_work_order_equipment")
        .upsert({ work_order_id: orderId, equipment_id: rawId }, { onConflict: "work_order_id,equipment_id" });
      if (linkResult.error) {
        throw new Error("Falha ao vincular o equipamento à OS " + orderId + ": " + linkResult.error.message);
      }
    };

    // Reenvio após timeout: aceitar o mesmo UUID/conteúdo e concluir o vínculo
    // pendente, sem criar outro ativo nem alterar um equipamento existente.
    const existingResult = await supabaseAdmin
      .from("dbs_control_equipment")
      .select("id,client_id,site_id,tag_code,equipment_type,brand,model,serial_number,capacity,environment,installation_date,status,technical_notes")
      .eq("id", rawId)
      .maybeSingle();
    if (existingResult.error) throw new Error("Falha ao verificar equipamento já enviado: " + existingResult.error.message);
    if (existingResult.data) {
      if (!matchesExisting(existingResult.data, { id: rawId, ...payload })) {
        throw new Error("DBS_EQUIPMENT_ID_ALREADY_USED: este identificador já pertence a outro equipamento; nenhum dado existente foi alterado.");
      }
      await linkEquipmentToOrder();
      equipmentMap.set(rawId, rawId);
      invalidateDbsControlHydrationCache();
      continue;
    }

    // A TAG é opcional. Quando informada, evita duplicidade dentro do mesmo cliente.
    if (payload.tag_code) {
      const wantedTag = normalizeTag(payload.tag_code);
      for (let offset = 0; ; offset += 500) {
        const tagResult = await supabaseAdmin
          .from("dbs_control_equipment")
          .select("id,tag_code")
          .eq("client_id", clientId)
          .not("tag_code", "is", null)
          .order("id", { ascending: true })
          .range(offset, offset + 499);
        if (tagResult.error) throw new Error("Falha ao conferir TAGs deste cliente: " + tagResult.error.message);
        const collision = (tagResult.data ?? []).find((row: any) => normalizeTag(row.tag_code) === wantedTag);
        if (collision) {
          throw new Error("DBS_EQUIPMENT_TAG_DUPLICATE: já existe equipamento com esta TAG para este cliente.");
        }
        if ((tagResult.data ?? []).length < 500) break;
      }
    }

    const insertResult = await supabaseAdmin
      .from("dbs_control_equipment")
      .insert({ id: rawId, ...payload })
      .select("id")
      .single();

    if (insertResult.error || !insertResult.data) {
      // Se a resposta se perder após o commit, confirmar pelo mesmo UUID.
      const retryRead = await supabaseAdmin
        .from("dbs_control_equipment")
        .select("id,client_id,site_id,tag_code,equipment_type,brand,model,serial_number,capacity,environment,installation_date,status,technical_notes")
        .eq("id", rawId)
        .maybeSingle();
      if (retryRead.error) {
        throw new Error("Falha ao confirmar o equipamento após a inclusão: " + retryRead.error.message);
      }
      if (!retryRead.data || !matchesExisting(retryRead.data, { id: rawId, ...payload })) {
        throw new Error(insertResult.error?.message ?? "Não foi possível confirmar a inclusão do equipamento na base oficial.");
      }
    }

    await linkEquipmentToOrder();
    equipmentMap.set(rawId, rawId);
    applied += 1;
    // Se o vínculo falhar depois da inclusão, a próxima tentativa usa o mesmo
    // UUID e conclui apenas o vínculo faltante.
    invalidateDbsControlHydrationCache();
  }

  return { equipmentMap, applied };
}


async function persistDbsControlMasterDeltas(
  changes: DbsControlDeltaChanges,
  user: DbsControlUser,
  requestId = `master:${user.id}`,
  scope: { scopeKey: string; companyId: string | null },
) {
  const clientMap = new Map<string, string>();
  const siteMap = new Map<string, string>();
  const equipmentMap = new Map<string, string>();
  const serviceMap = new Map<string, string>();
  const partMap = new Map<string, string>();
  const isAdmin = isDbsControlAdminRole(user.role_key);
  if (!isAdmin) return { clientMap, siteMap, equipmentMap, serviceMap, partMap, applied: 0, appliedParts: [] };
  let applied = 0;
  const appliedParts: Array<{ local_id: string | null; part_id: string; sku: string }> = [];

  for (const client of changes.clientes ?? []) {
    const rawId = String(client?.id ?? "").trim();
    const cnpj = String(client?.cnpj ?? client?.CNPJ ?? "").replace(/\D/g, "") || null;
    const byId = isDbsControlUuid(rawId)
      ? await supabaseAdmin.from("dbs_control_clients").select("id").eq("id", rawId).maybeSingle()
      : { data: null, error: null } as any;
    if (byId.error) throw new Error(byId.error.message);
    let canonicalId = byId.data?.id ? String(byId.data.id) : "";
    if (!canonicalId && cnpj) {
      const byCnpj = await supabaseAdmin.from("dbs_control_clients").select("id").eq("cnpj", cnpj).limit(1).maybeSingle();
      if (byCnpj.error) throw new Error(byCnpj.error.message);
      canonicalId = byCnpj.data?.id ? String(byCnpj.data.id) : "";
    }
    const payload: any = {
      legal_name: String(client?.razaoSocial ?? client?.razao_social ?? client?.legal_name ?? client?.nome ?? client?.name ?? "").trim(),
      trade_name: String(client?.nomeFantasia ?? client?.nome_fantasia ?? client?.trade_name ?? client?.nome ?? client?.name ?? "").trim() || null,
      cnpj,
      phone: String(client?.telefone ?? client?.phone ?? "").trim() || null,
      email: String(client?.email ?? "").trim() || null,
      notes: String(client?.observacoes ?? client?.notes ?? "").trim() || null,
      address: String(client?.endereco ?? client?.address ?? "").trim() || null,
      contact_name: String(client?.contato ?? client?.contact_name ?? "").trim() || null,
      status: String(client?.status ?? "ativo").toLowerCase() === "inativo" || client?.archived_at || client?.arquivadaEm || client?.deleted_at || client?.excluidoEm ? "inativo" : "ativo",
      archived_at: client?.archived_at ?? client?.arquivadaEm ?? null,
      deleted_at: client?.deleted_at ?? client?.excluidoEm ?? null,
      updated_at: new Date().toISOString(),
    };
    if (!payload.legal_name) throw new Error("Cliente sem razão social/nome; o registro não foi gravado.");
    if (canonicalId) {
      const updated = await supabaseAdmin.from("dbs_control_clients").update(payload).eq("id", canonicalId).select("id").single();
      if (updated.error) throw new Error(updated.error.message);
    } else {
      if (isDbsControlUuid(rawId)) payload.id = rawId;
      const inserted = await supabaseAdmin.from("dbs_control_clients").insert(payload).select("id").single();
      if (inserted.error || !inserted.data) throw new Error(inserted.error?.message ?? "Cliente não retornado.");
      canonicalId = String(inserted.data.id);
    }
    if (rawId) clientMap.set(rawId, canonicalId);
    if (canonicalId) clientMap.set(canonicalId, canonicalId);
    applied += 1;
  }

  for (const site of [...(changes.sites ?? []), ...(changes.locais ?? [])]) {
    const rawId = String(site?.id ?? "").trim();
    const rawClientId = String(site?.clienteId ?? site?.client_id ?? "").trim();
    const clientId = clientMap.get(rawClientId) ?? (isDbsControlUuid(rawClientId) ? rawClientId : "");
    if (!clientId) throw new Error(`Local ${rawId || "sem id"} sem cliente relacional válido.`);
    const payload: any = {
      client_id: clientId,
      name: String(site?.nome ?? site?.name ?? "Local").trim() || "Local",
      address_json: site?.address_json ?? { texto: String(site?.endereco ?? "") },
      contact_name: String(site?.contato ?? site?.contact_name ?? "").trim() || null,
      contact_phone: String(site?.telefone ?? site?.contact_phone ?? "").trim() || null,
      contact_email: String(site?.email ?? site?.contact_email ?? "").trim() || null,
      notes: String(site?.observacoes ?? site?.notes ?? "").trim() || null,
      status: String(site?.status ?? "ativo"),
      updated_at: new Date().toISOString(),
    };
    if (isDbsControlUuid(rawId)) payload.id = rawId;
    const saved = await supabaseAdmin.from("dbs_control_sites").upsert(payload).select("id").single();
    if (saved.error || !saved.data) throw new Error(saved.error?.message ?? "Local não retornado.");
    if (rawId) siteMap.set(rawId, String(saved.data.id));
    siteMap.set(String(saved.data.id), String(saved.data.id));
    applied += 1;
  }

  for (const equipment of changes.equipamentos ?? []) {
    const rawId = String(equipment?.id ?? "").trim();
    const rawClientId = String(equipment?.clienteId ?? equipment?.client_id ?? "").trim();
    const clientId = clientMap.get(rawClientId) ?? (isDbsControlUuid(rawClientId) ? rawClientId : "");
    if (!clientId) throw new Error(`Equipamento ${rawId || "sem id"} sem cliente relacional válido.`);
    const rawSiteId = String(equipment?.siteId ?? equipment?.localId ?? equipment?.site_id ?? "").trim();
    const resolvedSiteId = rawSiteId ? (siteMap.get(rawSiteId) ?? (isDbsControlUuid(rawSiteId) ? rawSiteId : "")) : null;
    if (rawSiteId && !resolvedSiteId) throw new Error("DBS_EQUIPMENT_SITE_NOT_FOUND: loja não encontrada na base oficial.");
    if (resolvedSiteId) {
      const siteResult = await supabaseAdmin.from("dbs_control_sites").select("id,client_id").eq("id",resolvedSiteId).maybeSingle();
      if (siteResult.error) throw new Error("Falha ao validar loja do equipamento: "+siteResult.error.message);
      if (!siteResult.data || String(siteResult.data.client_id)!==clientId) throw new Error("DBS_EQUIPMENT_SITE_CLIENT_MISMATCH: a loja não pertence ao cliente proprietário.");
    }
    let existingInstallationDate: string | null = null;
    if (isDbsControlUuid(rawId)) {
      const existingEquipment = await supabaseAdmin.from("dbs_control_equipment").select("client_id,installation_date").eq("id",rawId).maybeSingle();
      if (existingEquipment.error) throw new Error("Falha ao validar equipamento existente: "+existingEquipment.error.message);
      if (existingEquipment.data) existingInstallationDate = existingEquipment.data.installation_date ?? null;
      if (existingEquipment.data && String(existingEquipment.data.client_id)!==clientId) {
        const linkedOrder = await supabaseAdmin.from("dbs_control_work_order_equipment").select("work_order_id").eq("equipment_id",rawId).limit(1).maybeSingle();
        if (linkedOrder.error) throw new Error("Falha ao consultar histórico de OS: "+linkedOrder.error.message);
        if (linkedOrder.data) throw new Error("DBS_EQUIPMENT_CLIENT_CHANGE_HAS_ORDERS: não é permitido transferir equipamento com histórico de OS para outro cliente.");
      }
    }
    const rawNotes=String(equipment?.observacoes??equipment?.descricao??equipment?.technical_notes??"").trim();
    const gasFromNotes=rawNotes.match(/(?:^|\r?\n)\s*Gás refrigerante:\s*([^\r\n]+)/i)?.[1]||"";
    const gas=String(equipment?.gas??equipment?.tipoGas??equipment?.refrigerant_type??gasFromNotes).trim();
    const cleanNotes=rawNotes.replace(/(^|\r?\n)\s*Gás refrigerante:\s*[^\r\n]*/gi,"$1").trim();
    const technicalNotes=[cleanNotes,gas?"Gás refrigerante: "+gas:""].filter(Boolean).join("\n")||null;
    const statusRaw=String(equipment?.status??"ativo").trim().toLocaleLowerCase("pt-BR");
    const statusMap:Record<string,string>={ativo:"ativo",active:"ativo",inativo:"inativo",inactive:"inativo",arquivado:"inativo",baixado:"baixado",retired:"baixado"};
    const equipmentStatus=statusMap[statusRaw];
    if(!equipmentStatus)throw new Error("DBS_EQUIPMENT_STATUS_INVALID: selecione Ativo, Inativo ou Baixado.");
    const installationDateValue = [equipment?.dataInstalacao, equipment?.installation_date]
      .find((value) => String(value ?? "").trim() !== "");
    const normalizedInstallationDate = normalizeDbsControlEquipmentInstallationDate(installationDateValue);
    const payload:any={
      client_id:clientId,site_id:resolvedSiteId,
      tag_code:String(equipment?.tag??equipment?.patrimonio??equipment?.codigo??equipment?.tag_code??"").trim()||null,
      equipment_type:String(equipment?.tipo??equipment?.type??equipment?.equipment_type??"").trim()||null,
      brand:String(equipment?.marca??equipment?.fabricante??equipment?.brand??"").trim()||null,
      model:String(equipment?.modelo??equipment?.model??"").trim()||null,
      serial_number:String(equipment?.serie??equipment?.numeroSerie??equipment?.serial_number??"").trim()||null,
      capacity:String(equipment?.capacidade??equipment?.capacity??"").trim()||null,
      environment:String(equipment?.ambiente??equipment?.localizacao??equipment?.environment??"").trim()||null,
      installation_date: normalizedInstallationDate ?? existingInstallationDate,
      status:equipmentStatus,technical_notes:technicalNotes,updated_at:new Date().toISOString(),
    };
    if (isDbsControlUuid(rawId)) payload.id = rawId;
    const saved = await supabaseAdmin.from("dbs_control_equipment").upsert(payload).select("id").single();
    if (saved.error || !saved.data) throw new Error(saved.error?.message ?? "Equipamento não retornado.");
    if (rawId) equipmentMap.set(rawId, String(saved.data.id));
    equipmentMap.set(String(saved.data.id), String(saved.data.id));
    applied += 1;
  }

  for (const service of changes.servicos ?? []) {
    const rawId = String(service?.id ?? "").trim();
    const amount = Number(service?.valor ?? service?.valorTabela ?? service?.table_value_cents ?? 0);
    // O formulário legado e importações antigas usam variações como
    // "Ativo", "ATIVO" ou "Arquivado". A tabela relacional aceita somente
    // os códigos minúsculos ativo/inativo; normalizar aqui evita um 23514
    // interromper o lote inteiro e deixar peças/compras pendentes no cache.
    const normalizedServiceStatus = String(service?.status ?? "ativo")
      .trim()
      .toLocaleLowerCase("pt-BR")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    const serviceStatus = ["inativo", "inativa", "arquivado", "arquivada", "excluido", "excluida", "deleted"]
      .includes(normalizedServiceStatus)
      ? "inativo"
      : "ativo";
    const payload: any = {
      name: String(service?.nome ?? service?.name ?? "Serviço").trim() || "Serviço",
      description: String(service?.descricao ?? service?.description ?? "").trim() || null,
      estimated_hours: service?.horasEstimadas ?? service?.estimated_hours ?? null,
      table_value_cents: Number.isFinite(amount) ? (service?.table_value_cents ? Math.round(amount) : Math.round(amount * 100)) : 0,
      status: serviceStatus,
      updated_at: new Date().toISOString(),
    };
    if (isDbsControlUuid(rawId)) payload.id = rawId;
    const saved = await supabaseAdmin.from("dbs_control_service_catalog").upsert(payload).select("id").single();
    if (saved.error || !saved.data) throw new Error(saved.error?.message ?? "Serviço não retornado.");
    if (rawId) serviceMap.set(rawId, String(saved.data.id));
    serviceMap.set(String(saved.data.id), String(saved.data.id));
    applied += 1;
  }

  for (const part of changes.pecas ?? []) {
    const rawId = String(part?.id ?? "").trim();
    const saved = await persistDbsControlPartDelta(part, user.id, requestId, scope);
    if (rawId) partMap.set(rawId, String(saved.part_id));
    partMap.set(String(saved.part_id), String(saved.part_id));
    appliedParts.push({
      local_id: rawId || null,
      part_id: String(saved.part_id),
      sku: String((saved as any).sku ?? part?.sku ?? '').trim(),
    });
    applied += 1;
  }

  return { clientMap, siteMap, equipmentMap, serviceMap, partMap, applied, appliedParts };
}

function buildDbsControlWorkOrderPatch(
  order: any,
  maps: ReturnType<typeof persistDbsControlMasterDeltas> extends Promise<infer T> ? T : never,
  validEmployeeIds?: Set<string>,
) {
  const status = normalizeDbsStatus(order?.status).replace(/\s+/g, "_");
  const normalizedStatus = status === "concluida" || status === "concluido" ? "concluida"
    : status === "concluida_com_pendencia" || status === "pendencia" ? "concluida_com_pendencia"
    : status === "em_atendimento" || status === "andamento" ? "em_atendimento"
    : status === "aguardando_peca" ? "aguardando_peca"
    : status === "aguardando_aprovacao" ? "aguardando_aprovacao"
    : status === "retorno_necessario" ? "retorno_necessario"
    : status === "aguardando_cliente" ? "aguardando_cliente"
    : status === "cancelada" || status === "cancelado" ? "cancelada"
    : status || "aberta";
  const rawClientId = String(order?.clienteId ?? order?.client_id ?? "").trim();
  const rawSiteId = String(order?.siteId ?? order?.localId ?? order?.site_id ?? "").trim();
  const rawEmployeeId = getDbsControlEmployeeId(order);
  // A snapshot legado pode carregar um UUID de RH que já não existe nesta
  // base. Nunca o envie cegamente para a FK: em uma OS nova isso vira uma OS
  // sem responsável; em uma atualização, a ausência do campo preserva o
  // responsável canônico que já está no banco.
  const canonicalEmployeeId = isDbsControlUuid(rawEmployeeId)
    && (!validEmployeeIds || validEmployeeIds.has(rawEmployeeId))
    ? rawEmployeeId
    : null;
  const rawServiceId = String(order?.servicoId ?? order?.service_id ?? "").trim();
  const signaturePath = String(order?.assinaturaStoragePath ?? order?.assinatura_path ?? order?.signature_path ?? "").trim();
  // O formulário legado usa string vazia para campos de data não preenchidos.
  // Nunca envie "" para colunas timestamptz: o Postgres rejeita o lote inteiro.
  // Valores inválidos também viram NULL para que uma OS não fique presa na fila
  // por um campo opcional malformado.
  const normalizeOptionalTimestamp = (value: unknown) => {
    const text = String(value ?? "").trim();
    if (!text || !Number.isFinite(Date.parse(text))) return null;
    return text;
  };
  const amountRaw = String(order?.valor ?? order?.total ?? 0).trim();
  const normalizedAmount = amountRaw.includes(",") ? amountRaw.replace(/\./g, "").replace(",", ".") : amountRaw;
  const amount = Number(normalizedAmount);
  const patch: Record<string, unknown> = {
    protocol: String(order?.protocolo ?? order?.protocol ?? order?.numero ?? "").trim(),
    protocolo: String(order?.protocolo ?? order?.protocol ?? order?.numero ?? "").trim(),
    client_id: maps.clientMap.get(rawClientId) ?? (isDbsControlUuid(rawClientId) ? rawClientId : null),
    site_id: maps.siteMap.get(rawSiteId) ?? (isDbsControlUuid(rawSiteId) ? rawSiteId : null),
    ...(canonicalEmployeeId ? { assigned_employee_id: canonicalEmployeeId } : {}),
    service_id: maps.serviceMap.get(rawServiceId) ?? (isDbsControlUuid(rawServiceId) ? rawServiceId : null),
    type: String(order?.tipo ?? order?.type ?? "corretiva").toLowerCase(),
    priority: String(order?.prioridade ?? order?.priority ?? "normal").toLowerCase(),
    status: normalizedStatus,
    scheduled_at: normalizeOptionalTimestamp(order?.scheduledAt || order?.scheduled_at),
    started_at: normalizeOptionalTimestamp(order?.startedAt || order?.started_at),
    completed_at: ["concluida", "concluida_com_pendencia"].includes(normalizedStatus)
      ? (normalizeOptionalTimestamp(order?.concluidoEm || order?.completedAt || order?.completed_at) ?? new Date().toISOString())
      : null,
    sla_deadline: normalizeOptionalTimestamp(order?.sla || order?.slaDeadline || order?.sla_deadline),
    description: String(order?.desc ?? order?.description ?? ""),
    technical_opinion: String(order?.diagnostico ?? order?.technical_opinion ?? ""),
    diagnostico: String(order?.diagnostico ?? order?.technical_opinion ?? ""),
    observation: String(order?.observacao ?? order?.observation ?? ""),
    servico_executado: String(order?.trabalhoExecutado ?? order?.servicoExecutado ?? order?.observacao ?? order?.observation ?? ""),
    latitude: order?.latitude ?? null,
    longitude: order?.longitude ?? null,
    signature_name: String(order?.signature_name ?? order?.signatureName ?? "") || null,
    signature_path: signaturePath || null,
    assinatura_path: signaturePath || null,
    signature_data: signaturePath ? null : (order?.assinatura ?? order?.signature_data ?? null),
    execution_checklist: {
      checklistTecnico: order?.checklistTecnico && typeof order.checklistTecnico === "object" ? order.checklistTecnico : {},
      checklist: Array.isArray(order?.checklist) ? order.checklist : [],
      parametrosOperacionais: order?.parametrosOperacionais && typeof order.parametrosOperacionais === "object" ? order.parametrosOperacionais : {},
    },
    completion_status_code: String(order?.completionStatusCode ?? order?.completion_status_code ?? normalizedStatus).trim() || normalizedStatus,
    geolocation_captured_at: normalizeOptionalTimestamp(order?.geolocationCapturedAt || order?.geolocation_captured_at),
    total_cents: Number.isFinite(amount) ? Math.round(amount * 100) : 0,
  };
  const deletedAt = normalizeOptionalTimestamp(order?.deleted_at || order?.excluidaEm);
  if (deletedAt) patch.deleted_at = deletedAt;
  return patch;
}

function aggregateDbsControlResolvedWorkOrderParts(parts: any[]) {
  const grouped = new Map();
  for (const part of parts) {
    const partId = String(part?.part_id ?? "").trim();
    const quantity = Math.max(0, Number(part?.quantity ?? 0));
    if (!partId || !quantity || !Number.isFinite(quantity)) continue;
    const rawUnitCents = part?.unit_cents;
    const unitCents = rawUnitCents === null || rawUnitCents === undefined || rawUnitCents === ""
      ? null
      : (Number.isFinite(Number(rawUnitCents)) ? Number(rawUnitCents) : null);
    const current = grouped.get(partId) ?? {
      part_id: partId,
      quantity: 0,
      weighted_unit_cents: 0,
      priced_quantity: 0,
    };
    current.quantity += quantity;
    if (unitCents !== null) {
      current.weighted_unit_cents += unitCents * quantity;
      current.priced_quantity += quantity;
    }
    grouped.set(partId, current);
  }
  return [...grouped.values()].map((part) => ({
    part_id: part.part_id,
    quantity: part.quantity,
    unit_cents: part.priced_quantity > 0
      ? Math.round(part.weighted_unit_cents / part.priced_quantity)
      : null,
  }));
}

async function resolveDbsControlWorkOrderPartId(
  part: any,
  partMap: Map<string, string>,
  cache: Map<string, string | null>,
) {
  const rawId = String(part?.part_id ?? part?.id ?? "").trim();
  const mapped = rawId ? partMap.get(rawId) : null;
  if (mapped && isDbsControlUuid(mapped)) return mapped;
  if (isDbsControlUuid(rawId)) return rawId;

  const sku = String(part?.sku ?? part?.codigo ?? part?.part_sku ?? "").trim().slice(0, 120);
  const name = String(part?.nome ?? part?.name ?? part?.descricao ?? "").trim().slice(0, 180);
  const cacheKey = sku ? `sku:${sku.toLocaleLowerCase("pt-BR")}` : `name:${name.toLocaleLowerCase("pt-BR")}`;
  if (!sku && !name) return null;
  if (cache.has(cacheKey)) return cache.get(cacheKey) ?? null;

  const lookupActivePart = async (column: "sku" | "name", value: string) => {
    const result = await supabaseAdmin
      .from("dbs_control_parts")
      .select("id")
      .eq("status", "ativo")
      .eq(column, value)
      .limit(2);
    if (result.error) throw new Error("Falha ao resolver a referência de peça da OS: " + result.error.message);
    const rows = result.data ?? [];
    return rows.length === 1 ? String(rows[0].id) : null;
  };

  let resolved: string | null = null;
  if (sku) resolved = await lookupActivePart("sku", sku);
  if (!resolved && name) resolved = await lookupActivePart("name", name);
  cache.set(cacheKey, resolved);
  return resolved;
}

async function ensureDbsControlAssignedClientDeliveryScope(
  employeeIdValue: unknown,
  clientIdValue: unknown,
  actorUserId: string,
  companyId: string | null,
) {
  const employeeId = String(employeeIdValue ?? "").trim();
  const clientId = String(clientIdValue ?? "").trim();
  if (!isDbsControlUuid(employeeId) || !isDbsControlUuid(clientId)) return;

  const employeeResult = await supabaseAdmin
    .from("rh_employees")
    .select("id,full_name,is_active,dbs_control_access_enabled,dbs_control_base_id")
    .eq("id", employeeId)
    .maybeSingle();
  if (employeeResult.error) throw new Error("Falha ao validar o colaborador destinado à OS: " + employeeResult.error.message);
  const employee = employeeResult.data as any;
  if (!employee || employee.is_active !== true || employee.dbs_control_access_enabled !== true) {
    throw new Error("DBS_OS_EMPLOYEE_NOT_FOUND: o colaborador atribuído precisa estar ativo e com acesso ao DBS Control habilitado antes do envio.");
  }

  // Colaboradores legados sem base configurada continuam no escopo restrito
  // pelo próprio assigned_employee_id. Uma base configurada, porém, precisa
  // estar ativa e receber o cliente explicitamente no momento da atribuição.
  const baseId = String(employee.dbs_control_base_id ?? "").trim();
  if (!baseId) return;

  const [baseResult, clientResult] = await Promise.all([
    supabaseAdmin.from("dbs_control_bases")
      .select("id,company_id,status")
      .eq("id", baseId)
      .maybeSingle(),
    supabaseAdmin.from("dbs_control_clients")
      .select("id,status,deleted_at,archived_at")
      .eq("id", clientId)
      .maybeSingle(),
  ]);
  if (baseResult.error) throw new Error("Falha ao validar a base do colaborador: " + baseResult.error.message);
  if (clientResult.error) throw new Error("Falha ao validar o cliente da OS: " + clientResult.error.message);
  if (!baseResult.data || normalizeDbsStatus(baseResult.data.status) !== "ativo") {
    throw new Error("DBS_OS_ISSUE_BASE_INACTIVE: a base do colaborador está inativa ou não foi encontrada; a OS não foi enviada.");
  }
  if (baseResult.data.company_id && companyId && String(baseResult.data.company_id) !== String(companyId)) {
    throw new Error("DBS_OS_ISSUE_COMPANY_MISMATCH: a base do colaborador pertence a outra empresa; a OS não foi enviada.");
  }
  if (!clientResult.data
    || normalizeDbsStatus(clientResult.data.status) !== "ativo"
    || clientResult.data.deleted_at
    || clientResult.data.archived_at) {
    throw new Error("DBS_OS_ISSUE_CLIENT_INACTIVE: o cliente da OS está inativo, arquivado ou não foi encontrado.");
  }

  const linked = await supabaseAdmin
    .from("dbs_control_base_clients")
    .upsert({
      base_id: baseId,
      client_id: clientId,
      created_by_user_id: actorUserId,
    }, { onConflict: "base_id,client_id", ignoreDuplicates: true });
  if (linked.error) {
    throw new Error("Falha ao liberar o cliente na base do colaborador; a OS não foi enviada: " + linked.error.message);
  }
}

export const applyDbsControlDelta = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: DbsControlDeltaInput) => {
    const requestId = String(input?.requestId ?? crypto.randomUUID()).trim().slice(0, 160);
    return { requestId, changes: normalizeDbsControlDelta(input) };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsControlUser(context);
    const collaboratorEmployee = user.role_key === "COLABORADOR" ? user.collaboratorEmployee ?? null : null;
    const collaboratorScope = collaboratorEmployee ? await getCollaboratorBaseScope(collaboratorEmployee) : null;
    if (user.role_key === "COLABORADOR" && !collaboratorEmployee) {
      throw new Error("Funcionário sem acesso ativo ao DBS CONTROL.");
    }
    const scope = await resolveDbsControlScope(user, collaboratorScope);
    let changes = data.changes;
    // Apenas para compatibilidade de IDs legados: se uma OS ainda referencia um
    // cliente local não-UUID, recuperamos o cadastro legado por leitura e o
    // materializamos como uma linha relacional antes do delta da OS. Nenhum
    // snapshot é atualizado ou reenviado.
    if (user.role_key !== "COLABORADOR" && (changes.ordens?.length ?? 0) > 0) {
      const knownClientIds = new Set((changes.clientes ?? []).map((client: any) => String(client?.id ?? "")));
      const referencedLegacyIds = new Set((changes.ordens ?? [])
        .map((order: any) => String(order?.clienteId ?? order?.client_id ?? "").trim())
        .filter((id) => id && !isDbsControlUuid(id) && !knownClientIds.has(id)));
      if (referencedLegacyIds.size) {
        const snapshot = await supabaseAdmin.from("dbs_control_snapshots").select("state").eq("scope_key", scope.scopeKey).maybeSingle();
        if (snapshot.error) throw new Error(snapshot.error.message);
        const legacyClients = snapshot.data?.state && typeof snapshot.data.state === "object" && !Array.isArray(snapshot.data.state)
          ? ((snapshot.data.state as any).clientes ?? [])
          : [];
        changes = {
          ...changes,
          clientes: [...(changes.clientes ?? []), ...legacyClients.filter((client: any) => referencedLegacyIds.has(String(client?.id ?? "")))],
        };
      }
    }
    const maps = await persistDbsControlMasterDeltas(changes, user, data.requestId, scope);
    const rawEmployeeIds = [...new Set(
      (changes.ordens ?? [])
        .map((order: any) => getDbsControlEmployeeId(order))
        .filter((id) => isDbsControlUuid(id)),
    )];
    let validEmployeeIds = new Set<string>();
    if (rawEmployeeIds.length) {
      const employees = await supabaseAdmin
        .from("rh_employees")
        .select("id")
        .in("id", rawEmployeeIds);
      if (employees.error) throw new Error(employees.error.message);
      validEmployeeIds = new Set((employees.data ?? []).map((row: any) => String(row.id)));
    }
    if (collaboratorEmployee?.id) validEmployeeIds.add(String(collaboratorEmployee.id));
    if (user.role_key === "COLABORADOR" && collaboratorScope) {
      const collaboratorClientMap = await resolveCollaboratorClientIdMap(scope.scopeKey, changes);
      collaboratorClientMap.forEach((canonicalId, rawId) => maps.clientMap.set(rawId, canonicalId));
    }
    const appliedOrderIds: string[] = [];
    const appliedOrders: Array<{ id: string; protocol: string | null; version: number }> = [];
    const conflicts: Array<{ code?: string; protocol: string; message: string }> = [];
    const workOrderLegacyMap = await resolveDbsControlWorkOrderLegacyMap(scope.scopeKey, changes.ordens ?? []);
    // A draft ID with an explicit legacy_id_map entry is already linked to
    // a canonical OS (for example, a create acknowledged by the server before
    // the browser lost its response). Keep that mapping for collaborators too.
    // New drafts have no mapping and remain CREATE intents automatically.
    const mappedCanonicalIds = [...new Set([...workOrderLegacyMap.values()])];
    const canonicalWorkOrders = new Map<string, {
      id: string;
      protocol: string | null;
      version: number;
      status: string | null;
      assignedEmployeeId: string | null;
      clientId: string | null;
    }>();
    if (mappedCanonicalIds.length) {
      const canonicalResult = await supabaseAdmin
        .from("dbs_control_work_orders")
        .select("id,protocol,protocolo,version,status,assigned_employee_id,client_id")
        .in("id", mappedCanonicalIds);
      if (canonicalResult.error) throw new Error(canonicalResult.error.message);
      for (const row of canonicalResult.data ?? []) {
        canonicalWorkOrders.set(String((row as any).id), {
          id: String((row as any).id),
          protocol: String((row as any).protocol ?? (row as any).protocolo ?? "").trim() || null,
          version: Number((row as any).version ?? 1),
          status: String((row as any).status ?? "").trim().toLocaleLowerCase("pt-BR") || null,
          assignedEmployeeId: String((row as any).assigned_employee_id ?? "").trim() || null,
          clientId: String((row as any).client_id ?? "").trim() || null,
        });
      }
    }
    let applied = maps.applied;

    if (user.role_key === "COLABORADOR" && (
      changes.clientes?.length
      || changes.sites?.length
      || changes.locais?.length
      || changes.servicos?.length
      || changes.pecas?.length
      || changes.compras?.length
      || changes.orcamentos?.length
    )) {
      throw new Error("Colaborador só pode cadastrar equipamento na base autorizada e enviar deltas de execução das OS atribuídas.");
    }

    if (user.role_key === "COLABORADOR" && (changes.equipamentos?.length ?? 0) > 0) {
      const savedEquipment = await persistDbsControlCollaboratorEquipmentCreates(
        changes.equipamentos ?? [],
        collaboratorEmployee,
        collaboratorScope,
        changes.ordens ?? [],
        workOrderLegacyMap,
      );
      savedEquipment.equipmentMap.forEach((canonicalId, rawId) => {
        maps.equipmentMap.set(rawId, canonicalId);
      });
      applied += savedEquipment.applied;
    }

    const appliedPurchases: Array<{ purchase_id: string | null; idempotency_key: string | null }> = [];
    if (user.role_key !== "COLABORADOR") {
      const legacyPurchases: any[] = [];
      for (const purchase of changes.compras ?? []) {
        const relational = await persistDbsControlPurchaseDelta(purchase, user, scope, data.requestId, maps.partMap);
        if (relational) {
          appliedPurchases.push({
            purchase_id: relational.purchase_id ? String(relational.purchase_id) : null,
            idempotency_key: relational.idempotency_key ? String(relational.idempotency_key) : null,
          });
          applied += 1;
        } else {
          // Compras antigas sem part_id continuam preservadas na entidade
          // legada para reconciliação explícita; não inventamos estoque.
          legacyPurchases.push(purchase);
        }
      }
      applied += await persistDbsControlLegacyEntityDeltas(scope.scopeKey, user.id, "compra", legacyPurchases, data.requestId);
      applied += await persistDbsControlLegacyEntityDeltas(scope.scopeKey, user.id, "orcamento", changes.orcamentos ?? [], data.requestId);
    }

    for (const [index, order] of (changes.ordens ?? []).entries()) {
      const protocol = String(order?.protocolo ?? order?.protocol ?? order?.numero ?? "").trim();
      // O protocolo é uma identificação canônica gerada pelo banco para uma
      // OS nova. O formulário legado usa apenas um id local (ex.: OS-04891),
      // portanto não devemos bloquear a intenção de criação enquanto o
      // protocolo ainda não existe. Para mensagens e logs usamos o id local
      // como rótulo transitório, mas nunca o persistimos como protocolo.
      const orderLabel = protocol || String(order?.id ?? `nova-${index + 1}`).trim();
      const legacyOrderKey = [order?.id, order?.protocolo, order?.protocol, order?.numero]
        .map((value) => String(value ?? "").trim())
        .find((value) => value && !isDbsControlUuid(value)) ?? "";
      const mappedCanonicalId = [order?.id, order?.protocolo, order?.protocol, order?.numero]
        .map((value) => workOrderLegacyMap.get(String(value ?? "").trim()))
        .find(Boolean) ?? null;
      const mappedCanonical = mappedCanonicalId ? canonicalWorkOrders.get(mappedCanonicalId) : null;
      const isCompletedStatus = ["concluida", "concluída", "concluido", "concluído", "completed", "complete"]
        .includes(String(order?.status ?? "").trim().toLocaleLowerCase("pt-BR"));
      // A legacy completed row is a historical record, not a new emission.
      // Never recreate it when the old browser cache is reconciled.
      if (isCompletedStatus && !isDbsControlUuid(order?.id) && !mappedCanonical) {
        continue;
      }
      if (mappedCanonical?.status && ["concluida", "concluída", "concluido", "concluído", "completed", "complete"]
        .includes(mappedCanonical.status)) {
        continue;
      }
      let orderForPatch = mappedCanonical
        ? {
            ...order,
            id: mappedCanonical.id,
            protocolo: mappedCanonical.protocol ?? order?.protocolo,
            protocol: mappedCanonical.protocol ?? order?.protocol,
            // The canonical row is authoritative after resolving a legacy draft.
            // Never send a stale browser version for an already-created OS.
            version: mappedCanonical.version,
          }
        : order;
      let currentCanonicalOrder: any = null;
      if (user.role_key === "COLABORADOR") {
        const localOrderId = isDbsControlUuid(order?.id) ? String(order.id) : null;
        // A resolved legacy draft must be treated as the existing canonical OS,
        // not as a fresh collaborator issuance.
        const resolvedOrderId = mappedCanonical?.id ?? localOrderId;
        const currentOrder = resolvedOrderId || protocol
          ? await supabaseAdmin.from("dbs_control_work_orders")
            .select("id, version, assigned_employee_id, client_id, observation,servico_executado")
            .eq(resolvedOrderId ? "id" : "protocol", resolvedOrderId ?? protocol)
            .maybeSingle()
          : { data: null, error: null };
        if (currentOrder.error) throw new Error(`Falha ao ler o histórico da OS ${orderLabel}: ${currentOrder.error.message}`);
        currentCanonicalOrder = currentOrder.data;
        if (currentOrder.data && collaboratorScope?.baseId) {
          const boundClientIds = new Set((collaboratorScope.clientIds ?? []).map((id: string) => String(id).trim()));
          const currentClientId = String(currentOrder.data.client_id ?? "").trim();
          if (collaboratorScope.baseActive === false || !currentClientId || !boundClientIds.has(currentClientId)) {
            throw new Error("DBS_OS_CLIENT_OUT_OF_SCOPE: esta OS pertence a um cliente fora da base do colaborador.");
          }
        }
        if (currentOrder.data) {
          const mergedObservation = mergeAppendOnlyCollaboratorObservations(
            { observacao: currentOrder.data.observation ?? currentOrder.data.servico_executado ?? "" },
            { observacao: order?.observacao ?? order?.observation ?? "" },
          );
          if (mergedObservation.observacao) orderForPatch = { ...order, observacao: mergedObservation.observacao };
        }
        // A sessão de colaborador é a autoridade para a atribuição da OS.
        // Isso corrige snapshots que ainda carregam o ID legado do técnico.
        if (collaboratorEmployee?.id) {
          orderForPatch = { ...orderForPatch, employeeId: String(collaboratorEmployee.id) };
        }
      } else if (!mappedCanonical && isDbsControlUuid(order?.id)) {
        // A UUID may be either a fresh local draft or an already-persisted OS.
        // Resolve it before setting the creator so edits never reassign authorship.
        const existingOrder = await supabaseAdmin.from("dbs_control_work_orders")
          .select("id,created_by_user_id,assigned_employee_id,client_id")
          .eq("id", String(order.id))
          .maybeSingle();
        if (existingOrder.error) throw new Error("Falha ao verificar a autoria da OS: " + existingOrder.error.message);
        currentCanonicalOrder = existingOrder.data;
      }
      const fullPatch = buildDbsControlWorkOrderPatch(orderForPatch, maps, validEmployeeIds);
      const isNewWorkOrder = !mappedCanonical && !currentCanonicalOrder;
      const scheduledTimestamp = Date.parse(String((fullPatch as any).scheduled_at || ""));
      // Só classificamos como retroativa quando houve edição manual. Um horário
      // automático pode ter sido salvo offline e sincronizado depois sem virar
      // uma emissão retroativa.
      // Backward compatibility: older clients saved retroactiveConfirmed=true
      // only after the operator accepted the explicit confirmation dialog.
      // Older automatically-filled drafts have no manual-edit marker and a
      // false confirmation flag, so delayed offline sync must not block them.
      // New clients explicitly send false for the automatic default. Older
      // clients lack this marker, so keep their conservative retroactive check
      // rather than silently bypassing a manually backdated OS.
      const scheduleWasManuallyEdited = order?.scheduledAtManuallyEdited === true;
      const isBeforeCurrentMinute = Number.isFinite(scheduledTimestamp)
        && Math.floor(scheduledTimestamp / 60_000) < Math.floor(Date.now() / 60_000);
      const isRetroactiveCreate = isNewWorkOrder
        && scheduleWasManuallyEdited
        && isBeforeCurrentMinute;
      if (isRetroactiveCreate && order?.retroactiveConfirmed !== true) {
        // Uma OS pendente de confirmação não pode abortar o lote nem bloquear
        // cancelamentos e atualizações independentes.
        conflicts.push({
          code: "DBS_OS_RETROACTIVE_CONFIRMATION_REQUIRED",
          protocol: orderLabel,
          message: "A data/hora informada manualmente está em um minuto anterior. Confirme a emissão retroativa desta OS para enviá-la.",
        });
        continue;
      }
      if (isRetroactiveCreate) {
        (fullPatch as any).retroactive_confirmation = {
          confirmed: true,
          confirmed_at: new Date().toISOString(),
          confirmed_by_user_id: user.id,
          scheduled_at: new Date(scheduledTimestamp).toISOString(),
        };
      }
      // Persist authenticated authorship only for actual creates. Existing canonical OS keep their original creator.
      // The collaborator issuance RPC independently enforces and writes the same authenticated actor.
      if (!mappedCanonical && !currentCanonicalOrder) {
        (fullPatch as any).created_by_user_id = user.id;
      }
      const patch = user.role_key === "COLABORADOR"
        ? Object.fromEntries([
            "status", "started_at", "completed_at", "technical_opinion", "diagnostico",
            "observation", "servico_executado", "latitude", "longitude", "signature_name",
            "signature_path", "assinatura_path", "signature_data", "execution_checklist",
            "completion_status_code", "geolocation_captured_at",
          ].map((key) => [key, (fullPatch as any)[key]]))
        : fullPatch;

      if (isDbsControlAdminRole(user.role_key)) {
        // A successful Super Admin assignment is the authorization to deliver
        // this OS. Guarantee that its active client belongs to the assigned
        // collaborator's active base before committing the work order; never
        // save an OS that the collaborator's canonical query will silently hide.
        const assignedEmployeeId = String(
          (fullPatch as any).assigned_employee_id
            ?? mappedCanonical?.assignedEmployeeId
            ?? currentCanonicalOrder?.assigned_employee_id
            ?? "",
        ).trim();
        const assignedClientId = String(
          (fullPatch as any).client_id
            ?? mappedCanonical?.clientId
            ?? currentCanonicalOrder?.client_id
            ?? "",
        ).trim();
        const normalizedOrderStatus = normalizeDbsStatus((fullPatch as any).status);
        if (assignedEmployeeId && assignedClientId && normalizedOrderStatus !== "cancelada") {
          await ensureDbsControlAssignedClientDeliveryScope(
            assignedEmployeeId,
            assignedClientId,
            user.id,
            scope.companyId,
          );
        }
      }

      const isNewCollaboratorOrder = user.role_key === "COLABORADOR" && !currentCanonicalOrder;
      if (isNewCollaboratorOrder && !collaboratorScope?.canIssueWorkOrders) {
        throw new Error("DBS_OS_ISSUE_FORBIDDEN: este colaborador não está autorizado a emitir OS.");
      }
      if (isNewCollaboratorOrder) {
        const scopedClientIds = new Set((collaboratorScope?.clientIds ?? []).map((id: string) => String(id).trim().toLocaleLowerCase()));
        const requestedClientId = String((fullPatch as any).client_id ?? "").trim().toLocaleLowerCase();
        if (!requestedClientId || !scopedClientIds.has(requestedClientId)) {
          throw new Error("DBS_OS_ISSUE_CLIENT_OUT_OF_SCOPE: cliente não está vinculado à base do colaborador.");
        }
      }
      if (user.role_key !== "COLABORADOR" && !patch.client_id) throw new Error(`A OS ${orderLabel} não possui cliente relacional válido.`);
      const idempotencyKey = isNewCollaboratorOrder
        ? `${data.requestId}:work_order_create:${String(order?.id ?? protocol)}:${index}`.slice(0, 240)
        : mappedCanonical
          ? `${data.requestId}:work_order:${mappedCanonical.id}:${index}`.slice(0, 240)
          : legacyOrderKey
            ? `${scope.scopeKey}:work_order_create:${legacyOrderKey}`.slice(0, 240)
            : `${data.requestId}:work_order:${String(order?.id ?? protocol)}:${index}`.slice(0, 240);
      const expectedVersion = Number(order?.version);
      let parts: Array<{ part_id: string; quantity: number; unit_cents: number | null }> | undefined;
      if (Array.isArray(order?.pecasUsadas)) {
        const partResolutionCache = new Map<string, string | null>();
        const resolvedParts: Array<{ part_id: string; quantity: number; unit_cents: number | null }> = [];
        let unresolvedPart: any = null;
        for (const part of order.pecasUsadas) {
          const rawQuantity = part?.qtd ?? part?.quantity ?? 0;
          const parsedQuantity = Number(rawQuantity);
          if (!Number.isFinite(parsedQuantity) || parsedQuantity < 0) {
            unresolvedPart = { ...part, __dbsPartResolutionCode: "DBS_OS_PART_QUANTITY_INVALID" };
            break;
          }
          const quantity = parsedQuantity;
          if (quantity === 0) continue;
          const partId = await resolveDbsControlWorkOrderPartId(part, maps.partMap, partResolutionCache);
          if (!partId) {
            unresolvedPart = part;
            break;
          }
          const rawUnitCents = part?.unit_cents;
          const unitCents = Number.isFinite(Number(rawUnitCents))
            ? Math.round(Number(rawUnitCents))
            : Number.isFinite(Number(part?.venda)) ? Math.round(Number(part.venda) * 100) : null;
          resolvedParts.push({ part_id: partId, quantity, unit_cents: unitCents });
        }
        if (unresolvedPart) {
          const hasIdentity = Boolean(
            String(unresolvedPart?.sku ?? unresolvedPart?.codigo ?? "").trim()
            || String(unresolvedPart?.nome ?? unresolvedPart?.name ?? "").trim(),
          );
          const partCode = String(unresolvedPart?.__dbsPartResolutionCode ?? (
            hasIdentity ? "DBS_OS_PART_REFERENCE_AMBIGUOUS" : "DBS_OS_PART_NOT_FOUND"
          ));
          conflicts.push({
            code: partCode,
            protocol: orderLabel,
            message: partCode === "DBS_OS_PART_QUANTITY_INVALID"
              ? "A quantidade de uma peça desta OS está inválida. A OS e os dados informados foram preservados para conferência."
              : hasIdentity
                ? "Uma peça desta OS não pôde ser ligada a um único item ativo do catálogo. A OS e a quantidade informada foram preservadas para conferência."
                : "Uma peça desta OS não possui ID, SKU ou nome suficiente para resolver o cadastro. A intenção foi preservada.",
          });
          continue;
        }
        parts = aggregateDbsControlResolvedWorkOrderParts(resolvedParts);
      }
      const payload = {
        idempotency_key: idempotencyKey,
        actor_user_id: user.id,
        company_id: scope.companyId,
        // Only genuinely new collaborator drafts use the issuance RPC.
        // Explicitly mapped drafts must update their canonical OS idempotently.
        work_order_id: !isNewCollaboratorOrder
          ? (mappedCanonical?.id ?? (isDbsControlUuid(order?.id) ? String(order.id) : undefined))
          : undefined,
        protocol: (mappedCanonical?.protocol ?? protocol) || undefined,
        operation: "upsert",
        expected_version: Number.isFinite(Number(mappedCanonical?.version ?? expectedVersion))
          && Number(mappedCanonical?.version ?? expectedVersion) > 0
          ? Number(mappedCanonical?.version ?? expectedVersion)
          : undefined,
        event_type: isRetroactiveCreate ? "work_order_backdated_created" : "work_order_delta",
        patch,
        parts,
      };
      const result = isNewCollaboratorOrder
        ? await (supabaseAdmin as any).rpc("dbs_control_issue_work_order", { p_payload: { ...payload, patch: fullPatch } })
        : await (supabaseAdmin as any).rpc("dbs_control_apply_work_order_delta_with_reservations", { p_payload: payload as any });
      if (result.error) {
        const permanentCode = String(result.error.message).match(/DBS_OS_[A-Z_]+/)?.[0];
        if (permanentCode && ["DBS_OS_CONFLICT", "DBS_OS_PROTOCOL_EXISTS", "DBS_OS_VERSION_REQUIRED", "DBS_OS_COMPLETED_LOCKED", "DBS_OS_FIELD_FORBIDDEN", "DBS_OS_NOT_ASSIGNED", "DBS_OS_EMPLOYEE_NOT_FOUND", "DBS_OS_STOCK_INSUFFICIENT", "DBS_OS_PART_NOT_FOUND", "DBS_OS_ISSUE_FORBIDDEN", "DBS_OS_ISSUE_CLIENT_OUT_OF_SCOPE", "DBS_OS_ISSUE_CLIENT_INACTIVE", "DBS_OS_ISSUE_BASE_INACTIVE", "DBS_OS_ISSUE_SITE_INVALID", "DBS_OS_ISSUE_COMPANY_MISMATCH"].includes(permanentCode)) {
          conflicts.push({ code: permanentCode, protocol: orderLabel, message: permanentCode === "DBS_OS_PROTOCOL_EXISTS"
            ? "Já existe uma OS com este protocolo. Atualize a lista e emita uma nova OS com protocolo novo."
            : permanentCode === "DBS_OS_VERSION_REQUIRED"
              ? "A versão da OS não foi informada. Atualize a OS antes de salvar."
            : permanentCode === "DBS_OS_COMPLETED_LOCKED"
            ? "A OS já foi concluída e seus dados assinados estão protegidos."
            : permanentCode === "DBS_OS_NOT_ASSIGNED"
              ? "A OS não está atribuída a este colaborador."
              : permanentCode === "DBS_OS_EMPLOYEE_NOT_FOUND"
                ? "O técnico selecionado não está mais disponível no cadastro. Atualize o colaborador e tente novamente."
              : permanentCode === "DBS_OS_ISSUE_FORBIDDEN"
                ? "A emissão de OS não está liberada para este colaborador."
                : permanentCode === "DBS_OS_ISSUE_CLIENT_OUT_OF_SCOPE"
                  ? "O cliente selecionado não pertence à base deste colaborador."
                : permanentCode === "DBS_OS_ISSUE_CLIENT_INACTIVE"
                  ? "O cliente selecionado está inativo."
              : permanentCode === "DBS_OS_STOCK_INSUFFICIENT"
                ? "Estoque insuficiente para as peças informadas na OS."
                : permanentCode === "DBS_OS_PART_NOT_FOUND"
                  ? "Uma peça da OS não existe no catálogo relacional."
              : "A OS mudou em outro acesso; recarregue para reconciliar." });
          continue;
        }
        throw new Error(`Falha ao sincronizar a OS ${orderLabel}: ${result.error.message}`);
      }
      const row: any = Array.isArray(result.data) ? result.data[0] : result.data;
      if (!row?.ok) {
        const rowPermanentCode = String(row?.error_code ?? "").match(/DBS_OS_[A-Z_]+/)?.[0];
        if (rowPermanentCode === "DBS_OS_PROTOCOL_EXISTS" || rowPermanentCode === "DBS_OS_VERSION_REQUIRED") {
          conflicts.push({
            code: rowPermanentCode,
            protocol: orderLabel,
            message: row.error_message || (rowPermanentCode === "DBS_OS_PROTOCOL_EXISTS"
              ? "Já existe uma OS com este protocolo. Atualize a lista e emita uma nova OS com protocolo novo."
              : "A versão da OS não foi informada. Atualize a OS antes de salvar."),
          });
          continue;
        }
        if (rowPermanentCode === "DBS_OS_EMPLOYEE_NOT_FOUND") {
          conflicts.push({
            code: rowPermanentCode,
            protocol: orderLabel,
            message: row.error_message || "O técnico selecionado não está mais disponível no cadastro. Atualize o colaborador e tente novamente.",
          });
          continue;
        }
        if (row?.status === "conflict") {
          conflicts.push({ code: "DBS_OS_CONFLICT", protocol: orderLabel, message: row.error_message || "Conflito de versão; recarregue para reconciliar." });
          continue;
        }
        throw new Error(`Falha ao sincronizar a OS ${orderLabel}: ${row?.error_message || "operação rejeitada"}`);
      }
      applied += 1;
      if (row.work_order_id) {
        const appliedId = String(row.work_order_id);
        appliedOrderIds.push(appliedId);
        appliedOrders.push({
          id: appliedId,
          protocol: row.protocol ? String(row.protocol) : null,
          version: Number(row.version ?? 1),
        });
        if (!mappedCanonical && legacyOrderKey && isDbsControlUuid(appliedId)) {
          const mapping = await supabaseAdmin.from("dbs_control_legacy_id_map").upsert({
            scope_key: scope.scopeKey,
            entity_type: "work_order",
            legacy_key: legacyOrderKey,
            canonical_id: appliedId,
          }, { onConflict: "scope_key,entity_type,legacy_key" });
          if (mapping.error) throw new Error(`Falha ao registrar o vínculo legado da OS ${orderLabel}: ${mapping.error.message}`);
        }
      }

      const equipmentIds = Array.isArray(order?.equipamentosIds)
        ? order.equipamentosIds
        : (order?.equipamentoId ? [order.equipamentoId] : []);
      for (const rawEquipmentId of equipmentIds) {
        const equipmentId = maps.equipmentMap.get(String(rawEquipmentId)) ?? (isDbsControlUuid(rawEquipmentId) ? String(rawEquipmentId) : null);
        if (equipmentId && row.work_order_id) {
          const link = await supabaseAdmin.from("dbs_control_work_order_equipment").upsert({ work_order_id: row.work_order_id, equipment_id: equipmentId });
          if (link.error) throw new Error(`Falha ao vincular equipamento à OS ${protocol}: ${link.error.message}`);
        }
      }
    }

    // A successful relational delta changes the canonical read model. Drop
    // any short-lived hydration entries before the next realtime/read request;
    // this is an in-memory cache invalidation only and never touches data.
    invalidateDbsControlHydrationCache();
    return {
      ok: conflicts.length === 0,
      applied,
      appliedOrderIds,
      appliedOrders,
      conflicts,
      inventory: {
        parts: maps.appliedParts ?? [],
        purchases: appliedPurchases,
      },
      requestId: data.requestId,
      sourceOfTruth: "relational_delta",
    };
  });

/**
 * Exclui uma OS da operação sem reutilizar o autosave de snapshot/delta completo.
 *
 * A exclusão é sempre lógica: o RPC relacional grava apenas \`deleted_at\`, cria o
 * evento/outbox na mesma transação e preserva a OS para auditoria administrativa.
 * Isso também evita que uma OS concluída seja interpretada como uma tentativa de
 * alterar dados assinados e abra o fluxo de reconciliação para o usuário.
 */
export const deleteDbsControlWorkOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: DeleteDbsControlWorkOrderInput) => ({
    requestId: String(input?.requestId ?? crypto.randomUUID()).trim().slice(0, 160),
    workOrderId: isDbsControlUuid(input?.workOrderId) ? String(input.workOrderId).trim() : null,
    protocol: String(input?.protocol ?? "").trim().slice(0, 160) || null,
  }))
  .handler(async ({ context, data }) => {
    const user = await requireDbsControlUser(context);
    
    if (!isDbsControlAdminRole(user.role_key)) {
      throw new Error("A exclusão de OS é restrita à administração.");
    }
    if (!data.workOrderId && !data.protocol) {
      throw new Error("Não foi possível identificar a OS para exclusão.");
    }
    // The delete RPC is idempotent; invalidate the short-lived read cache even
    // when the row was already deleted so another tab cannot keep displaying a
    // stale operational list after the request completes.
    invalidateDbsControlHydrationCache();

    const readCanonicalOrder = async () => {
      if (data.workOrderId) {
        const byId = await supabaseAdmin
          .from("dbs_control_work_orders")
          .select("id, protocol, protocolo, version, deleted_at")
          .eq("id", data.workOrderId)
          .maybeSingle();
        if (byId.error) throw new Error(byId.error.message);
        return byId.data;
      }

      const protocol = data.protocol ?? "";
      const byProtocol = await supabaseAdmin
        .from("dbs_control_work_orders")
        .select("id, protocol, protocolo, version, deleted_at")
        .eq("protocol", protocol)
        .maybeSingle();
      if (byProtocol.error) throw new Error(byProtocol.error.message);
      if (byProtocol.data) return byProtocol.data;

      // Há registros antigos em que apenas a coluna legada \`protocolo\` foi
      // preenchida. A leitura alternativa mantém a exclusão retrocompatível.
      const byLegacyProtocol = await supabaseAdmin
        .from("dbs_control_work_orders")
        .select("id, protocol, protocolo, version, deleted_at")
        .eq("protocolo", protocol)
        .maybeSingle();
      if (byLegacyProtocol.error) throw new Error(byLegacyProtocol.error.message);
      return byLegacyProtocol.data;
    };

    let canonical = await readCanonicalOrder();
    if (!canonical) {
      // A operação é idempotente: se a OS já não existe no recorte operacional,
      // não há motivo para transformar isso em alarme técnico para o usuário.
      return {
        ok: true,
        status: "already_deleted",
        already_deleted: true,
        work_order_id: null,
        protocol: data.protocol,
        requestId: data.requestId,
      };
    }
    if (canonical.deleted_at) {
      return {
        ok: true,
        status: "already_deleted",
        already_deleted: true,
        work_order_id: String(canonical.id),
        protocol: canonical.protocol ?? canonical.protocolo ?? data.protocol,
        deleted_at: canonical.deleted_at,
        requestId: data.requestId,
      };
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const deletedAt = new Date().toISOString();
      const idempotencyKey = `${data.requestId}:work_order_delete:${String(canonical.id)}:${attempt}`.slice(0, 240);
      const rpc = await supabaseAdmin.rpc("dbs_control_apply_work_order_delta", {
        p_payload: {
          idempotency_key: idempotencyKey,
          actor_user_id: user.id,
          company_id: user.company_id,
          work_order_id: String(canonical.id),
          protocol: canonical.protocol ?? canonical.protocolo ?? data.protocol,
          operation: "delete",
          expected_version: Number(canonical.version),
          event_type: "work_order_deleted",
          patch: { deleted_at: deletedAt },
        },
      });

      if (rpc.error) {
        const latest = await readCanonicalOrder();
        if (latest?.deleted_at) {
          return {
            ok: true,
            status: "already_deleted",
            already_deleted: true,
            work_order_id: String(latest.id),
            protocol: latest.protocol ?? latest.protocolo ?? data.protocol,
            deleted_at: latest.deleted_at,
            requestId: data.requestId,
          };
        }
        if (latest && /DBS_OS_CONFLICT|version|alterada|conflito/i.test(rpc.error.message) && attempt < 2) {
          canonical = latest;
          continue;
        }
        throw new Error("Não foi possível excluir a OS agora. Nenhum dado foi perdido; tente novamente.");
      }

      const row: any = Array.isArray(rpc.data) ? rpc.data[0] : rpc.data;
      if (row?.ok) {
        return {
          ok: true,
          status: "deleted",
          already_deleted: false,
          work_order_id: String(row.work_order_id ?? canonical.id),
          protocol: row.protocol ?? canonical.protocol ?? canonical.protocolo ?? data.protocol,
          version: Number(row.version ?? canonical.version),
          deleted_at: deletedAt,
          requestId: data.requestId,
        };
      }

      if (row?.status === "conflict" && attempt < 2) {
        const latest = await readCanonicalOrder();
        if (latest?.deleted_at) {
          return {
            ok: true,
            status: "already_deleted",
            already_deleted: true,
            work_order_id: String(latest.id),
            protocol: latest.protocol ?? latest.protocolo ?? data.protocol,
            deleted_at: latest.deleted_at,
            requestId: data.requestId,
          };
        }
        if (latest) {
          canonical = latest;
          continue;
        }
      }

      throw new Error("Não foi possível excluir a OS agora. Nenhum dado foi perdido; tente novamente.");
    }

    throw new Error("Não foi possível excluir a OS agora. Nenhum dado foi perdido; tente novamente.");
  });

/**
 * Snapshot writes were intentionally retired. The snapshot tables remain
 * readable as a compatibility cache while all new writes go through
 * applyDbsControlDelta and the relational work-order RPC.
 */
export const saveDbsControlCloudState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    throw new Error("Gravação por snapshot desativada. Envie apenas deltas relacionais.");
  });
export const auditDbsControlDatabase = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = await requireDbsControlUser(context);
    if (!isDbsControlAdminRole(user.role_key)) {
      throw new Error("A auditoria da base do DBS CONTROL é restrita à administração.");
    }

    const [
      clientsResult, sitesResult, equipmentResult, servicesResult, employeesResult,
      ordersResult, orderEquipmentResult, refsResult, syncRunsResult, snapshotsResult,
      syncHealthResult, syncMetricsResult,
    ] = await Promise.all([
      supabaseAdmin.from("dbs_control_clients").select("id,legal_name,trade_name,cnpj,email,status"),
      supabaseAdmin.from("dbs_control_sites").select("id,client_id,name,status"),
      supabaseAdmin.from("dbs_control_equipment").select("id,client_id,site_id,tag_code,serial_number,status"),
      supabaseAdmin.from("dbs_control_service_catalog").select("id,name,status"),
      supabaseAdmin.from("rh_employees").select("id,full_name,is_active,source_system,source_key,registration_data,registry_employee_id,benefit_configured"),
      supabaseAdmin.from("dbs_control_work_orders").select("id,protocol,assigned_employee_id,status,client_id,site_id,service_id"),
      supabaseAdmin.from("dbs_control_work_order_equipment").select("work_order_id,equipment_id"),
      supabaseAdmin.from("dbs_control_external_refs").select("id,provider,entity_type,external_id,local_id"),
      supabaseAdmin.from("dbs_control_sync_runs").select("id,mode,status,started_at,finished_at,summary,errors").order("started_at",{ascending:false}).limit(10),
      supabaseAdmin.from("dbs_control_snapshots").select("state,updated_at,scope_key").limit(20),
      (supabaseAdmin as any).rpc("dbs_control_sync_health"),
      (supabaseAdmin as any).from("dbs_control_sync_metrics").select("worker_id,metric_name,status,duration_ms,claimed_count,success_count,failure_count,retry_count,details,created_at").order("created_at",{ascending:false}).limit(20),
    ]);
    const results = [clientsResult,sitesResult,equipmentResult,servicesResult,employeesResult,ordersResult,orderEquipmentResult,refsResult,syncRunsResult,snapshotsResult,syncHealthResult,syncMetricsResult];
    const firstError = results.find((r) => r.error)?.error;
    if (firstError) throw new Error(firstError.message);

    const clients=clientsResult.data??[], sites=sitesResult.data??[], equipment=equipmentResult.data??[];
    const services=servicesResult.data??[], employees=employeesResult.data??[], orders=ordersResult.data??[];
    const orderEquipment=orderEquipmentResult.data??[], refs=refsResult.data??[], syncRuns=syncRunsResult.data??[];
    const snapshots=snapshotsResult.data??[];
    const syncHealth=syncHealthResult.data??null;
    const recentSyncMetrics=syncMetricsResult.data??[];
    const norm=(v:unknown)=>String(v??"").trim().toLocaleLowerCase("pt-BR");
    const digits=(v:unknown)=>String(v??"").replace(/\D/g,"");
    const groups=(rows:any[],key:(x:any)=>string)=>{
      const m=new Map<string,any[]>();
      for(const row of rows){const k=key(row);if(!k)continue;const a=m.get(k)??[];a.push(row);m.set(k,a);}
      return [...m.entries()].filter(([,a])=>a.length>1);
    };
    const issue=(code:string,severity:"critical"|"warning",label:string,count:number,samples:string[]=[])=>({code,severity,label,count,samples:samples.slice(0,10)});
    const issues:any[]=[];
    const clientIds=new Set(clients.map((x:any)=>String(x.id)));
    const siteIds=new Set(sites.map((x:any)=>String(x.id)));
    const equipmentIds=new Set(equipment.map((x:any)=>String(x.id)));
    const serviceIds=new Set(services.map((x:any)=>String(x.id)));
    const employeeIds=new Set(employees.map((x:any)=>String(x.id)));
    const orderIds=new Set(orders.map((x:any)=>String(x.id)));

    const dClient=groups(clients,x=>digits(x.cnpj));
    if(dClient.length)issues.push(issue("client_document_duplicate","warning","CNPJ/CPF repetido entre clientes",dClient.length,dClient.map(([k,g])=>k+" · "+g.map((x:any)=>x.legal_name).join(" / "))));
    const dName=groups(clients,x=>norm(x.legal_name));
    if(dName.length)issues.push(issue("client_name_duplicate","warning","Nome de cliente repetido",dName.length,dName.map(([k,g])=>k+" · "+g.length+" registros")));
    const dEmail=groups(clients,x=>norm(x.email));
    if(dEmail.length)issues.push(issue("client_email_duplicate","warning","E-mail de cliente repetido",dEmail.length,dEmail.map(([k,g])=>k+" · "+g.length+" registros")));

    const orphanSites=sites.filter((x:any)=>!clientIds.has(String(x.client_id)));
    if(orphanSites.length)issues.push(issue("site_orphan","critical","Locais sem cliente válido",orphanSites.length,orphanSites.map((x:any)=>x.name)));
    const dSites=groups(sites,x=>String(x.client_id)+"|"+norm(x.name));
    if(dSites.length)issues.push(issue("site_duplicate","warning","Locais repetidos dentro do mesmo cliente",dSites.length,dSites.map(([,g])=>g[0]?.name+" · "+g.length+" registros")));

    const orphanEq=equipment.filter((x:any)=>!clientIds.has(String(x.client_id)));
    if(orphanEq.length)issues.push(issue("equipment_orphan_client","critical","Equipamentos sem cliente válido",orphanEq.length,orphanEq.map((x:any)=>x.tag_code||x.serial_number||x.id)));
    const orphanEqSite=equipment.filter((x:any)=>x.site_id&&!siteIds.has(String(x.site_id)));
    if(orphanEqSite.length)issues.push(issue("equipment_orphan_site","critical","Equipamentos com local inexistente",orphanEqSite.length,orphanEqSite.map((x:any)=>x.tag_code||x.id)));
    const dTags=groups(equipment,x=>String(x.client_id)+"|"+norm(x.tag_code));
    if(dTags.length)issues.push(issue("equipment_tag_duplicate","warning","TAG duplicada dentro do mesmo cliente",dTags.length,dTags.map(([k,g])=>k.split("|")[1]+" · "+g.length+" registros")));
    const dSerial=groups(equipment,x=>String(x.client_id)+"|"+norm(x.serial_number));
    if(dSerial.length)issues.push(issue("equipment_serial_duplicate","warning","Número de série repetido dentro do mesmo cliente",dSerial.length,dSerial.map(([k,g])=>k.split("|")[1]+" · "+g.length+" registros")));

    const dServices=groups(services,x=>norm(x.name));
    if(dServices.length)issues.push(issue("service_duplicate","warning","Serviço repetido no catálogo",dServices.length,dServices.map(([k,g])=>k+" · "+g.length+" registros")));

    const fcEmployees=employees.filter((x:any)=>x.source_system==="fieldcontrol");
    const dSource=groups(fcEmployees,x=>norm(x.source_key));
    if(dSource.length)issues.push(issue("employee_source_duplicate","critical","Funcionários FieldControl com mesmo identificador externo",dSource.length,dSource.map(([k,g])=>k+" · "+g.map((x:any)=>x.full_name).join(" / "))));
    const dEmpEmail=groups(employees,x=>norm((x.registration_data as any)?.email));
    if(dEmpEmail.length)issues.push(issue("employee_email_duplicate","warning","E-mail presente em mais de um funcionário",dEmpEmail.length,dEmpEmail.map(([k,g])=>k+" · "+g.map((x:any)=>x.full_name).join(" / "))));

    const orphanOrderClient=orders.filter((x:any)=>!clientIds.has(String(x.client_id)));
    if(orphanOrderClient.length)issues.push(issue("order_orphan_client","critical","OS sem cliente válido",orphanOrderClient.length,orphanOrderClient.map((x:any)=>x.protocol)));
    const orphanOrderSite=orders.filter((x:any)=>x.site_id&&!siteIds.has(String(x.site_id)));
    if(orphanOrderSite.length)issues.push(issue("order_orphan_site","critical","OS com local inexistente",orphanOrderSite.length,orphanOrderSite.map((x:any)=>x.protocol)));
    const orphanOrderService=orders.filter((x:any)=>x.service_id&&!serviceIds.has(String(x.service_id)));
    if(orphanOrderService.length)issues.push(issue("order_orphan_service","critical","OS com serviço inexistente",orphanOrderService.length,orphanOrderService.map((x:any)=>x.protocol)));
    const orphanOrderEmployee=orders.filter((x:any)=>x.assigned_employee_id&&!employeeIds.has(String(x.assigned_employee_id)));
    if(orphanOrderEmployee.length)issues.push(issue("order_orphan_employee","critical","OS com técnico/funcionário inexistente",orphanOrderEmployee.length,orphanOrderEmployee.map((x:any)=>x.protocol)));
    const badLinks=orderEquipment.filter((x:any)=>!orderIds.has(String(x.work_order_id))||!equipmentIds.has(String(x.equipment_id)));
    if(badLinks.length)issues.push(issue("order_equipment_orphan","critical","Vínculos OS × equipamento inválidos",badLinks.length,badLinks.slice(0,10).map((x:any)=>String(x.work_order_id))));

    const dRefs=groups(refs,x=>String(x.provider)+"|"+String(x.entity_type)+"|"+String(x.external_id));
    if(dRefs.length)issues.push(issue("external_ref_duplicate","critical","Referências externas duplicadas",dRefs.length,dRefs.map(([k,g])=>k+" · "+g.length+" registros")));
    const refLocals=new Map<string,any[]>();
    for(const ref of refs){if(!ref.local_id)continue;const k=String(ref.provider)+"|"+String(ref.entity_type)+"|"+String(ref.local_id);const a=refLocals.get(k)??[];a.push(ref);refLocals.set(k,a);}
    const localConflicts=[...refLocals.entries()].filter(([,g])=>g.length>1&&new Set(g.map((x:any)=>String(x.external_id))).size>1);
    if(localConflicts.length)issues.push(issue("external_ref_local_conflict","warning","Um registro local aponta para vários IDs externos",localConflicts.length,localConflicts.map(([k,g])=>k+" · "+g.length+" refs")));

    const snapshot=snapshots.find((x:any)=>String(x.scope_key||"").startsWith("company:"));
    const ss=snapshot?.state as any;
    const snapshotCounts=ss?{clientes:Array.isArray(ss.clientes)?ss.clientes.length:0,equipamentos:Array.isArray(ss.equipamentos)?ss.equipamentos.length:0,tecnicos:Array.isArray(ss.tecnicos)?ss.tecnicos.length:0,servicos:Array.isArray(ss.servicos)?ss.servicos.length:0,ordens:Array.isArray(ss.ordens)?ss.ordens.length:0}:null;
    const counts={clients:clients.length,sites:sites.length,equipment:equipment.length,services:services.length,employees:employees.length,fieldControlEmployees:fcEmployees.length,orders:orders.length,orderEquipmentLinks:orderEquipment.length,externalRefs:refs.length};
    const critical=issues.filter((x:any)=>x.severity==="critical").length;
    const warnings=issues.filter((x:any)=>x.severity==="warning").length;
    return {ok:critical===0,auditedAt:new Date().toISOString(),status:critical?"critical":warnings?"warning":"ok",counts,issues,latestSync:syncRuns[0]??null,snapshotCounts,syncHealth,recentSyncMetrics,policy:{destructiveActions:false,sameNameEmployeesAreNotMerged:true,automaticDeletion:false}};
  });


/**
 * Métricas de produtividade calculadas somente a partir de transições reais de status
 * registradas no histórico do DBS CONTROL. O histórico sintético de OS antigas é ignorado.
 * Valores financeiros nunca são retornados por este endpoint.
 */
export const getDbsControlProductivity = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { startDate: string; endDate: string }) => {
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    if (!input || !datePattern.test(input.startDate) || !datePattern.test(input.endDate)) {
      throw new Error("Período de análise inválido.");
    }
    if (input.startDate > input.endDate) throw new Error("A data inicial deve ser anterior à data final.");
    return { startDate: input.startDate, endDate: input.endDate };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsControlUser(context);
    if (!isDbsControlAdminRole(user.role_key)) {
      throw new Error("O painel de produtividade é restrito à administração interna.");
    }

    const scopeKey = user.company_id ? `company:${user.company_id}` : `user:${user.id}`;
    const { data: snapshot, error } = await supabaseAdmin
      .from("dbs_control_snapshots")
      .select("state, updated_at")
      .eq("scope_key", scopeKey)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!snapshot?.state) {
      return { updatedAt: null, totalTracked: 0, totalExcluded: 0, legacyUnmeasuredCount: 0, metrics: [], completed: [], excluded: [], legacySamples: [] };
    }

    const state = snapshot.state as Record<string, unknown>;
    const orders = Array.isArray(state.ordens) ? state.ordens as any[] : [];
    const history = Array.isArray(state.osHistorico) ? state.osHistorico as any[] : [];
    const technicians = Array.isArray(state.tecnicos) ? state.tecnicos as any[] : [];
    const technicianName = (id: unknown) => {
      const key = String(id ?? "");
      const technician = technicians.find((item) =>
        String(item?.id ?? "") === key || String(item?.employeeId ?? "") === key
      );
      return String(technician?.nome ?? technician?.full_name ?? "Técnico não identificado");
    };

    // O filtro é aplicado à data da conclusão, nunca à data artificial de cadastro.
    const from = new Date(`${data.startDate}T00:00:00-03:00`).getTime();
    const to = new Date(`${data.endDate}T23:59:59.999-03:00`).getTime();
    const waitingStatuses = new Set(["Aguardando peça", "Aguardando cliente"]);
    const validStatuses = new Set(["Em Atendimento", "Concluída", ...waitingStatuses]);
    const eventsByOrder = new Map<string, any[]>();

    for (const event of history) {
      if (event?.tipo !== "status" || event?.evento !== "Status alterado") continue;
      const timestamp = Date.parse(String(event.createdAt ?? ""));
      const orderId = String(event.osId ?? "");
      const parts = String(event.detalhe ?? "").split(" → ");
      if (!orderId || !Number.isFinite(timestamp) || parts.length < 2) continue;
      const previousStatus = parts[0].trim();
      const nextStatus = parts.slice(1).join(" → ").trim();
      if (!validStatuses.has(nextStatus)) continue;
      const list = eventsByOrder.get(orderId) ?? [];
      list.push({ timestamp, previousStatus, nextStatus, technicianId: event.tecnicoId ?? null });
      eventsByOrder.set(orderId, list);
    }

    const completed: any[] = [];
    const excluded: any[] = [];

    for (const [orderId, events] of eventsByOrder) {
      events.sort((a, b) => a.timestamp - b.timestamp);
      const order = orders.find((item) => String(item?.id ?? "") === orderId);
      let cycleStart: number | null = null;
      let activeStart: number | null = null;
      let cycleTechnicianId: string | null = null;
      let technicianChanged = false;
      let activeMilliseconds = 0;

      const closeActiveInterval = (timestamp: number) => {
        if (activeStart !== null) {
          const delta = timestamp - activeStart;
          if (delta >= 0) activeMilliseconds += delta;
          else technicianChanged = true;
          activeStart = null;
        }
      };

      for (const event of events) {
        if (event.nextStatus === "Em Atendimento") {
          if (cycleStart === null) {
            cycleStart = event.timestamp;
            cycleTechnicianId = event.technicianId ? String(event.technicianId) : null;
            technicianChanged = false;
            activeMilliseconds = 0;
          } else if (cycleTechnicianId && event.technicianId && cycleTechnicianId !== String(event.technicianId)) {
            technicianChanged = true;
          }
          if (activeStart === null) activeStart = event.timestamp;
          continue;
        }

        if (waitingStatuses.has(event.nextStatus)) {
          closeActiveInterval(event.timestamp);
          continue;
        }

        if (event.nextStatus === "Concluída") {
          closeActiveInterval(event.timestamp);
          const completionInPeriod = event.timestamp >= from && event.timestamp <= to;
          if (completionInPeriod) {
            const protocol = String(order?.protocolo ?? order?.numero ?? orderId);
            const completionTechnicianId = event.technicianId ? String(event.technicianId) : null;
            const finalTechnicianId = completionTechnicianId || cycleTechnicianId;
            const elapsedMinutes = cycleStart === null ? null : Math.round((event.timestamp - cycleStart) / 60000);
            const activeMinutes = Math.round(activeMilliseconds / 60000);
            let reason = "";
            if (cycleStart === null) reason = "Não há início de atendimento confiável no histórico.";
            else if (!finalTechnicianId) reason = "Não há técnico vinculado ao evento de conclusão.";
            else if (technicianChanged || (cycleTechnicianId && completionTechnicianId && cycleTechnicianId !== completionTechnicianId)) reason = "O técnico foi alterado durante o ciclo; conferir atribuição.";
            else if (activeMinutes <= 0) reason = "Duração ativa nula ou inconsistente.";
            else if (activeMinutes > 1440) reason = "Tempo ativo superior a 24 horas; conferir antes de usar.";
            const record = {
              orderId,
              protocol,
              technicianId: finalTechnicianId,
              technicianName: technicianName(finalTechnicianId),
              type: String(order?.tipo ?? order?.tipoOS ?? "Não informado"),
              startedAt: cycleStart === null ? null : new Date(cycleStart).toISOString(),
              completedAt: new Date(event.timestamp).toISOString(),
              activeMinutes,
              elapsedMinutes,
              reason,
            };
            if (reason) excluded.push(record);
            else completed.push(record);
          }
          cycleStart = null;
          activeStart = null;
          cycleTechnicianId = null;
          technicianChanged = false;
          activeMilliseconds = 0;
        }
      }
    }

    const completedEventOrderIds = new Set<string>();
    for (const [orderId, events] of eventsByOrder) {
      if (events.some((event) => event.nextStatus === "Concluída")) completedEventOrderIds.add(orderId);
    }
    const legacyOrders = orders.filter((order) =>
      String(order?.status ?? "") === "Concluída" && !completedEventOrderIds.has(String(order?.id ?? ""))
    );
    const metricMap = new Map<string, any>();
    for (const record of completed) {
      const key = `${record.technicianId}::${record.type}`;
      const item = metricMap.get(key) ?? {
        technicianId: String(record.technicianId),
        metricKey: key,
        technicianName: record.technicianName,
        type: record.type,
        completedCount: 0,
        activeMinutesTotal: 0,
        elapsedMinutesTotal: 0,
      };
      item.completedCount += 1;
      item.activeMinutesTotal += record.activeMinutes;
      item.elapsedMinutesTotal += Number(record.elapsedMinutes ?? 0);
      metricMap.set(key, item);
    }
    const metrics = [...metricMap.values()]
      .map((item) => ({
        ...item,
        averageActiveMinutes: Math.round(item.activeMinutesTotal / item.completedCount),
        averageElapsedMinutes: Math.round(item.elapsedMinutesTotal / item.completedCount),
      }))
      .sort((a, b) => b.completedCount - a.completedCount || a.technicianName.localeCompare(b.technicianName, "pt-BR"));

    return {
      updatedAt: snapshot.updated_at ?? null,
      totalTracked: completed.length,
      totalExcluded: excluded.length,
      legacyUnmeasuredCount: legacyOrders.length,
      metrics,
      completed: completed.sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt)).slice(0, 200),
      excluded: excluded.sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt)).slice(0, 100),
      legacySamples: legacyOrders.slice(0, 20).map((order) => ({
        orderId: String(order?.id ?? ""),
        protocol: String(order?.protocolo ?? order?.numero ?? order?.id ?? "OS sem protocolo"),
        technicianName: technicianName(order?.employeeId ?? order?.tecnicoId),
      })),
    };
  });


type DbsInventoryAdminContext = { userId: string };
const DBS_INVENTORY_ADMIN_ROLES = ["SUPER_ADMIN", "ADMIN_OPERACIONAL"] as const;

async function requireDbsInventoryAdmin(context: DbsInventoryAdminContext) {
  const user = await requireDbsControlUser(context);
  if (!DBS_INVENTORY_ADMIN_ROLES.includes(user.role_key as (typeof DBS_INVENTORY_ADMIN_ROLES)[number])) {
    throw new Error("Operação de estoque restrita à administração.");
  }
  return user;
}

type DbsInventoryFinanceActor = Awaited<ReturnType<typeof requireDbsControlUser>> & {
  inventoryScopeOwnerId?: string;
};

async function requireDbsInventoryFinanceAdmin(context: DbsInventoryAdminContext): Promise<DbsInventoryFinanceActor> {
  // Autenticação financeira isolada: não ampliar requireDbsControlUser,
  // pois esse guard também protege rotas e operações do DBS Control.
  const { data, error } = await supabaseAdmin
    .from("users")
    .select("id, company_id, role_key, status, created_by")
    .eq("auth_id", context.userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data || data.status !== "ativo") throw new Error("Usuário inativo ou não encontrado.");

  const user = data as DbsControlUser;
  if (user.role_key !== "SUPER_ADMIN" && user.role_key !== "FINANCEIRO_OPERADOR") {
    throw new Error("Custos, catálogo e compras são restritos ao Financeiro.");
  }

  let inventoryScopeOwnerId = user.id;
  if (user.role_key === "FINANCEIRO_OPERADOR") {
    const { data: access, error: accessError } = await (supabaseAdmin as any)
      .from("treasury_viewer_access")
      .select("owner_user_id,enabled")
      .eq("viewer_user_id", user.id)
      .maybeSingle();
    if (accessError || !access || access.enabled !== true) {
      throw new Error("O acesso financeiro está desativado ou sem vínculo com o responsável.");
    }
    const { data: owner, error: ownerError } = await (supabaseAdmin as any)
      .from("users")
      .select("id,company_id,role_key,status")
      .eq("id", access.owner_user_id)
      .maybeSingle();
    if (ownerError || !owner || owner.status !== "ativo" || owner.role_key !== "SUPER_ADMIN"
      || owner.company_id !== user.company_id) {
      throw new Error("O responsável pelo escopo financeiro não está ativo ou não corresponde à empresa vinculada.");
    }
    inventoryScopeOwnerId = owner.id;
  }
  return { ...user, inventoryScopeOwnerId };
}

function getDbsInventoryFinanceScope(user: DbsInventoryFinanceActor) {
  const companyId = user.company_id ?? null;
  const ownerUserId = user.inventoryScopeOwnerId ?? user.id;
  return {
    companyId,
    ownerUserId,
    scopeKey: companyId ? "company:" + companyId : "user:" + ownerUserId,
  };
}

function calculateDbsPartSaleCents(costCents: number, policy: { pricing_method: string; rate_bps: number } | null | undefined) {
  if (!policy) throw new Error("Configure a política de preço de revenda no Financeiro antes de cadastrar peças.");
  if (!Number.isSafeInteger(costCents) || costCents < 0) throw new Error("Custo de referência inválido.");
  const rateBps = Number(policy.rate_bps);
  if (!Number.isInteger(rateBps) || rateBps <= 0 || rateBps > 99000) {
    throw new Error("A política de preço de revenda está inválida. Revise o Financeiro.");
  }
  const rawSaleCents = policy.pricing_method === "markup"
    ? costCents * (10000 + rateBps) / 10000
    : policy.pricing_method === "gross_margin" && rateBps < 10000
      ? costCents * 10000 / (10000 - rateBps)
      : Number.NaN;
  const saleCents = Math.round(rawSaleCents);
  if (!Number.isSafeInteger(saleCents) || saleCents < 0 || saleCents > 2147483647) {
    throw new Error("O preço calculado excede o limite permitido. Revise o custo ou a política.");
  }
  return saleCents;
}

type DbsOperationalMaterialActor = {
  user: DbsControlUser;
  companyId: string | null;
  scopeKey: string;
  ownerUserId: string;
  scopedUserIds: string[];
  employee: any | null;
  collaboratorBase: Awaited<ReturnType<typeof getCollaboratorBaseScope>> | null;
};

async function resolveDbsOperationalMaterialActor(context: { userId: string }): Promise<DbsOperationalMaterialActor> {
  const user = await requireDbsControlUser(context);
  let employee: any | null = null;
  let collaboratorBase: Awaited<ReturnType<typeof getCollaboratorBaseScope>> | null = null;
  if (user.role_key === "COLABORADOR") {
    employee = await getCollaboratorEmployee(user.id);
    if (!employee) throw new Error("Vínculo ativo do colaborador com o DBS Control não encontrado.");
    collaboratorBase = await getCollaboratorBaseScope(employee);
    if (collaboratorBase.baseId && !collaboratorBase.baseActive) {
      throw new Error("A base vinculada ao colaborador está inativa. Solicite a regularização ao RH.");
    }
  } else if (!DBS_INVENTORY_ADMIN_ROLES.includes(user.role_key as (typeof DBS_INVENTORY_ADMIN_ROLES)[number])) {
    throw new Error("Acesso ao estoque operacional não autorizado.");
  }

  const resolved = await resolveDbsControlScope(user, collaboratorBase);
  const scopedUsers = resolved.companyId
    ? await (supabaseAdmin as any).from("users").select("id").eq("company_id", resolved.companyId).eq("status", "ativo")
    : { data: [{ id: resolved.ownerUserId }], error: null };
  if (scopedUsers.error) throw new Error("Falha ao resolver o escopo operacional: " + scopedUsers.error.message);
  const scopedUserIds: string[] = [...new Set<string>((scopedUsers.data ?? []).map((row: any) => String(row.id)).filter((id: string) => Boolean(id)))];
  if (!scopedUserIds.length) throw new Error("O escopo operacional não possui usuários ativos vinculados.");

  return {
    user,
    companyId: resolved.companyId,
    scopeKey: resolved.scopeKey,
    ownerUserId: resolved.ownerUserId,
    scopedUserIds,
    employee,
    collaboratorBase,
  };
}

function requireInventoryId(value: string, label: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error(label + " inválido.");
  }
  return value;
}

export const reserveDbsWorkOrderParts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { workOrderId: string; idempotencyKey: string; items: Array<{ partId: string; quantity: number }> }) => {
    if (!input || !input.workOrderId || !input.idempotencyKey || input.idempotencyKey.length < 8 ||
      !Array.isArray(input.items) || input.items.length === 0 ||
      input.items.some((item) => !item.partId || !Number.isFinite(item.quantity) || item.quantity <= 0)) {
      throw new Error("Dados de reserva inválidos.");
    }
    return {
      workOrderId: requireInventoryId(input.workOrderId, "OS"),
      idempotencyKey: input.idempotencyKey.trim(),
      items: input.items.map((item) => ({
        part_id: requireInventoryId(item.partId, "Peça"),
        quantity: item.quantity,
      })),
    };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryAdmin(context);
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_reserve_work_order_parts_serialized", {
      p_payload: {
        actor_user_id: user.id,
        work_order_id: data.workOrderId,
        idempotency_key: data.idempotencyKey,
        items: data.items,
      },
    });
    if (error) throw new Error(error.message);
    return result;
  });

export const releaseDbsWorkOrderReservation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { reservationId: string; idempotencyKey: string }) => {
    if (!input?.reservationId || !input.idempotencyKey || input.idempotencyKey.length < 8) {
      throw new Error("Dados de liberação inválidos.");
    }
    return {
      reservationId: requireInventoryId(input.reservationId, "Reserva"),
      idempotencyKey: input.idempotencyKey.trim(),
    };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryAdmin(context);
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_release_work_order_reservation_serialized", {
      p_reservation_id: data.reservationId,
      p_actor_user_id: user.id,
      p_idempotency_key: data.idempotencyKey,
    });
    if (error) throw new Error(error.message);
    return result;
  });

/** Deve ser chamado pelo fluxo de conclusão da OS antes de gravar o status concluído. */
export const consumeDbsWorkOrderReservations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { workOrderId: string; idempotencyKey: string }) => {
    if (!input?.workOrderId || !input.idempotencyKey || input.idempotencyKey.length < 8) {
      throw new Error("Dados de consumo inválidos.");
    }
    return {
      workOrderId: requireInventoryId(input.workOrderId, "OS"),
      idempotencyKey: input.idempotencyKey.trim(),
    };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryAdmin(context);
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_consume_all_work_order_reservations", {
      p_work_order_id: data.workOrderId,
      p_actor_user_id: user.id,
      p_idempotency_key: data.idempotencyKey,
    });
    if (error) throw new Error(error.message);
    return result;
  });

export const createDbsPartSale = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { clientId?: string | null; idempotencyKey: string; items: Array<{ partId: string; quantity: number; unitSaleCents?: number }> }) => {
    if (!input || !input.idempotencyKey || input.idempotencyKey.length < 8 ||
      !Array.isArray(input.items) || input.items.length === 0 ||
      input.items.some((item) => !item.partId || !Number.isFinite(item.quantity) || item.quantity <= 0 ||
        (item.unitSaleCents !== undefined && (!Number.isInteger(item.unitSaleCents) || item.unitSaleCents <= 0)))) {
      throw new Error("Dados da venda inválidos.");
    }
    return {
      clientId: input.clientId ? requireInventoryId(input.clientId, "Cliente") : null,
      idempotencyKey: input.idempotencyKey.trim(),
      items: input.items.map((item) => ({
        part_id: requireInventoryId(item.partId, "Peça"),
        quantity: item.quantity,
        ...(item.unitSaleCents === undefined ? {} : { unit_sale_cents: item.unitSaleCents }),
      })),
    };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryAdmin(context);
    const scopeKey = user.company_id ? "company:" + user.company_id : "user:" + user.id;
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_create_part_sale", {
      p_payload: {
        actor_user_id: user.id,
        company_id: user.company_id,
        scope_key: scopeKey,
        client_id: data.clientId,
        idempotency_key: data.idempotencyKey,
        items: data.items,
      },
    });
    if (error) throw new Error(error.message);
    return result;
  });

export const settleDbsPartSale = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { saleId: string; amountCents: number; paymentMethod: "cash" | "pix" | "bank_transfer" | "card" | "other"; idempotencyKey: string }) => {
    if (!input?.saleId || !Number.isSafeInteger(input.amountCents) || input.amountCents <= 0 ||
      !input.idempotencyKey || input.idempotencyKey.length < 8 ||
      !["cash", "pix", "bank_transfer", "card", "other"].includes(input.paymentMethod)) {
      throw new Error("Dados de recebimento inválidos.");
    }
    return {
      saleId: requireInventoryId(input.saleId, "Venda"),
      amountCents: input.amountCents,
      paymentMethod: input.paymentMethod,
      idempotencyKey: input.idempotencyKey.trim(),
    };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryAdmin(context);
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_settle_part_sale", {
      p_sale_id: data.saleId,
      p_actor_user_id: user.id,
      p_amount_cents: data.amountCents,
      p_payment_method: data.paymentMethod,
      p_idempotency_key: data.idempotencyKey,
    });
    if (error) throw new Error(error.message);
    return result;
  });


export const settleDbsPurchase = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: {
    purchaseId: string;
    amountCents: number;
    paymentMethod: "cash" | "pix" | "bank_transfer" | "card" | "other";
    idempotencyKey: string;
  }) => {
    if (!input?.purchaseId || !Number.isSafeInteger(input.amountCents) || input.amountCents <= 0 ||
      !input.idempotencyKey || input.idempotencyKey.trim().length < 8 ||
      !["cash", "pix", "bank_transfer", "card", "other"].includes(input.paymentMethod)) {
      throw new Error("Dados de pagamento da compra inválidos.");
    }
    return {
      purchaseId: requireInventoryId(input.purchaseId, "Compra"),
      amountCents: input.amountCents,
      paymentMethod: input.paymentMethod,
      idempotencyKey: input.idempotencyKey.trim().slice(0, 240),
    };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_settle_purchase", {
      p_purchase_id: data.purchaseId,
      p_actor_user_id: user.id,
      p_amount_cents: data.amountCents,
      p_payment_method: data.paymentMethod,
      p_idempotency_key: data.idempotencyKey,
    });
    if (error) throw new Error(error.message);
    return result;
  });

export const reverseDbsInventoryMovement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { movementId: string; idempotencyKey: string; reason: string }) => {
    const movementId = requireInventoryId(input?.movementId, "Movimentação");
    const idempotencyKey = String(input?.idempotencyKey ?? "").trim();
    const reason = String(input?.reason ?? "").trim();
    if (idempotencyKey.length < 8 || idempotencyKey.length > 240) throw new Error("Chave de estorno inválida.");
    if (reason.length < 5 || reason.length > 1000) throw new Error("Informe um motivo de estorno entre 5 e 1.000 caracteres.");
    return { movementId, idempotencyKey, reason };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_reverse_inventory_movement", {
      p_movement_id: data.movementId,
      p_actor_user_id: user.id,
      p_idempotency_key: data.idempotencyKey,
      p_reason: data.reason,
    });
    if (error) throw new Error(error.message);
    return result;
  });

export const receiveDbsPurchaseItems = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { purchaseId: string; idempotencyKey: string; destinationStockId?: string | null; items: Array<{ purchaseItemId: string; quantityReceived: number; serialNumber?: string; lotNumber?: string; warranty?: { serialNumber?: string; lotNumber?: string; durationMonths?: number; expiresOn?: string; terms?: string; documentReference?: string } }> }) => {
    const purchaseId = requireInventoryId(input?.purchaseId, "Compra");
    const idempotencyKey = String(input?.idempotencyKey ?? "").trim();
    const items = Array.isArray(input?.items) ? input.items : [];
    if (idempotencyKey.length < 8 || idempotencyKey.length > 240) throw new Error("Chave de recebimento inválida.");
    if (!items.length || items.length > 100) throw new Error("Informe ao menos um item conferido.");
    return {
      purchaseId, idempotencyKey,
      destinationStockId: input.destinationStockId ? requireInventoryId(input.destinationStockId, "Estoque operacional de destino") : null,
      items: items.map((item) => {
        if (!Number.isFinite(item.quantityReceived) || item.quantityReceived <= 0) {
          throw new Error("A quantidade conferida deve ser maior que zero.");
        }
        const warranty = item.warranty;
        const serialNumber = String(item.serialNumber ?? warranty?.serialNumber ?? "").trim().slice(0,160) || null;
        const lotNumber = String(item.lotNumber ?? warranty?.lotNumber ?? "").trim().slice(0,160) || null;
        if (!warranty) {
          return { purchase_item_id: requireInventoryId(item.purchaseItemId, "Item da compra"), quantity_received: item.quantityReceived,
            serial_number: serialNumber, lot_number: lotNumber };
        }
        const durationMonths = warranty.durationMonths == null ? null : Number(warranty.durationMonths);
        const expiresOn = warranty.expiresOn ? String(warranty.expiresOn).trim() : "";
        const hasCoverageTerm = Boolean(durationMonths || expiresOn);
        const terms = String(warranty.terms ?? "").trim().slice(0,4000);
        const documentReference = String(warranty.documentReference ?? "").trim().slice(0,240) || null;
        if (!hasCoverageTerm && (terms || documentReference)) {
          throw new Error("Para registrar termos/documento de garantia, informe também a duração em meses ou a data de validade.");
        }
        if (durationMonths != null && (!Number.isSafeInteger(durationMonths) || durationMonths < 1 || durationMonths > 1200)) {
          throw new Error("Duração da garantia inválida.");
        }
        if (expiresOn && !isValidIsoCalendarDate(expiresOn)) throw new Error("Data de validade da garantia inválida.");
        return {
          purchase_item_id: requireInventoryId(item.purchaseItemId, "Item da compra"),
          quantity_received: item.quantityReceived,
          serial_number: serialNumber,
          lot_number: lotNumber,
          ...(hasCoverageTerm ? { warranty: {
            serial_number: serialNumber, lot_number: lotNumber, duration_months: durationMonths,
            expires_on: expiresOn || null, start_anchor: "receipt_date", terms, document_reference: documentReference,
          } } : {}),
        };
      }),
    };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_receive_purchase_items_with_destination", {
      p_purchase_id: data.purchaseId,
      p_actor_user_id: user.id,
      p_idempotency_key: data.idempotencyKey,
      p_items: data.items,
      p_destination_stock_id: data.destinationStockId,
    });
    if (error) throw new Error(error.message);
    return result;
  });

export const receiveDbsPurchase = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { purchaseId: string; idempotencyKey: string }) => {
    if (!input?.purchaseId || !input.idempotencyKey || input.idempotencyKey.trim().length < 8) {
      throw new Error("Dados de recebimento da compra inválidos.");
    }
    return {
      purchaseId: requireInventoryId(input.purchaseId, "Compra"),
      idempotencyKey: input.idempotencyKey.trim().slice(0, 240),
    };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_receive_registered_purchase", {
      p_purchase_id: data.purchaseId,
      p_actor_user_id: user.id,
      p_idempotency_key: data.idempotencyKey,
    });
    if (error) throw new Error(error.message);
    return result;
  });


export const decideDbsPurchaseApproval = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: {
    purchaseId: string;
    decision: "approved" | "rejected";
    reason?: string;
    expectedVersion?: number;
  }) => {
    const purchaseId = requireInventoryId(input?.purchaseId, "Compra");
    const decision = input?.decision;
    const reason = String(input?.reason ?? "").trim();
    if (decision !== "approved" && decision !== "rejected") {
      throw new Error("Decisão de aprovação inválida.");
    }
    if (decision === "rejected" && (reason.length < 5 || reason.length > 1000)) {
      throw new Error("Informe um motivo de rejeição entre 5 e 1.000 caracteres.");
    }
    if (input?.expectedVersion != null && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new Error("Versão da compra inválida.");
    }
    return { purchaseId, decision, reason: reason || null, expectedVersion: input?.expectedVersion ?? null };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_decide_purchase_approval", {
      p_purchase_id: data.purchaseId,
      p_actor_user_id: user.id,
      p_decision: data.decision,
      p_reason: data.reason,
      p_expected_version: data.expectedVersion,
    });
    if (error) throw new Error(error.message);
    return result;
  });

export const createDbsPurchase = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: {
    supplierId: string;
    costCenterId: string;
    documentNumber?: string;
    purchaseDate: string;
    idempotencyKey: string;
    sourceQuoteId?: string;
    items: Array<{ partId: string; purchaseUnitId: string; quantity: number; unitCostCents: number; conversionFactor: number }>;
  }) => {
    const purchaseDate = String(input?.purchaseDate ?? "").trim();
    const items = Array.isArray(input?.items) ? input.items : [];
    if (!input?.supplierId || !input?.costCenterId) throw new Error("Selecione o fornecedor cadastrado e o centro de custo.");
    if (!isValidIsoCalendarDate(purchaseDate)) {
      throw new Error("Informe uma data de compra válida.");
    }
    if (!input?.idempotencyKey || input.idempotencyKey.trim().length < 8) throw new Error("Chave de segurança da compra inválida.");
    if (!items.length || items.length > 100) throw new Error("A compra precisa ter entre 1 e 100 itens.");
    return {
      supplierId: requireInventoryId(input.supplierId, "Fornecedor"),
      costCenterId: requireInventoryId(input.costCenterId, "Centro de custo"),
      documentNumber: String(input.documentNumber ?? "").trim().slice(0, 100) || null,
      purchaseDate,
      idempotencyKey: input.idempotencyKey.trim().slice(0, 240),
      sourceQuoteId: input.sourceQuoteId ? requireInventoryId(input.sourceQuoteId, "Orçamento de origem") : null,
      items: items.map((item) => {
        if (!item?.partId || !item?.purchaseUnitId || !Number.isFinite(item.quantity) || item.quantity <= 0 ||
            !Number.isSafeInteger(item.unitCostCents) || item.unitCostCents <= 0 ||
            !Number.isFinite(item.conversionFactor) || item.conversionFactor <= 0) {
          throw new Error("Cada item precisa de peça, unidade de compra, quantidade, custo e conversão válidos.");
        }
        return {
          partId: requireInventoryId(item.partId, "Peça"),
          purchaseUnitId: requireInventoryId(item.purchaseUnitId, "Unidade de compra"),
          quantity: item.quantity,
          unitCostCents: item.unitCostCents,
          conversionFactor: item.conversionFactor,
        };
      }),
    };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { companyId, scopeKey, ownerUserId } = getDbsInventoryFinanceScope(user);
    const [supplier, center] = await Promise.all([
      (supabaseAdmin as any).from("dbs_control_suppliers").select("id,name").eq("id", data.supplierId).eq("scope_key", scopeKey).eq("status", "active").maybeSingle(),
      (supabaseAdmin as any).from("dbs_control_cost_centers").select("id,name").eq("id", data.costCenterId).eq("scope_key", scopeKey).eq("status", "active").maybeSingle(),
    ]);
    if (supplier.error) throw new Error(supplier.error.message);
    if (center.error) throw new Error(center.error.message);
    if (!supplier.data) throw new Error("Fornecedor não encontrado ou inativo.");
    if (!center.data) throw new Error("Centro de custo não encontrado ou inativo.");
    if (data.sourceQuoteId) {
      const { data: sourceQuote, error: sourceQuoteError } = await (supabaseAdmin as any)
        .from("dbs_control_quotes")
        .select("id,scope_key,quote_number")
        .eq("id", data.sourceQuoteId)
        .eq("scope_key", scopeKey)
        .maybeSingle();
      if (sourceQuoteError) throw new Error(sourceQuoteError.message);
      if (!sourceQuote) throw new Error("O orçamento de origem não foi encontrado neste cadastro.");
    }

    const resolvedItems = [];
    for (const item of data.items) {
      const [part, unit] = await Promise.all([
        (supabaseAdmin as any).from("dbs_control_parts").select("id,measure_unit_id,purchase_measure_unit_id,status").eq("id", item.partId).maybeSingle(),
        (supabaseAdmin as any).from("dbs_control_measure_units").select("id,status").eq("id", item.purchaseUnitId).eq("scope_key", scopeKey).maybeSingle(),
      ]);
      if (part.error) throw new Error(part.error.message);
      if (unit.error) throw new Error(unit.error.message);
      if (!part.data || part.data.status !== "ativo" || !part.data.measure_unit_id) throw new Error("A peça precisa estar ativa e possuir unidade-base cadastrada.");
      if (!unit.data || unit.data.status !== "active") throw new Error("Unidade de compra inválida ou inativa.");
      const configuredPurchaseUnit = part.data.purchase_measure_unit_id || part.data.measure_unit_id;
      if (String(configuredPurchaseUnit) !== item.purchaseUnitId) throw new Error("A unidade de entrada selecionada não corresponde à unidade de compra configurada para esta peça.");
      if (String(part.data.measure_unit_id) === item.purchaseUnitId) {
        if (Math.abs(item.conversionFactor - 1) > 0.000001) throw new Error("A conversão da unidade-base deve ser 1.");
      } else {
        const conversion = await (supabaseAdmin as any).from("dbs_control_unit_conversions")
          .select("factor").eq("scope_key", scopeKey).eq("from_unit_id", item.purchaseUnitId)
          .eq("to_unit_id", part.data.measure_unit_id).eq("status", "active").maybeSingle();
        if (conversion.error) throw new Error(conversion.error.message);
        if (!conversion.data || Math.abs(Number(conversion.data.factor) - item.conversionFactor) > 0.000001) {
          throw new Error("Não existe conversão ativa entre a unidade de compra e a unidade-base da peça.");
        }
      }
      const baseQuantity = Number((item.quantity * item.conversionFactor).toFixed(4));
      resolvedItems.push({
        part_id: item.partId,
        purchase_unit_id: item.purchaseUnitId,
        purchase_quantity: item.quantity,
        quantity: baseQuantity,
        base_quantity: baseQuantity,
        conversion_factor: item.conversionFactor,
        // The RPC converts this purchase-unit cost to the stock base unit once.
        unit_cost_cents: item.unitCostCents,
      });
    }
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_register_purchase_with_quote", {
      p_payload: {
        actor_user_id: user.id,
        company_id: companyId,
        scope_key: scopeKey,
        supplier_id: data.supplierId,
        supplier_name: supplier.data.name,
        cost_center_id: data.costCenterId,
        document_number: data.documentNumber,
        purchase_date: data.purchaseDate,
        payment_status: "unpaid",
        idempotency_key: data.idempotencyKey,
        source_quote_id: data.sourceQuoteId,
        items: resolvedItems,
      },
    });
    if (error) throw new Error(error.message);

    const purchaseId = String(result?.purchase_id ?? "");
    if (!purchaseId) {
      throw new Error("A compra foi registrada, mas o sistema não retornou o identificador do pedido.");
    }
    const { data: purchaseState, error: purchaseStateError } = await (supabaseAdmin as any)
      .from("dbs_control_purchases")
      .select("id,version,approval_status")
      .eq("id", purchaseId)
      .eq("scope_key", scopeKey)
      .maybeSingle();
    if (purchaseStateError) {
      throw new Error("A compra foi registrada, mas não foi possível confirmar a aprovação financeira: " + purchaseStateError.message);
    }
    if (!purchaseState) {
      throw new Error("A compra foi registrada, mas não foi localizada no escopo financeiro. Atualize a tela antes de tentar novamente.");
    }

    const approvalStatus = String(purchaseState.approval_status ?? "");
    if (approvalStatus === "rejected") {
      throw new Error("Este pedido já consta como rejeitado. Ajuste os dados da compra para registrar um novo pedido.");
    }
    if (approvalStatus === "pending") {
      const expectedVersion = Number(purchaseState.version);
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
        throw new Error("A compra foi registrada, mas sua versão não pôde ser confirmada para aprovação. O pedido permanece preservado na fila.");
      }
      const { data: approvalResult, error: approvalError } = await (supabaseAdmin as any).rpc("dbs_control_decide_purchase_approval", {
        p_purchase_id: purchaseId,
        p_actor_user_id: user.id,
        p_decision: "approved",
        p_reason: null,
        p_expected_version: expectedVersion,
      });
      if (approvalError) {
        throw new Error("A compra foi registrada, mas a aprovação financeira não foi concluída. O pedido foi preservado na fila de aprovações, sem duplicar a compra. Atualize a tela e tente novamente. Detalhe: " + approvalError.message);
      }
      if (String(approvalResult?.approval_status ?? "") !== "approved") {
        throw new Error("A compra foi registrada, mas o Financeiro não confirmou a aprovação. O pedido permanece preservado para conferência.");
      }
      return { ...result, approval_status: "approved", approval_result: approvalResult };
    }
    if (approvalStatus !== "approved") {
      throw new Error("A compra foi registrada, mas está com situação financeira inesperada. O pedido foi preservado; atualize a tela antes de continuar.");
    }
    return { ...result, approval_status: "approved", approval_replayed: true };
  });

export const reconcileDbsWorkOrderFinancials = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = await requireDbsInventoryAdmin(context);
    const { data, error } = await (supabaseAdmin as any).rpc("dbs_control_reconcile_work_order_financials", {
      p_actor_user_id: user.id,
    });
    if (error) throw new Error(error.message);
    return data as {
      ok: boolean;
      cost_rows_reconciled: number;
      revenue_rows_posted: number;
      completed_without_source_value: number;
      as_of: string;
    };
  });

export const getDbsInventoryFinancialOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { data, error } = await (supabaseAdmin as any).rpc("dbs_control_inventory_financial_overview", {
      p_actor_user_id: user.id,
    });
    if (error) throw new Error(error.message);
    return data as {
      stock_value_cents: number;
      purchases_month_cents: number;
      accounts_payable_cents: number;
      operating_cost_cents: number;
      revenue_cents: number;
      gross_profit_cents: number;
      gross_margin_pct: number;
      as_of: string;
    };
  });

export const getDbsPhase2InventoryOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { companyId, scopeKey, ownerUserId } = getDbsInventoryFinanceScope(user);
    const scopedUsers = companyId
      ? await (supabaseAdmin as any).from("users").select("id").eq("company_id", companyId).eq("status", "ativo")
      : { data: [{ id: ownerUserId }], error: null };
    if (scopedUsers.error) throw new Error("Falha ao identificar usuários da empresa: " + scopedUsers.error.message);
    const scopedUserIds = (scopedUsers.data ?? []).map((row: any) => row.id);
    // dbs_control_clients is a shared canonical catalog without company_id; OS results remain scoped below.
    const clientsQuery = (supabaseAdmin as any).from("dbs_control_clients")
      .select("id,legal_name,trade_name,status").order("trade_name").limit(1000);
    const [parts, workOrders, reservations, purchases, workOrderFinancials, suppliers, measureUnits, unitConversions, costCenters, gasCylinders, carStock, clients, operationalStocks, operationalBalances, operationalMovements, operationalReservations, movementUsers] = await Promise.all([
      (supabaseAdmin as any).from("dbs_control_parts")
        .select("id,sku,name,description,stock_quantity,reserved_quantity,cost_cents,sale_cents,status,supplier_id,measure_unit_id,purchase_measure_unit_id,version")
        .order("name").limit(500),
      scopedUserIds.length
        ? (supabaseAdmin as any).from("dbs_control_work_orders")
            .select("id,protocol,status,client_id,created_by_user_id,cost_center_id,created_at,type")
            .in("created_by_user_id", scopedUserIds).is("deleted_at", null).order("created_at", { ascending: false }).limit(500)
        : Promise.resolve({ data: [], error: null }),
      (supabaseAdmin as any).from("dbs_control_work_order_reservations")
        .select("id,work_order_id,part_id,quantity,unit_cost_cents,status,created_at,scope_key")
        .eq("scope_key", scopeKey).order("created_at", { ascending: false }).limit(200),
      (supabaseAdmin as any).from("dbs_control_purchases")
        .select("id,supplier_id,supplier_name,cost_center_id,source_quote_id,document_number,purchase_date,status,approval_status,payment_status,paid_cents,rejection_reason,version,total_cents,received_total_cents,created_at")
        .eq("scope_key", scopeKey).order("purchase_date", { ascending: false }).limit(200),
      (supabaseAdmin as any).from("dbs_control_work_order_financials")
        .select("work_order_id,parts_cost_cents,status,updated_at")
        .eq("scope_key", scopeKey).order("updated_at", { ascending: false }).limit(500),
      (supabaseAdmin as any).from("dbs_control_suppliers").select("id,name,legal_name,trade_name,cnpj,phone,status,version").eq("scope_key",scopeKey).order("name").limit(500),
      (supabaseAdmin as any).from("dbs_control_measure_units").select("id,code,name,symbol,decimal_places,status,is_system,metadata,version").eq("scope_key",scopeKey).order("code").limit(100),
      (supabaseAdmin as any).from("dbs_control_unit_conversions").select("id,from_unit_id,to_unit_id,factor,status,version").eq("scope_key",scopeKey).limit(500),
      (supabaseAdmin as any).from("dbs_control_cost_centers").select("id,code,name,status").eq("scope_key",scopeKey).order("code").limit(500),
      (supabaseAdmin as any).from("dbs_control_gas_cylinders")
        .select("id,serial_number,refrigerant_type,employee_id,vehicle_label,total_charges,used_charges,remaining_charges,refill_count,status,tare_weight_kg,initial_gross_weight_kg,current_gross_weight_kg,updated_at")
        .eq("scope_key",scopeKey).order("serial_number").limit(500),
      (supabaseAdmin as any).from("dbs_control_car_stock")
        .select("id,employee_id,part_id,vehicle_label,quantity,unit_cost_cents,status,version,updated_at")
        .eq("scope_key",scopeKey).eq("status","active").order("updated_at",{ascending:false}).limit(1000),
      clientsQuery,
      (supabaseAdmin as any).from("dbs_control_operational_stocks").select("id,cost_center_id,name,status,created_at").eq("scope_key",scopeKey).order("created_at"),
      (supabaseAdmin as any).from("dbs_control_operational_stock_balances").select("id,stock_id,part_id,quantity,reserved_quantity,version").eq("scope_key",scopeKey).limit(5000),
      (supabaseAdmin as any).from("dbs_control_operational_stock_movements").select("id,part_id,movement_type,quantity,source_stock_id,destination_stock_id,work_order_id,purchase_id,reference,created_by,created_at").eq("scope_key",scopeKey).order("created_at",{ascending:false}).limit(500),
      (supabaseAdmin as any).from("dbs_control_operational_reservations").select("id,stock_id,work_order_id,part_id,quantity,purpose,status,unit_cost_cents,created_at").eq("scope_key",scopeKey).order("created_at",{ascending:false}).limit(500),
      scopedUserIds.length ? (supabaseAdmin as any).from("users").select("id,full_name,username").in("id",scopedUserIds) : Promise.resolve({data:[],error:null}),
    ]);
    for (const result of [parts, workOrders, reservations, purchases, workOrderFinancials, suppliers, measureUnits, unitConversions, costCenters, gasCylinders, carStock, clients, operationalStocks, operationalBalances, operationalMovements, operationalReservations, movementUsers]) {
      if (result.error) throw new Error("Falha ao carregar painel de estoque/vendas: " + result.error.message);
    }
    const [accessRows,pontoEmployees] = await Promise.all([
      scopedUserIds.length
        ? (supabaseAdmin as any).from("rh_employee_access").select("employee_id").in("user_id",scopedUserIds).eq("access_enabled",true)
        : Promise.resolve({data:[],error:null}),
      scopedUserIds.length
        ? (supabaseAdmin as any).from("rh_employees").select("id").in("ponto_portal_user_id",scopedUserIds).eq("dbs_control_access_enabled",true).eq("is_active",true)
        : Promise.resolve({data:[],error:null}),
    ]);
    if(accessRows.error) throw new Error("Falha ao carregar vínculos de técnicos: " + accessRows.error.message);
    if(pontoEmployees.error) throw new Error("Falha ao carregar vínculos Portal do Ponto: " + pontoEmployees.error.message);
    const employeeIds=[...new Set([
      ...(accessRows.data??[]).map((row:any)=>String(row.employee_id)),
      ...(pontoEmployees.data??[]).map((row:any)=>String(row.id)),
    ].filter(Boolean))];
    const employees=employeeIds.length
      ? await (supabaseAdmin as any).from("rh_employees").select("id,full_name,is_active,dbs_control_access_enabled").in("id",employeeIds).eq("is_active",true).order("full_name").limit(500)
      : { data: [], error: null };
    if(employees.error) throw new Error("Falha ao carregar técnicos ativos: " + employees.error.message);
    const purchaseIds = (purchases.data ?? []).map((purchase: any) => purchase.id).filter(Boolean);
    const purchaseItems = purchaseIds.length
      ? await (supabaseAdmin as any).from("dbs_control_purchase_items")
          .select("id,purchase_id,part_id,quantity,quantity_received,unit_cost_cents,total_cents,received_total_cents,line_no,purchase_unit_id,conversion_factor,base_quantity,cost_center_id,metadata")
          .in("purchase_id", purchaseIds).order("line_no")
      : { data: [], error: null };
    if (purchaseItems.error) throw new Error("Falha ao carregar itens das compras: " + purchaseItems.error.message);
    const purchaseItemRows = (purchaseItems.data ?? []).map((item: any) => ({
      ...item,
      purchase_quantity: Number(item.metadata?.purchase_quantity
        ?? (Number(item.quantity ?? 0) / Math.max(Number(item.conversion_factor ?? 1), 0.000001))),
      purchase_unit_cost_cents: Number(item.metadata?.purchase_unit_cost_cents
        ?? Math.round(Number(item.unit_cost_cents ?? 0) * Number(item.conversion_factor ?? 1))),
    }));
    const sourceQuoteIds = [...new Set((purchases.data ?? [])
      .map((purchase: any) => String(purchase.source_quote_id ?? ""))
      .filter(Boolean))];
    const sourceQuotes = sourceQuoteIds.length
      ? await (supabaseAdmin as any).from("dbs_control_quotes")
          .select("id,quote_number,status")
          .eq("scope_key", scopeKey).in("id", sourceQuoteIds)
      : { data: [], error: null };
    if (sourceQuotes.error) throw new Error("Falha ao carregar orçamentos de origem das compras: " + sourceQuotes.error.message);
    const inventoryMovements = await (supabaseAdmin as any).from("dbs_control_inventory_movements")
      .select("id,part_id,movement_type,quantity_delta,unit_cost_cents,balance_after,purchase_id,purchase_item_id,work_order_id,work_order_part_id,reversal_of_movement_id,cost_center_id,created_at,metadata")
      .eq("scope_key", scopeKey).order("created_at", { ascending: false }).limit(100);
    if (inventoryMovements.error) throw new Error("Falha ao carregar histórico de movimentações: " + inventoryMovements.error.message);
    const pricingPolicy = await (supabaseAdmin as any).from("dbs_control_inventory_pricing_policies")
      .select("pricing_method,rate_bps,version,updated_at,updated_by")
      .eq("scope_key", "dbs-control:global").maybeSingle();
    if (pricingPolicy.error) throw new Error("Falha ao carregar política de preço de revenda: " + pricingPolicy.error.message);
    return {
      parts: parts.data ?? [],
      workOrders: workOrders.data ?? [],
      reservations: reservations.data ?? [],
      purchases: purchases.data ?? [],
      purchaseItems: purchaseItemRows,
      sourceQuotes: sourceQuotes.data ?? [],
      canApprovePurchases: user.role_key === "SUPER_ADMIN" || user.role_key === "FINANCEIRO_OPERADOR",
      pricingPolicy: pricingPolicy.data ?? null,
      inventoryMovements: inventoryMovements.data ?? [],
      workOrderFinancials: workOrderFinancials.data ?? [],
      suppliers: suppliers.data ?? [],
      measureUnits: measureUnits.data ?? [],
      unitConversions: unitConversions.data ?? [],
      costCenters: costCenters.data ?? [],
      gasCylinders: gasCylinders.data ?? [],
      carStock: carStock.data ?? [],
      clients: clients.data ?? [],
      operationalStocks: operationalStocks.data ?? [],
      operationalBalances: operationalBalances.data ?? [],
      operationalMovements: operationalMovements.data ?? [],
      operationalReservations: operationalReservations.data ?? [],
      movementUsers: movementUsers.data ?? [],
      employees: employees.data ?? [],
    };
  });


export const createDbsSupplier = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { name: string; cnpj?: string; phone?: string }) => {
    const name=String(input?.name||"").trim();
    const cnpj=normalizeBrazilianTaxId(input?.cnpj);
    if(name.length<2||name.length>180) throw new Error("Informe o nome do fornecedor.");
    if(cnpj && ![11,14].includes(cnpj.length)) throw new Error("CNPJ/CPF do fornecedor inválido.");
    return {name,cnpj:cnpj||null,phone:String(input?.phone||"").trim().slice(0,40)||null};
  })
  .handler(async ({context,data}) => {
    const user=await requireDbsInventoryFinanceAdmin(context);
    const { scopeKey, companyId, ownerUserId } = getDbsInventoryFinanceScope(user);
    const saved=await (supabaseAdmin as any).from("dbs_control_suppliers").insert({
      company_id:user.company_id,scope_key:scopeKey,name:data.name,
      legal_name:data.name,cnpj:data.cnpj,phone:data.phone,status:"active",created_by:user.id,updated_by:user.id
    }).select("id,name,status").single();
    if(saved.error) {
      if (saved.error.code === "23505") {
        const constraint = String((saved.error as any).constraint ?? saved.error.message ?? "");
        if (constraint.includes("cnpj_scope_uidx")) {
          throw new Error("Já existe um fornecedor com este CNPJ/CPF neste cadastro.");
        }
        throw new Error("Já existe um fornecedor com este nome neste cadastro.");
      }
      throw new Error(saved.error.message);
    }
    return saved.data;
  });


export const createDbsCostCenter = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { code: string; name: string }) => {
    const code = String(input?.code ?? "").trim().toUpperCase();
    const name = String(input?.name ?? "").trim();
    if (!/^[A-Z0-9._-]{1,40}$/.test(code)) throw new Error("Informe um código válido para o centro de custo.");
    if (name.length < 2 || name.length > 180) throw new Error("Informe o nome do centro de custo.");
    return { code, name };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { scopeKey, companyId, ownerUserId } = getDbsInventoryFinanceScope(user);
    const saved = await (supabaseAdmin as any).from("dbs_control_cost_centers").upsert({
      company_id: user.company_id, scope_key: scopeKey, code: data.code, name: data.name,
      status: "active", created_by: user.id, updated_by: user.id, updated_at: new Date().toISOString(),
    }, { onConflict: "scope_key,normalized_code" }).select("id,code,name,status").single();
    if (saved.error) throw new Error(saved.error.message);
    return saved.data;
  });

export const saveDbsInventoryPricingPolicy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { pricingMethod: "markup" | "gross_margin"; rateBps: number; expectedVersion: number }) => {
    if (input?.pricingMethod !== "markup" && input?.pricingMethod !== "gross_margin") {
      throw new Error("Selecione uma regra válida para o preço de revenda.");
    }
    if (!Number.isSafeInteger(input?.rateBps) || input.rateBps <= 0 || input.rateBps > 99000) {
      throw new Error("Informe um percentual válido maior que zero.");
    }
    if (input.pricingMethod === "gross_margin" && input.rateBps >= 10000) {
      throw new Error("A margem bruta precisa ser menor que 100%.");
    }
    if (!Number.isSafeInteger(input?.expectedVersion) || input.expectedVersion < 0) {
      throw new Error("Versão da política inválida. Atualize a tela.");
    }
    return { pricingMethod: input.pricingMethod, rateBps: input.rateBps, expectedVersion: input.expectedVersion };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_save_inventory_pricing_policy", {
      p_actor_user_id: user.id,
      p_pricing_method: data.pricingMethod,
      p_rate_bps: data.rateBps,
      p_expected_version: data.expectedVersion,
    });
    if (error) throw new Error(error.message);
    return result;
  });

export const createDbsPartCatalog = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { sku: string; name: string; description?: string; supplierId: string; measureUnitId: string; purchaseMeasureUnitId?: string; costCents: number }) => {
    const sku = String(input?.sku ?? "").trim().toUpperCase();
    const name = String(input?.name ?? "").trim();
    const description = String(input?.description ?? "").trim().slice(0, 1000) || null;
    if (!sku || sku.length > 80 || name.length < 2 || name.length > 180) throw new Error("Informe SKU e nome válidos.");
    if (!Number.isSafeInteger(input?.costCents) || input.costCents < 0) throw new Error("Informe um custo de referência válido.");
    return {
      sku, name, description,
      supplierId: requireInventoryId(input.supplierId, "Fornecedor"),
      measureUnitId: requireInventoryId(input.measureUnitId, "Unidade de controle/consumo"),
      purchaseMeasureUnitId: input.purchaseMeasureUnitId ? requireInventoryId(input.purchaseMeasureUnitId, "Unidade de compra") : null,
      costCents: input.costCents,
    };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { scopeKey, companyId, ownerUserId } = getDbsInventoryFinanceScope(user);
    const admin = supabaseAdmin as any;
    const [supplier, unit, purchaseUnit, duplicate] = await Promise.all([
      admin.from("dbs_control_suppliers").select("id").eq("id", data.supplierId).eq("scope_key", scopeKey).eq("status", "active").maybeSingle(),
      admin.from("dbs_control_measure_units").select("id").eq("id", data.measureUnitId).eq("scope_key", scopeKey).eq("status", "active").maybeSingle(),
      data.purchaseMeasureUnitId ? admin.from("dbs_control_measure_units").select("id").eq("id",data.purchaseMeasureUnitId).eq("scope_key",scopeKey).eq("status","active").maybeSingle() : Promise.resolve({data:null,error:null}),
      admin.from("dbs_control_parts").select("id").eq("sku", data.sku).limit(1).maybeSingle(),
    ]);
    for (const result of [supplier, unit, purchaseUnit, duplicate]) if (result.error) throw new Error(result.error.message);
    if (!supplier.data) throw new Error("Fornecedor não encontrado ou inativo neste escopo.");
    if (!unit.data) throw new Error("Unidade-base não encontrada ou inativa neste escopo.");
    if (data.purchaseMeasureUnitId && !purchaseUnit.data) throw new Error("Unidade de compra não encontrada ou inativa neste escopo.");
    if (duplicate.data) throw new Error("Já existe uma peça cadastrada com este SKU.");
    const pricingPolicy = await admin.from("dbs_control_inventory_pricing_policies")
      .select("pricing_method,rate_bps").eq("scope_key","dbs-control:global").maybeSingle();
    if (pricingPolicy.error) throw new Error(pricingPolicy.error.message);
    const saleCents = calculateDbsPartSaleCents(data.costCents, pricingPolicy.data);
    const saved = await admin.from("dbs_control_parts").insert({
      sku: data.sku, name: data.name, description: data.description, supplier_id: data.supplierId,
      measure_unit_id: data.measureUnitId, purchase_measure_unit_id: data.purchaseMeasureUnitId, stock_quantity: 0, reserved_quantity: 0,
      cost_cents: data.costCents, sale_cents: saleCents, status: "ativo",
    }) .select("id,sku,name,description,stock_quantity,reserved_quantity,cost_cents,sale_cents,status,supplier_id,measure_unit_id,purchase_measure_unit_id,version").single();
    if (saved.error) throw new Error(saved.error.message);
    return saved.data;
  });

export const updateDbsPartCatalog = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { partId: string; expectedVersion: number; sku: string; name: string; description?: string; supplierId: string; measureUnitId: string; purchaseMeasureUnitId?: string; costCents: number }) => {
    const sku = String(input?.sku ?? "").trim().toUpperCase();
    const name = String(input?.name ?? "").trim();
    const description = String(input?.description ?? "").trim().slice(0, 1000) || null;
    if (!Number.isSafeInteger(input?.expectedVersion) || input.expectedVersion < 1) throw new Error("Versão da peça inválida. Atualize a tela e tente novamente.");
    if (!sku || sku.length > 80 || name.length < 2 || name.length > 180) throw new Error("Informe SKU e nome válidos.");
    if (!Number.isSafeInteger(input?.costCents) || input.costCents < 0) throw new Error("Informe um custo de referência válido.");
    return {
      partId: requireInventoryId(input.partId, "Peça"), expectedVersion: input.expectedVersion,
      sku, name, description,
      supplierId: requireInventoryId(input.supplierId, "Fornecedor"),
      measureUnitId: requireInventoryId(input.measureUnitId, "Unidade de controle/consumo"),
      purchaseMeasureUnitId: input.purchaseMeasureUnitId ? requireInventoryId(input.purchaseMeasureUnitId, "Unidade de compra") : null,
      costCents: input.costCents,
    };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { scopeKey, companyId, ownerUserId } = getDbsInventoryFinanceScope(user);
    const admin = supabaseAdmin as any;
    const [existing, supplier, unit, purchaseUnit, duplicate] = await Promise.all([
      admin.from("dbs_control_parts").select("id,version,stock_quantity,cost_cents").eq("id", data.partId).maybeSingle(),
      admin.from("dbs_control_suppliers").select("id").eq("id", data.supplierId).eq("scope_key", scopeKey).eq("status", "active").maybeSingle(),
      admin.from("dbs_control_measure_units").select("id").eq("id", data.measureUnitId).eq("scope_key", scopeKey).eq("status", "active").maybeSingle(),
      data.purchaseMeasureUnitId ? admin.from("dbs_control_measure_units").select("id").eq("id",data.purchaseMeasureUnitId).eq("scope_key",scopeKey).eq("status","active").maybeSingle() : Promise.resolve({data:null,error:null}),
      admin.from("dbs_control_parts").select("id").eq("sku", data.sku).neq("id", data.partId).limit(1).maybeSingle(),
    ]);
    for (const result of [existing, supplier, unit, purchaseUnit, duplicate]) if (result.error) throw new Error(result.error.message);
    if (!existing.data) throw new Error("Peça não encontrada.");
    if (Number(existing.data.version) !== data.expectedVersion) throw new Error("A peça foi alterada por outro usuário. Atualize a tela e tente novamente.");
    if (!supplier.data) throw new Error("Fornecedor não encontrado ou inativo neste escopo.");
    if (!unit.data) throw new Error("Unidade-base não encontrada ou inativa neste escopo.");
    if (data.purchaseMeasureUnitId && !purchaseUnit.data) throw new Error("Unidade de compra não encontrada ou inativa neste escopo.");
    if (duplicate.data) throw new Error("Já existe outra peça cadastrada com este SKU.");
    if (Number(existing.data.stock_quantity) > 0 && Number(existing.data.cost_cents ?? 0) !== data.costCents) {
      throw new Error("O custo médio de uma peça com saldo não pode ser alterado manualmente. Faça o ajuste por recebimento/estorno.");
    }
    const pricingPolicy = await admin.from("dbs_control_inventory_pricing_policies")
      .select("pricing_method,rate_bps").eq("scope_key","dbs-control:global").maybeSingle();
    if (pricingPolicy.error) throw new Error(pricingPolicy.error.message);
    const saleCents = calculateDbsPartSaleCents(data.costCents, pricingPolicy.data);
    const saved = await admin.from("dbs_control_parts").update({
      sku: data.sku, name: data.name, description: data.description,
      supplier_id: data.supplierId, measure_unit_id: data.measureUnitId, purchase_measure_unit_id: data.purchaseMeasureUnitId,
      cost_cents: data.costCents, sale_cents: saleCents,
      version: data.expectedVersion + 1, updated_at: new Date().toISOString(),
    }).eq("id", data.partId).eq("version", data.expectedVersion)
       .select("id,sku,name,description,stock_quantity,reserved_quantity,cost_cents,sale_cents,status,supplier_id,measure_unit_id,purchase_measure_unit_id,version").maybeSingle();
    if (saved.error) throw new Error(saved.error.message);
    if (!saved.data) throw new Error("A peça mudou durante a gravação. Atualize a tela e tente novamente.");
    return saved.data;
  });


type DbsMeasureDimension = "count" | "length" | "area" | "volume" | "mass";
type DbsInventoryMasterUpdateInput =
  | { entity: "supplier"; id: string; name: string; cnpj?: string; phone?: string }
  | { entity: "cost_center"; id: string; code: string; name: string }
  | { entity: "measure_unit"; id: string; code: string; name: string; symbol: string; decimalPlaces: number; dimension: DbsMeasureDimension }
  | { entity: "unit_conversion"; id: string; fromUnitId: string; toUnitId: string; factor: number };

export const updateDbsInventoryMasterData = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: DbsInventoryMasterUpdateInput) => {
    const id = requireInventoryId(input?.id, "Cadastro");
    if (input.entity === "supplier") {
      const name = String(input.name ?? "").trim();
      const cnpj = normalizeBrazilianTaxId(input.cnpj);
      if (name.length < 2 || name.length > 180) throw new Error("Informe o nome do fornecedor.");
      if (cnpj && ![11, 14].includes(cnpj.length)) throw new Error("CNPJ/CPF do fornecedor inválido.");
      return { entity: input.entity, id, name, cnpj: cnpj || null, phone: String(input.phone ?? "").trim().slice(0, 40) || null };
    }
    if (input.entity === "cost_center") {
      const code = String(input.code ?? "").trim().toUpperCase();
      const name = String(input.name ?? "").trim();
      if (!/^[A-Z0-9._-]{1,40}$/.test(code) || name.length < 2 || name.length > 180) {
        throw new Error("Informe código e nome válidos para o centro de custo.");
      }
      return { entity: input.entity, id, code, name };
    }
    if (input.entity === "measure_unit") {
      const code = String(input.code ?? "").trim().toUpperCase();
      const name = String(input.name ?? "").trim();
      const symbol = String(input.symbol ?? "").trim();
      const decimalPlaces = Number(input.decimalPlaces);
      const dimension = String(input.dimension ?? "count") as DbsMeasureDimension;
      const validDimensions: DbsMeasureDimension[] = ["count", "length", "area", "volume", "mass"];
      if (!/^[A-Z0-9_-]{1,12}$/.test(code) || name.length < 2 || name.length > 80 ||
          symbol.length < 1 || symbol.length > 12 || !Number.isInteger(decimalPlaces) || decimalPlaces < 0 || decimalPlaces > 4 ||
          !validDimensions.includes(dimension)) {
        throw new Error("Código, nome, símbolo, grandeza ou precisão da unidade inválidos.");
      }
      return { entity: input.entity, id, code, name, symbol, decimalPlaces, dimension };
    }
    if (input.entity === "unit_conversion") {
      const fromUnitId = requireInventoryId(input.fromUnitId, "Unidade de compra");
      const toUnitId = requireInventoryId(input.toUnitId, "Unidade-base");
      const factor = Number(input.factor);
      if (fromUnitId === toUnitId || !Number.isFinite(factor) || factor <= 0) {
        throw new Error("Informe unidades diferentes e fator de conversão positivo.");
      }
      return { entity: input.entity, id, fromUnitId, toUnitId, factor };
    }
    throw new Error("Tipo de cadastro não permitido.");
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { scopeKey, companyId, ownerUserId } = getDbsInventoryFinanceScope(user);
    const admin = supabaseAdmin as any;
    const now = new Date().toISOString();

    if (data.entity === "supplier") {
      const existing = await admin.from("dbs_control_suppliers").select("id,version")
        .eq("id", data.id).eq("scope_key", scopeKey).maybeSingle();
      if (existing.error) throw new Error(existing.error.message);
      if (!existing.data) throw new Error("Fornecedor não encontrado neste cadastro.");
      const saved = await admin.from("dbs_control_suppliers").update({
        name: data.name, legal_name: data.name, cnpj: data.cnpj, phone: data.phone,
        updated_by: user.id, updated_at: now, version: Number(existing.data.version ?? 1) + 1,
      }).eq("id", data.id).eq("scope_key", scopeKey)
        .select("id,name,cnpj,phone,status,version").maybeSingle();
      if (saved.error) {
        if (saved.error.code === "23505") throw new Error("Já existe fornecedor com este nome ou CNPJ/CPF.");
        throw new Error(saved.error.message);
      }
      if (!saved.data) throw new Error("O fornecedor foi alterado por outro usuário. Atualize a tela.");
      return saved.data;
    }

    if (data.entity === "cost_center") {
      const existing = await admin.from("dbs_control_cost_centers").select("id")
        .eq("id", data.id).eq("scope_key", scopeKey).maybeSingle();
      if (existing.error) throw new Error(existing.error.message);
      if (!existing.data) throw new Error("Centro de custo não encontrado neste cadastro.");
      const saved = await admin.from("dbs_control_cost_centers").update({
        code: data.code, name: data.name, updated_by: user.id, updated_at: now,
      }).eq("id", data.id).eq("scope_key", scopeKey)
        .select("id,code,name,status").maybeSingle();
      if (saved.error) {
        if (saved.error.code === "23505") throw new Error("Já existe centro de custo com este código.");
        throw new Error(saved.error.message);
      }
      if (!saved.data) throw new Error("Centro de custo não encontrado para atualização.");
      return saved.data;
    }

    if (data.entity === "measure_unit") {
      const existing = await admin.from("dbs_control_measure_units").select("id,is_system,version,metadata")
        .eq("id", data.id).eq("scope_key", scopeKey).maybeSingle();
      if (existing.error) throw new Error(existing.error.message);
      if (!existing.data) throw new Error("Unidade de medida não encontrada neste cadastro.");
      if (existing.data.is_system) throw new Error("Esta é uma unidade padrão do sistema e não pode ser alterada.");
      const relatedConversions = await admin.from("dbs_control_unit_conversions")
        .select("from_unit_id,to_unit_id")
        .eq("scope_key", scopeKey)
        .eq("status", "active")
        .limit(1000);
      if (relatedConversions.error) throw new Error("Não foi possível conferir conversões vinculadas à unidade: " + relatedConversions.error.message);
      const relatedUnitIds = [...new Set((relatedConversions.data ?? [])
        .filter((conversion: any) => String(conversion.from_unit_id) === data.id || String(conversion.to_unit_id) === data.id)
        .map((conversion: any) => String(conversion.from_unit_id) === data.id
          ? String(conversion.to_unit_id) : String(conversion.from_unit_id))
        .filter(Boolean))];
      if (relatedUnitIds.length) {
        const partners = await admin.from("dbs_control_measure_units")
          .select("id,metadata")
          .eq("scope_key", scopeKey)
          .in("id", relatedUnitIds);
        if (partners.error) throw new Error("Não foi possível validar as grandezas das conversões: " + partners.error.message);
        const incompatible = (partners.data ?? []).some((unit: any) =>
          String(unit.metadata?.dimension ?? "") !== data.dimension
        );
        if (incompatible) {
          throw new Error("Esta unidade possui conversões ativas de outra grandeza. Ajuste primeiro as conversões vinculadas antes de mudar sua classificação.");
        }
      }
      const previousMetadata = existing.data.metadata && typeof existing.data.metadata === "object" && !Array.isArray(existing.data.metadata)
        ? existing.data.metadata : {};
      const saved = await admin.from("dbs_control_measure_units").update({
        code: data.code, name: data.name, symbol: data.symbol, decimal_places: data.decimalPlaces,
        metadata: { ...previousMetadata, dimension: data.dimension },
        updated_by: user.id, updated_at: now, version: Number(existing.data.version ?? 1) + 1,
      }).eq("id", data.id).eq("scope_key", scopeKey).eq("version", Number(existing.data.version ?? 1))
        .select("id,code,name,symbol,decimal_places,status,is_system,metadata,version").maybeSingle();
      if (saved.error) {
        if (saved.error.code === "23505") throw new Error("Já existe unidade com este código.");
        throw new Error(saved.error.message);
      }
      if (!saved.data) throw new Error("A unidade foi alterada por outro usuário. Atualize a tela.");
      return saved.data;
    }

    const existing = await admin.from("dbs_control_unit_conversions").select("id,version")
      .eq("id", data.id).eq("scope_key", scopeKey).maybeSingle();
    if (existing.error) throw new Error(existing.error.message);
    if (!existing.data) throw new Error("Conversão não encontrada neste cadastro.");
    const units = await admin.from("dbs_control_measure_units").select("id,status,metadata")
      .eq("scope_key", scopeKey).in("id", [data.fromUnitId, data.toUnitId]);
    if (units.error) throw new Error(units.error.message);
    if ((units.data ?? []).length !== 2 || (units.data ?? []).some((unit: any) => unit.status !== "active")) {
      throw new Error("As duas unidades da conversão precisam estar ativas.");
    }
    const dimensions = (units.data ?? []).map((unit: any) => String(unit.metadata?.dimension ?? ""));
    if (dimensions.length !== 2 || dimensions.some((dimension: string) => !dimension) || dimensions[0] !== dimensions[1]) {
      throw new Error("Classifique as duas unidades na mesma grandeza antes de cadastrar a conversão. Não é possível misturar, por exemplo, quilo e litro.");
    }
    const saved = await admin.from("dbs_control_unit_conversions").update({
      from_unit_id: data.fromUnitId, to_unit_id: data.toUnitId, factor: data.factor,
      updated_by: user.id, updated_at: now, version: Number(existing.data.version ?? 1) + 1,
    }).eq("id", data.id).eq("scope_key", scopeKey)
      .select("id,from_unit_id,to_unit_id,factor,status,version").maybeSingle();
    if (saved.error) {
      if (saved.error.code === "23505") throw new Error("Já existe conversão cadastrada para esse par de unidades.");
      throw new Error(saved.error.message);
    }
    if (!saved.data) throw new Error("A conversão não foi encontrada para atualização.");
    return saved.data;
  });

type DbsInventoryRecordEntity = "part" | "supplier" | "cost_center" | "measure_unit" | "unit_conversion";
type DbsInventoryRecordAction = "archive" | "restore";

export const setDbsInventoryRecordStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { entity: DbsInventoryRecordEntity; id: string; action: DbsInventoryRecordAction }) => {
    const entities: DbsInventoryRecordEntity[] = ["part", "supplier", "cost_center", "measure_unit", "unit_conversion"];
    if (!input || !entities.includes(input.entity) || !["archive", "restore"].includes(input.action)) {
      throw new Error("Ação de cadastro inválida.");
    }
    return { entity: input.entity, id: requireInventoryId(input.id, "Cadastro"), action: input.action };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { scopeKey, companyId, ownerUserId } = getDbsInventoryFinanceScope(user);
    const admin = supabaseAdmin as any;
    const isPart = data.entity === "part";
    const table = data.entity === "part" ? "dbs_control_parts"
      : data.entity === "supplier" ? "dbs_control_suppliers"
      : data.entity === "cost_center" ? "dbs_control_cost_centers"
      : data.entity === "measure_unit" ? "dbs_control_measure_units"
      : "dbs_control_unit_conversions";
    let query = admin.from(table).select(
      data.entity === "part" ? "id,status,stock_quantity,reserved_quantity,version"
      : data.entity === "measure_unit" ? "id,status,is_system,version"
      : data.entity === "cost_center" ? "id,status"
      : "id,status,version"
    ).eq("id", data.id);
    if (!isPart) query = query.eq("scope_key", scopeKey);
    const current = await query.maybeSingle();
    if (current.error) throw new Error(current.error.message);
    if (!current.data) throw new Error("Cadastro não encontrado neste escopo.");
    if (data.entity === "measure_unit" && current.data.is_system) {
      throw new Error("Esta unidade padrão do sistema não pode ser arquivada.");
    }

    if (data.action === "archive" && data.entity === "part") {
      if (Number(current.data.stock_quantity ?? 0) > 0 || Number(current.data.reserved_quantity ?? 0) > 0) {
        throw new Error("Esta peça ainda possui saldo ou quantidade reservada no Estoque Central. Zere o saldo e libere as reservas antes de arquivar.");
      }
      const operationalBalance = await admin.from("dbs_control_operational_stock_balances").select("id")
        .eq("part_id", data.id).or("quantity.gt.0,reserved_quantity.gt.0").limit(1).maybeSingle();
      if (operationalBalance.error) throw new Error(operationalBalance.error.message);
      if (operationalBalance.data) {
        throw new Error("Esta peça ainda possui saldo ou reserva em um Estoque Operacional. Transfira ou consuma o saldo e libere as reservas antes de arquivar.");
      }
      const carStock = await admin.from("dbs_control_car_stock").select("id")
        .eq("part_id", data.id).eq("status", "active").gt("quantity", 0).limit(1).maybeSingle();
      if (carStock.error) throw new Error(carStock.error.message);
      if (carStock.data) throw new Error("Esta peça ainda está sob custódia de um técnico. Faça a devolução antes de arquivar.");
    }

    if (data.action === "archive" && data.entity === "supplier") {
      const linkedPart = await admin.from("dbs_control_parts").select("id")
        .eq("supplier_id", data.id).eq("status", "ativo").limit(1).maybeSingle();
      if (linkedPart.error) throw new Error(linkedPart.error.message);
      if (linkedPart.data) throw new Error("Reatribua o fornecedor nas peças ativas antes de arquivar este cadastro.");
    }

    if (data.action === "archive" && data.entity === "measure_unit") {
      const linkedBaseUnit = await admin.from("dbs_control_parts").select("id")
        .eq("measure_unit_id", data.id).eq("status", "ativo").limit(1).maybeSingle();
      if (linkedBaseUnit.error) throw new Error(linkedBaseUnit.error.message);
      if (linkedBaseUnit.data) throw new Error("Reatribua a unidade-base nas peças ativas antes de arquivar esta unidade.");
      const linkedPurchaseUnit = await admin.from("dbs_control_parts").select("id")
        .eq("purchase_measure_unit_id", data.id).eq("status", "ativo").limit(1).maybeSingle();
      if (linkedPurchaseUnit.error) throw new Error(linkedPurchaseUnit.error.message);
      if (linkedPurchaseUnit.data) throw new Error("Reatribua a unidade de compra nas peças ativas antes de arquivar esta unidade.");
    }

    if (data.action === "archive" && data.entity === "cost_center") {
      const activeOperationalStock = await admin.from("dbs_control_operational_stocks").select("id")
        .eq("cost_center_id", data.id).eq("status", "active").limit(1).maybeSingle();
      if (activeOperationalStock.error) throw new Error(activeOperationalStock.error.message);
      if (activeOperationalStock.data) {
        throw new Error("Este centro possui Estoque Operacional ativo. Arquive os estoques primeiro para preservar a operação e o histórico.");
      }
    }

    const status = data.entity === "part"
      ? (data.action === "archive" ? "inativo" : "ativo")
      : (data.action === "archive" ? "inactive" : "active");
    const update: Record<string, unknown> = { status };
    if (data.entity !== "part") {
      update.updated_at = new Date().toISOString();
      update.updated_by = user.id;
    } else {
      update.updated_at = new Date().toISOString();
      update.version = Number(current.data.version ?? 1) + 1;
    }
    if (["supplier", "measure_unit", "unit_conversion"].includes(data.entity)) {
      update.version = Number(current.data.version ?? 1) + 1;
    }
    let saveQuery = admin.from(table).update(update).eq("id", data.id);
    if (!isPart) saveQuery = saveQuery.eq("scope_key", scopeKey);
    if (data.entity === "part" || ["supplier", "measure_unit", "unit_conversion"].includes(data.entity)) {
      saveQuery = saveQuery.eq("version", Number(current.data.version ?? 1));
    }
    const saved = await saveQuery.select("id,status").maybeSingle();
    if (saved.error) throw new Error(saved.error.message);
    if (!saved.data) throw new Error("O cadastro mudou durante a operação. Atualize a tela e tente novamente.");
    return saved.data;
  });

export const deleteDbsInventoryRecord = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { entity: DbsInventoryRecordEntity; id: string }) => {
    const entities: DbsInventoryRecordEntity[] = ["part", "supplier", "cost_center", "measure_unit", "unit_conversion"];
    if (!input || !entities.includes(input.entity)) throw new Error("Tipo de cadastro inválido.");
    return { entity: input.entity, id: requireInventoryId(input.id, "Cadastro") };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { scopeKey, companyId, ownerUserId } = getDbsInventoryFinanceScope(user);
    const admin = supabaseAdmin as any;
    const table = data.entity === "part" ? "dbs_control_parts"
      : data.entity === "supplier" ? "dbs_control_suppliers"
      : data.entity === "cost_center" ? "dbs_control_cost_centers"
      : data.entity === "measure_unit" ? "dbs_control_measure_units"
      : "dbs_control_unit_conversions";
    let currentQuery = admin.from(table).select(data.entity === "measure_unit" ? "id,is_system" : "id").eq("id", data.id);
    if (data.entity !== "part") currentQuery = currentQuery.eq("scope_key", scopeKey);
    const current = await currentQuery.maybeSingle();
    if (current.error) throw new Error(current.error.message);
    if (!current.data) throw new Error("Cadastro não encontrado neste escopo.");
    if (data.entity === "measure_unit" && current.data.is_system) {
      throw new Error("Esta unidade padrão do sistema não pode ser excluída.");
    }

    const referenceChecks: Array<{ table: string; column: string; label: string }> = [];
    if (data.entity === "part") {
      const stock = await admin.from("dbs_control_parts").select("stock_quantity,reserved_quantity")
        .eq("id", data.id).maybeSingle();
      if (stock.error) throw new Error(stock.error.message);
      if (Number(stock.data?.stock_quantity ?? 0) > 0 || Number(stock.data?.reserved_quantity ?? 0) > 0) {
        throw new Error("Esta peça possui saldo ou reservas. Arquive após regularizar o estoque; o histórico não será apagado.");
      }
      referenceChecks.push(
        { table: "dbs_control_purchase_items", column: "part_id", label: "compras" },
        { table: "dbs_control_purchase_receipt_items", column: "part_id", label: "recebimentos" },
        { table: "dbs_control_inventory_movements", column: "part_id", label: "movimentações de estoque" },
        { table: "dbs_control_work_order_parts", column: "part_id", label: "itens de OS" },
        { table: "dbs_control_work_order_reservations", column: "part_id", label: "reservas de OS" },
        { table: "dbs_control_operational_stock_balances", column: "part_id", label: "saldos de estoques operacionais" },
        { table: "dbs_control_operational_stock_movements", column: "part_id", label: "histórico operacional" },
        { table: "dbs_control_operational_reservations", column: "part_id", label: "reservas operacionais" },
        { table: "dbs_control_car_stock", column: "part_id", label: "estoque de técnicos" },
      );
    } else if (data.entity === "supplier") {
      referenceChecks.push(
        { table: "dbs_control_parts", column: "supplier_id", label: "peças cadastradas" },
        { table: "dbs_control_purchases", column: "supplier_id", label: "compras registradas" },
      );
    } else if (data.entity === "measure_unit") {
      referenceChecks.push(
        { table: "dbs_control_parts", column: "measure_unit_id", label: "unidades-base de peças" },
        { table: "dbs_control_parts", column: "purchase_measure_unit_id", label: "unidades de compra de peças" },
        { table: "dbs_control_purchase_items", column: "purchase_unit_id", label: "itens de compras" },
        { table: "dbs_control_unit_conversions", column: "from_unit_id", label: "conversões de origem" },
        { table: "dbs_control_unit_conversions", column: "to_unit_id", label: "conversões de destino" },
      );
    } else if (data.entity === "cost_center") {
      for (const tableName of [
        "dbs_control_purchases", "dbs_control_purchase_items", "dbs_control_purchase_receipts",
        "dbs_control_purchase_receipt_items", "dbs_control_inventory_movements", "dbs_control_quotes",
        "dbs_control_work_orders", "dbs_control_work_order_parts", "dbs_control_work_order_reservations",
        "dbs_control_reservation_consumptions", "dbs_control_operational_stocks",
        "dbs_control_car_stock", "dbs_control_car_stock_consumptions",
        "dbs_control_gas_usage", "treasury_ledger_entries", "treasury_ledger_lines",
      ]) referenceChecks.push({ table: tableName, column: "cost_center_id", label: "registros financeiros e operacionais" });
    }

    for (const check of referenceChecks) {
      const result = await admin.from(check.table).select("id", { count: "exact", head: true }).eq(check.column, data.id);
      if (result.error) {
        throw new Error("Não foi possível verificar o histórico de " + check.label + ". Por segurança, a exclusão foi bloqueada; use Arquivar.");
      }
      if (Number(result.count ?? 0) > 0) {
        throw new Error("Não é possível excluir: este cadastro está vinculado a " + check.label + ". Use Arquivar para preservar o histórico.");
      }
    }

    let deleteQuery = admin.from(table).delete().eq("id", data.id);
    if (data.entity !== "part") deleteQuery = deleteQuery.eq("scope_key", scopeKey);
    const deleted = await deleteQuery.select("id").maybeSingle();
    if (deleted.error) {
      if (deleted.error.code === "23503") throw new Error("Este cadastro possui vínculos históricos. Use Arquivar para preservar compras, OS e estoque.");
      throw new Error(deleted.error.message);
    }
    if (!deleted.data) throw new Error("O cadastro não foi excluído. Atualize a tela e tente novamente.");
    return { ok: true, deletedId: deleted.data.id };
  });

export const transferDbsStockToTechnician = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { employeeId: string; partId: string; quantity: number; vehicleLabel?: string; idempotencyKey: string }) => {
    if (!Number.isFinite(input?.quantity) || input.quantity <= 0) throw new Error("Informe uma quantidade de transferência maior que zero.");
    if (!input?.idempotencyKey || input.idempotencyKey.trim().length < 8) throw new Error("Chave de segurança da transferência inválida.");
    return {
      employeeId: requireInventoryId(input.employeeId, "Técnico"),
      partId: requireInventoryId(input.partId, "Peça"), quantity: input.quantity,
      vehicleLabel: String(input.vehicleLabel ?? "").trim().slice(0, 120) || "Veículo do colaborador",
      idempotencyKey: input.idempotencyKey.trim().slice(0, 240),
    };
  })
  .handler(async ({ context, data }) => {
    await requireDbsInventoryAdmin(context);
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_transfer_to_car_stock", {
      p_employee_id: data.employeeId, p_part_id: data.partId, p_quantity: data.quantity,
      p_vehicle_label: data.vehicleLabel, p_idempotency_key: data.idempotencyKey,
    });
    if (error) throw new Error(error.message);
    return result;
  });

export const createDbsMeasureUnit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { code:string; name:string; symbol?:string; decimalPlaces?:number; dimension?: DbsMeasureDimension }) => {
    const code=String(input?.code||"").trim().toUpperCase();
    const name=String(input?.name||"").trim();
    const decimals=Number(input?.decimalPlaces??3);
    const dimension=String(input?.dimension??"count") as DbsMeasureDimension;
    const validDimensions: DbsMeasureDimension[] = ["count", "length", "area", "volume", "mass"];
    if(!/^[A-Z0-9_-]{1,12}$/.test(code)||name.length<2||name.length>80||!Number.isInteger(decimals)||decimals<0||decimals>4||!validDimensions.includes(dimension))
      throw new Error("Código, nome, grandeza ou precisão da unidade inválidos.");
    return {code,name,symbol:String(input?.symbol||code).trim().slice(0,12)||code,decimalPlaces:decimals,dimension};
  })
  .handler(async ({context,data}) => {
    const user=await requireDbsInventoryFinanceAdmin(context);
    const { scopeKey, companyId, ownerUserId } = getDbsInventoryFinanceScope(user);
    const saved=await (supabaseAdmin as any).from("dbs_control_measure_units").insert({
      company_id:user.company_id,scope_key:scopeKey,code:data.code,
      name:data.name,symbol:data.symbol,decimal_places:data.decimalPlaces,status:"active",is_system:false,
      metadata:{dimension:data.dimension,standard:false},
      created_by:user.id,updated_by:user.id
    }).select("id,code,name,symbol,status").single();
    if(saved.error) {
      if (saved.error.code === "23505") throw new Error("Já existe uma unidade com este código neste cadastro.");
      throw new Error(saved.error.message);
    }
    return saved.data;
  });

export const ensureDbsStandardMeasureUnits = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { scopeKey } = getDbsInventoryFinanceScope(user);
    const standardUnits = [
      { code: "UN", name: "Unidade", symbol: "un", decimal_places: 0, metadata: { dimension: "count", standard: true } },
      { code: "M", name: "Metro", symbol: "m", decimal_places: 3, metadata: { dimension: "length", standard: true } },
      { code: "CM", name: "Centímetro", symbol: "cm", decimal_places: 2, metadata: { dimension: "length", standard: true } },
      { code: "MM", name: "Milímetro", symbol: "mm", decimal_places: 1, metadata: { dimension: "length", standard: true } },
      { code: "M2", name: "Metro quadrado", symbol: "m²", decimal_places: 3, metadata: { dimension: "area", standard: true } },
      { code: "CM2", name: "Centímetro quadrado", symbol: "cm²", decimal_places: 2, metadata: { dimension: "area", standard: true } },
      { code: "M3", name: "Metro cúbico", symbol: "m³", decimal_places: 3, metadata: { dimension: "volume", standard: true } },
      { code: "L", name: "Litro", symbol: "L", decimal_places: 3, metadata: { dimension: "volume", standard: true } },
      { code: "ML", name: "Mililitro", symbol: "mL", decimal_places: 0, metadata: { dimension: "volume", standard: true } },
      { code: "G", name: "Grama", symbol: "g", decimal_places: 2, metadata: { dimension: "mass", standard: true } },
      { code: "KG", name: "Quilograma", symbol: "kg", decimal_places: 3, metadata: { dimension: "mass", standard: true } },
      { code: "LB", name: "Libra", symbol: "lb", decimal_places: 3, metadata: { dimension: "mass", standard: true } },
      { code: "T", name: "Tonelada", symbol: "t", decimal_places: 3, metadata: { dimension: "mass", standard: true } },
      { code: "CX", name: "Caixa", symbol: "cx", decimal_places: 0, metadata: { dimension: "count", standard: true } },
      { code: "PCT", name: "Pacote", symbol: "pct", decimal_places: 0, metadata: { dimension: "count", standard: true } },
      { code: "RL", name: "Rolo", symbol: "rl", decimal_places: 0, metadata: { dimension: "count", standard: true } },
      { code: "PAR", name: "Par", symbol: "par", decimal_places: 0, metadata: { dimension: "count", standard: true } },
      { code: "KIT", name: "Kit", symbol: "kit", decimal_places: 0, metadata: { dimension: "count", standard: true } },
    ].map((unit) => ({
      company_id: user.company_id,
      scope_key: scopeKey,
      ...unit,
      status: "active",
      is_system: true,
      created_by: user.id,
      updated_by: user.id,
    }));

    const { data, error } = await (supabaseAdmin as any)
      .from("dbs_control_measure_units")
      .upsert(standardUnits, { onConflict: "scope_key,normalized_code", ignoreDuplicates: true })
      .select("id,code,name,symbol");

    if (error) throw new Error("Não foi possível disponibilizar as unidades padrão: " + error.message);

    const { data: availableUnits, error: readError } = await (supabaseAdmin as any)
      .from("dbs_control_measure_units")
      .select("id,code,metadata")
      .eq("scope_key", scopeKey)
      .in("code", standardUnits.map((unit) => unit.code));
    if (readError) throw new Error("Unidades padrão foram adicionadas, mas não foi possível conferir os fatores de conversão: " + readError.message);

    const byCode = new Map<string, any>((availableUnits ?? []).map((unit: any) => [String(unit.code), unit] as const));
    const standardConversions: Array<[string, string, number, string]> = [
      ["M", "CM", 100, "Comprimento"],
      ["M", "MM", 1000, "Comprimento"],
      ["M2", "CM2", 10000, "Área"],
      ["M3", "L", 1000, "Volume"],
      ["L", "ML", 1000, "Volume"],
      ["KG", "G", 1000, "Massa"],
      ["LB", "G", 453.59237, "Massa"],
      ["LB", "KG", 0.45359237, "Massa"],
      ["T", "KG", 1000, "Massa"],
    ];
    const conversionRows = standardConversions.flatMap(([fromCode, toCode, factor, label]) => {
      const from = byCode.get(fromCode);
      const to = byCode.get(toCode);
      const fromDimension = String(from?.metadata?.dimension ?? "");
      const toDimension = String(to?.metadata?.dimension ?? "");
      if (!from?.id || !to?.id || !fromDimension || fromDimension !== toDimension) return [];
      return [
        {
          company_id: user.company_id,
          scope_key: scopeKey,
          from_unit_id: from.id,
          to_unit_id: to.id,
          factor,
          status: "active",
          notes: "Conversão métrica padrão · " + label,
          metadata: { standard: true },
        },
        {
          company_id: user.company_id,
          scope_key: scopeKey,
          from_unit_id: to.id,
          to_unit_id: from.id,
          factor: 1 / factor,
          status: "active",
          notes: "Conversão métrica padrão inversa · " + label,
          metadata: { standard: true },
        },
      ];
    });
    let conversionCount = 0;
    if (conversionRows.length) {
      const { data: savedConversions, error: conversionError } = await (supabaseAdmin as any)
        .from("dbs_control_unit_conversions")
        .upsert(conversionRows, { onConflict: "scope_key,from_unit_id,to_unit_id", ignoreDuplicates: true })
        .select("id");
      if (conversionError) throw new Error("Unidades adicionadas, mas não foi possível disponibilizar as conversões padrão: " + conversionError.message);
      conversionCount = (savedConversions ?? []).length;
    }
    return {
      inserted_count: (data ?? []).length,
      conversions_inserted_count: conversionCount,
      units: data ?? [],
    };
  });

export const createDbsUnitConversion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { fromUnitId:string; toUnitId:string; factor:number }) => {
    if(!input?.fromUnitId||!input?.toUnitId||input.fromUnitId===input.toUnitId||!Number.isFinite(input.factor)||input.factor<=0)
      throw new Error("Informe unidades diferentes e fator de conversão positivo.");
    return {fromUnitId:requireInventoryId(input.fromUnitId,"Unidade de compra"),toUnitId:requireInventoryId(input.toUnitId,"Unidade-base"),factor:input.factor};
  })
  .handler(async ({context,data}) => {
    const user=await requireDbsInventoryFinanceAdmin(context);
    const { scopeKey } = getDbsInventoryFinanceScope(user);
    const units = await (supabaseAdmin as any).from("dbs_control_measure_units")
      .select("id,status,metadata").eq("scope_key",scopeKey).in("id",[data.fromUnitId,data.toUnitId]);
    if(units.error) throw new Error(units.error.message);
    if((units.data??[]).length!==2 || (units.data??[]).some((unit:any)=>unit.status!=="active")) {
      throw new Error("As duas unidades precisam estar ativas no mesmo cadastro.");
    }
    const dimensions=(units.data??[]).map((unit:any)=>String(unit.metadata?.dimension??""));
    if(dimensions.length!==2 || dimensions.some((dimension:string)=>!dimension) || dimensions[0]!==dimensions[1]) {
      throw new Error("Classifique as duas unidades na mesma grandeza antes de cadastrar a conversão. Não é possível misturar, por exemplo, quilo e litro.");
    }
    const saved=await (supabaseAdmin as any).from("dbs_control_unit_conversions").upsert({
      company_id:user.company_id,scope_key:scopeKey,from_unit_id:data.fromUnitId,to_unit_id:data.toUnitId,
      factor:data.factor,status:"active",notes:"Conversão cadastrada pela tela de suprimentos"
    },{onConflict:"scope_key,from_unit_id,to_unit_id"}).select("id,from_unit_id,to_unit_id,factor,status").single();
    if(saved.error) throw new Error(saved.error.message);
    return saved.data;
  });

export const setDbsWorkOrderCostCenter = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input:{workOrderId:string;costCenterId:string})=>{
    return {workOrderId:requireInventoryId(input.workOrderId,"OS"),costCenterId:requireInventoryId(input.costCenterId,"Centro de custo")};
  })
  .handler(async ({context,data})=>{
    const user=await requireDbsInventoryAdmin(context);
    const scopeKey=user.company_id?"company:"+user.company_id:"user:"+user.id;
    const center=await (supabaseAdmin as any).from("dbs_control_cost_centers").select("id").eq("id",data.costCenterId).eq("scope_key",scopeKey).eq("status","active").maybeSingle();
    if(center.error) throw new Error(center.error.message);
    if(!center.data) throw new Error("Centro de custo não encontrado ou inativo.");
    const workOrderScope=await (supabaseAdmin as any).rpc("dbs_control_inventory_scope_for_work_order",{
      p_work_order_id:data.workOrderId
    });
    if(workOrderScope.error) throw new Error(workOrderScope.error.message);
    const resolvedScope=Array.isArray(workOrderScope.data)?workOrderScope.data[0]:workOrderScope.data;
    if(!resolvedScope||String(resolvedScope.scope_key||"")!==scopeKey){
      throw new Error("OS não pertence ao escopo administrativo atual.");
    }
    const updated=await (supabaseAdmin as any).from("dbs_control_work_orders")
      .update({cost_center_id:data.costCenterId,updated_at:new Date().toISOString()})
      .eq("id",data.workOrderId)
      .select("id,cost_center_id").maybeSingle();
    if(updated.error) throw new Error(updated.error.message);
    if(!updated.data) throw new Error("OS não encontrada para esta operação.");
    return updated.data;
  });

export const getDbsControlCatalogMasterData = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({context})=>{
    const user=await requireDbsInventoryAdmin(context);
    const scopeKey=user.company_id?"company:"+user.company_id:"user:"+user.id;
    const [suppliers,measureUnits,unitConversions,costCenters]=await Promise.all([
      (supabaseAdmin as any).from("dbs_control_suppliers").select("id,name,status").eq("scope_key",scopeKey).eq("status","active").order("name"),
      (supabaseAdmin as any).from("dbs_control_measure_units").select("id,code,name,symbol,metadata,status").eq("scope_key",scopeKey).eq("status","active").order("code"),
      (supabaseAdmin as any).from("dbs_control_unit_conversions").select("id,from_unit_id,to_unit_id,factor,status").eq("scope_key",scopeKey).eq("status","active"),
      (supabaseAdmin as any).from("dbs_control_cost_centers").select("id,code,name,status").eq("scope_key",scopeKey).eq("status","active").order("code")
    ]);
    for(const result of [suppliers,measureUnits,unitConversions,costCenters]) if(result.error) throw new Error(result.error.message);
    return {suppliers:suppliers.data??[],measureUnits:measureUnits.data??[],unitConversions:unitConversions.data??[],costCenters:costCenters.data??[]};
  });


export const getDbsQuotePurchaseItems = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input:{quoteId:string})=>{
    const quoteId=String(input?.quoteId??"").trim();
    if(!quoteId||quoteId.length>120) throw new Error("Identificador do orçamento inválido.");
    if(!isDbsControlUuid(quoteId)&&!/^ORC-[A-Z0-9_-]+$/i.test(quoteId)) throw new Error("Identificador legado do orçamento inválido.");
    return {quoteId};
  })
  .handler(async ({context,data})=>{
    const user=await requireDbsInventoryFinanceAdmin(context);
    const { scopeKey, companyId, ownerUserId } = getDbsInventoryFinanceScope(user);
    const admin=supabaseAdmin as any;
    let quoteQuery=admin.from("dbs_control_quotes")
      .select("id,quote_number,status,scope_key,cost_center_id,source_quote_id")
      .eq("scope_key",scopeKey);
    quoteQuery=isDbsControlUuid(data.quoteId)?quoteQuery.eq("id",data.quoteId):quoteQuery.eq("source_quote_id",data.quoteId);
    let quote=await quoteQuery.maybeSingle();
    if(quote.error) throw new Error(quote.error.message);
    if(!quote.data&&!isDbsControlUuid(data.quoteId)){
      quote=await admin.from("dbs_control_quotes")
        .select("id,quote_number,status,scope_key,cost_center_id,source_quote_id")
        .eq("scope_key",scopeKey).eq("quote_number",data.quoteId).maybeSingle();
      if(quote.error) throw new Error(quote.error.message);
    }
    if(!quote.data) throw new Error("Orçamento relacional não encontrado neste escopo.");
    const items=await admin.from("dbs_control_quote_items")
      .select("id,part_id,item_type,description,measure_unit,quantity,unit_sale_cents")
      .eq("quote_id",quote.data.id).eq("item_type","catalog").not("part_id","is",null).order("created_at");
    if(items.error) throw new Error(items.error.message);
    return {quote:quote.data,items:items.data??[]};
  });

export const createDbsOperationalStock = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input:{costCenterId:string;name:string})=>{
    const name=String(input?.name??"").trim();
    if(name.length<2||name.length>160) throw new Error("Informe o nome do estoque operacional.");
    return {costCenterId:requireInventoryId(input.costCenterId,"Centro de custo"),name};
  })
  .handler(async ({context,data})=>{
    const user=await requireDbsInventoryAdmin(context);
    const scopeKey=user.company_id?"company:"+user.company_id:"user:"+user.id;
    const admin=supabaseAdmin as any;
    const center=await admin.from("dbs_control_cost_centers").select("id,code,name").eq("id",data.costCenterId).eq("scope_key",scopeKey).eq("status","active").maybeSingle();
    if(center.error) throw new Error(center.error.message);
    if(!center.data) throw new Error("Centro de custo não encontrado ou inativo.");
    const saved=await admin.from("dbs_control_operational_stocks").insert({
      company_id:user.company_id,scope_key:scopeKey,cost_center_id:data.costCenterId,name:data.name,
      status:"active",created_by:user.id,updated_by:user.id
    }).select("id,cost_center_id,name,status").single();
    if(saved.error){if(saved.error.code==="23505") throw new Error("Já existe um estoque com este nome neste centro de custo.");throw new Error(saved.error.message);}
    return saved.data;
  });

export const transferDbsOperationalStock = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input:{partId:string;quantity:number;sourceStockId?:string|null;destinationStockId?:string|null;idempotencyKey:string;reference?:string})=>{
    if(!Number.isFinite(input?.quantity)||input.quantity<=0||!input?.idempotencyKey||input.idempotencyKey.trim().length<8||
      (!input.sourceStockId&&!input.destinationStockId)||input.sourceStockId===input.destinationStockId)
      throw new Error("Informe peça, quantidade, origem/destino diferentes e chave de segurança.");
    return {partId:requireInventoryId(input.partId,"Peça"),quantity:input.quantity,
      sourceStockId:input.sourceStockId?requireInventoryId(input.sourceStockId,"Estoque de origem"):null,
      destinationStockId:input.destinationStockId?requireInventoryId(input.destinationStockId,"Estoque de destino"):null,
      idempotencyKey:input.idempotencyKey.trim(),reference:String(input.reference??"").trim().slice(0,180)||null};
  })
  .handler(async ({context,data})=>{
    const user=await requireDbsInventoryAdmin(context);
    const {data:result,error}=await (supabaseAdmin as any).rpc("dbs_control_operational_stock_transfer",{
      p_actor_user_id:user.id,p_part_id:data.partId,p_quantity:data.quantity,
      p_source_stock_id:data.sourceStockId,p_destination_stock_id:data.destinationStockId,
      p_idempotency_key:data.idempotencyKey,p_reference:data.reference
    });
    if(error) throw new Error(error.message);
    return result;
  });

export const reserveDbsOperationalStockForWorkOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input:{workOrderId:string;costCenterId:string;stockId:string;partId:string;quantity:number;purpose:"TROCA_PECA"|"ATIVO_EQUIPAMENTO";idempotencyKey:string})=>{
    if(!Number.isFinite(input?.quantity)||input.quantity<=0||!input?.idempotencyKey||input.idempotencyKey.trim().length<8||
      !["TROCA_PECA","ATIVO_EQUIPAMENTO"].includes(input.purpose)) throw new Error("Dados da reserva operacional inválidos.");
    return {workOrderId:requireInventoryId(input.workOrderId,"OS"),costCenterId:requireInventoryId(input.costCenterId,"Centro de custo"),stockId:requireInventoryId(input.stockId,"Estoque operacional"),
      partId:requireInventoryId(input.partId,"Peça"),quantity:input.quantity,purpose:input.purpose,idempotencyKey:input.idempotencyKey.trim()};
  })
  .handler(async ({context,data})=>{
    const user=await requireDbsInventoryAdmin(context);
    const {data:result,error}=await (supabaseAdmin as any).rpc("dbs_control_operational_stock_reserve",{
      p_actor_user_id:user.id,p_work_order_id:data.workOrderId,p_cost_center_id:data.costCenterId,p_stock_id:data.stockId,
      p_part_id:data.partId,p_quantity:data.quantity,p_purpose:data.purpose,p_idempotency_key:data.idempotencyKey
    });
    if(error) throw new Error(error.message);
    return result;
  });

export const releaseDbsOperationalStockReservation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input:{reservationId:string;idempotencyKey:string})=>{
    if(!input?.idempotencyKey||input.idempotencyKey.trim().length<8) throw new Error("Chave de liberação inválida.");
    return {reservationId:requireInventoryId(input.reservationId,"Reserva"),idempotencyKey:input.idempotencyKey.trim()};
  })
  .handler(async ({context,data})=>{
    const user=await requireDbsInventoryAdmin(context);
    const {data:result,error}=await (supabaseAdmin as any).rpc("dbs_control_operational_stock_release_reservation",{
      p_actor_user_id:user.id,p_reservation_id:data.reservationId,p_idempotency_key:data.idempotencyKey
    });
    if(error) throw new Error(error.message);
    return result;
  });


export const setDbsOperationalStockStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input:{stockId:string;status:"active"|"inactive"})=>{
    if(!["active","inactive"].includes(input?.status)) throw new Error("Status do estoque operacional inválido.");
    return {stockId:requireInventoryId(input.stockId,"Estoque operacional"),status:input.status};
  })
  .handler(async ({context,data})=>{
    const user=await requireDbsInventoryAdmin(context);
    const scopeKey=user.company_id?"company:"+user.company_id:"user:"+user.id;
    const {data:saved,error}=await (supabaseAdmin as any).from("dbs_control_operational_stocks")
      .update({status:data.status,updated_by:user.id,updated_at:new Date().toISOString()})
      .eq("id",data.stockId).eq("scope_key",scopeKey)
      .select("id,cost_center_id,name,status").maybeSingle();
    if(error) throw new Error(error.message);
    if(!saved) throw new Error("Estoque operacional não encontrado neste escopo.");
    return saved;
  });

export const saveDbsControlSiteMapCoordinates = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: {
    coordinates: Array<{ siteId: string; address: string; latitude: number; longitude: number }>;
  }) => {
    if (!Array.isArray(input?.coordinates) || input.coordinates.length < 1 || input.coordinates.length > 100) {
      throw new Error("Envie entre 1 e 100 localizações válidas para salvar no mapa.");
    }
    const seen = new Set<string>();
    const coordinates = input.coordinates.map((item) => {
      const siteId = String(item?.siteId ?? "").trim();
      const address = String(item?.address ?? "").trim().slice(0, 700);
      const latitude = Number(item?.latitude);
      const longitude = Number(item?.longitude);
      if (!DBS_CONTROL_UUID_RE.test(siteId) || !address
        || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
        || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        throw new Error("Uma das coordenadas ou referências de local é inválida.");
      }
      if (seen.has(siteId)) throw new Error("O lote contém um local duplicado.");
      seen.add(siteId);
      return { siteId, address, latitude, longitude };
    });
    return { coordinates };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsControlUser(context);
    
    if (!isDbsControlAdminRole(user.role_key)) {
      throw new Error("Somente a administração pode atualizar coordenadas dos locais.");
    }

    const ids = data.coordinates.map((item) => item.siteId);
    const current = await supabaseAdmin.from("dbs_control_sites")
      .select("id,address_json,updated_at")
      .in("id", ids);
    if (current.error) throw new Error(current.error.message);

    const normalizeAddress = (value: unknown) => String(value ?? "")
      .trim()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .toLocaleLowerCase("pt-BR");
    const addressFromJson = (value: any) => {
      if (typeof value === "string") return value.trim();
      if (!value || typeof value !== "object" || Array.isArray(value)) return "";
      return String(value.texto || value.endereco || value.address || [
        value.logradouro, value.numero, value.complemento, value.bairro, value.cidade, value.uf, value.cep,
      ].filter(Boolean).join(", ")).trim();
    };
    const byId = new Map((current.data ?? []).map((row: any) => [String(row.id), row]));
    const queue = data.coordinates.slice();
    let saved = 0;
    let skipped = 0;
    const workers = Array.from({ length: 8 }, async () => {
      while (queue.length) {
        const item = queue.shift();
        if (!item) return;
        const row: any = byId.get(item.siteId);
        if (!row || normalizeAddress(addressFromJson(row.address_json)) !== normalizeAddress(item.address)) {
          skipped += 1;
          continue;
        }
        let update = supabaseAdmin.from("dbs_control_sites").update({
          map_latitude: item.latitude,
          map_longitude: item.longitude,
          map_geocoded_at: new Date().toISOString(),
          map_geocode_provider: "Photon/OpenStreetMap",
          map_geocode_status: "resolved",
        }).eq("id", item.siteId);
        if (row.updated_at) update = update.eq("updated_at", row.updated_at);
        const result = await update.select("id").maybeSingle();
        if (result.error) {
          const message = String(result.error.message ?? "");
          const missingCoordinatesSchema =
            /map_(?:latitude|longitude|geocoded_at|geocode_provider|geocode_status)/i.test(message)
            && /(column|schema cache|does not exist|could not find|not found)/i.test(message);
          if (missingCoordinatesSchema) {
            throw new Error("O mapa pode ser consultado com coordenadas aproximadas, mas o cache ainda não foi habilitado no banco oficial. Nenhuma coordenada foi gravada.");
          }
          throw new Error(result.error.message);
        }
        if (result.data) saved += 1;
        else skipped += 1;
      }
    });
    await Promise.all(workers);
    if (saved) invalidateDbsControlHydrationCache();
    return { saved, skipped };
  });



export const geocodeDbsControlSiteAddress = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { address: string }) => {
    const address = String(input?.address ?? "").replace(/\s+/g, " ").trim().slice(0, 700);
    if (address.length < 5) throw new Error("Informe o endereço cadastrado para posicionar a filial.");
    return { address };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsControlUser(context);
    
    if (!isDbsControlAdminRole(user.role_key)) {
      throw new Error("A geocodificação do mapa é restrita à administração.");
    }

    const normalize = (value: string) => value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .replace(/\s*,\s*/g, ", ")
      .replace(/,{2,}/g, ",")
      .trim();
    const base = normalize(data.address).replace(/,?\s*(Brasil|Brazil)$/i, "").trim();
    if (base.length < 5) return { ok: false, code: "invalid_query", message: "O endereço cadastrado está incompleto para a consulta; nenhum dado foi alterado." };

    const pieces = base.split(",").map((part) => part.trim()).filter(Boolean);
    const simplified = pieces
      .filter((part, index) => index !== 2 && !/^\d{5}-?\d{3}$/.test(part))
      .slice(0, 7)
      .join(", ");
    const queries = Array.from(new Set([base + ", Brasil", (simplified || base) + ", Brasil"]));

    let payload: any = null;
    let lastStatus = 0;
    for (let attempt = 0; attempt < queries.length; attempt += 1) {
      const url = new URL("https://photon.komoot.io/api/");
      url.searchParams.set("q", queries[attempt]);
      url.searchParams.set("limit", "1");
      if (attempt === 0) url.searchParams.set("lang", "pt");

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      try {
        const response = await fetch(url, {
          method: "GET",
          headers: {
            Accept: "application/geo+json, application/json",
            "User-Agent": "DBS Air Solutions geocoding contact: assistencia@dbsair.com.br",
          },
          signal: controller.signal,
        });
        lastStatus = response.status;
        if (response.status === 400 && attempt + 1 < queries.length) {
          await new Promise((resolve) => setTimeout(resolve, 1100));
          continue;
        }
        if (!response.ok) {
          return {
            ok: false,
            code: "provider_unavailable",
            message: "O serviço de geocodificação respondeu HTTP " + response.status + ". O endereço foi preservado para nova tentativa.",
          };
        }
        payload = await response.json();
        break;
      } catch (error) {
        const detail = error instanceof Error && error.name === "AbortError" ? "tempo limite excedido" : "falha de rede";
        return {
          ok: false,
          code: "provider_unavailable",
          message: "O serviço de geocodificação está indisponível (" + detail + "). O endereço foi preservado.",
        };
      } finally {
        clearTimeout(timeout);
      }
    }

    if (!payload) {
      return {
        ok: false,
        code: lastStatus === 400 ? "provider_unavailable" : "not_found",
        message: lastStatus === 400
          ? "O provedor recusou a consulta (HTTP 400) mesmo após simplificação. O endereço foi preservado."
          : "O provedor não retornou uma resposta válida. O endereço foi preservado.",
      };
    }

    const features = Array.isArray(payload?.features) ? payload.features : [];
    const brazilFeature = features.find((feature: any) => {
      const properties = feature?.properties ?? {};
      const country = normalize(String(properties.country ?? ""));
      const countryCode = String(properties.countrycode ?? properties.country_code ?? "").toLowerCase();
      const isBrazil = countryCode === "br" || /brasil|brazil/.test(country);
      const coordinates = feature?.geometry?.coordinates;
      const lng = Number(coordinates?.[0]);
      const lat = Number(coordinates?.[1]);
      const hasRegion = Boolean(properties.city || properties.county || properties.state || properties.district || properties.locality);
      return isBrazil && hasRegion && Array.isArray(coordinates)
        && Number.isFinite(lat) && Number.isFinite(lng)
        && lat >= -35 && lat <= 6 && lng >= -75 && lng <= -33;
    });

    if (!brazilFeature) {
      return {
        ok: false,
        code: features.length ? "invalid_query" : "not_found",
        message: features.length
          ? "O resultado não confirmou com segurança uma localização no Brasil. O endereço cadastrado foi mantido."
          : "O provedor não encontrou correspondência para este endereço. O cadastro foi mantido.",
      };
    }

    const [longitude, latitude] = brazilFeature.geometry.coordinates.map(Number);
    return { ok: true, latitude, longitude, provider: "Photon/OpenStreetMap" };
  });

// Operação: consulta de estoque sem valores financeiros.
export const getDbsOperationalInventoryOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const actor = await resolveDbsOperationalMaterialActor(context);
    const { user, companyId, scopeKey, scopedUserIds, employee, collaboratorBase } = actor;
    const isCollaborator = user.role_key === "COLABORADOR";
    const [employeeAccess, linkedEmployees] = isCollaborator ? [
      { data: [{ employee_id: employee?.id }], error: null },
      { data: [], error: null },
    ] : await Promise.all([
      scopedUserIds.length
        ? (supabaseAdmin as any).from("rh_employee_access").select("employee_id")
            .in("user_id", scopedUserIds).eq("access_enabled", true)
        : Promise.resolve({ data: [], error: null }),
      scopedUserIds.length
        ? (supabaseAdmin as any).from("rh_employees").select("id")
            .in("ponto_portal_user_id", scopedUserIds).eq("dbs_control_access_enabled", true).eq("is_active", true)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (employeeAccess.error) throw new Error("Falha ao carregar vínculos de colaboradores: " + employeeAccess.error.message);
    if (linkedEmployees.error) throw new Error("Falha ao carregar colaboradores do escopo: " + linkedEmployees.error.message);
    const employeeIds = [...new Set([
      ...(employeeAccess.data ?? []).map((row: any) => String(row.employee_id ?? "")),
      ...(linkedEmployees.data ?? []).map((row: any) => String(row.id ?? "")),
    ].filter(Boolean))];

    const [parts, stocks, balances, workOrders, requests, employees, gasCylinders, toolAssetsResult] = await Promise.all([
      (supabaseAdmin as any).from("dbs_control_parts")
        .select("id,sku,name,description,stock_quantity,reserved_quantity,status,version")
        // dbs_control_parts is the shared global catalog; company scope belongs
        // to operational balances, movements and reservations, not the part row.
        .eq("status", "ativo").order("name").limit(1000),
      (supabaseAdmin as any).from("dbs_control_operational_stocks")
        .select("id,cost_center_id,name,status,created_at")
        .eq("scope_key", scopeKey).eq("status", "active").order("created_at"),
      (supabaseAdmin as any).from("dbs_control_operational_stock_balances")
        .select("id,stock_id,part_id,quantity,reserved_quantity,version")
        .eq("scope_key", scopeKey).limit(5000),
      isCollaborator
        ? (supabaseAdmin as any).from("dbs_control_work_orders")
            .select("id,protocol,status,type,client_id,assigned_employee_id,created_at,scheduled_at")
            .eq("assigned_employee_id", employee.id).is("deleted_at", null)
            .order("created_at", { ascending: false }).limit(500)
        : (supabaseAdmin as any).from("dbs_control_work_orders")
            .select("id,protocol,status,type,client_id,created_by_user_id,created_at,scheduled_at")
            .in("created_by_user_id", scopedUserIds).is("deleted_at", null)
            .order("created_at", { ascending: false }).limit(500),
      (supabaseAdmin as any).from("dbs_control_material_requests")
        .select("id,request_type,part_id,work_order_id,gas_cylinder_id,destination_stock_id,employee_id,vehicle_label,description,quantity,unit_label,reason,need_by_date,status,decision_note,fulfilled_quantity,requested_by,version,created_at,updated_at")
        .eq("scope_key", scopeKey)
        .order("created_at", { ascending: false }).limit(500),
      isCollaborator
        ? (supabaseAdmin as any).from("rh_employees")
            .select("id,full_name,unit,is_active").eq("id", employee.id).eq("is_active", true)
        : (supabaseAdmin as any).from("rh_employees")
            .select("id,full_name,unit,is_active").in("id", employeeIds).eq("is_active", true)
            .order("full_name"),
      (supabaseAdmin as any).from("dbs_control_gas_cylinders")
        .select("id,serial_number,refrigerant_type,employee_id,vehicle_label,total_charges,used_charges,remaining_charges,refill_count,status")
        .eq("scope_key", scopeKey)
        .order("assigned_at", { ascending: false }),
      isCollaborator
        ? (supabaseAdmin as any).from("dbs_control_tool_assets")
            .select("id,asset_tag,name,category,serial_number,brand_model,status,employee_id,vehicle_label,condition_label,notes,updated_at")
            .eq("scope_key", scopeKey).eq("employee_id", employee.id).order("updated_at", { ascending: false })
        : (supabaseAdmin as any).from("dbs_control_tool_assets")
            .select("id,asset_tag,name,category,serial_number,brand_model,status,employee_id,vehicle_label,condition_label,notes,updated_at")
            .eq("scope_key", scopeKey).order("updated_at", { ascending: false }).limit(1000),
    ]);
    for (const result of [parts, stocks, balances, workOrders, requests, employees, gasCylinders, toolAssetsResult]) {
      if (result.error) throw new Error("Falha ao carregar materiais operacionais: " + result.error.message);
    }

    let visibleWorkOrders = workOrders.data ?? [];
    let visibleGasCylinders = gasCylinders.data ?? [];
    let visibleRequests = requests.data ?? [];
    const visibleToolAssets = toolAssetsResult.data ?? [];
    if (isCollaborator) {
      const permittedClients = new Set((collaboratorBase?.clientIds ?? []).map(String));
      visibleWorkOrders = visibleWorkOrders.filter((order: any) => {
        if (collaboratorBase?.baseId) {
          return collaboratorBase.baseActive && permittedClients.has(String(order.client_id ?? ""));
        }
        return true;
      });
      const visibleWorkOrderIds = new Set(visibleWorkOrders.map((order: any) => String(order.id)));
      visibleGasCylinders = visibleGasCylinders.filter((cylinder: any) => String(cylinder.employee_id) === String(employee.id));
      visibleRequests = visibleRequests.filter((request: any) =>
        String(request.requested_by ?? "") === String(user.id)
      );
      visibleWorkOrders = visibleWorkOrders.map((order: any) => ({
        id: order.id, protocol: order.protocol, status: order.status, type: order.type,
        client_id: order.client_id, created_at: order.created_at, scheduled_at: order.scheduled_at,
      }));
      visibleRequests = visibleRequests.filter((request: any) =>
        !request.work_order_id || visibleWorkOrderIds.has(String(request.work_order_id))
      );
    }

    // Resolve only the client names referenced by already-scoped work orders.
    // This adds identification to the selector without broadening the user's client access.
    const workOrderClientIds = [...new Set(
      visibleWorkOrders.map((order: any) => String(order.client_id ?? "")).filter(Boolean),
    )];
    const workOrderClientsResult = workOrderClientIds.length
      ? await (supabaseAdmin as any).from("dbs_control_clients")
          .select("id,legal_name,trade_name").in("id", workOrderClientIds)
      : { data: [], error: null };
    if (workOrderClientsResult.error) {
      throw new Error("Falha ao identificar os clientes das OS: " + workOrderClientsResult.error.message);
    }
    const workOrderClientNames = new Map<string, string>(
      (workOrderClientsResult.data ?? []).map((client: any) => [
        String(client.id),
        String(client.trade_name || client.legal_name || "Cliente sem nome"),
      ] as const),
    );
    visibleWorkOrders = visibleWorkOrders.map((order: any) => ({
      ...order,
      client_name: workOrderClientNames.get(String(order.client_id ?? "")) ?? "Cliente não identificado",
    }));

    const visibleCylinderIds = visibleGasCylinders.map((cylinder: any) => String(cylinder.id));
    const gasCylinderMovementsResult = visibleCylinderIds.length
      ? await (supabaseAdmin as any).from("dbs_control_gas_cylinder_movements")
          .select("id,cylinder_id,movement_type,from_employee_id,to_employee_id,from_vehicle_label,to_vehicle_label,from_status,to_status,remaining_before,remaining_after,used_before,used_after,work_order_id,gas_usage_id,actor_user_id,created_at")
          .eq("scope_key", scopeKey).in("cylinder_id", visibleCylinderIds)
          .order("created_at", { ascending: false }).limit(500)
      : { data: [], error: null };
    if (gasCylinderMovementsResult.error) throw new Error("Falha ao carregar o histórico das botijas: " + gasCylinderMovementsResult.error.message);

    const visibleToolAssetIds = visibleToolAssets.map((asset: any) => String(asset.id));
    const toolAssetMovementsResult = visibleToolAssetIds.length
      ? await (supabaseAdmin as any).from("dbs_control_tool_asset_movements")
          .select("id,tool_asset_id,movement_type,from_employee_id,to_employee_id,from_vehicle_label,to_vehicle_label,from_status,to_status,from_condition,to_condition,notes,actor_user_id,created_at")
          .eq("scope_key", scopeKey).in("tool_asset_id", visibleToolAssetIds)
          .order("created_at", { ascending: false }).limit(1000)
      : { data: [], error: null };
    if (toolAssetMovementsResult.error) throw new Error("Falha ao carregar o histórico de ferramentas: " + toolAssetMovementsResult.error.message);

    return {
      parts: parts.data ?? [],
      operationalStocks: stocks.data ?? [],
      operationalBalances: balances.data ?? [],
      canChooseDestination: !isCollaborator,
      canReserveStock: !isCollaborator,
      workOrders: visibleWorkOrders,
      materialRequests: visibleRequests,
      employees: employees.data ?? [],
      gasCylinders: visibleGasCylinders,
      gasCylinderMovements: gasCylinderMovementsResult.data ?? [],
      toolAssets: visibleToolAssets,
      toolAssetMovements: toolAssetMovementsResult.data ?? [],
      canManageTools: !isCollaborator,
    };
  });



export const saveDbsToolAsset = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: {
    assetId?: string; assetTag: string; name: string; category: string; serialNumber?: string;
    brandModel?: string; employeeId?: string; vehicleLabel?: string;
    status: "available" | "assigned" | "maintenance" | "retired" | "lost";
    condition: "new" | "good" | "worn" | "damaged"; notes?: string;
  }) => {
    const assetTag=String(input?.assetTag??"").trim().toUpperCase();
    const name=String(input?.name??"").trim();
    const category=String(input?.category??"").trim();
    if(!/^[A-Z0-9._/-]{2,40}$/.test(assetTag)||name.length<2||name.length>140||category.length<2||category.length>80)
      throw new Error("Informe patrimônio, nome e categoria válidos.");
    if(!["available","assigned","maintenance","retired","lost"].includes(input.status)||
      !["new","good","worn","damaged"].includes(input.condition)) throw new Error("Status ou condição da ferramenta inválidos.");
    const employeeId=input.employeeId?requireInventoryId(input.employeeId,"Colaborador"):null;
    if(input.status==="assigned"&&!employeeId) throw new Error("Selecione o responsável pela ferramenta.");
    if(input.status!=="assigned"&&employeeId) throw new Error("Somente ferramentas atribuídas podem ter responsável.");
    return {assetId:input.assetId?requireInventoryId(input.assetId,"Ferramenta"):null,assetTag,name,category,
      serialNumber:String(input.serialNumber??"").trim().slice(0,100)||null,
      brandModel:String(input.brandModel??"").trim().slice(0,140)||null,employeeId,
      vehicleLabel:String(input.vehicleLabel??"").trim().slice(0,80)||null,status,condition:input.condition,
      notes:String(input.notes??"").trim().slice(0,1000)||null};
  })
  .handler(async ({context,data}) => {
    const user=await requireDbsInventoryAdmin(context);
    const scopeKey=user.company_id?"company:"+user.company_id:"user:"+user.id;
    const admin=supabaseAdmin as any;
    if(data.employeeId){
      const employee=await admin.from("rh_employees").select("id,is_active").eq("id",data.employeeId).eq("is_active",true).maybeSingle();
      if(employee.error) throw new Error(employee.error.message);
      if(!employee.data) throw new Error("Colaborador não encontrado ou inativo.");
      const access=await admin.from("rh_employee_access").select("user_id").eq("employee_id",data.employeeId).eq("access_enabled",true).limit(1);
      if(access.error) throw new Error(access.error.message);
      if(!access.data?.length) throw new Error("O colaborador precisa estar vinculado ao acesso RH para receber ferramenta.");
      const linkedUser=await admin.from("users").select("company_id,status").eq("id",access.data[0].user_id).maybeSingle();
      if(linkedUser.error) throw new Error(linkedUser.error.message);
      if(!linkedUser.data||linkedUser.data.status!=="ativo"||(user.company_id&&linkedUser.data.company_id!==user.company_id))
        throw new Error("O colaborador não pertence à empresa deste estoque.");
    }
    const now=new Date().toISOString();
    const basePayload={asset_tag:data.assetTag,name:data.name,category:data.category,serial_number:data.serialNumber,
      brand_model:data.brandModel,employee_id:data.employeeId,vehicle_label:data.employeeId?data.vehicleLabel:null,
      status:data.status,condition_label:data.condition,notes:data.notes,updated_by:user.id,updated_at:now};
    if(data.assetId){
      const current=await admin.from("dbs_control_tool_assets").select("employee_id,assigned_at,returned_at")
        .eq("id",data.assetId).eq("scope_key",scopeKey).maybeSingle();
      if(current.error) throw new Error(current.error.message);
      if(!current.data) throw new Error("Ferramenta não encontrada neste escopo.");
      const assignmentChanged=String(current.data.employee_id??"")!==String(data.employeeId??"");
      const payload={...basePayload,
        assigned_at:data.employeeId?(assignmentChanged?now:current.data.assigned_at):null,
        returned_at:data.employeeId?null:(current.data.employee_id?now:current.data.returned_at)};
      const saved=await admin.from("dbs_control_tool_assets").update(payload).eq("id",data.assetId).eq("scope_key",scopeKey)
        .select("id,asset_tag,name,category,serial_number,brand_model,status,employee_id,vehicle_label,condition_label,notes").maybeSingle();
      if(saved.error){if(saved.error.code==="23505") throw new Error("Já existe uma ferramenta com esse patrimônio.");throw new Error(saved.error.message);}
      if(!saved.data) throw new Error("Ferramenta não encontrada neste escopo.");
      return saved.data;
    }
    const payload={...basePayload,assigned_at:data.employeeId?now:null,returned_at:null};
    const saved=await admin.from("dbs_control_tool_assets").insert({...payload,company_id:user.company_id,scope_key:scopeKey,created_by:user.id})
      .select("id,asset_tag,name,category,serial_number,brand_model,status,employee_id,vehicle_label,condition_label,notes").single();
    if(saved.error){if(saved.error.code==="23505") throw new Error("Já existe uma ferramenta com esse patrimônio.");throw new Error(saved.error.message);}
    return saved.data;
  });

export const createDbsMaterialRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: {
    requestType: "part" | "new_part" | "tool" | "supply" | "gas_refill";
    partId?: string;
    workOrderId?: string;
    destinationStockId?: string;
    employeeId?: string;
    gasCylinderId?: string;
    vehicleLabel?: string;
    description: string;
    quantity: number;
    unitLabel?: string;
    reason: string;
    needByDate?: string;
    idempotencyKey: string;
  }) => {
    const requestType = input?.requestType;
    if (!["part", "new_part", "tool", "supply", "gas_refill"].includes(requestType)) {
      throw new Error("Tipo de solicitação inválido.");
    }
    const description = String(input?.description ?? "").trim().slice(0, 240);
    const reason = String(input?.reason ?? "").trim().slice(0, 2000);
    const unitLabel = String(input?.unitLabel ?? "un").trim().slice(0, 24) || "un";
    const vehicleLabel = String(input?.vehicleLabel ?? "").trim().slice(0, 80) || null;
    const needByDate = String(input?.needByDate ?? "").trim() || null;
    const idempotencyKey = String(input?.idempotencyKey ?? "").trim();
    if (description.length < 2 || reason.length < 5) throw new Error("Descreva o material e a necessidade (mínimo 5 caracteres).");
    if (!Number.isFinite(input?.quantity) || input.quantity <= 0 || input.quantity > 1000000) {
      throw new Error("Informe uma quantidade maior que zero e dentro do limite.");
    }
    if (requestType === "gas_refill" && !input?.gasCylinderId) throw new Error("Selecione a botija de gás para solicitar a recarga.");
    if (requestType === "gas_refill" && input.quantity !== 1) throw new Error("Cada solicitação de recarga corresponde a uma única botija.");
    if (requestType === "part" && (!input?.partId || !input?.workOrderId)) {
      throw new Error("Para solicitar uma peça cadastrada, selecione a peça e a OS.");
    }
    if (idempotencyKey.length < 8 || idempotencyKey.length > 240) throw new Error("Chave de segurança da solicitação inválida.");
    if (needByDate && !isValidIsoCalendarDate(needByDate)) throw new Error("Data necessária inválida.");
    return {
      requestType,
      partId: input.partId ? requireInventoryId(input.partId, "Peça") : null,
      workOrderId: input.workOrderId ? requireInventoryId(input.workOrderId, "OS") : null,
      destinationStockId: input.destinationStockId ? requireInventoryId(input.destinationStockId, "Estoque operacional") : null,
      employeeId: input.employeeId ? requireInventoryId(input.employeeId, "Colaborador") : null,
      gasCylinderId: input.gasCylinderId ? requireInventoryId(input.gasCylinderId, "Botija de gás") : null,
      vehicleLabel, description, quantity: Number(input.quantity.toFixed(4)),
      unitLabel, reason, needByDate, idempotencyKey,
    };
  })
  .handler(async ({ context, data }) => {
    const actor = await resolveDbsOperationalMaterialActor(context);
    const { user, companyId, scopeKey, scopedUserIds, employee, collaboratorBase } = actor;
    const isCollaborator = user.role_key === "COLABORADOR";
    const admin = supabaseAdmin as any;

    if (isCollaborator) {
      if (!employee?.id) throw new Error("O vínculo do colaborador com o RH não está ativo.");
      if (data.employeeId && String(data.employeeId) !== String(employee.id)) {
        throw new Error("O colaborador só pode solicitar material em seu próprio nome.");
      }
      if (!data.employeeId) data.employeeId = String(employee.id);
      if (data.requestType === "gas_refill" && String(data.gasCylinderId || "") === "") {
        throw new Error("Selecione a botija de gás atribuída ao seu cadastro.");
      }
      if (data.destinationStockId) {
        throw new Error("O colaborador não pode escolher outro estoque de destino. O Financeiro fará a separação e entrega.");
      }
    }

    if (data.partId) {
      const { data: part, error } = await admin.from("dbs_control_parts")
        .select("id,name,status").eq("id", data.partId).maybeSingle();
      if (error) throw new Error(error.message);
      if (!part || part.status !== "ativo") throw new Error("Peça não encontrada ou inativa.");
    }

    if (data.workOrderId) {
      const { data: order, error } = await admin.from("dbs_control_work_orders")
        .select("id,created_by_user_id,assigned_employee_id,client_id")
        .eq("id", data.workOrderId).is("deleted_at", null).maybeSingle();
      if (error) throw new Error(error.message);
      if (!order) throw new Error("Ordem de serviço não encontrada ou arquivada.");
      if (isCollaborator) {
        if (String(order.assigned_employee_id ?? "") !== String(employee.id)) {
          throw new Error("A OS selecionada não está atribuída a este colaborador.");
        }
        if (collaboratorBase?.baseId) {
          if (!collaboratorBase.baseActive ||
              !(collaboratorBase.clientIds ?? []).map(String).includes(String(order.client_id ?? ""))) {
            throw new Error("A OS não pertence a um cliente vinculado à base ativa do colaborador.");
          }
        }
      } else {
        const allowedCreatorIds = new Set(scopedUserIds.map(String));
        if (!allowedCreatorIds.has(String(order.created_by_user_id))) {
          throw new Error("A OS não pertence ao escopo operacional deste usuário.");
        }
      }
    }

    if (data.destinationStockId) {
      const { data: stock, error } = await admin.from("dbs_control_operational_stocks")
        .select("id").eq("id", data.destinationStockId).eq("scope_key", scopeKey).eq("status", "active").maybeSingle();
      if (error) throw new Error(error.message);
      if (!stock) throw new Error("Estoque operacional de destino não encontrado ou inativo.");
    }

    if (data.gasCylinderId) {
      const { data: cylinder, error } = await admin.from("dbs_control_gas_cylinders")
        .select("id,employee_id,vehicle_label,status,scope_key")
        .eq("id", data.gasCylinderId).eq("scope_key", scopeKey).eq("status", "active").maybeSingle();
      if (error) throw new Error(error.message);
      if (!cylinder) throw new Error("Botija de gás não encontrada ou inativa neste escopo.");
      if (isCollaborator && String(cylinder.employee_id) !== String(employee.id)) {
        throw new Error("A botija selecionada não está atribuída a este colaborador.");
      }
      if (data.employeeId && data.employeeId !== cylinder.employee_id) {
        throw new Error("O colaborador informado não corresponde à botija selecionada.");
      }
      data.employeeId = cylinder.employee_id;
      if (!data.vehicleLabel) data.vehicleLabel = cylinder.vehicle_label ?? null;
    }

    if (data.employeeId && !isCollaborator) {
      const [employeeAccess, linkedEmployee] = await Promise.all([
        admin.from("rh_employee_access").select("employee_id")
          .eq("employee_id", data.employeeId).in("user_id", scopedUserIds).eq("access_enabled", true).maybeSingle(),
        admin.from("rh_employees").select("id,is_active,dbs_control_access_enabled,ponto_portal_user_id")
          .eq("id", data.employeeId).maybeSingle(),
      ]);
      if (employeeAccess.error) throw new Error(employeeAccess.error.message);
      if (linkedEmployee.error) throw new Error(linkedEmployee.error.message);
      const portalUserIsScoped = Boolean(
        linkedEmployee.data?.dbs_control_access_enabled === true
        && scopedUserIds.includes(String(linkedEmployee.data?.ponto_portal_user_id ?? "")),
      );
      const employeeLinked = Boolean(employeeAccess.data || portalUserIsScoped);
      if (!linkedEmployee.data || linkedEmployee.data.is_active !== true || !employeeLinked) {
        throw new Error("Colaborador não encontrado, inativo ou fora da empresa vinculada.");
      }
    }

    const payload = {
      request_type: data.requestType, part_id: data.partId, work_order_id: data.workOrderId,
      destination_stock_id: data.destinationStockId, employee_id: data.employeeId,
      gas_cylinder_id: data.gasCylinderId, vehicle_label: data.vehicleLabel, description: data.description, quantity: data.quantity,
      unit_label: data.unitLabel, reason: data.reason, need_by_date: data.needByDate,
    };
    const requestHash = JSON.stringify(payload);
    const existing = await admin.from("dbs_control_material_requests")
      .select("id,request_hash,status,version,created_at")
      .eq("scope_key", scopeKey).eq("idempotency_key", data.idempotencyKey).maybeSingle();
    if (existing.error) throw new Error(existing.error.message);
    if (existing.data) {
      if (existing.data.request_hash !== requestHash) throw new Error("A chave da solicitação já foi utilizada com dados diferentes.");
      return { ...existing.data, replayed: true };
    }
    const saved = await admin.from("dbs_control_material_requests").insert({
      company_id: companyId, scope_key: scopeKey, ...payload,
      status: "pending", requested_by: user.id, request_hash: requestHash,
      idempotency_key: data.idempotencyKey, version: 1,
    }).select("id,request_type,part_id,work_order_id,description,quantity,unit_label,reason,status,version,created_at").single();
    if (saved.error) throw new Error(saved.error.message);
    return { ...saved.data, replayed: false };
  });
export const getDbsFinanceMaterialRequests = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { scopeKey } = getDbsInventoryFinanceScope(user);
    const admin = supabaseAdmin as any;
    const requests = await admin.from("dbs_control_material_requests")
      .select("id,request_type,part_id,work_order_id,gas_cylinder_id,destination_stock_id,employee_id,vehicle_label,description,quantity,unit_label,reason,need_by_date,status,decision_note,requested_by,decided_by,decided_at,fulfilled_quantity,version,created_at,updated_at")
      .eq("scope_key", scopeKey).order("created_at", { ascending: false }).limit(1000);
    if (requests.error) throw new Error(requests.error.message);
    const ids = (requests.data ?? []).map((row: any) => String(row.id));
    const cylinderIds = [...new Set((requests.data ?? []).map((row: any) => String(row.gas_cylinder_id ?? "")).filter(Boolean))];
    const [links, cylinders, gasRefillEvents] = await Promise.all([
      ids.length
        ? admin.from("dbs_control_material_request_purchase_links")
            .select("id,material_request_id,purchase_id,purchase_item_id,quantity_linked,created_at")
            .in("material_request_id", ids).order("created_at")
        : Promise.resolve({ data: [], error: null }),
      cylinderIds.length
        ? admin.from("dbs_control_gas_cylinders")
            .select("id,serial_number,refrigerant_type,employee_id,vehicle_label,total_charges,used_charges,remaining_charges,refill_count,status")
            .eq("scope_key", scopeKey).in("id", cylinderIds)
        : Promise.resolve({ data: [], error: null }),
      ids.length
        ? admin.from("dbs_control_gas_refill_events")
            .select("id,material_request_id,gas_cylinder_id,part_id,purchase_id,purchase_item_id,receipt_item_id,unit_cost_cents,total_cost_cents,total_charges_after,ledger_entry_id,created_at")
            .eq("scope_key", scopeKey).in("material_request_id", ids)
        : Promise.resolve({ data: [], error: null }),
    ]);
    for (const result of [links, cylinders, gasRefillEvents]) {
      if (result.error) throw new Error("Falha ao carregar vínculos de compras ou recargas: " + result.error.message);
    }
    const cylinderById = new Map((cylinders.data ?? []).map((row: any) => [String(row.id), row]));
    const eventByRequestId = new Map((gasRefillEvents.data ?? []).map((row: any) => [String(row.material_request_id), row]));
    return {
      requests: (requests.data ?? []).map((row: any) => ({
        ...row,
        gasCylinder: cylinderById.get(String(row.gas_cylinder_id ?? "")) ?? null,
        gasRefillEvent: eventByRequestId.get(String(row.id)) ?? null,
      })),
      purchaseLinks: links.data ?? [],
      gasRefillEvents: gasRefillEvents.data ?? [],
    };
  });


export const decideDbsMaterialRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { requestId: string; status: "in_review" | "approved" | "rejected" | "awaiting_purchase" | "ready_for_delivery" | "cancelled"; note?: string; expectedVersion: number }) => {
    const requestId = requireInventoryId(input?.requestId, "Solicitação");
    const status = input?.status;
    const note = String(input?.note ?? "").trim().slice(0, 2000);
    if (!["in_review", "approved", "rejected", "awaiting_purchase", "ready_for_delivery", "cancelled"].includes(status)) {
      throw new Error("Etapa de solicitação inválida.");
    }
    if (status === "rejected" && note.length < 5) throw new Error("Informe o motivo da rejeição.");
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) throw new Error("Atualize a solicitação antes de decidir.");
    return { requestId, status, note, expectedVersion: input.expectedVersion };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_decide_material_request", {
      p_request_id: data.requestId, p_actor_user_id: user.id,
      p_status: data.status, p_note: data.note, p_expected_version: data.expectedVersion,
    });
    if (error) throw new Error(error.message);
    return result;
  });

export const linkDbsMaterialRequestPurchase = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { requestId: string; purchaseId: string; purchaseItemId: string; quantityLinked: number; expectedVersion: number }) => {
    const requestId = requireInventoryId(input?.requestId, "Solicitação");
    const purchaseId = requireInventoryId(input?.purchaseId, "Compra");
    const purchaseItemId = requireInventoryId(input?.purchaseItemId, "Item da compra");
    if (!Number.isFinite(input?.quantityLinked) || input.quantityLinked <= 0 ||
      !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
      throw new Error("Quantidade vinculada ou versão inválida.");
    }
    return { requestId, purchaseId, purchaseItemId, quantityLinked: Number(input.quantityLinked.toFixed(4)), expectedVersion: input.expectedVersion };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_link_material_request_purchase", {
      p_request_id: data.requestId, p_purchase_id: data.purchaseId,
      p_purchase_item_id: data.purchaseItemId, p_actor_user_id: user.id,
      p_quantity_linked: data.quantityLinked, p_expected_version: data.expectedVersion,
    });
    if (error) throw new Error(error.message);
    return result;
  });

async function requireDbsMaterialRequestActor(context: DbsInventoryAdminContext) {
  return requireDbsInventoryFinanceAdmin(context);
}

export const fulfillDbsGasRefillRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: {
    requestId: string;
    totalChargesAfter: number;
    expectedVersion: number;
    idempotencyKey: string;
  }) => {
    const requestId = requireInventoryId(input?.requestId, "Solicitação");
    const idempotencyKey = String(input?.idempotencyKey ?? "").trim();
    if (!Number.isSafeInteger(input?.totalChargesAfter) || input.totalChargesAfter <= 0) {
      throw new Error("Informe a capacidade final de cargas da botija.");
    }
    if (!Number.isSafeInteger(input?.expectedVersion) || input.expectedVersion < 1) {
      throw new Error("Atualize a solicitação antes de concluir a recarga.");
    }
    if (idempotencyKey.length < 8 || idempotencyKey.length > 240) {
      throw new Error("Chave de segurança da recarga inválida.");
    }
    return { requestId, totalChargesAfter: input.totalChargesAfter, expectedVersion: input.expectedVersion, idempotencyKey };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsInventoryFinanceAdmin(context);
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_fulfill_gas_refill_request", {
      p_request_id: data.requestId,
      p_actor_user_id: user.id,
      p_total_charges: data.totalChargesAfter,
      p_idempotency_key: data.idempotencyKey,
      p_expected_version: data.expectedVersion,
    });
    if (error) throw new Error(error.message);
    return result;
  });

export const fulfillDbsMaterialRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: {
    requestId: string;
    quantity: number;
    destinationStockId: string;
    idempotencyKey: string;
    expectedVersion: number;
  }) => {
    if (!Number.isFinite(input?.quantity) || input.quantity <= 0 || input.quantity > 1000000) {
      throw new Error("Quantidade de entrega inválida.");
    }
    const idempotencyKey = String(input?.idempotencyKey ?? "").trim();
    if (idempotencyKey.length < 8 || idempotencyKey.length > 240) {
      throw new Error("Chave de segurança da entrega inválida.");
    }
    if (!Number.isSafeInteger(input?.expectedVersion) || input.expectedVersion < 1) {
      throw new Error("Atualize a solicitação antes de confirmar a entrega.");
    }
    return {
      requestId: requireInventoryId(input.requestId, "Solicitação"),
      quantity: Number(input.quantity.toFixed(4)),
      destinationStockId: requireInventoryId(input.destinationStockId, "Estoque operacional"),
      idempotencyKey,
      expectedVersion: input.expectedVersion,
    };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsMaterialRequestActor(context);
    const { data: result, error } = await (supabaseAdmin as any).rpc("dbs_control_fulfill_material_request", {
      p_request_id: data.requestId,
      p_actor_user_id: user.id,
      p_quantity: data.quantity,
      p_destination_stock_id: data.destinationStockId,
      p_idempotency_key: data.idempotencyKey,
      p_expected_version: data.expectedVersion,
    });
    if (error) throw new Error(error.message);
    return result;
  });


// Client profiles are an isolated administrative workspace. These writes never
// enter the work-order delta/outbox path and never modify inventory quantities.
type DbsControlClientProfileAction =
  | "load"
  | "list_due_reminders"
  | "central_list"
  | "update_note"
  | "list_note_history"
  | "update_reminder"
  | "create_note"
  | "create_reminder"
  | "complete_reminder"
  | "mark_reminder_notified"
  | "create_checklist"
  | "update_checklist"
  | "create_part_followup"
  | "update_part_followup";

type DbsControlClientProfileInput = {
  action: DbsControlClientProfileAction;
  clientId: string;
  workOrderId?: string;
  content?: string;
  title?: string;
  details?: string;
  dueAt?: string;
  reminderId?: string;
  noteId?: string;
  reminderStatus?: "pending" | "cancelled";
  checklistId?: string;
  checklistItems?: string[];
  items?: Array<{ id: string; label: string; completed: boolean }>;
  version?: number;
  partFollowupId?: string;
  partId?: string;
  partLabel?: string;
  referenceCode?: string;
  quantity?: number;
  status?: "pending" | "requested" | "received" | "applied" | "cancelled";
  notes?: string;
};

function clientProfileRequiredText(value: unknown, label: string, maxLength: number) {
  const normalized = String(value ?? "").trim();
  if (!normalized || normalized.length > maxLength) {
    throw new Error(label + " inválido.");
  }
  return normalized;
}

function clientProfileOptionalUuid(value: unknown, label: string) {
  const normalized = String(value ?? "").trim();
  if (!normalized) return undefined;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(normalized)) {
    throw new Error(label + " inválido.");
  }
  return normalized;
}

async function assertDbsControlClientProfileClient(
  user: DbsControlUser,
  scope: { scopeKey: string; ownerUserId: string; companyId: string | null },
  clientId: string,
) {
  const { data: client, error: clientError } = await (supabaseAdmin as any)
    .from("dbs_control_clients")
    .select("id,deleted_at")
    .eq("id", clientId)
    .maybeSingle();
  if (clientError) throw new Error("Não foi possível validar o cliente: " + clientError.message);
  if (!client || client.deleted_at) throw new Error("Cliente não encontrado ou excluído.");

  // SUPER_ADMIN keeps the global operational visibility already granted by
  // DBS CONTROL. ADMIN_OPERACIONAL is limited to clients mapped exclusively
  // to an active base in the administrator's company.
  if (user.role_key !== "ADMIN_OPERACIONAL") return client;
  if (!scope.companyId) {
    throw new Error("A conta ADMIN_OPERACIONAL não possui empresa vinculada; o perfil foi bloqueado por segurança.");
  }

  const { data: links, error: linksError } = await (supabaseAdmin as any)
    .from("dbs_control_base_clients")
    .select("base_id")
    .eq("client_id", clientId);
  if (linksError) throw new Error("Não foi possível validar as bases do cliente: " + linksError.message);
  const baseIds = [...new Set((links ?? []).map((row: any) => String(row.base_id ?? "")).filter(Boolean))];
  if (!baseIds.length) throw new Error("Este cliente não está vinculado a uma base operacional ativa da sua empresa.");

  const { data: bases, error: basesError } = await (supabaseAdmin as any)
    .from("dbs_control_bases")
    .select("id,company_id,status")
    .in("id", baseIds);
  if (basesError) throw new Error("Não foi possível validar a empresa das bases: " + basesError.message);
  const activeBases = (bases ?? []).filter((base: any) => normalizeDbsStatus(base.status) === "ativo");
  const companyIds = new Set(activeBases.map((base: any) => String(base.company_id ?? "")));
  if (!activeBases.length || companyIds.size !== 1 || !companyIds.has(String(scope.companyId))) {
    throw new Error("Este cliente está fora da empresa autorizada ou possui vínculo entre empresas. O perfil não foi aberto.");
  }
  return client;
}

async function assertDbsControlClientProfileWorkOrder(
  clientId: string,
  workOrderId?: string,
) {
  if (!workOrderId) return;
  const { data, error } = await (supabaseAdmin as any)
    .from("dbs_control_work_orders")
    .select("id,deleted_at")
    .eq("id", workOrderId)
    .eq("client_id", clientId)
    .maybeSingle();
  if (error) throw new Error("Não foi possível validar a OS vinculada: " + error.message);
  if (!data || data.deleted_at) throw new Error("A OS selecionada não pertence a este cliente ou foi excluída.");
}

async function getDbsControlClientProfileVisibleIds(
  user: DbsControlUser,
  scope: { scopeKey: string; ownerUserId: string; companyId: string | null },
  clientIds: string[],
) {
  const uniqueIds = [...new Set(clientIds.map(String).filter(Boolean))];
  if (!uniqueIds.length) return new Set<string>();
  const { data: activeClients, error: clientsError } = await (supabaseAdmin as any)
    .from("dbs_control_clients")
    .select("id,deleted_at")
    .in("id", uniqueIds);
  if (clientsError) throw new Error("Não foi possível validar os clientes da central: " + clientsError.message);
  const activeClientIds = (activeClients ?? [])
    .filter((client: any) => !client.deleted_at)
    .map((client: any) => String(client.id));
  if (user.role_key !== "ADMIN_OPERACIONAL") return new Set(activeClientIds);
  if (!scope.companyId) {
    throw new Error("A conta ADMIN_OPERACIONAL não possui empresa vinculada; a central foi bloqueada por segurança.");
  }
  if (!activeClientIds.length) return new Set<string>();
  const { data: links, error: linksError } = await (supabaseAdmin as any)
    .from("dbs_control_base_clients")
    .select("client_id,base_id")
    .in("client_id", activeClientIds);
  if (linksError) throw new Error("Não foi possível validar o escopo dos clientes: " + linksError.message);
  const baseIds = [...new Set((links ?? []).map((row: any) => String(row.base_id ?? "")).filter(Boolean))];
  if (!baseIds.length) return new Set<string>();
  const { data: bases, error: basesError } = await (supabaseAdmin as any)
    .from("dbs_control_bases")
    .select("id,company_id,status")
    .in("id", baseIds);
  if (basesError) throw new Error("Não foi possível validar as empresas dos clientes: " + basesError.message);
  const companiesByClient = new Map<string, Set<string>>();
  const activeBaseCompany = new Map<string, string>((bases ?? [])
    .filter((base: any) => normalizeDbsStatus(base.status) === "ativo")
    .map((base: any): [string, string] => [String(base.id), String(base.company_id ?? "")]));
  for (const link of links ?? []) {
    const companyId = activeBaseCompany.get(String(link.base_id ?? ""));
    if (!companyId) continue;
    const clientId = String(link.client_id ?? "");
    if (!companiesByClient.has(clientId)) companiesByClient.set(clientId, new Set());
    companiesByClient.get(clientId)!.add(companyId);
  }
  return new Set([...companiesByClient.entries()]
    .filter(([, companies]) => companies.size === 1 && companies.has(String(scope.companyId)))
    .map(([clientId]) => clientId));
}

export const manageDbsControlClientProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any): DbsControlClientProfileInput => {
    const action = String(input?.action ?? "") as DbsControlClientProfileAction;
    const clientId = clientProfileOptionalUuid(input?.clientId, "Cliente");
    if (!["list_due_reminders", "central_list"].includes(action) && !clientId) throw new Error("Cliente inválido.");
    const supported: DbsControlClientProfileAction[] = [
      "load", "list_due_reminders", "central_list", "update_note", "list_note_history", "update_reminder",
      "create_note", "create_reminder", "complete_reminder", "mark_reminder_notified",
      "create_checklist", "update_checklist", "create_part_followup", "update_part_followup",
    ];
    if (!supported.includes(action)) throw new Error("Ação do perfil do cliente inválida.");

    const result: DbsControlClientProfileInput = { action, clientId: clientId ?? "" };
    const workOrderId = clientProfileOptionalUuid(input?.workOrderId, "OS");
    if (workOrderId) result.workOrderId = workOrderId;

    if (action === "create_note") {
      result.content = clientProfileRequiredText(input?.content, "Anotação", 6000);
    } else if (action === "create_reminder") {
      result.title = clientProfileRequiredText(input?.title, "Lembrete", 180);
      const dueAt = new Date(String(input?.dueAt ?? ""));
      if (!Number.isFinite(dueAt.getTime())) throw new Error("Data e hora do lembrete inválidas.");
      result.dueAt = dueAt.toISOString();
      result.details = String(input?.details ?? "").trim().slice(0, 3000);
    } else if (action === "update_note" || action === "list_note_history") {
      const noteId = clientProfileOptionalUuid(input?.noteId, "Anotação");
      if (!noteId) throw new Error("Anotação inválida.");
      result.noteId = noteId;
      if (action === "update_note") result.content = clientProfileRequiredText(input?.content, "Anotação", 6000);
    } else if (action === "update_reminder") {
      const reminderId = clientProfileOptionalUuid(input?.reminderId, "Lembrete");
      if (!reminderId) throw new Error("Lembrete inválido.");
      const dueAt = new Date(String(input?.dueAt ?? ""));
      if (!Number.isFinite(dueAt.getTime())) throw new Error("Data e hora do lembrete inválidas.");
      const reminderStatus = String(input?.reminderStatus ?? "pending");
      if (!["pending", "cancelled"].includes(reminderStatus)) throw new Error("Situação do lembrete inválida.");
      result.reminderId = reminderId;
      result.title = clientProfileRequiredText(input?.title, "Lembrete", 180);
      result.details = String(input?.details ?? "").trim().slice(0, 3000);
      result.dueAt = dueAt.toISOString();
      result.reminderStatus = reminderStatus as "pending" | "cancelled";
    } else if (action === "complete_reminder" || action === "mark_reminder_notified") {
      const reminderId = clientProfileOptionalUuid(input?.reminderId, "Lembrete");
      if (!reminderId) throw new Error("Lembrete inválido.");
      result.reminderId = reminderId;
    } else if (action === "create_checklist") {
      result.title = clientProfileRequiredText(input?.title, "Checklist", 180);
      if (!Array.isArray(input?.checklistItems) || input.checklistItems.length < 1 || input.checklistItems.length > 30) {
        throw new Error("Informe de 1 a 30 itens para o checklist.");
      }
      result.checklistItems = input.checklistItems.map((item: unknown) => clientProfileRequiredText(item, "Item do checklist", 250));
    } else if (action === "update_checklist") {
      const checklistId = clientProfileOptionalUuid(input?.checklistId, "Checklist");
      const version = Number(input?.version);
      if (!checklistId || !Number.isSafeInteger(version) || version < 1) throw new Error("Versão do checklist inválida.");
      if (!Array.isArray(input?.items) || input.items.length < 1 || input.items.length > 30) throw new Error("Itens do checklist inválidos.");
      result.checklistId = checklistId;
      result.version = version;
      result.items = input.items.map((item: any) => {
        const id = clientProfileOptionalUuid(item?.id, "Item do checklist");
        if (!id) throw new Error("Item do checklist inválido.");
        return {
          id,
          label: clientProfileRequiredText(item?.label, "Item do checklist", 250),
          completed: item?.completed === true,
        };
      });
    } else if (action === "create_part_followup") {
      result.partLabel = clientProfileRequiredText(input?.partLabel, "Peça", 180);
      result.referenceCode = String(input?.referenceCode ?? "").trim().slice(0, 100);
      result.partId = clientProfileOptionalUuid(input?.partId, "Cadastro da peça");
      const quantity = Number(input?.quantity ?? 1);
      if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 999999) throw new Error("Quantidade da peça inválida.");
      result.quantity = quantity;
      result.status = "pending";
      result.notes = String(input?.notes ?? "").trim().slice(0, 2000);
    } else if (action === "update_part_followup") {
      const partFollowupId = clientProfileOptionalUuid(input?.partFollowupId, "Acompanhamento de peça");
      const status = String(input?.status ?? "") as DbsControlClientProfileInput["status"];
      if (!partFollowupId || !["pending", "requested", "received", "applied", "cancelled"].includes(status ?? "")) {
        throw new Error("Atualização de peça inválida.");
      }
      result.partFollowupId = partFollowupId;
      result.status = status;
      result.notes = String(input?.notes ?? "").trim().slice(0, 2000);
    }
    return result;
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsControlUser(context);
    if (!isDbsControlAdminRole(user.role_key)) {
      throw new Error("Somente a administração do DBS CONTROL pode acessar perfis e anotações de clientes.");
    }
    const scope = await resolveDbsControlScope(user);
    const admin = supabaseAdmin as any;

    if (data.action === "central_list") {
      const [clientsResult, notesResult, pendingRemindersResult, archivedRemindersResult] = await Promise.all([
        admin.from("dbs_control_clients")
          .select("id,legal_name,trade_name,cnpj,address,archived_at")
          .is("deleted_at", null).order("trade_name", { ascending: true }).limit(1000),
        admin.from("dbs_control_client_notes")
          .select("id,client_id,work_order_id,content,created_by_user_id,created_at,updated_at,updated_by_user_id")
          .eq("scope_key", scope.scopeKey).order("updated_at", { ascending: false }).limit(500),
        admin.from("dbs_control_client_reminders")
          .select("id,client_id,work_order_id,title,details,due_at,status,created_by_user_id,assigned_to_user_id,notified_at,completed_at,created_at,updated_at")
          .eq("scope_key", scope.scopeKey).eq("status", "pending")
          .order("due_at", { ascending: true }).limit(500),
        admin.from("dbs_control_client_reminders")
          .select("id,client_id,work_order_id,title,details,due_at,status,created_by_user_id,assigned_to_user_id,notified_at,completed_at,created_at,updated_at")
          .eq("scope_key", scope.scopeKey).in("status", ["completed", "cancelled"])
          .order("updated_at", { ascending: false }).limit(250),
      ]);
      if (clientsResult.error) throw new Error("Não foi possível carregar a lista de clientes: " + clientsResult.error.message);
      if (notesResult.error) throw new Error("Não foi possível carregar as anotações: " + notesResult.error.message);
      if (pendingRemindersResult.error) throw new Error("Não foi possível carregar os lembretes pendentes: " + pendingRemindersResult.error.message);
      if (archivedRemindersResult.error) throw new Error("Não foi possível carregar o histórico de lembretes: " + archivedRemindersResult.error.message);
      const clientRows = clientsResult.data ?? [];
      const notesRows = notesResult.data ?? [];
      const reminderRows = [...(pendingRemindersResult.data ?? []), ...(archivedRemindersResult.data ?? [])];
      const visibleIds = await getDbsControlClientProfileVisibleIds(
        user, scope, [
          ...clientRows.map((row: any) => String(row.id ?? "")),
          ...notesRows.map((row: any) => String(row.client_id ?? "")),
          ...reminderRows.map((row: any) => String(row.client_id ?? "")),
        ],
      );
      return {
        clients: clientRows.filter((row: any) => visibleIds.has(String(row.id))),
        notes: notesRows.filter((row: any) => visibleIds.has(String(row.client_id))),
        reminders: reminderRows.filter((row: any) => visibleIds.has(String(row.client_id))),
      };
    }

    if (data.action === "list_due_reminders") {
      const { data: reminders, error } = await admin.from("dbs_control_client_reminders")
        .select("id,client_id,work_order_id,title,details,due_at,status,notified_at")
        .eq("scope_key", scope.scopeKey)
        .eq("assigned_to_user_id", user.id)
        .eq("status", "pending")
        .is("notified_at", null)
        .lte("due_at", new Date().toISOString())
        .order("due_at", { ascending: true })
        .limit(50);
      if (error) throw new Error("Não foi possível consultar os lembretes vencidos: " + error.message);
      return { reminders: reminders ?? [] };
    }

    await assertDbsControlClientProfileClient(user, scope, data.clientId);
    await assertDbsControlClientProfileWorkOrder(data.clientId, data.workOrderId);

    if (data.action === "load") {
      const [notes, reminders, checklists, partFollowups] = await Promise.all([
        admin.from("dbs_control_client_notes")
          .select("id,work_order_id,content,created_by_user_id,created_at")
          .eq("scope_key", scope.scopeKey).eq("client_id", data.clientId)
          .order("created_at", { ascending: false }).limit(100),
        admin.from("dbs_control_client_reminders")
          .select("id,work_order_id,title,details,due_at,status,created_by_user_id,assigned_to_user_id,notified_at,completed_at,created_at,updated_at")
          .eq("scope_key", scope.scopeKey).eq("client_id", data.clientId)
          .order("due_at", { ascending: true }).limit(100),
        admin.from("dbs_control_client_checklists")
          .select("id,work_order_id,title,items,status,version,created_by_user_id,created_at,updated_at")
          .eq("scope_key", scope.scopeKey).eq("client_id", data.clientId)
          .order("created_at", { ascending: false }).limit(50),
        admin.from("dbs_control_client_part_followups")
          .select("id,work_order_id,part_id,part_label,reference_code,quantity,status,notes,created_by_user_id,created_at,updated_at")
          .eq("scope_key", scope.scopeKey).eq("client_id", data.clientId)
          .order("created_at", { ascending: false }).limit(100),
      ]);
      for (const result of [notes, reminders, checklists, partFollowups]) {
        if (result.error) throw new Error("Falha ao carregar o perfil do cliente: " + result.error.message);
      }
      return {
        notes: notes.data ?? [],
        reminders: reminders.data ?? [],
        checklists: checklists.data ?? [],
        partFollowups: partFollowups.data ?? [],
      };
    }

    if (data.action === "update_note") {
      const { data: row, error } = await admin.from("dbs_control_client_notes")
        .update({
          content: data.content,
          updated_at: new Date().toISOString(),
          updated_by_user_id: user.id,
        })
        .eq("id", data.noteId).eq("scope_key", scope.scopeKey).eq("client_id", data.clientId)
        .select("id,client_id,work_order_id,content,created_by_user_id,created_at,updated_at,updated_by_user_id").maybeSingle();
      if (error) throw new Error("Não foi possível atualizar a anotação: " + error.message);
      if (!row) throw new Error("A anotação não existe mais ou pertence a outro cliente.");
      return { note: row };
    }

    if (data.action === "list_note_history") {
      const { data: note, error: noteError } = await admin.from("dbs_control_client_notes")
        .select("id")
        .eq("id", data.noteId).eq("scope_key", scope.scopeKey).eq("client_id", data.clientId)
        .maybeSingle();
      if (noteError) throw new Error("Não foi possível validar a anotação: " + noteError.message);
      if (!note) throw new Error("A anotação não existe ou não está disponível neste perfil.");
      const { data: revisions, error } = await admin.from("dbs_control_client_note_revisions")
        .select("id,previous_content,changed_by_user_id,created_at")
        .eq("note_id", data.noteId).eq("scope_key", scope.scopeKey)
        .order("created_at", { ascending: false }).limit(100);
      if (error) throw new Error("Não foi possível consultar o histórico da anotação: " + error.message);
      return { revisions: revisions ?? [] };
    }

    if (data.action === "update_reminder") {
      const changes: Record<string, unknown> = {
        title: data.title,
        details: data.details || null,
        due_at: data.dueAt,
        status: data.reminderStatus,
        completed_at: null,
        updated_at: new Date().toISOString(),
        updated_by_user_id: user.id,
      };
      if (data.reminderStatus === "pending") changes.notified_at = null;
      const { data: row, error } = await admin.from("dbs_control_client_reminders")
        .update(changes)
        .eq("id", data.reminderId).eq("scope_key", scope.scopeKey).eq("client_id", data.clientId)
        .select("id,client_id,work_order_id,title,details,due_at,status,created_by_user_id,assigned_to_user_id,notified_at,completed_at,created_at,updated_at")
        .maybeSingle();
      if (error) throw new Error("Não foi possível atualizar o lembrete: " + error.message);
      if (!row) throw new Error("O lembrete não existe mais ou pertence a outro cliente.");
      return { reminder: row };
    }

    if (data.action === "create_note") {
      const { data: row, error } = await admin.from("dbs_control_client_notes")
        .insert({
          scope_key: scope.scopeKey, client_id: data.clientId, work_order_id: data.workOrderId ?? null,
          content: data.content, created_by_user_id: user.id,
        }).select("id,work_order_id,content,created_by_user_id,created_at").single();
      if (error) throw new Error("Não foi possível salvar a anotação: " + error.message);
      return { note: row };
    }

    if (data.action === "create_reminder") {
      const { data: row, error } = await admin.from("dbs_control_client_reminders")
        .insert({
          scope_key: scope.scopeKey, client_id: data.clientId, work_order_id: data.workOrderId ?? null,
          title: data.title, details: data.details || null, due_at: data.dueAt, status: "pending",
          created_by_user_id: user.id, assigned_to_user_id: user.id, updated_by_user_id: user.id,
        }).select("id,work_order_id,title,details,due_at,status,created_by_user_id,assigned_to_user_id,notified_at,completed_at,created_at,updated_at").single();
      if (error) throw new Error("Não foi possível salvar o lembrete: " + error.message);
      return { reminder: row };
    }

    if (data.action === "complete_reminder" || data.action === "mark_reminder_notified") {
      const isAcknowledgement = data.action === "mark_reminder_notified";
      const update = isAcknowledgement
        ? { notified_at: new Date().toISOString(), updated_at: new Date().toISOString(), updated_by_user_id: user.id }
        : { status: "completed", completed_at: new Date().toISOString(), updated_at: new Date().toISOString(), updated_by_user_id: user.id };
      let reminderUpdate = admin.from("dbs_control_client_reminders")
        .update(update)
        .eq("id", data.reminderId)
        .eq("scope_key", scope.scopeKey)
        .eq("client_id", data.clientId)
        .eq("status", "pending");
      if (isAcknowledgement) {
        reminderUpdate = reminderUpdate.eq("assigned_to_user_id", user.id).is("notified_at", null);
      }
      const { data: row, error } = await reminderUpdate
        .select("id,status,notified_at,completed_at,updated_at").maybeSingle();
      if (error) throw new Error("Não foi possível atualizar o lembrete: " + error.message);
      if (!row) throw new Error("O lembrete não está pendente, não pertence a este usuário ou já foi notificado.");
      return { reminder: row };
    }

    if (data.action === "create_checklist") {
      const items = (data.checklistItems ?? []).map((label) => ({
        id: crypto.randomUUID(), label, completed: false,
      }));
      const { data: row, error } = await admin.from("dbs_control_client_checklists")
        .insert({
          scope_key: scope.scopeKey, client_id: data.clientId, work_order_id: data.workOrderId ?? null,
          title: data.title, items, status: "active", version: 1,
          created_by_user_id: user.id, updated_by_user_id: user.id,
        }).select("id,work_order_id,title,items,status,version,created_by_user_id,created_at,updated_at").single();
      if (error) throw new Error("Não foi possível criar o checklist: " + error.message);
      return { checklist: row };
    }

    if (data.action === "update_checklist") {
      const { data: existing, error: existingError } = await admin.from("dbs_control_client_checklists")
        .select("items")
        .eq("id", data.checklistId)
        .eq("scope_key", scope.scopeKey)
        .eq("client_id", data.clientId)
        .eq("version", data.version)
        .maybeSingle();
      if (existingError) throw new Error("Não foi possível conferir a versão do checklist: " + existingError.message);
      if (!existing) throw new Error("O checklist foi atualizado em outro acesso. Recarregue o perfil antes de marcar os itens.");
      const existingItems = Array.isArray(existing.items) ? existing.items : [];
      const incomingItems = data.items ?? [];
      const existingById = new Map(existingItems.map((item: any) => [String(item?.id ?? ""), String(item?.label ?? "")]));
      if (incomingItems.length !== existingItems.length || incomingItems.some((item) =>
        !existingById.has(item.id) || existingById.get(item.id) !== item.label
      )) {
        throw new Error("O checklist permite marcar ou desmarcar itens existentes; a lista original não pode ser substituída.");
      }
      const allCompleted = incomingItems.every((item) => item.completed);
      const { data: row, error } = await admin.from("dbs_control_client_checklists")
        .update({
          items: incomingItems, status: allCompleted ? "completed" : "active",
          version: Number(data.version) + 1, updated_at: new Date().toISOString(), updated_by_user_id: user.id,
        }).eq("id", data.checklistId).eq("scope_key", scope.scopeKey).eq("client_id", data.clientId).eq("version", data.version)
        .select("id,work_order_id,title,items,status,version,updated_at").maybeSingle();
      if (error) throw new Error("Não foi possível atualizar o checklist: " + error.message);
      if (!row) throw new Error("O checklist foi atualizado em outro acesso. Recarregue o perfil antes de marcar os itens.");
      return { checklist: row };
    }

    if (data.action === "create_part_followup") {
      if (data.partId) {
        const { data: part, error: partError } = await admin.from("dbs_control_parts").select("id").eq("id", data.partId).maybeSingle();
        if (partError) throw new Error("Não foi possível validar a peça: " + partError.message);
        if (!part) throw new Error("A peça selecionada não existe mais no catálogo.");
      }
      const { data: row, error } = await admin.from("dbs_control_client_part_followups")
        .insert({
          scope_key: scope.scopeKey, client_id: data.clientId, work_order_id: data.workOrderId ?? null,
          part_id: data.partId ?? null, part_label: data.partLabel, reference_code: data.referenceCode || null,
          quantity: data.quantity, status: "pending", notes: data.notes || null,
          created_by_user_id: user.id, updated_by_user_id: user.id,
        }).select("id,work_order_id,part_id,part_label,reference_code,quantity,status,notes,created_by_user_id,created_at,updated_at").single();
      if (error) throw new Error("Não foi possível registrar a peça pendente: " + error.message);
      return { partFollowup: row };
    }

    if (data.action === "update_part_followup") {
      const { data: row, error } = await admin.from("dbs_control_client_part_followups")
        .update({ status: data.status, notes: data.notes || null, updated_at: new Date().toISOString(), updated_by_user_id: user.id })
        .eq("id", data.partFollowupId).eq("scope_key", scope.scopeKey).eq("client_id", data.clientId)
        .select("id,status,notes,updated_at").maybeSingle();
      if (error) throw new Error("Não foi possível atualizar a peça: " + error.message);
      if (!row) throw new Error("O acompanhamento da peça não existe mais ou pertence a outro perfil.");
      return { partFollowup: row };
    }

    throw new Error("Ação do perfil do cliente não implementada.");
  });
