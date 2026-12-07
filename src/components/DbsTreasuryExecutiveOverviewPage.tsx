import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, CalendarClock, CircleAlert, Package, RefreshCw, ShoppingCart, Wallet } from "lucide-react";
import { getTreasuryExecutiveOverview } from "@/lib/treasury.functions";

type Props = {
  onOpenPurchases: () => void;
  onOpenAgreements: () => void;
};

function brl(cents: unknown) {
  const value = Number(cents ?? 0);
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value / 100);
}

function dateBr(value: unknown) {
  const raw = String(value ?? "");
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return match[3] + "/" + match[2] + "/" + match[1];
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? "—" : parsed.toLocaleDateString("pt-BR");
}

function localMonth() {
  const now = new Date();
  return String(now.getFullYear()) + "-" + String(now.getMonth() + 1).padStart(2, "0");
}

function agreementProgress(paid: number, total: number) {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((paid / total) * 100)));
}

export function DbsTreasuryExecutiveOverviewPage({ onOpenPurchases, onOpenAgreements }: Props) {
  const [period, setPeriod] = useState(localMonth);
  const [showArchived, setShowArchived] = useState(false);
  const overview = useQuery({
    queryKey: ["treasury-executive-overview"],
    queryFn: () => getTreasuryExecutiveOverview(),
    retry: 1,
    staleTime: 20_000,
  });

  const data = overview.data;
  const agreements = useMemo(() => (data?.agreements ?? [])
    .filter((item: any) => showArchived || !item.archived)
    .sort((a: any, b: any) => (Number(b.outstanding_cents) || 0) - (Number(a.outstanding_cents) || 0)), [data?.agreements, showArchived]);

  const finance = useMemo(() => {
    const totals = {
      revenue: 0,
      expenses: 0,
      cashNet: 0,
      revenueEntryCount: 0,
      expenseEntryCount: 0,
      cashEntryCount: 0,
    };
    const entries = data?.ledger_report?.entries ?? [];
    for (const entry of entries) {
      if (entry?.status !== "posted") continue;
      const competenceMonth = String(entry?.competenceDate ?? "").slice(0, 7);
      const cashMonth = String(entry?.displayDate ?? entry?.documentDate ?? entry?.competenceDate ?? "").slice(0, 7);
      const entryType = String(entry?.entryType ?? "");
      for (const line of entry?.lines ?? []) {
        const account = line?.account;
        if (!account) continue;
        const accountType = String(account.accountType ?? "");
        const debit = Number(line?.debitCents) || 0;
        const credit = Number(line?.creditCents) || 0;
        if (competenceMonth === period) {
          if (accountType === "revenue") {
            totals.revenue += credit - debit;
            if (credit !== debit) totals.revenueEntryCount += 1;
          } else if (accountType === "expense" && !["installment_payment", "installment_reversal"].includes(entryType)) {
            totals.expenses += debit - credit;
            if (debit !== credit) totals.expenseEntryCount += 1;
          }
        }
        const accountCode = String(account.code ?? "");
        const isCashAccount = accountType === "asset"
          && (/^bank:/.test(accountCode) || /^1\.1\.01(?:\.|$)/.test(accountCode));
        if (cashMonth === period && isCashAccount) {
          totals.cashNet += debit - credit;
          if (debit !== credit) totals.cashEntryCount += 1;
        }
      }
    }
    return {
      revenue: totals.revenue,
      expenses: totals.expenses,
      cashNet: totals.cashNet,
      result: totals.revenue - totals.expenses,
      determined: totals.revenueEntryCount + totals.expenseEntryCount > 0,
      cashDetermined: totals.cashEntryCount > 0,
    };
  }, [data?.ledger_report?.entries, period]);

  const agreementDebtCents = agreements.filter((item: any) => !item.archived)
    .reduce((sum: number, item: any) => sum + (Number(item.outstanding_cents) || 0), 0);
  const purchaseDebtCents = (data?.purchases ?? [])
    .filter((item: any) => ["approved", "legacy_received"].includes(String(item.approval_status)) && item.status !== "cancelled")
    .reduce((sum: number, item: any) => sum + Math.max(0, Number(item.outstanding_cents) || 0), 0);
  const monthPurchaseCents = (data?.purchases ?? [])
    .filter((item: any) => String(item.purchase_date ?? "").slice(0, 7) === period && item.status !== "cancelled")
    .reduce((sum: number, item: any) => sum + (Number(item.total_cents) || 0), 0);
  if (overview.isLoading) {
    return <div className="mx-auto max-w-[1440px] p-4 sm:p-6"><div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Carregando balanço financeiro...</div></div>;
  }

  if (overview.error) {
    return <div className="mx-auto max-w-[1440px] p-4 sm:p-6"><section role="alert" className="rounded-2xl border border-rose-200 bg-white p-5"><h2 className="font-semibold text-rose-800">Não foi possível carregar o balanço financeiro</h2><p className="mt-2 break-words text-sm text-slate-600">{overview.error instanceof Error ? overview.error.message : "Falha na leitura do Financeiro."}</p><button type="button" onClick={() => void overview.refetch()} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-semibold"><RefreshCw className="h-4 w-4"/>Tentar novamente</button></section></div>;
  }

  return (
    <main className="dbs-finance-overview min-h-full bg-[#f5f7fb] px-4 py-5 text-slate-900 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1440px] space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-700">DBS Treasury · visão executiva</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">Financeiro da empresa</h1>
            <p className="mt-1 text-sm text-slate-600">Compras, estoque, acordos, caixa e resultado em uma única visão.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onOpenAgreements} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">Acordos e dívidas <ArrowUpRight className="h-4 w-4"/></button>
            <button type="button" onClick={onOpenPurchases} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white shadow-sm hover:bg-blue-800"><ShoppingCart className="h-4 w-4"/>Registrar compra</button>
          </div>
        </header>

        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
          <div><p className="text-sm font-semibold text-slate-900">Período do resultado</p><p className="text-xs text-slate-500">Receitas e despesas contabilizadas no Ledger.</p></div>
          <div className="flex items-center gap-2"><CalendarClock className="h-4 w-4 text-slate-400"/><input aria-label="Mês do balanço financeiro" type="month" value={period} onChange={(event) => setPeriod(event.target.value)} className="min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm"/></div>
        </section>

        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center justify-between"><span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Valor conhecido do estoque</span><Package className="h-4 w-4 text-blue-600"/></div><p className="mt-3 text-2xl font-semibold tabular-nums text-slate-950">{brl(data?.stock_catalog_value_cents)}</p><p className="mt-1 text-xs text-slate-500">Central {brl(data?.central_stock_value_cents)} · Operacional {brl(data?.operational_stock_value_cents)} · custo médio registrado</p></article>
          <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center justify-between"><span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Compras no período</span><ShoppingCart className="h-4 w-4 text-blue-600"/></div><p className="mt-3 text-2xl font-semibold tabular-nums text-slate-950">{brl(monthPurchaseCents)}</p><p className="mt-1 text-xs text-slate-500">Pedidos registrados em {period}</p></article>
          <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center justify-between"><span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Compras a pagar</span><Wallet className="h-4 w-4 text-amber-600"/></div><p className="mt-3 text-2xl font-semibold tabular-nums text-slate-950">{brl(purchaseDebtCents)}</p><p className="mt-1 text-xs text-slate-500">Compras aprovadas, descontados os pagamentos</p></article>
          <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center justify-between"><span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Saldo de acordos</span><CalendarClock className="h-4 w-4 text-amber-600"/></div><p className="mt-3 text-2xl font-semibold tabular-nums text-slate-950">{brl(agreementDebtCents)}</p><p className="mt-1 text-xs text-slate-500">{agreements.filter((item: any) => !item.archived).length} acordos ativos</p></article>
          <article className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 shadow-sm"><div className="flex items-center justify-between"><span className="text-xs font-semibold uppercase tracking-wide text-amber-800">Itens com custo zero ou ausente</span><CircleAlert className="h-4 w-4 text-amber-700"/></div><p className="mt-3 text-2xl font-semibold tabular-nums text-slate-950">{Number(data?.stock_valuation_incomplete_count ?? 0)}</p><p className="mt-1 text-xs text-amber-800">Com saldo físico e custo médio zero. Confirme se é gratuito ou se falta informar o custo.</p></article>
        </section>

        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <article className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Receitas por competência</div><div className="mt-2 text-xl font-semibold tabular-nums text-emerald-700">{brl(finance.revenue)}</div></article>
          <article className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Despesas por competência</div><div className="mt-2 text-xl font-semibold tabular-nums text-rose-700">{brl(finance.expenses)}</div><p className="mt-1 text-xs text-slate-500">Não inclui principal de empréstimos nem compra recebida para estoque.</p></article>
          <article className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Variação líquida de caixa</div><div className="mt-2 text-xl font-semibold tabular-nums text-slate-950">{finance.cashDetermined ? brl(finance.cashNet) : "Sem movimentos"}</div><p className="mt-1 text-xs text-slate-500">Movimentação líquida nas contas bancárias pela data documental; não é saldo disponível.</p></article>
          <article className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{Number(data?.work_order_financials_pending_count ?? 0) > 0 ? "Resultado parcial" : "Resultado por competência"}</div>{finance.determined ? <div className={"mt-2 text-xl font-semibold tabular-nums " + (finance.result >= 0 ? "text-emerald-700" : "text-rose-700")}>{brl(finance.result)}</div> : <div className="mt-2 text-base font-semibold text-slate-700">Aguardando apuração</div>}<p className="mt-1 text-xs text-slate-500">{Number(data?.work_order_financials_pending_count ?? 0) > 0 ? "Há OS pendentes de conciliação; o valor exibido ainda não representa o fechamento final." : finance.determined ? "Receitas menos despesas postadas no Ledger. Não é saldo bancário nem lucro fiscal." : "Ainda não há receitas/despesas classificadas e postadas no Ledger para este mês."}</p></article>
        </section>

        {Number(data?.work_order_financials_pending_count ?? 0) > 0 && <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0"/><p>Há {Number(data?.work_order_financials_pending_count)} registros de OS aguardando conciliação financeira. O resultado fica sinalizado como parcial até a apuração dessas OS.</p></div>}

        <section className="grid gap-4 xl:grid-cols-[1.1fr_0.9fr]">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4"><div><h2 className="font-semibold text-slate-950">Acordos e dívidas</h2><p className="mt-1 text-xs text-slate-500">Histórico preservado, parcelas pagas e próximas obrigações.</p></div><button type="button" onClick={onOpenAgreements} className="text-sm font-semibold text-blue-700 hover:text-blue-900">Abrir gestão completa</button></div>
            <div className="divide-y divide-slate-100">
              {agreements.map((agreement: any) => {
                const progress = agreementProgress(Number(agreement.paid_cents) || 0, Number(agreement.total_cents) || 0);
                return <article key={agreement.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold text-slate-900">{agreement.creditor}</p><p className="mt-0.5 text-xs text-slate-500">{agreement.document || agreement.category} · {Number(agreement.installment_count ?? 0)} parcelas</p></div><span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">Saldo {brl(agreement.outstanding_cents)}</span></div>
                  <div className="mt-3 flex items-center justify-between gap-3 text-xs text-slate-500"><span>Pago {brl(agreement.paid_cents)} de {brl(agreement.total_cents)}</span><span>{progress}%</span></div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500" style={{ width: progress + "%" }}/></div>
                  <p className="mt-2 text-xs text-slate-600">{agreement.next_due_date ? "Próxima parcela: " + dateBr(agreement.next_due_date) + " · " + brl(agreement.next_due_cents) : "Nenhuma parcela pendente"}</p>
                </article>;
              })}
              {!agreements.length && <p className="px-5 py-8 text-center text-sm text-slate-500">Nenhum acordo no escopo atual.</p>}
            </div>
            {data?.agreements?.some((item: any) => item.archived) && <div className="border-t border-slate-100 px-5 py-3"><label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600"><input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)}/>Mostrar acordos arquivados</label></div>}
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="border-b border-slate-100 px-5 py-4"><h2 className="font-semibold text-slate-950">Depósitos operacionais por centro</h2><p className="mt-1 text-xs text-slate-500">Saldos físicos de cada depósito. O estoque central aparece separado no indicador acima até ser transferido.</p></div>
            <div className="divide-y divide-slate-100">
              {(data?.stock_by_cost_center ?? []).map((stock: any) => <article key={stock.cost_center_id} className="px-5 py-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0"><p className="font-semibold text-slate-900">{stock.code ? stock.code + " · " : ""}{stock.name}</p><p className="mt-1 text-xs text-slate-500">{(stock.stock_names ?? []).join(" · ") || "Depósito operacional"} · {Number(stock.items?.length ?? 0)} tipos de peça</p></div>
                  <strong className="shrink-0 text-sm tabular-nums text-slate-950">{brl(stock.value_cents)}</strong>
                </div>
                <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-100">
                  {(stock.items ?? []).map((item: any) => <div key={item.part_id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                    <div className="min-w-0"><p className="truncate text-xs font-semibold text-slate-800">{item.sku ? item.sku + " · " : ""}{item.name}</p><p className="mt-0.5 text-[11px] text-slate-500">Disponível {Number(item.available_quantity).toLocaleString("pt-BR", { maximumFractionDigits: 4 })} {item.unit_symbol || item.unit_code || "unidade não definida"} · Reservado {Number(item.reserved_quantity).toLocaleString("pt-BR", { maximumFractionDigits: 4 })}</p></div>
                    <strong className="shrink-0 text-xs tabular-nums text-slate-800">{brl(item.value_cents)}</strong>
                  </div>)}
                  {!(stock.items ?? []).length && <p className="px-3 py-3 text-xs text-slate-500">Nenhum saldo operacional lançado. Compras recebidas no estoque central precisam ser transferidas para este depósito.</p>}
                </div>
              </article>)}
              {!data?.stock_by_cost_center?.length && <p className="px-5 py-8 text-center text-sm text-slate-500">Nenhum depósito operacional ativo com centro de custo vinculado.</p>}
            </div>
          </div>
        </section>

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4"><div><h2 className="font-semibold text-slate-950">Compras recentes</h2><p className="mt-1 text-xs text-slate-500">Pedido, aprovação, recebimento e saldo a pagar.</p></div><button type="button" onClick={onOpenPurchases} className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white">Abrir compras <ArrowUpRight className="h-4 w-4"/></button></div>
          <div className="divide-y divide-slate-100">
            {(data?.purchases ?? []).slice(0, 6).map((purchase: any) => <article key={purchase.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"><div><p className="font-semibold text-slate-900">{purchase.supplier_name}</p><p className="mt-0.5 text-xs text-slate-500">{purchase.document_number || "Sem documento"} · {dateBr(purchase.purchase_date)} · {purchase.approval_status === "approved" ? "Aprovada" : purchase.approval_status === "pending" ? "Aguardando aprovação" : purchase.approval_status}</p></div><div className="text-right"><p className="text-sm font-semibold tabular-nums">{brl(purchase.total_cents)}</p><p className="mt-0.5 text-xs text-slate-500">Em aberto {brl(purchase.outstanding_cents)}</p></div></article>)}
            {!data?.purchases?.length && <p className="px-5 py-8 text-center text-sm text-slate-500">Nenhuma compra registrada.</p>}
          </div>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-3 pb-3 text-xs text-slate-400"><span>Atualizado em {dateBr(data?.as_of)}</span><button type="button" onClick={() => void overview.refetch()} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 font-semibold text-slate-600 hover:bg-slate-50"><RefreshCw className="h-3.5 w-3.5"/>Atualizar balanço</button></footer>
      </div>
    </main>
  );
}
