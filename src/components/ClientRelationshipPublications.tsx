import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Bell, BookOpen, ExternalLink, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import {
  getMyRelationshipPublications,
  markMyRelationshipNotificationRead,
} from "@/lib/relationship-client.functions";

type Article = {
  id: string;
  title: string;
  summary: string | null;
  body: string;
  cta_text: string | null;
  cta_url: string | null;
  published_at: string | null;
  status: string;
};
type ClientNotification = {
  id: string;
  publication_id: string | null;
  title: string;
  body: string;
  cta_text: string | null;
  cta_url: string | null;
  created_at: string;
  isRead: boolean;
  publication: Article | null;
};

const queryKey = ["my-relationship-publications"];

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("pt-BR", {
    day: "2-digit", month: "long", year: "numeric",
  });
}

export function ClientRelationshipPublications() {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState("");
  const publications = useQuery({
    queryKey,
    queryFn: () => getMyRelationshipPublications() as Promise<ClientNotification[]>,
    refetchInterval: 30000,
  });
  const selected = (publications.data ?? []).find((item) => item.id === selectedId) ?? null;

  const markRead = useCallback(async (notificationId: string) => {
    await markMyRelationshipNotificationRead({ data: { notificationId } });
    queryClient.setQueryData(queryKey, (current: ClientNotification[] | undefined) =>
      (current ?? []).map((item) => item.id === notificationId ? { ...item, isRead: true } : item));
  }, [queryClient]);

  useEffect(() => {
    if (!publications.data?.length) return;
    const params = new URLSearchParams(window.location.search);
    const notificationId = params.get("relationship_notification");
    if (!notificationId) return;
    params.delete("relationship_notification");
    const suffix = params.toString();
    window.history.replaceState({}, "", window.location.pathname + (suffix ? "?" + suffix : "") + window.location.hash);
    const target = publications.data.find((item) => item.id === notificationId);
    if (!target) return;
    setSelectedId(target.id);
    if (!target.isRead) void markRead(target.id).catch(() => undefined);
  }, [publications.data, markRead]);

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <Bell className="h-5 w-5 text-blue-600" /> Notícias e comunicados da DBS
          </h2>
          <p className="mt-1 text-xs text-slate-500">Artigos e avisos publicados para sua empresa.</p>
        </div>
        <button type="button" onClick={() => void publications.refetch()} disabled={publications.isFetching}
          className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 disabled:opacity-50">
          <RefreshCw className={"h-3.5 w-3.5 " + (publications.isFetching ? "animate-spin" : "")} /> Atualizar
        </button>
      </div>

      <div className="p-4 sm:p-5">
        {selected ? (
          <article className="mx-auto max-w-3xl">
            <button type="button" onClick={() => setSelectedId("")}
              className="mb-4 inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-600 hover:bg-slate-50">
              <ArrowLeft className="h-4 w-4" /> Voltar às notícias
            </button>
            <div className="mb-4 flex items-center gap-2 text-[11px] font-semibold text-blue-700">
              <BookOpen className="h-4 w-4" /> Artigo publicado pela DBS
              <span className="text-slate-300">·</span>
              <time>{formatDate(selected.publication?.published_at || selected.created_at)}</time>
            </div>
            <h3 className="text-2xl font-bold leading-tight text-slate-950">{selected.publication?.title || selected.title}</h3>
            {(selected.publication?.summary || selected.body) && (
              <p className="mt-3 text-sm leading-6 text-slate-600">
                {selected.publication?.summary || selected.body}
              </p>
            )}
            <div className="mt-6 whitespace-pre-wrap break-words text-sm leading-7 text-slate-800">
              {selected.publication?.body || selected.body}
            </div>
            {(selected.publication?.cta_url || selected.cta_url) && (
              <a href={selected.publication?.cta_url || selected.cta_url || undefined} target="_blank" rel="noopener noreferrer"
                className="mt-7 inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-bold text-white hover:bg-blue-700">
                {selected.publication?.cta_text || selected.cta_text || "Saiba mais"} <ExternalLink className="h-4 w-4" />
              </a>
            )}
          </article>
        ) : (
          <>
            {publications.isPending && <div className="flex items-center gap-2 p-6 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Carregando comunicados...</div>}
            {publications.isError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800" role="alert">
                <p>Não foi possível carregar as notícias da DBS.</p>
                <button type="button" onClick={() => void publications.refetch()} className="mt-2 font-bold underline">Tentar novamente</button>
              </div>
            )}
            {publications.isSuccess && !publications.data.length && (
              <div className="rounded-xl border border-dashed border-slate-300 p-7 text-center">
                <Bell className="mx-auto h-7 w-7 text-slate-400" />
                <p className="mt-2 text-sm font-semibold text-slate-700">Nenhuma notícia publicada para sua conta</p>
                <p className="mt-1 text-xs text-slate-500">Quando a DBS publicar um comunicado para sua empresa, ele aparecerá aqui.</p>
              </div>
            )}
            <div className="grid gap-3 md:grid-cols-2">
              {(publications.data ?? []).map((item) => (
                <article key={item.id} className={"rounded-xl border p-4 " + (item.isRead ? "border-slate-200 bg-white" : "border-blue-200 bg-blue-50/50")}>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-bold leading-5 text-slate-900">{item.publication?.title || item.title}</h3>
                    {!item.isRead && <span className="shrink-0 rounded-full bg-blue-600 px-2 py-1 text-[10px] font-bold text-white">Nova</span>}
                  </div>
                  <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-xs leading-5 text-slate-600">
                    {item.publication?.summary || item.body}
                  </p>
                  <div className="mt-4 flex items-center justify-between gap-2">
                    <time className="text-[10px] text-slate-400">{formatDate(item.publication?.published_at || item.created_at)}</time>
                    <button type="button" onClick={() => {
                      setSelectedId(item.id);
                      if (!item.isRead) void markRead(item.id).catch(() => undefined);
                    }} className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white hover:bg-blue-700">
                      <BookOpen className="h-3.5 w-3.5" /> Ler artigo
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="flex items-center gap-2 border-t border-slate-100 px-4 py-2 text-[10px] text-slate-500">
        <ShieldCheck className="h-3.5 w-3.5" /> Conteúdo individual e restrito ao cadastro autenticado desta empresa.
      </div>
    </section>
  );
}
