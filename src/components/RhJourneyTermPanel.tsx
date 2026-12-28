import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileDown, RefreshCw } from "lucide-react";
import { listRhJourneyTermCampaign, signRhJourneyTermForCompany } from "@/lib/rh.journey-term.functions";
import { RhSignaturePad } from "@/components/RhSignaturePad";

const dateTime = (value?: string | null) => value ? new Date(value).toLocaleString("pt-BR") : "—";

export function RhJourneyTermPanel() {
  const qc = useQueryClient();
  const campaign = useQuery({ queryKey: ["rh-journey-term-campaign"], queryFn: () => listRhJourneyTermCampaign(), refetchInterval: 30000 });
  const [name, setName] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  if (campaign.isLoading) return <section className="rounded-xl border bg-white p-5 text-sm text-slate-500">Carregando campanha...</section>;
  if (campaign.isError) return <section role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{campaign.error instanceof Error ? campaign.error.message : "Falha ao carregar a campanha."}</section>;
  const data: any = campaign.data;
  const acks = data.acknowledgements ?? [];
  const totals = data.totals;
  const signed = Boolean(data.campaign.company_signed_at);
  const signCompany = async () => {
    setError(""); setSuccess("");
    if (!name.trim() || !signature) { setError("Informe o nome e a assinatura do representante do RH."); return; }
    setBusy(true);
    try {
      await signRhJourneyTermForCompany({ data: { signature_name: name.trim(), signature_data: signature } });
      setSuccess("Assinatura da empresa registrada. O termo foi liberado para os colaboradores.");
      setSignature(null);
      await qc.invalidateQueries({ queryKey: ["rh-journey-term-campaign"] });
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return <div className="space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-[10px] font-black uppercase tracking-wider text-sky-700">Documento coletivo</p><h2 className="mt-1 text-xl font-black text-slate-900">Termo de jornada - escala 5x2</h2><p className="mt-1 max-w-3xl text-xs leading-5 text-slate-500">O RH assina uma vez como representante da empresa. Cada colaborador assina no próprio painel. O PDF individual só é liberado depois das duas assinaturas.</p></div>
      <button type="button" onClick={() => void campaign.refetch()} className="inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-xs font-bold"><RefreshCw className="h-3.5 w-3.5"/> Atualizar</button>
    </header>
    <p role="note" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">O termo recebido informa início da escala em 16/12/2026. Como essa data já passou, confirme com o RH/DP se ela deve ser mantida antes de assinar e liberar o documento.</p>
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Stat label="Colaboradores ativos" value={totals.employees}/>
      <Stat label="Assinados" value={totals.signed}/>
      <Stat label="Pendentes" value={totals.pending}/>
      <Stat label="Sem acesso ao painel" value={totals.withoutPortalAccess}/>
    </section>
    {!signed ? <section className="space-y-3 rounded-2xl border border-sky-200 bg-white p-4">
      <div><h3 className="text-sm font-black text-slate-900">Assinatura do representante da empresa</h3><p className="mt-1 text-xs text-slate-500">Esta assinatura será aplicada aos termos individuais da campanha e ficará bloqueada depois do primeiro aceite.</p></div>
      <label className="block text-[11px] font-bold text-slate-600">Nome do representante do RH<input value={name} onChange={e => setName(e.target.value)} maxLength={120} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm" placeholder="Nome completo"/></label>
      <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs font-bold text-slate-800">{data.campaign.company_name}</p><p className="text-[11px] text-slate-500">CNPJ {data.campaign.company_cnpj}</p></div>
      <RhSignaturePad label="Assinatura do representante da empresa" description="Assine uma única vez para liberar o termo." onChange={setSignature} disabled={busy}/>
      <button type="button" disabled={busy || !name.trim() || !signature} onClick={signCompany} className="min-h-11 rounded-xl bg-sky-700 px-4 text-xs font-black text-white disabled:opacity-50">{busy ? "Registrando..." : "Assinar e liberar para todos"}</button>
    </section> : <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4"><p className="text-[10px] font-black uppercase text-emerald-700">Empresa assinada e liberada</p><p className="mt-1 text-sm font-bold text-slate-900">{data.campaign.company_signature_name}</p><p className="text-[10px] text-slate-500">{dateTime(data.campaign.company_signed_at)}</p><img src={data.campaign.company_signature_data} alt="Assinatura do representante" className="mt-2 h-12 max-w-[180px] object-contain object-left"/></section>}
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-xs text-rose-800">{error}</p>}
    {success && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-xs text-emerald-800">{success}</p>}
    {totals.withoutPortalAccess > 0 && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">{totals.withoutPortalAccess} colaborador(es) ainda não têm acesso ativo vinculado ao painel. Permanecem na lista até o RH vincular o login individual.</p>}
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"><h3 className="text-sm font-black text-slate-900">Acompanhamento individual</h3><span className="text-[10px] text-slate-500">{totals.pdfReady} PDF(s) prontos</span></div>
      <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left">
        <thead className="bg-slate-50 text-[9px] font-black uppercase text-slate-500"><tr><th className="px-4 py-3">Colaborador</th><th className="px-3 py-3">Acesso</th><th className="px-3 py-3">Assinatura</th><th className="px-4 py-3 text-right">PDF</th></tr></thead>
        <tbody className="divide-y divide-slate-100">{acks.map((row: any) => <tr key={row.id}>
          <td className="px-4 py-3"><p className="text-xs font-bold text-slate-800">{row.employee_name_snapshot}</p><p className="text-[10px] text-slate-400">{row.unit || "Unidade não informada"}</p></td>
          <td className="px-3 py-3"><span className={"rounded-full px-2 py-1 text-[9px] font-bold " + (row.has_portal_access ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700")}>{row.has_portal_access ? "Habilitado" : "Sem acesso"}</span></td>
          <td className="px-3 py-3 text-[10px] font-bold">{row.status === "assinado" ? <span className="text-emerald-700">Assinado · {dateTime(row.employee_signed_at)}</span> : <span className="text-amber-700">Aguardando</span>}</td>
          <td className="px-4 py-3 text-right">{row.final_pdf_url ? <a href={row.final_pdf_url} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-emerald-50 px-3 text-[10px] font-black text-emerald-800"><FileDown className="h-3.5 w-3.5"/> Baixar PDF</a> : <span className="text-[10px] text-slate-400">{row.status === "assinado" ? "PDF não finalizado" : "Após 2 assinaturas"}</span>}</td>
        </tr>)}</tbody>
      </table></div>
      <p className="border-t border-slate-100 px-4 py-3 text-[10px] text-slate-500">A lista é criada a partir do cadastro central ativo. Não é necessário anexar ou informar um PDF em cada ficha de funcionário.</p>
    </section>
  </div>;
}

function Stat({ label, value }: { label: string; value: number }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-[10px] font-black uppercase tracking-wide text-slate-400">{label}</p><p className="mt-1 text-2xl font-black tabular-nums text-slate-900">{value}</p></div>;
}
