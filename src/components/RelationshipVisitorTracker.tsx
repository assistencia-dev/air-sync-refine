import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

const CONSENT_KEY = "dbs.relationship.analytics-consent.v1";
const VISITOR_KEY = "dbs.relationship.visitor.v1";
const SESSION_KEY = "dbs.relationship.session.v1";
const SESSION_VISITOR_KEY = "dbs.relationship.session-visitor.v1";
const CONSENT_VERSION = "website-analytics-v1";

type Consent = "accepted" | "essential" | null;

function createId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
    const random = Math.random() * 16 | 0;
    return (character === "x" ? random : (random & 0x3 | 0x8)).toString(16);
  });
}

function readOrCreate(storage: Storage, key: string) {
  const existing = storage.getItem(key);
  if (existing && /^[0-9a-f-]{36}$/i.test(existing)) return existing;
  const next = createId();
  storage.setItem(key, next);
  return next;
}

function pageMetadata() {
  const params = new URLSearchParams(window.location.search);
  let referrerHost: string | null = null;
  try {
    referrerHost = document.referrer ? new URL(document.referrer).hostname.toLowerCase() : null;
  } catch {
    referrerHost = null;
  }
  const userAgent = navigator.userAgent;
  const deviceClass = /iPad|Tablet/i.test(userAgent)
    ? "tablet"
    : /Mobi|Android|iPhone|iPod/i.test(userAgent)
      ? "mobile"
      : "desktop";
  const browserFamily = /Edg\//i.test(userAgent)
    ? "edge"
    : /OPR\//i.test(userAgent)
      ? "opera"
      : /Firefox\//i.test(userAgent)
        ? "firefox"
        : /Chrome\//i.test(userAgent)
          ? "chrome"
          : /Safari\//i.test(userAgent)
            ? "safari"
            : "other";
  return {
    path: window.location.pathname.slice(0, 300) || "/",
    referrerHost,
    utmSource: params.get("utm_source")?.slice(0, 100) ?? null,
    utmMedium: params.get("utm_medium")?.slice(0, 100) ?? null,
    utmCampaign: params.get("utm_campaign")?.slice(0, 100) ?? null,
    deviceClass,
    browserFamily,
  };
}

async function sendVisitorEvent(body: Record<string, unknown>) {
  try {
    const { error } = await supabase.functions.invoke("relationship-visitor-tracking", { body });
    return !error;
  } catch {
    // Analytics must never interrupt the public site or the customer chat.
    return false;
  }
}

export function RelationshipVisitorTracker() {
  const [consent, setConsent] = useState<Consent>(null);
  const [ready, setReady] = useState(false);
  const [showPreferences, setShowPreferences] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(CONSENT_KEY);
      setConsent(saved === "accepted" || saved === "essential" ? saved : null);
    } catch {
      setConsent("essential");
    }
    setReady(true);
  }, []);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== CONSENT_KEY) return;
      const next = event.newValue === "accepted" || event.newValue === "essential" ? event.newValue : null;
      if (next !== "accepted") {
        try {
          window.sessionStorage.removeItem(SESSION_KEY);
          window.sessionStorage.removeItem(SESSION_VISITOR_KEY);
        } catch { /* storage unavailable */ }
      }
      setConsent(next);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    if (!ready || consent !== "accepted") return;
    let visitorId: string;
    let sessionId: string;
    try {
      visitorId = readOrCreate(window.localStorage, VISITOR_KEY);
      const existingSession = window.sessionStorage.getItem(SESSION_KEY);
      const existingSessionVisitor = window.sessionStorage.getItem(SESSION_VISITOR_KEY);
      if (
        existingSession &&
        /^[0-9a-f-]{36}$/i.test(existingSession) &&
        existingSessionVisitor === visitorId
      ) {
        sessionId = existingSession;
      } else {
        sessionId = createId();
        window.sessionStorage.setItem(SESSION_KEY, sessionId);
        window.sessionStorage.setItem(SESSION_VISITOR_KEY, visitorId);
      }
    } catch {
      return;
    }

    const metadata = pageMetadata();
    const startedKey = SESSION_KEY + ".started:" + sessionId;
    const isNewSession = !window.sessionStorage.getItem(startedKey);
    if (isNewSession) {
      void sendVisitorEvent({
        action: "session_start", visitorId, sessionId, consentVersion: CONSENT_VERSION, ...metadata,
      }).then((saved) => {
        if (saved) window.sessionStorage.setItem(startedKey, "1");
      });
    } else {
      void sendVisitorEvent({ action: "page_view", visitorId, sessionId, ...metadata });
    }

    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const explicit = target.closest("[data-visitor-event='chat_open']");
      const anchor = target.closest("a[href]") as HTMLAnchorElement | null;
      if (explicit) {
        void sendVisitorEvent({ action: "contact_intent", visitorId, sessionId, intentType: "chat_widget", path: metadata.path });
      } else if (anchor && /(^|\/\/)wa\.me\//i.test(anchor.href)) {
        void sendVisitorEvent({ action: "contact_intent", visitorId, sessionId, intentType: "whatsapp", path: metadata.path });
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [ready, consent]);

  function acceptAnalytics() {
    try {
      window.localStorage.setItem(CONSENT_KEY, "accepted");
      setNotice("");
      setConsent("accepted");
      setShowPreferences(false);
    } catch {
      setNotice("Não foi possível salvar sua preferência neste navegador.");
    }
  }

  async function chooseEssentials() {
    let visitorId: string | null = null;
    try {
      visitorId = window.localStorage.getItem(VISITOR_KEY);
      window.localStorage.setItem(CONSENT_KEY, "essential");
      window.sessionStorage.removeItem(SESSION_KEY);
      window.sessionStorage.removeItem(SESSION_VISITOR_KEY);
      setConsent("essential");
    } catch {
      setNotice("Não foi possível salvar sua preferência neste navegador.");
      return;
    }

    let withdrawalError = false;
    if (visitorId) {
      try {
        const { error } = await supabase.functions.invoke("relationship-visitor-tracking", {
          body: { action: "withdraw", visitorId },
        });
        withdrawalError = Boolean(error);
      } catch {
        withdrawalError = true;
      }
    }

    try {
      if (!withdrawalError) window.localStorage.removeItem(VISITOR_KEY);
      setNotice(withdrawalError
        ? "A coleta foi interrompida imediatamente, mas a exclusão do histórico salvo não foi confirmada. Tente novamente para concluir a exclusão."
        : "");
      setShowPreferences(withdrawalError);
    } catch {
      setNotice("Sua preferência foi aplicada, mas não foi possível limpar os dados locais deste navegador.");
      setShowPreferences(true);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => { setNotice(""); setShowPreferences((current) => !current); }}
        className="fixed bottom-5 left-4 z-[79] rounded-full border border-slate-300 bg-white/95 px-3 py-2 text-[11px] font-semibold text-slate-600 shadow-sm backdrop-blur hover:bg-white"
        aria-expanded={showPreferences}
      >
        Privacidade
      </button>

      {ready && ((consent === null && !showPreferences) || showPreferences) && (
        <section
          className="fixed bottom-[4.5rem] left-4 z-[90] w-[min(440px,calc(100vw-2rem))] rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl"
          role="dialog"
          aria-label="Preferências de privacidade do site"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[.16em] text-blue-700">DBS AIR · PRIVACIDADE</p>
              <h2 className="mt-1 text-sm font-bold text-slate-900">Ajude a melhorar o site</h2>
            </div>
            {showPreferences && (
              <button type="button" onClick={() => setShowPreferences(false)} className="rounded-md p-1 text-slate-500 hover:bg-slate-100" aria-label="Fechar preferências">
                ×
              </button>
            )}
          </div>
          <p className="mt-2 text-xs leading-5 text-slate-600">
            Com sua autorização, medimos páginas visitadas, origem da visita, tipo de dispositivo e cliques em contato. Se depois você iniciar um atendimento, esse histórico poderá ser associado à conversa. Não coletamos nome para permitir a navegação, localização GPS, câmera, microfone ou contatos do aparelho. Você pode retirar a autorização e solicitar a exclusão do histórico em Privacidade.
          </p>
          <p className="mt-2 text-[10px] leading-4 text-slate-500">
            A opção “Somente essenciais” mantém o site e o atendimento funcionando sem análise de navegação. Você pode alterar esta escolha em Privacidade.
          </p>
          {notice && <p role="status" className="mt-2 rounded-lg bg-amber-50 p-2 text-[10px] leading-4 text-amber-800">{notice}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={acceptAnalytics} className="min-h-10 rounded-lg bg-[#1769D1] px-4 text-xs font-bold text-white">
              Aceitar análise
            </button>
            <button type="button" onClick={() => void chooseEssentials()} className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50">
              Somente essenciais
            </button>
          </div>
        </section>
      )}
    </>
  );
}
