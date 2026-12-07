import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  BarChart3,
  BookOpen,
  BriefcaseBusiness,
  CircleHelp,
  Grid2X2,
  LayoutDashboard,
  Landmark,
  LogOut,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

type AdminArea = "home" | "operation" | "people" | "finance" | "more";
type NavigationPage = "tickets" | "users" | "people" | "finance" | "training";

type Props = {
  active?: AdminArea;
  financePath?: "/treasury" | "/financeiro-acompanhamento";
  currentPage?: NavigationPage;
};

const primaryItems: Array<{ id: AdminArea; label: string; icon: typeof LayoutDashboard }> = [
  { id: "home", label: "Início", icon: LayoutDashboard },
  { id: "operation", label: "Operação", icon: Wrench },
  { id: "people", label: "Pessoas", icon: Users },
  { id: "finance", label: "Financeiro", icon: Landmark },
];

/**
 * Navegação administrativa exclusiva para telas pequenas.
 * O colaborador usa outro shell; este componente não altera dados nem permissões.
 */
export function MobileAdminNavigation({ active = "home", financePath = "/treasury", currentPage }: Props) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const goHome = () => {
    setOpen(false);
    void navigate({ to: "/admin" });
  };

  const goOperation = () => {
    setOpen(false);
    void navigate({ to: "/dbs-control" });
  };

  const goPeople = () => {
    setOpen(false);
    void navigate({ to: "/admin/rh-dashboard" });
  };

  const goFinance = () => {
    setOpen(false);
    void navigate({ to: financePath });
  };

  const goTickets = () => {
    setOpen(false);
    void navigate({ to: "/admin", search: { tab: "tickets" } });
  };

  const goUsers = () => {
    setOpen(false);
    void navigate({ to: "/admin", search: { tab: "users" } });
  };

  const goTraining = () => {
    setOpen(false);
    void navigate({ to: "/treinamento" });
  };

  const signOut = async () => {
    setOpen(false);
    await supabase.auth.signOut();
    void navigate({ to: "/login", replace: true });
  };

  const menuGroups = [
    {
      label: "Visão geral e operação",
      items: [
        {
          id: "home",
          title: "Painel principal",
          description: "Resumo e visão administrativa",
          icon: LayoutDashboard,
          tone: "bg-blue-50 text-blue-700",
          current: active === "home" && !currentPage,
          onClick: goHome,
        },
        {
          id: "operation",
          title: "DBS Control",
          description: "Ordens de serviço e operação",
          icon: Wrench,
          tone: "bg-cyan-50 text-cyan-700",
          current: active === "operation",
          onClick: goOperation,
        },
        {
          id: "tickets",
          title: "Central de chamados",
          description: "Fila, responsáveis e status",
          icon: CircleHelp,
          tone: "bg-amber-50 text-amber-700",
          current: currentPage === "tickets",
          onClick: goTickets,
        },
      ],
    },
    {
      label: "Pessoas e acessos",
      items: [
        {
          id: "people",
          title: "RH e ponto",
          description: "Equipe, jornadas e benefícios",
          icon: BriefcaseBusiness,
          tone: "bg-emerald-50 text-emerald-700",
          current: active === "people" || currentPage === "people",
          onClick: goPeople,
        },
        {
          id: "users",
          title: "Usuários e acessos",
          description: "Perfis, empresas e permissões",
          icon: Users,
          tone: "bg-sky-50 text-sky-700",
          current: currentPage === "users",
          onClick: goUsers,
        },
      ],
    },
    {
      label: "Financeiro e suporte",
      items: [
        {
          id: "finance",
          title: "Financeiro",
          description: "Treasury e acompanhamento",
          icon: BarChart3,
          tone: "bg-violet-50 text-violet-700",
          current: active === "finance" || currentPage === "finance",
          onClick: goFinance,
        },
        {
          id: "training",
          title: "Dúvidas e treinamento",
          description: "POP e orientações operacionais",
          icon: BookOpen,
          tone: "bg-indigo-50 text-indigo-700",
          current: currentPage === "training",
          onClick: goTraining,
        },
      ],
    },
  ];

  const renderPrimaryItem = (item: (typeof primaryItems)[number]) => {
    const Icon = item.icon;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          setOpen(false);
          if (item.id === "home") goHome();
          if (item.id === "operation") goOperation();
          if (item.id === "people") goPeople();
          if (item.id === "finance") goFinance();
        }}
        className={"admin-mobile-nav-item " + (active === item.id ? "is-active" : "")}
        aria-current={active === item.id ? "page" : undefined}
      >
        <Icon className="h-[19px] w-[19px]" />
        <span>{item.label}</span>
      </button>
    );
  };

  return (
    <>
      {open && (
        <div
          className="admin-mobile-menu-backdrop fixed inset-0 z-[70] bg-slate-950/50 backdrop-blur-sm"
          role="presentation"
          onClick={() => setOpen(false)}
        >
          <section
            className="admin-mobile-menu-sheet relative max-h-[min(86dvh,760px)] w-[min(620px,calc(100vw-28px))] overflow-y-auto rounded-[28px] border border-slate-200 bg-white p-5 shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-label="Central de módulos DBS Air"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-blue-50 text-blue-700">
                  <Grid2X2 className="h-6 w-6" />
                </span>
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-[.2em] text-blue-700">DBS AIR · NAVEGAÇÃO</p>
                  <h2 className="mt-1 text-xl font-black tracking-tight text-slate-950">Central de módulos</h2>
                  <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">
                    Acesse cada área por assunto, sem procurar opções espalhadas pela tela.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-2xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                aria-label="Fechar menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 grid gap-5">
              {menuGroups.map((group) => (
                <section key={group.label} aria-label={group.label}>
                  <h3 className="mb-2 text-[10px] font-black uppercase tracking-[.16em] text-slate-400">
                    {group.label}
                  </h3>
                  <div className="admin-mobile-menu-card-grid grid grid-cols-2 gap-3">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={item.onClick}
                          className="admin-mobile-menu-item admin-mobile-menu-card"
                          aria-current={item.current ? "page" : undefined}
                        >
                          <span className={"admin-mobile-menu-icon " + item.tone}>
                            <Icon className="h-5 w-5" />
                          </span>
                          <span>
                            <strong>{item.title}</strong>
                            <small>{item.description}</small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <p className="text-[11px] text-slate-400">Toque fora do painel ou pressione Esc para fechar.</p>
              <button
                type="button"
                onClick={() => void signOut()}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-rose-100 bg-rose-50 px-3 text-xs font-black text-rose-700 transition hover:bg-rose-100"
              >
                <LogOut className="h-4 w-4" /> Encerrar sessão
              </button>
            </div>
          </section>
        </div>
      )}

      <nav
        className="admin-mobile-nav fixed inset-x-0 bottom-0 z-[60] border-t border-slate-200/90 bg-white/95 px-2 pt-2 shadow-[0_-10px_30px_rgba(15,23,42,.10)] backdrop-blur-xl lg:hidden"
        aria-label="Navegação administrativa"
      >
        <div className="mx-auto grid max-w-xl grid-cols-5 items-end gap-1 pb-[max(8px,env(safe-area-inset-bottom))]">
          {primaryItems.slice(0, 2).map(renderPrimaryItem)}
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className={"admin-mobile-nav-center-trigger " + (open ? "is-open" : "")}
            aria-expanded={open}
            aria-haspopup="dialog"
            aria-label={open ? "Fechar central de módulos" : "Abrir central de módulos"}
          >
            {open ? <X className="h-5 w-5" /> : <Grid2X2 className="h-5 w-5" />}
            <span>Menu</span>
          </button>
          {primaryItems.slice(2).map(renderPrimaryItem)}
        </div>
      </nav>
    </>
  );
}
