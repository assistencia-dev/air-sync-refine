import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  ClipboardCheck,
  FileText,
  GraduationCap,
  Landmark,
  Search,
  ShieldCheck,
  Sparkles,
  Users,
  Wifi,
  Wrench,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { BrandLogo } from "@/components/BrandLogo";
import { MobileAdminNavigation } from "@/components/MobileAdminNavigation";
import { getRestrictedTrainingGuide } from "@/lib/training-guide.functions";

type TrainingSection = {
  id: string;
  label: string;
  eyebrow: string;
  title: string;
  description: string;
  icon: string;
  accent: string;
  steps?: [string, string][];
  details?: { title: string; bullets: string[] }[];
  faqs?: [string, string][];
  checklist: string[];
  tip: string;
};

export const Route = createFileRoute("/_authenticated/treinamento")({
  head: () => ({
    meta: [
      { title: "Dúvidas e Treinamento | DBS Air" },
      {
        name: "description",
        content: "POP operacional e central de dúvidas do DBS Air.",
      },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: TrainingPage,
});

const trainingIcons: Record<string, typeof Sparkles> = {
  sparkles: Sparkles,
  wrench: Wrench,
  users: Users,
  landmark: Landmark,
  "book-open": BookOpen,
  wifi: Wifi,
  "circle-help": CircleHelp,
};

function TrainingPage() {
  const navigate = useNavigate();
  const guide = useQuery({
    queryKey: ["restricted-training-guide"],
    queryFn: () => getRestrictedTrainingGuide(),
    retry: false,
  });
  const trainingSections = (guide.data ?? []) as TrainingSection[];
  const [activeId, setActiveId] = useState("inicio");
  const [query, setQuery] = useState("");

  const visibleSections = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("pt-BR");
    if (!normalized) return trainingSections;
    return trainingSections.filter((section) => {
      const content = JSON.stringify(section).toLocaleLowerCase("pt-BR");
      return content.includes(normalized);
    });
  }, [query, trainingSections]);

  const activeSection =
    visibleSections.find((section) => section.id === activeId) ??
    visibleSections[0] ??
    trainingSections[0];

  if (guide.isPending) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#f4f8fc] p-6">
        <section className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-7 text-center shadow-sm">
          <BookOpen className="mx-auto h-8 w-8 animate-pulse text-[#1769D1]" />
          <p className="mt-3 text-sm font-semibold text-slate-600">
            Validando acesso e abrindo a central de treinamento…
          </p>
        </section>
      </main>
    );
  }

  if (guide.isError || !guide.data?.length) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#f4f8fc] p-6">
        <section className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-7 text-center shadow-sm">
          <ShieldCheck className="mx-auto h-8 w-8 text-rose-600" />
          <p className="mt-3 text-sm font-semibold text-slate-800">
            Acesso restrito ou conteúdo indisponível.
          </p>
          <button
            type="button"
            onClick={() => navigate({ to: "/portal", replace: true })}
            className="mt-4 min-h-10 rounded-lg bg-[#1769D1] px-4 text-xs font-bold text-white"
          >
            Voltar
          </button>
        </section>
      </main>
    );
  }

  const ActiveIcon = trainingIcons[activeSection.icon] ?? BookOpen;

  return (
    <div
      className="admin-mobile-shell min-h-screen bg-[#f4f8fc] pb-20 text-[#102a43] lg:pb-0"
      style={{ fontFamily: "'Inter',system-ui,sans-serif" }}
    >
      <header className="sticky top-0 z-30 border-b border-slate-200/90 bg-white/95 shadow-sm backdrop-blur">
        <div className="mx-auto flex min-h-[72px] max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => navigate({ to: "/admin" })}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-slate-200 text-slate-600 transition hover:border-[#1769D1] hover:text-[#1769D1]"
              aria-label="Voltar ao painel administrativo"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <BrandLogo
              frameClassName="hidden rounded-lg px-2 py-1 sm:inline-flex"
              imageClassName="h-9 w-auto max-w-[150px] object-contain"
            />
            <div className="min-w-0">
              <p className="truncate text-[10px] font-extrabold uppercase tracking-[.18em] text-[#0284C7]">
                DBS AIR · CENTRAL OPERACIONAL
              </p>
              <h1 className="truncate text-base font-extrabold text-[#0B2745] sm:text-lg">
                Dúvidas / Treinamento
              </h1>
            </div>
          </div>
          <span className="hidden items-center gap-2 rounded-full border border-emerald-100 bg-emerald-50 px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-emerald-700 sm:inline-flex">
            <ShieldCheck className="h-3.5 w-3.5" /> Conteúdo operacional
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
        <section className="relative overflow-hidden rounded-[28px] bg-[#0B2745] px-5 py-7 text-white shadow-[0_20px_55px_rgba(11,39,69,.18)] sm:px-8 sm:py-9">
          <div className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full bg-[#1769D1]/35 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-[#22D3EE]/20 blur-3xl" />
          <div className="relative max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[.16em] text-cyan-100">
              <GraduationCap className="h-4 w-4" /> POP operacional DBS Air
            </div>
            <h2 className="mt-4 text-3xl font-black tracking-tight sm:text-4xl">
              Decisões claras para uma operação sem retrabalho.
            </h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-200 sm:text-base">
              Consulte o procedimento certo, entenda o estado da operação e mantenha cada alteração
              rastreável — do atendimento em campo ao fechamento financeiro.
            </p>
          </div>
          <div className="relative mt-7 grid gap-3 sm:grid-cols-3">
            {[
              ["01", "Um fluxo", "Da emissão à auditoria"],
              ["06", "Módulos", "Organizados por rotina"],
              ["24/7", "Consulta", "No desktop ou celular"],
            ].map(([value, label, detail]) => (
              <div
                key={label}
                className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-sm"
              >
                <p className="text-2xl font-black text-cyan-200">{value}</p>
                <p className="mt-1 text-xs font-extrabold uppercase tracking-wider text-white">
                  {label}
                </p>
                <p className="mt-1 text-xs text-slate-300">{detail}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
          <label className="flex min-h-12 items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 focus-within:border-[#1769D1] focus-within:ring-2 focus-within:ring-[#1769D1]/10">
            <Search className="h-5 w-5 shrink-0 text-slate-400" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar uma dúvida, módulo ou procedimento…"
              className="min-w-0 flex-1 bg-transparent text-sm font-medium text-slate-800 outline-none placeholder:text-slate-400"
              aria-label="Buscar no POP operacional"
            />
            <span className="hidden text-[10px] font-bold uppercase tracking-wider text-slate-400 sm:inline">
              POP DBS
            </span>
          </label>
        </section>

        <div className="mt-5 grid gap-5 lg:grid-cols-[255px_minmax(0,1fr)]">
          <aside className="h-fit rounded-2xl border border-slate-200 bg-white p-2 shadow-sm lg:sticky lg:top-[92px]">
            <p className="px-3 pb-2 pt-2 text-[10px] font-extrabold uppercase tracking-[.16em] text-slate-400">
              Navegar por assunto
            </p>
            <nav
              className="grid gap-1 sm:grid-cols-2 lg:grid-cols-1"
              aria-label="Seções de treinamento"
            >
              {visibleSections.map((section) => {
                const Icon = trainingIcons[section.icon] ?? BookOpen;
                const active = section.id === activeSection.id;
                return (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => setActiveId(section.id)}
                    className={`group flex min-h-12 items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${active ? "bg-[#0B2745] text-white shadow-md" : "text-slate-600 hover:bg-slate-50 hover:text-[#0B2745]"}`}
                  >
                    <span
                      className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${active ? "bg-white/15" : "bg-slate-100"}`}
                      style={{ color: active ? "#A5F3FC" : section.accent }}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-extrabold">{section.label}</span>
                      <span
                        className={`block truncate text-[10px] ${active ? "text-slate-300" : "text-slate-400"}`}
                      >
                        {section.eyebrow}
                      </span>
                    </span>
                    <ChevronRight
                      className={`h-4 w-4 shrink-0 transition ${active ? "text-cyan-200" : "text-slate-300 group-hover:text-slate-500"}`}
                    />
                  </button>
                );
              })}
            </nav>
            {visibleSections.length === 0 && (
              <p className="p-3 text-xs leading-5 text-slate-500">
                Nenhum assunto encontrado. Tente outro termo.
              </p>
            )}
          </aside>

          <article className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-6">
              <div className="flex min-w-0 items-start gap-3">
                <span
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl"
                  style={{
                    backgroundColor: `${activeSection.accent}16`,
                    color: activeSection.accent,
                  }}
                >
                  <ActiveIcon className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <p
                    className="text-[10px] font-extrabold uppercase tracking-[.16em]"
                    style={{ color: activeSection.accent }}
                  >
                    {activeSection.eyebrow}
                  </p>
                  <h2 className="mt-1 text-2xl font-black tracking-tight text-[#0B2745]">
                    {activeSection.title}
                  </h2>
                  <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
                    {activeSection.description}
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                <FileText className="h-3.5 w-3.5" /> POP DBS
              </span>
            </div>

            {activeSection.steps && (
              <section className="mt-6">
                <div className="mb-3 flex items-center gap-2">
                  <ClipboardCheck className="h-4 w-4 text-[#1769D1]" />
                  <h3 className="text-sm font-extrabold uppercase tracking-wider text-[#0B2745]">
                    Procedimento recomendado
                  </h3>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {activeSection.steps.map(([label, detail], index) => (
                    <div
                      key={label}
                      className="relative rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
                    >
                      <span className="inline-grid h-7 w-7 place-items-center rounded-lg bg-[#1769D1] text-xs font-black text-white">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <h4 className="mt-3 text-sm font-extrabold text-[#0B2745]">{label}</h4>
                      <p className="mt-1 text-xs leading-5 text-slate-500">{detail}</p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {activeSection.details && (
              <section className="mt-6">
                <div className="mb-3 flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-[#0891B2]" />
                  <h3 className="text-sm font-extrabold uppercase tracking-wider text-[#0B2745]">
                    Detalhamento por cenário
                  </h3>
                </div>
                <div className="grid gap-3 lg:grid-cols-2">
                  {activeSection.details.map((detail) => (
                    <section
                      key={detail.title}
                      className="rounded-2xl border border-cyan-100 bg-cyan-50/35 p-4"
                    >
                      <h4 className="text-sm font-black text-[#0B2745]">{detail.title}</h4>
                      <ul className="mt-3 space-y-2.5">
                        {detail.bullets.map((bullet) => (
                          <li
                            key={bullet}
                            className="flex gap-2.5 text-xs leading-5 text-slate-600"
                          >
                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0891B2]" />
                            <span>{bullet}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              </section>
            )}

            {activeSection.faqs && (
              <section className="mt-6 space-y-3">
                {activeSection.faqs.map(([question, answer]) => (
                  <details
                    key={question}
                    className="group rounded-2xl border border-slate-200 bg-slate-50/70 p-4 open:border-[#1769D1]/30 open:bg-blue-50/30"
                  >
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-sm font-extrabold text-[#0B2745] [&::-webkit-details-marker]:hidden">
                      {question}
                      <ChevronRight className="h-4 w-4 shrink-0 text-[#1769D1] transition group-open:rotate-90" />
                    </summary>
                    <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">{answer}</p>
                  </details>
                ))}
              </section>
            )}

            <section className="mt-6 rounded-2xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 px-4 py-3">
                <h3 className="text-sm font-extrabold text-[#0B2745]">Checklist de conferência</h3>
                <p className="mt-1 text-xs text-slate-500">
                  Use antes de encerrar a rotina ou solicitar suporte.
                </p>
              </div>
              <ul className="grid gap-3 p-4 sm:grid-cols-2">
                {activeSection.checklist.map((item) => (
                  <li key={item} className="flex gap-2.5 text-sm leading-5 text-slate-600">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />{" "}
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </section>

            <div className="mt-5 flex gap-3 rounded-2xl border border-cyan-100 bg-cyan-50/70 p-4">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#0284C7]" />
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wider text-[#0B5B7A]">
                  Ponto de atenção
                </p>
                <p className="mt-1 text-sm leading-6 text-slate-600">{activeSection.tip}</p>
              </div>
            </div>
          </article>
        </div>
      </main>
      <MobileAdminNavigation active="more" currentPage="training" />
    </div>
  );
}
