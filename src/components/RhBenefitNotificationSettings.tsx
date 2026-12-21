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
    <section className="mb-5 rounded-xl border border-[#dfdbd0] bg-white/90 p-4 shadow-[0_10px_22px_rgba(35,48,62,.03)] sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#e5f6f4] text-[#278e86]">
            <BellRing className="h-5 w-5" />
          </span>
          <div>
            <p className="font-mono text-[9px] font-bold uppercase tracking-[.14em] text-[#268c84]">Automação do RH</p>
            <h3 className="mt-1 text-base font-black text-[#1d3142]">Alertas de renovação do Vale Passagem</h3>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-slate-500">
              Avisa os administradores antes do fim da cobertura, usando os dias úteis do calendário do Rio.
            </p>
          </div>
        </div>
        <span className={draft.enabled ? "rounded-full bg-emerald-50 px-3 py-1.5 text-[10px] font-bold text-emerald-700" : "rounded-full bg-slate-100 px-3 py-1.5 text-[10px] font-bold text-slate-500"}>
          {draft.enabled ? "Alertas ativados" : "Alertas pausados"}
        </span>
      </div>

      {settingsQuery.isError ? (
        <div role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-xs leading-5 text-amber-900">
          Não foi possível carregar as configurações dos alertas. Nenhuma configuração foi alterada.
          <button type="button" onClick={() => void settingsQuery.refetch()} className="ml-2 font-bold underline">
            Tentar novamente
          </button>
        </div>
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <label className="flex min-h-11 items-center gap-2 rounded-lg border border-[#e5e1d7] bg-[#fbfaf6] px-3 py-2 text-xs font-semibold text-[#34495a]">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(event) => update("enabled", event.target.checked)}
                className="h-4 w-4 accent-[#278e86]"
              />
              Emitir notificações automaticamente
            </label>

            <label className="flex flex-col gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
              Antecedência
              <select
                value={draft.advance_days}
                onChange={(event) => update("advance_days", Number(event.target.value) as 1 | 2)}
                className="h-11 rounded-lg border border-[#e5e1d7] bg-white px-3 text-xs font-semibold normal-case tracking-normal text-[#263b4b]"
              >
                <option value={2}>Até 2 dias úteis antes</option>
                <option value={1}>1 dia útil antes</option>
              </select>
            </label>

            <label className="flex flex-col gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
              Frequência
              <select
                value={draft.frequency}
                onChange={(event) => update("frequency", event.target.value as Settings["frequency"])}
                className="h-11 rounded-lg border border-[#e5e1d7] bg-white px-3 text-xs font-semibold normal-case tracking-normal text-[#263b4b]"
              >
                <option value="daily">Todos os dias até vencer</option>
                <option value="once">Uma única vez</option>
              </select>
            </label>

            <label className="flex flex-col gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
              Horário de emissão
              <span className="relative">
                <Clock3 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="time"
                  step={60}
                  value={draft.send_time}
                  onChange={(event) => update("send_time", event.target.value)}
                  className="h-11 w-full rounded-lg border border-[#e5e1d7] bg-white pl-9 pr-3 text-xs font-semibold text-[#263b4b]"
                />
              </span>
            </label>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#eeeae0] pt-3">
            <p className="text-[10px] leading-5 text-slate-400">
              Fuso horário: America/Sao_Paulo. A frequência diária emite um aviso a cada dia útil restante dentro da antecedência escolhida.
            </p>
            <button
              type="button"
              onClick={() => saveMutation.mutate(draft)}
              disabled={saveMutation.isPending || settingsQuery.isLoading}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#1d3142] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#29475d] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {saveMutation.isPending ? "Salvando..." : "Salvar alertas"}
            </button>
          </div>
          {saveMutation.isSuccess && (
            <p role="status" className="mt-2 text-xs font-semibold text-emerald-700">
              Configurações salvas.
            </p>
          )}
          {saveMutation.isError && (
            <p role="alert" className="mt-2 text-xs font-semibold text-rose-700">
              {saveMutation.error instanceof Error ? saveMutation.error.message : "Não foi possível salvar as configurações."}
            </p>
          )}
        </>
      )}
    </section>
  );
}
