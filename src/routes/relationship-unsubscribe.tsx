import { createFileRoute } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2, MailX, ShieldCheck } from "lucide-react";
import { unsubscribeRelationshipEmail } from "@/lib/relationship.functions";

export const Route = createFileRoute("/relationship-unsubscribe")({
  validateSearch: (search: Record<string, unknown>): { email?: string; signature?: string } => ({
    email: typeof search.email === "string" ? search.email : undefined,
    signature: typeof search.signature === "string" ? search.signature : undefined,
  }),
  head: () => ({ meta: [{ title: "Preferências de e-mail | DBS Air" }, { name: "robots", content: "noindex" }] }),
  component: RelationshipUnsubscribePage,
});

function RelationshipUnsubscribePage() {
  const { email, signature } = Route.useSearch();
  const mutation = useMutation({
    mutationFn: () => unsubscribeRelationshipEmail({ data: { email: email ?? "", signature: signature ?? "" } }),
  });
  const validLink = Boolean(email && signature);

  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 p-5">
      <section className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-7 text-center shadow-sm">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-blue-50 text-blue-700"><MailX className="h-6 w-6"/></div>
        <h1 className="mt-4 text-xl font-bold text-slate-900">Preferências de comunicação DBS</h1>
        {mutation.isSuccess ? <>
          <CheckCircle2 className="mx-auto mt-5 h-8 w-8 text-emerald-600"/>
          <p className="mt-3 text-sm text-slate-700">O endereço <strong>{email}</strong> foi removido da lista de novidades por e-mail.</p>
          <p className="mt-2 text-xs text-slate-500">Mensagens transacionais sobre conversas que você iniciou poderão continuar sendo enviadas.</p>
        </> : <>
          <p className="mt-3 text-sm leading-6 text-slate-600">Você pode cancelar o recebimento de novidades e publicações por e-mail. Isso não encerra conversas ou chamados que você iniciou.</p>
          {!validLink && <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-xs text-rose-700">O link está incompleto. Utilize o link original recebido por e-mail.</p>}
          {mutation.isError && <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-xs text-rose-700">{mutation.error instanceof Error ? mutation.error.message : "Não foi possível atualizar sua preferência."}</p>}
          <button type="button" disabled={!validLink || mutation.isPending} onClick={() => mutation.mutate()} className="mt-5 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-bold text-white disabled:opacity-50">
            <ShieldCheck className="h-4 w-4"/>{mutation.isPending ? "Atualizando…" : "Cancelar novidades por e-mail"}
          </button>
        </>}
        <p className="mt-6 text-[10px] text-slate-400">DBS Air · Relacionamento</p>
      </section>
    </main>
  );
}
