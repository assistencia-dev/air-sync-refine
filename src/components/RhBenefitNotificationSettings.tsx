import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Clock3, Save } from "lucide-react";
import {
  getRhBenefitNotificationSettings,
  saveRhBenefitNotificationSettings,
  type RhBenefitNotificationSettings as Settings,
} from "@/lib/rh.functions";

const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  advance_days: 2,
  frequency: "daily",
  send_time: "09:00",
};

export function RhBenefitNotificationSettings() {
  const queryClient = useQueryClient();
  const queryKey = ["rh-benefit-notification-settings", "passagem"];
  const settingsQuery = useQuery({
    queryKey,
    queryFn: () => getRhBenefitNotificationSettings(),
    staleTime: 60_000,
  });
  const [draft, setDraft] = useState<Settings>(DEFAULT_SETTINGS);
  const [expanded, setExpanded] = useState(false);
  const saveMutation = useMutation({
    mutationFn: (settings: Settings) => saveRhBenefitNotificationSettings({ data: settings }),
    onSuccess: (saved) => {
      setDraft(saved);
      queryClient.setQueryData(queryKey, saved);
      setExpanded(false);
    },
  });

  useEffect(() => {
    if (settingsQuery.data) setDraft(settingsQuery.data);
  }, [settingsQuery.data]);

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    saveMutation.reset();
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const summary = [
    draft.enabled ? "Ativo" : "Pausado",
    draft.advance_days === 1 ? "1 dia útil antes" : "2 dias úteis antes",
    draft.frequency === "daily" ? "diariamente" : "uma vez",
    draft.send_time,
  ].join(" · ");

  return (
    <section
      aria-label="Configuração dos lembretes de Vale Passagem"
      className="mb-3 min-w-0 border-b border-[#e8e5dc] py-2"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#edf7f5] text-[#278e86]">
            <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold leading-4 text-[#34495a]">
              Lembretes de renovação
            </p>
            <p className="mt-0.5 truncate text-[10px] leading-4 text-slate-500">
              {settingsQuery.isLoading ? "Carregando configuração..." : summary}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {saveMutation.isSuccess && !expanded && (
            <span role="status" className="text-[10px] font-medium text-emerald-700">
              Salvo
            </span>
          )}
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls="rh-vt-notification-settings"
            onClick={() => {
              saveMutation.reset();
              setExpanded((current) => !current);
            }}
            className="inline-flex min-h-8 items-center rounded-md px-2.5 text-[11px] font-semibold text-[#526675] transition hover:bg-[#eef1f2] hover:text-[#263b4b]"
          >
            {expanded ? "Fechar" : "Configurar"}
          </button>
        </div>
      </div>

      {settingsQuery.isError && (
        <p role="alert" className="mt-2 text-[11px] leading-4 text-amber-800">
          Não foi possível carregar as configurações. Nenhuma alteração foi feita.{" "}
          <button
            type="button"
            onClick={() => void settingsQuery.refetch()}
            className="font-semibold underline underline-offset-2"
          >
            Tentar novamente
          </button>
        </p>
      )}

      {expanded && !settingsQuery.isError && (
        <div
          id="rh-vt-notification-settings"
          className="mt-2 min-w-0 border-l-2 border-[#dce8e5] py-1 pl-3"
        >
          <div className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
            <label className="flex min-h-9 min-w-0 items-center gap-2 text-[11px] font-medium leading-4 text-[#465966]">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(event) => update("enabled", event.target.checked)}
                className="h-4 w-4 shrink-0 accent-[#278e86]"
              />
              <span className="min-w-0">Emitir notificações automaticamente</span>
            </label>

            <label className="flex min-w-0 flex-col gap-1 text-[10px] font-semibold leading-4 text-slate-600">
              Antecedência
              <select
                value={draft.advance_days}
                onChange={(event) => update("advance_days", Number(event.target.value) as 1 | 2)}
                className="h-9 min-w-0 rounded-md border border-[#e5e1d7] bg-white px-2.5 text-xs font-medium text-[#263b4b] outline-none transition focus:border-[#9abdb6] focus:ring-2 focus:ring-[#dcebe7]"
              >
                <option value={2}>Até 2 dias úteis antes</option>
                <option value={1}>1 dia útil antes</option>
              </select>
            </label>

            <label className="flex min-w-0 flex-col gap-1 text-[10px] font-semibold leading-4 text-slate-600">
              Frequência
              <select
                value={draft.frequency}
                onChange={(event) => update("frequency", event.target.value as Settings["frequency"])}
                className="h-9 min-w-0 rounded-md border border-[#e5e1d7] bg-white px-2.5 text-xs font-medium text-[#263b4b] outline-none transition focus:border-[#9abdb6] focus:ring-2 focus:ring-[#dcebe7]"
              >
                <option value="daily">Todos os dias até vencer</option>
                <option value="once">Uma única vez</option>
              </select>
            </label>

            <label className="flex min-w-0 flex-col gap-1 text-[10px] font-semibold leading-4 text-slate-600">
              Horário de emissão
              <span className="relative block min-w-0">
                <Clock3 className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="time"
                  step={60}
                  value={draft.send_time}
                  onChange={(event) => update("send_time", event.target.value)}
                  className="h-9 w-full min-w-0 rounded-md border border-[#e5e1d7] bg-white pl-8 pr-2.5 text-xs font-medium text-[#263b4b] outline-none transition focus:border-[#9abdb6] focus:ring-2 focus:ring-[#dcebe7]"
                />
              </span>
            </label>
          </div>

          <div className="mt-2.5 flex min-w-0 flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 flex-1 text-[10px] leading-4 text-slate-500">
              Horário de Brasília (America/Sao_Paulo) · frequência diária respeita os dias úteis restantes.
            </p>
            <button
              type="button"
              onClick={() => saveMutation.mutate(draft)}
              disabled={saveMutation.isPending || settingsQuery.isLoading}
              className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-md bg-[#1d3142] px-3 py-1.5 text-[10px] font-semibold text-white transition hover:bg-[#29475d] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save className="h-3 w-3" />
              {saveMutation.isPending ? "Salvando..." : "Salvar"}
            </button>
          </div>

          {saveMutation.isError && (
            <p role="alert" className="mt-2 text-[11px] font-medium leading-4 text-rose-700">
              {saveMutation.error instanceof Error ? saveMutation.error.message : "Não foi possível salvar as configurações."}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
