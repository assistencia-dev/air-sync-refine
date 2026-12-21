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
  const saveMutation = useMutation({
    mutationFn: (settings: Settings) => saveRhBenefitNotificationSettings({ data: settings }),
    onSuccess: (saved) => {
      setDraft(saved);
      queryClient.setQueryData(queryKey, saved);
    },
  });

  useEffect(() => {
    if (settingsQuery.data) setDraft(settingsQuery.data);
  }, [settingsQuery.data]);

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  return (
    <section
      aria-label="Configuração dos lembretes de Vale Passagem"
      className="mb-4 min-w-0 rounded-lg border border-[#e5e1d7] bg-white px-3 py-3 shadow-[0_2px_8px_rgba(35,48,62,.035)] sm:px-4"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#edf7f5] text-[#278e86]">
            <BellRing className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-semibold leading-[1.35] tracking-normal text-[#263b4b]">
              Lembretes de renovação
            </p>
            <p className="mt-0.5 text-[11px] leading-4 text-slate-500">
              Vale Passagem · envio automático aos administradores
            </p>
          </div>
        </div>
        <span
          className={draft.enabled
            ? "shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-semibold leading-4 text-emerald-700"
            : "shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-semibold leading-4 text-slate-600"}
        >
          {draft.enabled ? "Ativados" : "Pausados"}
        </span>
      </div>

      {settingsQuery.isError ? (
        <div role="alert" className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-900">
          Não foi possível carregar as configurações. Nenhuma alteração foi feita.
          <button
            type="button"
            onClick={() => void settingsQuery.refetch()}
            className="ml-1 font-semibold underline underline-offset-2"
          >
            Tentar novamente
          </button>
        </div>
      ) : (
        <>
          <div className="mt-3 grid min-w-0 grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
            <label className="flex min-h-10 min-w-0 items-center gap-2 rounded-md border border-[#e9e5dc] bg-[#fbfaf7] px-3 py-2 text-[11px] font-medium leading-4 text-[#34495a]">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(event) => update("enabled", event.target.checked)}
                className="h-4 w-4 shrink-0 accent-[#278e86]"
              />
              <span className="min-w-0">Emitir notificações automaticamente</span>
            </label>

            <label className="flex min-w-0 flex-col gap-1 text-[11px] font-medium leading-4 text-slate-600">
              Antecedência
              <select
                value={draft.advance_days}
                onChange={(event) => update("advance_days", Number(event.target.value) as 1 | 2)}
                className="h-10 min-w-0 rounded-md border border-[#e5e1d7] bg-white px-3 text-xs font-medium text-[#263b4b]"
              >
                <option value={2}>Até 2 dias úteis antes</option>
                <option value={1}>1 dia útil antes</option>
              </select>
            </label>

            <label className="flex min-w-0 flex-col gap-1 text-[11px] font-medium leading-4 text-slate-600">
              Frequência
              <select
                value={draft.frequency}
                onChange={(event) => update("frequency", event.target.value as Settings["frequency"])}
                className="h-10 min-w-0 rounded-md border border-[#e5e1d7] bg-white px-3 text-xs font-medium text-[#263b4b]"
              >
                <option value="daily">Todos os dias até vencer</option>
                <option value="once">Uma única vez</option>
              </select>
            </label>

            <label className="flex min-w-0 flex-col gap-1 text-[11px] font-medium leading-4 text-slate-600">
              Horário de emissão
              <span className="relative block min-w-0">
                <Clock3 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="time"
                  step={60}
                  value={draft.send_time}
                  onChange={(event) => update("send_time", event.target.value)}
                  className="h-10 w-full min-w-0 rounded-md border border-[#e5e1d7] bg-white pl-9 pr-3 text-xs font-medium text-[#263b4b]"
                />
              </span>
            </label>
          </div>

          <div className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-[#eeeae0] pt-2.5">
            <p className="min-w-0 flex-1 text-[10px] leading-4 text-slate-500">
              Horário de Brasília (America/Sao_Paulo) · a frequência diária respeita os dias úteis restantes.
            </p>
            <button
              type="button"
              onClick={() => saveMutation.mutate(draft)}
              disabled={saveMutation.isPending || settingsQuery.isLoading}
              className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md bg-[#1d3142] px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#29475d] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saveMutation.isPending ? "Salvando..." : "Salvar"}
            </button>
          </div>
          {saveMutation.isSuccess && (
            <p role="status" className="mt-2 text-[11px] font-medium leading-4 text-emerald-700">
              Configurações salvas.
            </p>
          )}
          {saveMutation.isError && (
            <p role="alert" className="mt-2 text-[11px] font-medium leading-4 text-rose-700">
              {saveMutation.error instanceof Error ? saveMutation.error.message : "Não foi possível salvar as configurações."}
            </p>
          )}
        </>
      )}
    </section>
  );
}
