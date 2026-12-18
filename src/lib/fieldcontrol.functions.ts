import { isDbsControlAdminRole } from "@/lib/dbs-control-role-policy";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const BASE = "https://carchost.fieldcontrol.com.br";

type AppUser = { id: string; company_id: string | null; role_key: string; status: string };

/**
 * Quando um perfil administrativo sem empresa é vinculado à empresa DBS AIR,
 * os módulos deixam de usar scope_key=user:<id> e passam a usar company:<id>.
 * A partir da migração relacional, snapshots DBS legados são somente leitura:
 * não copiamos nem sobrescrevemos JSON completo durante o vínculo. Se existir
 * um snapshot pessoal, o vínculo é pausado para uma reconciliação explícita,
 * preservando o dado original e evitando criar uma segunda fonte de verdade.
 */
async function preserveUserScopedSnapshotsBeforeCompanyLink(userId: string, companyId: string) {
  const userScope = `user:${userId}`;
  const companyScope = `company:${companyId}`;

  const [userDbs, companyDbs, userTreasury, companyTreasury] = await Promise.all([
    supabaseAdmin.from("dbs_control_snapshots")
      .select("state, state_version, updated_by, updated_at")
      .eq("scope_key", userScope).maybeSingle(),
    supabaseAdmin.from("dbs_control_snapshots")
      .select("scope_key")
      .eq("scope_key", companyScope).maybeSingle(),
    supabaseAdmin.from("treasury_snapshots")
      .select("state, state_version, updated_by, updated_at")
      .eq("scope_key", userScope).maybeSingle(),
    supabaseAdmin.from("treasury_snapshots")
      .select("scope_key")
      .eq("scope_key", companyScope).maybeSingle(),
  ]);

  for (const result of [userDbs, companyDbs, userTreasury, companyTreasury]) {
    if (result.error) throw new Error("Não foi possível conferir os dados antes de vincular a empresa: " + result.error.message);
  }

  if (userDbs.data && companyDbs.data) {
    throw new Error("Existem retratos DBS CONTROL nos escopos pessoal e empresarial. A vinculação foi pausada para não ocultar dados; é necessária uma reconciliação administrativa.");
  }
  if (userTreasury.data && companyTreasury.data) {
    throw new Error("Existem retratos financeiros nos escopos pessoal e empresarial. A vinculação foi pausada para não ocultar lançamentos; é necessária uma reconciliação administrativa.");
  }

  if (userDbs.data && !companyDbs.data) {
    throw new Error("Existe um retrato legado do DBS CONTROL no escopo pessoal. O vínculo foi pausado para reconciliação relacional; nenhum snapshot foi copiado ou sobrescrito.");
  }

  if (userTreasury.data && !companyTreasury.data) {
    throw new Error("Existe um retrato financeiro legado no escopo pessoal. O vínculo foi pausado para reconciliação relacional; nenhum snapshot foi copiado ou sobrescrito.");
  }
}

async function requireDbsControlAdmin(context: { userId: string }) {
  const { data, error } = await supabaseAdmin
    .from("users")
    .select("id, company_id, unit_id, role_key, status")
    .eq("auth_id", context.userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data || data.status !== "ativo") throw new Error("Usuário inativo ou não encontrado.");
  if (!isDbsControlAdminRole(data.role_key)) {
    throw new Error("Somente administradores do DBS CONTROL podem gerenciar a integração FieldControl.");
  }

  // Corrige automaticamente perfis administrativos antigos que ficaram sem company_id.
  // Primeiro aproveita a empresa da unidade; se não houver, recupera/cria a empresa principal da DBS Air.
  let companyId = data.company_id as string | null;
  if (!companyId && data.unit_id) {
    const { data: unit, error: unitError } = await supabaseAdmin
      .from("units")
      .select("company_id")
      .eq("id", data.unit_id)
      .maybeSingle();
    if (unitError) throw new Error(unitError.message);
    companyId = unit?.company_id ?? null;
  }

  if (!companyId) {
    const { data: company, error: companyError } = await supabaseAdmin
      .from("companies")
      .select("id")
      .or("legal_name.ilike.%DBS AIR%,trade_name.ilike.%DBS AIR%")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (companyError) throw new Error(companyError.message);
    companyId = company?.id ?? null;
  }

  if (!companyId) {
    const { data: createdCompany, error: createCompanyError } = await supabaseAdmin
      .from("companies")
      .insert({
        legal_name: "DBS AIR REFRIGERAÇÃO LTDA",
        trade_name: "DBS AIR",
        account_type: "empresa",
      })
      .select("id")
      .single();
    if (createCompanyError) throw new Error(createCompanyError.message);
    companyId = createdCompany.id;
  }

  if (!data.company_id) {
    // Preserve os snapshots pessoais antes que os módulos passem a ler o escopo da empresa.
    // A função não apaga nem sobrescreve o escopo de origem.
    await preserveUserScopedSnapshotsBeforeCompanyLink(String(data.id), String(companyId));

    const { error: linkError } = await supabaseAdmin
      .from("users")
      .update({ company_id: companyId })
      .eq("id", data.id);
    if (linkError) throw new Error(linkError.message);
  }

  return { ...data, company_id: companyId } as AppUser;
}

function normalizeText(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeKey(value: unknown) {
  return normalizeText(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function normalizeDate(value: unknown) {
  const raw = normalizeText(value);
  if (!raw) return null;
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}
function normalizeDateTime(value: unknown) {
  const raw = normalizeText(value);
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}
function jsonObject(value: unknown): Record<string, any> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : {};
}

function pickId(item: any) {
  if (typeof item === "string" || typeof item === "number") return normalizeText(item);
  return normalizeText(item?.id ?? item?._id ?? item?.identifier);
}

function pickName(item: any) {
  return normalizeText(item?.name ?? item?.legalName ?? item?.tradeName ?? item?.description);
}

function isOpaqueFieldControlEnvironment(value: unknown) {
  const raw = normalizeText(value);
  if (!raw) return false;
  const isReference = (candidate: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?::[a-z0-9_-]+)?$/i.test(candidate);
  if (isReference(raw)) return true;
  try {
    const decoded = Buffer.from(raw, "base64").toString("utf8").trim();
    return isReference(decoded);
  } catch {
    return false;
  }
}

function fieldControlEquipmentEnvironment(
  equipment: any,
  environmentNameByLocationId: Map<string, string>,
) {
  const directNames = [
    equipment?.location?.name,
    equipment?.location?.description,
    equipment?.locationName,
    equipment?.environment?.name,
    equipment?.environment?.description,
    equipment?.environmentName,
    equipment?.room?.name,
    equipment?.roomName,
    typeof equipment?.location === "string" ? equipment.location : "",
  ];
  for (const candidate of directNames) {
    const name = normalizeText(candidate);
    if (name && !isOpaqueFieldControlEnvironment(name)) return name;
  }

  const locationId = pickId(equipment?.location)
    || normalizeText(equipment?.locationId ?? equipment?.siteId);
  const mappedName = locationId ? normalizeText(environmentNameByLocationId.get(locationId)) : "";
  return mappedName && !isOpaqueFieldControlEnvironment(mappedName) ? mappedName : "";
}

let lastFieldControlRequestAt = 0;

async function fetchJson(path: string, apiKey: string) {
  const maxRateLimitRetries = 2;
  for (let attempt = 0; attempt <= maxRateLimitRetries; attempt += 1) {
    const pacingWait = Math.max(0, 1050 - (Date.now() - lastFieldControlRequestAt));
    if (pacingWait > 0) await new Promise(resolve => setTimeout(resolve, pacingWait));
    lastFieldControlRequestAt = Date.now();
    const res = await fetch(`${BASE}${path}`, {
      headers: { "X-Api-Key": apiKey, "Content-Type": "application/json", "User-Agent": "DBS-CONTROL/1.0" },
    });

    if (res.status !== 429 || attempt === maxRateLimitRetries) {
      const raw = await res.text();
      let data: any = null;
      try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
      return { res, data };
    }

    const retryAfterHeader = res.headers.get("Retry-After");
    const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : NaN;
    const retryAfterDate = retryAfterHeader && !Number.isFinite(retryAfterSeconds)
      ? Date.parse(retryAfterHeader) - Date.now()
      : NaN;
    const serverDelay = Number.isFinite(retryAfterSeconds)
      ? retryAfterSeconds * 1000
      : retryAfterDate;
    const exponentialDelay = Math.min(4000, 750 * (2 ** attempt));
    const retryDelay = Number.isFinite(serverDelay) && serverDelay > 0
      ? Math.min(8000, serverDelay)
      : exponentialDelay;
    await new Promise(resolve => setTimeout(resolve, retryDelay));
  }

  throw new Error(`FieldControl ${path}: não foi possível concluir a requisição após tentativas de limite de taxa.`);
}

async function listAll(path: string, apiKey: string, maxPages = 30) {
  const out: any[] = [];
  let totalCount: number | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    const offset = page * 100;
    const { res, data } = await fetchJson(`${path}?limit=100&offset=${offset}`, apiKey);
    if (!res.ok) {
      throw new Error(`FieldControl ${path}: HTTP ${res.status} na página ${page + 1}; importação parcial bloqueada (${out.length} registros recebidos).`);
    }
    const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
    out.push(...items);
    totalCount = typeof data?.totalCount === "number" ? data.totalCount : totalCount;
    if (items.length < 100 || (totalCount != null && out.length >= totalCount)) {
      return { items: out, totalCount };
    }
    if (page === maxPages - 1) {
      throw new Error(`FieldControl ${path}: limite de ${maxPages} páginas atingido; importação parcial bloqueada (${out.length}${totalCount == null ? "" : ` de ${totalCount}`} registros).`);
    }
  }
  return { items: out, totalCount };
}

function addressFromCustomer(customer: any) {
  const a = jsonObject(customer?.address ?? customer?.primaryLocation?.address ?? customer?.location?.address);
  return {
    zipCode: normalizeText(a.zipCode ?? a.postalCode ?? a.cep).replace(/\D/g, ""),
    street: normalizeText(a.street ?? a.logradouro ?? a.address),
    number: normalizeText(a.number ?? a.numero),
    complement: normalizeText(a.complement ?? a.complemento),
    neighborhood: normalizeText(a.neighborhood ?? a.bairro),
    city: normalizeText(a.city ?? a.cidade),
    state: normalizeText(a.state ?? a.uf ?? a.stateCode),
    coords: a.coords ?? null,
  };
}

function contactFromCustomer(customer: any) {
  const contacts = Array.isArray(customer?.contacts) ? customer.contacts : [];
  const first = jsonObject(contacts[0]);
  const contact = jsonObject(customer?.contact);
  return {
    contact_name: normalizeText(customer?.contactName ?? first.name ?? customer?.responsibleName),
    contact_phone: normalizeText(customer?.phone ?? customer?.phoneNumber ?? contact.phone ?? first.phone ?? first.mobile),
    contact_email: normalizeText(customer?.email ?? customer?.emailAddress ?? contact.email ?? first.email),
  };
}

function locationListFromCustomer(customer: any) {
  const raw = customer?.locations ?? customer?.sites ?? customer?.addresses;
  if (Array.isArray(raw) && raw.length) return raw;
  const primary = customer?.primaryLocation ?? customer?.location;
  if (primary && typeof primary === "object") return [primary];
  return [];
}

function equipmentListFromCustomer(customer: any) {
  const direct = customer?.equipments ?? customer?.equipment ?? customer?.assets;
  const out = Array.isArray(direct) ? [...direct] : [];
  for (const location of locationListFromCustomer(customer)) {
    const nested = location?.equipments ?? location?.equipment ?? location?.assets;
    if (Array.isArray(nested)) out.push(...nested);
  }
  const seen = new Set<string>();
  return out.filter((eq: any) => {
    const id = pickId(eq);
    if (!id) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function detailPayload(value: any) {
  return value?.customer ?? value?.data ?? value;
}

function externalOrderCustomerId(order: any) {
  const candidates = [
    order?.customer,
    order?.customerId,
    order?.client,
    order?.clientId,
    order?.customer?.id,
    order?.customer?.identifier,
    order?.location?.customer,
    order?.location?.customerId,
  ];
  for (const candidate of candidates) {
    const id = pickId(candidate);
    if (id) return id;
    if (typeof candidate === "string" && normalizeText(candidate)) return normalizeText(candidate);
  }
  return "";
}

function externalOrderCustomerName(order: any) {
  const candidates = [
    order?.customer?.name,
    order?.customer?.legalName,
    order?.customer?.tradeName,
    order?.client?.name,
    order?.client?.legalName,
    order?.client?.tradeName,
    order?.customerName,
    order?.clientName,
  ];
  return candidates.map(normalizeText).find(Boolean) || "";
}

async function getIntegration(companyId: string) {
  const { data, error } = await supabaseAdmin
    .from("dbs_control_integrations")
    .select("id, api_key, status, last_test_at, last_sync_at, last_sync_status, last_sync_summary")
    .eq("company_id", companyId)
    .eq("provider", "fieldcontrol")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

export const getFieldControlIntegrationStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = await requireDbsControlAdmin(context);
    const integration = await getIntegration(user.company_id as string);
    return {
      configured: !!integration?.api_key,
      status: integration?.status ?? "inativo",
      last_test_at: integration?.last_test_at ?? null,
      last_sync_at: integration?.last_sync_at ?? null,
      last_sync_status: integration?.last_sync_status ?? null,
      last_sync_summary: integration?.last_sync_summary ?? {},
    };
  });

export const saveFieldControlApiKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { apiKey: string }) => {
    const apiKey = normalizeText(input?.apiKey);
    if (!apiKey || apiKey.length < 10) throw new Error("Informe uma chave de API FieldControl válida.");
    return { apiKey };
  })
  .handler(async ({ context, data }) => {
    const user = await requireDbsControlAdmin(context);
    const companyId = user.company_id as string;
    const { error } = await supabaseAdmin
      .from("dbs_control_integrations")
      .upsert({
        company_id: companyId,
        provider: "fieldcontrol",
        api_key: data.apiKey,
        status: "ativo",
        updated_by_user_id: user.id,
        updated_at: new Date().toISOString(),
      }, { onConflict: "company_id,provider" });
    if (error) throw new Error(error.message);
    return { ok: true, configured: true };
  });

export const testFieldControlConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = await requireDbsControlAdmin(context);
    const companyId = user.company_id as string;
    const integration = await getIntegration(companyId);
    if (!integration?.api_key) throw new Error("A chave de API do FieldControl ainda não foi configurada.");

    const started = Date.now();
    const { res, data } = await fetchJson("/customers?limit=1&offset=0", integration.api_key);
    const now = new Date().toISOString();
    if (!res.ok) {
      await supabaseAdmin.from("dbs_control_integrations").update({
        status: "inativo",
        last_test_at: now,
        last_sync_status: `teste_falhou_${res.status}`,
        updated_by_user_id: user.id,
        updated_at: now,
      }).eq("id", integration.id);
      throw new Error(`FieldControl recusou a conexão (HTTP ${res.status}).`);
    }

    await supabaseAdmin.from("dbs_control_integrations").update({
      status: "ativo",
      last_test_at: now,
      last_sync_status: "conexao_ok",
      updated_by_user_id: user.id,
      updated_at: now,
    }).eq("id", integration.id);

    return {
      ok: true,
      elapsed_ms: Date.now() - started,
      customers_available: typeof data?.totalCount === "number" ? data.totalCount : undefined,
    };
  });

async function fetchAllSupabaseRowsById(table: string) {
  const pageSize = 1000;
  const rows: any[] = [];
  let cursor: string | null = null;

  for (;;) {
    let query = (supabaseAdmin as any)
      .from(table)
      .select("*")
      .order("id", { ascending: true })
      .limit(pageSize);
    if (cursor) query = query.gt("id", cursor);

    const { data, error } = await query;
    if (error) throw new Error(error.message);
    const page = (data ?? []) as any[];
    if (!page.length) break;
    rows.push(...page);

    const nextCursor = String(page[page.length - 1]?.id ?? "");
    if (!nextCursor || nextCursor === cursor) throw new Error(`Cursor de paginação não avançou para ${table}.`);
    cursor = nextCursor;
    if (page.length < pageSize) break;
  }

  return { data: rows, error: null };
}

async function fetchAllSupabaseWorkOrderEquipmentLinks() {
  const pageSize = 1000;
  const rows: any[] = [];
  let cursorWorkOrder: string | null = null;
  let cursorEquipment: string | null = null;

  for (;;) {
    let query = (supabaseAdmin as any)
      .from("dbs_control_work_order_equipment")
      .select("*")
      .order("work_order_id", { ascending: true })
      .order("equipment_id", { ascending: true })
      .limit(pageSize);

    if (cursorWorkOrder && cursorEquipment) {
      query = query.or(
        `work_order_id.gt.${cursorWorkOrder},and(work_order_id.eq.${cursorWorkOrder},equipment_id.gt.${cursorEquipment})`,
      );
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message);
    const page = (data ?? []) as any[];
    if (!page.length) break;
    rows.push(...page);

    const last = page[page.length - 1];
    const nextWorkOrder = String(last?.work_order_id ?? "");
    const nextEquipment = String(last?.equipment_id ?? "");
    if (!nextWorkOrder || !nextEquipment || (nextWorkOrder === cursorWorkOrder && nextEquipment === cursorEquipment)) {
      throw new Error("Cursor de paginação não avançou para dbs_control_work_order_equipment.");
    }
    cursorWorkOrder = nextWorkOrder;
    cursorEquipment = nextEquipment;
    if (page.length < pageSize) break;
  }

  return { data: rows, error: null };
}

export const getFieldControlImportedState = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = await requireDbsControlAdmin(context);
    const companyId = user.company_id as string;
    const integration = await getIntegration(companyId);
    if (!integration?.api_key) throw new Error("Configure a chave de API do FieldControl antes de carregar a base.");

    const [clientsResult, sitesResult, equipmentResult, servicesResult, ordersResult, linksResult] = await Promise.all([
      fetchAllSupabaseRowsById("dbs_control_clients"),
      fetchAllSupabaseRowsById("dbs_control_sites"),
      fetchAllSupabaseRowsById("dbs_control_equipment"),
      fetchAllSupabaseRowsById("dbs_control_service_catalog"),
      fetchAllSupabaseRowsById("dbs_control_work_orders"),
      fetchAllSupabaseWorkOrderEquipmentLinks(),
    ]);
    for (const result of [clientsResult, sitesResult, equipmentResult, servicesResult, ordersResult, linksResult]) {
      const error = (result as { error?: unknown }).error;
      if (error) {
        throw new Error(error instanceof Error ? error.message : String((error as { message?: unknown })?.message || error));
      }
    }

    const employeesResult = await listAll("/employees", integration.api_key);
    const localEmployeeByExternal = new Map<string, any>();
    const localEmployees = await supabaseAdmin.from("rh_employees")
      .select("id,source_key,full_name,registration_data")
      .eq("source_system", "fieldcontrol");
    if (localEmployees.error) throw new Error(localEmployees.error.message);
    for (const employee of localEmployees.data ?? []) localEmployeeByExternal.set(String(employee.source_key), employee);

    const technicianMap = new Map<string, any>();
    for (const employee of employeesResult.items) {
      const externalId = pickId(employee);
      const local = localEmployeeByExternal.get(externalId);
      const tech = {
        id: local?.id || externalId,
        employeeId: local?.id || null,
        nome: pickName(employee) || local?.full_name || "Técnico FieldControl",
        email: normalizeText(employee.email ?? employee.emailAddress) || "",
        fone: normalizeText(employee.phone ?? employee.mobile) || "",
        posicao: normalizeText(employee.position ?? employee.role ?? "Técnico FieldControl"),
        fieldControlId: externalId,
      };
      if (!tech.id) continue;
      const key = String(tech.employeeId || tech.fieldControlId || tech.nome).trim().toLowerCase();
      if (!technicianMap.has(key)) technicianMap.set(key, tech);
    }
    const technicians = Array.from(technicianMap.values());

    const clients = (clientsResult.data ?? []).map((client: any) => ({
      id: client.id,
      nome: client.trade_name || client.legal_name,
      nomeFantasia: client.trade_name || "",
      razaoSocial: client.legal_name,
      cnpj: client.cnpj || "",
      email: client.email || "",
      telefone: client.phone || "",
      observacoes: client.notes || "",
      endereco: "",
      origem: "FieldControl",
    }));
    const sites = sitesResult.data ?? [];
    const siteById = new Map(sites.map((site: any) => [String(site.id), site]));
    const clientById = new Map(clients.map((client: any) => [String(client.id), client]));
    for (const site of sites) {
      const client = clientById.get(String(site.client_id));
      if (!client) continue;
      const address: any = site.address_json ?? {};
      const addressText = [
        address.street,
        address.number,
        address.complement,
        address.neighborhood,
        address.city,
        address.state,
        address.zipCode ? `CEP ${address.zipCode}` : ""
      ].filter(Boolean).join(", ");
      if (!client.endereco || typeof client.endereco !== "string") client.endereco = addressText;
      if (!client.contato) client.contato = site.contact_name || "";
      if (!client.telefone) client.telefone = site.contact_phone || "";
      if (!client.email) client.email = site.contact_email || "";
    }

    const equipment = (equipmentResult.data ?? []).map((eq: any) => ({
      id: eq.id,
      clienteId: eq.client_id,
      siteId: eq.site_id,
      tag: eq.tag_code || "",
      tipo: eq.equipment_type || "",
      marca: eq.brand || "",
      modelo: eq.model || "",
      serie: eq.serial_number || "",
      capacidade: eq.capacity || "",
      localizacao: eq.environment || (eq.site_id ? siteById.get(String(eq.site_id))?.name : "") || "",
      dataInstalacao: eq.installation_date || "",
      observacoes: eq.technical_notes || "",
      status: eq.status || "ativo",
      origem: "FieldControl",
    }));
    const equipmentIdsByOrder = new Map<string, string[]>();
    for (const link of linksResult.data ?? []) {
      const list = equipmentIdsByOrder.get(String(link.work_order_id)) ?? [];
      list.push(String(link.equipment_id));
      equipmentIdsByOrder.set(String(link.work_order_id), list);
    }
    const services = (servicesResult.data ?? []).map((service: any) => ({
      id: service.id,
      nome: service.name,
      descricao: service.description || "",
      valor: Number(service.table_value_cents || 0) / 100,
      duracao: service.estimated_hours || 0,
      origem: "FieldControl",
    }));
    const orders = (ordersResult.data ?? []).map((order: any) => ({
      id: order.id,
      clienteId: order.client_id,
      siteId: order.site_id || null,
      tecnicoId: order.assigned_employee_id || null,
      employeeId: order.assigned_employee_id || null,
      servicoId: order.service_id,
      protocolo: order.protocol || "",
      tipo: order.type || "corretiva",
      prioridade: order.priority || "normal",
      status: order.status || "aberta",
      data: order.scheduled_at || "",
      concluidoEm: order.completed_at || "",
      diagnostico: order.technical_opinion || "",
      descricao: order.description || "",
      observacao: order.observation || "",
      equipamentoId: equipmentIdsByOrder.get(String(order.id))?.[0] || null,
      equipamentoIds: equipmentIdsByOrder.get(String(order.id)) || [],
      origem: "FieldControl",
    }));

    return { tecnicos: technicians, clientes: clients, equipamentos: equipment, pecas: [], servicos: services, compras: [], ordens: orders, osHistorico: [] };
  });

export const getFieldControlWorkOrderDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { workOrderId: string }) => ({ workOrderId: normalizeText(input?.workOrderId) }))
  .handler(async ({ context, data }) => {
    const user = await requireDbsControlAdmin(context);
    const companyId = user.company_id as string;
    const integration = await getIntegration(companyId);
    if (!integration?.api_key) throw new Error("Configure a chave de API do FieldControl antes de consultar o histórico.");

    const ref = await supabaseAdmin.from("dbs_control_external_refs")
      .select("external_id,local_id")
      .eq("company_id", companyId)
      .eq("provider", "fieldcontrol")
      .eq("entity_type", "work_order")
      .eq("local_id", data.workOrderId)
      .maybeSingle();
    if (ref.error) throw new Error(ref.error.message);
    if (!ref.data?.external_id) throw new Error("Esta OS não possui vínculo com uma OS do FieldControl.");

    const externalId = String(ref.data.external_id);
    const [tasksRes, commentsRes, materialsRes, formsRes, attachmentsRes] = await Promise.all([
      fetchJson(`/orders/${encodeURIComponent(externalId)}/tasks`, integration.api_key),
      fetchJson(`/orders/${encodeURIComponent(externalId)}/comments`, integration.api_key),
      fetchJson(`/orders/${encodeURIComponent(externalId)}/materials`, integration.api_key),
      fetchJson(`/orders/${encodeURIComponent(externalId)}/forms`, integration.api_key),
      fetchJson(`/orders/${encodeURIComponent(externalId)}/attachments`, integration.api_key),
    ]);

    const unpack = (result: { res: Response; data: any }, label: string) => {
      if (!result.res.ok) throw new Error(`FieldControl ${label}: HTTP ${result.res.status}`);
      return Array.isArray(result.data?.items) ? result.data.items : Array.isArray(result.data) ? result.data : [];
    };
    const details = {
      externalId,
      tasks: unpack(tasksRes, "tasks"),
      comments: unpack(commentsRes, "comments"),
      materials: unpack(materialsRes, "materials"),
      forms: unpack(formsRes, "forms"),
      attachments: unpack(attachmentsRes, "attachments"),
      loadedAt: new Date().toISOString(),
    };

    // Mantém uma trilha local leve. Não baixa arquivos nem duplica materiais:
    // o histórico detalhado fica disponível sob demanda na OS.
    const events = [
      ...details.tasks.map((item: any) => ({ event_type: "fieldcontrol_task", details: item })),
      ...details.comments.map((item: any) => ({ event_type: "fieldcontrol_comment", details: item })),
      ...details.forms.map((item: any) => ({ event_type: "fieldcontrol_form", details: item })),
      ...details.materials.map((item: any) => ({ event_type: "fieldcontrol_material", details: item })),
      ...details.attachments.map((item: any) => ({ event_type: "fieldcontrol_attachment", details: item })),
    ];
    if (events.length) {
      const payload = events.map((event: any) => ({
        work_order_id: data.workOrderId,
        actor_user_id: user.id,
        event_type: event.event_type,
        details: { source: "fieldcontrol", ...event.details },
      }));
      const { error: eventError } = await supabaseAdmin
        .from("dbs_control_work_order_events")
        .upsert(payload, { onConflict: "id" });
      if (eventError) {
        // A consulta continua funcionando mesmo em bases antigas sem suporte completo
        // à trilha detalhada; não bloquear a visualização da OS por isso.
        console.warn("DBS CONTROL: histórico FieldControl não persistido", eventError.message);
      }
    }

    return { ok: true, details };
  });

export const syncFieldControl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { mode?: "preview" | "apply" }) => ({
    mode: input?.mode === "apply" ? "apply" as const : "preview" as const,
  }))
  .handler(async ({ context, data }) => {
    const user = await requireDbsControlAdmin(context);
    const companyId = user.company_id as string;
    const integration = await getIntegration(companyId);
    if (!integration?.api_key) throw new Error("Configure a chave de API do FieldControl antes de sincronizar.");

    const run = await supabaseAdmin.from("dbs_control_sync_runs").insert({
      company_id: companyId,
      provider: "fieldcontrol",
      mode: data.mode,
      status: "running",
      created_by_user_id: user.id,
    }).select("id").single();
    if (run.error) throw new Error(run.error.message);
    const runId = run.data.id;
    const publishProgress = async (status: string, extra: Record<string, any> = {}) => {
      await supabaseAdmin.from("dbs_control_sync_runs").update({ status, summary: { ...summary, ...extra } }).eq("id", runId);
    };

    const errors: string[] = [];
    const summary: Record<string, any> = {
      customers: { fetched: 0, upserted: 0 },
      sites: { fetched: 0, upserted: 0 },
      equipment: { fetched: 0, upserted: 0 },
      services: { fetched: 0, upserted: 0 },
      orders: { fetched: 0, upserted: 0 },
      employees: { fetched: 0 },
      details_attempted: 0,
      details_failed: 0,
    };

    try {
      const customersResult = await listAll("/customers", integration.api_key);
      const servicesResult = await listAll("/services", integration.api_key);
      const employeesResult = await listAll("/employees", integration.api_key);
      const equipmentResult = await listAll("/equipments", integration.api_key);
      const customers = customersResult.items;
      const services = servicesResult.items;
      const employees = employeesResult.items;
      const allEquipment = equipmentResult.items;
      summary.customers.fetched = customers.length;
      summary.services.fetched = services.length;
      summary.employees.fetched = employees.length;
      await publishProgress("running", { stage: "clientes_servicos_tecnicos", progress: 15 });

      const customerByExternal = new Map<string, any>();
      const localClientByExternal = new Map<string, string>();
      const localEmployeeByExternal = new Map<string, string>();

      if (data.mode === "apply") {
        // Identidade do técnico: FieldControl ID é a chave principal.
        // E-mail funciona como segunda chave somente quando houver exatamente um
        // funcionário local compatível. Nunca usamos apenas o nome para unir pessoas.
        const localEmployeesResult = await supabaseAdmin.from("rh_employees")
          .select("id,source_key,full_name,registration_data")
          .eq("source_system", "fieldcontrol");
        if (localEmployeesResult.error) throw new Error(localEmployeesResult.error.message);

        const localBySource = new Map<string, any>();
        const localByEmail = new Map<string, any[]>();
        for (const local of localEmployeesResult.data ?? []) {
          if (local.source_key) localBySource.set(String(local.source_key), local);
          const email = normalizeText((local.registration_data as any)?.email).toLowerCase();
          if (email) {
            const bucket = localByEmail.get(email) ?? [];
            bucket.push(local);
            localByEmail.set(email, bucket);
          }
        }

        for (const employee of employees) {
          const externalId = pickId(employee);
          const name = pickName(employee);
          if (!externalId || !name) continue;

          const employeeEmail = normalizeText(employee.email ?? employee.emailAddress).toLowerCase();
          let existingEmployee = localBySource.get(externalId);

          // Se o ID externo mudou, reaproveita um único cadastro pelo e-mail.
          // Se houver mais de um candidato, não escolhe arbitrariamente.
          if (!existingEmployee && employeeEmail) {
            const candidates = localByEmail.get(employeeEmail) ?? [];
            if (candidates.length === 1) existingEmployee = candidates[0];
          }

          const payload = {
            benefit_type: "fieldcontrol",
            full_name: name,
            unit: "DBS AIR",
            fare_cents: 0,
            trips_per_day: 1,
            is_active: true,
            registration_data: {
              source: "FieldControl",
              fieldControlId: externalId,
              email: normalizeText(employee.email ?? employee.emailAddress),
              phone: normalizeText(employee.phone ?? employee.mobile),
              position: normalizeText(employee.position ?? employee.role ?? "Técnico FieldControl"),
            },
            source_system: "fieldcontrol",
            source_key: externalId,
            updated_at: new Date().toISOString(),
          };
          let localEmployeeId = existingEmployee?.id as string | undefined;
          if (localEmployeeId) {
            const { error } = await supabaseAdmin.from("rh_employees").update(payload).eq("id", localEmployeeId);
            if (error) throw new Error(error.message);
          } else {
            const { data: inserted, error } = await supabaseAdmin.from("rh_employees").insert(payload).select("id").single();
            if (error) throw new Error(error.message);
            localEmployeeId = inserted.id;
          }
          localEmployeeByExternal.set(externalId, localEmployeeId);
        }
      }

      for (const c of customers) {
        const externalId = pickId(c);
        const name = pickName(c);
        if (!externalId || !name) continue;
        customerByExternal.set(externalId, c);

        if (data.mode === "preview") continue;

        const existingRef = await supabaseAdmin
          .from("dbs_control_external_refs")
          .select("local_id")
          .eq("company_id", companyId)
          .eq("provider", "fieldcontrol")
          .eq("entity_type", "client")
          .eq("external_id", externalId)
          .maybeSingle();
        if (existingRef.error) throw new Error(existingRef.error.message);

        const address = addressFromCustomer(c);
        const contact = contactFromCustomer(c);
        let localId = existingRef.data?.local_id as string | null | undefined;

        if (localId) {
          const { error } = await supabaseAdmin.from("dbs_control_clients").update({
            legal_name: normalizeText(c.legalName ?? name),
            trade_name: normalizeText(c.tradeName ?? name) || null,
            cnpj: normalizeText(c.cnpj ?? c.document ?? c.taxId ?? c.documentNumber) || null,
            phone: contact.contact_phone || null,
            email: contact.contact_email || null,
            notes: normalizeText(c.notes ?? c.observations) || null,
            updated_at: new Date().toISOString(),
          }).eq("id", localId);
          if (error) throw new Error(error.message);
        } else {
          const { data: inserted, error } = await supabaseAdmin.from("dbs_control_clients").insert({
            legal_name: normalizeText(c.legalName ?? name),
            trade_name: normalizeText(c.tradeName ?? name) || null,
            cnpj: normalizeText(c.cnpj ?? c.document ?? c.taxId) || null,
            phone: contact.contact_phone || null,
            email: contact.contact_email || null,
            notes: normalizeText(c.notes ?? c.observations) || null,
          }).select("id").single();
          if (error) throw new Error(error.message);
          localId = inserted.id;
        }

        const { error: refUpsertError } = await supabaseAdmin.from("dbs_control_external_refs").upsert({
          company_id: companyId,
          provider: "fieldcontrol",
          entity_type: "client",
          external_id: externalId,
          local_id: localId,
          metadata: { name },
          updated_at: new Date().toISOString(),
        }, { onConflict: "company_id,provider,entity_type,external_id" });
        if (refUpsertError) throw new Error(refUpsertError.message);
        localClientByExternal.set(externalId, localId as string);
        summary.customers.upserted += 1;


      }

      // A API oficial expõe localizações e equipamentos como recursos próprios.
      const equipmentByCustomer = new Map<string, any[]>();
      const equipmentLocalByExternal = new Map<string, string>();
      const localSiteByExternal = new Map<string, string>();
      const environmentNameByLocationId = new Map<string, string>();
      for (const eq of allEquipment) {
        const customerId = pickId(eq?.customer) || normalizeText(eq?.customerId ?? eq?.clientId ?? eq?.client?.id);
        if (!customerId) continue;
        const list = equipmentByCustomer.get(customerId) ?? [];
        list.push(eq);
        equipmentByCustomer.set(customerId, list);
      }

      for (const c of customers) {
        const externalCustomerId = pickId(c);
        if (!externalCustomerId) continue;

        let locations: any[] = [];
        try {
          const locationResult = await listAll(
            `/customers/${encodeURIComponent(externalCustomerId)}/locations`,
            integration.api_key
          );
          locations = locationResult.items;
        } catch {
          summary.details_failed += 1;
        }
        summary.details_attempted += 1;

        const details = equipmentByCustomer.get(externalCustomerId) ?? [];

        if (locations.length) {
          summary.sites.fetched += locations.length;
          if (data.mode === "apply") {
            const localClientId = localClientByExternal.get(externalCustomerId);
            if (localClientId) {
              for (let index = 0; index < locations.length; index += 1) {
                const location = locations[index];
                const locationId = pickId(location) || `location:${externalCustomerId}:${index}`;
                const locationName = normalizeText(location?.name ?? location?.description);
                if (locationName && !isOpaqueFieldControlEnvironment(locationName)) {
                  environmentNameByLocationId.set(locationId, locationName);
                }
                const locationRef = await supabaseAdmin
                  .from("dbs_control_external_refs")
                  .select("local_id")
                  .eq("company_id", companyId)
                  .eq("provider", "fieldcontrol")
                  .eq("entity_type", "site")
                  .eq("external_id", locationId)
                  .maybeSingle();
                if (locationRef.error) throw new Error(locationRef.error.message);

                const address = addressFromCustomer(location);
                const contact = contactFromCustomer({
                  ...c,
                  ...location,
                  address: location?.address ?? c?.address,
                });
                const siteName = normalizeText(location?.name ?? location?.description) || (index === 0 ? "Local principal" : `Local ${index + 1}`);
                let siteId = locationRef.data?.local_id as string | null | undefined;

                if (siteId) {
                  const { error } = await supabaseAdmin.from("dbs_control_sites").update({
                    client_id: localClientId,
                    name: siteName,
                    address_json: address,
                    contact_name: contact.contact_name || null,
                    contact_phone: contact.contact_phone || null,
                    contact_email: contact.contact_email || null,
                    updated_at: new Date().toISOString(),
                  }).eq("id", siteId).eq("client_id", localClientId);
                  if (error) throw new Error(error.message);
                } else {
                  const { data: site, error } = await supabaseAdmin.from("dbs_control_sites").insert({
                    client_id: localClientId,
                    name: siteName,
                    address_json: address,
                    contact_name: contact.contact_name || null,
                    contact_phone: contact.contact_phone || null,
                    contact_email: contact.contact_email || null,
                  }).select("id").single();
                  if (error) throw new Error(error.message);
                  siteId = site.id;
                }

                localSiteByExternal.set(locationId, siteId as string);
                const { error: refUpsertError } = await supabaseAdmin.from("dbs_control_external_refs").upsert({
                  company_id: companyId,
                  provider: "fieldcontrol",
                  entity_type: "site",
                  external_id: locationId,
                  local_id: siteId,
                  metadata: { client_external_id: externalCustomerId, name: siteName },
                  updated_at: new Date().toISOString(),
                }, { onConflict: "company_id,provider,entity_type,external_id" });
                if (refUpsertError) throw new Error(refUpsertError.message);
                summary.sites.upserted += 1;
              }
            }
          }
        }

        if (!details.length) continue;
        summary.equipment.fetched += details.length;
        if (data.mode === "preview") continue;

        const localClientId = localClientByExternal.get(externalCustomerId);
        if (!localClientId) continue;

        for (const eq of details) {
          const externalId = pickId(eq);
          if (!externalId) continue;
          const eqRef = await supabaseAdmin
            .from("dbs_control_external_refs")
            .select("local_id")
            .eq("company_id", companyId)
            .eq("provider", "fieldcontrol")
            .eq("entity_type", "equipment")
            .eq("external_id", externalId)
            .maybeSingle();
          if (eqRef.error) throw new Error(eqRef.error.message);

          const equipmentLocationExternalId = pickId(eq?.location) || normalizeText(eq?.locationId ?? eq?.siteId);
          const payload = {
            client_id: localClientId,
            site_id: equipmentLocationExternalId ? (localSiteByExternal.get(equipmentLocationExternalId) ?? null) : null,
            tag_code: normalizeText(eq.qrCode ?? eq.name ?? eq.number) || null,
            equipment_type: normalizeText(eq.type?.name ?? eq.type?.id ?? eq.type) || null,
            brand: normalizeText(eq.brand ?? eq.manufacturer) || null,
            model: normalizeText(eq.model ?? eq.modelName) || null,
            serial_number: normalizeText(eq.number ?? eq.serialNumber ?? eq.serial ?? eq.serie) || null,
            capacity: normalizeText(eq.capacity ?? eq.capacityValue) || null,
            // Nunca grave o ID externo de uma localização no campo exibido como ambiente.
            // Se a API não devolver o nome legível, preserve o valor atual do equipamento.
            ...(fieldControlEquipmentEnvironment(eq, environmentNameByLocationId)
              ? { environment: fieldControlEquipmentEnvironment(eq, environmentNameByLocationId) }
              : {}),
            installation_date: normalizeDate(eq.installationDate ?? eq.installedAt ?? eq.createdAt),
            technical_notes: normalizeText(eq.notes ?? eq.observations) || null,
            updated_at: new Date().toISOString(),
          };
          let localId = eqRef.data?.local_id as string | null | undefined;
          if (localId) {
            const { error } = await supabaseAdmin.from("dbs_control_equipment").update(payload).eq("id", localId).eq("client_id", localClientId);
            if (error) throw new Error(error.message);
          } else {
            const { data: inserted, error } = await supabaseAdmin.from("dbs_control_equipment").insert(payload).select("id").single();
            if (error) throw new Error(error.message);
            localId = inserted.id;
          }
          const { error: refUpsertError } = await supabaseAdmin.from("dbs_control_external_refs").upsert({
            company_id: companyId,
            provider: "fieldcontrol",
            entity_type: "equipment",
            external_id: externalId,
            local_id: localId,
            metadata: { client_external_id: externalCustomerId },
            updated_at: new Date().toISOString(),
          }, { onConflict: "company_id,provider,entity_type,external_id" });
          if (refUpsertError) throw new Error(refUpsertError.message);
          equipmentLocalByExternal.set(externalId, localId as string);
          summary.equipment.upserted += 1;
        }
      }

      await publishProgress("running", { stage: "clientes_locais_equipamentos", progress: 55 });

      if (data.mode === "apply") {
        for (const s of services) {
          const externalId = pickId(s);
          const name = pickName(s);
          if (!externalId || !name) continue;
          const ref = await supabaseAdmin
            .from("dbs_control_external_refs")
            .select("local_id")
            .eq("company_id", companyId)
            .eq("provider", "fieldcontrol")
            .eq("entity_type", "service")
            .eq("external_id", externalId)
            .maybeSingle();
          if (ref.error) throw new Error(ref.error.message);
          const payload = {
            name,
            description: normalizeText(s.description) || null,
            estimated_hours: Number(s.duration ?? s.estimatedHours ?? 0) || null,
            table_value_cents: Number(s.value ?? s.price ?? 0) ? Math.round(Number(s.value ?? s.price) * 100) : null,
            updated_at: new Date().toISOString(),
          };
          let localId = ref.data?.local_id as string | null | undefined;
          if (localId) {
            const { error } = await supabaseAdmin.from("dbs_control_service_catalog").update(payload).eq("id", localId);
            if (error) throw new Error(error.message);
          } else {
            const { data: inserted, error } = await supabaseAdmin.from("dbs_control_service_catalog").insert(payload).select("id").single();
            if (error) throw new Error(error.message);
            localId = inserted.id;
          }
          const { error: refUpsertError } = await supabaseAdmin.from("dbs_control_external_refs").upsert({
            company_id: companyId,
            provider: "fieldcontrol",
            entity_type: "service",
            external_id: externalId,
            local_id: localId,
            metadata: {},
            updated_at: new Date().toISOString(),
          }, { onConflict: "company_id,provider,entity_type,external_id" });
          if (refUpsertError) throw new Error(refUpsertError.message);
          summary.services.upserted += 1;
        }
      }

      await publishProgress("running", { stage: "servicos", progress: 65 });

      // GET /orders é usado apenas se a conta/API permitir a listagem.
      try {
        const ordersResult = await listAll("/orders", integration.api_key, 30);
        const orders = ordersResult.items;
        summary.orders.fetched = orders.length;
        if (data.mode === "apply") {
          // Aplicação em lote: a API do FieldControl é limitada a ~1 req/s,
          // portanto não podemos fazer 3 consultas ao Supabase para cada uma das 1.434 OS.
          // Pré-carregamos as referências e gravamos em lotes para a sincronização terminar
          // em segundos/minutos, sem perder os vínculos.
          const [orderRefsResult, serviceRefsResult, existingOrdersResult] = await Promise.all([
            supabaseAdmin.from("dbs_control_external_refs")
              .select("external_id,local_id")
              .eq("company_id", companyId)
              .eq("provider", "fieldcontrol")
              .eq("entity_type", "work_order"),
            supabaseAdmin.from("dbs_control_external_refs")
              .select("external_id,local_id")
              .eq("company_id", companyId)
              .eq("provider", "fieldcontrol")
              .eq("entity_type", "service"),
            supabaseAdmin.from("dbs_control_work_orders")
              .select("id,protocol"),
          ]);
          if (orderRefsResult.error) throw new Error(orderRefsResult.error.message);
          if (serviceRefsResult.error) throw new Error(serviceRefsResult.error.message);
          if (existingOrdersResult.error) throw new Error(existingOrdersResult.error.message);

          const protocolOwnerByValue = new Map<string, string>(
            (existingOrdersResult.data ?? [])
              .filter((row: any) => normalizeText(row.protocol))
              .map((row: any) => [normalizeText(row.protocol), String(row.id)])
          );

          const orderLocalByExternal = new Map<string,string>(
            (orderRefsResult.data ?? []).map((row: any) => [String(row.external_id), String(row.local_id)])
          );
          const serviceLocalByExternal = new Map<string,string>(
            (serviceRefsResult.data ?? []).map((row: any) => [String(row.external_id), String(row.local_id)])
          );

          const workOrders: any[] = [];
          const workOrderRefs: any[] = [];
          const equipmentLinks: Array<{work_order_id:string; equipment_id:string}> = [];

          for (const order of orders) {
            const externalId = pickId(order);
            const externalCustomerId = externalOrderCustomerId(order);
            const customerName = externalOrderCustomerName(order);
            let localClientId = externalCustomerId ? localClientByExternal.get(externalCustomerId) : undefined;

            // Algumas contas do FieldControl devolvem a OS com o cliente expandido
            // ou apenas com o nome. Tenta o ID primeiro e depois o nome normalizado.
            if (!localClientId && customerName) {
              const normalizedCustomer = normalizeKey(customerName);
              for (const [externalId, customer] of customerByExternal.entries()) {
                if (normalizeKey(pickName(customer)) === normalizedCustomer) {
                  localClientId = localClientByExternal.get(externalId);
                  if (localClientId) break;
                }
              }
            }
            if (!externalId || !localClientId) {
              errors.push(`OS ${externalId || "sem ID"} ignorada: cliente do FieldControl não foi localizado no DBS CONTROL.`);
              continue;
            }

            const serviceExternalId = pickId(order?.service) || normalizeText(order?.serviceId);
            const serviceId = serviceExternalId ? (serviceLocalByExternal.get(serviceExternalId) ?? null) : null;
            const localId = orderLocalByExternal.get(externalId) || crypto.randomUUID();
            const firstTask = Array.isArray(order?.tasks) ? (order.tasks[0] ?? {}) : {};
            const taskEmployeeId = pickId(firstTask?.employee) || normalizeText(firstTask?.employeeId) || pickId(order?.employee) || normalizeText(order?.employeeId);
            const assignedEmployeeId = taskEmployeeId ? (localEmployeeByExternal.get(taskEmployeeId) ?? null) : null;
            const orderLocationId = pickId(order?.location) || normalizeText(order?.locationId ?? order?.siteId) || pickId(order?.site) || pickId(order?.address);
            const localSiteId = orderLocationId ? (localSiteByExternal.get(orderLocationId) ?? null) : null;
            let protocol = normalizeText(order.identifier ?? order.code ?? externalId).slice(0, 120) || `OS-${externalId}`;

            // O protocolo é único no DBS CONTROL. Só considera colisão quando
            // pertence a outra OS; a própria OS pode manter seu protocolo.
            if (protocolOwnerByValue.has(protocol) && protocolOwnerByValue.get(protocol) !== localId) {
              const suffix = `-FC-${externalId.slice(-12)}`;
              protocol = `${protocol.slice(0, Math.max(1, 120 - suffix.length))}${suffix}`;
              let n = 2;
              while (protocolOwnerByValue.has(protocol) && protocolOwnerByValue.get(protocol) !== localId) {
                const extra = `-${n++}`;
                protocol = `${protocol.slice(0, Math.max(1, 120 - suffix.length - extra.length))}${suffix}${extra}`;
              }
            }
            protocolOwnerByValue.set(protocol, localId);

            const status = normalizeText(order.status ?? order.state ?? "aberta").toLowerCase();

            workOrders.push({
              id: localId,
              protocol,
              client_id: localClientId,
              site_id: localSiteId,
              assigned_employee_id: assignedEmployeeId,
              service_id: serviceId,
              type: normalizeText(order.type ?? order.service?.name ?? "corretiva").toLowerCase(),
              priority: normalizeText(order.priority ?? "normal").toLowerCase(),
              status,
              scheduled_at: normalizeDateTime(order.scheduledAt ?? order.scheduling?.dateTime ?? (order.scheduling?.date && order.scheduling?.time ? `${order.scheduling.date}T${order.scheduling.time}` : null)),
              completed_at: normalizeDateTime(order.completedAt ?? order.completed_at),
              description: normalizeText(order.description ?? order.request ?? "") || null,
              technical_opinion: normalizeText(order.technicalOpinion ?? order.report ?? "") || null,
              observation: normalizeText(order.observation ?? order.notes ?? "") || null,
              updated_at: new Date().toISOString(),
            });
            workOrderRefs.push({
              company_id: companyId,
              provider: "fieldcontrol",
              entity_type: "work_order",
              external_id: externalId,
              local_id: localId,
              metadata: {},
              updated_at: new Date().toISOString(),
            });

            const orderEquipments = Array.isArray(order?.equipments)
              ? order.equipments
              : Array.isArray(order?.equipment)
                ? order.equipment
                : order?.equipment ? [order.equipment] : [];
            for (const orderEquipment of orderEquipments) {
              const externalEquipmentId = pickId(orderEquipment) || normalizeText(orderEquipment);
              if (!externalEquipmentId) continue;
              // O mapa de equipamentos já foi importado antes desta etapa.
              const equipmentLocal = equipmentLocalByExternal.get(externalEquipmentId);
              if (equipmentLocal) equipmentLinks.push({ work_order_id: localId, equipment_id: equipmentLocal });
            }
          }

          const batchSize = 200;

          // Se uma linha problemática fizer um lote inteiro falhar, divide o lote
          // até isolar a OS problemática. Assim as outras OS continuam entrando.
          const upsertOrdersResilient = async (batch: any[]): Promise<void> => {
            if (!batch.length) return;
            const { error } = await supabaseAdmin.from("dbs_control_work_orders").upsert(batch, { onConflict: "id" });
            if (!error) return;
            if (batch.length === 1) {
              const row = batch[0];
              const fallbackSuffix = `-FC-${String(row.id).replace(/-/g, "").slice(-12)}`;
              const fallbackProtocol = `${String(row.protocol || "OS").slice(0, Math.max(1, 120 - fallbackSuffix.length))}${fallbackSuffix}`;
              const retry = await supabaseAdmin.from("dbs_control_work_orders")
                .upsert([{ ...row, protocol: fallbackProtocol }], { onConflict: "id" });
              if (retry.error) {
                errors.push(`OS ${row.id} não importada: ${retry.error.message}`);
                return;
              }
              protocolOwnerByValue.set(fallbackProtocol, String(row.id));
              return;
            }
            const middle = Math.ceil(batch.length / 2);
            await upsertOrdersResilient(batch.slice(0, middle));
            await upsertOrdersResilient(batch.slice(middle));
          };

          for (let i = 0; i < workOrders.length; i += batchSize) {
            const batch = workOrders.slice(i, i + batchSize);
            await upsertOrdersResilient(batch);
            const done = Math.min(i + batch.length, workOrders.length);
            const progress = Math.min(98, 70 + Math.round((done / Math.max(workOrders.length, 1)) * 28));
            await publishProgress("running", { stage: "ordens", progress, orders_processed: done, orders_total: workOrders.length });
          }

          for (let i = 0; i < workOrderRefs.length; i += batchSize) {
            const batch = workOrderRefs.slice(i, i + batchSize);
            const { error } = await supabaseAdmin.from("dbs_control_external_refs")
              .upsert(batch, { onConflict: "company_id,provider,entity_type,external_id" });
            if (error) throw new Error(error.message);
          }

          if (equipmentLinks.length) {
            for (let i = 0; i < equipmentLinks.length; i += batchSize) {
              const batch = equipmentLinks.slice(i, i + batchSize);
              const { error } = await supabaseAdmin.from("dbs_control_work_order_equipment")
                .upsert(batch, { onConflict: "work_order_id,equipment_id" });
              if (error) throw new Error(error.message);
            }
          }

          summary.orders.upserted = workOrders.length;
        }
      } catch (orderError) {
        errors.push(orderError instanceof Error ? orderError.message : "Não foi possível listar as OS do FieldControl.");
      }

      const status = errors.length ? "partial" : "success";
      const finishedAt = new Date().toISOString();
      await supabaseAdmin.from("dbs_control_sync_runs").update({
        status,
        finished_at: finishedAt,
        summary,
        errors,
      }).eq("id", runId);

      await supabaseAdmin.from("dbs_control_integrations").update({
        last_sync_at: finishedAt,
        last_sync_status: status,
        last_sync_summary: summary,
        updated_by_user_id: user.id,
        updated_at: finishedAt,
      }).eq("id", integration.id);

      return { ok: true, run_id: runId, mode: data.mode, status, summary, errors };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Falha na sincronização FieldControl.";
      errors.push(message);
      const finishedAt = new Date().toISOString();
      await supabaseAdmin.from("dbs_control_sync_runs").update({
        status: "error",
        finished_at: finishedAt,
        summary,
        errors,
      }).eq("id", runId);
      await supabaseAdmin.from("dbs_control_integrations").update({
        last_sync_at: finishedAt,
        last_sync_status: "error",
        last_sync_summary: summary,
        updated_by_user_id: user.id,
        updated_at: finishedAt,
      }).eq("id", integration.id);
      throw new Error(message);
    }
  });

/**
 * Reconcilia somente o nome do ambiente em equipamentos já existentes.
 * Não cria clientes/equipamentos, não altera OS nem vínculos operacionais.
 * A correspondência exige cliente identificado e TAG/série exata e única.
 */
export const reconcileFieldControlEquipmentEnvironments = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { mode?: "preview" | "apply" }) => ({
    mode: input?.mode === "apply" ? "apply" as const : "preview" as const,
  }))
  .handler(async ({ context, data }) => {
    const user = await requireDbsControlAdmin(context);
    const companyId = user.company_id as string;
    const integration = await getIntegration(companyId);
    if (!integration?.api_key || integration.status !== "ativo") {
      throw new Error("Configure e teste a chave API do FieldControl antes de recuperar os nomes dos ambientes.");
    }

    const run = await supabaseAdmin.from("dbs_control_sync_runs").insert({
      company_id: companyId,
      provider: "fieldcontrol",
      mode: data.mode,
      status: "running",
      created_by_user_id: user.id,
    }).select("id").single();
    if (run.error) throw new Error(run.error.message);

    const runId = String(run.data.id);
    const errors: string[] = [];
    const summary: Record<string, any> = {
      customers_fetched: 0,
      equipment_fetched: 0,
      customers_matched: 0,
      equipment_matched: 0,
      environments_resolved: 0,
      updated: 0,
      unresolved: 0,
      ambiguous: 0,
      skipped_readable: 0,
      samples: [],
    };

    try {
      const [
        customersResult,
        externalEquipmentResult,
        clientsResult,
        localEquipmentResult,
        clientRefsResult,
        equipmentRefsResult,
      ] = await Promise.all([
        listAll("/customers", integration.api_key),
        listAll("/equipments", integration.api_key),
        supabaseAdmin.from("dbs_control_clients").select("id,legal_name,trade_name,cnpj"),
        supabaseAdmin.from("dbs_control_equipment")
          .select("id,client_id,tag_code,serial_number,environment"),
        supabaseAdmin.from("dbs_control_external_refs")
          .select("external_id,local_id")
          .eq("company_id", companyId)
          .eq("provider", "fieldcontrol")
          .eq("entity_type", "client"),
        supabaseAdmin.from("dbs_control_external_refs")
          .select("external_id,local_id")
          .eq("company_id", companyId)
          .eq("provider", "fieldcontrol")
          .eq("entity_type", "equipment"),
      ]);

      for (const result of [clientsResult, localEquipmentResult, clientRefsResult, equipmentRefsResult]) {
        if (result.error) throw new Error(result.error.message);
      }

      const customers = customersResult.items;
      const externalEquipment = externalEquipmentResult.items;
      const clients = clientsResult.data ?? [];
      const localEquipment = localEquipmentResult.data ?? [];
      summary.customers_fetched = customers.length;
      summary.equipment_fetched = externalEquipment.length;

      const localClientEntries: Array<[string, any]> = clients.map((client: any) => [
        String(client.id),
        client,
      ]);
      const localClientById = new Map<string, any>(localClientEntries);
      const localClientsByDocument = new Map<string, any[]>();
      const localClientsByName = new Map<string, any[]>();
      for (const client of clients as any[]) {
        const document = normalizeText(client.cnpj).replace(/\D/g, "");
        if (document) {
          const bucket = localClientsByDocument.get(document) ?? [];
          bucket.push(client);
          localClientsByDocument.set(document, bucket);
        }
        for (const name of [client.trade_name, client.legal_name]) {
          const key = normalizeKey(name);
          if (!key) continue;
          const bucket = localClientsByName.get(key) ?? [];
          if (!bucket.some((item: any) => String(item.id) === String(client.id))) bucket.push(client);
          localClientsByName.set(key, bucket);
        }
      }

      const localClientByExternalId = new Map<string, string>();
      for (const ref of clientRefsResult.data ?? []) {
        if (ref.local_id && localClientById.has(String(ref.local_id))) {
          localClientByExternalId.set(String(ref.external_id), String(ref.local_id));
        }
      }
      for (const customer of customers) {
        const externalId = pickId(customer);
        if (!externalId || localClientByExternalId.has(externalId)) continue;
        const documents = [
          customer?.cnpj,
          customer?.document,
          customer?.taxId,
          customer?.documentNumber,
        ].map((value: unknown) => normalizeText(value).replace(/\D/g, "")).filter(Boolean);
        let candidates: any[] = [];
        for (const document of documents) {
          const matches = localClientsByDocument.get(document) ?? [];
          if (matches.length) {
            candidates = matches;
            break;
          }
        }
        if (!candidates.length) {
          const names = [pickName(customer), customer?.legalName, customer?.tradeName]
            .map((value: unknown) => normalizeKey(value))
            .filter(Boolean);
          const matchedIds = new Set<string>();
          for (const name of names) {
            for (const candidate of localClientsByName.get(name) ?? []) matchedIds.add(String(candidate.id));
          }
          candidates = [...matchedIds].map((id) => localClientById.get(id)).filter(Boolean);
        }
        if (candidates.length === 1) {
          localClientByExternalId.set(externalId, String(candidates[0].id));
        }
      }
      summary.customers_matched = localClientByExternalId.size;

      const localEquipmentEntries: Array<[string, any]> = (localEquipment as any[]).map((item: any) => [
        String(item.id),
        item,
      ]);
      const localEquipmentById = new Map<string, any>(localEquipmentEntries);
      const localEquipmentByClient = new Map<string, any[]>();
      for (const equipment of localEquipment as any[]) {
        const clientId = String(equipment.client_id ?? "");
        const bucket = localEquipmentByClient.get(clientId) ?? [];
        bucket.push(equipment);
        localEquipmentByClient.set(clientId, bucket);
      }
      const localEquipmentByExternalId = new Map<string, string>();
      for (const ref of equipmentRefsResult.data ?? []) {
        if (ref.local_id && localEquipmentById.has(String(ref.local_id))) {
          localEquipmentByExternalId.set(String(ref.external_id), String(ref.local_id));
        }
      }

      const normalizeMatchKey = (value: unknown) => normalizeKey(value);
      const pending: Array<{ external: any; local: any; client: any; externalCustomerId: string }> = [];
      const seenLocalIds = new Set<string>();

      for (const equipment of externalEquipment) {
        const externalId = pickId(equipment);
        const externalCustomerId = pickId(equipment?.customer)
          || normalizeText(equipment?.customerId ?? equipment?.clientId ?? equipment?.client?.id);
        const localClientId = localClientByExternalId.get(externalCustomerId);
        if (!externalId || !localClientId) continue;
        const client = localClientById.get(localClientId);
        const candidates = localEquipmentByClient.get(localClientId) ?? [];
        const referencedLocalId = localEquipmentByExternalId.get(externalId);
        let matched: any = referencedLocalId ? localEquipmentById.get(referencedLocalId) : null;
        if (matched && String(matched.client_id) !== localClientId) matched = null;

        if (!matched) {
          const externalTags = [
            equipment?.qrCode,
            equipment?.tagCode,
            equipment?.tag,
            equipment?.assetTag,
            equipment?.name,
            ...(!equipment?.qrCode && !equipment?.name ? [equipment?.number] : []),
          ].map(normalizeMatchKey).filter(Boolean);
          const externalSerials = [
            equipment?.serialNumber,
            equipment?.serial,
            equipment?.serie,
            ...(equipment?.qrCode || equipment?.name ? [equipment?.number] : []),
          ].map(normalizeMatchKey).filter(Boolean);
          const tagMatches = candidates.filter((local: any) => {
            const key = normalizeMatchKey(local.tag_code);
            return key && externalTags.includes(key);
          });
          const serialMatches = candidates.filter((local: any) => {
            const key = normalizeMatchKey(local.serial_number);
            return key && externalSerials.includes(key);
          });
          if (tagMatches.length === 1 && (!serialMatches.length || serialMatches.some((item: any) => String(item.id) === String(tagMatches[0].id)))) {
            matched = tagMatches[0];
          } else if (!tagMatches.length && serialMatches.length === 1) {
            matched = serialMatches[0];
          } else if (tagMatches.length > 1 || serialMatches.length > 1 || (tagMatches.length && serialMatches.length)) {
            summary.ambiguous += 1;
          }
        }

        if (!matched) continue;
        const localId = String(matched.id);
        if (seenLocalIds.has(localId)) {
          summary.ambiguous += 1;
          continue;
        }
        seenLocalIds.add(localId);
        summary.equipment_matched += 1;

        if (normalizeText(matched.environment) && !isOpaqueFieldControlEnvironment(matched.environment)) {
          summary.skipped_readable += 1;
          continue;
        }
        pending.push({ external: equipment, local: matched, client, externalCustomerId });
      }

      const environmentNameByLocationId = new Map<string, string>();
      const customerIdsToFetch = new Set(
        pending
          .filter((item) => {
            const direct = fieldControlEquipmentEnvironment(item.external, new Map());
            return !direct;
          })
          .map((item) => item.externalCustomerId),
      );
      for (const externalCustomerId of customerIdsToFetch) {
        try {
          const locationResult = await listAll(
            `/customers/${encodeURIComponent(externalCustomerId)}/locations`,
            integration.api_key,
          );
          for (const location of locationResult.items) {
            const locationId = pickId(location);
            const locationName = normalizeText(location?.name ?? location?.description);
            if (locationId && locationName && !isOpaqueFieldControlEnvironment(locationName)) {
              environmentNameByLocationId.set(locationId, locationName);
            }
          }
        } catch (error) {
          errors.push(`Não foi possível consultar as localizações do cliente ${externalCustomerId}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      for (const item of pending) {
        const resolvedEnvironment = fieldControlEquipmentEnvironment(item.external, environmentNameByLocationId);
        if (!resolvedEnvironment) {
          summary.unresolved += 1;
          continue;
        }
        summary.environments_resolved += 1;
        const sample = {
          client: normalizeText(item.client?.trade_name ?? item.client?.legal_name) || "Cliente",
          tag: normalizeText(item.local.tag_code) || "Sem TAG",
          serial: normalizeText(item.local.serial_number),
          environment: resolvedEnvironment,
        };
        if (summary.samples.length < 20) summary.samples.push(sample);

        if (data.mode === "apply") {
          const update = await supabaseAdmin.from("dbs_control_equipment")
            .update({ environment: resolvedEnvironment, updated_at: new Date().toISOString() })
            .eq("id", String(item.local.id))
            .eq("client_id", String(item.local.client_id))
            .select("id")
            .maybeSingle();
          if (update.error) throw new Error(`Falha ao atualizar o ambiente do equipamento ${sample.tag}: ${update.error.message}`);
          if (update.data?.id) summary.updated += 1;
          else summary.unresolved += 1;
        }
      }

      const status = errors.length ? "partial" : "success";
      const finishedAt = new Date().toISOString();
      await supabaseAdmin.from("dbs_control_sync_runs").update({
        status,
        finished_at: finishedAt,
        summary,
        errors,
      }).eq("id", runId);
      return { ok: true, run_id: runId, mode: data.mode, status, summary, errors };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Falha ao recuperar a identificação dos ambientes.";
      errors.push(message);
      await supabaseAdmin.from("dbs_control_sync_runs").update({
        status: "error",
        finished_at: new Date().toISOString(),
        summary,
        errors,
      }).eq("id", runId);
      throw new Error(message);
    }
  });

