import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Bell, BookOpen, CheckCircle2, ExternalLink, Loader2, MessageCircle, Send, ShieldCheck, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

async function functionFailureMessage(error: unknown, data: any, fallback: string) {
  const context = (error as any)?.context;
  let payload = data ?? null;
  if (context instanceof Response) { try { payload = await context.clone().json(); } catch { /* empty */ } }
  const code = String(payload?.error ?? "");
  const messages: Record<string, string> = { rate_limit_secret_missing: "Falta configurar a proteção antispam do chat no Supabase.", rate_limit_unavailable: "A proteção de segurança do chat está indisponível.", rate_limited: "Muitas tentativas. Aguarde e tente novamente.", email_delivery_not_configured: "O envio do link seguro ainda não está configurado.", email_delivery_failed: "A mensagem foi salva, mas o link de acesso não foi enviado.", origin_not_allowed: "Este domínio não está autorizado para usar o chat." };
  return messages[code] || String(payload?.message ?? (error instanceof Error ? error.message : "")) || fallback;
}

type ChatMessage = { id: string; sender_type: "visitor" | "admin" | "system"; body: string; created_at: string };
type PublicArticle = { id: string; title: string; summary: string | null; body: string; cta_text: string | null; cta_url: string | null; published_at: string | null; status: string };
type CaptureResult = { contactId: string; conversationId: string; conversationToken: string; message: string };
const CHAT_SESSION_KEY = "dbs.relationship.chat.v1";

function decodeBase64Url(value: string) {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

export function RelationshipPublicWidget() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [publicConfig, setPublicConfig] = useState<{ chatOnline: boolean; welcomeMessage: string; offlineMessage: string; pushAvailable: boolean } | null>(null);
  const [notice, setNotice] = useState("");
  const [capture, setCapture] = useState<CaptureResult | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [notifications, setNotifications] = useState<Array<{ id: string; publication_id?: string | null; title: string; body: string; cta_text?: string | null; cta_url?: string | null; created_at: string; isRead: boolean }>>([]);
  const [selectedArticle, setSelectedArticle] = useState<PublicArticle | null>(null);
  const [articleBusy, setArticleBusy] = useState(false);
  const [activeView, setActiveView] = useState<"conversation" | "news">("conversation");
  const [reply, setReply] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  const [consentEmail, setConsentEmail] = useState(false);
  const [formMode, setFormMode] = useState<"new" | "resume" | "sent">("new");
  const [emailLinkSent, setEmailLinkSent] = useState(true);
  const [resumeEmail, setResumeEmail] = useState("");
  const [pushBusy, setPushBusy] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const conversationToken = capture?.conversationToken;

  useEffect(() => {
    let active = true;
    void supabase.functions.invoke("relationship-public-config", { method: "GET" })
      .then(({ data, error }) => {
        if (active && !error && data?.ok) {
          setPublicConfig({
            chatOnline: data.chatOnline !== false,
            welcomeMessage: String(data.welcomeMessage ?? ""),
            offlineMessage: String(data.offlineMessage ?? ""),
            pushAvailable: data.pushAvailable === true,
          });
        }
      }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("relationship_access") || params.has("relationship_verify") || params.has("relationship_unsubscribe")) return;
    try {
      const raw = window.localStorage.getItem(CHAT_SESSION_KEY) ?? window.sessionStorage.getItem(CHAT_SESSION_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as Partial<CaptureResult>;
      if (
        typeof saved.contactId !== "string" ||
        typeof saved.conversationId !== "string" ||
        typeof saved.conversationToken !== "string" ||
        saved.conversationToken.length < 40
      ) {
        window.localStorage.removeItem(CHAT_SESSION_KEY); window.sessionStorage.removeItem(CHAT_SESSION_KEY);
        return;
      }
      const restored: CaptureResult = {
        contactId: saved.contactId,
        conversationId: saved.conversationId,
        conversationToken: saved.conversationToken,
        message: "Conversa retomada nesta sessão.",
      };
      setCapture(restored);
      try { window.localStorage.setItem(CHAT_SESSION_KEY, JSON.stringify(restored)); window.sessionStorage.removeItem(CHAT_SESSION_KEY); } catch { /* storage unavailable */ }
      setOpen(true);
      void supabase.functions.invoke("relationship-public-conversation", {
        body: { action: "list", token: restored.conversationToken },
      }).then(({ data, error }) => {
        if (error || !data?.ok) {
          window.localStorage.removeItem(CHAT_SESSION_KEY);
          window.sessionStorage.removeItem(CHAT_SESSION_KEY);
          setCapture(null);
          setNotice("Sua sessão anterior expirou. Deixe uma nova mensagem para continuar.");
          return;
        }
        setMessages(Array.isArray(data.messages) ? data.messages : []);
      }).catch(() => {
        setNotice("Não foi possível recuperar a conversa nesta sessão.");
      });
    } catch {
      window.localStorage.removeItem(CHAT_SESSION_KEY);
      window.sessionStorage.removeItem(CHAT_SESSION_KEY);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const verifyToken = params.get("relationship_verify");
    const unsubscribeToken = params.get("relationship_unsubscribe");
    const action = verifyToken
      ? { action: "verify_email", token: verifyToken }
      : unsubscribeToken
        ? { action: "unsubscribe", token: unsubscribeToken }
        : null;
    if (!action) return;
    void supabase.functions.invoke("relationship-public-intake", { body: action }).then(({ data, error }) => {
      setNotice(error ? "Não foi possível concluir esta solicitação. Entre em contato com a DBS." :
        verifyToken ? (data?.verified ? "E-mail confirmado. Obrigado por se conectar à DBS!" : "Não foi possível confirmar o e-mail.") :
        (data?.unsubscribed ? "Sua inscrição foi cancelada." : "Não foi possível cancelar a inscrição."));
      params.delete("relationship_verify");
      params.delete("relationship_unsubscribe");
      const suffix = params.toString();
      window.history.replaceState({}, "", window.location.pathname + (suffix ? "?" + suffix : "") + window.location.hash);
      setOpen(true);
    }).catch(() => setNotice("Não foi possível concluir esta solicitação."));
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const accessToken = params.get("relationship_access");
    if (!accessToken) return;
    params.delete("relationship_access");
    const query = params.toString();
    window.history.replaceState({}, "", window.location.pathname + (query ? "?" + query : "") + window.location.hash);
    setOpen(true);
    setBusy(true);
    void supabase.functions.invoke("relationship-public-conversation", {
      body: { action: "list", token: accessToken },
    }).then(({ data, error }) => {
      if (error || !data?.ok || !data.contactId || !data.conversationId) {
        setNotice("Este link de conversa expirou ou não está mais disponível.");
        return;
      }
      const resumedCapture = {
        contactId: data.contactId,
        conversationId: data.conversationId,
        conversationToken: accessToken,
        message: "Conversa retomada.",
      };
      setCapture(resumedCapture);
      try { window.localStorage.setItem(CHAT_SESSION_KEY, JSON.stringify(resumedCapture)); } catch { /* session storage may be unavailable */ }
      setMessages(Array.isArray(data.messages) ? data.messages : []);
      setNotice("Você voltou à conversa com a DBS.");
    }).catch(() => {
      setNotice("Não foi possível recuperar sua conversa com a DBS.");
    }).finally(() => setBusy(false));
  }, []);

  useEffect(() => {
    if (!capture?.conversationToken || !open) return;
    let disposed = false;
    const refresh = async () => {
      const { data, error } = await supabase.functions.invoke("relationship-public-conversation", {
        body: { action: "list", token: capture.conversationToken },
      });
      if (!disposed && !error && Array.isArray(data?.messages)) setMessages(data.messages);
    };
    void refresh();
    const interval = window.setInterval(() => void refresh(), 8000);
    return () => { disposed = true; window.clearInterval(interval); };
  }, [capture?.conversationToken, open]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [messages]);

  async function submitCapture(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    const { data, error } = await supabase.functions.invoke("relationship-public-intake", {
      body: {
        action: "capture_lead", name, email, company, phone, message, consentEmail,
        sourceUrl: window.location.href,
        company_website: (event.currentTarget.elements.namedItem("company_website") as HTMLInputElement | null)?.value ?? "",
      },
    });
    setBusy(false);
    if (error || !data?.ok) {
      setNotice(await functionFailureMessage(error, data, "Não foi possível enviar agora. Tente novamente."));
      return;
    }
    if (data.contactId && data.conversationId && data.conversationToken) {
      const nextCapture = {
        contactId: data.contactId,
        conversationId: data.conversationId,
        conversationToken: data.conversationToken,
        message: data.message ?? "Mensagem enviada à DBS.",
      };
      setCapture(nextCapture);
      try { window.localStorage.setItem(CHAT_SESSION_KEY, JSON.stringify(nextCapture)); } catch { /* storage unavailable */ }
      setNotice(data.message ?? "Mensagem enviada à DBS.");
      setMessage("");
      return;
    }
    if (data.received === true && !data.awaitingEmail) {
      setEmailLinkSent(false);
      setFormMode("sent");
      setNotice(data.message || "Sua mensagem foi recebida pela DBS. Nossa equipe retornará pelos contatos informados.");
      setMessage("");
      return;
    }
    if (data.awaitingEmail === true) {
      setEmailLinkSent(true);
      setFormMode("sent");
      setNotice(data.message || "Enviamos um link seguro para seu e-mail. Confirme para abrir sua conversa com a DBS.");
      setMessage("");
      return;
    }
    if (!data.contactId || !data.conversationToken) {
      setNotice("A DBS recebeu a solicitação, mas não foi possível abrir a conversa neste navegador.");
      return;
    }
    const nextCapture = {
      contactId: data.contactId,
      conversationId: data.conversationId,
      conversationToken: data.conversationToken,
      message: data.message ?? "Mensagem enviada à DBS.",
    };
    setCapture(nextCapture);
    try { window.localStorage.setItem(CHAT_SESSION_KEY, JSON.stringify(nextCapture)); } catch { /* session storage may be unavailable */ }
    setNotice(data.message ?? "Mensagem enviada à DBS.");
    setMessage("");
    if (consentEmail) setNotice((data.message ?? "Mensagem enviada à DBS.") + " Enviaremos uma confirmação para seu e-mail.");
  }

  async function submitResume(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    const { data, error } = await supabase.functions.invoke("relationship-public-intake", {
      body: { action: "request_access", email: resumeEmail.trim().toLowerCase() },
    });
    setBusy(false);
    if (error || !data?.ok) {
      setNotice(await functionFailureMessage(error, data, "Não foi possível solicitar o acesso agora."));
      return;
    }
    setFormMode("sent");
    setNotice(data.message || "Se houver uma conversa vinculada a este e-mail, enviaremos um link seguro.");
  }

  async function openNotifications() {
    if (!capture) return;
    setActiveView("news");
    setSelectedArticle(null);
    const { data, error } = await supabase.functions.invoke("relationship-public-conversation", {
      body: { action: "list_notifications", token: capture.conversationToken },
    });
    if (error || !data?.ok) {
      setNotice("Não foi possível carregar as novidades da DBS.");
      return;
    }
    setNotifications(Array.isArray(data.notifications) ? data.notifications : []);
  }

  async function markNotificationRead(notificationId: string) {
    if (!capture) return;
    const { error } = await supabase.functions.invoke("relationship-public-conversation", {
      body: { action: "mark_notification_read", token: capture.conversationToken, notificationId },
    });
    if (!error) setNotifications((current) => current.map((item) => item.id === notificationId ? { ...item, isRead: true } : item));
  }

  async function openNotificationArticle(notificationId: string) {
    if (!capture) return;
    setArticleBusy(true);
    setSelectedArticle(null);
    const { data, error } = await supabase.functions.invoke("relationship-public-conversation", {
      body: { action: "get_notification_article", token: capture.conversationToken, notificationId },
    });
    setArticleBusy(false);
    if (error || !data?.ok || !data.publication) {
      setNotice("Este artigo não está mais disponível. Atualize as novidades ou fale com a DBS.");
      return;
    }
    setSelectedArticle(data.publication as PublicArticle);
    await markNotificationRead(notificationId);
    setNotice("");
  }

  async function submitReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!capture || !reply.trim()) return;
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("relationship-public-conversation", {
      body: { action: "send", token: capture.conversationToken, message: reply },
    });
    setBusy(false);
    if (error || !data?.ok) {
      setNotice("Não foi possível enviar a mensagem. Tente novamente.");
      return;
    }
    setMessages(Array.isArray(data.messages) ? data.messages : messages);
    setReply("");
  }

  async function enablePush() {
    if (!capture) return;
    setPushBusy(true);
    try {
      if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
        throw new Error("Seu navegador não oferece notificações push.");
      }
      const { data: config, error: configError } = await supabase.functions.invoke("relationship-public-config", { method: "GET" });
      if (configError || !config?.pushAvailable || !config?.vapidPublicKey) {
        throw new Error("Notificações ainda não estão configuradas neste portal.");
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("A permissão de notificações não foi concedida.");
      const registration = await navigator.serviceWorker.register("/relationship-push/sw.js", { scope: "/relationship-push/" });
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeBase64Url(config.vapidPublicKey),
      });
      const { error } = await supabase.functions.invoke("relationship-public-intake", {
        body: { action: "subscribe_push", contactId: capture.contactId, token: capture.conversationToken, subscription: subscription.toJSON() },
      });
      if (error) throw new Error("Não foi possível salvar sua permissão de notificações.");
      setNotice("Notificações da DBS ativadas neste dispositivo.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Não foi possível ativar as notificações.");
    } finally {
      setPushBusy(false);
    }
  }

  useEffect(() => {
    if (!conversationToken) return;
    const params = new URLSearchParams(window.location.search);
    const notificationId = params.get("relationship_notification");
    if (!notificationId) return;
    params.delete("relationship_notification");
    const suffix = params.toString();
    window.history.replaceState({}, "", window.location.pathname + (suffix ? "?" + suffix : "") + window.location.hash);
    let active = true;
    setOpen(true);
    setActiveView("news");
    void (async () => {
      setArticleBusy(true);
      const { data, error } = await supabase.functions.invoke("relationship-public-conversation", {
        body: { action: "get_notification_article", token: conversationToken, notificationId },
      });
      if (!active) return;
      setArticleBusy(false);
      if (error || !data?.ok || !data.publication) {
        setNotice("Este artigo não está mais disponível. Abra as novidades para atualizar a lista.");
        return;
      }
      setSelectedArticle(data.publication as PublicArticle);
      const { error: readError } = await supabase.functions.invoke("relationship-public-conversation", {
        body: { action: "mark_notification_read", token: conversationToken, notificationId },
      });
      if (!active) return;
      if (!readError) setNotifications((current) => current.map((item) => item.id === notificationId ? { ...item, isRead: true } : item));
    })();
    return () => { active = false; };
  }, [conversationToken]);

  return (
    <>
      <button type="button" onClick={() => setOpen((value) => !value)}
        className="fixed bottom-5 right-5 z-[80] inline-flex min-h-14 items-center gap-3 rounded-full bg-[#1769D1] px-5 text-sm font-bold text-white shadow-[0_12px_35px_rgba(23,105,209,.35)] transition hover:-translate-y-0.5 hover:bg-[#1259B7]"
        aria-expanded={open} aria-label={open ? "Fechar conversa com a DBS" : "Conversar com a DBS"}>
        {open ? <X className="h-5 w-5" /> : <MessageCircle className="h-5 w-5" />}
        <span>{open ? "Fechar" : "Converse com a DBS"}</span>
      </button>

      {open && (
        <section className="fixed bottom-[88px] right-4 z-[80] flex max-h-[min(78dvh,720px)] w-[min(420px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
          role="dialog" aria-modal="false" aria-label="Relacionamento DBS Air">
          <header className="flex items-center justify-between bg-[#102B4C] px-5 py-4 text-white">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[.18em] text-blue-200">DBS AIR</p>
              <h2 className="mt-1 text-base font-bold">Relacionamento</h2>
              <p className="mt-0.5 text-xs text-blue-100">Converse com nossa equipe</p>
            </div>
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/10"><MessageCircle className="h-5 w-5" /></span>
          </header>

          {!capture ? (
            formMode === "sent" ? (
              <div className="space-y-4 p-5">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm leading-6 text-emerald-900">
                  <p className="font-bold">{emailLinkSent ? "Confira seu e-mail" : "Mensagem recebida pela DBS"}</p>
                  <p className="mt-1">{notice}</p>
                  {emailLinkSent ? (
                    <p className="mt-2 text-xs">Depois da confirmação, este navegador lembrará a conversa. Você não precisará preencher seus dados novamente.</p>
                  ) : (
                    <p className="mt-2 text-xs">O atendimento já foi registrado. Se precisar complementar, envie outra mensagem usando o mesmo e-mail.</p>
                  )}
                </div>
                {emailLinkSent ? (
                  <button type="button" onClick={() => { setResumeEmail(email || resumeEmail); setFormMode("resume"); setNotice(""); }} className="min-h-10 w-full rounded-lg border border-slate-300 px-3 text-xs font-bold">Solicitar outro link</button>
                ) : (
                  <button type="button" onClick={() => { setFormMode("new"); setNotice(""); }} className="min-h-10 w-full rounded-lg border border-slate-300 px-3 text-xs font-bold">Enviar outra mensagem</button>
                )}
                <button type="button" onClick={() => { setFormMode("new"); setNotice(""); }} className="min-h-9 w-full text-xs font-semibold text-blue-700">Voltar ao atendimento</button>
              </div>
            ) : formMode === "resume" ? (
              <form onSubmit={submitResume} className="space-y-4 p-5">
                <p className="rounded-xl bg-blue-50 p-3 text-sm text-blue-900">Informe o mesmo e-mail usado na primeira conversa. Enviaremos um link seguro para abrir o atendimento existente, sem criar outro lead.</p>
                <label className="block text-xs font-semibold text-slate-700">Seu e-mail
                  <input required type="email" maxLength={254} value={resumeEmail} onChange={(e) => setResumeEmail(e.target.value)} autoComplete="email" className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900" />
                </label>
                {notice && <p role="status" className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">{notice}</p>}
                <button disabled={busy} className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#1769D1] px-4 text-sm font-bold text-white disabled:opacity-60">{busy ? "Solicitando..." : "Enviar link de acesso"}</button>
                <button type="button" onClick={() => { setFormMode("new"); setNotice(""); }} className="min-h-9 w-full text-xs font-semibold text-blue-700">Ainda não conversei com a DBS</button>
              </form>
            ) : (
              <form onSubmit={submitCapture} className="space-y-3 overflow-y-auto p-5">
                <div className="rounded-xl bg-blue-50 p-3 text-sm text-blue-900">
                  {publicConfig?.chatOnline === false ? (publicConfig.offlineMessage || "Nossa equipe está temporariamente indisponível. Deixe sua mensagem e retornaremos.") : (publicConfig?.welcomeMessage || "Quer conhecer nossos serviços ou tirar uma dúvida? Deixe sua mensagem.")}
                </div>
                <button type="button" onClick={() => { setResumeEmail(email); setFormMode("resume"); setNotice(""); }} className="text-left text-xs font-bold text-blue-700 hover:underline">Já falou com a DBS? Retomar conversa</button>
                <label className="block text-xs font-semibold text-slate-700">Seu nome
                  <input required minLength={2} maxLength={160} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900" />
                </label>
                <label className="block text-xs font-semibold text-slate-700">Seu e-mail
                  <input required type="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900" />
                </label>
                <label className="block text-xs font-semibold text-slate-700">Empresa (opcional)
                  <input maxLength={180} value={company} onChange={(e) => setCompany(e.target.value)} autoComplete="organization" className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900" />
                </label>
                <label className="block text-xs font-semibold text-slate-700">Telefone (opcional)
                  <input maxLength={40} value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900" />
                </label>
                <label className="block text-xs font-semibold text-slate-700">Como podemos ajudar?
                  <textarea required minLength={3} maxLength={12000} rows={3} value={message} onChange={(e) => setMessage(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900" />
                </label>
                <label className="flex items-start gap-2 text-xs text-slate-600">
                  <input type="checkbox" checked={consentEmail} onChange={(e) => setConsentEmail(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600" />
                  <span>Quero receber novidades e comunicados comerciais por e-mail. Posso cancelar quando desejar.</span>
                </label>
                <div className="hidden" aria-hidden="true"><label>Não preencha este campo<input name="company_website" tabIndex={-1} autoComplete="off" /></label></div>
                {notice && <p role="status" className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">{notice}</p>}
                <button disabled={busy} className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#1769D1] px-4 text-sm font-bold text-white disabled:opacity-60">{busy ? "Enviando..." : "Enviar mensagem"}</button>
                <p className="text-[10px] leading-4 text-slate-500">Seus dados serão usados para responder. A autorização de novidades é opcional e separada do atendimento.</p>
              </form>
            )
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="space-y-2 border-b border-slate-100 bg-emerald-50 px-4 py-3">
                <p className="flex items-center gap-2 text-xs font-semibold text-emerald-800"><CheckCircle2 className="h-4 w-4" />{notice || capture.message}</p>
                {publicConfig?.pushAvailable ? (
                  <button type="button" onClick={enablePush} disabled={pushBusy}
                    className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-emerald-200 bg-white px-3 text-xs font-semibold text-emerald-800 disabled:opacity-60">
                    {pushBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bell className="h-3.5 w-3.5" />}
                    Ativar notificações neste dispositivo
                  </button>
                ) : (
                  <p className="text-[10px] text-emerald-700/80">Notificações por dispositivo ainda não estão habilitadas neste portal.</p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1 border-b border-slate-200 bg-white px-3 py-2">
                <button type="button" onClick={() => setActiveView("conversation")}
                  className={"inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-3 text-xs font-bold " + (activeView === "conversation" ? "bg-blue-50 text-blue-700" : "text-slate-500 hover:bg-slate-50")}>
                  <MessageCircle className="h-4 w-4" />Conversa
                </button>
                <button type="button" onClick={() => void openNotifications()}
                  className={"inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-3 text-xs font-bold " + (activeView === "news" ? "bg-blue-50 text-blue-700" : "text-slate-500 hover:bg-slate-50")}>
                  <Bell className="h-4 w-4" />Novidades
                  {notifications.some((item) => !item.isRead) && <span className="rounded-full bg-blue-600 px-1.5 py-0.5 text-[9px] text-white">{notifications.filter((item) => !item.isRead).length}</span>}
                </button>
              </div>
              {activeView === "conversation" ? (
              <div className="min-h-[150px] flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
                {messages.map((item) => (
                  <div key={item.id} className={"max-w-[88%] rounded-xl px-3 py-2 text-sm " +
                    (item.sender_type === "admin" ? "ml-auto bg-blue-50 text-blue-950" : "mr-auto bg-slate-100 text-slate-800")}>
                    <p className="mb-1 text-[10px] font-semibold opacity-60">{item.sender_type === "admin" ? "DBS Air" : "Você"}</p>
                    <p className="whitespace-pre-wrap break-words">{item.body}</p>
                  </div>
                ))}
                <div ref={endRef}/>
              </div>
              ) : (
                <div className="min-h-[220px] flex-1 overflow-y-auto p-4">
                  {selectedArticle ? (
                    <article>
                      <button type="button" onClick={() => setSelectedArticle(null)}
                        className="mb-4 inline-flex min-h-8 items-center gap-2 text-xs font-bold text-blue-700 hover:underline">
                        <ArrowLeft className="h-3.5 w-3.5" /> Voltar às novidades
                      </button>
                      <div className="mb-2 flex items-center gap-2 text-[10px] font-semibold text-blue-700">
                        <BookOpen className="h-3.5 w-3.5" /> Artigo DBS Air
                        {selectedArticle.published_at && <span className="text-slate-400">· {new Date(selectedArticle.published_at).toLocaleDateString("pt-BR")}</span>}
                      </div>
                      <h3 className="text-base font-bold leading-6 text-slate-950">{selectedArticle.title}</h3>
                      {selectedArticle.summary && <p className="mt-2 text-xs leading-5 text-slate-600">{selectedArticle.summary}</p>}
                      <div className="mt-4 whitespace-pre-wrap break-words text-xs leading-6 text-slate-800">{selectedArticle.body}</div>
                      {selectedArticle.cta_url && <a href={selectedArticle.cta_url} target="_blank" rel="noopener noreferrer"
                        className="mt-5 inline-flex min-h-9 items-center gap-2 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white">
                        {selectedArticle.cta_text || "Saiba mais"} <ExternalLink className="h-3.5 w-3.5" />
                      </a>}
                    </article>
                  ) : articleBusy ? (
                    <div className="flex items-center justify-center gap-2 p-8 text-xs text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Abrindo artigo...</div>
                  ) : (
                    <div className="space-y-3">
                      {notifications.map((item) => (
                        <article key={item.id} className={"rounded-xl border p-3 " + (item.isRead ? "border-slate-200 bg-white" : "border-blue-200 bg-blue-50/60")}>
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-xs font-bold text-slate-900">{item.title}</h3>
                            {!item.isRead && <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[9px] font-bold text-white">Nova</span>}
                          </div>
                          <p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-slate-700">{item.body}</p>
                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[10px] text-slate-400">{new Date(item.created_at).toLocaleDateString("pt-BR")}</span>
                            {item.publication_id && <button type="button" onClick={() => void openNotificationArticle(item.id)} className="inline-flex min-h-8 items-center gap-1 text-[10px] font-bold text-blue-700 hover:underline">
                              <BookOpen className="h-3 w-3" /> Ler artigo
                            </button>}
                            {!item.isRead && <button type="button" onClick={() => void markNotificationRead(item.id)} className="text-[10px] font-bold text-slate-600 hover:underline">Marcar como lida</button>}
                            {item.cta_url && <a href={item.cta_url} target="_blank" rel="noopener noreferrer" className="text-[10px] font-bold text-blue-700 hover:underline">{item.cta_text || "Saiba mais"} ↗</a>}
                          </div>
                        </article>
                      ))}
                      {!notifications.length && <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">Ainda não há novidades para você.</div>}
                    </div>
                  )}
                </div>
              )}
              {activeView === "conversation" && (
              <form onSubmit={submitReply} className="flex items-end gap-2 border-t border-slate-200 p-3">
                <textarea value={reply} onChange={(e) => setReply(e.target.value)} maxLength={12000} rows={2}
                  placeholder="Escreva uma mensagem..." className="min-h-11 flex-1 resize-none rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
                <button disabled={busy || !reply.trim()} aria-label="Enviar mensagem" className="grid h-11 w-11 place-items-center rounded-lg bg-[#1769D1] text-white disabled:opacity-50">
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </button>
              </form>
              )}
              <div className="border-t border-slate-100 px-4 py-2 text-[10px] text-slate-500">
                <ShieldCheck className="mr-1 inline h-3.5 w-3.5" />Conversa registrada no canal de relacionamento DBS.
              </div>
            </div>
          )}
        </section>
      )}
    </>
  );
}
