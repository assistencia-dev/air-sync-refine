import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  importDbsControlOfflineCommands,
  importDbsControlOfflineEvidence,
  type DbsControlOfflineIdentity,
} from "@/lib/dbs-control-offline-package";

interface DbsControlOfflineSecureApi {
  createPackage: (payload: Record<string, unknown>, pin: string) => Promise<{ key: CryptoKey; expiresAt: number }>;
  openPackage: (pin: string, options?: { allowExpired?: boolean }) => Promise<{ payload: any; key: CryptoKey; expiresAt: number }>;
  metadata: () => Promise<{ exists: boolean; expiresAt?: number; createdAt?: number }>;
}
declare global {
  interface Window {
    DbsControlOfflineSecure?: DbsControlOfflineSecureApi;
  }
}

interface Props {
  state: Record<string, unknown> | null;
  identity: DbsControlOfflineIdentity;
  onQueueImported?: () => void;
}


async function ensureOfflineShellCached() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    throw new Error("Este navegador não oferece suporte ao aplicativo offline. Use o DBS Air instalado ou um navegador atualizado.");
  }
  if (navigator.onLine === false) {
    throw new Error("Conecte o aparelho à internet antes de preparar o modo offline.");
  }
  await navigator.serviceWorker.ready;
  const cacheNames = await caches.keys();
  // Never prepare a new encrypted package against an older worker cache:
  // its iframe or evidence queue could be a different version from this page.
  const cacheName = "dbs-air-static-v9-offline-queue-integrity-20261217";
  if (!cacheNames.includes(cacheName)) {
    throw new Error("A atualização offline ainda não terminou neste aparelho. Mantenha a internet ativa, recarregue o DBS Air e prepare novamente; seus pacotes e filas atuais foram preservados.");
  }
  const cache = await caches.open(cacheName);
  const required = [
    "/dbs-control-offline.html",
    "/dbs-control-offline-launcher.js?v=20261204-offline-launcher-1",
    "/dbs-control-offline-secure.js?v=20261204-offline-package-1",
    "/dbs-control.html",
    "/dbs-control-offline-evidence.js?v=20261217-offline-signature-order-1",
    "/dbs-control-theme.css?v=20261211-day-activities-list-only-1-20261216-company-os-filter-1",
    "/dbs-design-system.css?v=20261123-brand-header-cleanup-1&rev=20261207-filter-ux-1",
    "/dbs-control-pdf.js?v=20261207-professional-os-1",
    "/dbs-control-technician-route.js?v=20261125-11",
    "/dbs-control-route-planner.js?v=20261125-4",
    "/dbs-control-employee-days.js?v=20261202-activity-dates-2",
    "/dbs-control-employee-nav.js?v=20261029-ops-workspace-1",
    "/dbs-control-pmoc-route.js?v=20261201-2",
    "/dbs-control-os-viewer.js?v=20261111-phase3-car-gas-1&recovery=20261117",
    "/dbs-control-ux.js?v=20261114-erp-clean-ui-2&rev=20261209-os-filter-combo-ux-1-20261211-safe-media-url-1",
    "/dbs-control-observations.js?v=20261011-main-1",
    "/dbs-control-company-groups.js?v=20261216-company-groups-1",
    "/dbs-control-import.js?v=20261006-1",
    "/dbs-control-orcamentos-v2.js?v=20261111-relational-approval-2",
    "/dbs-control-orcamentos-pdf.js?v=20261014-pdf-standard-1",
    "/dbs-control-orcamentos-flex.js?v=20261204-draft-save-2",
    "/vendor/jspdf.umd.min.js",
    "/vendor/jszip.min.js",
    "/vendor/xlsx.full.min.js",
  ];  for (const asset of required) {
    const response = await cache.match(asset);
    if (!response) {
      throw new Error("O recurso offline " + asset + " ainda não foi armazenado. Mantenha a internet ativa, recarregue o DBS CONTROL e tente preparar novamente.");
    }
  }
}

function loadSecureApi() {
  if (typeof window === "undefined") return Promise.reject(new Error("O navegador não está disponível."));
  if (window.DbsControlOfflineSecure) return Promise.resolve(window.DbsControlOfflineSecure);
  return new Promise<DbsControlOfflineSecureApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/dbs-control-offline-secure.js?v=20261204-offline-package-1";
    script.async = true;
    script.onload = () => window.DbsControlOfflineSecure
      ? resolve(window.DbsControlOfflineSecure)
      : reject(new Error("Não foi possível carregar a proteção do pacote offline."));
    script.onerror = () => reject(new Error("Não foi possível carregar o módulo offline. Verifique a conexão."));
    document.head.appendChild(script);
  });
}

async function requestOfflineEvidenceSync(frame: HTMLIFrameElement | null) {
  const frameWindow = frame?.contentWindow;
  if (!frameWindow) {
    throw new Error("Abra o painel do colaborador para confirmar o envio das assinaturas offline.");
  }
  return new Promise<{ pendingCount: number; pendingSignatureCount: number }>((resolve, reject) => {
    const finish = (error?: Error, result?: { pendingCount: number; pendingSignatureCount: number }) => {
      window.removeEventListener("message", handleMessage);
      window.clearTimeout(timeout);
      if (error) reject(error);
      else resolve(result ?? { pendingCount: 0, pendingSignatureCount: 0 });
    };
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== frameWindow || event.origin !== window.location.origin) return;
      const message = event.data ?? {};
      if (message.type !== "DBS_CONTROL_OFFLINE_EVIDENCE_SYNC_RESULT") return;
      finish(undefined, {
        pendingCount: Math.max(0, Number(message.pendingCount) || 0),
        pendingSignatureCount: Math.max(0, Number(message.pendingSignatureCount) || 0),
      });
    };
    const timeout = window.setTimeout(() => {
      finish(new Error("Não foi possível confirmar o envio das assinaturas. A conclusão continua protegida e a fila permanece guardada neste aparelho."));
    }, 150000);
    window.addEventListener("message", handleMessage);
    frameWindow.postMessage({ type: "DBS_CONTROL_OFFLINE_EVIDENCE_SYNC" }, window.location.origin);
  });
}

export function DbsControlOfflinePreparation({ state, identity, onQueueImported }: Props) {
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [hasPackage, setHasPackage] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    void loadSecureApi()
      .then((api) => api.metadata())
      .then((metadata) => {
        if (!mountedRef.current) return;
        setHasPackage(metadata.exists);
        setExpiresAt(metadata.expiresAt ?? null);
      })
      .catch(() => {
        // The preparation panel remains usable; the durable operation reports the real error.
      });
    return () => { mountedRef.current = false; };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setError("Conecte o aparelho à internet para atualizar o pacote offline e validar as permissões atuais.");
      return;
    }
    if (!state || !Array.isArray(state.ordens) || state.ordens.length === 0) {
      setError("Não há OS autorizada carregada para preparar neste aparelho. Aguarde a atribuição de uma OS e sincronize online.");
      return;
    }
    if (!identity.employeeId) {
      setError("Não foi possível confirmar o vínculo do colaborador. O pacote não foi criado.");
      return;
    }
    if (!/^\d{8,12}$/.test(pin) || /^(\d)\1+$/.test(pin)) {
      setError("Use um PIN de 6 a 12 números, sem repetir o mesmo dígito.");
      return;
    }
    if (pin !== confirmPin) {
      setError("Os PINs não conferem.");
      return;
    }

    setBusy(true);
    try {
      await ensureOfflineShellCached();
      const api = await loadSecureApi();
      const imported = { commandsImported: 0, evidenceImported: 0 };
      const metadata = await api.metadata();
      if (metadata.exists) {
        // An expired package may still be opened with the correct PIN to
        // recover its encrypted queue. Keep its key active until commands are
        // safely imported; replacing the package earlier would strand them.
        const previous = await api.openPackage(pin, { allowExpired: true });
        const evidence = await importDbsControlOfflineEvidence(previous.key);
        imported.evidenceImported = evidence.evidenceImported;

        // Upload required signatures first. Optional photos may remain pending,
        // but no completion command is imported until every signature is in
        // authenticated Storage and its relational attachment row is recorded.
        const frame = document.querySelector<HTMLIFrameElement>('iframe[title="DBS CONTROL"]');
        const evidenceStatus = await requestOfflineEvidenceSync(frame);
        if (evidenceStatus.pendingSignatureCount > 0) {
          throw new Error(
            evidenceStatus.pendingSignatureCount +
            " assinatura(s) ainda aguardam confirmação no armazenamento seguro. As conclusões permanecem criptografadas e não foram enviadas; tente novamente quando a conexão estabilizar.",
          );
        }

        const commands = await importDbsControlOfflineCommands(previous.key);
        imported.commandsImported = commands.commandsImported;
        if (imported.commandsImported || imported.evidenceImported) {
          onQueueImported?.();
          frame?.contentWindow?.postMessage({ type: "DBS_CONTROL_OFFLINE_QUEUE_IMPORTED" }, window.location.origin);
        }
      }

      const now = Date.now();
      const payload = {
        version: 1,
        issuedAt: now,
        expiresAt: now + 72 * 60 * 60 * 1000,
        identity: {
          employeeId: identity.employeeId,
          employeeName: identity.employeeName,
          employeeEmail: identity.employeeEmail ?? null,
          baseActive: Boolean(identity.baseActive),
          baseName: identity.baseName ?? null,
          canIssueWorkOrders: false,
        },
        // This is the server-filtered view for this employee's RH link.
        state,
      };
      const created = await api.createPackage(payload, pin);
      setHasPackage(true);
      setExpiresAt(created.expiresAt);
      setPin("");
      setConfirmPin("");
      setNotice(
        "Pacote atualizado por 72 horas. " +
        imported.commandsImported + " alteração(ões) e " +
        imported.evidenceImported + " evidência(s) pendente(s) foram preparadas para sincronização.",
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível preparar o modo offline.");
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }

  return (
    <>
      <div className="relative z-10 flex w-full shrink-0 justify-end border-t border-slate-200 bg-white px-3 py-2 sm:px-4">
        <button
          type="button"
          onClick={() => { setError(""); setNotice(""); setOpen(true); }}
          className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-[11px] font-bold text-slate-700 shadow-sm hover:bg-slate-50"
          title="Preparar as ordens autorizadas para trabalhar sem internet"
        >
          <span aria-hidden="true">⇩</span> {hasPackage ? "Sincronizar offline" : "Preparar offline"}
        </button>
      </div>
      {open && (
        <div className="absolute inset-0 z-40 flex items-end justify-center bg-slate-950/35 p-3 sm:items-center">
          <section role="dialog" aria-modal="true" aria-labelledby="dbs-offline-title" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[.14em] text-sky-700">Atendimento sem internet</p>
                <h2 id="dbs-offline-title" className="mt-1 text-lg font-black text-slate-900">{hasPackage ? "Atualizar acesso offline" : "Preparar este aparelho"}</h2>
              </div>
              <button type="button" onClick={() => { setPin(""); setConfirmPin(""); setOpen(false); }} aria-label="Fechar" className="rounded-lg px-2 py-1 text-lg text-slate-500 hover:bg-slate-100">×</button>
            </div>
            <p className="mt-3 text-sm leading-6 text-slate-600">
              As OS já atribuídas a este colaborador serão guardadas criptografadas neste aparelho. O acesso offline vale por até 72 horas e não permite abrir novas OS. Ao voltar a internet, entre normalmente e use este mesmo PIN para liberar a sincronização.
            </p>
            <p className="mt-2 text-xs text-slate-500">
              {expiresAt && expiresAt > Date.now()
                ? "Pacote atual válido até " + new Date(expiresAt).toLocaleString("pt-BR") + "."
                : hasPackage
                  ? "O pacote atual precisa ser renovado."
                  : "Prepare o pacote enquanto estiver conectado à internet."}
            </p>
            <form className="mt-4 space-y-3" onSubmit={submit}>
              <label className="block text-xs font-bold text-slate-700">
                PIN numérico (8 a 12 dígitos)
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  pattern="[0-9]{8,12}"
                  maxLength={12}
                  value={pin}
                  onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 12))}
                  className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base tracking-[.25em] outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100"
                  required
                />
              </label>
              <label className="block text-xs font-bold text-slate-700">
                Confirmar PIN
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  pattern="[0-9]{8,12}"
                  maxLength={12}
                  value={confirmPin}
                  onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, "").slice(0, 12))}
                  className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base tracking-[.25em] outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100"
                  required
                />
              </label>
              {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
              {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</p>}
              <div className="flex gap-2 pt-1">
                <button type="button" onClick={() => { setPin(""); setConfirmPin(""); setOpen(false); }} className="min-h-11 flex-1 rounded-xl border border-slate-200 px-3 text-sm font-bold text-slate-600">Fechar</button>
                <button type="submit" disabled={busy || !state} className="min-h-11 flex-1 rounded-xl bg-sky-700 px-3 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
                  {busy ? "Preparando…" : hasPackage ? "Desbloquear e sincronizar" : "Preparar aparelho"}
                </button>
              </div>
            </form>
            <p className="mt-3 text-[10px] leading-5 text-slate-400">
              O PIN não é enviado ao servidor. Ao voltar a internet, será necessário entrar normalmente no DBS Air para sincronizar as alterações.
            </p>
          </section>
        </div>
      )}
    </>
  );
}