import { useState } from "react";
import { getMyRhJourneyTerm, saveMyRhJourneyTermPdf, signMyRhJourneyTerm } from "@/lib/rh.journey-term.functions";
import { buildJourneyTermPdfDataUrl } from "@/lib/rh.journey-term.pdf";
import { RhSignaturePad } from "@/components/RhSignaturePad";
import { BrandLogo } from "@/components/BrandLogo";
import { useQuery } from "@tanstack/react-query";

type Props = { compact?: boolean };

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error ?? "Não foi possível concluir a operação.");

export function EmployeeJourneyTermCard({ compact = false }: Props) {
  const query = useQuery({
    queryKey: ["my-rh-journey-term"],
    queryFn: () => getMyRhJourneyTerm(),
    retry: 1,
    refetchInterval: 60_000,
  });
  const [expanded, setExpanded] = useState(!compact);
  const [signatureData, setSignatureData] = useState<string | null>(null);
  const [cpf, setCpf] = useState("");
  const [confirmationChecked, setConfirmationChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);

  const data: any = query.data;
  if (!query.isLoading && (!data?.eligible || query.isError)) return null;
  if (query.isLoading || !data?.eligible) return null;

  const available = data.available === true;
  const signed = data.acknowledgement?.status === "assinado";
  const existingPdf = pdfUrl || data.acknowledgement?.pdf_url || null;
  const campaign = data.campaign;
  const employee = data.employee;

  const buildAndSavePdf = async (employeeSignature: string, employeeSignedAt: string, employeeCpf: string, companySignature?: string, companySignerName?: string, companySignedAt?: string) => {
    const companySignatureData = companySignature || campaign.company_signature_data;
    const companySignatureName = companySignerName || campaign.company_signature_name;
    const companySignedTime = companySignedAt || campaign.company_signed_at;
    if (!companySignatureData || !companySignatureName || !companySignedTime) {
      throw new Error("A assinatura do representante da empresa não está disponível.");
    }
    const pdfDataUrl = await buildJourneyTermPdfDataUrl({
      companyName: campaign.company_name,
      companyCnpj: campaign.company_cnpj,
      companySignerName: companySignatureName,
      companySignatureData,
      companySignedAt: companySignedTime,
      employeeName: employee.full_name,
      employeeCpf,
      employeeSignatureData: employeeSignature,
      employeeSignedAt,
      effectiveDate: campaign.effective_date,
    });
    const saved = await saveMyRhJourneyTermPdf({ data: { pdf_data_url: pdfDataUrl } });
    setPdfUrl(saved.pdf_url || null);
    await query.refetch();
  };

  const handleSign = async () => {
    setError("");
    setSuccess("");
    if (!signatureData) {
      setError("Faça sua assinatura no campo indicado.");
      return;
    }
    if (!confirmationChecked) {
      setError("Marque a confirmação de leitura antes de assinar.");
      return;
    }
    if (employee.cpf_required && !cpf.trim()) {
      setError("Informe seu CPF para completar o documento.");
      return;
    }
    setBusy(true);
    try {
      const result = await signMyRhJourneyTerm({
        data: {
          signature_data: signatureData,
          confirmation_checked: true,
          cpf: employee.cpf_required ? cpf : null,
        },
      });
      const employeeSignature = result.employee_signature_data || signatureData;
      const employeeSignedAt = result.employee_signed_at || new Date().toISOString();
      const employeeCpf = result.employee_cpf || employee.cpf || cpf;
      await buildAndSavePdf(
        employeeSignature,
        employeeSignedAt,
        employeeCpf,
        result.company_signature_data,
        result.company_signature_name,
        result.company_signed_at,
      );
      setSuccess("Assinatura registrada. O PDF final com as duas assinaturas está pronto.");
      setSignatureData(null);
      setConfirmationChecked(false);
    } catch (e) {
      setError(errorText(e));
      await query.refetch();
    } finally {
      setBusy(false);
    }
  };

  const handleGeneratePdf = async () => {
    setError("");
    setSuccess("");
    const acknowledgement = data.acknowledgement;
    if (!acknowledgement?.employee_signature_data || !acknowledgement?.employee_signed_at || !employee.cpf) {
      setError("Não foi possível localizar os dados das duas assinaturas. Atualize a tela e tente novamente.");
      return;
    }
    setBusy(true);
    try {
      await buildAndSavePdf(
        acknowledgement.employee_signature_data,
        acknowledgement.employee_signed_at,
        employee.cpf,
      );
      setSuccess("PDF final gerado e guardado no RH.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  // Após o aceite, o formulário e o termo deixam de aparecer. Se o upload do PDF falhar,
  // mostramos somente uma ação de recuperação, sem permitir novo preenchimento/assinatura.
  if (signed && existingPdf) return null;
  if (signed) {
    return (
      <div className={compact ? "fixed bottom-3 right-3 z-[60] w-[min(470px,calc(100vw-24px))]" : "w-full"}>
        <section className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-3">
            <BrandLogo imageClassName="h-9 w-auto max-w-[132px] object-contain" frameClassName="shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-wide text-emerald-700">DBS Air · aceite registrado</p>
              <h2 className="mt-1 text-sm font-black text-slate-900">Você já assinou este termo</h2>
            </div>
          </div>
          <p className="mt-3 text-xs leading-5 text-slate-600">Sua assinatura foi gravada. Não é necessário preencher nem assinar novamente. Estamos apenas finalizando o PDF individual.</p>
          <button type="button" onClick={handleGeneratePdf} disabled={busy}
            className="mt-3 min-h-10 rounded-xl bg-slate-900 px-4 text-xs font-black text-white disabled:opacity-50">
            {busy ? "Finalizando PDF..." : "Finalizar PDF"}
          </button>
          {error && <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-[11px] font-semibold text-rose-800">{error}</p>}
        </section>
      </div>
    );
  }

  const compactLabel = !available
    ? "Termo 5x2"
    : signed
      ? (existingPdf ? "Termo assinado · PDF disponível" : "Termo assinado · finalizar PDF")
      : "Termo 5x2 · assinatura pendente";

  return (
    <div className={compact ? "fixed bottom-3 right-3 z-[60] w-[min(470px,calc(100vw-24px))]" : "w-full"}>
      {compact && !expanded ? (
        <button type="button" onClick={() => setExpanded(true)}
          className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl border border-sky-200 bg-white px-4 py-3 text-left shadow-xl transition hover:border-sky-300 hover:bg-sky-50">
          <span className="min-w-0"><span className="block text-xs font-black text-slate-900">Documento do RH</span><span className="mt-0.5 block truncate text-[10px] font-semibold text-slate-500">{compactLabel}</span></span>
          <span className="shrink-0 rounded-full bg-sky-100 px-2.5 py-1 text-[10px] font-black text-sky-800">Abrir</span>
        </button>
      ) : (
        <section className={"overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm " + (compact ? "max-h-[min(82dvh,760px)] overflow-y-auto shadow-2xl" : "")}>
          <header className="flex items-start justify-between gap-3 border-b border-slate-100 bg-slate-50/80 px-4 py-4 sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <BrandLogo imageClassName="h-10 w-auto max-w-[138px] object-contain" frameClassName="shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-[.15em] text-sky-700">DBS Air · Documento do RH</p>
                <h2 className="mt-1 text-base font-black text-slate-900">Termo de jornada - escala 5x2</h2>
                <p className="mt-1 text-[11px] leading-5 text-slate-500">A empresa já assinou. Revise o termo e registre sua ciência.</p>
              </div>
            </div>
            {compact && <button type="button" onClick={() => setExpanded(false)} className="min-h-9 shrink-0 rounded-lg border border-slate-200 bg-white px-3 text-[10px] font-bold text-slate-600">Recolher</button>}
          </header>

          <div className="space-y-4 p-4 sm:p-5">
            {!available ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">O RH ainda não assinou e liberou este termo. Ele aparecerá aqui assim que estiver disponível.</div>
            ) : (
              <>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                  <div className="flex items-center justify-between gap-2"><span className="text-[10px] font-black uppercase tracking-wide text-emerald-800">Representante da empresa</span><span className="rounded-full bg-white px-2 py-1 text-[9px] font-black text-emerald-700">Assinado</span></div>
                  <p className="mt-1 text-xs font-bold text-slate-800">{campaign.company_signature_name}</p>
                  <p className="text-[10px] text-slate-500">DBS AIR REFRIGERACAO LTDA · CNPJ {campaign.company_cnpj}</p>
                  <img src={campaign.company_signature_data} alt="Assinatura do representante da empresa" className="mt-2 h-12 max-w-[190px] object-contain object-left" />
                </div>

                <details className="group rounded-xl border border-slate-200 bg-white" open>
                  <summary className="cursor-pointer list-none px-3 py-3 text-xs font-black text-slate-800">Ler o termo completo <span className="float-right text-slate-400 group-open:rotate-180">⌄</span></summary>
                  <div className="space-y-3 border-t border-slate-100 px-3 py-3 text-[11px] leading-5 text-slate-600">
                    <p><strong className="text-slate-800">DBS AIR REFRIGERACAO LTDA - CNPJ {campaign.company_cnpj}</strong> informa que, em razão da reorganização da jornada de trabalho e das necessidades operacionais, será adotada a escala 5x2, com vigência a partir de 16/12/2026, com possibilidade de convocação eventual para trabalho aos sábados, conforme as condições deste termo.</p>
                    <div><strong className="text-slate-800">1. Do horário fixo de trabalho</strong><p>De segunda a sexta-feira: das 08h30 às 17h54, com 1 (uma) hora de intervalo para refeição e descanso.</p><p>Sábados e domingos: dias destinados ao descanso semanal, ressalvada a possibilidade de convocação eventual para trabalho aos sábados, nos termos deste documento.</p></div>
                    <div><strong className="text-slate-800">2. Do trabalho eventual aos sábados</strong><p>Em situações excepcionais, de acordo com as necessidades operacionais da empresa, o empregado poderá ser convocado para trabalhar aos sábados, das 08h30 às 12h30.</p><p>A empresa comunicará previamente ao empregado a necessidade de comparecimento, informando os dias em que haverá convocação.</p><p>As horas trabalhadas aos sábados serão remuneradas como horas extraordinárias, com o adicional legal ou convencional aplicável, ou compensadas mediante acordo válido, observadas as disposições legais e a convenção coletiva da categoria.</p></div>
                    <div><strong className="text-slate-800">3. Da alternância dos horários</strong><p>A eventual alternância dos horários de trabalho ocorrerá conforme as necessidades dos serviços e mediante comunicação prévia ao empregado, respeitando-se a jornada contratual, o limite semanal de 42 (quarenta e duas) horas, os intervalos e períodos de descanso previstos na legislação trabalhista, bem como as disposições da convenção coletiva aplicável.</p></div>
                    <div><strong className="text-slate-800">4. Das disposições finais</strong><p>O presente termo tem por finalidade formalizar a ciência do empregado quanto à organização da jornada de trabalho e à possibilidade de convocação eventual para trabalho aos sábados, não representando autorização para alterações contratuais prejudiciais ao empregado ou para o descumprimento da legislação trabalhista.</p></div>
                    <p>Por estarem cientes e de acordo com as condições aqui estabelecidas, as partes assinam o presente termo.</p>
                  </div>
                </details>

                {signed ? (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                    <div className="flex items-center gap-2 text-emerald-800"><span className="text-sm">✓</span><strong className="text-xs">Sua assinatura já está registrada</strong></div>
                    <p className="mt-1 text-[10px] text-slate-600">Registrada em {new Date(data.acknowledgement.employee_signed_at).toLocaleString("pt-BR")}. O PDF só é liberado após as duas assinaturas.</p>
                    {existingPdf ? (
                      <a href={existingPdf} target="_blank" rel="noreferrer" className="mt-3 inline-flex min-h-10 items-center justify-center rounded-lg bg-emerald-700 px-4 text-xs font-black text-white hover:bg-emerald-800">Abrir / baixar PDF assinado</a>
                    ) : (
                      <button type="button" onClick={handleGeneratePdf} disabled={busy} className="mt-3 min-h-10 rounded-lg bg-emerald-700 px-4 text-xs font-black text-white disabled:opacity-50">{busy ? "Gerando PDF..." : "Gerar PDF final"}</button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="rounded-xl border border-sky-100 bg-sky-50/70 p-3">
                      <p className="text-xs font-black text-slate-800">Seus dados</p>
                      <p className="mt-1 text-xs text-slate-700">{employee.full_name}</p>
                      {employee.cpf_required ? (
                        <label className="mt-3 block text-[10px] font-bold text-slate-600">CPF (necessário para preencher o termo)
                          <input value={cpf} onChange={event => setCpf(event.target.value)} inputMode="numeric" autoComplete="off" placeholder="000.000.000-00" className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100" />
                        </label>
                      ) : <p className="mt-1 text-[10px] text-slate-500">CPF: {employee.cpf}</p>}
                    </div>
                    <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-slate-200 p-3 text-[11px] leading-5 text-slate-600">
                      <input type="checkbox" checked={confirmationChecked} onChange={event => setConfirmationChecked(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-sky-700" />
                      <span>Li o termo completo e estou ciente das condições de jornada descritas neste documento.</span>
                    </label>
                    <RhSignaturePad label="Assinatura do colaborador" description="A assinatura será vinculada ao seu cadastro individual." onChange={setSignatureData} disabled={busy} />
                    <button type="button" onClick={handleSign} disabled={busy || !signatureData || !confirmationChecked}
                      className="min-h-11 w-full rounded-xl bg-sky-700 px-4 py-3 text-xs font-black text-white shadow-sm transition hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50">
                      {busy ? "Registrando assinatura e preparando PDF..." : "Assinar e finalizar meu termo"}
                    </button>
                  </div>
                )}
              </>
            )}
            {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-[11px] font-semibold text-rose-800">{error}</p>}
            {success && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-[11px] font-semibold text-emerald-800">{success}</p>}
          </div>
        </section>
      )}
    </div>
  );
}
