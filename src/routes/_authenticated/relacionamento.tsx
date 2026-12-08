import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity, ArrowUpRight, Bell, Building2, Filter, Inbox, Loader2, Megaphone,
  MessageCircle, MessageSquare, Plus, Radar, RefreshCw, Search, Send, Settings2,
  ShieldCheck, Sparkles, UsersRound, X,
} from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import { MobileAdminNavigation } from "@/components/MobileAdminNavigation";
import { supabase } from "@/integrations/supabase/client";
import { getMyProfile } from "@/lib/admin-profile.functions";
import {
  addRelationshipBlockedDomain,
  createRelationshipLead,
  createRelationshipPublication,
  getRelationshipDashboard,
  getRelationshipMessages,
  getRelationshipQueueStatus,
  getRelationshipRadarAdmin,
  getRelationshipSettings,
  importRadarLeads,
  listRelationshipInbox,
  listRelationshipLeads,
  listRelationshipLinkableClients,
  linkRelationshipLeadToClient,
  listRelationshipPublications,
  removeRelationshipBlockedDomain,
  retryRelationshipQueue,
  saveRelationshipSettings,
  sendRelationshipMessage,
  updateRelationshipConversation,
  updateRelationshipLead,
} from "@/lib/relationship.functions";

export const Route = createFileRoute("/_authenticated/relacionamento")({
  head: () => ({
    meta: [
      { title: "Relacionamento | DBS Air" },
      { name: "description", content: "Captação, comunicação e relacionamento comercial DBS Air." },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: RelationshipPage,
});

type Section = "inbox" | "leads" | "radar" | "publications" | "notifications" | "settings";
type RadarContactMethod = {
  value: string; sourceUrl?: string; sourceType?: string; sourceLabel?: string; confidence?: number;
};
type RadarResult = {
  id: string; company: string; website: string; domain: string; email: string; phone: string;
  emails?: RadarContactMethod[]; phones?: RadarContactMethod[];
  contextSnippet: string; searchKeyword: string; searchLocation: string; sourceUrl: string;
  position: number; blocked?: boolean; emailSourceUrl?: string; phoneSourceUrl?: string;
};
type TechnicalResearchResult = {
  id: string; title: string; url: string; snippet: string; publisher: string;
  publishedAt: string; domain: string; authors: string; citedBy: string;
  mode: "news" | "scholar" | "web";
};
const sections: Array<{ id: Section; label: string; icon: typeof Inbox; description: string }> = [
  { id: "inbox", label: "Inbox", icon: Inbox, description: "Conversas e atendimentos" },
  { id: "leads", label: "Pipeline comercial", icon: UsersRound, description: "Empresas e oportunidades" },
  { id: "radar", label: "Radar de Leads", icon: Radar, description: "Descobrir empresas" },
  { id: "publications", label: "Publicações", icon: Megaphone, description: "Novidades e comunicados" },
  { id: "notifications", label: "Notificações", icon: Bell, description: "Envios e entregas" },
  { id: "settings", label: "Configurações", icon: Settings2, description: "Canais de relacionamento" },
];
const funnelLabels: Record<string, string> = {
  new: "Novo", qualified: "Qualificado", meeting: "Reunião", proposal: "Proposta", won: "Fechado", lost: "Perdido",
};
const categoryLabels: Record<string, string> = {
  job_board: "Portal de vagas", news: "Notícias", directory: "Diretório", competitor: "Concorrente", other: "Outro",
};
function normalizeDomain(value: string) {
  try {
    const url = new URL(value.startsWith("http://") || value.startsWith("https://") ? value : "https://" + value);
    return url.hostname.toLowerCase().replace(/^www\./, "");
  } catch { return ""; }
}
function isDomainBlocked(domain: string, blocked: string[]) {
  return blocked.some((item) => domain === item || domain.endsWith("." + item));
}
function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(date);
}
async function displayRadarError(error: unknown, data?: unknown) {
  let payload = data as any;
  const context = (error as any)?.context;
  if (context instanceof Response) {
    try { payload = await context.clone().json(); } catch { /* empty response */ }
  }
  const messages: Record<string, string> = {
    search_api_key_missing: "A SEARCH_API_KEY não está cadastrada nos Secrets do Supabase.",
    search_api_key_invalid: "A Serper recusou a SEARCH_API_KEY. Confira se a chave está correta e ativa.",
    search_api_key_forbidden: "A chave Serper não tem permissão para usar este serviço.",
    search_quota_exhausted: "A cota ou os créditos da conta Serper acabaram.",
    search_rate_limited: "O limite de buscas da Serper foi atingido. Aguarde e tente novamente.",
    search_provider_unavailable: "O serviço Serper está temporariamente indisponível.",
    search_history_save_failed: "A pesquisa foi concluída, mas não foi possível salvar o histórico no DBS Air.",
    origin_not_allowed: "O domínio atual não está autorizado a chamar o Radar. Confira RELATIONSHIP_ALLOWED_ORIGINS nos Secrets do Supabase.",
    service_unavailable: "A Edge Function do Radar está sem configuração ou indisponível no Supabase.",
    keyword_required: "Informe uma palavra-chave com pelo menos dois caracteres.",
    unauthorized: "Sua sessão expirou. Entre novamente no DBS Air.",
    super_admin_required: "O Radar está disponível somente para o Super Admin.",
  };
  const code = String(payload?.error ?? "");
  return messages[code] || String(payload?.message ?? (error instanceof Error ? error.message : "")) || "Não foi possível concluir a busca.";
}

function displayError(error: unknown) {
  return error instanceof Error ? error.message : "Não foi possível concluir a operação.";
}
function StatCard({ label, value, detail, icon: Icon }: { label: string; value: number | string; detail: string; icon: typeof Inbox }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-semibold text-slate-500">{label}</p>
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-blue-50 text-blue-700"><Icon className="h-4 w-4" /></span>
      </div>
      <p className="mt-3 text-2xl font-black tracking-tight text-slate-950">{value}</p>
      <p className="mt-1 text-[11px] text-slate-500">{detail}</p>
    </div>
  );
}
function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="flex min-h-52 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
      <MessageCircle className="h-8 w-8 text-slate-300" />
      <h3 className="mt-3 text-sm font-bold text-slate-800">{title}</h3>
      <p className="mt-1 max-w-sm text-xs leading-5 text-slate-500">{detail}</p>
    </div>
  );
}

function RelationshipPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const profile = useQuery({ queryKey: ["me"], queryFn: () => getMyProfile() });
  const [section, setSection] = useState<Section>("inbox");
  const [selectedThreadId, setSelectedThreadId] = useState("");
  const [inboxFilter, setInboxFilter] = useState<"all" | "commercial" | "support">("all");
  const [messageBody, setMessageBody] = useState("");
  const [messageVisibility, setMessageVisibility] = useState<"public" | "internal">("public");
  const [leadSearch, setLeadSearch] = useState("");
  const [leadFilter, setLeadFilter] = useState("all");
  const [showLeadForm, setShowLeadForm] = useState(false);
  const [linkingLeadId, setLinkingLeadId] = useState("");
  const [selectedClientId, setSelectedClientId] = useState("");
  const [leadForm, setLeadForm] = useState({ name: "", email: "", company: "", phone: "", website: "" });
  const [radarKeyword, setRadarKeyword] = useState("");
  const [radarLocation, setRadarLocation] = useState("Rio de Janeiro");
  const [radarResults, setRadarResults] = useState<RadarResult[]>([]);
  const [selectedRadar, setSelectedRadar] = useState<string[]>([]);
  const [radarNotice, setRadarNotice] = useState("");
  const [radarBusy, setRadarBusy] = useState(false);
  const [hideBlocked, setHideBlocked] = useState(true);
  const [showFiltered, setShowFiltered] = useState(false);
  const [excludeDomains, setExcludeDomains] = useState("");
  const [showDomainManager, setShowDomainManager] = useState(false);
  const [blockedForm, setBlockedForm] = useState({ domain: "", category: "other", reason: "" });
  const [publicationForm, setPublicationForm] = useState({
    title: "", summary: "", body: "", ctaText: "", ctaUrl: "",
    audience: "all", targetContactId: "", sendEmail: false, sendPush: false,
  });
  const [publishNotice, setPublishNotice] = useState("");
  const [researchQuery, setResearchQuery] = useState("refrigeração industrial eficiência energética manutenção preventiva");
  const [researchMode, setResearchMode] = useState<"news" | "scholar" | "web">("news");
  const [researchRange, setResearchRange] = useState("month");
  const [researchResults, setResearchResults] = useState<TechnicalResearchResult[]>([]);
  const [selectedResearchIds, setSelectedResearchIds] = useState<string[]>([]);
  const [researchBusy, setResearchBusy] = useState(false);
  const [researchNotice, setResearchNotice] = useState("");
  const [settingsForm, setSettingsForm] = useState({ chatOnline: true, welcomeMessage: "", offlineMessage: "" });
  const [settingsNotice, setSettingsNotice] = useState("");

  useEffect(() => {
    if (profile.data && profile.data.role_key !== "SUPER_ADMIN") {
      navigate({ to: "/admin", replace: true });
    }
  }, [profile.data, navigate]);

  const dashboard = useQuery({ queryKey: ["relationship-dashboard"], queryFn: () => getRelationshipDashboard(), enabled: profile.data?.role_key === "SUPER_ADMIN" });
  const inbox = useQuery({ queryKey: ["relationship-inbox"], queryFn: () => listRelationshipInbox(), enabled: profile.data?.role_key === "SUPER_ADMIN", refetchInterval: 12000 });
  const leads = useQuery({
    queryKey: ["relationship-leads", leadSearch, leadFilter],
    queryFn: () => listRelationshipLeads({ data: { search: leadSearch, funnel: leadFilter } }),
    enabled: profile.data?.role_key === "SUPER_ADMIN",
  });
  const messages = useQuery({
    queryKey: ["relationship-messages", selectedThreadId],
    queryFn: () => getRelationshipMessages({ data: { conversationId: selectedThreadId } }),
    enabled: Boolean(selectedThreadId) && section === "inbox",
    refetchInterval: 8000,
  });
  const radarAdmin = useQuery({ queryKey: ["relationship-radar-admin"], queryFn: () => getRelationshipRadarAdmin(), enabled: profile.data?.role_key === "SUPER_ADMIN" });
  const linkableClients = useQuery({
    queryKey: ["relationship-linkable-clients"],
    queryFn: () => listRelationshipLinkableClients(),
    enabled: Boolean(linkingLeadId),
  });
  const publications = useQuery({ queryKey: ["relationship-publications"], queryFn: () => listRelationshipPublications(), enabled: profile.data?.role_key === "SUPER_ADMIN" });
  const queue = useQuery({ queryKey: ["relationship-queue"], queryFn: () => getRelationshipQueueStatus(), enabled: profile.data?.role_key === "SUPER_ADMIN", refetchInterval: 20000 });
  const settings = useQuery({ queryKey: ["relationship-settings"], queryFn: () => getRelationshipSettings(), enabled: profile.data?.role_key === "SUPER_ADMIN" });

  const visibleInbox = useMemo(() => (inbox.data ?? []).filter((thread: any) => {
    if (inboxFilter === "commercial") return thread.thread_type === "commercial" || thread.thread_type === "relationship";
    if (inboxFilter === "support") return thread.thread_type === "support_link";
    return true;
  }), [inbox.data, inboxFilter]);

  useEffect(() => {
    if (!selectedThreadId && visibleInbox.length) setSelectedThreadId(visibleInbox[0].id);
    if (selectedThreadId && !visibleInbox.some((thread: any) => thread.id === selectedThreadId)) {
      setSelectedThreadId(visibleInbox[0]?.id ?? "");
    }
  }, [visibleInbox, selectedThreadId]);

  useEffect(() => {
    if (settings.data) {
      setSettingsForm({
        chatOnline: settings.data.chat_online,
        welcomeMessage: settings.data.welcome_message,
        offlineMessage: settings.data.offline_message,
      });
    }
  }, [settings.data]);

  const invalidate = async (...keys: string[][]) => {
    await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  };

  const sendMessage = useMutation({
    mutationFn: (input: { conversationId: string; body: string; visibility: "public" | "internal" }) => sendRelationshipMessage({ data: input }),
    onSuccess: async () => {
      setMessageBody("");
      await invalidate(["relationship-messages", selectedThreadId], ["relationship-inbox"], ["relationship-queue"]);
    },
  });
  const changeThread = useMutation({
    mutationFn: (input: { id: string; status: "open" | "waiting_dbs" | "waiting_contact" | "closed" }) => updateRelationshipConversation({ data: input }),
    onSuccess: () => invalidate(["relationship-inbox"]),
  });
  const saveLead = useMutation({
    mutationFn: (input: typeof leadForm) => createRelationshipLead({ data: input }),
    onSuccess: async () => {
      setShowLeadForm(false);
      setLeadForm({ name: "", email: "", company: "", phone: "", website: "" });
      await invalidate(["relationship-leads"], ["relationship-dashboard"]);
    },
  });
  const updateLead = useMutation({
    mutationFn: (input: { id: string; funnelStatus: string; leadScore: number; internalNotes?: string; lifecycleStatus?: string }) => updateRelationshipLead({ data: input }),
    onSuccess: () => invalidate(["relationship-leads"], ["relationship-dashboard"]),
  });
  const linkLead = useMutation({
    mutationFn: (input: { leadId: string; clientId: string }) => linkRelationshipLeadToClient({ data: input }),
    onSuccess: async () => {
      setLinkingLeadId("");
      setSelectedClientId("");
      await invalidate(["relationship-leads"], ["relationship-dashboard"]);
    },
  });
  const saveBlocked = useMutation({
    mutationFn: (input: typeof blockedForm) => addRelationshipBlockedDomain({ data: input }),
    onSuccess: async () => {
      setBlockedForm({ domain: "", category: "other", reason: "" });
      await invalidate(["relationship-radar-admin"]);
    },
  });
  const removeBlocked = useMutation({
    mutationFn: (id: string) => removeRelationshipBlockedDomain({ data: { id } }),
    onSuccess: () => invalidate(["relationship-radar-admin"]),
  });
  const importSelected = useMutation({
    mutationFn: () => importRadarLeads({
      data: {
        keyword: radarKeyword,
        location: radarLocation,
        excludedDomains: temporaryExcluded,
        results: radarResults.filter((item) => selectedRadar.includes(item.id)).map((item) => ({
          company: item.company, website: item.website, domain: item.domain, email: item.email,
          phone: item.phone, emails: item.emails ?? [], phones: item.phones ?? [],
          contextSnippet: item.contextSnippet, sourceUrl: item.sourceUrl,
        })),
      },
    }),
    onSuccess: async (result) => {
      setRadarNotice("Importados: " + result.imported + " · Duplicados: " + result.duplicates + " · Bloqueados: " + result.blocked + " · Inválidos: " + result.invalid + ".");
      const importedIds = new Set(result.insertedIds);
      setSelectedRadar((current) => current.filter((id) => !radarResults.some((item) => importedIds.has(item.id))));
      await invalidate(["relationship-leads"], ["relationship-dashboard"]);
    },
  });
  const savePublication = useMutation({
    mutationFn: (publishNow: boolean) => createRelationshipPublication({
      data: {
        ...publicationForm,
        targetContactId: publicationForm.audience === "specific_contact" ? publicationForm.targetContactId : undefined,
        publishNow,
      },
    }),
    onSuccess: async (result) => {
      setPublishNotice(result.notificationCount
        ? "Publicação enviada ao público selecionado. Notificações: " + result.notificationCount + ", e-mails na fila: " + result.emailQueued + ", push na fila: " + result.pushQueued + "."
        : "Publicação salva. " + (result.emailQueued === 0 && result.pushQueued === 0 ? "Nenhum canal de envio foi selecionado ou havia inscritos válidos para receber." : ""));
      setPublicationForm({ title: "", summary: "", body: "", ctaText: "", ctaUrl: "", audience: "all", targetContactId: "", sendEmail: false, sendPush: false });
      await invalidate(["relationship-publications"], ["relationship-dashboard"], ["relationship-queue"]);
    },
  });
  const saveSettings = useMutation({
    mutationFn: () => saveRelationshipSettings({ data: settingsForm }),
    onSuccess: async () => {
      setSettingsNotice("Configurações salvas.");
      await invalidate(["relationship-settings"]);
    },
  });
  const retryQueue = useMutation({
    mutationFn: () => retryRelationshipQueue(),
    onSuccess: async (result) => {
      setSettingsNotice("Fila reprocessada. E-mails: " + result.emailQueued + " · push: " + result.pushQueued + ".");
      await invalidate(["relationship-queue"], ["relationship-dashboard"]);
    },
  });

  const blockedDomains = (radarAdmin.data?.blocked ?? []).map((item: any) => item.domain_normalized);
  const temporaryExcluded = useMemo(() => excludeDomains.split(",").map(normalizeDomain).filter(Boolean), [excludeDomains]);
  const filteredRadar = useMemo(() => radarResults.filter((item) => {
    const blocked = item.blocked || isDomainBlocked(item.domain, blockedDomains);
    const excluded = isDomainBlocked(item.domain, temporaryExcluded);
    return showFiltered ? (blocked || excluded) : !(hideBlocked && blocked) && !excluded;
  }), [radarResults, blockedDomains, temporaryExcluded, hideBlocked, showFiltered]);
  const activeThread = inbox.data?.find((thread: any) => thread.id === selectedThreadId);
  const activeContact = activeThread?.relationship_contacts;
  const selectedEligibleCount = radarResults.filter((item) =>
    selectedRadar.includes(item.id) &&
    !(item.blocked || isDomainBlocked(item.domain, blockedDomains) || isDomainBlocked(item.domain, temporaryExcluded))
  ).length;

  async function searchRadar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (radarKeyword.trim().length < 2) return;
    setRadarBusy(true);
    setRadarNotice("");
    setSelectedRadar([]);
    try {
      const { data, error } = await supabase.functions.invoke("relationship-radar-search", {
        body: { keyword: radarKeyword.trim(), location: radarLocation.trim(), limit: 20 },
      });
      if (error || !data?.ok) throw new Error(data?.message || data?.error || error?.message || "Falha na busca.");
      setRadarResults(data.results ?? []);
      const emailCount = data.contactsFound?.emails ?? (data.results ?? []).filter((item: RadarResult) => Boolean(item.email)).length;
      const phoneCount = data.contactsFound?.phones ?? (data.results ?? []).filter((item: RadarResult) => Boolean(item.phone)).length;
      const placesStatus = radarLocation.trim()
        ? (data.placesLookupAvailable ? "Google Maps também consultado." : "Google Maps indisponível nesta busca; mantivemos os resultados da web.")
        : "Busca web concluída.";
      setRadarNotice(
        (data.results?.length ?? 0) + " empresa(s) · " + phoneCount + " telefone(s) · " +
        emailCount + " e-mail(s). " + placesStatus + " Contatos públicos não verificados."
      );
      await invalidate(["relationship-radar-admin"]);
    } catch (error) {
      setRadarNotice(await displayRadarError(error));
    } finally {
      setRadarBusy(false);
    }
  }

  async function searchTechnicalContent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (researchQuery.trim().length < 3) return;
    setResearchBusy(true);
    setResearchNotice("");
    setSelectedResearchIds([]);
    try {
      const { data, error } = await supabase.functions.invoke("relationship-content-research", {
        body: { query: researchQuery.trim(), mode: researchMode, timeRange: researchRange, limit: 8 },
      });
      if (error || !data?.ok) throw new Error(data?.message || data?.error || error?.message || "Falha na pesquisa de conteúdo.");
      setResearchResults(data.results ?? []);
      setResearchNotice(
        (data.resultsCount ?? data.results?.length ?? 0) + " referência(s) encontradas. " +
        (data.providerCredits ? "Créditos informados pela Serper: " + data.providerCredits + ". " : "") +
        "Abra as fontes e revise antes de publicar."
      );
    } catch (error) {
      setResearchNotice(await displayRadarError(error));
    } finally {
      setResearchBusy(false);
    }
  }

  function prepareTechnicalDigest() {
    const chosen = researchResults.filter((item) => selectedResearchIds.includes(item.id));
    if (!chosen.length) return;
    const sourceBlocks = chosen.map((item, index) => [
      (index + 1) + ". " + item.title,
      item.snippet ? "Resumo localizado: " + item.snippet.slice(0, 420) : "",
      "Fonte: " + (item.publisher || item.domain) + (item.publishedAt ? " · " + item.publishedAt : ""),
      "Leitura original: " + item.url,
    ].filter(Boolean).join("\n"));
    const body = [
      "RADAR TÉCNICO DBS AIR",
      "",
      "Esta edição reúne referências públicas sobre refrigeração, climatização e eficiência. Os trechos abaixo são resumos dos resultados de pesquisa; consulte os materiais originais para confirmar dados, contexto e recomendações antes do envio.",
      "",
      ...sourceBlocks,
      "",
      "Conteúdo editorial DBS Air. As referências são de seus respectivos autores e veículos.",
    ].join("\n");
    const first = chosen[0];
    setPublicationForm({
      title: "Radar técnico DBS Air: refrigeração e climatização",
      summary: chosen.slice(0, 3).map((item) => item.title).join(" · ").slice(0, 500),
      body: body.slice(0, 12000),
      ctaText: "Consultar fonte original",
      ctaUrl: first.url,
      audience: "subscribers",
      targetContactId: "",
      sendEmail: false,
      sendPush: false,
    });
    setPublishNotice("Rascunho preparado com " + chosen.length + " fonte(s). Revise o conteúdo antes de salvar ou enviar.");
    setSelectedResearchIds([]);
  }

  function selectRadarResult(item: RadarResult, checked: boolean) {
    if (item.blocked || isDomainBlocked(item.domain, blockedDomains) || isDomainBlocked(item.domain, temporaryExcluded)) return;
    setSelectedRadar((current) => checked ? Array.from(new Set([...current, item.id])) : current.filter((id) => id !== item.id));
  }

  if (profile.isPending || profile.isError || !profile.data || profile.data.role_key !== "SUPER_ADMIN") {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-50 p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <ShieldCheck className="mx-auto h-8 w-8 text-blue-600" />
          <h1 className="mt-3 text-lg font-bold text-slate-900">
            {profile.isPending ? "Verificando acesso..." : profile.data?.role_key !== "SUPER_ADMIN" ? "Acesso exclusivo do Super Admin" : "Não foi possível carregar o perfil"}
          </h1>
          <p className="mt-2 text-sm text-slate-500">O módulo Relacionamento é reservado à administração principal do DBS Air.</p>
          {!profile.isPending && <button onClick={() => navigate({ to: "/admin", replace: true })} className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white">Voltar ao painel</button>}
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F7FB] text-slate-900" style={{ fontFamily: "'Inter',system-ui,sans-serif" }}>
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[260px] flex-col bg-[#0B2745] px-4 py-5 text-white shadow-xl lg:flex">
        <div className="px-2">
          <BrandLogo frameClassName="inline-flex rounded-lg bg-white px-2 py-1" imageClassName="h-9 w-auto max-w-[150px] object-contain" />
          <p className="mt-5 text-[10px] font-black uppercase tracking-[.2em] text-blue-200">Relacionamento DBS</p>
          <p className="mt-1 text-xs leading-5 text-white/55">Captação, comunicação e oportunidades</p>
        </div>
        <nav className="mt-7 space-y-1" aria-label="Áreas do Relacionamento">
          {sections.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.id} onClick={() => setSection(item.id)}
                className={"flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold transition " +
                  (section === item.id ? "border-l-[3px] border-blue-400 bg-white/10 text-white" : "text-white/65 hover:bg-white/10 hover:text-white")}>
                <Icon className="h-[17px] w-[17px]" />
                <span>{item.label}</span>
                {item.id === "inbox" && (dashboard.data?.conversations ?? 0) > 0 && <span className="ml-auto rounded-full bg-blue-500/20 px-2 py-0.5 text-[10px] text-blue-100">{dashboard.data?.conversations}</span>}
              </button>
            );
          })}
        </nav>
        <div className="mt-auto border-t border-white/10 pt-4">
          <button onClick={() => navigate({ to: "/admin" })} className="flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-xs font-semibold text-white/65 hover:bg-white/10 hover:text-white">
            <ArrowUpRight className="h-4 w-4" /> Voltar ao menu principal
          </button>
          <p className="mt-2 px-3 text-[10px] text-white/35">Treinamento continua sendo o último módulo do menu principal.</p>
        </div>
      </aside>

      <div className="lg:pl-[260px]">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 px-4 py-3 shadow-sm backdrop-blur lg:px-8">
          <div className="mx-auto flex max-w-[1500px] items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[.18em] text-blue-700">DBS AIR · MÓDULO PRINCIPAL</p>
              <h1 className="mt-0.5 text-lg font-black tracking-tight text-slate-950">Relacionamento</h1>
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-bold text-emerald-700 sm:inline-flex">
                <span className="mr-2 mt-1 h-1.5 w-1.5 rounded-full bg-emerald-500" /> Super Admin
              </span>
              <button onClick={() => navigate({ to: "/admin" })} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50">Menu principal</button>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-[1500px] space-y-6 px-4 py-5 pb-28 lg:px-8 lg:py-8">
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatCard label="Leads e prospects" value={dashboard.data?.leads ?? "—"} detail="Empresas em relacionamento comercial" icon={UsersRound} />
            <StatCard label="Conversas abertas" value={dashboard.data?.conversations ?? "—"} detail="Inbox comercial e relacionamento" icon={MessageSquare} />
            <StatCard label="Inscrições ativas" value={dashboard.data?.activeSubscriptions ?? "—"} detail="E-mail e notificações por dispositivo" icon={Bell} />
            <StatCard label="Publicações" value={dashboard.data?.publications ?? "—"} detail="Comunicados publicados" icon={Megaphone} />
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-xs leading-5 text-blue-900">
            <Sparkles className="h-4 w-4 shrink-0" />
            <span>O Relacionamento conecta interessados, clientes e comunicação da DBS. Ele não substitui o cadastro operacional, as Ordens de Serviço ou os chamados atuais.</span>
          </div>

          {section === "inbox" && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div><h2 className="text-xl font-black text-slate-950">Inbox unificada</h2><p className="mt-1 text-sm text-slate-500">Conversas do site, chamados de clientes, respostas e notas internas.</p></div>
                <span className="text-xs text-slate-500">Atualização automática a cada 12 segundos</span>
              </div>
              <div className="grid min-h-[620px] gap-4 xl:grid-cols-[310px_minmax(0,1fr)_260px]">
                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="border-b border-slate-100 p-3">
                    <div className="flex items-center justify-between"><h3 className="text-sm font-bold">Conversas</h3><span className="text-[10px] text-slate-400">{inbox.data?.length ?? 0} registros</span></div>
                    <div className="mt-3 flex flex-wrap gap-1">
                      {([{ id: "all", label: "Todas" }, { id: "commercial", label: "Comercial" }, { id: "support", label: "Suporte" }] as const).map((item) => (
                        <button key={item.id} type="button" onClick={() => setInboxFilter(item.id)}
                          className={"rounded-full px-2.5 py-1 text-[10px] font-bold " + (inboxFilter === item.id ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-600 hover:bg-slate-200")}>
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="max-h-[560px] overflow-y-auto">
                    {visibleInbox.map((thread: any) => {
                      const contact = thread.relationship_contacts;
                      const selected = selectedThreadId === thread.id;
                      return (
                        <button key={thread.id} onClick={() => setSelectedThreadId(thread.id)}
                          className={"block w-full border-b border-slate-100 p-3 text-left transition " + (selected ? "bg-blue-50" : "hover:bg-slate-50")}>
                          <div className="flex items-start justify-between gap-2">
                            <span className="truncate text-xs font-bold text-slate-900">{contact?.company_name || contact?.full_name || "Visitante sem identificação"}</span>
                            <span className="shrink-0 text-[9px] text-slate-400">{formatDate(thread.last_message_at)}</span>
                          </div>
                          <p className="mt-1 truncate text-[11px] text-slate-500">{thread.latest_message?.body || thread.subject}</p>
                          <div className="mt-2 flex items-center justify-between">
                            <span className="text-[9px] font-semibold uppercase tracking-wide text-blue-700">{thread.source_type === "website_chat" ? "Site" : thread.thread_type === "support_link" ? "Chamado de cliente" : thread.thread_type}</span>
                            <span className={"rounded-full px-2 py-0.5 text-[9px] font-bold " + (thread.status === "closed" ? "bg-slate-100 text-slate-500" : thread.status === "waiting_dbs" ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700")}>{thread.status === "waiting_dbs" ? "Aguardando DBS" : thread.status === "waiting_contact" ? "Aguardando contato" : thread.status === "closed" ? "Encerrada" : "Aberta"}</span>
                          </div>
                        </button>
                      );
                    })}
                    {inbox.isLoading && <div className="p-5 text-xs text-slate-500">Carregando conversas...</div>}
                    {!inbox.isLoading && !visibleInbox.length && <div className="p-6 text-center text-xs text-slate-500">{inboxFilter === "support" ? "Nenhuma conversa de suporte está vinculada a esta Inbox. Os chamados aparecem aqui vinculados ao protocolo; o histórico e o status operacional permanecem no módulo de chamados." : "Ainda não há conversas. O chat público pode receber o primeiro contato."}</div>}
                  </div>
                </div>

                <div className="flex min-h-[560px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  {activeThread ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
                        <div><h3 className="text-sm font-bold text-slate-950">{activeContact?.company_name || activeContact?.full_name || activeThread.subject}</h3><p className="mt-0.5 text-[10px] text-slate-500">{activeContact?.email || "Visitante"} · {activeThread.subject}</p></div>
                        <select value={activeThread.status} onChange={(e) => changeThread.mutate({ id: activeThread.id, status: e.target.value as any })}
                          className="min-h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700">
                          <option value="open">Aberta</option><option value="waiting_dbs">Aguardando DBS</option><option value="waiting_contact">Aguardando contato</option><option value="closed">Encerrada</option>
                        </select>
                      </div>
                      <div className="flex-1 space-y-3 overflow-y-auto bg-[#F8FAFC] p-4">
                        {(messages.data ?? []).map((item: any) => (
                          <div key={item.id} className={"max-w-[88%] rounded-2xl px-3 py-2.5 shadow-sm " +
                            (item.visibility === "internal" ? "mx-auto border border-amber-200 bg-amber-50 text-amber-950" :
                              item.sender_type === "admin" ? "ml-auto bg-[#E9F1FF] text-slate-900" : "mr-auto border border-slate-200 bg-white text-slate-800")}>
                            <p className="mb-1 flex items-center gap-2 text-[9px] font-bold uppercase tracking-wide opacity-60">
                              {item.visibility === "internal" ? "Nota interna · somente DBS" : item.sender_type === "admin" ? "DBS Air" : item.sender_type === "client" ? "Cliente no portal" : "Visitante"}
                              <span>{formatDate(item.created_at)}</span>
                            </p>
                            <p className="whitespace-pre-wrap break-words text-sm leading-5">{item.body}</p>
                          </div>
                        ))}
                        {messages.isLoading && <p className="text-xs text-slate-500">Carregando mensagens...</p>}
                      </div>
                      <form onSubmit={(event) => { event.preventDefault(); if (messageBody.trim()) sendMessage.mutate({ conversationId: activeThread.id, body: messageBody, visibility: messageVisibility }); }}
                        className="border-t border-slate-200 bg-white p-3">
                        <div className="mb-2 flex items-center justify-between gap-3">
                          <div className="inline-flex rounded-lg bg-slate-100 p-1">
                            <button type="button" onClick={() => setMessageVisibility("public")} className={"rounded-md px-2.5 py-1.5 text-[10px] font-bold " + (messageVisibility === "public" ? "bg-white text-blue-700 shadow-sm" : "text-slate-500")}>Resposta ao contato</button>
                            <button type="button" onClick={() => setMessageVisibility("internal")} className={"rounded-md px-2.5 py-1.5 text-[10px] font-bold " + (messageVisibility === "internal" ? "bg-amber-100 text-amber-800 shadow-sm" : "text-slate-500")}>Nota interna</button>
                          </div>
                          <span className="text-[9px] text-slate-400">{messageVisibility === "internal" ? "Não será enviada por e-mail" : "Resposta pública"}</span>
                        </div>
                        <textarea value={messageBody} onChange={(e) => setMessageBody(e.target.value)} rows={3} maxLength={12000} placeholder="Escreva sua mensagem..."
                          className="w-full resize-y rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
                        <div className="mt-2 flex justify-end">
                          <button disabled={sendMessage.isPending || !messageBody.trim()} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#1769D1] px-4 text-xs font-bold text-white disabled:opacity-50">
                            {sendMessage.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                            Enviar
                          </button>
                        </div>
                        {sendMessage.isError && <p className="mt-2 text-xs text-rose-600">{displayError(sendMessage.error)}</p>}
                      </form>
                    </>
                  ) : <div className="flex flex-1 items-center justify-center p-8 text-center text-sm text-slate-500">Selecione uma conversa para visualizar o histórico.</div>}
                </div>

                <aside className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex items-center gap-2"><Building2 className="h-4 w-4 text-blue-700" /><h3 className="text-sm font-bold">Ficha do contato</h3></div>
                  {activeContact ? (
                    <div className="mt-4 space-y-3 text-xs">
                      <div><p className="text-[10px] font-semibold uppercase text-slate-400">Nome</p><p className="mt-1 font-bold text-slate-800">{activeContact.full_name}</p></div>
                      <div><p className="text-[10px] font-semibold uppercase text-slate-400">Empresa</p><p className="mt-1 font-semibold text-slate-700">{activeContact.company_name || "Não informada"}</p></div>
                      <div><p className="text-[10px] font-semibold uppercase text-slate-400">E-mail</p><p className="mt-1 break-all text-slate-700">{activeContact.email || "Não informado"}</p></div>
                      <div><p className="text-[10px] font-semibold uppercase text-slate-400">Telefone</p><p className="mt-1 text-slate-700">{activeContact.phone || "Não informado"}</p></div>
                      <div><p className="text-[10px] font-semibold uppercase text-slate-400">Origem</p><p className="mt-1 text-slate-700">{activeContact.source_type}</p></div>
                      <div><p className="text-[10px] font-semibold uppercase text-slate-400">Pontuação</p><p className="mt-1 text-lg font-black text-blue-700">{activeContact.lead_score ?? 0}/100</p></div>
                      <button onClick={() => setSection("leads")} className="min-h-10 w-full rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-bold text-blue-700 hover:bg-blue-100">Abrir no Pipeline</button>
                    </div>
                  ) : <p className="mt-4 text-xs text-slate-500">Este contato ainda não foi identificado.</p>}
                </aside>
              </div>
            </section>
          )}

          {section === "leads" && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div><h2 className="text-xl font-black">Pipeline comercial</h2><p className="mt-1 text-sm text-slate-500">Oportunidades recebidas, pesquisadas ou cadastradas pela DBS.</p></div>
                <button onClick={() => setShowLeadForm((value) => !value)} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#1769D1] px-4 text-xs font-bold text-white"><Plus className="h-4 w-4" />Novo lead</button>
              </div>
              {showLeadForm && (
                <form onSubmit={(event) => { event.preventDefault(); saveLead.mutate(leadForm); }} className="grid gap-3 rounded-2xl border border-blue-100 bg-blue-50/60 p-4 md:grid-cols-2 xl:grid-cols-5">
                  <label className="text-[11px] font-semibold text-slate-600">Nome<input required value={leadForm.name} onChange={(e) => setLeadForm({ ...leadForm, name: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900" /></label>
                  <label className="text-[11px] font-semibold text-slate-600">E-mail<input type="email" value={leadForm.email} onChange={(e) => setLeadForm({ ...leadForm, email: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900" /></label>
                  <label className="text-[11px] font-semibold text-slate-600">Empresa<input value={leadForm.company} onChange={(e) => setLeadForm({ ...leadForm, company: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900" /></label>
                  <label className="text-[11px] font-semibold text-slate-600">Telefone<input value={leadForm.phone} onChange={(e) => setLeadForm({ ...leadForm, phone: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900" /></label>
                  <div className="flex items-end"><button disabled={saveLead.isPending} className="h-10 w-full rounded-lg bg-slate-900 px-3 text-xs font-bold text-white disabled:opacity-50">{saveLead.isPending ? "Salvando..." : "Salvar lead"}</button></div>
                  {saveLead.isError && <p className="text-xs text-rose-600 md:col-span-5">{displayError(saveLead.error)}</p>}
                </form>
              )}
              <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row">
                <div className="relative flex-1"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" /><input value={leadSearch} onChange={(e) => setLeadSearch(e.target.value)} placeholder="Buscar empresa, contato ou e-mail..." className="h-10 w-full rounded-lg border border-slate-300 pl-9 pr-3 text-sm text-slate-900" /></div>
                <select value={leadFilter} onChange={(e) => setLeadFilter(e.target.value)} className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700"><option value="all">Todas as etapas</option>{Object.entries(funnelLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
              </div>
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                {(leads.data ?? []).map((lead: any) => (
                  <div key={lead.id} className="grid gap-3 border-b border-slate-100 p-4 last:border-0 lg:grid-cols-[minmax(0,1fr)_190px_120px] lg:items-center">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2"><p className="truncate text-sm font-bold text-slate-900">{lead.company_name || lead.full_name}</p><span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-bold uppercase text-slate-600">{lead.source_type}</span></div>
                      <p className="mt-1 truncate text-xs text-slate-500">{lead.full_name} · {lead.email || "Sem e-mail"} · {lead.phone || "Sem telefone"}</p>
                      {lead.website && <a href={lead.website} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-[10px] text-blue-700 hover:underline">{lead.website}<ArrowUpRight className="h-3 w-3" /></a>}
                      {lead.search_keyword && <p className="mt-1 text-[10px] text-slate-400">Radar: {lead.search_keyword} · {lead.search_location || "Sem região"}</p>}
                      {(lead.contactMethods ?? []).length > 0 && (
                        <div className="mt-2 space-y-1 rounded-lg bg-slate-50 p-2">
                          {(lead.contactMethods ?? []).map((method: any) => (
                            <div key={method.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px]">
                              {method.method_type === "email"
                                ? <a href={"mailto:" + method.value} className="break-all font-semibold text-blue-700">{method.value}</a>
                                : <a href={"tel:" + method.value} className="font-semibold text-slate-700">{method.value}</a>}
                              <span className="text-slate-500">{method.source_label || method.source_type}</span>
                              {method.source_url && <a href={method.source_url} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">Ver origem</a>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="space-y-1">
                      <select value={lead.funnel_status} onChange={(e) => updateLead.mutate({ id: lead.id, funnelStatus: e.target.value, leadScore: lead.lead_score, internalNotes: lead.internal_notes, lifecycleStatus: lead.lifecycle_status })} className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700">
                        {Object.entries(funnelLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                      <p className="text-[10px] text-slate-500">Última atividade: {formatDate(lead.last_activity_at)}</p>
                    </div>
                    <div className="flex items-center gap-2 lg:justify-end">
                      <span className="rounded-lg bg-blue-50 px-2.5 py-1.5 text-xs font-black text-blue-700">{lead.lead_score}/100</span>
                      <button onClick={() => {
                        const next = window.prompt("Pontuação de interesse (0 a 100):", String(lead.lead_score));
                        if (next !== null) updateLead.mutate({ id: lead.id, funnelStatus: lead.funnel_status, leadScore: Number(next), internalNotes: lead.internal_notes, lifecycleStatus: lead.lifecycle_status });
                      }} className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50" aria-label="Editar pontuação"><Activity className="h-4 w-4" /></button>
                      {lead.linked_client_id ? (
                        <span className="rounded-lg bg-emerald-50 px-2 py-2 text-[9px] font-bold text-emerald-700">Cliente vinculado</span>
                      ) : (
                        <button onClick={() => { setLinkingLeadId(lead.id); setSelectedClientId(""); }}
                          className="rounded-lg border border-blue-200 px-2.5 py-2 text-[10px] font-bold text-blue-700 hover:bg-blue-50">
                          Vincular cliente
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {leads.isLoading && <p className="p-6 text-xs text-slate-500">Carregando oportunidades...</p>}
                {!leads.isLoading && !leads.data?.length && <div className="p-6"><EmptyState title="Nenhum lead encontrado" detail="Use o Radar, o chat do site ou cadastre uma oportunidade manualmente." /></div>}
              </div>
              {linkingLeadId && (
                <div className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/50 p-3 sm:items-center">
                  <form onSubmit={(event) => { event.preventDefault(); if (selectedClientId) linkLead.mutate({ leadId: linkingLeadId, clientId: selectedClientId }); }}
                    className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-5 shadow-2xl">
                    <div className="flex items-center justify-between gap-3">
                      <div><h3 className="text-lg font-black text-slate-900">Vincular a cliente existente</h3><p className="mt-1 text-xs text-slate-500">O cadastro operacional não será alterado nem duplicado.</p></div>
                      <button type="button" onClick={() => setLinkingLeadId("")} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
                    </div>
                    <label className="block text-xs font-semibold text-slate-600">Cadastro de cliente ativo
                      <select required value={selectedClientId} onChange={(e) => setSelectedClientId(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900">
                        <option value="">Selecione um cliente...</option>
                        {(linkableClients.data ?? []).map((client: any) => <option key={client.id} value={client.id}>{client.trade_name || client.legal_name}{client.cnpj ? " · " + client.cnpj : ""}</option>)}
                      </select>
                    </label>
                    {linkableClients.isLoading && <p className="text-xs text-slate-500">Carregando cadastros...</p>}
                    {!linkableClients.isLoading && !linkableClients.data?.length && <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">Não há clientes ativos disponíveis para vincular. Cadastre o cliente pelo fluxo atual e retorne aqui.</p>}
                    {linkLead.isError && <p className="text-xs text-rose-600">{displayError(linkLead.error)}</p>}
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setLinkingLeadId("")} className="min-h-10 rounded-lg border border-slate-300 px-4 text-xs font-bold text-slate-700">Cancelar</button>
                      <button disabled={!selectedClientId || linkLead.isPending} className="min-h-10 rounded-lg bg-[#1769D1] px-4 text-xs font-bold text-white disabled:opacity-50">{linkLead.isPending ? "Vinculando..." : "Confirmar vínculo"}</button>
                    </div>
                  </form>
                </div>
              )}
            </section>
          )}

          {section === "radar" && (
            <section className="space-y-4">
              <div><h2 className="text-xl font-black">Radar de Leads</h2><p className="mt-1 text-sm text-slate-500">Descubra empresas relacionadas aos serviços DBS. Revise antes de importar.</p></div>
              <form onSubmit={searchRadar} className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:grid-cols-[minmax(0,1fr)_230px_auto]">
                <label className="text-[11px] font-semibold text-slate-600">Palavras-chave / tema / nicho<input required minLength={2} value={radarKeyword} onChange={(e) => setRadarKeyword(e.target.value)} placeholder="Ex.: redes de supermercados com climatização" className="mt-1 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900" /></label>
                <label className="text-[11px] font-semibold text-slate-600">Região / localização<input value={radarLocation} onChange={(e) => setRadarLocation(e.target.value)} placeholder="Rio de Janeiro, Brasil" className="mt-1 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900" /></label>
                <button disabled={radarBusy} className="inline-flex min-h-11 items-center justify-center gap-2 self-end rounded-lg bg-[#1769D1] px-4 text-xs font-bold text-white disabled:opacity-50">
                  {radarBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Radar className="h-4 w-4" />}Buscar oportunidades
                </button>
              </form>
              <p className="text-[10px] leading-4 text-slate-500">
                O Radar combina resultados da web, perfis locais do Google quando há região e páginas públicas de contato dos sites.
                A consulta local usa 1 crédito adicional da Serper. E-mails e telefones são sugestões públicas, não contatos verificados.
              </p>
              {radarNotice && <p role="status" className="rounded-lg bg-blue-50 p-3 text-xs text-blue-800">{radarNotice}</p>}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700"><input type="checkbox" checked={hideBlocked} onChange={(e) => setHideBlocked(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-blue-600" />Ocultar domínios bloqueados</label>
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700"><input type="checkbox" checked={showFiltered} onChange={(e) => setShowFiltered(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-blue-600" />Ver/restaurar filtrados</label>
                </div>
                <button onClick={() => setShowDomainManager(true)} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Filter className="h-4 w-4" />Domínios bloqueados ({blockedDomains.length})</button>
                <label className="w-full text-[10px] font-semibold text-slate-500">Excluir domínios somente nesta busca (separados por vírgula)
                  <input value={excludeDomains} onChange={(e) => setExcludeDomains(e.target.value)} placeholder="ex.: gupy.io, g1.globo.com" className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900" />
                </label>
              </div>
              {radarAdmin.data?.searches?.length ? (
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-slate-500">Buscas recentes · clique para repetir</p>
                  <div className="flex flex-wrap gap-2">{radarAdmin.data.searches.slice(0, 8).map((item: any) => (
                    <button key={item.id} onClick={() => { setRadarKeyword(item.keyword); setRadarLocation(item.location || ""); }} className="rounded-lg border border-slate-200 px-3 py-2 text-left text-[10px] font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50">
                      {item.keyword} · {item.location || "Brasil"} <span className="text-slate-400">({item.results_count})</span>
                    </button>
                  ))}</div>
                </div>
              ) : null}
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-3">
                  <p className="text-xs font-bold text-slate-800">Resultados <span className="text-slate-400">({filteredRadar.length})</span></p>
                  <button disabled={!selectedEligibleCount || importSelected.isPending} onClick={() => importSelected.mutate()} className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-slate-900 px-3 text-xs font-bold text-white disabled:opacity-40">
                    {importSelected.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Importar selecionados ({selectedEligibleCount})
                  </button>
                </div>
                {filteredRadar.map((item) => {
                  const permanentBlocked = item.blocked || isDomainBlocked(item.domain, blockedDomains);
                  const temporaryBlocked = isDomainBlocked(item.domain, temporaryExcluded);
                  return (
                    <div key={item.id} className="grid gap-3 border-b border-slate-100 p-4 last:border-0 lg:grid-cols-[28px_minmax(0,1fr)_220px]">
                      <div className="pt-1"><input type="checkbox" checked={selectedRadar.includes(item.id)} disabled={permanentBlocked || temporaryBlocked} onChange={(e) => selectRadarResult(item, e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-blue-600 disabled:opacity-40" aria-label={"Selecionar " + item.company} /></div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-bold text-slate-900">{item.company}</h3>{permanentBlocked && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[9px] font-bold text-rose-700">Domínio bloqueado</span>}{temporaryBlocked && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[9px] font-bold text-amber-700">Excluído nesta busca</span>}</div>
                        {item.website ? (
                          <a href={item.website} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex max-w-full items-center gap-1 break-all text-[11px] text-blue-700 hover:underline">{item.domain || item.website}<ArrowUpRight className="h-3 w-3 shrink-0" /></a>
                        ) : (
                          <p className="mt-1 text-[10px] font-medium text-slate-500">Site não informado no perfil local · importação disponível com telefone</p>
                        )}
                        <p className="mt-2 text-xs leading-5 text-slate-600">{item.contextSnippet || "Sem trecho contextual no resultado."}</p>
                        {item.sourceUrl && <p className="mt-1 break-all text-[10px] text-slate-400">Fonte: {item.sourceUrl}</p>}
                      </div>
                      <div className="space-y-2">
                        <div className="space-y-1.5">
                          <p className="text-[10px] font-semibold text-slate-500">E-mails públicos encontrados ({item.emails?.length ?? (item.email ? 1 : 0)})</p>
                          {(item.emails ?? (item.email ? [{ value: item.email, sourceUrl: item.emailSourceUrl, sourceType: "company_website" }] : [])).map((contact, index) => (
                            <div key={contact.value + index} className="rounded-lg bg-slate-50 px-2 py-1.5">
                              <p className="break-all text-[11px] font-semibold text-slate-800">{contact.value}</p>
                              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[9px] text-slate-500">
                                <span>{contact.sourceLabel || (contact.sourceType === "serper_search" ? "Busca Google / Serper" : "Site da empresa")}</span>
                                {contact.confidence !== undefined && <span>Indicador da fonte: {contact.confidence}%</span>}
                                {contact.sourceUrl && <a href={contact.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline">Ver fonte</a>}
                              </div>
                            </div>
                          ))}
                          <label className="block text-[10px] font-semibold text-slate-500">E-mail principal / correção manual
                            <input value={item.email} onChange={(e) => setRadarResults((current) => current.map((row) => row.id === item.id ? { ...row, email: e.target.value } : row))} placeholder="Preencher manualmente" className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2 text-xs text-slate-900" />
                          </label>
                        </div>
                        <div className="space-y-1.5">
                          <p className="text-[10px] font-semibold text-slate-500">Telefones públicos encontrados ({item.phones?.length ?? (item.phone ? 1 : 0)})</p>
                          {(item.phones ?? (item.phone ? [{ value: item.phone, sourceUrl: item.phoneSourceUrl, sourceType: "company_website" }] : [])).map((contact, index) => (
                            <div key={contact.value + index} className="rounded-lg bg-slate-50 px-2 py-1.5">
                              <p className="text-[11px] font-semibold text-slate-800">{contact.value}</p>
                              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[9px] text-slate-500">
                                <span>{contact.sourceLabel || (contact.sourceType === "serper_places" ? "Google Perfil da Empresa" : "Site da empresa")}</span>
                                {contact.sourceUrl && <a href={contact.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline">Ver fonte</a>}
                              </div>
                            </div>
                          ))}
                          <label className="block text-[10px] font-semibold text-slate-500">Telefone principal / correção manual
                            <input value={item.phone} onChange={(e) => setRadarResults((current) => current.map((row) => row.id === item.id ? { ...row, phone: e.target.value } : row))} className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2 text-xs text-slate-900" />
                          </label>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {!filteredRadar.length && <div className="p-6"><EmptyState title="Nenhum resultado para mostrar" detail="Faça uma pesquisa ou ajuste os filtros de domínios. Resultados ocultos por bloqueio não podem ser importados." /></div>}
                {importSelected.isError && <p className="p-3 text-xs text-rose-600">{displayError(importSelected.error)}</p>}
              </div>
              {showDomainManager && (
                <div className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/50 p-3 sm:items-center">
                  <section className="max-h-[85dvh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
                    <div className="flex items-center justify-between"><div><h3 className="text-lg font-black">Domínios bloqueados</h3><p className="text-xs text-slate-500">Bloqueios permanentes também são validados no servidor durante a importação.</p></div><button onClick={() => setShowDomainManager(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
                    <form onSubmit={(event) => { event.preventDefault(); saveBlocked.mutate(blockedForm); }} className="mt-4 grid gap-2 sm:grid-cols-[1fr_150px_1fr_auto]">
                      <input required value={blockedForm.domain} onChange={(e) => setBlockedForm({ ...blockedForm, domain: e.target.value })} placeholder="ex.: gupy.io" className="h-10 rounded-lg border border-slate-300 px-3 text-xs text-slate-900" />
                      <select value={blockedForm.category} onChange={(e) => setBlockedForm({ ...blockedForm, category: e.target.value })} className="h-10 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-700">{Object.entries(categoryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                      <input value={blockedForm.reason} onChange={(e) => setBlockedForm({ ...blockedForm, reason: e.target.value })} placeholder="Motivo (opcional)" className="h-10 rounded-lg border border-slate-300 px-3 text-xs text-slate-900" />
                      <button disabled={saveBlocked.isPending} className="h-10 rounded-lg bg-[#1769D1] px-3 text-xs font-bold text-white">Adicionar</button>
                    </form>
                    {saveBlocked.isError && <p className="mt-2 text-xs text-rose-600">{displayError(saveBlocked.error)}</p>}
                    <div className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200">
                      {(radarAdmin.data?.blocked ?? []).map((item: any) => (
                        <div key={item.id} className="flex items-center justify-between gap-3 p-3">
                          <div className="min-w-0"><p className="truncate text-xs font-bold text-slate-800">{item.domain_normalized}</p><p className="text-[10px] text-slate-500">{categoryLabels[item.category] || item.category} · {item.reason || "Sem motivo informado"}</p></div>
                          <button onClick={() => removeBlocked.mutate(item.id)} className="rounded-lg border border-slate-200 px-3 py-2 text-[10px] font-bold text-rose-700 hover:bg-rose-50">Desbloquear</button>
                        </div>
                      ))}
                      {!radarAdmin.data?.blocked?.length && <p className="p-4 text-xs text-slate-500">Nenhum domínio bloqueado.</p>}
                    </div>
                  </section>
                </div>
              )}
            </section>
          )}

          {section === "publications" && (
            <section className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
              <div className="space-y-4">
                <div><h2 className="text-xl font-black">Publicações e comunicados</h2><p className="mt-1 text-sm text-slate-500">Pesquise notícias e estudos técnicos, prepare uma edição e escolha quem deve recebê-la.</p></div>
                <section className="space-y-3 rounded-2xl border border-blue-100 bg-blue-50/50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div><h3 className="text-sm font-bold text-slate-900">Pesquisa de conteúdo técnico</h3><p className="text-[10px] text-slate-500">Serper News, Scholar e Web · uma vertical por consulta</p></div>
                    <span className="rounded-full bg-white px-2.5 py-1 text-[9px] font-bold text-blue-700">1 consulta Serper por busca</span>
                  </div>
                  <form onSubmit={searchTechnicalContent} className="grid gap-2 md:grid-cols-[minmax(0,1fr)_150px_130px_auto]">
                    <label className="text-[10px] font-semibold text-slate-600">Tema / palavra-chave
                      <input value={researchQuery} onChange={(e) => setResearchQuery(e.target.value)} minLength={3} maxLength={240} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900" placeholder="Ex.: gases refrigerantes, eficiência energética" />
                    </label>
                    <label className="text-[10px] font-semibold text-slate-600">Tipo de fonte
                      <select value={researchMode} onChange={(e) => setResearchMode(e.target.value as "news" | "scholar" | "web")} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-800">
                        <option value="news">Notícias recentes</option><option value="scholar">Artigos acadêmicos</option><option value="web">Sites e guias técnicos</option>
                      </select>
                    </label>
                    <label className="text-[10px] font-semibold text-slate-600">Período
                      <select value={researchRange} onChange={(e) => setResearchRange(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-800">
                        <option value="week">Última semana</option><option value="month">Último mês</option><option value="year">Último ano</option><option value="day">Últimas 24 horas</option>
                      </select>
                    </label>
                    <button disabled={researchBusy} className="inline-flex min-h-10 items-center justify-center gap-2 self-end rounded-lg bg-[#1769D1] px-3 text-xs font-bold text-white disabled:opacity-50">
                      {researchBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}Pesquisar
                    </button>
                  </form>
                  <p className="text-[10px] text-slate-500">Sugestão: busque por “refrigeração industrial”, “fluido refrigerante”, “eficiência energética”, “qualidade do ar interior” ou “manutenção preditiva”. A busca traz títulos, trechos e links; não copia artigos completos.</p>
                  {researchNotice && <p role="status" className="rounded-lg bg-white p-2.5 text-xs text-blue-900">{researchNotice}</p>}
                  {researchResults.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-bold text-slate-800">{researchResults.length} referência(s) encontradas</p>
                        <button type="button" onClick={prepareTechnicalDigest} disabled={!selectedResearchIds.length} className="min-h-9 rounded-lg bg-[#102B4C] px-3 text-[10px] font-bold text-white disabled:opacity-40">Preparar rascunho ({selectedResearchIds.length})</button>
                      </div>
                      {researchResults.map((item) => (
                        <article key={item.id} className="flex gap-2 rounded-xl border border-slate-200 bg-white p-3">
                          <input type="checkbox" checked={selectedResearchIds.includes(item.id)} onChange={(e) => setSelectedResearchIds((current) => e.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 text-blue-600" aria-label={"Selecionar fonte " + item.title} />
                          <div className="min-w-0">
                            <h4 className="text-xs font-bold leading-5 text-slate-900">{item.title}</h4>
                            <p className="mt-1 text-[10px] text-slate-500">{item.publisher || item.domain}{item.publishedAt ? " · " + item.publishedAt : ""}{item.authors ? " · " + item.authors : ""}</p>
                            {item.snippet && <p className="mt-1 text-[11px] leading-5 text-slate-600">{item.snippet}</p>}
                            <a href={item.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 break-all text-[10px] font-semibold text-blue-700 hover:underline">Abrir fonte original <ArrowUpRight className="h-3 w-3" /></a>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
                <form onSubmit={(event) => { event.preventDefault(); savePublication.mutate(false); }} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <label className="block text-[11px] font-semibold text-slate-600">Título<input required minLength={3} maxLength={180} value={publicationForm.title} onChange={(e) => setPublicationForm({ ...publicationForm, title: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900" /></label>
                  <label className="block text-[11px] font-semibold text-slate-600">Resumo para notificações<input maxLength={500} value={publicationForm.summary} onChange={(e) => setPublicationForm({ ...publicationForm, summary: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900" /></label>
                  <label className="block text-[11px] font-semibold text-slate-600">Conteúdo<textarea required maxLength={12000} rows={6} value={publicationForm.body} onChange={(e) => setPublicationForm({ ...publicationForm, body: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900" /></label>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="text-[11px] font-semibold text-slate-600">Texto do botão<input value={publicationForm.ctaText} onChange={(e) => setPublicationForm({ ...publicationForm, ctaText: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900" /></label>
                    <label className="text-[11px] font-semibold text-slate-600">Link do botão (HTTPS)<input value={publicationForm.ctaUrl} onChange={(e) => setPublicationForm({ ...publicationForm, ctaUrl: e.target.value })} placeholder="https://..." className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900" /></label>
                  </div>
                  <label className="block text-[11px] font-semibold text-slate-600">Público-alvo<select value={publicationForm.audience} onChange={(e) => setPublicationForm({ ...publicationForm, audience: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800"><option value="all">Toda a base de relacionamento</option><option value="subscribers">Inscritos ativos</option><option value="leads">Leads e prospects</option><option value="customers">Clientes vinculados</option><option value="specific_contact">Empresa específica</option></select></label>
                  {publicationForm.audience === "specific_contact" && (
                    <label className="block text-[11px] font-semibold text-slate-600">Contato / empresa
                      <select value={publicationForm.targetContactId} onChange={(e) => setPublicationForm({ ...publicationForm, targetContactId: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800">
                        <option value="">Selecione...</option>
                        {(leads.data ?? []).map((lead: any) => <option key={lead.id} value={lead.id}>{lead.company_name || lead.full_name}</option>)}
                      </select>
                    </label>
                  )}
                  <div className="flex flex-wrap gap-4 rounded-xl bg-slate-50 p-3">
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-700"><input type="checkbox" checked={publicationForm.sendEmail} onChange={(e) => setPublicationForm({ ...publicationForm, sendEmail: e.target.checked })} className="h-4 w-4 rounded border-slate-300" />Enviar e-mail somente a inscritos confirmados</label>
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-700"><input type="checkbox" checked={publicationForm.sendPush} onChange={(e) => setPublicationForm({ ...publicationForm, sendPush: e.target.checked })} className="h-4 w-4 rounded border-slate-300" />Enviar push a quem autorizou</label>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <button disabled={savePublication.isPending} onClick={(event) => { event.preventDefault(); savePublication.mutate(false); }} className="min-h-10 rounded-lg border border-slate-300 px-4 text-xs font-bold text-slate-700">Salvar rascunho</button>
                    <button disabled={savePublication.isPending} onClick={(event) => { event.preventDefault(); savePublication.mutate(true); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#1769D1] px-4 text-xs font-bold text-white disabled:opacity-50">{savePublication.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Megaphone className="h-4 w-4" />}Publicar agora</button>
                  </div>
                  {savePublication.isError && <p className="text-xs text-rose-600">{displayError(savePublication.error)}</p>}
                  {publishNotice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-xs text-emerald-800">{publishNotice}</p>}
                </form>
              </div>
              <aside className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="text-sm font-bold">Histórico de publicações</h3>
                <div className="mt-3 space-y-2">
                  {(publications.data ?? []).map((item: any) => (
                    <div key={item.id} className="rounded-xl border border-slate-100 p-3">
                      <div className="flex items-center justify-between gap-2"><p className="text-xs font-bold text-slate-800">{item.title}</p><span className={"rounded-full px-2 py-0.5 text-[9px] font-bold " + (item.status === "published" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500")}>{item.status === "published" ? "Publicado" : item.status}</span></div>
                      <p className="mt-1 text-[10px] text-slate-500">{item.audience} · {formatDate(item.published_at || item.created_at)}</p>
                      <p className="mt-1 text-[10px] text-slate-500">Leituras no portal: <strong className="text-slate-700">{item.portal_read_count ?? 0}/{item.notification_count ?? 0}</strong> · E-mail: {item.send_email ? "selecionado" : "não enviado"} · Push: {item.send_push ? "selecionado" : "não enviado"}</p>
                    </div>
                  ))}
                  {!publications.data?.length && <p className="text-xs text-slate-500">Nenhuma publicação cadastrada.</p>}
                </div>
              </aside>
            </section>
          )}

          {section === "notifications" && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div><h2 className="text-xl font-black">Fila de notificações</h2><p className="mt-1 text-sm text-slate-500">Acompanhe e-mail e push sem perder mensagens quando um provedor estiver indisponível.</p></div>
                <button onClick={() => retryQueue.mutate()} disabled={retryQueue.isPending} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#1769D1] px-4 text-xs font-bold text-white disabled:opacity-50"><RefreshCw className={"h-4 w-4 " + (retryQueue.isPending ? "animate-spin" : "")} />Reprocessar falhas</button>
              </div>
              <div className="grid gap-4 xl:grid-cols-2">
                <QueueTable title="E-mails / Resend" rows={queue.data?.emails ?? []} />
                <QueueTable title="Notificações push" rows={queue.data?.pushes ?? []} />
              </div>
              {retryQueue.isError && <p className="text-xs text-rose-600">{displayError(retryQueue.error)}</p>}
              {settingsNotice && <p role="status" className="rounded-lg bg-blue-50 p-3 text-xs text-blue-800">{settingsNotice}</p>}
            </section>
          )}

          {section === "settings" && (
            <section className="max-w-3xl space-y-4">
              <div><h2 className="text-xl font-black">Configurações do relacionamento</h2><p className="mt-1 text-sm text-slate-500">Controle a disponibilidade do chat e as mensagens mostradas no site.</p></div>
              <form onSubmit={(event) => { event.preventDefault(); saveSettings.mutate(); }} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <label className="flex items-center justify-between gap-4 rounded-xl bg-slate-50 p-4">
                  <span><strong className="block text-sm text-slate-900">Atendimento online</strong><small className="mt-1 block text-xs text-slate-500">Desative para informar que a equipe responderá posteriormente.</small></span>
                  <input type="checkbox" checked={settingsForm.chatOnline} onChange={(e) => setSettingsForm({ ...settingsForm, chatOnline: e.target.checked })} className="h-5 w-5 rounded border-slate-300 text-blue-600" />
                </label>
                <label className="block text-xs font-semibold text-slate-600">Mensagem de boas-vindas<textarea rows={3} maxLength={500} value={settingsForm.welcomeMessage} onChange={(e) => setSettingsForm({ ...settingsForm, welcomeMessage: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900" /></label>
                <label className="block text-xs font-semibold text-slate-600">Mensagem fora do horário<textarea rows={3} maxLength={500} value={settingsForm.offlineMessage} onChange={(e) => setSettingsForm({ ...settingsForm, offlineMessage: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900" /></label>
                <div className="flex justify-end"><button disabled={saveSettings.isPending} className="min-h-10 rounded-lg bg-[#1769D1] px-4 text-xs font-bold text-white">{saveSettings.isPending ? "Salvando..." : "Salvar configurações"}</button></div>
                {saveSettings.isError && <p className="text-xs text-rose-600">{displayError(saveSettings.error)}</p>}
                {settingsNotice && <p role="status" className="text-xs text-emerald-700">{settingsNotice}</p>}
              </form>
              <div className="rounded-2xl border border-blue-100 bg-blue-50 p-4">
                <h3 className="text-sm font-bold text-blue-950">Canais habilitados por configuração</h3>
                <p className="mt-1 text-xs leading-5 text-blue-800">Resend, busca do Radar e notificações push dependem de Secrets no Supabase. As chaves permanecem exclusivamente nas Edge Functions; nenhuma chave é carregada no navegador.</p>
              </div>
            </section>
          )}
        </main>
      </div>
      <MobileAdminNavigation active="more" currentPage="relationship" isSuperAdmin />
    </div>
  );
}

function QueueTable({ title, rows }: { title: string; rows: any[] }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 p-4"><h3 className="text-sm font-bold">{title}</h3></div>
      <div className="divide-y divide-slate-100">
        {rows.map((item) => (
          <div key={item.id} className="p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-xs font-semibold text-slate-800">{item.subject || item.event_type || "Notificação"}</p>
              <span className={"rounded-full px-2 py-0.5 text-[9px] font-bold " + (item.status === "sent" ? "bg-emerald-50 text-emerald-700" : item.status === "failed" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700")}>{item.status}</span>
            </div>
            <p className="mt-1 truncate text-[10px] text-slate-500">{item.recipient_email || "Push" } · {formatDate(item.sent_at || item.created_at)}</p>
            {item.last_error && <p className="mt-1 break-words text-[10px] text-rose-600">{item.last_error}</p>}
          </div>
        ))}
        {!rows.length && <p className="p-4 text-xs text-slate-500">Nenhum envio registrado ainda.</p>}
      </div>
    </div>
  );
}
