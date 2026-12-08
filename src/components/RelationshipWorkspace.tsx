import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity, Bell, Building2, Check, ChevronRight, CircleHelp, Clock3, ExternalLink,
  Filter, Globe2, Inbox, Mail, Megaphone, MessageCircle, MessagesSquare, Plus,
  Radar, RefreshCw, Search, Send, Settings2, ShieldAlert, Ticket, Trash2, Users,
  X, Zap,
} from "lucide-react";
import {
  deleteRelationshipBlockedDomain, listRelationshipDeliveryMetrics, getRelationshipOverview, getRelationshipSettings,
  getRelationshipThread, importRelationshipRadarLeads, listRelationshipBlockedDomains,
  listRelationshipInbox, listRelationshipOperationalTickets, listRelationshipPublications,
  listRelationshipRadarHistory, listRelationshipContacts, publishRelationshipPublication,
  retryRelationshipEmailOutbox, runRelationshipRadarSearch, saveRelationshipBlockedDomain,
  saveRelationshipPublication, saveRelationshipSettings, sendRelationshipAdminMessage,
  updateRelationshipContact, updateRelationshipThread,
} from "@/lib/relationship.functions";

type Tab = "inbox" | "publications" | "radar" | "pipeline" | "tickets" | "notifications" | "settings";
type RadarResult = {
  company: string; website: string; domain?: string; email: string | null; phone: string | null;
  context_snippet: string; search_keyword: string; source_url: string;
};
const TABS: Array<{ id: Tab; label: string; icon: typeof Inbox }> = [
  { id: "inbox", label: "Inbox", icon: Inbox },
  { id: "publications", label: "Publicações", icon: Megaphone },
  { id: "radar", label: "Radar de Leads", icon: Radar },
  { id: "pipeline", label: "Pipeline", icon: Activity },
  { id: "tickets", label: "Chamados", icon: Ticket },
  { id: "notifications", label: "Notificações", icon: Bell },
  { id: "settings", label: "Configurações", icon: Settings2 },
];
const FUNNEL: Record<string, string> = {
  new: "Novo lead", qualified: "Qualificado", meeting: "Reunião", proposal: "Proposta", won: "Convertido", lost: "Perdido",
};
const THREAD_STATUS: Record<string, string> = {
  open: "Aberto", in_progress: "Em atendimento", waiting_contact: "Aguardando contato", resolved: "Resolvido",
};
const PRIORITY: Record<string, string> = { low: "Baixa", normal: "Normal", high: "Alta", critical: "Crítica" };

function domainOf(value: string) {
  try { return new URL(value.startsWith("http") ? value : `https://${value}`).hostname.toLowerCase().replace(/^www\./, ""); }
  catch { return value.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0]; }
}
function matchesDomain(domain: string, blocked: string) {
  const target = domainOf(blocked);
  return !!target && (domain === target || domain.endsWith(`.${target}`));
}
function formatDate(value?: string) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}
function Metric({ label, value, icon: Icon }: { label: string; value: number; icon: typeof Users }) {
  return <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
    <div className="flex items-center justify-between gap-2"><span className="text-xs font-semibold text-slate-500">{label}</span><Icon className="h-4 w-4 text-blue-600" /></div>
    <strong className="mt-2 block text-2xl font-bold tabular-nums text-slate-900">{value}</strong>
  </div>;
}

export function RelationshipWorkspace() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("inbox");
  const [selectedThread, setSelectedThread] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [internalNote, setInternalNote] = useState(false);
  const [threadFilter, setThreadFilter] = useState("all");
  const [feedback, setFeedback] = useState("");
  const [keyword, setKeyword] = useState("");
  const [location, setLocation] = useState("");
  const [radarResults, setRadarResults] = useState<RadarResult[]>([]);
  const [selectedRadar, setSelectedRadar] = useState<string[]>([]);
  const [hideBlocked, setHideBlocked] = useState(true);
  const [temporaryExclusions, setTemporaryExclusions] = useState("");
  const [domainInput, setDomainInput] = useState("");
  const [domainCategory, setDomainCategory] = useState("other");
  const [domainReason, setDomainReason] = useState("");
  const [showDomainManager, setShowDomainManager] = useState(false);
  const [publicationTitle, setPublicationTitle] = useState("");
  const [publicationBody, setPublicationBody] = useState("");
  const [publicationAudience, setPublicationAudience] = useState("subscribers");
  const [publicationCta, setPublicationCta] = useState("");
  const [publicationUrl, setPublicationUrl] = useState("");
  const [settingsChatOnline, setSettingsChatOnline] = useState(true);
  const [welcomeMessage, setWelcomeMessage] = useState("");
  const [offlineMessage, setOfflineMessage] = useState("");

  const overview = useQuery({ queryKey: ["relationship-overview"], queryFn: () => getRelationshipOverview() });
  const inbox = useQuery({ queryKey: ["relationship-inbox"], queryFn: () => listRelationshipInbox(), enabled: tab === "inbox" });
  const thread = useQuery({
    queryKey: ["relationship-thread", selectedThread],
    queryFn: () => getRelationshipThread({ data: { threadId: selectedThread! } }),
    enabled: tab === "inbox" && !!selectedThread,
  });
  const contacts = useQuery({ queryKey: ["relationship-contacts"], queryFn: () => listRelationshipContacts(), enabled: tab === "pipeline" || tab === "radar" });
  const history = useQuery({ queryKey: ["relationship-radar-history"], queryFn: () => listRelationshipRadarHistory(), enabled: tab === "radar" });
  const blockedDomains = useQuery({ queryKey: ["relationship-blocked-domains"], queryFn: () => listRelationshipBlockedDomains(), enabled: tab === "radar" });
  const publications = useQuery({ queryKey: ["relationship-publications"], queryFn: () => listRelationshipPublications(), enabled: tab === "publications" || tab === "notifications" });
  const deliveryMetrics = useQuery({ queryKey: ["relationship-delivery-metrics"], queryFn: () => listRelationshipDeliveryMetrics(), enabled: tab === "notifications" });
  const tickets = useQuery({ queryKey: ["relationship-operational-tickets"], queryFn: () => listRelationshipOperationalTickets(), enabled: tab === "tickets" });
  const settings = useQuery({
    queryKey: ["relationship-settings"],
    queryFn: () => getRelationshipSettings(),
    enabled: tab === "settings",
  });

  const permanentBlocked = useMemo(() => (blockedDomains.data ?? []).map((item: any) => String(item.domain)), [blockedDomains.data]);
  const temporaryBlocked = useMemo(() => temporaryExclusions.split(",").map((item) => item.trim()).filter(Boolean), [temporaryExclusions]);
  const blockedResults = useMemo(() => radarResults.filter((item) => {
    const domain = domainOf(item.domain || item.website);
    return permanentBlocked.some((blocked) => matchesDomain(domain, blocked)) || temporaryBlocked.some((blocked) => matchesDomain(domain, blocked));
  }), [radarResults, permanentBlocked, temporaryBlocked]);
  const visibleRadarResults = useMemo(() => hideBlocked ? radarResults.filter((item) => !blockedResults.includes(item)) : radarResults, [radarResults, blockedResults, hideBlocked]);

  const sendMessage = useMutation({
    mutationFn: () => sendRelationshipAdminMessage({ data: { threadId: selectedThread!, message, internalNote } }),
    onSuccess: () => {
      setMessage(""); setFeedback(internalNote ? "Nota interna salva." : "Resposta enviada.");
      void qc.invalidateQueries({ queryKey: ["relationship-thread", selectedThread] });
      void qc.invalidateQueries({ queryKey: ["relationship-inbox"] });
      setInternalNote(false);
    },
    onError: (error) => setFeedback(error instanceof Error ? error.message : "Falha ao enviar mensagem."),
  });
  const updateThread = useMutation({
    mutationFn: (patch: { status?: string; priority?: string }) => updateRelationshipThread({ data: { threadId: selectedThread!, ...patch } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["relationship-thread", selectedThread] }); void qc.invalidateQueries({ queryKey: ["relationship-inbox"] }); },
    onError: (error) => setFeedback(error instanceof Error ? error.message : "Falha ao atualizar conversa."),
  });
  const radarSearch = useMutation({
    mutationFn: () => runRelationshipRadarSearch({ data: { keyword, location, limit: 15 } }),
    onSuccess: (result: any) => {
      setRadarResults(result.results ?? []);
      setSelectedRadar([]);
      setFeedback(`${result.results_count ?? 0} resultados encontrados. Revise os domínios antes de importar.`);
      void qc.invalidateQueries({ queryKey: ["relationship-radar-history"] });
    },
    onError: (error) => setFeedback(error instanceof Error ? error.message : "Falha na busca do Radar."),
  });
  const importLeads = useMutation({
    mutationFn: () => importRelationshipRadarLeads({
      data: {
        keyword,
        results: radarResults.filter((item) => selectedRadar.includes(item.website)),
        temporaryExclusions: temporaryExclusions.split(",").map((item) => item.trim()).filter(Boolean),
      },
    }),
    onSuccess: (result: any) => {
      setFeedback(`Importados: ${result.imported}. Duplicados: ${result.duplicates?.length ?? 0}. Bloqueados/excluídos: ${result.excluded?.length ?? 0}.`);
      setSelectedRadar([]);
      void qc.invalidateQueries({ queryKey: ["relationship-contacts"] });
      void qc.invalidateQueries({ queryKey: ["relationship-overview"] });
    },
    onError: (error) => setFeedback(error instanceof Error ? error.message : "Falha ao importar leads."),
  });
  const saveDomain = useMutation({
    mutationFn: () => saveRelationshipBlockedDomain({ data: { domain: domainInput, category: domainCategory, reason: domainReason } }),
    onSuccess: () => { setDomainInput(""); setDomainReason(""); setFeedback("Domínio bloqueado salvo."); void qc.invalidateQueries({ queryKey: ["relationship-blocked-domains"] }); },
    onError: (error) => setFeedback(error instanceof Error ? error.message : "Não foi possível bloquear o domínio."),
  });
  const removeDomain = useMutation({
    mutationFn: (id: string) => deleteRelationshipBlockedDomain({ data: { id } }),
    onSuccess: () => { setFeedback("Domínio removido da lista permanente."); void qc.invalidateQueries({ queryKey: ["relationship-blocked-domains"] }); },
    onError: (error) => setFeedback(error instanceof Error ? error.message : "Falha ao remover domínio."),
  });
  const savePublication = useMutation({
    mutationFn: () => saveRelationshipPublication({ data: { title: publicationTitle, body: publicationBody, audience: publicationAudience, ctaText: publicationCta, ctaUrl: publicationUrl } }),
    onSuccess: (result: any) => {
      setFeedback("Publicação salva como rascunho.");
      setPublicationTitle(""); setPublicationBody(""); setPublicationCta(""); setPublicationUrl("");
      void qc.invalidateQueries({ queryKey: ["relationship-publications"] });
      setFeedback(`Rascunho salvo: ${result.id}`);
    },
    onError: (error) => setFeedback(error instanceof Error ? error.message : "Falha ao salvar publicação."),
  });
  const publish = useMutation({
    mutationFn: (id: string) => publishRelationshipPublication({ data: { publicationId: id } }),
    onSuccess: (result: any) => { setFeedback(`Publicação processada. E-mails na fila: ${result.emailQueued ?? 0}. Push: ${result.push?.dispatched ? "acionado" : "pendente de configuração"}.`); void qc.invalidateQueries({ queryKey: ["relationship-publications"] }); void qc.invalidateQueries({ queryKey: ["relationship-overview"] }); },
    onError: (error) => setFeedback(error instanceof Error ? error.message : "Falha ao publicar."),
  });
  const retryEmails = useMutation({
    mutationFn: () => retryRelationshipEmailOutbox({ data: {} }),
    onSuccess: (result: any) => { setFeedback(`Tentativas acionadas: ${result.attempted}.`); void qc.invalidateQueries({ queryKey: ["relationship-overview"] }); },
    onError: (error) => setFeedback(error instanceof Error ? error.message : "Falha ao reprocessar e-mails."),
  });
  const saveSettings = useMutation({
    mutationFn: () => saveRelationshipSettings({ data: { chatOnline: settingsChatOnline, welcomeMessage, businessHoursMessage: offlineMessage } }),
    onSuccess: () => { setFeedback("Configurações salvas."); void qc.invalidateQueries({ queryKey: ["relationship-settings"] }); },
    onError: (error) => setFeedback(error instanceof Error ? error.message : "Falha ao salvar configurações."),
  });
  const updateContact = useMutation({
    mutationFn: (data: { contactId: string; funnelStatus?: string; leadScore?: number }) => updateRelationshipContact({ data }),
    onSuccess: () => { setFeedback("Lead atualizado."); void qc.invalidateQueries({ queryKey: ["relationship-contacts"] }); void qc.invalidateQueries({ queryKey: ["relationship-overview"] }); },
    onError: (error) => setFeedback(error instanceof Error ? error.message : "Falha ao atualizar lead."),
  });

  useEffect(() => {
    if (!settings.data) return;
    setWelcomeMessage(settings.data.welcome_message ?? "");
    setOfflineMessage(settings.data.business_hours_message ?? "");
    setSettingsChatOnline(settings.data.chat_online !== false);
  }, [settings.data]);
  useEffect(() => {
    const allowed = new Set(radarResults.filter((item) => {
      const domain = domainOf(item.domain || item.website);
      return !permanentBlocked.some((blocked) => matchesDomain(domain, blocked))
        && !temporaryBlocked.some((blocked) => matchesDomain(domain, blocked));
    }).map((item) => item.website));
    setSelectedRadar((current) => current.filter((website) => allowed.has(website)));
  }, [radarResults, permanentBlocked, temporaryBlocked]);

  const changeTab = (next: Tab) => { setTab(next); setFeedback(""); };
  const blockedWebsiteSet = (item: RadarResult) => blockedResults.includes(item);

  return (
    <section className="space-y-5">
      <header className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.16em] text-blue-700"><MessagesSquare className="h-4 w-4" /> DBS Air · Área comercial</div>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950">Relacionamento</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">Captação, comunicação e acompanhamento da relação da DBS com cada empresa.</p>
        </div>
        <button type="button" onClick={() => { void overview.refetch(); if (tab === "inbox") void inbox.refetch(); }} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">
          <RefreshCw className="h-4 w-4"/> Atualizar painel
        </button>
      </header>

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
        <Metric label="Contatos captados" value={overview.data?.contacts ?? 0} icon={Users}/>
        <Metric label="Conversas abertas" value={overview.data?.openThreads ?? 0} icon={MessageCircle}/>
        <Metric label="Leads ativos" value={overview.data?.activeLeads ?? 0} icon={Activity}/>
        <Metric label="Inscritos por e-mail" value={overview.data?.subscribers ?? 0} icon={Mail}/>
        <Metric label="E-mails pendentes" value={overview.data?.pendingEmails ?? 0} icon={Clock3}/>
      </div>

      <div className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm" role="tablist" aria-label="Áreas do Relacionamento">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => changeTab(id)}
            className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg px-3 text-xs font-bold transition ${tab === id ? "bg-blue-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}>
            <Icon className="h-4 w-4"/>{label}
          </button>
        ))}
      </div>

      {feedback && <div role="status" className="flex items-start justify-between gap-3 rounded-lg border border-blue-100 bg-blue-50 px-3 py-2.5 text-sm text-blue-900"><span>{feedback}</span><button type="button" onClick={() => setFeedback("")} aria-label="Fechar aviso"><X className="h-4 w-4"/></button></div>}

      {tab === "inbox" && (
        <div className="grid min-h-[610px] grid-cols-1 gap-3 xl:grid-cols-[minmax(280px,0.85fr)_minmax(420px,1.6fr)]">
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 p-4">
              <div><h2 className="font-bold text-slate-900">Caixa de entrada</h2><p className="text-xs text-slate-500">Conversas recebidas pelo portal</p></div>
              <button type="button" onClick={() => void inbox.refetch()} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Atualizar inbox"><RefreshCw className="h-4 w-4"/></button>
            </div>
            <div className="flex flex-wrap gap-1.5 border-b border-slate-100 p-3">
              {["all","commercial","support","customer_success"].map((filter) => <button key={filter} type="button" onClick={() => setThreadFilter(filter)}
                className={`rounded-full px-3 py-1.5 text-[11px] font-bold ${threadFilter === filter ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-600"}`}>
                {filter === "all" ? "Todos" : filter === "commercial" ? "Comercial" : filter === "support" ? "Suporte" : "Relacionamento"}
              </button>)}
            </div>
            <div className="max-h-[540px] divide-y divide-slate-100 overflow-y-auto">
              {inbox.isLoading && <p className="p-6 text-sm text-slate-500">Carregando conversas…</p>}
              {inbox.isError && <p className="p-6 text-sm text-rose-700">Não foi possível carregar a Inbox. Atualize e tente novamente.</p>}
              {inbox.data?.filter((row: any) => threadFilter === "all" || row.thread_type === threadFilter).map((row: any) => {
                const contact = row.relationship_contacts;
                return <button key={row.id} type="button" onClick={() => setSelectedThread(row.id)}
                  className={`w-full p-4 text-left transition hover:bg-slate-50 ${selectedThread === row.id ? "border-l-4 border-blue-600 bg-blue-50/70" : ""}`}>
                  <div className="flex items-start justify-between gap-2">
                    <strong className="line-clamp-1 text-sm text-slate-900">{contact?.company_name || contact?.full_name || "Contato"}</strong>
                    <span className="shrink-0 text-[10px] text-slate-400">{formatDate(row.last_message_at)}</span>
                  </div>
                  <p className="mt-1 line-clamp-1 text-xs text-slate-600">{row.subject}</p>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[10px] text-slate-500">{row.thread_type === "commercial" ? "Comercial" : row.thread_type === "support" ? "Suporte" : "CS"} · {THREAD_STATUS[row.status] ?? row.status}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">{contact?.source_type === "radar_keyword" ? "Radar" : contact?.source_type === "website" ? "Site" : "Contato"}</span>
                  </div>
                </button>;
              })}
              {!inbox.isLoading && (inbox.data?.length ?? 0) === 0 && <div className="p-8 text-center"><MessageCircle className="mx-auto h-8 w-8 text-slate-300"/><p className="mt-2 text-sm font-semibold text-slate-700">Nenhuma conversa recebida</p><p className="mt-1 text-xs text-slate-500">Novos contatos do site aparecerão aqui.</p></div>}
            </div>
          </section>
          <section className="flex min-h-[610px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            {!selectedThread ? <div className="grid flex-1 place-items-center p-8 text-center"><div><MessagesSquare className="mx-auto h-10 w-10 text-slate-300"/><h2 className="mt-3 font-bold text-slate-800">Selecione uma conversa</h2><p className="mt-1 max-w-sm text-sm text-slate-500">O histórico, os dados da empresa e as ações do atendimento aparecerão aqui.</p></div></div> : <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 p-4">
                <div><h2 className="font-bold text-slate-900">{(thread.data as any)?.relationship_contacts?.company_name || (thread.data as any)?.relationship_contacts?.full_name || "Conversa"}</h2><p className="mt-1 text-xs text-slate-500">{(thread.data as any)?.relationship_contacts?.email || "Sem e-mail"} · {(thread.data as any)?.subject}</p></div>
                <div className="flex flex-wrap gap-2">
                  <select aria-label="Status da conversa" value={(thread.data as any)?.status ?? "open"} onChange={(event) => updateThread.mutate({ status: event.target.value })} className="min-h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-700">
                    {Object.entries(THREAD_STATUS).map(([key,value]) => <option key={key} value={key}>{value}</option>)}
                  </select>
                  <select aria-label="Prioridade" value={(thread.data as any)?.priority ?? "normal"} onChange={(event) => updateThread.mutate({ priority: event.target.value })} className="min-h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-700">
                    {Object.entries(PRIORITY).map(([key,value]) => <option key={key} value={key}>{value}</option>)}
                  </select>
                </div>
              </div>
              <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/70 p-4">
                {thread.isLoading && <p className="text-sm text-slate-500">Carregando histórico…</p>}
                {(thread.data as any)?.messages?.map((msg: any) => <div key={msg.id} className={`max-w-[88%] rounded-xl p-3 shadow-sm ${msg.is_internal_note ? "border border-amber-200 bg-amber-50" : msg.sender_type === "admin" ? "ml-auto bg-blue-600 text-white" : "border border-slate-200 bg-white text-slate-800"}`}>
                  <div className="mb-1 flex items-center justify-between gap-4 text-[10px] opacity-75"><strong>{msg.is_internal_note ? "Nota interna · " : ""}{msg.sender_name}</strong><span>{formatDate(msg.created_at)}</span></div>
                  <p className="whitespace-pre-wrap break-words text-sm leading-5">{msg.body}</p>
                </div>)}
                {(thread.data as any)?.messages?.length === 0 && <p className="py-8 text-center text-sm text-slate-500">Ainda não há mensagens.</p>}
              </div>
              <div className="border-t border-slate-200 p-3">
                <label className={`mb-2 flex items-center gap-2 text-xs font-semibold ${internalNote ? "text-amber-800" : "text-slate-600"}`}>
                  <input type="checkbox" checked={internalNote} onChange={(event) => setInternalNote(event.target.checked)} className="rounded border-slate-300"/>
                  Registrar como nota interna (não será enviada ao contato)
                </label>
                <textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={3} maxLength={12000} placeholder={internalNote ? "Anotação visível somente à equipe DBS…" : "Escreva uma resposta ao contato…"} className="w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"/>
                <div className="mt-2 flex justify-end"><button type="button" disabled={!message.trim() || sendMessage.isPending} onClick={() => sendMessage.mutate()} className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm font-bold text-white disabled:opacity-50 ${internalNote ? "bg-amber-600" : "bg-blue-600"}`}><Send className="h-4 w-4"/>{sendMessage.isPending ? "Salvando…" : internalNote ? "Salvar nota" : "Enviar resposta"}</button></div>
              </div>
            </>}
          </section>
        </div>
      )}

      {tab === "radar" && (
        <div className="space-y-4">
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex items-center gap-2"><Radar className="h-5 w-5 text-blue-600"/><div><h2 className="font-bold text-slate-900">Radar de Leads</h2><p className="text-xs text-slate-500">Encontre empresas e oportunidades em fontes públicas.</p></div></div>
            <div className="grid gap-3 md:grid-cols-[1.5fr_1fr_auto]">
              <label className="text-xs font-semibold text-slate-700">Palavras-chave / tema / nicho<input value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="Ex.: redes de supermercados com climatização" className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"/></label>
              <label className="text-xs font-semibold text-slate-700">Região / localização<input value={location} onChange={(event) => setLocation(event.target.value)} placeholder="Ex.: Rio de Janeiro" className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"/></label>
              <button type="button" disabled={keyword.trim().length < 2 || radarSearch.isPending} onClick={() => radarSearch.mutate()} className="mt-auto inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-bold text-white disabled:opacity-50"><Search className="h-4 w-4"/>{radarSearch.isPending ? "Buscando…" : "Buscar oportunidades"}</button>
            </div>
            {history.data && history.data.length > 0 && <div className="mt-4 border-t border-slate-100 pt-3"><p className="mb-2 text-xs font-bold text-slate-600">Pesquisas recentes</p><div className="flex flex-wrap gap-2">{history.data.slice(0,8).map((item: any) => <button key={item.id} type="button" onClick={() => { setKeyword(item.keyword); setLocation(item.location ?? ""); }} className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 hover:border-blue-300">{item.keyword} · {item.results_count}</button>)}</div></div>}
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold text-slate-900">Filtros de qualidade</h3><button type="button" onClick={() => setShowDomainManager((value) => !value)} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-700"><ShieldAlert className="h-4 w-4"/> Domínios bloqueados ({blockedDomains.data?.length ?? 0})</button></div>
            <label className="mt-3 block text-xs font-semibold text-slate-700">Excluir domínios somente nesta busca (separados por vírgula)<input value={temporaryExclusions} onChange={(event) => setTemporaryExclusions(event.target.value)} placeholder="ex.: gupy.io, g1.globo.com" className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"/></label>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700"><input type="checkbox" checked={hideBlocked} onChange={(event) => setHideBlocked(event.target.checked)} className="rounded border-slate-300"/> Ocultar domínios bloqueados</label>
              <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800">{blockedResults.length} resultado(s) filtrado(s)</span>
              {blockedResults.length > 0 && <button type="button" onClick={() => setHideBlocked(false)} className="text-xs font-bold text-blue-700 underline">Ver/restaurar filtrados</button>}
            </div>
            {showDomainManager && <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <h4 className="font-bold text-slate-800">Gerenciar bloqueios permanentes</h4>
              <div className="mt-3 grid gap-2 md:grid-cols-[1.2fr_1fr_1.5fr_auto]">
                <input value={domainInput} onChange={(event) => setDomainInput(event.target.value)} placeholder="dominio.com.br" className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"/>
                <select value={domainCategory} onChange={(event) => setDomainCategory(event.target.value)} className="min-h-10 rounded-lg border border-slate-300 px-2 text-sm"><option value="job_board">Vagas</option><option value="news">Notícias</option><option value="directory">Diretório</option><option value="competitor">Concorrente</option><option value="other">Outro</option></select>
                <input value={domainReason} onChange={(event) => setDomainReason(event.target.value)} placeholder="Motivo (opcional)" className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"/>
                <button type="button" disabled={!domainInput.trim() || saveDomain.isPending} onClick={() => saveDomain.mutate()} className="min-h-10 rounded-lg bg-slate-900 px-3 text-xs font-bold text-white">Adicionar</button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">{(blockedDomains.data ?? []).map((item: any) => <span key={item.id} className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700">{item.domain}<span className="text-slate-400">· {item.category}</span><button type="button" onClick={() => removeDomain.mutate(item.id)} aria-label={`Remover ${item.domain}`} className="text-rose-600"><X className="h-3 w-3"/></button></span>)}</div>
            </div>}
          </section>
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4"><div><h3 className="font-bold text-slate-900">Oportunidades encontradas</h3><p className="text-xs text-slate-500">{visibleRadarResults.length} exibidas de {radarResults.length} resultado(s)</p></div><button type="button" disabled={selectedRadar.length === 0 || importLeads.isPending} onClick={() => importLeads.mutate()} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white disabled:opacity-50"><Plus className="h-4 w-4"/> Importar selecionados ({selectedRadar.length})</button></div>
            <div className="divide-y divide-slate-100">
              {visibleRadarResults.map((item) => {
                const blocked = blockedWebsiteSet(item);
                const selected = selectedRadar.includes(item.website);
                return <article key={item.website} className="p-4">
                  <div className="flex items-start gap-3">
                    <input type="checkbox" aria-label={`Selecionar ${item.company}`} checked={selected} disabled={blocked} onChange={(event) => setSelectedRadar((current) => event.target.checked ? [...current, item.website] : current.filter((value) => value !== item.website))} className="mt-1 h-4 w-4 rounded border-slate-300"/>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2"><strong className="text-sm text-slate-900">{item.company}</strong>{blocked && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">Bloqueado</span>}</div>
                      <a href={item.website} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 break-all text-xs text-blue-700 hover:underline">{item.domain || domainOf(item.website)} <ExternalLink className="h-3 w-3"/></a>
                      <p className="mt-2 text-xs leading-5 text-slate-600">{item.context_snippet || "Sem contexto adicional retornado pela fonte."}</p>
                      <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-500"><span>E-mail: {item.email || "Não identificado"}</span><span>Telefone: {item.phone || "Não identificado"}</span><a className="text-blue-700 underline" href={item.source_url} target="_blank" rel="noopener noreferrer">Fonte original</a></div>
                      {blocked && <p className="mt-1 text-[11px] text-amber-800">Este resultado está desmarcado e não pode ser importado enquanto o bloqueio estiver ativo.</p>}
                    </div>
                  </div>
                </article>;
              })}
              {radarResults.length === 0 && <div className="p-10 text-center"><Radar className="mx-auto h-9 w-9 text-slate-300"/><p className="mt-2 text-sm font-semibold text-slate-700">Nenhuma busca executada</p><p className="mt-1 text-xs text-slate-500">Informe um segmento e uma região para encontrar empresas.</p></div>}
            </div>
          </section>
        </div>
      )}

      {tab === "pipeline" && (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-4"><div><h2 className="font-bold text-slate-900">Pipeline comercial</h2><p className="text-xs text-slate-500">Oportunidades de site, Radar e inclusão manual. Atualize etapa e pontuação.</p></div><button type="button" onClick={() => void contacts.refetch()} className="inline-flex items-center gap-2 text-xs font-bold text-slate-600"><RefreshCw className="h-4 w-4"/> Atualizar</button></div>
          <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-slate-50 text-[11px] uppercase text-slate-500"><tr><th className="px-4 py-3">Contato / empresa</th><th className="px-4 py-3">Origem</th><th className="px-4 py-3">E-mail</th><th className="px-4 py-3">Etapa</th><th className="px-4 py-3">Pontuação</th><th className="px-4 py-3">Criado</th></tr></thead><tbody>
            {(contacts.data ?? []).map((contact: any) => <tr key={contact.id} className="border-t border-slate-100"><td className="px-4 py-3"><strong className="text-slate-900">{contact.company_name || contact.full_name}</strong><div className="text-xs text-slate-500">{contact.full_name}{contact.website ? ` · ${domainOf(contact.website)}` : ""}</div></td><td className="px-4 py-3 text-xs text-slate-600">{contact.source_type === "radar_keyword" ? `Radar: ${contact.source_keyword || ""}` : contact.source_type === "website" ? "Site" : contact.source_type}</td><td className="px-4 py-3 text-xs text-slate-600">{contact.email || "—"}{contact.email_opt_in && <div className="mt-1 text-[10px] font-semibold text-emerald-700">Aceitou e-mail</div>}</td><td className="px-4 py-3"><select value={contact.funnel_status} onChange={(event) => updateContact.mutate({ contactId: contact.id, funnelStatus: event.target.value })} className="min-h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs">{Object.entries(FUNNEL).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></td><td className="px-4 py-3"><input type="number" min={0} max={100} defaultValue={contact.lead_score} aria-label={`Pontuação de ${contact.full_name}`} onBlur={(event) => { const value = Number(event.target.value); if (value !== contact.lead_score && value >= 0 && value <= 100) updateContact.mutate({ contactId: contact.id, leadScore: value }); }} className="h-9 w-20 rounded-lg border border-slate-300 px-2 text-xs"/></td><td className="px-4 py-3 text-xs text-slate-500">{formatDate(contact.created_at)}</td></tr>)}
            {contacts.isLoading && <tr><td colSpan={6} className="p-8 text-center text-slate-500">Carregando pipeline…</td></tr>}
            {!contacts.isLoading && (contacts.data?.length ?? 0) === 0 && <tr><td colSpan={6} className="p-8 text-center text-slate-500">Nenhum lead cadastrado ainda.</td></tr>}
          </tbody></table></div>
        </section>
      )}

      {tab === "publications" && (
        <div className="grid gap-4 xl:grid-cols-[minmax(320px,0.9fr)_minmax(360px,1.1fr)]">
          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div><h2 className="font-bold text-slate-900">Criar publicação</h2><p className="text-xs text-slate-500">Novidades, informações e comunicados da DBS.</p></div>
            <label className="block text-xs font-semibold text-slate-700">Título<input value={publicationTitle} onChange={(event) => setPublicationTitle(event.target.value)} maxLength={180} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"/></label>
            <label className="block text-xs font-semibold text-slate-700">Mensagem<textarea value={publicationBody} onChange={(event) => setPublicationBody(event.target.value)} rows={5} maxLength={12000} className="mt-1.5 w-full rounded-lg border border-slate-300 p-3 text-sm font-normal"/></label>
            <label className="block text-xs font-semibold text-slate-700">Público-alvo<select value={publicationAudience} onChange={(event) => setPublicationAudience(event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"><option value="subscribers">Inscritos com autorização</option><option value="leads">Leads com autorização</option><option value="clients">Clientes com autorização</option><option value="all">Todos os inscritos autorizados</option></select></label>
            <div className="grid gap-2 sm:grid-cols-2"><label className="text-xs font-semibold text-slate-700">Texto do botão<input value={publicationCta} onChange={(event) => setPublicationCta(event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"/></label><label className="text-xs font-semibold text-slate-700">Link do botão<input value={publicationUrl} onChange={(event) => setPublicationUrl(event.target.value)} placeholder="https://" className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal"/></label></div>
            <button type="button" disabled={!publicationTitle.trim() || !publicationBody.trim() || savePublication.isPending} onClick={() => savePublication.mutate()} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-bold text-white disabled:opacity-50"><Plus className="h-4 w-4"/> Salvar como rascunho</button>
            <p className="text-[11px] leading-5 text-slate-500">E-mails promocionais só são enviados a contatos com autorização registrada. Notificações push dependem de permissão do navegador e de VAPID configurado.</p>
          </section>
          <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 p-4"><h2 className="font-bold text-slate-900">Publicações anteriores</h2><p className="text-xs text-slate-500">Rascunhos e comunicados publicados</p></div>
            <div className="divide-y divide-slate-100">
              {(publications.data ?? []).map((item: any) => <article key={item.id} className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm text-slate-900">{item.title}</strong><span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${item.status === "published" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{item.status === "published" ? "Publicado" : "Rascunho"}</span></div>
                <p className="mt-1 line-clamp-3 text-xs leading-5 text-slate-600">{item.body}</p>
                <div className="mt-3 flex items-center justify-between gap-2"><span className="text-[10px] text-slate-400">{item.audience} · {formatDate(item.created_at)}</span>{item.status === "draft" && <button type="button" disabled={publish.isPending} onClick={() => publish.mutate(item.id)} className="min-h-9 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white disabled:opacity-50">Publicar agora</button>}</div>
              </article>)}
              {publications.isLoading && <p className="p-6 text-sm text-slate-500">Carregando publicações…</p>}
              {!publications.isLoading && (publications.data?.length ?? 0) === 0 && <p className="p-8 text-center text-sm text-slate-500">Nenhuma publicação criada.</p>}
            </div>
          </section>
        </div>
      )}

      {tab === "tickets" && (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-4"><div><h2 className="font-bold text-slate-900">Chamados operacionais existentes</h2><p className="text-xs text-slate-500">Visão de acompanhamento sem alterar o fluxo atual de tickets.</p></div><button type="button" onClick={() => navigate({ to: "/admin", search: { tab: "tickets" } })} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-700">Abrir Central atual <ChevronRight className="h-4 w-4"/></button></div>
          <div className="overflow-x-auto"><table className="w-full min-w-[740px] text-left text-sm"><thead className="bg-slate-50 text-[11px] uppercase text-slate-500"><tr><th className="px-4 py-3">Protocolo</th><th className="px-4 py-3">Cliente / Unidade</th><th className="px-4 py-3">Solicitação</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Abertura</th></tr></thead><tbody>
            {(tickets.data ?? []).map((item: any) => <tr key={item.id} className="border-t border-slate-100"><td className="px-4 py-3 font-mono text-xs">{item.protocol_number || item.id.slice(0,8)}</td><td className="px-4 py-3 text-xs">{item.unit?.name ?? item.users?.full_name ?? "—"}</td><td className="max-w-md px-4 py-3 text-xs text-slate-600">{item.occurrence_type}<div className="line-clamp-2 text-slate-500">{item.description}</div></td><td className="px-4 py-3 text-xs font-semibold text-slate-700">{item.status}</td><td className="px-4 py-3 text-xs text-slate-500">{formatDate(item.created_at)}</td></tr>)}
            {tickets.isLoading && <tr><td colSpan={5} className="p-8 text-center text-slate-500">Carregando chamados…</td></tr>}
            {!tickets.isLoading && (tickets.data?.length ?? 0) === 0 && <tr><td colSpan={5} className="p-8 text-center text-slate-500">Nenhum chamado encontrado.</td></tr>}
          </tbody></table></div>
        </section>
      )}

      {tab === "notifications" && (
        <div className="grid gap-4 md:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><Bell className="h-6 w-6 text-blue-600"/><h2 className="mt-3 font-bold text-slate-900">Rede de notificações</h2><p className="mt-1 text-sm text-slate-600">Acompanhe as pessoas que optaram por e-mail ou notificações neste dispositivo. Autorizações são independentes e podem ser revogadas pelo usuário.</p><div className="mt-4 rounded-lg bg-slate-50 p-3"><strong className="text-2xl text-slate-900">{overview.data?.subscribers ?? 0}</strong><p className="text-xs text-slate-500">contatos com consentimento de e-mail registrado</p></div></section>
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><Mail className="h-6 w-6 text-blue-600"/><h2 className="mt-3 font-bold text-slate-900">Fila de e-mails</h2><p className="mt-1 text-sm text-slate-600">Falhas e pendências são preservadas na fila. A gravação de leads e mensagens não depende da entrega do e-mail.</p><div className="mt-4 flex items-center justify-between gap-3"><div><strong className="text-2xl text-slate-900">{overview.data?.pendingEmails ?? 0}</strong><p className="text-xs text-slate-500">pendente(s) ou com falha</p></div><button type="button" disabled={retryEmails.isPending} onClick={() => retryEmails.mutate()} className="min-h-10 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white disabled:opacity-50">{retryEmails.isPending ? "Processando…" : "Tentar novamente"}</button></div></section>
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm md:col-span-2">
            <h2 className="font-bold text-slate-900">Publicações e acompanhamento de leitura</h2>
            <div className="mt-3 divide-y divide-slate-100">
              {(publications.data ?? []).slice(0,8).map((item: any) => {
                const metrics = (deliveryMetrics.data as any)?.[item.id] ?? { inApp: 0, read: 0, emailSent: 0, emailFailed: 0, pushSent: 0, pushFailed: 0 };
                const rate = metrics.inApp ? Math.round(metrics.read / metrics.inApp * 100) : 0;
                return <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div><strong className="text-sm text-slate-900">{item.title}</strong><p className="mt-1 text-xs text-slate-500">{item.status === "published" ? "Publicado" : "Rascunho"} · {formatDate(item.published_at ?? item.created_at)}</p></div>
                  <div className="flex flex-wrap gap-3 text-[11px] text-slate-600"><span>Portal: {metrics.read}/{metrics.inApp} lidas ({rate}%)</span><span>E-mail: {metrics.emailSent} entregues</span><span>Push: {metrics.pushSent} enviados</span>{(metrics.emailFailed + metrics.pushFailed) > 0 && <span className="font-bold text-rose-700">{metrics.emailFailed + metrics.pushFailed} falhas</span>}</div>
                </div>;
              })}
            </div>
            {deliveryMetrics.isLoading && <p className="mt-3 text-xs text-slate-500">Carregando métricas…</p>}
          </section>
        </div>
      )}

      {tab === "settings" && (
        <section className="max-w-3xl space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div><h2 className="font-bold text-slate-900">Configurações do atendimento</h2><p className="text-xs text-slate-500">Ajustes exclusivos do widget de relacionamento. Não alteram o portal operacional.</p></div>
          <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3"><span><strong className="block text-sm text-slate-800">Chat disponível</strong><small className="text-xs text-slate-500">Quando desligado, o visitante recebe a mensagem de ausência.</small></span><input type="checkbox" checked={settingsChatOnline} onChange={(event) => setSettingsChatOnline(event.target.checked)} className="h-5 w-5 rounded border-slate-300"/></label>
          <label className="block text-xs font-semibold text-slate-700">Mensagem de boas-vindas<textarea rows={3} value={welcomeMessage || settings.data?.welcome_message || ""} onChange={(event) => setWelcomeMessage(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 p-3 text-sm font-normal"/></label>
          <label className="block text-xs font-semibold text-slate-700">Mensagem fora do horário<textarea rows={3} value={offlineMessage || settings.data?.business_hours_message || ""} onChange={(event) => setOfflineMessage(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 p-3 text-sm font-normal"/></label>
          <button type="button" disabled={saveSettings.isPending || settings.isLoading} onClick={() => saveSettings.mutate()} className="min-h-11 rounded-lg bg-blue-600 px-5 text-sm font-bold text-white disabled:opacity-50">Salvar configurações</button>
        </section>
      )}
    </section>
  );
}
