import { useMemo, useState } from "react";
import { openRhPrint } from "@/lib/rh.exports";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, CheckCircle2, Clock3, MapPin, ShieldCheck, UserCheck, UserX, AlertTriangle, BriefcaseBusiness, ChevronRight, ClipboardCheck, Filter, History, Save, Search, XCircle, FileDown, FileSpreadsheet } from "lucide-react";
import { getMyProfile } from "@/lib/admin-profile.functions";
import { capturePontoPosition, hasPontoCoordinates, summarizePontoGpsReview, pontoGeolocationErrorMessage, pontoGoogleMapsEmbedUrl, pontoGoogleMapsUrl } from "@/lib/ponto-geo";
import { getMyPonto, listRhPontoEmployees, listRhPontoRecords, listRhPontoDayManagement, registerMyPonto, setRhPontoAccess, setRhPontoDayManagement, type RhPontoDayStatus } from "@/lib/ponto.functions";
import { DbsFleetAdminPanel } from "@/components/DbsFleetWorkspace";

const labels: Record<string, string> = { entrada: "Entrada", almoco_saida: "Saída almoço", almoco_retorno: "Retorno almoço", saida: "Saída" };
const localDateISO = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};
const nextType = (records: any[], workDate = localDateISO()) => {
  const done = records.filter(r => r.work_date === workDate).map(r => r.punch_type);
  return (["entrada", "almoco_saida", "almoco_retorno", "saida"] as const).find(t => !done.includes(t)) ?? null;
};

export function RhPontoWorkspace() {
  const profile = useQuery({ queryKey: ["me"], queryFn: () => getMyProfile() });
  const isRh = profile.data?.role_key === "SUPER_ADMIN" || profile.data?.role_key === "ADMIN_OPERACIONAL" || ["DBS123", "DBSASSISTENCIA123"].includes(profile.data?.username ?? "");
  return isRh ? <PontoRh /> : <PontoColaborador />;
}

export function RhPontoEmployeePortal() {
  return <PontoColaborador />;
}


function PontoRh() {
  const qc = useQueryClient();
  const [reportDate, setReportDate] = useState(localDateISO().slice(0, 7));
  const [selectedDay, setSelectedDay] = useState(localDateISO());
  const [employeeFilter, setEmployeeFilter] = useState("todos");
  const [statusFilter, setStatusFilter] = useState("todos");
  const [gpsFilter, setGpsFilter] = useState<"todos" | "pendente" | "fora_raio" | "validado">("todos");
  const [search, setSearch] = useState("");
  const [dayEmployee, setDayEmployee] = useState<any>(null);
  const [selectedMapPunch, setSelectedMapPunch] = useState<any>(null);
  const [occurrenceStatus, setOccurrenceStatus] = useState<RhPontoDayStatus>("PRESENCA");
  const [occurrenceNote, setOccurrenceNote] = useState("");
  const [view, setView] = useState<"gestao" | "acessos" | "fleet">("gestao");
  const [selected, setSelected] = useState<any>(null);
  const [identifier, setIdentifier] = useState("");
  const [radius, setRadius] = useState("150");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [entrada, setEntrada] = useState("");
  const [saida, setSaida] = useState("");
  const [almocoIni, setAlmocoIni] = useState("");
  const [almocoFim, setAlmocoFim] = useState("");
  const [baseGpsBusy, setBaseGpsBusy] = useState(false);
  const [baseGpsError, setBaseGpsError] = useState("");

  const reportStart = reportDate + "-01";
  const reportEnd = reportDate + "-" + String(new Date(Number(reportDate.slice(0,4)), Number(reportDate.slice(5,7)), 0).getDate()).padStart(2, "0");
  const employees = useQuery({ queryKey: ["rh-ponto-employees"], queryFn: () => listRhPontoEmployees(), refetchInterval: 30_000 });
  const report = useQuery({ queryKey: ["rh-ponto-report", reportStart, reportEnd], queryFn: () => listRhPontoRecords({ data: { start_date: reportStart, end_date: reportEnd } }), refetchInterval: 30_000 });
  const management = useQuery({ queryKey: ["rh-ponto-day-management", reportStart, reportEnd], queryFn: () => listRhPontoDayManagement({ data: { start_date: reportStart, end_date: reportEnd } }), refetchInterval: 30_000 });
  const failedQueries = [employees, report, management].filter(query => query.isError);
  const loadingQueries = [employees, report, management].some(query => query.isPending);
  const dataIncomplete = loadingQueries || failedQueries.length > 0;
  const refreshPontoData = () => Promise.all([employees.refetch(), report.refetch(), management.refetch()]);

  const dayRecords = useMemo(() => (report.data ?? []).filter((r:any) => r.work_date === selectedDay), [report.data, selectedDay]);
  const latest = useMemo(() => {
    const map = new Map<string, any>();
    for (const row of (management.data ?? []) as any[]) {
      if (row.details?.work_date) map.set(row.employee_id + "|" + row.details.work_date, row);
    }
    return map;
  }, [management.data]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (employees.data ?? []).filter((e:any) => employeeFilter === "todos" || e.id === employeeFilter)
      .filter((e:any) => !q || e.full_name.toLowerCase().includes(q) || String(e.unit ?? "").toLowerCase().includes(q))
      .map((e:any) => {
        const records = dayRecords.filter((r:any) => r.employee_id === e.id);
        const s = records[0]?.day_summary ?? { worked_minutes:0, late_minutes:0, early_leave_minutes:0, overtime_minutes:0, missing_punches:["entrada","almoco_saida","almoco_retorno","saida"] };
        const saved = latest.get(e.id + "|" + selectedDay);
        const status = saved?.details?.status ?? (records.length === 0 ? "SEM_MARCACAO" : s.late_minutes ? "ATRASO" : s.early_leave_minutes ? "SAIDA_ANTECIPADA" : s.missing_punches?.length ? "PONTO_INCOMPLETO" : "PRESENCA");
        const gpsReview = summarizePontoGpsReview(records);
        return {
          employee:e, records, summary:s, status, note:saved?.details?.note ?? null,
          gpsCount: gpsReview.gpsCount,
          gpsPending: gpsReview.pending,
          gpsOutsideRadius: gpsReview.outsideRadius,
          gpsValidated: gpsReview.validated,
        };
      })
      .filter((r:any) => statusFilter === "todos" || r.status === statusFilter)
      .filter((r:any) => gpsFilter === "todos"
        || (gpsFilter === "pendente" && r.gpsPending)
        || (gpsFilter === "fora_raio" && r.gpsOutsideRadius)
        || (gpsFilter === "validado" && r.gpsValidated));
  }, [employees.data, dayRecords, employeeFilter, search, latest, selectedDay, statusFilter, gpsFilter]);

  const stats = {
    total: rows.length,
    presence: rows.filter((r:any)=>r.status==="PRESENCA").length,
    attention: rows.filter((r:any)=>["ATRASO","SAIDA_ANTECIPADA"].includes(r.status)).length,
    absence: rows.filter((r:any)=>r.status==="FALTA").length,
    pending: rows.filter((r:any)=>r.status==="SEM_MARCACAO").length,
    justified: rows.filter((r:any)=>["FALTA_JUSTIFICADA","ATESTADO","FOLGA","FERIAS","COMPENSACAO","HOME_OFFICE","ABONO"].includes(r.status)).length,
    gpsPending: rows.filter((r:any)=>r.gpsPending).length,
    gpsOutsideRadius: rows.filter((r:any)=>r.gpsOutsideRadius).length,
  };
  const activeQuickFilters = Number(Boolean(search.trim())) + Number(employeeFilter !== "todos") + Number(statusFilter !== "todos") + Number(gpsFilter !== "todos");

  const statusLabel:Record<string,string> = { PRESENCA:"Presença", ATRASO:"Atraso", SAIDA_ANTECIPADA:"Saída antecipada", FALTA:"Falta", FALTA_JUSTIFICADA:"Falta justificada", SEM_MARCACAO:"Sem marcação", PONTO_INCOMPLETO:"Ponto incompleto", ATESTADO:"Atestado", FOLGA:"Folga", FERIAS:"Férias", COMPENSACAO:"Compensação", HOME_OFFICE:"Home office", ABONO:"Abono" };
  const statusClass:Record<string,string> = {
    PRESENCA:"bg-emerald-50 text-emerald-700 border-emerald-100", ATRASO:"bg-amber-50 text-amber-700 border-amber-100",
    SAIDA_ANTECIPADA:"bg-orange-50 text-orange-700 border-orange-100", FALTA:"bg-red-50 text-red-700 border-red-100",
    FALTA_JUSTIFICADA:"bg-sky-50 text-sky-700 border-sky-100", ATESTADO:"bg-violet-50 text-violet-700 border-violet-100",
    FOLGA:"bg-slate-100 text-slate-700 border-slate-200", SEM_MARCACAO:"bg-slate-100 text-slate-500 border-slate-200", PONTO_INCOMPLETO:"bg-rose-50 text-rose-700 border-rose-100", FERIAS:"bg-indigo-50 text-indigo-700 border-indigo-100",
    COMPENSACAO:"bg-cyan-50 text-cyan-700 border-cyan-100", HOME_OFFICE:"bg-teal-50 text-teal-700 border-teal-100", ABONO:"bg-blue-50 text-blue-700 border-blue-100"
  };
  const fmt = (m:number|null|undefined) => m == null ? "—" : Math.floor(m/60) + "h " + String(m%60).padStart(2,"0") + "m";
  const punchTime = (r:any) => r ? new Date(r.punched_at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}) : "—";

  const accessMutation = useMutation({
    mutationFn: (enabled:boolean) => setRhPontoAccess({ data:{ employee_id:selected.id, enabled, portal_identifier:identifier, radius_m:Number(radius), base_lat:lat?Number(lat):null, base_lng:lng?Number(lng):null, entrada_prevista:entrada||null, saida_prevista:saida||null, almoco_inicio_previsto:almocoIni||null, almoco_fim_previsto:almocoFim||null } }),
    onSuccess:()=>{ qc.invalidateQueries({queryKey:["rh-ponto-employees"]}); setSelected(null); }
  });
  const occurrence = useMutation({
    mutationFn:()=>setRhPontoDayManagement({data:{employee_id:dayEmployee.employee.id,work_date:selectedDay,status:occurrenceStatus,note:occurrenceNote}}),
    onSuccess:()=>{ qc.invalidateQueries({queryKey:["rh-ponto-day-management"]}); setDayEmployee(null); setOccurrenceNote(""); }
  });
  const monthlySummary = useMemo(() => {
    const byEmployee = new Map<string, any>();
    for (const e of (employees.data ?? []) as any[]) {
      byEmployee.set(e.id, { employee: e, days: 0, worked: 0, expected: 0, overtime: 0, late: 0, early: 0, adjustments: 0, incomplete: 0, absences: 0, attestados: 0, justified: 0 });
    }
    // `listRhPontoRecords` intentionally returns one row per batida. Agrupe
    // por funcionário/dia antes de somar, evitando contar quatro vezes o
    // mesmo dia no painel e nos relatórios.
    const days = new Map<string, any>();
    for (const r of (report.data ?? []) as any[]) {
      const key = `${r.employee_id}|${r.work_date}`;
      if (!days.has(key)) days.set(key, r);
    }
    for (const r of days.values()) {
      const item = byEmployee.get(r.employee_id);
      if (!item) continue;
      const s = r.day_summary ?? {};
      item.days += 1;
      item.worked += Number(s.adjusted_worked_minutes ?? s.worked_minutes ?? 0);
      item.expected += Number(s.expected_minutes || 0);
      item.overtime += Number(s.overtime_minutes || 0);
      item.late += Number(s.late_minutes || 0);
      item.early += Number(s.early_leave_minutes || 0);
      item.adjustments += Number(s.adjustment_minutes || 0);
      if (s.missing_punches?.length) item.incomplete += 1;
    }
    for (const row of (management.data ?? []) as any[]) {
      const d = row.details ?? {};
      const item = byEmployee.get(row.employee_id);
      if (!item || !d.work_date || !String(d.work_date).startsWith(reportDate)) continue;
      if (d.status === "FALTA") item.absences += 1;
      if (d.status === "ATESTADO") item.attestados += 1;
      if (["FALTA_JUSTIFICADA","FOLGA","FERIAS","COMPENSACAO","HOME_OFFICE","ABONO"].includes(d.status)) item.justified += 1;
    }
    return [...byEmployee.values()].sort((a,b)=>a.employee.full_name.localeCompare(b.employee.full_name,"pt-BR"));
  }, [employees.data, report.data, management.data, reportDate]);

  const timeText = (value:number) => String(Math.floor(Math.abs(Number(value||0))/60)).padStart(2,"0")+":"+String(Math.abs(Number(value||0))%60).padStart(2,"0");
  const exportMonthlyCsv = () => {
    const rows = [["Funcionário","Unidade","Horas previstas","Horas trabalhadas (corrigidas)","Ajustes aprovados","Horas extras","Atrasos","Saídas antecipadas","Faltas","Atestados","Ponto incompleto","Outras ocorrências"]];
    for (const item of monthlySummary) rows.push([item.employee.full_name,item.employee.unit,timeText(item.expected),timeText(item.worked),timeText(item.adjustments),timeText(item.overtime),timeText(item.late),timeText(item.early),String(item.absences),String(item.attestados),String(item.incomplete),String(item.justified)]);
    const csv = rows.map(row=>row.map(v=>"\"" + String(v??"").replace(/"/g,'""') + "\"").join(";")).join("\n");
    const blob=new Blob(["\uFEFF"+csv],{type:"text/csv;charset=utf-8"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="espelho_rh_"+reportDate+".csv";a.click();URL.revokeObjectURL(url);
  };

  const openEmployeeReport = (employeeId: string, mode: "folha" | "resumo") => {
    const item = monthlySummary.find((r:any) => r.employee.id === employeeId);
    if (!item) return;
    const monthLabel = new Date(reportDate + "-15T12:00:00").toLocaleDateString("pt-BR",{month:"long",year:"numeric"});
    const moneyTime = (m:number) => Math.floor(Math.abs(m)/60) + "h " + String(Math.abs(m)%60).padStart(2,"0") + "m";
    const esc = (v:any) => String(v ?? "").replace(/[&<>"']/g, (m:string) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'} as any)[m]);
    const employeeRows = (report.data ?? []).filter((x:any) => x.employee_id === employeeId && String(x.work_date).startsWith(reportDate));
    const employeeDays = new Map<string, any[]>();
    for (const row of employeeRows) {
      const group = employeeDays.get(String(row.work_date)) ?? [];
      group.push(row);
      employeeDays.set(String(row.work_date), group);
    }
    const managementRows = (management.data ?? []).filter((x:any) => x.employee_id === employeeId && String(x.details?.work_date ?? "").startsWith(reportDate));
    const managementMap = new Map(managementRows.map((x:any)=>[x.details.work_date,x.details]));
    const detailed = [...employeeDays.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([workDate, records]) => {
      const first = records[0] ?? {};
      const s=first.day_summary??{};
      const punches=records.sort((a:any,b:any)=>String(a.punched_at).localeCompare(String(b.punched_at))).map((p:any)=>labels[p.punch_type]+": "+new Date(p.punched_at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})).join(" · ");
      const occ=managementMap.get(workDate)?.status;
      const adjustment = Number(s.adjustment_minutes || 0);
      return `<tr><td>${esc(new Date(workDate+"T12:00:00").toLocaleDateString("pt-BR"))}</td><td>${esc(punches||"Sem marcações")}</td><td>${moneyTime(Number(s.expected_minutes||0))}</td><td>${moneyTime(Number(s.adjusted_worked_minutes ?? s.worked_minutes ?? 0))}</td><td>${adjustment ? moneyTime(adjustment) : "—"}</td><td>${moneyTime(Number(s.overtime_minutes||0))}</td><td>${moneyTime(Number(s.late_minutes||0))}</td><td>${esc(occ || (s.missing_punches?.length ? "Ponto incompleto" : "Presença"))}</td></tr>`;
    }).join("");
    const title = mode === "folha" ? "Espelho individual de ponto" : "Resumo gerencial individual de ponto";
    const body = mode === "folha" ? `
      <div class="cards"><div><span>Horas previstas</span><b>${moneyTime(item.expected)}</b></div><div><span>Horas trabalhadas</span><b>${moneyTime(item.worked)}</b></div><div><span>Horas extras</span><b>${moneyTime(item.overtime)}</b></div><div><span>Atrasos</span><b>${moneyTime(item.late)}</b></div></div>
      <table><thead><tr><th>Data</th><th>Marcações</th><th>Previsto</th><th>Trabalhado corrigido</th><th>Ajuste</th><th>Extra</th><th>Atraso</th><th>Situação</th></tr></thead><tbody>${detailed || '<tr><td colspan="8">Nenhum registro de ponto no período.</td></tr>'}</tbody></table>`
      : `
      <div class="cards"><div><span>Dias com ponto</span><b>${item.days}</b></div><div><span>Faltas</span><b>${item.absences}</b></div><div><span>Atestados</span><b>${item.attestados}</b></div><div><span>Atrasos</span><b>${moneyTime(item.late)}</b></div><div><span>Horas extras</span><b>${moneyTime(item.overtime)}</b></div><div><span>Saídas antecipadas</span><b>${moneyTime(item.early)}</b></div><div><span>Ponto incompleto</span><b>${item.incomplete}</b></div><div><span>Outras ocorrências</span><b>${item.justified}</b></div></div>
      <table><thead><tr><th>Indicador</th><th>Resultado</th></tr></thead><tbody>
      <tr><td>Colaborador</td><td>${esc(item.employee.full_name)}</td></tr><tr><td>Unidade</td><td>${esc(item.employee.unit||"Sem unidade")}</td></tr><tr><td>Competência</td><td>${esc(monthLabel)}</td></tr><tr><td>Horas previstas</td><td>${moneyTime(item.expected)}</td></tr><tr><td>Horas trabalhadas</td><td>${moneyTime(item.worked)}</td></tr><tr><td>Faltas</td><td>${item.absences}</td></tr><tr><td>Atestados</td><td>${item.attestados}</td></tr><tr><td>Atrasos</td><td>${moneyTime(item.late)}</td></tr><tr><td>Horas extras</td><td>${moneyTime(item.overtime)}</td></tr><tr><td>Saídas antecipadas</td><td>${moneyTime(item.early)}</td></tr><tr><td>Ponto incompleto</td><td>${item.incomplete}</td></tr><tr><td>Outras ocorrências justificadas</td><td>${item.justified}</td></tr>
      </tbody></table>`;
    openRhPrint(title, item.employee.full_name + " · " + monthLabel, body);
  };

  const openMonthlyReport = () => {
    const monthLabel = new Date(reportDate + "-15T12:00:00").toLocaleDateString("pt-BR",{month:"long",year:"numeric"});
    const moneyTime = (m:number) => Math.floor(m/60) + "h " + String(Math.abs(m)%60).padStart(2,"0") + "m";
    const totalWorked = monthlySummary.reduce((a,r)=>a+r.worked,0);
    const totalExpected = monthlySummary.reduce((a,r)=>a+r.expected,0);
    const totalExtra = monthlySummary.reduce((a,r)=>a+r.overtime,0);
    const totalLate = monthlySummary.reduce((a,r)=>a+r.late,0);
    const totalAdjustments = monthlySummary.reduce((a,r)=>a+r.adjustments,0);
    const rowsHtml = monthlySummary.map(r => `<tr><td><strong>${r.employee.full_name}</strong><br><small>${r.employee.unit||"Sem unidade"}</small></td><td>${r.days}</td><td>${moneyTime(r.expected)}</td><td>${moneyTime(r.worked)}</td><td>${r.adjustments ? moneyTime(r.adjustments) : "—"}</td><td>${moneyTime(r.overtime)}</td><td>${moneyTime(r.late)}</td><td>${r.early ? moneyTime(r.early) : "—"}</td><td>${r.absences}</td><td>${r.justified}</td><td>${r.incomplete}</td></tr>`).join("");
    const body = `
      <div class="kpis">
        <div class="kpi"><span>Horas previstas</span><b>${moneyTime(totalExpected)}</b></div>
        <div class="kpi"><span>Horas trabalhadas</span><b>${moneyTime(totalWorked)}</b></div>
        <div class="kpi"><span>Horas extras</span><b>${moneyTime(totalExtra)}</b></div>
        <div class="kpi"><span>Atrasos</span><b>${moneyTime(totalLate)}</b></div>
        <div class="kpi"><span>Ajustes aprovados</span><b>${moneyTime(totalAdjustments)}</b></div>
      </div>
      <table><thead><tr><th>Colaborador</th><th>Dias</th><th>Previsto</th><th>Trabalhado corrigido</th><th>Ajuste</th><th>Extra</th><th>Atraso</th><th>Saída ant.</th><th>Faltas</th><th>Justif.</th><th>Incompleto</th></tr></thead>
      <tbody>${rowsHtml}</tbody></table>`;
    openRhPrint("Relatório Gerencial de Folha de Ponto", monthLabel, body);
  };

  const active=(employees.data??[]).filter((e:any)=>e.ponto_access_enabled).length;
  const openAccess=(e:any)=>{setSelected(e);setIdentifier(e.portal_user?.username??e.portal_user?.email??"");setRadius(String(e.ponto_raio_m??150));setLat(e.ponto_base_lat?String(e.ponto_base_lat):"");setLng(e.ponto_base_lng?String(e.ponto_base_lng):"");setEntrada(e.ponto_entrada_prevista??"");setSaida(e.ponto_saida_prevista??"");setAlmocoIni(e.ponto_almoco_inicio_previsto??"");setAlmocoFim(e.ponto_almoco_fim_previsto??"");};
  const openDay=(r:any)=>{setDayEmployee(r);setOccurrenceStatus(r.status as RhPontoDayStatus);setOccurrenceNote(r.note??"");setSelectedMapPunch(r.records.find((record:any)=>hasPontoCoordinates(record))??null);};
  const captureBaseGps = async () => {
    setBaseGpsBusy(true);
    setBaseGpsError("");
    try {
      if (!window.isSecureContext || !navigator.geolocation) {
        throw new Error("Abra o RH em HTTPS e permita a localização do navegador para capturar a coordenada da unidade.");
      }
      const position = await capturePontoPosition(navigator.geolocation, {
        targetAccuracyMeters: 50,
        maxAccuracyMeters: 100,
        timeoutMs: 12_000,
        settleMs: 1_000,
      });
      setLat(position.coords.latitude.toFixed(7));
      setLng(position.coords.longitude.toFixed(7));
    } catch (error) {
      setBaseGpsError(error instanceof Error ? error.message : pontoGeolocationErrorMessage(error));
    } finally {
      setBaseGpsBusy(false);
    }
  };

  return <div className="space-y-5">
    {loadingQueries && <section role="status" className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900"><p className="font-black">Carregando os dados da jornada...</p><p className="mt-1">Os indicadores e listas serão apresentados após a conclusão das consultas.</p></section>}
    {failedQueries.length > 0 && <section role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
      <p className="font-black">A conferência do ponto não foi totalmente carregada.</p>
      <p className="mt-1">{failedQueries[0].error instanceof Error ? failedQueries[0].error.message : "Falha ao consultar dados do RH."}</p>
      <button type="button" onClick={() => void refreshPontoData()} className="mt-3 min-h-10 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-black">Tentar novamente</button>
    </section>}
    <header className="rounded-3xl bg-slate-950 p-6 text-white shadow-sm">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div><p className="text-[10px] font-black uppercase tracking-[.22em] text-sky-300">RH · gestão de jornada</p><h2 className="mt-2 text-3xl font-black">Folha de Ponto</h2><p className="mt-1 max-w-2xl text-sm text-slate-400">Acompanhe cada dia, identifique desvios e registre a ocorrência sem apagar a marcação original.</p></div>
        <div className="flex flex-wrap items-center gap-2"><div className="flex flex-wrap gap-2"><button onClick={openMonthlyReport} disabled={dataIncomplete} className="inline-flex items-center gap-2 rounded-xl bg-sky-400 px-4 py-2 text-xs font-black text-slate-950 disabled:cursor-not-allowed disabled:opacity-50"><ClipboardCheck className="h-4 w-4"/>Relatório mensal</button><button onClick={exportMonthlyCsv} disabled={dataIncomplete} className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-black text-white disabled:cursor-not-allowed disabled:opacity-50"><FileSpreadsheet className="h-4 w-4"/>CSV do período</button></div>{employeeFilter !== "todos" && <><button onClick={()=>openEmployeeReport(employeeFilter,"folha")} className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-black text-white"><FileDown className="h-4 w-4"/>Espelho PDF</button><button onClick={()=>openEmployeeReport(employeeFilter,"resumo")} className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-black text-white"><FileSpreadsheet className="h-4 w-4"/>Resumo</button></>}</div><div className="flex rounded-xl bg-white/10 p-1"><button onClick={()=>setView("gestao")} className={"rounded-lg px-4 py-2 text-xs font-black "+(view==="gestao"?"bg-white text-slate-900":"text-white/70")}>Gestão diária</button><button onClick={()=>setView("acessos")} className={"rounded-lg px-4 py-2 text-xs font-black "+(view==="acessos"?"bg-white text-slate-900":"text-white/70")}>Acessos e jornada</button><button onClick={()=>setView("fleet")} className={"rounded-lg px-4 py-2 text-xs font-black "+(view==="fleet"?"bg-white text-slate-900":"text-white/70")}>DBS FLEET</button></div>
      </div>
    </header>

    {view==="gestao" ? <>
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-4 flex flex-col gap-2 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div><div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-black text-slate-900">Filtros da jornada</h3><span className="rounded-full bg-sky-50 px-2.5 py-1 text-[10px] font-bold text-sky-800">{rows.length} colaborador(es) exibido(s)</span>{activeQuickFilters > 0 && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-bold text-amber-800">{activeQuickFilters} critério(s) ativo(s)</span>}</div><p className="mt-1 text-xs text-slate-500">A limpeza abaixo mantém o dia e o mês de fechamento selecionados.</p></div>
          <button type="button" onClick={() => { setSearch(""); setEmployeeFilter("todos"); setStatusFilter("todos"); setGpsFilter("todos"); }} disabled={activeQuickFilters === 0} className="min-h-10 shrink-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 transition hover:border-sky-200 hover:bg-sky-50 disabled:cursor-not-allowed disabled:opacity-50">Limpar filtros rápidos</button>
        </div>
        <div className="grid gap-3 lg:grid-cols-[170px_170px_1fr_210px]">
          <label className="text-[10px] font-black uppercase tracking-wider text-slate-500">Dia<input aria-label="Dia da jornada" type="date" value={selectedDay} onChange={e=>{setSelectedDay(e.target.value);setReportDate(e.target.value.slice(0,7));}} className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-bold"/></label>
          <label className="text-[10px] font-black uppercase tracking-wider text-slate-500">Fechamento<input aria-label="Mês de fechamento da folha de ponto" type="month" value={reportDate} onChange={e=>{setReportDate(e.target.value);setSelectedDay(e.target.value+"-01");}} className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-bold"/></label>
          <label className="text-[10px] font-black uppercase tracking-wider text-slate-500">Pesquisar<div className="relative mt-1"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-400"/><input aria-label="Pesquisar colaborador por nome ou unidade" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Nome ou unidade..." className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-sm"/></div></label>
          <label className="text-[10px] font-black uppercase tracking-wider text-slate-500">Funcionário<select aria-label="Filtrar por funcionário" value={employeeFilter} onChange={e=>setEmployeeFilter(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-bold"><option value="todos">Todos</option>{(employees.data??[]).map((e:any)=><option key={e.id} value={e.id}>{e.full_name}</option>)}</select></label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3"><Filter className="h-4 w-4 text-slate-400"/><span className="text-[10px] font-black uppercase tracking-wider text-slate-500">Situação do dia</span>{["todos","PRESENCA","SEM_MARCACAO","PONTO_INCOMPLETO","ATRASO","SAIDA_ANTECIPADA","FALTA","FALTA_JUSTIFICADA","ATESTADO","FOLGA","FERIAS","COMPENSACAO","HOME_OFFICE","ABONO"].map(s=><button key={s} aria-pressed={statusFilter===s} onClick={()=>setStatusFilter(s)} className={"rounded-full border px-3 py-1.5 text-[11px] font-black "+(statusFilter===s?"border-slate-900 bg-slate-900 text-white":"border-slate-200 bg-white text-slate-500")}>{s==="todos"?"Todas":statusLabel[s]}</button>)}</div>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <MapPin className="h-4 w-4 text-amber-600"/>
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">Conferência GPS</span>
          {([{id:"todos",label:"Todas"},{id:"pendente",label:"GPS pendente"},{id:"fora_raio",label:"Fora do raio"},{id:"validado",label:"GPS validado"}] as const).map(option =>
            <button key={option.id} type="button" aria-pressed={gpsFilter===option.id} onClick={() => setGpsFilter(option.id)}
              className={"rounded-full border px-3 py-1.5 text-[11px] font-black "+(gpsFilter===option.id?"border-amber-600 bg-amber-600 text-white":"border-slate-200 bg-white text-slate-600")}>
              {option.label}
            </button>
          )}
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[["Colaboradores",stats.total,"text-slate-900",ClipboardCheck],["Pendências",stats.pending,"text-slate-600",History],["GPS pendente",stats.gpsPending,"text-amber-700",MapPin],["Fora do raio",stats.gpsOutsideRadius,"text-red-700",AlertTriangle],["Presença",stats.presence,"text-emerald-700",CheckCircle2],["Atenção",stats.attention,"text-amber-700",AlertTriangle],["Faltas",stats.absence,"text-red-700",XCircle],["Justificados",stats.justified,"text-violet-700",BriefcaseBusiness]].map(([label,value,color,Icon]:any)=><div key={label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center justify-between"><span className="text-[10px] font-black uppercase tracking-wider text-slate-400">{label}</span><Icon className={"h-4 w-4 "+color}/></div><p className={"mt-2 text-2xl font-black "+color}>{dataIncomplete ? "—" : value}</p></div>)}
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-2 border-b border-slate-100 p-5 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-[10px] font-black uppercase tracking-[.18em] text-sky-600">Controle do dia</p><h3 className="mt-1 text-xl font-black text-slate-900">{new Date(selectedDay+"T12:00:00").toLocaleDateString("pt-BR",{weekday:"long",day:"2-digit",month:"long"})}</h3></div><div className="flex flex-wrap items-center gap-3 text-xs font-bold text-slate-400"><span className="inline-flex items-center gap-2"><History className="h-4 w-4"/>Marcações originais preservadas</span><button type="button" onClick={() => void refreshPontoData()} className="min-h-9 rounded-lg border border-slate-200 px-3 py-1.5 text-[11px] font-black text-sky-700 hover:bg-sky-50">Atualizar conferência</button></div></div>
        <div className="hidden md:block overflow-x-auto"><table className="w-full min-w-[1080px] text-sm"><thead className="bg-slate-50 text-left text-[10px] font-black uppercase tracking-wider text-slate-500"><tr><th className="px-5 py-3">Colaborador</th><th className="px-4 py-3">Situação</th><th className="px-4 py-3">Entrada</th><th className="px-4 py-3">Almoço</th><th className="px-4 py-3">Saída</th><th className="px-4 py-3">Trabalhado</th><th className="px-4 py-3">GPS</th><th className="px-4 py-3">Ocorrência</th><th className="px-4 py-3 text-right">Ação</th></tr></thead>
        <tbody>{rows.map((row:any)=>{const a=row.records.find((r:any)=>r.punch_type==="entrada"),b=row.records.find((r:any)=>r.punch_type==="almoco_saida"),c=row.records.find((r:any)=>r.punch_type==="almoco_retorno"),d=row.records.find((r:any)=>r.punch_type==="saida");return <tr key={row.employee.id} className="border-t border-slate-100 hover:bg-slate-50/70"><td className="px-5 py-4"><div className="font-black text-slate-800">{row.employee.full_name}</div><div className="text-[11px] text-slate-400">{row.employee.unit||"Sem unidade"}</div></td><td className="px-4 py-4"><span className={"inline-flex rounded-full border px-2.5 py-1 text-[11px] font-black "+(statusClass[row.status]??"")}>{statusLabel[row.status]??row.status}</span></td><td className="px-4 py-4 font-bold">{punchTime(a)}</td><td className="px-4 py-4 text-slate-500">{punchTime(b)} · {punchTime(c)}</td><td className="px-4 py-4 font-bold">{punchTime(d)}</td><td className="px-4 py-4 font-black">{fmt(row.summary.worked_minutes)}<div className="text-[10px] font-bold text-slate-400">{row.summary.late_minutes?"Atraso "+fmt(row.summary.late_minutes):row.summary.overtime_minutes?"Extra "+fmt(row.summary.overtime_minutes):row.summary.early_leave_minutes?"Saída antecipada":"Jornada ok"}</div></td><td className="px-4 py-4">
          <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-black text-slate-700">{row.gpsCount}/4 com GPS</span>
          {row.gpsPending&&<span className="mt-1 block text-[10px] font-black text-amber-700">GPS pendente</span>}
          {row.gpsOutsideRadius&&<span className="mt-1 block text-[10px] font-black text-red-700">Fora do raio</span>}
          {row.gpsValidated&&<span className="mt-1 block text-[10px] font-black text-emerald-700">GPS validado</span>}
          {(row.gpsPending||row.gpsOutsideRadius)&&<button type="button" onClick={()=>openDay(row)} className="mt-1 block text-[10px] font-black text-slate-700 underline underline-offset-2">Conferir GPS</button>}
          {row.gpsCount>0&&<button type="button" onClick={()=>openDay(row)} className="mt-1 block text-[10px] font-black text-sky-700 underline underline-offset-2">Ver mapa / detalhes</button>}
        </td><td className="max-w-[220px] truncate px-4 py-4 text-xs text-slate-500">{row.note||"—"}</td><td className="px-4 py-4 text-right"><div className="flex justify-end gap-1.5"><button onClick={()=>openDay(row)} className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-2 text-xs font-black text-white">Gerir <ChevronRight className="h-3.5 w-3.5"/></button><button title="Exportar espelho deste colaborador" onClick={()=>openEmployeeReport(row.employee.id,"folha")} className="inline-flex items-center justify-center rounded-lg border border-sky-200 bg-sky-50 px-2 py-2 text-sky-700"><FileDown className="h-4 w-4"/></button></div></td></tr>})}</tbody></table>{!rows.length&&<div className="p-10 text-center text-sm text-slate-400">{loadingQueries ? "Carregando registros..." : "Nenhum funcionário encontrado com os filtros."}</div>}</div>
        <div className="grid gap-3 md:hidden">
          {rows.map((row:any)=>{
            const a=row.records.find((r:any)=>r.punch_type==="entrada");
            const b=row.records.find((r:any)=>r.punch_type==="almoco_saida");
            const c=row.records.find((r:any)=>r.punch_type==="almoco_retorno");
            const d=row.records.find((r:any)=>r.punch_type==="saida");
            return <article key={row.employee.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="truncate text-sm font-black text-slate-900">{row.employee.full_name}</h4>
                  <p className="mt-1 text-xs text-slate-500">{row.employee.unit||"Sem unidade"}</p>
                </div>
                <span className={"shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-black "+(statusClass[row.status]??"")}>{statusLabel[row.status]??row.status}</span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {[[labels.entrada,punchTime(a)],[labels.almoco_saida,punchTime(b)],[labels.almoco_retorno,punchTime(c)],[labels.saida,punchTime(d)]].map(([label,time]:any)=>
                  <div key={label} className="rounded-xl bg-slate-50 px-3 py-2">
                    <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">{label}</p>
                    <p className="mt-1 text-sm font-black tabular-nums text-slate-900">{time}</p>
                  </div>
                )}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">Trabalhado</p>
                  <p className="mt-1 text-lg font-black text-slate-900">{fmt(row.summary.worked_minutes)}</p>
                  <p className="text-[10px] font-bold text-slate-500">{row.summary.late_minutes?"Atraso "+fmt(row.summary.late_minutes):row.summary.overtime_minutes?"Extra "+fmt(row.summary.overtime_minutes):row.summary.early_leave_minutes?"Saída antecipada":"Jornada ok"}</p>
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">Conferência GPS</p>
                  <p className="mt-1 text-sm font-black text-slate-900">{row.gpsCount}/4 com GPS</p>
                  {row.gpsPending&&<p className="text-[10px] font-black text-amber-700">GPS pendente</p>}
                  {row.gpsOutsideRadius&&<p className="text-[10px] font-black text-red-700">Fora do raio</p>}
                  {row.gpsValidated&&<p className="text-[10px] font-black text-emerald-700">GPS validado</p>}
                </div>
              </div>
              {row.note&&<p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">{row.note}</p>}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" onClick={()=>openDay(row)} className="min-h-11 rounded-xl bg-slate-900 px-3 py-2 text-xs font-black text-white">Conferir dia</button>
                <button type="button" onClick={()=>openEmployeeReport(row.employee.id,"folha")} className="min-h-11 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-black text-sky-800">Espelho de ponto</button>
              </div>
            </article>;
          })}
          {!rows.length&&<div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-400">{loadingQueries ? "Carregando registros..." : "Nenhum funcionário encontrado com os filtros."}</div>}
        </div>
      </section>
    </> : view==="acessos" ? <section className="space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><p className="text-[10px] font-black uppercase tracking-wider text-sky-600">Configuração</p><h3 className="mt-1 text-xl font-black text-slate-900">Acessos e jornada</h3><p className="mt-1 text-xs text-slate-500">{active} acessos liberados · login, GPS e horários previstos continuam aqui.</p></div>
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-[10px] font-black uppercase tracking-wider text-slate-500"><tr><th className="px-5 py-3">Colaborador</th><th className="px-5 py-3">Unidade</th><th className="px-5 py-3">Login</th><th className="px-5 py-3">Acesso</th><th className="px-5 py-3 text-right">Configurar</th></tr></thead><tbody>{(employees.data??[]).map((e:any)=><tr key={e.id} className="border-t border-slate-100"><td className="px-5 py-4 font-bold text-slate-800">{e.full_name}</td><td className="px-5 py-4 text-slate-500">{e.unit}</td><td className="px-5 py-4 text-slate-500">{e.portal_user?.username??e.portal_user?.email??"—"}</td><td className="px-5 py-4">{e.ponto_access_enabled?<span className="inline-flex rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700"><CheckCircle2 className="mr-1 h-3.5 w-3.5"/>Liberado</span>:<span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-500"><UserX className="mr-1 h-3.5 w-3.5"/>Bloqueado</span>}</td><td className="px-5 py-4 text-right"><button onClick={()=>openAccess(e)} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-black text-white">{e.ponto_access_enabled?"Editar":"Liberar acesso"}</button></td></tr>)}</tbody></table></div></section>
    </section> : <DbsFleetAdminPanel />}

    {dayEmployee&&<div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4"><div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
      <div className="flex items-start justify-between"><div><p className="text-[10px] font-black uppercase tracking-wider text-sky-600">Gestão do dia</p><h3 className="mt-1 text-2xl font-black text-slate-900">{dayEmployee.employee.full_name}</h3><p className="text-xs text-slate-500">{selectedDay} · {dayEmployee.employee.unit}</p></div><button onClick={()=>setDayEmployee(null)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100">×</button></div>
      <div className="mt-5 grid gap-3 sm:grid-cols-4">{["entrada","almoco_saida","almoco_retorno","saida"].map((t:string)=>{const r=dayEmployee.records.find((x:any)=>x.punch_type===t);return <div key={t} className="rounded-xl border border-slate-100 bg-slate-50 p-3"><p className="text-[10px] font-black uppercase text-slate-400">{labels[t]}</p><p className="mt-1 text-lg font-black text-slate-900">{punchTime(r)}</p>{r?.inside_radius===false&&<p className="text-[10px] font-bold text-red-600">Fora do raio</p>}</div>})}</div>
      <div className="mt-4 grid gap-3 sm:grid-cols-4">{[["Trabalhado",fmt(dayEmployee.summary.worked_minutes),""],["Atraso",fmt(dayEmployee.summary.late_minutes),"text-amber-700"],["Saída antecipada",fmt(dayEmployee.summary.early_leave_minutes),""],["Hora extra",fmt(dayEmployee.summary.overtime_minutes),"text-emerald-700"]].map((x:any)=><div key={x[0]} className="rounded-xl border border-slate-100 p-3"><p className="text-[10px] font-black uppercase text-slate-400">{x[0]}</p><p className={"mt-1 font-black "+x[2]}>{x[1]}</p></div>)}</div>
      <section className="mt-5 rounded-2xl border border-sky-200 bg-sky-50/50 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div><div className="flex items-center gap-2"><MapPin className="h-4 w-4 text-sky-700"/><h4 className="text-sm font-black text-slate-900">Localização das marcações</h4></div><p className="mt-1 text-xs text-slate-500">Mapa baseado nas coordenadas realmente gravadas em cada batida. Não é a localização atual do colaborador.</p></div>
          <span className="w-fit rounded-full bg-white px-3 py-1 text-[10px] font-black text-sky-800">{dayEmployee.records.filter((record:any)=>hasPontoCoordinates(record)).length} marcação(ões) com GPS</span>
        </div>
        {dayEmployee.gpsPending && <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <strong>GPS pendente:</strong> existe pelo menos uma batida sem localização confirmada ou cuja margem de precisão não permite validar a geocerca. A jornada foi preservada; confira a ocorrência com o colaborador antes de classificar o dia.
        </div>}
        {dayEmployee.gpsOutsideRadius && <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-900">
          <strong>Fora do raio confirmado:</strong> pelo menos uma batida foi registrada além da geocerca da unidade. Essa situação não é considerada GPS validado e deve ser conferida pelo RH.
        </div>}
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(["entrada","almoco_saida","almoco_retorno","saida"] as const).map((type) => {
            const record = dayEmployee.records.find((item:any)=>item.punch_type===type);
            const available = hasPontoCoordinates(record);
            const active = selectedMapPunch?.id === record?.id;
            return <button key={type} type="button" disabled={!available} onClick={()=>setSelectedMapPunch(record)} className={"min-h-12 rounded-xl border px-3 py-2 text-left transition "+(active?"border-sky-600 bg-sky-100":"border-slate-200 bg-white")+" disabled:cursor-not-allowed disabled:opacity-50"}>
              <span className="block text-[10px] font-black uppercase text-slate-500">{labels[type]}</span>
              <span className="mt-1 block text-xs font-black text-slate-900">{record?punchTime(record):"Sem batida"}</span>
              <span className={"mt-1 block text-[10px] font-bold "+(available?"text-emerald-700":"text-slate-400")}>{available?"GPS registrado":"Sem coordenadas"}</span>
            </button>;
          })}
        </div>
        {selectedMapPunch && hasPontoCoordinates(selectedMapPunch) ? (() => {
          const embedUrl = pontoGoogleMapsEmbedUrl(selectedMapPunch);
          const openUrl = pontoGoogleMapsUrl(selectedMapPunch);
          return <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div><p className="text-xs font-black text-slate-900">{labels[selectedMapPunch.punch_type]??"Marcação"} · {punchTime(selectedMapPunch)}</p><p className="mt-1 text-[10px] text-slate-500">Coordenadas salvas: {Number(selectedMapPunch.latitude).toFixed(6)}, {Number(selectedMapPunch.longitude).toFixed(6)}</p></div>
              {openUrl&&<a href={openUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-slate-900 px-3 py-2 text-xs font-black text-white"><MapPin className="h-3.5 w-3.5"/>Abrir no Google Maps</a>}
            </div>
            {embedUrl&&<iframe title={"Mapa da marcação "+(labels[selectedMapPunch.punch_type]??"")} src={embedUrl} loading="lazy" referrerPolicy="no-referrer-when-downgrade" className="h-64 w-full border-0 sm:h-72" allowFullScreen/>}
            <div className="grid gap-2 border-t border-slate-100 bg-slate-50 p-3 text-[11px] sm:grid-cols-3">
              <p><b>Precisão do GPS:</b> {selectedMapPunch.gps_accuracy_m!=null?"±"+Math.round(Number(selectedMapPunch.gps_accuracy_m))+" m":"Não informada"}</p>
              <p><b>Distância da base:</b> {selectedMapPunch.distance_m!=null?Math.round(Number(selectedMapPunch.distance_m))+" m":"Não calculada"}</p>
              <p><b>Geocerca:</b> {selectedMapPunch.inside_radius===true?"Dentro do raio":selectedMapPunch.inside_radius===false?"Fora do raio":"Não avaliada"}</p>
            </div>
          </div>;
        })() : <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white p-5 text-center"><MapPin className="mx-auto h-6 w-6 text-slate-300"/><p className="mt-2 text-xs font-bold text-slate-600">Selecione uma marcação com GPS para visualizar o mapa.</p><p className="mt-1 text-[10px] text-slate-400">Batidas antigas sem coordenadas não recebem uma localização estimada.</p></div>}
      </section>
      <div className="mt-5 rounded-2xl border border-slate-200 p-4"><div className="flex items-center gap-2"><ClipboardCheck className="h-4 w-4 text-sky-600"/><h4 className="text-sm font-black text-slate-900">Classificar ocorrência</h4></div><p className="mt-1 text-xs text-slate-500">O sistema registra a decisão administrativa e preserva todas as marcações originais.</p><div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-[10px] font-black uppercase text-slate-500">Situação<select value={occurrenceStatus} onChange={e=>setOccurrenceStatus(e.target.value as RhPontoDayStatus)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-bold">{["PRESENCA","SEM_MARCACAO","ATRASO","SAIDA_ANTECIPADA","FALTA","FALTA_JUSTIFICADA","ATESTADO","FOLGA","FERIAS","COMPENSACAO","HOME_OFFICE","ABONO"].map(s=><option key={s} value={s}>{statusLabel[s]}</option>)}</select></label><label className="text-[10px] font-black uppercase text-slate-500">Motivo / observação<textarea value={occurrenceNote} onChange={e=>setOccurrenceNote(e.target.value)} rows={3} placeholder="Ex.: atestado recebido, falta comunicada, compensação aprovada..." className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"/></label></div><div className="mt-3 flex justify-end"><button onClick={()=>occurrence.mutate()} disabled={occurrence.isPending} className="inline-flex items-center gap-2 rounded-xl bg-slate-950 px-4 py-2.5 text-xs font-black text-white"><Save className="h-4 w-4"/>{occurrence.isPending?"Registrando...":"Registrar situação"}</button></div>{occurrence.error&&<p className="mt-3 rounded-lg bg-red-50 p-3 text-xs font-bold text-red-700">{occurrence.error instanceof Error?occurrence.error.message:"Não foi possível registrar."}</p>}</div>
      <div className="mt-5 rounded-2xl border border-slate-200 p-4"><div className="flex items-center gap-2"><History className="h-4 w-4 text-slate-500"/><h4 className="text-sm font-black text-slate-900">Histórico administrativo</h4></div><div className="mt-3 space-y-2">{(management.data??[]).filter((r:any)=>r.employee_id===dayEmployee.employee.id&&r.details?.work_date===selectedDay).slice().reverse().map((r:any,i:number)=><div key={r.created_at+"-"+i} className="rounded-xl bg-slate-50 p-3"><div className="flex justify-between gap-3"><span className={"rounded-full border px-2 py-1 text-[10px] font-black "+(statusClass[r.details?.status]??"")}>{statusLabel[r.details?.status]??r.details?.status}</span><span className="text-[10px] text-slate-400">{new Date(r.created_at).toLocaleString("pt-BR")}</span></div><p className="mt-1 text-xs text-slate-600">{r.details?.note||"Sem observação."}</p></div>)}{!(management.data??[]).some((r:any)=>r.employee_id===dayEmployee.employee.id&&r.details?.work_date===selectedDay)&&<p className="text-xs text-slate-400">Nenhuma ocorrência administrativa registrada.</p>}</div></div>
    </div></div>}

    {selected&&<div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4"><div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"><div className="flex items-start justify-between"><div><h3 className="text-xl font-black text-slate-900">Folha de Ponto · {selected.full_name}</h3><p className="mt-1 text-xs text-slate-500">O colaborador usa o login central já cadastrado.</p></div><button onClick={()=>setSelected(null)} className="text-xs font-bold text-slate-500">Fechar</button></div><div className="mt-5 grid gap-3 sm:grid-cols-2"><label className="text-xs font-bold text-slate-600 sm:col-span-2">Usuário / e-mail / CPF<input value={identifier} onChange={e=>setIdentifier(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5" placeholder="ex.: joao.silva"/></label><label className="text-xs font-bold text-slate-600">Raio GPS (m)<input value={radius} onChange={e=>setRadius(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5"/></label><label className="text-xs font-bold text-slate-600">Latitude base<input value={lat} onChange={e=>setLat(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5" placeholder="-22.xxxxxxx"/></label><label className="text-xs font-bold text-slate-600">Longitude base<input value={lng} onChange={e=>setLng(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5" placeholder="-43.xxxxxxx"/></label><div className="sm:col-span-2 rounded-xl border border-sky-100 bg-sky-50/60 p-4">
  <div className="flex flex-wrap items-center justify-between gap-2">
    <div><p className="text-xs font-black text-slate-800">Coordenada da unidade</p><p className="mt-1 text-[11px] text-slate-500">Capture estando fisicamente no endereço da base. Os campos continuam editáveis.</p></div>
    <button type="button" onClick={() => void captureBaseGps()} disabled={baseGpsBusy} className="min-h-10 rounded-xl bg-sky-700 px-3 py-2 text-xs font-black text-white disabled:opacity-50">{baseGpsBusy?"Capturando...":"Usar GPS deste local"}</button>
  </div>
  {baseGpsError && <p role="alert" className="mt-2 text-xs font-bold text-rose-700">{baseGpsError}</p>}
</div>
<div className="sm:col-span-2 rounded-xl bg-slate-50 p-4"><p className="mb-3 flex items-center gap-2 text-xs font-black text-slate-700"><Clock3 className="h-4 w-4"/>Jornada prevista</p><div className="grid gap-3 sm:grid-cols-4"><label className="text-[10px] font-black uppercase text-slate-500">Entrada<input type="time" value={entrada} onChange={e=>setEntrada(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-2"/></label><label className="text-[10px] font-black uppercase text-slate-500">Saída para almoço<input type="time" value={almocoIni} onChange={e=>setAlmocoIni(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-2"/></label><label className="text-[10px] font-black uppercase text-slate-500">Retorno do almoço<input type="time" value={almocoFim} onChange={e=>setAlmocoFim(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-2"/></label><label className="text-[10px] font-black uppercase text-slate-500">Saída<input type="time" value={saida} onChange={e=>setSaida(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-2"/></label></div></div></div><div className="mt-6 flex justify-end gap-2"><button onClick={()=>accessMutation.mutate(false)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-black text-slate-700"><UserX className="mr-1 inline h-4 w-4"/>Revogar acesso</button><button onClick={()=>accessMutation.mutate(true)} disabled={accessMutation.isPending} className="rounded-xl bg-sky-600 px-4 py-2.5 text-xs font-black text-white">{accessMutation.isPending?"Salvando...":"Salvar e liberar"}</button></div>{accessMutation.error&&<p className="mt-3 text-xs font-bold text-red-600">{accessMutation.error instanceof Error?accessMutation.error.message:"Falha ao salvar."}</p>}</div></div>}
  </div>;
}
function PontoColaborador() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["my-ponto"], queryFn: () => getMyPonto(), retry: 2, retryDelay: 700 });
  const [status, setStatus] = useState<{type:"success"|"error"|"info"; text:string}|null>(null);

  const friendlyError = (e: unknown) => {
    const raw = e instanceof Error ? e.message : String(e ?? "");
    if (e && typeof e === "object" && "code" in e) return pontoGeolocationErrorMessage(e);
    if (/permission|denied|not allowed|permiss/i.test(raw)) return "A localização do dispositivo foi bloqueada. Libere a permissão de localização no navegador e nas configurações do celular.";
    if (/timeout|timed out/i.test(raw)) return "O GPS demorou para responder. Ative a localização precisa, vá para um local aberto e tente novamente.";
    if (/precis[aã]o.*150|accuracy.*150/i.test(raw)) return raw;
    if (/position|gps|geolocation|location/i.test(raw)) return "Não foi possível obter sua localização. Confira se o GPS/localização está ativado e se o site tem permissão.";
    if (/raio|radius|fora do raio/i.test(raw)) return "Você está fora do raio permitido para registrar a entrada. Aproxime-se da base cadastrada pelo RH.";
    if (/próxima marcação|marcação inválida|nenhuma/i.test(raw)) return raw;
    return raw || "Não foi possível registrar a marcação agora.";
  };

  const punch = useMutation({
    mutationFn: async (type: any) => {
      const workDate = query.data?.work_date ?? localDateISO();
      let gps: { latitude: number | null; longitude: number | null; accuracy: number | null } = {
        latitude: null,
        longitude: null,
        accuracy: null,
      };
      let gpsPendingReason = "";

      // A falha ou a permissão negada de GPS nunca apaga uma batida de jornada.
      // Tentamos capturar a localização por tempo limitado; se não houver fix,
      // registramos a hora oficial e deixamos a geocerca pendente para o RH.
      if (!window.isSecureContext) {
        gpsPendingReason = "A página não está em uma conexão segura (HTTPS).";
      } else if (!navigator.geolocation) {
        gpsPendingReason = "Este navegador não disponibilizou a localização.";
      } else {
        try {
          const position = await capturePontoPosition(navigator.geolocation, {
            targetAccuracyMeters: 80,
            // Alguns aparelhos demoram mais para obter uma leitura GPS nova.
            // Até 250 m é armazenado como evidência e a geocerca fica pendente
            // para o RH quando a margem de erro não permite validar o raio.
            maxAccuracyMeters: 250,
            timeoutMs: 30_000,
            settleMs: 1_500,
          });
          gps = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: position.coords.accuracy,
          };
        } catch (error) {
          gpsPendingReason = friendlyError(error);
        }
      }

      return registerMyPonto({
        data: {
          punch_type: type,
          work_date: workDate,
          latitude: gps.latitude,
          longitude: gps.longitude,
          gps_accuracy_m: gps.accuracy,
          note: gpsPendingReason ? "GPS pendente de conferência pelo RH: " + gpsPendingReason : null,
        }
      });
    },
    onSuccess: (record:any) => {
      const gpsPending = !hasPontoCoordinates(record) || record.inside_radius == null;
      const accuracy = record?.gps_accuracy_m != null ? " Precisão registrada: ±"+Math.round(Number(record.gps_accuracy_m))+" m." : "";
      setStatus({
        type:"success",
        text: gpsPending
          ? "Marcação registrada. O GPS ficou pendente de conferência pelo RH; sua jornada foi preservada."
          : "Marcação registrada com sucesso. A localização foi gravada nesta batida."+accuracy,
      });
      qc.invalidateQueries({ queryKey: ["my-ponto"] });
      qc.invalidateQueries({ queryKey: ["my-dbs-fleet-status"] });
    },
    onError: e => setStatus({type:"error", text:friendlyError(e)})
  });

  const records = query.data?.records ?? [];
  const todayDate = query.data?.work_date ?? localDateISO();
  const today = records.filter((r: any) => r.work_date === todayDate);
  const next = useMemo(() => nextType(records, todayDate), [records, todayDate]);
  const completed = today.length >= 4;
  const nextLabel = next ? labels[next] : "Jornada completa";

  const formatDate = (value: string) => new Date(value + "T12:00:00").toLocaleDateString("pt-BR", {
    weekday:"long", day:"2-digit", month:"long"
  });
  const formatTime = (value: string) => new Date(value).toLocaleTimeString("pt-BR", {
    hour:"2-digit", minute:"2-digit"
  });

  if (query.isLoading) {
    return <div className="mx-auto max-w-4xl rounded-3xl border border-slate-200 bg-white p-10 text-center shadow-sm">
      <Clock3 className="mx-auto h-9 w-9 animate-pulse text-sky-600"/>
      <p className="mt-3 text-sm font-black text-slate-800">Carregando sua folha de ponto</p>
      <p className="mt-1 text-xs text-slate-500">Estamos buscando suas marcações com segurança.</p>
    </div>;
  }

  if (query.error) {
    return <div className="mx-auto max-w-4xl rounded-3xl border border-amber-200 bg-white p-8 shadow-sm">
      <ShieldCheck className="h-10 w-10 text-amber-600"/>
      <h2 className="mt-4 text-xl font-black text-slate-900">Folha de ponto indisponível</h2>
      <p className="mt-2 max-w-xl text-sm leading-6 text-slate-500">Seu acesso ainda não está liberado pelo RH ou houve uma falha momentânea de comunicação. Nenhum registro foi alterado.</p>
      <p className="mt-4 rounded-2xl bg-slate-50 p-4 text-xs font-bold text-slate-600">{friendlyError(query.error)}</p>
      <button type="button" onClick={() => void query.refetch()} className="mt-5 min-h-11 rounded-xl bg-sky-600 px-4 py-3 text-sm font-black text-white hover:bg-sky-700">Tentar novamente</button>
    </div>;
  }

  const cards = (["entrada","almoco_saida","almoco_retorno","saida"] as const).map(t => {
    const r = today.find((x:any) => x.punch_type === t);
    return { type:t, record:r };
  });

  return <div className="collaborator-ponto mx-auto max-w-4xl space-y-5">
    <section className="collaborator-ponto-card overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
      <div className="collaborator-ponto-hero bg-slate-950 px-6 py-7 text-white sm:px-8">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[.22em] text-sky-300">DBS AIR · jornada individual</p>
            <h1 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">Olá, {query.data?.employee.full_name}</h1>
            <p className="mt-2 text-sm text-slate-300">Registre sua jornada pelo celular ou computador com validação de localização.</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-left sm:min-w-[170px]">
            <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Hoje</p>
            <p className="mt-1 text-sm font-black capitalize">{formatDate(todayDate)}</p>
          </div>
        </div>
      </div>

      <div className="p-5 sm:p-7">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {cards.map(({type,record},index) => (
            <div key={type} className={"rounded-2xl border p-4 transition "+(record ? "border-emerald-100 bg-emerald-50/60" : index === today.length ? "border-sky-200 bg-sky-50" : "border-slate-200 bg-slate-50")}>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">{labels[type]}</span>
                {record ? <CheckCircle2 className="h-4 w-4 text-emerald-600"/> : <Clock3 className="h-4 w-4 text-slate-400"/>}
              </div>
              <p className="mt-3 text-2xl font-black text-slate-900">{record ? formatTime(record.punched_at) : "—"}</p>
              <p className={"mt-1 text-[11px] font-bold "+(record ? "text-emerald-700" : "text-slate-400")}>{record ? "Registrado" : index === today.length ? "Próxima marcação" : "Aguardando"}</p>
            </div>
          ))}
        </div>

        <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:flex sm:items-center sm:justify-between sm:gap-5">
          <div>
            <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Próxima ação</p>
            <p className="mt-1 text-lg font-black text-slate-900">{nextLabel}</p>
            <p className="mt-1 text-xs text-slate-500">{completed ? "Todas as quatro marcações de hoje foram registradas." : "O sistema aceita somente a próxima etapa da jornada."}</p>
          </div>
          <button
            type="button"
            disabled={!next || punch.isPending}
            onClick={() => next && punch.mutate(next)}
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-sky-600 px-5 py-4 text-sm font-black text-white shadow-sm transition hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-45 sm:mt-0 sm:w-auto"
          >
            <MapPin className="h-5 w-5"/>
            {punch.isPending ? "Buscando GPS preciso..." : next ? "Registrar "+labels[next] : "Jornada completa"}
          </button>
        </div>

        {status && <div className={"mt-4 rounded-2xl border p-4 text-sm font-bold "+(status.type==="success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : status.type==="error" ? "border-rose-200 bg-rose-50 text-rose-800" : "border-sky-200 bg-sky-50 text-sky-800")}>{status.text}</div>}
      </div>
    </section>

    <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Registro pessoal</p>
          <h2 className="mt-1 text-lg font-black text-slate-900">Histórico de marcações</h2>
        </div>
        <History className="h-5 w-5 text-slate-400"/>
      </div>
      <div className="mt-4 divide-y divide-slate-100">
        {records.length === 0 && <div className="rounded-2xl bg-slate-50 p-6 text-center text-sm text-slate-500">Ainda não há marcações registradas.</div>}
        {records.slice(0,40).map((r:any) => (
          <div key={r.id} className="grid gap-2 py-4 sm:grid-cols-[1fr_auto_auto] sm:items-center">
            <div>
              <p className="text-sm font-black text-slate-800">{labels[r.punch_type] ?? r.punch_type}</p>
              <p className="text-xs text-slate-400">{new Date(r.work_date+"T12:00:00").toLocaleDateString("pt-BR")} · {formatTime(r.punched_at)}</p>
            </div>
            <span className={"inline-flex w-fit rounded-full border px-2.5 py-1 text-[10px] font-black "+(r.inside_radius === false ? "border-rose-200 bg-rose-50 text-rose-700" : "border-emerald-200 bg-emerald-50 text-emerald-700")}>{r.inside_radius === false ? "Fora do raio" : r.inside_radius === true ? "Dentro do raio" : "GPS pendente · conferir RH"}</span>
            <div className="flex flex-wrap items-center gap-2"><span className="text-[11px] font-bold text-slate-400">{r.gps_accuracy_m != null ? "Precisão ±"+Math.round(Number(r.gps_accuracy_m))+"m" : "Precisão indisponível"}</span>{hasPontoCoordinates(r)&&<a href={pontoGoogleMapsUrl(r)??undefined} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] font-black text-sky-700 underline underline-offset-2"><MapPin className="h-3 w-3"/>Ver localização</a>}</div>
          </div>
        ))}
      </div>
    </section>
  </div>;
}
