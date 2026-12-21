import { useEffect, useMemo, useState } from "react";
import { Bell, BellRing, Check, X } from "lucide-react";
import { getMyProfile } from "@/lib/admin-profile.functions";
import { supabase } from "@/integrations/supabase/client";

type Profile = {
  id: string;
  username?: string | null;
  full_name?: string | null;
  role_key: string;
};

type Toast = {
  id: string;
  title: string;
  message: string;
  tone: "blue" | "green";
  persistentId?: string;
};

const statusLabels: Record<string, string> = {
  aberto: "Aberto",
  atribuido: "Atribuído",
  em_rota: "Em rota",
  em_atendimento: "Em atendimento",
  aguardando_peca: "Aguardando peça",
  concluido: "Concluído",
  cancelado: "Cancelado",
};

function notifyNative(title: string, body: string) {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission === "granted")
    new Notification(title, { body, icon: "/favicon.ico" });
}

export function TicketNotificationListener() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [permission, setPermission] = useState<NotificationPermission>("default");

  const isAdmin = useMemo(
    () => profile?.role_key === "SUPER_ADMIN" || profile?.role_key === "ADMIN_OPERACIONAL",
    [profile],
  );

  useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window)
      setPermission(Notification.permission);
    let mounted = true;
    getMyProfile()
      .then((value) => {
        if (mounted) setProfile(value as Profile);
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!profile || !isAdmin) return;
    let active = true;
    void (async () => {
      const { data, error } = await (supabase as any)
        .from("rh_benefit_notifications")
        .select("id, title, body, created_at")
        .eq("recipient_user_id", profile.id)
        .is("read_at", null)
        .order("created_at", { ascending: false })
        .limit(3);
      if (!active || error || !data?.length) return;
      setToasts((current) => {
        const existing = new Set(current.map((item) => item.persistentId));
        const restored = data
          .filter((row: any) => !existing.has(String(row.id)))
          .map((row: any) => ({
            id: `rh-benefit:${row.id}`,
            persistentId: String(row.id),
            title: String(row.title ?? "Alerta do RH"),
            message: String(row.body ?? "Há um Vale Passagem próximo do vencimento."),
            tone: "blue" as const,
          }));
        return [...restored, ...current].slice(0, 5);
      });
    })();
    return () => {
      active = false;
    };
  }, [profile, isAdmin]);

  useEffect(() => {
    if (!profile) return;
    const channel = supabase
      .channel(`ticket-notifications-${profile.id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "tickets" },
        (payload) => {
          if (!isAdmin || profile.username !== "DBSASSISTENCIA123") return;
          const ticket = payload.new as {
            id: string;
            protocol_number?: string;
            occurrence_type?: string;
            description?: string;
          };
          const title = "Novo chamado recebido";
          const message = `${ticket.protocol_number ?? "Novo protocolo"} · ${ticket.occurrence_type ?? "Ocorrência"}`;
          notifyNative(title, message);
          setToasts((current) =>
            [{ id: `${ticket.id}-new`, title, message, tone: "blue" as const }, ...current].slice(0, 3),
          );
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "tickets" },
        (payload) => {
          if (isAdmin) return;
          const oldTicket = payload.old as { created_by_user_id?: string; status?: string };
          const ticket = payload.new as {
            id: string;
            created_by_user_id?: string;
            status?: string;
            protocol_number?: string;
          };
          if (ticket.created_by_user_id !== profile.id || ticket.status === oldTicket.status)
            return;
          const status = statusLabels[ticket.status ?? ""] ?? ticket.status ?? "Atualizado";
          const title = "Atualização do seu chamado";
          const message = `${ticket.protocol_number ?? "Seu chamado"} agora está: ${status}.`;
          notifyNative(title, message);
          setToasts((current) =>
            [
              { id: `${ticket.id}-${ticket.status}`, title, message, tone: "green" as const },
              ...current,
            ].slice(0, 3),
          );
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "rh_benefit_notifications",
          filter: `recipient_user_id=eq.${profile.id}`,
        },
        (payload) => {
          if (!isAdmin) return;
          const notification = payload.new as {
            id: string;
            title?: string;
            body?: string;
          };
          const toast: Toast = {
            id: `rh-benefit:${notification.id}`,
            persistentId: notification.id,
            title: notification.title ?? "Alerta do RH",
            message: notification.body ?? "Há um Vale Passagem próximo do vencimento.",
            tone: "blue",
          };
          notifyNative(toast.title, toast.message);
          setToasts((current) => [
            toast,
            ...current.filter((item) => item.persistentId !== toast.persistentId),
          ].slice(0, 5));
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [profile, isAdmin]);

  async function enableNotifications() {
    if (!("Notification" in window)) return;
    const next = await Notification.requestPermission();
    setPermission(next);
    if (next === "granted") {
      notifyNative("Notificações ativadas", "Você receberá alertas importantes do sistema e do RH.");
      setToasts((current) => current.filter((item) => item.id !== "permission"));
    }
  }

  useEffect(() => {
    if (permission !== "default" || !profile) return;
    setToasts((current) =>
      current.some((item) => item.id === "permission")
        ? current
        : [
            {
              id: "permission",
              title: "Ative os avisos do sistema",
              message:
                "Receba novos chamados, mudanças de status e alertas de renovação do Vale Passagem.",
              tone: "blue",
            },
            ...current,
          ],
    );
  }, [permission, profile]);

  async function dismissToast(toast: Toast) {
    setToasts((current) => current.filter((item) => item.id !== toast.id));
    if (!toast.persistentId || !profile) return;
    const { error } = await (supabase as any)
      .from("rh_benefit_notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("id", toast.persistentId)
      .eq("recipient_user_id", profile.id)
      .is("read_at", null);
    if (error) console.warn("Não foi possível marcar o alerta do RH como lido:", error.message);
  }

  if (!profile || toasts.length === 0) return null;
  return (
    <div
      className="fixed bottom-5 right-5 z-[100] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-3"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div key={toast.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xl">
          <div className="flex items-start gap-3">
            <div
              className={`mt-0.5 rounded-lg p-2 ${toast.tone === "green" ? "bg-emerald-50 text-emerald-600" : "bg-sky-50 text-sky-600"}`}
            >
              {toast.id === "permission" ? (
                <Bell className="h-4 w-4" />
              ) : (
                <BellRing className="h-4 w-4" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-slate-900">{toast.title}</p>
              <p className="mt-1 text-xs leading-5 text-slate-600">{toast.message}</p>
              {toast.id === "permission" && (
                <button
                  onClick={enableNotifications}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-sky-700"
                >
                  <Check className="h-3.5 w-3.5" /> Ativar agora
                </button>
              )}
            </div>
            <button
              aria-label="Fechar aviso"
              onClick={() => void dismissToast(toast)}
              className="text-slate-400 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
