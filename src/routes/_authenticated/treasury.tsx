import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Shield, Loader2, LayoutDashboard, Landmark, Warehouse, ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { decideDbsPurchaseApprovalFromTreasury, getTreasuryCloudState, postTreasuryLedgerEntry, saveTreasuryCostCenter } from "@/lib/treasury.functions";
import { Button } from "@/components/ui/button";
import { BrandLogo } from "@/components/BrandLogo";
import { MobileAdminNavigation } from "@/components/MobileAdminNavigation";
import { DbsInventoryPage } from "./dbs-inventory";
import { DbsFinanceMaterialRequestsPage } from "@/components/DbsFinanceMaterialRequestsPage";
import { DbsWarrantyManagementPage } from "@/components/DbsWarrantyManagementPage";
import { DbsTreasuryExecutiveOverviewPage } from "@/components/DbsTreasuryExecutiveOverviewPage";


export const Route = createFileRoute("/_authenticated/treasury")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "DBS TREASURY | Financeiro" },
      { name: "description", content: "Módulo Financeiro DBS TREASURY Enterprise Executive Suite" },
      { property: "og:title", content: "DBS TREASURY | Financeiro" },
      { property: "og:description", content: "Gestão financeira, compras, abastecimento e garantias DBS AIR." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: TreasuryPage,
});

// HTML completo do DBS TREASURY V10 fornecido pelo usuário
// Os links de CDN foram removidos das crases acidentais no original
const TREASURY_URL = "/treasury.html?v=20261202-finance-ledger-coherence-1";

function treasuryErrorStatus(error: unknown) {
  const candidate = error as any;
  return Number(candidate?.status ?? candidate?.statusCode ?? candidate?.context?.status
    ?? candidate?.response?.status ?? candidate?.cause?.status ?? candidate?.cause?.statusCode
    ?? candidate?.cause?.context?.status ?? candidate?.cause?.response?.status ?? 0);
}

function isTreasuryTransientReadError(error: unknown) {
  const status = treasuryErrorStatus(error);
  const message = error instanceof Error ? error.message : String(error ?? "");
  return [408, 425, 429, 500, 502, 503, 504].includes(status)
    || /(timeout|timed out|timeout manager|warp|gateway|temporar|network|fetch failed|connection reset|connection closed|upstream)/i.test(message);
}

async function getTreasuryCloudStateWithRecovery() {
  const delays = [0, 700, 1600];
  let lastError: unknown;
  for (let attempt = 0; attempt < delays.length; attempt += 1) {
    if (delays[attempt]) await new Promise((resolve) => window.setTimeout(resolve, delays[attempt]));
    try {
      return await getTreasuryCloudState();
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error ?? "");
      if (/token.*expired|bad_jwt|jwt.*expired/i.test(message)) {
        const refreshed = await supabase.auth.refreshSession();
        if (refreshed.error || !refreshed.data.session) {
          throw new Error("A sessão do Financeiro expirou. Entre novamente no DBS Air e abra o Treasury.");
        }
        return await getTreasuryCloudState();
      }
      if (!isTreasuryTransientReadError(error) || attempt === delays.length - 1) throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Não foi possível sincronizar o DBS TREASURY.");
}

function TreasuryPage() {
  const navigate = useNavigate();
  const [profile, setProfile] = useState<{ role_key?: string } | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const cloudReadyRef = useRef(false);
  const treasuryReadyMessageRef = useRef(false);
  const canApprovePurchasesRef = useRef(false);
  const [iframeReloadKey, setIframeReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [financeWorkspace, setFinanceWorkspace] = useState<"overview" | "treasury" | "inventory" | "warranties">("overview");
  const [financeInventorySection, setFinanceInventorySection] = useState<"parts" | "purchases" | "requests">("parts");
  const [pendingTreasuryModule, setPendingTreasuryModule] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const loadProfile = async () => {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || !auth.user) {
        if (!cancelled) navigate({ to: "/login", replace: true });
        return;
      }
      const { data: user, error } = await supabase
        .from("users")
        .select("role_key, status")
        .eq("auth_id", auth.user.id)
        .maybeSingle();
      if (error || !user || user.status !== "ativo" || !["SUPER_ADMIN", "FINANCEIRO_LEITURA", "FINANCEIRO_OPERADOR"].includes(user.role_key)) {
        if (!cancelled) navigate({ to: "/portal", replace: true });
        return;
      }
      if (!cancelled) {
        setProfile(user);
        setFinanceWorkspace(user.role_key === "FINANCEIRO_LEITURA" ? "treasury" : "overview");
      }
    };
    void loadProfile();
    return () => { cancelled = true; };
  }, [navigate]);

  useEffect(() => {
    treasuryReadyMessageRef.current = false;
    const handshakeTimeout = window.setTimeout(() => {
      if (!treasuryReadyMessageRef.current) {
        setCloudError("O DBS TREASURY não respondeu à inicialização. Recarregue o módulo para tentar novamente.");
        setLoading(true);
      }
    }, 20_000);
    return () => window.clearTimeout(handshakeTimeout);
  }, [iframeReloadKey]);

  useEffect(() => {
    canApprovePurchasesRef.current = profile?.role_key === "SUPER_ADMIN" || profile?.role_key === "FINANCEIRO_OPERADOR";
    iframeRef.current?.contentWindow?.postMessage(
      { type: "DBS_TREASURY_APPROVAL_CAPABILITY", canApprovePurchases: canApprovePurchasesRef.current },
      window.location.origin,
    );
  }, [profile?.role_key]);

  useEffect(() => {
    if (financeWorkspace !== "treasury" || !pendingTreasuryModule || loading) return;
    iframeRef.current?.contentWindow?.postMessage(
      { type: "DBS_TREASURY_OPEN_MODULE", moduleId: pendingTreasuryModule },
      window.location.origin,
    );
    setPendingTreasuryModule(null);
  }, [financeWorkspace, pendingTreasuryModule, loading, iframeReloadKey]);

  useLayoutEffect(() => {
    let treasuryCloudLoadInFlight = false;
    const handler = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== iframeRef.current?.contentWindow) return;
      const msg = event.data || {};
      if (msg.type === "DBS_TREASURY_VERIFY_ADMIN_PASSWORD") {
        const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
        const password = typeof msg.password === "string" ? msg.password : "";
        let ok = false;
        try {
          if (!requestId || !password || password.length > 128) {
            throw new Error("Invalid administrative password verification request.");
          }
          const { data: auth, error: authError } = await supabase.auth.getUser();
          if (authError || !auth.user?.email) {
            throw new Error("Administrator session is missing.");
          }
          const { data: user, error: userError } = await supabase
            .from("users")
            .select("role_key, status")
            .eq("auth_id", auth.user.id)
            .maybeSingle();
          if (userError || !user || user.status !== "ativo" || user.role_key !== "SUPER_ADMIN") {
            throw new Error("Current session is not an active SUPER_ADMIN.");
          }
          // Supabase Auth validates the live account password; no reusable secret is stored in HTML.
          const { data: verified, error: verifyError } = await supabase.auth.signInWithPassword({
            email: auth.user.email,
            password,
          });
          if (verifyError || verified.user?.id !== auth.user.id) {
            throw new Error("Administrative re-authentication failed.");
          }
          ok = true;
        } catch {
          ok = false;
        }
        iframeRef.current?.contentWindow?.postMessage(
          { type: "DBS_TREASURY_ADMIN_PASSWORD_RESULT", requestId, ok },
          window.location.origin,
        );
        return;
      }
      if (msg.type === "DBS_TREASURY_READY") {
        treasuryReadyMessageRef.current = true;
        if (cloudReadyRef.current || treasuryCloudLoadInFlight) return;
        treasuryCloudLoadInFlight = true;
        let timeoutId: number | null = null;
        try {
          const cloud = await Promise.race([
            getTreasuryCloudStateWithRecovery(),
            new Promise<never>((_resolve, reject) => {
              timeoutId = window.setTimeout(() => {
                reject(new Error("A leitura inicial do DBS TREASURY ultrapassou 20 segundos. A nuvem não confirmou a sincronização; tente novamente."));
              }, 20_000);
            }),
          ]);
          const cloudState = cloud?.state && typeof cloud.state === "object" && !Array.isArray(cloud.state)
            ? cloud.state as Record<string, unknown>
            : null;
          const localState = msg.state && typeof msg.state === "object" && !Array.isArray(msg.state)
            ? JSON.parse(JSON.stringify(msg.state)) as Record<string, unknown>
            : null;
          // Snapshot legado é somente leitura. Sem snapshot, o cache local serve
          // apenas como recuperação visual; os novos lançamentos seguem pelo Ledger.
          const stateToHydrate = cloudState || localState || {
            passivos: [], recorrencias: [], recebimentos: [], contasPagar: [],
            bancos: [], movimentacoes: [], auditoria: [], _meta: { version: 5 },
          };
          const costCenters = Array.isArray(cloud?.cost_centers) ? cloud.cost_centers : [];
          if (costCenters.length) {
            const currentMeta = stateToHydrate._meta && typeof stateToHydrate._meta === "object" && !Array.isArray(stateToHydrate._meta)
              ? stateToHydrate._meta as Record<string, unknown>
              : {};
            stateToHydrate._meta = {
              ...currentMeta,
              centrosCusto: costCenters.map((center: any) => ({
                id: String(center.id), codigo: String(center.code), nome: String(center.name), ativo: center.status === "active",
              })),
            };
          }
          cloudReadyRef.current = true;
          iframeRef.current?.contentWindow?.postMessage(
            { type: "DBS_TREASURY_CLOUD_STATE", state: stateToHydrate, ledgerEntryCount: cloud?.ledger_entry_count ?? 0, ledgerReport: cloud?.ledger_report ?? null, pendingPurchaseApprovals: cloud?.pending_purchase_approvals ?? [], canApprovePurchases: canApprovePurchasesRef.current },
            window.location.origin,
          );
          setCloudError(null);
          setLoading(false);
        } catch (err) {
          console.error("DBS Treasury cloud load:", err);
          setCloudError(err instanceof Error ? err.message : "Falha ao carregar o Financeiro.");
          // Keep the iframe covered until shared state is hydrated; local-only edits
          // could otherwise appear saved even while the cloud is unavailable.
          setLoading(true);
        } finally {
          if (timeoutId !== null) window.clearTimeout(timeoutId);
          treasuryCloudLoadInFlight = false;
        }
        return;
      }
      if (msg.type === "DBS_TREASURY_SAVE_COST_CENTER") {
        const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
        if (!requestId || !msg.center || typeof msg.center !== "object") return;
        try {
          if (!cloudReadyRef.current) throw new Error("O Financeiro ainda não terminou a sincronização inicial.");
          const result = await saveTreasuryCostCenter({ data: {
            code: String(msg.center.code || ""),
            name: String(msg.center.name || ""),
          } });
          iframeRef.current?.contentWindow?.postMessage(
            { type: "DBS_TREASURY_COST_CENTER_RESULT", requestId, ok: true, result },
            window.location.origin,
          );
          const cloud = await getTreasuryCloudState();
          const state = cloud?.state && typeof cloud.state === "object" ? cloud.state : null;
          if (state) iframeRef.current?.contentWindow?.postMessage(
            { type: "DBS_TREASURY_CLOUD_STATE", state, ledgerEntryCount: cloud?.ledger_entry_count ?? 0, ledgerReport: cloud?.ledger_report ?? null, pendingPurchaseApprovals: cloud?.pending_purchase_approvals ?? [], canApprovePurchases: canApprovePurchasesRef.current },
            window.location.origin,
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : "Falha ao salvar centro de custo.";
          iframeRef.current?.contentWindow?.postMessage(
            { type: "DBS_TREASURY_COST_CENTER_RESULT", requestId, ok: false, error: message },
            window.location.origin,
          );
        }
        return;
      }
      if (msg.type === "DBS_TREASURY_DECIDE_PURCHASE_APPROVAL") {
        const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
        if (!requestId) return;
        let result: unknown;
        try {
          if (!cloudReadyRef.current) throw new Error("O Financeiro ainda não terminou a sincronização inicial.");
          if (msg.decision !== "approved" && msg.decision !== "rejected") {
            throw new Error("Decisão de aprovação inválida.");
          }
          result = await decideDbsPurchaseApprovalFromTreasury({ data: {
            purchaseId: String(msg.purchaseId ?? ""),
            decision: msg.decision,
            reason: typeof msg.reason === "string" ? msg.reason : undefined,
            expectedVersion: Number(msg.expectedVersion),
          } });
        } catch (err) {
          const message = err instanceof Error ? err.message : "Falha ao registrar a decisão financeira.";
          iframeRef.current?.contentWindow?.postMessage(
            { type: "DBS_TREASURY_PURCHASE_APPROVAL_RESULT", requestId, ok: false, error: message },
            window.location.origin,
          );
          return;
        }

        // A decisão já foi confirmada pela transação. Uma falha ao atualizar a
        // leitura da fila não pode reportá-la falsamente como não concluída.
        iframeRef.current?.contentWindow?.postMessage(
          { type: "DBS_TREASURY_PURCHASE_APPROVAL_RESULT", requestId, ok: true, result },
          window.location.origin,
        );
        try {
          const cloud = await getTreasuryCloudState();
          const state = cloud?.state && typeof cloud.state === "object" ? cloud.state : null;
          iframeRef.current?.contentWindow?.postMessage(
            { type: "DBS_TREASURY_CLOUD_STATE", state, ledgerEntryCount: cloud?.ledger_entry_count ?? 0, ledgerReport: cloud?.ledger_report ?? null, pendingPurchaseApprovals: cloud?.pending_purchase_approvals ?? [] },
            window.location.origin,
          );
        } catch (refreshError) {
          console.warn("DBS Treasury approval completed; queue refresh failed:", refreshError);
        }
        return;
      }
      if (msg.type === "DBS_TREASURY_LEDGER_COMMAND") {
        const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
        if (!requestId || !msg.command || typeof msg.command !== "object") return;
        try {
          if (!cloudReadyRef.current) throw new Error("O Financeiro ainda não terminou a sincronização inicial.");
          const result = await postTreasuryLedgerEntry({ data: msg.command });
          iframeRef.current?.contentWindow?.postMessage(
            { type: "DBS_TREASURY_LEDGER_RESULT", requestId, ok: true, result },
            window.location.origin,
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : "Falha ao gravar o lançamento relacional.";
          console.error("DBS Treasury ledger command:", err);
          iframeRef.current?.contentWindow?.postMessage(
            { type: "DBS_TREASURY_LEDGER_RESULT", requestId, ok: false, error: message },
            window.location.origin,
          );
        }
      }
    };
    window.addEventListener("message", handler);
    return () => { window.removeEventListener("message", handler); };
  }, []);

  return (
    <div className="admin-mobile-shell treasury-shell flex min-h-screen flex-col pb-20 lg:pb-0" style={{ background: "#f4f8fc", fontFamily: "'Inter',system-ui,sans-serif" }}>
      <header className="flex h-16 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 shadow-sm sm:px-6">
        <div className="flex items-center gap-3"><BrandLogo frameClassName="rounded-lg px-2 py-1" imageClassName="h-9 w-auto max-w-[190px] object-contain" /><span className="hidden h-7 w-px bg-slate-200 sm:block" /><span className="text-xs font-bold uppercase tracking-widest" style={{ color: "#1769D1" }}>Módulo Financeiro · DBS TREASURY</span></div>
        <div className="flex items-center gap-3">{cloudError ? <span className="hidden max-w-[420px] truncate rounded-full bg-rose-50 px-3 py-1.5 text-[10px] font-bold text-rose-700 sm:inline-flex" title={cloudError}>Erro de sincronização</span> : <span className="hidden items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700 sm:inline-flex"><Shield className="h-3.5 w-3.5" /> Financeiro protegido</span>}<button onClick={() => navigate({ to: profile?.role_key === "FINANCEIRO_LEITURA" ? "/financeiro-acompanhamento" : profile?.role_key === "FINANCEIRO_OPERADOR" ? "/portal" : "/admin" })} className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-bold font-bold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"><ArrowLeft className="h-4 w-4" /> Voltar</button></div>
      </header>
      {(profile?.role_key === "SUPER_ADMIN" || profile?.role_key === "FINANCEIRO_OPERADOR") && <nav aria-label="Áreas do Financeiro" className="flex shrink-0 gap-2 overflow-x-auto border-b border-slate-200 bg-white px-4 py-2 sm:px-6">
        <Button variant="ghost" type="button" onClick={() => { setPendingTreasuryModule(null); setFinanceWorkspace("overview"); }} aria-pressed={financeWorkspace === "overview"} className={financeWorkspace === "overview" ? "rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white" : "rounded-xl bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200"}><LayoutDashboard className="h-4 w-4" aria-hidden="true" />Visão geral</Button>
        <Button variant="ghost" type="button" onClick={() => { setPendingTreasuryModule(null); setFinanceWorkspace("treasury"); }} aria-pressed={financeWorkspace === "treasury"} className={financeWorkspace === "treasury" ? "rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white" : "rounded-xl bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200"}><Landmark className="h-4 w-4" aria-hidden="true" />DBS TREASURY</Button>
        <Button variant="ghost" type="button" onClick={() => { setFinanceInventorySection("parts"); setFinanceWorkspace("inventory"); }} aria-pressed={financeWorkspace === "inventory"} className={financeWorkspace === "inventory" ? "rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white" : "rounded-xl bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200"}><Warehouse className="h-4 w-4" aria-hidden="true" />Estoque e abastecimento</Button>
        <Button variant="ghost" type="button" onClick={() => setFinanceWorkspace("warranties")} aria-pressed={financeWorkspace === "warranties"} className={financeWorkspace === "warranties" ? "rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white" : "rounded-xl bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200"}><ShieldCheck className="h-4 w-4" aria-hidden="true" />Garantias</Button>
      </nav>}
      <main className="relative flex-1 w-full bg-[#f5f7fb]" style={{ minHeight: "calc(100dvh - 64px)" }}>
        {financeWorkspace === "overview" && (profile?.role_key === "SUPER_ADMIN" || profile?.role_key === "FINANCEIRO_OPERADOR") ? (
          <DbsTreasuryExecutiveOverviewPage
            onOpenPurchases={() => { setFinanceInventorySection("purchases"); setFinanceWorkspace("inventory"); }}
            onOpenAgreements={() => { setPendingTreasuryModule("mod-passivos"); setFinanceWorkspace("treasury"); }}
          />
        ) : financeWorkspace === "inventory" && (profile?.role_key === "SUPER_ADMIN" || profile?.role_key === "FINANCEIRO_OPERADOR") ? (
          <div className="h-full min-h-0 overflow-y-auto">
            <div aria-label="Estoque, compras e abastecimento" className="sticky top-0 z-10 flex gap-2 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 sm:px-5">
              <Button variant="ghost" type="button" onClick={() => setFinanceInventorySection("parts")} aria-pressed={financeInventorySection === "parts"} className={financeInventorySection === "parts" ? "min-h-9 shrink-0 rounded-lg bg-blue-700 px-3 text-xs font-bold text-white" : "min-h-9 shrink-0 rounded-lg bg-slate-100 px-3 text-xs font-semibold text-slate-700"}>Catálogo e estoque</Button>
              <Button variant="ghost" type="button" onClick={() => setFinanceInventorySection("purchases")} aria-pressed={financeInventorySection === "purchases"} className={financeInventorySection === "purchases" ? "min-h-9 shrink-0 rounded-lg bg-blue-700 px-3 text-xs font-bold text-white" : "min-h-9 shrink-0 rounded-lg bg-slate-100 px-3 text-xs font-semibold text-slate-700"}>Compras</Button>
              <Button variant="ghost" type="button" onClick={() => setFinanceInventorySection("requests")} aria-pressed={financeInventorySection === "requests"} className={financeInventorySection === "requests" ? "min-h-9 shrink-0 rounded-lg bg-blue-700 px-3 text-xs font-bold text-white" : "min-h-9 shrink-0 rounded-lg bg-slate-100 px-3 text-xs font-semibold text-slate-700"}>Abastecimento da operação</Button>
            </div>
            {financeInventorySection === "requests"
              ? <DbsFinanceMaterialRequestsPage />
              : <DbsInventoryPage embedded initialSection={financeInventorySection} />}
          </div>
        ) : financeWorkspace === "warranties" && (profile?.role_key === "SUPER_ADMIN" || profile?.role_key === "FINANCEIRO_OPERADOR") ? (
          <div className="h-full min-h-0 overflow-y-auto"><DbsWarrantyManagementPage /></div>
        ) : <>
        {loading && <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-50 p-5">
          {cloudError ? (
            <div role="alert" className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-lg">
              <Shield className="mx-auto h-9 w-9 text-slate-600" />
              <h2 className="mt-3 text-base font-bold text-slate-900">Sincronização financeira não confirmada</h2>
              <p className="mt-2 break-words text-sm leading-6 text-slate-600">{cloudError}</p>
              <p className="mt-2 text-xs text-slate-500">O módulo permanecerá bloqueado para evitar alterações locais que não sejam gravadas na nuvem.</p>
              <button onClick={() => {
                cloudReadyRef.current = false;
                treasuryReadyMessageRef.current = false;
                setCloudError(null);
                setLoading(true);
                setIframeReloadKey((key) => key + 1);
              }} className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-700">
                Tentar sincronizar novamente
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-4"><Loader2 className="h-10 w-10 animate-spin text-blue-600" /><p className="text-sm font-semibold text-slate-600">Sincronizando DBS TREASURY com a nuvem…</p></div>
          )}
        </div>}
        <iframe
          className="admin-mobile-iframe treasury-content-frame"
          key={iframeReloadKey}
          ref={iframeRef}
          title="DBS TREASURY"
          src={TREASURY_URL}
          onLoad={() => {
            // The initial READY event can fire before the React shell finishes
            // attaching its listener. Ask the child to replay the current state.
            iframeRef.current?.contentWindow?.postMessage(
              { type: "DBS_TREASURY_REQUEST_READY" },
              window.location.origin,
            );
          }}
          sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-modals allow-downloads"
          style={{ width: "100%", height: "calc(100dvh - 64px)", border: "none", display: "block", background: "#f5f7fb" }}
        />
        </>}
      </main>
      {profile?.role_key === "SUPER_ADMIN" && <MobileAdminNavigation active="finance" currentPage="finance" />}
    </div>
  );
}
