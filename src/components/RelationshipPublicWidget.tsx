import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCircle2, MessageCircle, Send, ShieldCheck, X } from "lucide-react";
import {
  getPublicRelationshipConversation, getPublicRelationshipSettings, listMyRelationshipThreads,
  replyAuthenticatedRelationshipThread, replyPublicRelationshipConversation, savePublicPushSubscription,
  startAuthenticatedRelationshipConversation, startPublicRelationshipConversation,
} from "@/lib/relationship.functions";

type CustomerIdentity = { name?: string | null; email?: string | null; company?: string | null };
type Props = { customerIdentity?: CustomerIdentity };

const VAPID_PUBLIC_KEY = String((import.meta as any).env?.VITE_RELATIONSHIP_VAPID_PUBLIC_KEY ?? "");

function base64UrlToBytes(value: string) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export function RelationshipPublicWidget({ customerIdentity }: Props) {
  const authenticated = Boolean(customerIdentity?.email);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(customerIdentity?.name ?? "");
  const [email, setEmail] = useState(customerIdentity?.email ?? "");
  const [company, setCompany] = useState(customerIdentity?.company ?? "");
  const [phone, setPhone] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [subject, setSubject] = useState("Dúvida sobre serviços DBS");
  const [firstMessage, setFirstMessage] = useState("");
  const [emailOptIn, setEmailOptIn] = useState(false);
  const [reply, setReply] = useState("");
  const [feedback, setFeedback] = useState("");
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [publicToken, setPublicToken] = useState("");
  const [pushEnabled, setPushEnabled] = useState(false);

  useEffect(() => {
    if (customerIdentity?.name) setName(customerIdentity.name);
    if (customerIdentity?.email) setEmail(customerIdentity.email);
    if (customerIdentity?.company) setCompany(customerIdentity.company);
  }, [customerIdentity?.name, customerIdentity?.email, customerIdentity?.company]);

  useEffect(() => {
    if (authenticated || typeof window === "undefined") return;
    const token = window.sessionStorage.getItem("dbs-relationship-access-token") ?? "";
    const threadId = window.sessionStorage.getItem("dbs-relationship-thread-id") ?? "";
    if (token && threadId) { setPublicToken(token); setActiveThreadId(threadId); }
  }, [authenticated]);

  const settings = useQuery({
    queryKey: ["relationship-public-settings"],
    queryFn: () => getPublicRelationshipSettings(),
    enabled: open,
    staleTime: 30000,
  });
  const publicThread = useQuery({
    queryKey: ["relationship-public-thread", activeThreadId, publicToken],
    queryFn: () => getPublicRelationshipConversation({ data: { threadId: activeThreadId!, accessToken: publicToken } }),
    enabled: open && !authenticated && !!activeThreadId && !!publicToken,
    refetchInterval: 8000,
    retry: false,
  });
  const customerThreads = useQuery({
    queryKey: ["my-relationship-threads"],
    queryFn: () => listMyRelationshipThreads(),
    enabled: open && authenticated,
    refetchInterval: 15000,
  });

  const startPublic = useMutation({
    mutationFn: () => startPublicRelationshipConversation({
      data: { name, email, company, phone, message: firstMessage, emailOptIn, website: honeypot },
    }),
    onSuccess: (result: any) => {
      setPublicToken(result.accessToken);
      setActiveThreadId(result.threadId);
      window.sessionStorage.setItem("dbs-relationship-access-token", result.accessToken);
      window.sessionStorage.setItem("dbs-relationship-thread-id", result.threadId);
      setFirstMessage("");
      setFeedback(result.message);
    },
    onError: (error) => setFeedback(error instanceof Error ? error.message : "Não foi possível enviar sua mensagem."),
  });
  const startCustomer = useMutation({
    mutationFn: () => startAuthenticatedRelationshipConversation({ data: { subject, message: firstMessage, threadType: "support" } }),
    onSuccess: (result) => {
      setActiveThreadId(result.threadId);
      setFirstMessage("");
      setFeedback("Sua conversa foi enviada. A equipe DBS receberá o aviso.");
      void qc.invalidateQueries({ queryKey: ["my-relationship-threads"] });
    },
    onError: (error) => setFeedback(error instanceof Error ? error.message : "Não foi possível iniciar a conversa."),
  });
  const replyPublic = useMutation({
    mutationFn: () => replyPublicRelationshipConversation({ data: { threadId: activeThreadId!, accessToken: publicToken, message: reply } }),
    onSuccess: () => { setReply(""); setFeedback("Mensagem enviada."); void qc.invalidateQueries({ queryKey: ["relationship-public-thread", activeThreadId, publicToken] }); },
    onError: (error) => setFeedback(error instanceof Error ? error.message : "Não foi possível enviar a mensagem."),
  });
  const replyCustomer = useMutation({
    mutationFn: () => replyAuthenticatedRelationshipThread({ data: { threadId: activeThreadId!, message: reply } }),
    onSuccess: () => { setReply(""); setFeedback("Mensagem enviada."); void qc.invalidateQueries({ queryKey: ["my-relationship-threads"] }); },
    onError: (error) => setFeedback(error instanceof Error ? error.message : "Não foi possível enviar a mensagem."),
  });

  const customerThread = useMemo(
    () => customerThreads.data?.find((item: any) => item.id === activeThreadId) ?? null,
    [customerThreads.data, activeThreadId],
  );
  const messages = authenticated ? (customerThread as any)?.relationship_messages ?? [] : publicThread.data?.messages ?? [];
  const threadResolved = authenticated ? customerThread?.status === "resolved" : publicThread.data?.status === "resolved";

  async function enablePush() {
    setFeedback("");
    try {
      if (!VAPID_PUBLIC_KEY) throw new Error("As notificações ainda não foram configuradas neste ambiente.");
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        throw new Error("Este navegador não oferece suporte a notificações push.");
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("A permissão de notificações não foi concedida.");
      const registration = await navigator.serviceWorker.register("/relationship-sw.js");
      const existing = await registration.pushManager.getSubscription();
      const subscription = existing ?? await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(VAPID_PUBLIC_KEY) as BufferSource,
      });
      await savePublicPushSubscription({
        data: { threadId: activeThreadId!, accessToken: publicToken, subscription: subscription.toJSON() as any },
      });
      setPushEnabled(true);
      setFeedback("Notificações ativadas neste dispositivo. Você pode revogar a permissão nas configurações do navegador.");
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Não foi possível ativar as notificações.");
    }
  }

  const threadIsActive = !!activeThreadId && (authenticated ? !!customerThread : !!publicThread.data);
  const welcome = settings.data?.chat_online === false
    ? settings.data?.business_hours_message
    : settings.data?.welcome_message;

  return (
    <div className="fixed bottom-5 right-5 z-[90]">
      {open && <section className="mb-3 flex h-[min(680px,calc(100dvh-110px))] w-[min(390px,calc(100vw-28px))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_24px_80px_rgba(15,23,42,.24)]" aria-label="Relacionamento DBS Air">
        <header className="flex items-center justify-between gap-3 bg-[#0B2745] px-4 py-3 text-white">
          <div className="flex items-center gap-2"><span className="grid h-9 w-9 place-items-center rounded-xl bg-blue-600"><MessageCircle className="h-5 w-5"/></span><div><strong className="block text-sm">Fale com a DBS</strong><span className="text-[10px] text-white/65">Relacionamento e atendimento</span></div></div>
          <button type="button" onClick={() => setOpen(false)} aria-label="Fechar chat" className="grid h-9 w-9 place-items-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white"><X className="h-5 w-5"/></button>
        </header>

        {!threadIsActive ? <div className="flex-1 space-y-3 overflow-y-auto p-4">
          <div className="rounded-xl bg-blue-50 p-3 text-sm text-blue-950">{welcome || "Olá! Como podemos ajudar sua empresa?"}</div>
          {authenticated ? <>
            <p className="text-xs leading-5 text-slate-600">Sua conversa será vinculada ao seu acesso e ficará disponível também neste portal.</p>
            <label className="block text-xs font-semibold text-slate-700">Assunto<input value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={180} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"/></label>
          </> : <>
            <p className="text-xs leading-5 text-slate-600">Para nossa equipe retornar, informe como podemos encontrar você. Seus dados serão usados para este atendimento.</p>
            <div className="grid grid-cols-1 gap-2">
              <label className="text-xs font-semibold text-slate-700">Seu nome<input autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} maxLength={180} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"/></label>
              <label className="text-xs font-semibold text-slate-700">E-mail<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"/></label>
              <label className="text-xs font-semibold text-slate-700">Empresa (opcional)<input autoComplete="organization" value={company} onChange={(event) => setCompany(event.target.value)} maxLength={180} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"/></label>
              <label className="text-xs font-semibold text-slate-700">Telefone (opcional)<input autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={60} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"/></label>
              <label className="flex items-start gap-2 rounded-lg bg-slate-50 p-2.5 text-[11px] leading-4 text-slate-600"><input type="checkbox" checked={emailOptIn} onChange={(event) => setEmailOptIn(event.target.checked)} className="mt-0.5 rounded border-slate-300"/> Quero receber novidades, comunicados e informações da DBS por e-mail. Posso cancelar quando desejar.</label>
            </div>
          </>}
          <label className="block text-xs font-semibold text-slate-700">{authenticated ? "Mensagem" : "Como podemos ajudar?"}<textarea value={firstMessage} onChange={(event) => setFirstMessage(event.target.value)} rows={4} maxLength={4000} placeholder="Escreva sua dúvida ou conte o que sua empresa precisa…" className="mt-1.5 block w-full rounded-lg border border-slate-300 p-3 text-sm font-normal"/></label>
          <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" value={honeypot} onChange={(event) => setHoneypot(event.target.value)} className="pointer-events-none absolute -left-[10000px] h-px w-px opacity-0" name="website" />
          {feedback && <p role="alert" className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700">{feedback}</p>}
          <button type="button" disabled={!firstMessage.trim() || (!authenticated && (!name.trim() || !email.trim())) || startPublic.isPending || startCustomer.isPending || settings.data?.chat_online === false}
            onClick={() => authenticated ? startCustomer.mutate() : startPublic.mutate()}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-bold text-white disabled:opacity-50">
            <Send className="h-4 w-4"/>{startPublic.isPending || startCustomer.isPending ? "Enviando…" : "Enviar mensagem"}
          </button>
          {!authenticated && <p className="text-center text-[10px] leading-4 text-slate-400">Seus dados não serão publicados. A autorização para novidades por e-mail é opcional e separada do atendimento.</p>}
        </div> : <>
          <div className="border-b border-slate-100 p-3">
            <div className="flex items-center justify-between gap-2"><div><strong className="text-sm text-slate-900">{publicThread.data?.subject ?? customerThread?.subject ?? "Conversa com a DBS"}</strong><p className="text-[10px] text-slate-500">{threadResolved ? "Conversa encerrada" : "Nossa equipe responderá por aqui"}</p></div>{!authenticated && VAPID_PUBLIC_KEY && <button type="button" onClick={() => void enablePush()} disabled={pushEnabled} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-blue-200 px-2 text-[10px] font-bold text-blue-700 disabled:opacity-50"><Bell className="h-3.5 w-3.5"/>{pushEnabled ? "Ativadas" : "Ativar avisos"}</button>}</div>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50 p-3">
            {messages.map((item: any) => <div key={item.id} className={`max-w-[90%] rounded-xl p-3 ${item.sender_type === "admin" ? "ml-auto bg-blue-600 text-white" : "border border-slate-200 bg-white text-slate-800"}`}><div className="mb-1 flex items-center justify-between gap-3 text-[10px] opacity-70"><strong>{item.sender_type === "admin" ? "DBS Air" : item.sender_name}</strong><span>{dateLabel(item.created_at)}</span></div><p className="whitespace-pre-wrap break-words text-sm leading-5">{item.body}</p></div>)}
            {messages.length === 0 && <p className="p-6 text-center text-xs text-slate-500">Sua conversa está pronta.</p>}
          </div>
          {!threadResolved && <div className="border-t border-slate-200 p-3">
            <textarea value={reply} onChange={(event) => setReply(event.target.value)} rows={2} maxLength={4000} placeholder="Digite sua resposta…" className="w-full rounded-lg border border-slate-300 p-2.5 text-sm"/>
            <div className="mt-2 flex items-center justify-between gap-2"><span className="text-[10px] text-slate-400">Conversa privada com a equipe DBS</span><button type="button" disabled={!reply.trim() || replyPublic.isPending || replyCustomer.isPending} onClick={() => authenticated ? replyCustomer.mutate() : replyPublic.mutate()} className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white disabled:opacity-50"><Send className="h-3.5 w-3.5"/>Enviar</button></div>
          </div>}
          {feedback && <p role="status" className="border-t border-slate-100 bg-blue-50 px-3 py-2 text-xs text-blue-800">{feedback}</p>}
        </>}
        {!authenticated && <div className="border-t border-slate-100 px-3 py-2 text-center"><span className="inline-flex items-center gap-1 text-[10px] text-slate-400"><ShieldCheck className="h-3 w-3"/> Atendimento protegido · DBS Air</span></div>}
      </section>}
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label={open ? "Fechar conversa com a DBS" : "Conversar com a DBS"}
        className="ml-auto flex min-h-14 items-center gap-2 rounded-full bg-[#1769D1] px-5 text-sm font-bold text-white shadow-[0_10px_28px_rgba(23,105,209,.38)] transition hover:bg-blue-700">
        {open ? <X className="h-5 w-5"/> : <MessageCircle className="h-5 w-5"/>}{open ? "Fechar" : "Fale com a DBS"}
      </button>
    </div>
  );
}
