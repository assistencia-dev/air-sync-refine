import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type TreasuryLineInput = {
  account_code: string;
  account_name: string;
  account_type: "asset" | "liability" | "equity" | "revenue" | "expense";
  debit_cents?: number;
  credit_cents?: number;
  memo?: string | null;
  metadata?: Record<string, unknown>;
};

type TreasuryLedgerCommand = {
  idempotency_key: string;
  competence_date: string;
  document_date?: string | null;
  entry_type?: string;
  description: string;
  status?: "draft" | "posted";
  external_key?: string | null;
  metadata?: Record<string, unknown>;
  lines: TreasuryLineInput[];
};

async function requireTreasuryReader(context: { userId: string }): Promise<{ id: string; company_id: string | null; role_key: string; status: string }> {
  const { data, error } = await supabaseAdmin
    .from("users")
    .select("id, company_id, role_key, status")
    .eq("auth_id", context.userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data || data.status !== "ativo" || !["SUPER_ADMIN", "FINANCEIRO_LEITURA", "FINANCEIRO_OPERADOR"].includes(data.role_key)) {
    throw new Error("Acesso ao Financeiro não autorizado.");
  }
  return data;
}

async function resolveTreasuryScopeOwner(user: { id: string; company_id: string | null; role_key?: string }) {
  if (user.role_key !== "FINANCEIRO_LEITURA" && user.role_key !== "FINANCEIRO_OPERADOR") return user;
  const { data: access, error: accessError } = await (supabaseAdmin as any)
    .from("treasury_viewer_access")
    .select("owner_user_id,enabled")
    .eq("viewer_user_id", user.id)
    .maybeSingle();
  if (accessError) throw new Error(accessError.message);
  if (!access || access.enabled !== true) {
    throw new Error("Este acesso financeiro está desativado ou sem vínculo com o responsável.");
  }
  const { data: owner, error: ownerError } = await supabaseAdmin
    .from("users")
    .select("id,company_id,status,role_key")
    .eq("id", access.owner_user_id)
    .maybeSingle();
  if (ownerError) throw new Error(ownerError.message);
  if (!owner || owner.status !== "ativo" || owner.role_key !== "SUPER_ADMIN" || owner.company_id !== user.company_id) {
    throw new Error("O responsável pelo Financeiro não está ativo ou não corresponde à empresa vinculada.");
  }
  return owner;
}

async function requireTreasuryAdmin(context: { userId: string }) {
  const user = await requireTreasuryReader(context);
  if (user.role_key !== "SUPER_ADMIN") {
    throw new Error("Lançamentos manuais do Treasury são restritos ao SUPER_ADMIN.");
  }
  return user;
}

async function requirePurchaseApprovalActor(context: { userId: string }) {
  const user = await requireTreasuryReader(context);
  if (user.role_key !== "SUPER_ADMIN" && user.role_key !== "FINANCEIRO_OPERADOR") {
    throw new Error("Aprovação de compras restrita ao Financeiro. O perfil FINANCEIRO_LEITURA é somente para consulta.");
  }
  const owner = await resolveTreasuryScopeOwner(user);
  const scopeKey = owner.company_id ? "company:" + owner.company_id : "user:" + owner.id;
  return { user, owner, scopeKey };
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function cloneState(value: unknown): Record<string, any> {
  const state = asObject(value);
  const cloned = JSON.parse(JSON.stringify(state)) as Record<string, any>;
  for (const key of ["passivos", "recorrencias", "recebimentos", "contasPagar", "bancos", "movimentacoes", "auditoria"]) {
    if (!Array.isArray(cloned[key])) cloned[key] = [];
  }
  if (!cloned._meta || typeof cloned._meta !== "object" || Array.isArray(cloned._meta)) cloned._meta = {};
  return cloned;
}

function mergeLedgerState(snapshotState: unknown, entries: any[]): Record<string, any> | null {
  const hasSnapshot = Boolean(snapshotState && typeof snapshotState === "object" && !Array.isArray(snapshotState));
  if (!hasSnapshot && entries.length === 0) return null;
  const state = cloneState(snapshotState);
  const movementIds = new Set((state.movimentacoes as any[]).map((item) => `${String(item?.ledgerEntryId || "")}:${String(item?.id || "")}`));

  for (const entry of entries) {
    const metadata = asObject(entry.metadata);
    const record = asObject(metadata.record);
    const recordAfter = asObject(metadata.record_after);
    const sourceKind = String(metadata.source_kind || "");
    const sourceId = String(metadata.source_id || record.id || recordAfter.id || "");

    if (sourceKind === "recebimento" && sourceId) {
      const existing = state.recebimentos.find((item: any) => String(item?.id) === sourceId);
      const next = entry.status === "posted" ? recordAfter : record;
      if (Object.keys(next).length > 0) {
        if (existing) Object.assign(existing, next);
        else state.recebimentos.push({ ...next });
      }
    }
    if (sourceKind === "conta_pagar" && sourceId) {
      const existing = state.contasPagar.find((item: any) => String(item?.id) === sourceId);
      const next = entry.status === "posted" ? recordAfter : record;
      if (Object.keys(next).length > 0) {
        if (existing) Object.assign(existing, next);
        else state.contasPagar.push({ ...next });
      }
    }
    if (sourceKind === "parcela_acordo" && sourceId) {
      const next = entry.status === "posted" ? recordAfter : record;
      for (const passivo of state.passivos as any[]) {
        const parcel = Array.isArray(passivo?.parcelas)
          ? passivo.parcelas.find((item: any) => String(item?.id) === sourceId)
          : null;
        if (parcel && Object.keys(next).length > 0) Object.assign(parcel, next);
      }
    }
    if (sourceKind === "recorrencia" && sourceId) {
      const existing = state.recorrencias.find((item: any) => String(item?.id) === sourceId);
      const next = entry.status === "posted" ? recordAfter : record;
      if (existing && Object.keys(next).length > 0) Object.assign(existing, next);
    }

    const movements = Array.isArray(metadata.movements)
      ? metadata.movements.map(asObject)
      : [asObject(metadata.movement)];
    if (entry.status === "posted") {
      movements.forEach((movement, index) => {
        if (Object.keys(movement).length === 0) return;
        const normalized = {
          ...movement,
          id: String(movement.id || `ledger_${entry.id}_${index + 1}`),
          ledgerEntryId: String(entry.id),
          idempotencyKey: String(entry.idempotency_key || ""),
        };
        const key = `${normalized.ledgerEntryId}:${normalized.id}`;
        if (!movementIds.has(key)) {
          state.movimentacoes.push(normalized);
          movementIds.add(key);
        }
      });
    }
  }

  state.movimentacoes.sort((a: any, b: any) => String(b.data || "").localeCompare(String(a.data || "")));
  state._meta = {
    ...state._meta,
    ledgerMode: "relational",
    ledgerEntryCount: entries.length,
    ledgerReadAt: new Date().toISOString(),
  };
  return state;
}

export async function readTreasuryScope(user: { id: string; company_id: string | null }) {
  const scopeKey = user.company_id ? `company:${user.company_id}` : `user:${user.id}`;
  const admin = supabaseAdmin as any;
  const [
    { data: snapshot, error: snapshotError },
    { data: entries, error: entriesError },
    { data: purchaseCommitments, error: commitmentsError },
    { data: costCenters, error: costCentersError },
    { data: pendingPurchaseApprovals, error: pendingPurchaseApprovalsError },
  ] = await Promise.all([
    supabaseAdmin
      .from("treasury_snapshots")
      .select("state, state_version, updated_at")
      .eq("scope_key", scopeKey)
      .maybeSingle(),
    admin
      .from("treasury_ledger_entries")
      .select("id, scope_key, competence_date, document_date, entry_type, status, description, idempotency_key, metadata, reversed_entry_id, updated_at, created_at")
      .eq("scope_key", scopeKey)
      .in("status", ["draft", "posted"])
      .order("competence_date", { ascending: true })
      .order("created_at", { ascending: true })
      .limit(5000),
    admin
      .from("dbs_treasury_purchase_commitments")
      .select("purchase_id,supplier_name,document_number,commitment_date,purchase_status,payment_status,total_cents,paid_cents,outstanding_cents,received_total_cents,payable_ledger_entry_id")
      .eq("scope_key", scopeKey)
      .order("commitment_date", { ascending: true })
      .limit(500),
    admin
      .from("dbs_control_cost_centers")
      .select("id,code,name,status")
      .eq("scope_key", scopeKey)
      .eq("status", "active")
      .order("code", { ascending: true })
      .limit(500),
    admin
      .from("dbs_control_purchases")
      .select("id,supplier_name,document_number,purchase_date,total_cents,approval_status,version,cost_center_id,source_quote_id")
      .eq("scope_key", scopeKey)
      .eq("approval_status", "pending")
      .neq("status", "cancelled")
      .order("purchase_date", { ascending: false })
      .limit(100),
  ]);

  if (snapshotError) throw new Error(snapshotError.message);
  if (entriesError) throw new Error(entriesError.message);
  if (commitmentsError) throw new Error("Falha ao carregar compromissos de compras: " + commitmentsError.message);
  if (costCentersError) throw new Error("Falha ao carregar centros de custo: " + costCentersError.message);
  if (pendingPurchaseApprovalsError) throw new Error("Falha ao carregar aprovações pendentes: " + pendingPurchaseApprovalsError.message);

  const pendingPurchaseIds = (pendingPurchaseApprovals ?? []).map((purchase: any) => String(purchase.id)).filter(Boolean);
  const pendingPurchaseItemsResult = pendingPurchaseIds.length
    ? await admin.from("dbs_control_purchase_items")
        .select("id,purchase_id,part_id,quantity,unit_cost_cents,total_cents,purchase_unit_id,conversion_factor,metadata")
        .in("purchase_id", pendingPurchaseIds).order("line_no", { ascending: true })
    : { data: [], error: null };
  if (pendingPurchaseItemsResult.error) {
    throw new Error("Falha ao carregar os itens para conferência financeira: " + pendingPurchaseItemsResult.error.message);
  }
  const pendingPartIds = [...new Set((pendingPurchaseItemsResult.data ?? [])
    .map((item: any) => String(item.part_id ?? "")).filter(Boolean))];
  const pendingUnitIds = [...new Set((pendingPurchaseItemsResult.data ?? [])
    .map((item: any) => String(item.purchase_unit_id ?? "")).filter(Boolean))];
  const pendingQuoteIds = [...new Set((pendingPurchaseApprovals ?? [])
    .map((purchase: any) => String(purchase.source_quote_id ?? "")).filter(Boolean))];
  const [pendingPartsResult, pendingUnitsResult, pendingQuotesResult] = await Promise.all([
    pendingPartIds.length
      ? admin.from("dbs_control_parts").select("id,sku,name,measure_unit_id").in("id", pendingPartIds)
      : Promise.resolve({ data: [], error: null }),
    pendingUnitIds.length
      ? admin.from("dbs_control_measure_units").select("id,code,symbol,name").in("id", pendingUnitIds)
      : Promise.resolve({ data: [], error: null }),
    pendingQuoteIds.length
      ? admin.from("dbs_control_quotes").select("id,quote_number,status").eq("scope_key", scopeKey).in("id", pendingQuoteIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (pendingPartsResult.error) throw new Error("Falha ao carregar o catálogo das compras pendentes: " + pendingPartsResult.error.message);
  if (pendingUnitsResult.error) throw new Error("Falha ao carregar as unidades das compras pendentes: " + pendingUnitsResult.error.message);
  if (pendingQuotesResult.error) throw new Error("Falha ao carregar os orçamentos de origem: " + pendingQuotesResult.error.message);
  // Tipos explícitos mantêm os campos disponíveis mesmo quando a consulta
  // retorna lista vazia (caso em que o TypeScript inferia os valores como {}).
  const pendingPartById = new Map<string, { sku?: string | null; name?: string | null }>(
    (pendingPartsResult.data ?? []).map((part: any) => [String(part.id), part] as const),
  );
  const pendingUnitById = new Map<string, { symbol?: string | null; code?: string | null; name?: string | null }>(
    (pendingUnitsResult.data ?? []).map((unit: any) => [String(unit.id), unit] as const),
  );
  const pendingQuoteById = new Map<string, { quote_number?: string | null }>(
    (pendingQuotesResult.data ?? []).map((quote: any) => [String(quote.id), quote] as const),
  );
  const pendingItemsByPurchase = new Map<string, any[]>();
  for (const item of pendingPurchaseItemsResult.data ?? []) {
    const purchaseId = String(item.purchase_id);
    const factor = Math.max(Number(item.conversion_factor ?? 1), 0.000001);
    const metadata = item.metadata && typeof item.metadata === "object" ? item.metadata : {};
    const unit = pendingUnitById.get(String(item.purchase_unit_id));
    const part = pendingPartById.get(String(item.part_id));
    const rows = pendingItemsByPurchase.get(purchaseId) ?? [];
    rows.push({
      id: String(item.id),
      part_id: String(item.part_id),
      part_sku: String(part?.sku ?? ""),
      part_name: String(part?.name ?? "Peça sem nome"),
      quantity: Number(item.quantity ?? 0),
      purchase_quantity: Number(metadata.purchase_quantity ?? (Number(item.quantity ?? 0) / factor)),
      purchase_unit_label: String(unit?.symbol || unit?.code || unit?.name || "un."),
      purchase_unit_cost_cents: Number(metadata.purchase_unit_cost_cents
        ?? Math.round(Number(item.unit_cost_cents ?? 0) * factor)),
      total_cents: Number(item.total_cents ?? 0),
    });
    pendingItemsByPurchase.set(purchaseId, rows);
  }
  const enrichedPendingPurchaseApprovals = (pendingPurchaseApprovals ?? []).map((purchase: any) => ({
    ...purchase,
    source_quote_number: pendingQuoteById.get(String(purchase.source_quote_id ?? ""))?.quote_number ?? null,
    items: pendingItemsByPurchase.get(String(purchase.id)) ?? [],
  }));

  const ledgerEntryIds = (entries ?? []).filter((entry: any) => entry.status === "posted").map((entry: any) => String(entry.id)).filter(Boolean);
  const ledgerLineChunks: string[][] = [];
  for (let index = 0; index < ledgerEntryIds.length; index += 250) {
    ledgerLineChunks.push(ledgerEntryIds.slice(index, index + 250));
  }
  const [ledgerLineResults, ledgerAccountsResult] = await Promise.all([
    Promise.all(ledgerLineChunks.map((entryIds) => admin
      .from("treasury_ledger_lines")
      .select("id,entry_id,account_id,line_no,debit_cents,credit_cents,memo")
      .in("entry_id", entryIds)
      .order("line_no", { ascending: true }))),
    admin
      .from("treasury_accounts")
      .select("id,code,name,account_type,currency_code,is_active")
      .eq("scope_key", scopeKey)
      .order("code", { ascending: true })
      .limit(500),
  ]);
  const ledgerLineError = ledgerLineResults.find((result: any) => result.error)?.error;
  if (ledgerLineError) throw new Error("Falha ao carregar partidas do Ledger: " + ledgerLineError.message);
  if (ledgerAccountsResult.error) throw new Error("Falha ao carregar plano de contas do Ledger: " + ledgerAccountsResult.error.message);

  const ledgerAccounts = (ledgerAccountsResult.data ?? []).map((account: any) => ({
    id: String(account.id),
    code: String(account.code ?? ""),
    name: String(account.name ?? ""),
    accountType: String(account.account_type ?? ""),
    currencyCode: String(account.currency_code ?? "BRL"),
    isActive: account.is_active === true,
  }));
  const ledgerAccountById = new Map(ledgerAccounts.map((account: any) => [account.id, account]));
  const ledgerLines = ledgerLineResults.flatMap((result: any) => result.data ?? []);
  const ledgerLinesByEntry = new Map<string, any[]>();
  for (const line of ledgerLines) {
    const entryId = String(line.entry_id ?? "");
    if (!entryId) continue;
    const rows = ledgerLinesByEntry.get(entryId) ?? [];
    rows.push({
      id: String(line.id),
      lineNo: Number(line.line_no) || 0,
      accountId: String(line.account_id),
      account: ledgerAccountById.get(String(line.account_id)) ?? null,
      debitCents: Number(line.debit_cents) || 0,
      creditCents: Number(line.credit_cents) || 0,
      memo: String(line.memo ?? ""),
    });
    ledgerLinesByEntry.set(entryId, rows);
  }
  const ledgerReportEntries = (entries ?? []).filter((entry: any) => entry.status === "posted").map((entry: any) => {
    const lines = ledgerLinesByEntry.get(String(entry.id)) ?? [];
    return {
      id: String(entry.id),
      competenceDate: String(entry.competence_date ?? ""),
      documentDate: entry.document_date ? String(entry.document_date) : null,
      displayDate: String(entry.document_date ?? entry.competence_date ?? ""),
      entryType: String(entry.entry_type ?? ""),
      status: String(entry.status ?? ""),
      description: String(entry.description ?? ""),
      reversedEntryId: entry.reversed_entry_id ? String(entry.reversed_entry_id) : null,
      createdAt: String(entry.created_at ?? ""),
      lines,
      debitCents: lines.reduce((sum: number, line: any) => sum + line.debitCents, 0),
      creditCents: lines.reduce((sum: number, line: any) => sum + line.creditCents, 0),
    };
  });
  const activeLedgerAccounts = ledgerAccounts.filter((account: any) => account.isActive);
  const ledgerReport = {
    entries: ledgerReportEntries,
    accounts: ledgerAccounts,
    accountCoverage: {
      activeRevenueAccounts: activeLedgerAccounts.filter((account: any) => account.accountType === "revenue").length,
      activeExpenseAccounts: activeLedgerAccounts.filter((account: any) => account.accountType === "expense").length,
      activeCashAccounts: activeLedgerAccounts.filter((account: any) =>
        account.accountType === "asset" && /^(?:1\.1\.01(?:\.|$)|bank:)/.test(account.code)
      ).length,
    },
  };

  const state = mergeLedgerState(snapshot?.state, entries ?? []);
  if (state) {
    state._meta = {
      ...state._meta,
      centrosCusto: (costCenters ?? []).map((center: any) => ({
        id: String(center.id), codigo: String(center.code), nome: String(center.name), ativo: center.status === "active"
      })),
    };
  }
  const lastLedgerUpdate = (entries ?? []).reduce((latest: string | null, entry: any) => {
    const current = entry.updated_at ?? null;
    if (!current) return latest;
    return !latest || current > latest ? current : latest;
  }, null);

  return {
    state,
    state_version: snapshot?.state_version ?? 5,
    updated_at: snapshot?.updated_at ?? lastLedgerUpdate,
    ledger_entry_count: entries?.length ?? 0,
    ledger_report: ledgerReport,
    purchase_commitments: purchaseCommitments ?? [],
    pending_purchase_approvals: enrichedPendingPurchaseApprovals,
    cost_centers: costCenters ?? [],
    source: state ? "legacy_read_plus_relational_ledger" : "relational_master_data",
  };
}

export const getTreasuryCloudState = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = await requireTreasuryReader(context);
    const owner = await resolveTreasuryScopeOwner(user);
    return readTreasuryScope(owner);
  });

export const getTreasuryExecutiveOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = await requireTreasuryReader(context);
    const owner = await resolveTreasuryScopeOwner(user);
    const scopeKey = owner.company_id ? `company:${owner.company_id}` : `user:${owner.id}`;
    const admin = supabaseAdmin as any;

    const [treasury, purchaseResult, partsResult, centersResult, workOrderFinancialsResult, operationalStocksResult, operationalBalancesResult] = await Promise.all([
      readTreasuryScope(owner),
      admin.from("dbs_control_purchases")
        .select("id,supplier_name,document_number,purchase_date,status,approval_status,payment_status,total_cents,paid_cents,received_total_cents,cost_center_id,created_at,updated_at")
        .eq("scope_key", scopeKey)
        .neq("status", "cancelled")
        .order("purchase_date", { ascending: false })
        .limit(500),
      admin.from("dbs_control_parts")
        .select("id,sku,name,measure_unit_id,stock_quantity,reserved_quantity,cost_cents,sale_cents,status")
        .order("name", { ascending: true })
        .limit(2000),
      admin.from("dbs_control_cost_centers")
        .select("id,code,name,status")
        .eq("scope_key", scopeKey)
        .order("code", { ascending: true })
        .limit(500),
      admin.from("dbs_control_work_order_financials")
        .select("work_order_id,revenue_cents,parts_cost_cents,status,updated_at")
        .eq("scope_key", scopeKey)
        .neq("status", "reversed")
        .order("updated_at", { ascending: false })
        .limit(2000),
      admin.from("dbs_control_operational_stocks")
        .select("id,cost_center_id,name,status")
        .eq("scope_key", scopeKey)
        .eq("status", "active")
        .order("name", { ascending: true })
        .limit(1000),
      admin.from("dbs_control_operational_stock_balances")
        .select("id,stock_id,part_id,quantity,reserved_quantity")
        .eq("scope_key", scopeKey)
        .limit(5000),
    ]);

    for (const [label, result] of [
      ["compras", purchaseResult],
      ["catálogo de peças", partsResult],
      ["centros de custo", centersResult],
      ["custos e receitas das OS", workOrderFinancialsResult],
      ["depósitos operacionais", operationalStocksResult],
      ["saldos dos depósitos operacionais", operationalBalancesResult],
    ] as const) {
      if (result.error) throw new Error(`Falha ao carregar ${label} do Financeiro: ${result.error.message}`);
    }

    const centers = (centersResult.data ?? []).map((center: any) => ({
      id: String(center.id),
      code: String(center.code ?? ""),
      name: String(center.name ?? "Centro sem nome"),
      status: String(center.status ?? "active"),
    }));
    const centerById = new Map<string, { code: string; name: string }>(
      centers.map((center: any) => [center.id, { code: center.code, name: center.name }] as const),
    );
    const parts = (partsResult.data ?? []).map((part: any) => ({
      id: String(part.id),
      sku: String(part.sku ?? ""),
      name: String(part.name ?? "Peça sem nome"),
      measure_unit_id: part.measure_unit_id ? String(part.measure_unit_id) : null,
      stock_quantity: Number(part.stock_quantity ?? 0),
      reserved_quantity: Number(part.reserved_quantity ?? 0),
      cost_cents: Number(part.cost_cents ?? 0),
      sale_cents: part.sale_cents == null ? null : Number(part.sale_cents),
      status: String(part.status ?? "ativo"),
    }));
    const unitsResult = await admin.from("dbs_control_measure_units")
      .select("id,code,name,symbol,decimal_places")
      .eq("scope_key", scopeKey)
      .eq("status", "active")
      .limit(500);
    if (unitsResult.error) throw new Error("Falha ao carregar unidades de medida do Financeiro: " + unitsResult.error.message);
    const unitsById = new Map<string, any>((unitsResult.data ?? [])
      .map((unit: any) => [String(unit.id), unit] as const));
    const partsById = new Map<string, any>(parts.map((part: any) => [part.id, part] as const));
    const centralStockValueCents = parts.reduce(
      (sum: number, part: any) => sum + Math.round(Math.max(0, part.stock_quantity) * Math.max(0, part.cost_cents)),
      0,
    );

    const stockByCenter = new Map<string, {
      cost_center_id: string;
      code: string;
      name: string;
      stock_names: Set<string>;
      value_cents: number;
      items: Map<string, {
        part_id: string;
        sku: string;
        name: string;
        unit_code: string;
        unit_symbol: string;
        quantity: number;
        reserved_quantity: number;
        available_quantity: number;
        value_cents: number;
      }>;
    }>();
    const stockById = new Map<string, any>();
    for (const stock of operationalStocksResult.data ?? []) {
      const centerId = String(stock.cost_center_id ?? "");
      const center = centerById.get(centerId);
      if (!centerId || !center) continue;
      stockById.set(String(stock.id), { ...stock, cost_center_id: centerId });
      const row = stockByCenter.get(centerId) ?? {
        cost_center_id: centerId,
        code: center.code,
        name: center.name,
        stock_names: new Set<string>(),
        value_cents: 0,
        items: new Map(),
      };
      row.stock_names.add(String(stock.name ?? "Depósito operacional"));
      stockByCenter.set(centerId, row);
    }

    for (const balance of operationalBalancesResult.data ?? []) {
      const stock = stockById.get(String(balance.stock_id ?? ""));
      if (!stock) continue;
      const centerId = String(stock.cost_center_id);
      const row = stockByCenter.get(centerId);
      if (!row) continue;
      const partId = String(balance.part_id ?? "");
      const part = partsById.get(partId);
      if (!part) continue;
      const unit = part.measure_unit_id ? unitsById.get(part.measure_unit_id) : null;
      const quantity = Number(balance.quantity ?? 0);
      const reservedQuantity = Number(balance.reserved_quantity ?? 0);
      const item = row.items.get(partId) ?? {
        part_id: partId,
        sku: String(part.sku ?? ""),
        name: String(part.name ?? "Peça sem cadastro"),
        unit_code: String(unit?.code ?? ""),
        unit_symbol: String(unit?.symbol ?? ""),
        quantity: 0,
        reserved_quantity: 0,
        available_quantity: 0,
        value_cents: 0,
      };
      item.quantity += quantity;
      item.reserved_quantity += reservedQuantity;
      item.available_quantity += Math.max(0, quantity - reservedQuantity);
      item.value_cents = Math.round(item.quantity * Math.max(0, Number(part.cost_cents ?? 0)));
      row.items.set(partId, item);
      row.value_cents = [...row.items.values()].reduce((sum, current) => sum + current.value_cents, 0);
    }

    const operationalStockValueCents = [...stockByCenter.values()]
      .reduce((sum, row) => sum + row.value_cents, 0);
    const stockPartsWithPhysicalBalance = new Set<string>(
      parts.filter((part: any) => Number(part.stock_quantity) > 0).map((part: any) => part.id),
    );
    for (const balance of operationalBalancesResult.data ?? []) {
      if (Number(balance.quantity ?? 0) > 0 && partsById.has(String(balance.part_id))) {
        stockPartsWithPhysicalBalance.add(String(balance.part_id));
      }
    }
    const stockValuationIncompleteCount = [...stockPartsWithPhysicalBalance]
      .filter((partId) => Number(partsById.get(partId)?.cost_cents ?? 0) <= 0).length;
    const totalStockValueCents = centralStockValueCents + operationalStockValueCents;
    const postedFinancialRows = (workOrderFinancialsResult.data ?? []).filter((row: any) => row.status === "posted");
    const agreements = (treasury.state?.passivos ?? []).map((agreement: any) => {
      const installments = Array.isArray(agreement?.parcelas) ? agreement.parcelas : [];
      const totalCents = Math.round(Math.max(0, Number(agreement?.valorTotal) || 0) * 100);
      const paidCents = Math.round(installments
        .filter((item: any) => String(item?.status ?? "").toLocaleLowerCase("pt-BR") === "pago")
        .reduce((sum: number, item: any) => sum + Math.max(0, Number(item?.valor) || 0), 0) * 100);
      const pending = installments
        .filter((item: any) => String(item?.status ?? "").toLocaleLowerCase("pt-BR") !== "pago")
        .sort((a: any, b: any) => String(a?.vencimento ?? "").localeCompare(String(b?.vencimento ?? "")));
      return {
        id: String(agreement?.id ?? ""),
        creditor: String(agreement?.credor ?? "Credor não informado"),
        document: String(agreement?.doc ?? ""),
        category: String(agreement?.categoria ?? "Acordo"),
        total_cents: totalCents,
        paid_cents: Math.min(totalCents, paidCents),
        outstanding_cents: Math.max(0, totalCents - paidCents),
        installment_count: installments.length,
        pending_installment_count: pending.length,
        next_due_date: pending[0]?.vencimento ? String(pending[0].vencimento) : null,
        next_due_cents: pending[0] ? Math.round(Math.max(0, Number(pending[0].valor) || 0) * 100) : 0,
        archived: agreement?.arquivado === true,
      };
    });

    return {
      scope_key: scopeKey,
      as_of: new Date().toISOString(),
      state_updated_at: treasury.updated_at ?? null,
      agreements,
      purchases: (purchaseResult.data ?? []).map((purchase: any) => ({
        id: String(purchase.id),
        supplier_name: String(purchase.supplier_name ?? "Fornecedor não informado"),
        document_number: String(purchase.document_number ?? ""),
        purchase_date: String(purchase.purchase_date ?? ""),
        status: String(purchase.status ?? ""),
        approval_status: String(purchase.approval_status ?? ""),
        payment_status: String(purchase.payment_status ?? "unpaid"),
        total_cents: Number(purchase.total_cents ?? 0),
        paid_cents: Number(purchase.paid_cents ?? 0),
        outstanding_cents: Math.max(0, Number(purchase.total_cents ?? 0) - Number(purchase.paid_cents ?? 0)),
        received_total_cents: Number(purchase.received_total_cents ?? 0),
        cost_center_id: purchase.cost_center_id ? String(purchase.cost_center_id) : null,
      })),
      cost_centers: centers,
      stock_by_cost_center: [...stockByCenter.values()]
        .map((row) => ({
          cost_center_id: row.cost_center_id,
          code: row.code,
          name: row.name,
          stock_names: [...row.stock_names].sort((a, b) => a.localeCompare(b, "pt-BR")),
          value_cents: row.value_cents,
          items: [...row.items.values()]
            .filter((item) => Math.abs(item.quantity) > 0.000001 || Math.abs(item.reserved_quantity) > 0)
            .sort((a, b) => a.name.localeCompare(b.name)),
        }))
        .sort((a, b) => a.code.localeCompare(b.code) || a.name.localeCompare(b.name)),
      stock_catalog_value_cents: totalStockValueCents,
      central_stock_value_cents: centralStockValueCents,
      operational_stock_value_cents: operationalStockValueCents,
      stock_catalog_item_count: parts.length,
      stock_valuation_incomplete_count: stockValuationIncompleteCount,
      ledger_report: treasury.ledger_report,
      purchase_commitments: treasury.purchase_commitments,
      pending_purchase_approvals: treasury.pending_purchase_approvals,
      receivables: treasury.state?.recebimentos ?? [],
      payables: treasury.state?.contasPagar ?? [],
      recurring_expenses: treasury.state?.recorrencias ?? [],
      work_order_financials: postedFinancialRows.map((row: any) => ({
        work_order_id: String(row.work_order_id),
        revenue_cents: Number(row.revenue_cents ?? 0),
        parts_cost_cents: Number(row.parts_cost_cents ?? 0),
        status: String(row.status ?? ""),
        updated_at: String(row.updated_at ?? ""),
      })),
      work_order_financials_pending_count: (workOrderFinancialsResult.data ?? []).filter((row: any) => row.status !== "posted").length,
    };
  });

function isTransientTreasuryError(error: unknown) {
  const message = String((error as any)?.message || error || "").toLowerCase();
  const status = Number((error as any)?.status || (error as any)?.code || 0);
  return [408, 425, 429, 500, 502, 503, 504].includes(status)
    || /timeout|timed out|warp|fetch failed|network|temporar|connection reset|gateway/.test(message);
}

async function postLedgerWithRetry(payload: Record<string, unknown>) {
  const delays = [0, 250, 750, 1500];
  let lastError: unknown;
  for (let attempt = 0; attempt < delays.length; attempt += 1) {
    if (delays[attempt] > 0) await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    const { data, error } = await (supabaseAdmin as any).rpc("post_treasury_ledger_entry", payload);
    if (!error) return data;
    lastError = error;
    if (!isTransientTreasuryError(error) || attempt === delays.length - 1) break;
  }
  throw new Error(String((lastError as any)?.message || "Falha ao gravar o lançamento relacional."));
}

export const postTreasuryLedgerEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: TreasuryLedgerCommand) => {
    if (!input?.idempotency_key || input.idempotency_key.length < 8 || input.idempotency_key.length > 200) {
      throw new Error("Chave de idempotência financeira inválida.");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.competence_date)) throw new Error("Competência financeira inválida.");
    if (!input.description?.trim()) throw new Error("Descrição do lançamento obrigatória.");
    if (!Array.isArray(input.lines) || input.lines.length < 2 || input.lines.length > 50) {
      throw new Error("O lançamento precisa de pelo menos duas partidas.");
    }
    for (const line of input.lines) {
      if (!line.account_code?.trim() || !line.account_name?.trim()) throw new Error("Conta contábil inválida.");
      const debit = Number(line.debit_cents || 0);
      const credit = Number(line.credit_cents || 0);
      if (!Number.isInteger(debit) || !Number.isInteger(credit) || debit < 0 || credit < 0 || (debit === 0) === (credit === 0)) {
        throw new Error("Valor de partida contábil inválido.");
      }
    }
    return input;
  })
  .handler(async ({ context, data }) => {
    const user = await requireTreasuryAdmin(context);
    const scopeKey = user.company_id ? `company:${user.company_id}` : `user:${user.id}`;
    const result = await postLedgerWithRetry({
      p_scope_key: scopeKey,
      p_company_id: user.company_id ?? null,
      p_competence_date: data.competence_date,
      p_document_date: data.document_date ?? null,
      p_entry_type: data.entry_type ?? "manual",
      p_description: data.description.trim(),
      p_idempotency_key: data.idempotency_key,
      p_external_key: data.external_key ?? null,
      p_created_by: user.id,
      p_status: data.status ?? "posted",
      p_metadata: data.metadata ?? {},
      p_lines: data.lines,
    });
    return { ...(asObject(result) as any), scope_key: scopeKey };
  });


export const saveTreasuryCostCenter = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { code: string; name: string }) => {
    const code=String(input?.code ?? "").trim().toUpperCase();
    const name=String(input?.name ?? "").trim();
    if(!/^[A-Z0-9._-]{1,40}$/.test(code)) throw new Error("Informe um código válido para o centro de custo.");
    if(name.length<2||name.length>180) throw new Error("Informe o nome do centro de custo.");
    return {code,name};
  })
  .handler(async ({context,data})=>{
    const {user,owner,scopeKey}=await requirePurchaseApprovalActor(context);
    
    const admin=supabaseAdmin as any;
    const saved=await admin.from("dbs_control_cost_centers").upsert({
      company_id:owner.company_id,
      scope_key:scopeKey,
      code:data.code,
      name:data.name,
      status:"active",
      created_by:user.id,
      updated_by:user.id,
      updated_at:new Date().toISOString(),
    },{onConflict:"scope_key,normalized_code"}).select("id,code,name,status").single();
    if(saved.error) throw new Error(saved.error.message);
    return {id:String(saved.data.id),code:String(saved.data.code),name:String(saved.data.name),ativo:saved.data.status==="active"};
  });


export const decideDbsPurchaseApprovalFromTreasury = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: {
    purchaseId: string;
    decision: "approved" | "rejected";
    reason?: string;
    expectedVersion: number;
  }) => {
    const purchaseId = String(input?.purchaseId ?? "").trim();
    const decision = input?.decision;
    const reason = String(input?.reason ?? "").trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(purchaseId)) {
      throw new Error("Compra inválida.");
    }
    if (decision !== "approved" && decision !== "rejected") {
      throw new Error("Decisão de aprovação inválida.");
    }
    if (decision === "rejected" && (reason.length < 5 || reason.length > 1000)) {
      throw new Error("Informe o motivo da rejeição (mínimo 5 caracteres).");
    }
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
      throw new Error("Versão da compra inválida. Atualize a fila.");
    }
    return { purchaseId, decision, reason: reason || null, expectedVersion: input.expectedVersion };
  })
  .handler(async ({ context, data }) => {
    const { user, scopeKey } = await requirePurchaseApprovalActor(context);
    const { data: purchase, error: purchaseError } = await (supabaseAdmin as any)
      .from("dbs_control_purchases")
      .select("id")
      .eq("id", data.purchaseId)
      .eq("scope_key", scopeKey)
      .maybeSingle();
    if (purchaseError) throw new Error(purchaseError.message);
    if (!purchase) throw new Error("Compra não encontrada no escopo financeiro vinculado.");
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
