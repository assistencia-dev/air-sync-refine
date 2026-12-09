import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, MessageCircle, RefreshCw, Send, ShieldCheck } from "lucide-react";
import {
  getMyRelationshipSupportThreads,
  getMyRelationshipTicketMessages,
  sendMyRelationshipTicketMessage,
} from "@/lib/relationship-client.functions";

export function ClientRelationshipChat() {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState("");
  const [draft, setDraft] = useState("");
  const threads = useQuery({
    queryKey: ["my-relationship-support-threads"],
    queryFn: () => getMyRelationshipSupportThreads(),
    refetchInterval: 15000,
  });
  const selected = (threads.data ?? []).find((thread: any) => thread.id === selectedId)
    ?? (threads.data ?? [])[0];
  const messages = useQuery({
    queryKey: ["my-relationship-ticket-messages", selected?.id],
    queryFn: () => getMyRelationshipTicketMessages({ data: { conversationId: selected.id } }),
    enabled: Boolean(selected?.id),
    refetchInterval: 8000,
  });
  useEffect(() => {
    if (!selectedId && selected?.id) setSelectedId(selected.id);
    if (selectedId && !(threads.data ?? []).some((thread: any) => thread.id === selectedId)) {
      setSelectedId(selected?.id ?? "");
    }
  }, [selectedId, selected?.id, threads.data]);

  const send = useMutation({
    mutationFn: (input: { conversationId: string; body: string }) => sendMyRelationshipTicketMessage({ data: input }),
    onSuccess: async () => {
      setDraft("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["my-relationship-ticket-messages", selected?.id] }),
        queryClient.invalidateQueries({ queryKey: ["my-relationship-support-threads"] }),
      ]);
    },
  });

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <MessageCircle className="h-5 w-5 text-blue-600" /> Fale com a DBS
          </h2>
          <p className="mt-1 text-xs text-slate-500">Conversa direta com a equipe, vinculada ao protocolo do seu chamado.</p>
        </div>
        <button type="button" onClick={() => void threads.refetch()} disabled={threads.isFetching}
          className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 disabled:opacity-50">
          <RefreshCw className={"h-3.5 w-3.5 " + (threads.isFetching ? "animate-spin" : "")} /> Atualizar
        </button>
      </div>

      <div className="grid min-h-[360px] lg:grid-cols-[280px_minmax(0,1fr)]">
        <div className="border-b border-slate-200 lg:border-b-0 lg:border-r">
          <div className="border-b border-slate-100 px-4 py-3">
            <p className="text-xs font-bold text-slate-700">Seus atendimentos</p>
            <p className="mt-0.5 text-[10px] text-slate-400">{threads.data?.length ?? 0} protocolo(s)</p>
          </div>
          <div className="max-h-[360px] overflow-y-auto">
            {threads.isPending && <p className="p-4 text-xs text-slate-500">Carregando seus chamados...</p>}
            {threads.isError && (
              <div className="p-4">
                <p role="alert" className="text-xs text-rose-700">Não foi possível preparar o canal de atendimento.</p>
                <button type="button" onClick={() => void threads.refetch()} className="mt-2 text-xs font-bold text-blue-700">Tentar novamente</button>
              </div>
            )}
            {(threads.data ?? []).map((thread: any) => (
              <button key={thread.id} type="button" onClick={() => setSelectedId(thread.id)}
                className={"block w-full border-b border-slate-100 px-4 py-3 text-left transition " +
                  ((selected?.id === thread.id) ? "bg-blue-50" : "hover:bg-slate-50")}>
                <span className="block text-xs font-bold text-slate-900">Protocolo {thread.protocolNumber}</span>
                <span className="mt-1 block truncate text-[11px] text-slate-500">{thread.occurrenceType}</span>
                <span className="mt-1 block truncate text-[10px] text-slate-400">
                  {thread.latestMessage?.body ?? "Inicie uma conversa com a DBS"}
                </span>
              </button>
            ))}
            {!threads.isPending && !threads.isError && !threads.data?.length && (
              <p className="p-5 text-center text-xs leading-5 text-slate-500">Quando você abrir um chamado, poderá conversar com a DBS por aqui.</p>
            )}
          </div>
        </div>

        <div className="flex min-h-[360px] min-w-0 flex-col">
          {selected ? (
            <>
              <div className="border-b border-slate-100 px-4 py-3">
                <p className="text-sm font-bold text-slate-900">Protocolo {selected.protocolNumber}</p>
                <p className="mt-1 text-[11px] text-slate-500">{selected.occurrenceType} · Status do chamado: {selected.ticketStatus}</p>
              </div>
              <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50 p-4" aria-live="polite">
                {messages.isPending && <p className="text-xs text-slate-500">Carregando conversa...</p>}
                {messages.isError && (
                  <p role="alert" className="rounded-lg bg-rose-50 p-3 text-xs text-rose-700">Não foi possível carregar a conversa deste protocolo.</p>
                )}
                {(messages.data ?? []).map((item: any) => (
                  <div key={item.id} className={"max-w-[88%] rounded-xl px-3 py-2.5 text-sm " +
                    (item.sender_type === "client" ? "ml-auto bg-blue-600 text-white" : "mr-auto border border-slate-200 bg-white text-slate-800")}>
                    <p className="mb-1 text-[10px] font-bold opacity-70">{item.sender_type === "client" ? "Você" : "DBS Air"}</p>
                    <p className="whitespace-pre-wrap break-words">{item.body}</p>
                    <p className="mt-1 text-right text-[9px] opacity-60">{new Date(item.created_at).toLocaleString("pt-BR")}</p>
                  </div>
                ))}
                {messages.isSuccess && !messages.data?.length && (
                  <p className="rounded-lg border border-dashed border-slate-300 bg-white p-5 text-center text-xs text-slate-500">Envie uma mensagem para falar com a equipe DBS sobre este protocolo.</p>
                )}
              </div>
              <form onSubmit={(event) => {
                event.preventDefault();
                if (selected && draft.trim()) send.mutate({ conversationId: selected.id, body: draft });
              }} className="flex items-end gap-2 border-t border-slate-200 bg-white p-3">
                <textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={2} maxLength={12000}
                  placeholder="Escreva uma mensagem para a DBS..." className="min-h-11 min-w-0 flex-1 resize-y rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
                <button type="submit" disabled={send.isPending || !draft.trim()}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-blue-600 text-white disabled:opacity-50" aria-label="Enviar mensagem">
                  {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </button>
              </form>
              {send.isError && <p role="alert" className="px-4 pb-3 text-xs text-rose-700">{send.error instanceof Error ? send.error.message : "Não foi possível enviar a mensagem."}</p>}
            </>
          ) : (
            <div className="grid flex-1 place-items-center p-6 text-center">
              <div className="max-w-sm">
                <ShieldCheck className="mx-auto h-8 w-8 text-blue-600" />
                <p className="mt-2 text-sm font-semibold text-slate-800">Seu canal direto com a DBS</p>
                <p className="mt-1 text-xs leading-5 text-slate-500">Selecione um protocolo para acompanhar as mensagens ou abra um novo chamado.</p>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2 border-t border-slate-100 px-4 py-2 text-[10px] text-slate-500">
        <ShieldCheck className="h-3.5 w-3.5" /> A conversa é privada e acessível apenas ao usuário autenticado e à equipe autorizada da DBS.
      </div>
    </section>
  );
}
