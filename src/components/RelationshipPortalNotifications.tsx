import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellRing, Check, ExternalLink, X } from "lucide-react";
import { listMyRelationshipNotifications, markMyRelationshipNotificationRead } from "@/lib/relationship.functions";

function dateLabel(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("pt-BR");
}

export function RelationshipPortalNotifications() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const notifications = useQuery({
    queryKey: ["my-relationship-notifications"],
    queryFn: () => listMyRelationshipNotifications(),
    refetchInterval: 30000,
  });
  const markRead = useMutation({
    mutationFn: (deliveryId: string) => markMyRelationshipNotificationRead({ data: { deliveryId } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["my-relationship-notifications"] }),
  });
  const unread = useMemo(() => (notifications.data ?? []).filter((item: any) => item.status !== "read" && !item.read_at).length, [notifications.data]);

  return (
    <div className="fixed bottom-24 right-5 z-[85]">
      {open && <section className="mb-3 flex max-h-[min(600px,calc(100dvh-150px))] w-[min(370px,calc(100vw-28px))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_20px_70px_rgba(15,23,42,.20)]">
        <header className="flex items-center justify-between bg-[#0B2745] px-4 py-3 text-white">
          <div><strong className="text-sm">Novidades da DBS</strong><p className="text-[10px] text-white/65">Comunicados e informações</p></div>
          <button type="button" onClick={() => setOpen(false)} aria-label="Fechar novidades" className="grid h-8 w-8 place-items-center rounded-lg hover:bg-white/10"><X className="h-4 w-4"/></button>
        </header>
        <div className="overflow-y-auto">
          {notifications.isLoading && <p className="p-6 text-center text-sm text-slate-500">Carregando novidades…</p>}
          {notifications.isError && <p className="p-6 text-center text-sm text-rose-700">Não foi possível carregar as novidades.</p>}
          {(notifications.data ?? []).map((item: any) => {
            const publication = item.relationship_publications;
            const isUnread = item.status !== "read" && !item.read_at;
            return <article key={item.id} className={`border-b border-slate-100 p-4 ${isUnread ? "bg-blue-50/50" : "bg-white"}`}>
              <div className="flex items-start justify-between gap-2"><strong className="text-sm text-slate-900">{publication?.title ?? "Comunicado DBS"}</strong>{isUnread && <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[9px] font-bold text-white">Novo</span>}</div>
              <p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-slate-600">{publication?.body}</p>
              <div className="mt-3 flex items-center justify-between gap-2"><span className="text-[10px] text-slate-400">{dateLabel(publication?.published_at ?? item.sent_at)}</span>
                <div className="flex items-center gap-2">
                  {isUnread && <button type="button" disabled={markRead.isPending} onClick={() => markRead.mutate(item.id)} className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[10px] font-bold text-slate-600"><Check className="h-3 w-3"/> Marcar lido</button>}
                  {publication?.cta_url && <a href={publication.cta_url} target="_blank" rel="noopener noreferrer" onClick={() => { if (isUnread) markRead.mutate(item.id); }} className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-blue-600 px-2 text-[10px] font-bold text-white">{publication.cta_text || "Saiba mais"}<ExternalLink className="h-3 w-3"/></a>}
                </div>
              </div>
            </article>;
          })}
          {!notifications.isLoading && !notifications.isError && (notifications.data?.length ?? 0) === 0 && <div className="p-8 text-center"><Bell className="mx-auto h-8 w-8 text-slate-300"/><p className="mt-2 text-sm font-semibold text-slate-700">Nenhuma novidade por enquanto</p><p className="mt-1 text-xs text-slate-500">A DBS poderá compartilhar comunicados por aqui.</p></div>}
        </div>
      </section>}
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label="Abrir novidades da DBS" className="relative ml-auto grid h-12 w-12 place-items-center rounded-full border border-slate-200 bg-white text-[#1769D1] shadow-lg hover:bg-blue-50">
        {unread > 0 ? <BellRing className="h-5 w-5"/> : <Bell className="h-5 w-5"/>}
        {unread > 0 && <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">{unread > 9 ? "9+" : unread}</span>}
      </button>
    </div>
  );
}
