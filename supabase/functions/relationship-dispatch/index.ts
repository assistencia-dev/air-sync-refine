import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.110.8";
import { isAllowedPushEndpoint } from "../_shared/push-endpoint.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const FROM_EMAIL = Deno.env.get("RELATIONSHIP_FROM_EMAIL") ?? "";
const ADMIN_EMAIL = Deno.env.get("RELATIONSHIP_ADMIN_EMAIL") ?? "";
const SITE_URL = (Deno.env.get("RELATIONSHIP_SITE_URL") ?? "https://air-sync-refine.lovable.app").replace(/\/+$/, "");
const VAPID_PUBLIC = Deno.env.get("RELATIONSHIP_VAPID_PUBLIC_KEY") ?? "";
const VAPID_PRIVATE = Deno.env.get("RELATIONSHIP_VAPID_PRIVATE_KEY") ?? "";
const VAPID_SUBJECT = Deno.env.get("RELATIONSHIP_VAPID_SUBJECT") ?? "";
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] ?? char);
}
function paragraph(value: unknown) {
  return escapeHtml(value).split(/\r?\n/).map((line) => "<p style='margin:0 0 10px'>" + line + "</p>").join("");
}
function emailTemplate(title: string, content: string, footer: string) {
  return "<!doctype html><html><body style='margin:0;background:#f4f7fb;font-family:Arial,sans-serif;color:#14243d'>" +
    "<table role='presentation' width='100%' cellspacing='0' cellpadding='0' style='padding:28px 12px'><tr><td align='center'>" +
    "<table role='presentation' width='600' cellspacing='0' cellpadding='0' style='max-width:600px;width:100%;background:#fff;border:1px solid #e2e8f0;border-radius:14px'>" +
    "<tr><td style='padding:22px 26px;background:#102b4c;color:#fff;border-radius:14px 14px 0 0;font-weight:bold'>DBS AIR</td></tr>" +
    "<tr><td style='padding:26px'><h1 style='font-size:21px;margin:0 0 18px'>" + escapeHtml(title) + "</h1>" + content + "</td></tr>" +
    "<tr><td style='padding:18px 26px;border-top:1px solid #e2e8f0;color:#64748b;font-size:12px'>" + footer + "</td></tr>" +
    "</table></td></tr></table></body></html>";
}
function renderEmail(event: Record<string, any>) {
  const payload = event.payload ?? {};
  const type = String(event.event_type ?? "");
  if (type === "new_lead") {
    const content = "<p>Um novo contato chegou pelo portal DBS Air.</p><p><b>Nome:</b> " + escapeHtml(payload.name) +
      "</p><p><b>Empresa:</b> " + escapeHtml(payload.company || "Não informada") +
      "</p><p><b>E-mail:</b> " + escapeHtml(payload.email) +
      "</p><p><b>Telefone:</b> " + escapeHtml(payload.phone || "Não informado") +
      "</p><p><b>Origem:</b> " + escapeHtml(payload.source) +
      "</p><p><a href='" + SITE_URL + "/relacionamento' style='display:inline-block;padding:12px 18px;background:#1769d1;color:#fff;text-decoration:none;border-radius:8px'>Abrir Relacionamento</a></p>";
    return { to: ADMIN_EMAIL, subject: event.subject, html: emailTemplate("Novo contato interessado", content, "Alerta interno do DBS Air.") };
  }
  if (type === "visitor_message") {
    const content = "<p>Uma nova mensagem chegou do site DBS Air.</p><p><b>Nome:</b> " + escapeHtml(payload.name) +
      "</p><p><b>Empresa:</b> " + escapeHtml(payload.company || "Não informada") +
      "</p><p><b>E-mail:</b> " + escapeHtml(payload.email) +
      "</p><p><b>Assunto:</b> " + escapeHtml(payload.subject) +
      "</p>" + paragraph(payload.message) +
      "<p><a href='" + SITE_URL + "/relacionamento' style='display:inline-block;padding:12px 18px;background:#1769d1;color:#fff;text-decoration:none;border-radius:8px'>Responder na Inbox</a></p>";
    return { to: ADMIN_EMAIL, subject: event.subject, html: emailTemplate("Nova mensagem de visitante", content, "Alerta interno do DBS Air.") };
  }
  if (type === "conversation_reply") {
    const accessPurpose = payload.access_purpose === "email_access";
    const content = "<p>Olá, " + escapeHtml(payload.contact_name || "tudo bem?") + ".</p>" +
      (accessPurpose
        ? "<p>Para confirmar que este e-mail é seu e abrir a conversa com a DBS Air, use o botão abaixo.</p>"
        : "<p>A equipe DBS Air respondeu sua conversa <b>" + escapeHtml(payload.subject || "") + "</b>:</p>") +
      paragraph(payload.message) +
      "<p><a href='" + SITE_URL + "/site?relationship_access=" + encodeURIComponent(String(payload.access_token || "")) + "' style='display:inline-block;padding:12px 18px;background:#1769d1;color:#fff;text-decoration:none;border-radius:8px'>" +
      (accessPurpose ? "Confirmar e abrir conversa" : "Continuar conversa com a DBS") + "</a></p>";
    return { to: event.recipient_email, subject: event.subject, html: emailTemplate(accessPurpose ? "Acesse sua conversa com a DBS" : "A DBS Air respondeu", content, "Você recebeu este e-mail porque entrou em contato com a DBS Air.") };
  }
  if (type === "email_verification") {
    const content = "<p>Olá, " + escapeHtml(payload.name || "") + ".</p><p>Confirme seu endereço para receber novidades e comunicados da DBS Air.</p>" +
      "<p><a href='" + escapeHtml(payload.verification_url) + "' style='display:inline-block;padding:12px 18px;background:#1769d1;color:#fff;text-decoration:none;border-radius:8px'>Confirmar e-mail</a></p>" +
      "<p>O link expira em 24 horas.</p>";
    const unsubscribe = escapeHtml(payload.unsubscribe_url || "");
    return { to: event.recipient_email, subject: event.subject, html: emailTemplate("Confirme seu e-mail", content, "Não deseja receber novidades? <a href='" + unsubscribe + "'>Cancelar inscrição</a>.") };
  }
  if (type === "campaign") {
    const cta = payload.cta_url
      ? "<p><a href='" + escapeHtml(payload.cta_url) + "' style='display:inline-block;padding:12px 18px;background:#1769d1;color:#fff;text-decoration:none;border-radius:8px'>" + escapeHtml(payload.cta_text || "Saiba mais") + "</a></p>"
      : "";
    const content = "<p>Olá, " + escapeHtml(payload.name || "") + ".</p>" + paragraph(payload.body) + cta;
    const unsubscribe = escapeHtml(payload.unsubscribe_url || "");
    return { to: event.recipient_email, subject: event.subject, html: emailTemplate(payload.title || event.subject, content, "Você recebe esta mensagem porque autorizou comunicados da DBS Air. <a href='" + unsubscribe + "'>Cancelar inscrição</a>.") };
  }
  return null;
}
async function authorize(request: Request) {
  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return { ok: false as const, status: 401, error: "unauthorized" };
  if (SERVICE_KEY && token === SERVICE_KEY) return { ok: true as const, internal: true };
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return { ok: false as const, status: 401, error: "unauthorized" };
  const { data: profile, error: profileError } = await supabase.from("users")
    .select("id,role_key,status").eq("auth_id", data.user.id).maybeSingle();
  if (profileError || !profile || profile.status !== "ativo" || profile.role_key !== "SUPER_ADMIN") {
    return { ok: false as const, status: 403, error: "super_admin_required" };
  }
  return { ok: true as const, internal: false };
}

async function dispatchEmail(limit: number) {
  const { data: rows, error } = await supabase.from("relationship_email_outbox")
    .select("*").eq("status", "pending").lte("available_at", new Date().toISOString())
    .order("created_at", { ascending: true }).limit(limit);
  if (error) throw new Error("email_queue_read_failed:" + error.message);
  let sent = 0;
  let failed = 0;
  for (const row of rows ?? []) {
    const workerId = crypto.randomUUID();
    const { data: claimed, error: claimError } = await supabase.from("relationship_email_outbox")
      .update({ status: "processing", worker_id: workerId, attempts: Number(row.attempts ?? 0) + 1 })
      .eq("id", row.id).eq("status", "pending").select("*").maybeSingle();
    if (claimError || !claimed) continue;
    if (!RESEND_API_KEY || !FROM_EMAIL) {
      await supabase.from("relationship_email_outbox").update({
        status: "failed", worker_id: null, last_error: !RESEND_API_KEY ? "RESEND_API_KEY_missing" : "RELATIONSHIP_FROM_EMAIL_missing",
      }).eq("id", row.id).eq("status", "processing").eq("worker_id", workerId);
      failed++;
      continue;
    }
    const rendered = renderEmail(claimed);
    const recipient = claimed.recipient_email || (["new_lead", "visitor_message"].includes(claimed.event_type) ? ADMIN_EMAIL : "");
    if (!rendered || !recipient) {
      await supabase.from("relationship_email_outbox").update({
        status: "failed", worker_id: null, last_error: !recipient ? "recipient_missing" : "unsupported_event",
      }).eq("id", row.id).eq("status", "processing").eq("worker_id", workerId);
      failed++;
      continue;
    }
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: "Bearer " + RESEND_API_KEY,
          "content-type": "application/json",
          "Idempotency-Key": String(claimed.idempotency_key).slice(0, 256),
        },
        body: JSON.stringify({ from: FROM_EMAIL, to: [recipient], subject: rendered.subject, html: rendered.html }),
        signal: AbortSignal.timeout(15000),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error("resend_" + response.status + ":" + String(result.message ?? result.name ?? "request_failed").slice(0, 300));
      const { error: updateError } = await supabase.from("relationship_email_outbox").update({
        status: "sent", provider_message_id: result.id ?? null, sent_at: new Date().toISOString(),
        worker_id: null, last_error: null,
      }).eq("id", row.id).eq("status", "processing").eq("worker_id", workerId);
      if (updateError) throw new Error("email_sent_but_status_update_failed:" + updateError.message);
      sent++;
    } catch (error) {
      const attempts = Number(claimed.attempts ?? 1);
      const delay = Math.min(3600, 30 * (2 ** Math.min(attempts, 6)));
      await supabase.from("relationship_email_outbox").update({
        status: "failed", worker_id: null, last_error: String(error).slice(0, 500),
        available_at: new Date(Date.now() + delay * 1000).toISOString(),
      }).eq("id", row.id).eq("status", "processing").eq("worker_id", workerId);
      failed++;
    }
  }
  return { selected: rows?.length ?? 0, sent, failed };
}

async function dispatchPush(limit: number) {
  if (!VAPID_PUBLIC || !VAPID_PRIVATE || !VAPID_SUBJECT) return { selected: 0, sent: 0, failed: 0, skipped: "vapid_not_configured" };
  const module = await import("npm:web-push@3.6.7");
  const webPush = module.default ?? module;
  webPush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
  const { data: rows, error } = await supabase.from("relationship_push_outbox")
    .select("*,relationship_subscriptions!inner(id,contact_id,endpoint,p256dh,auth_key,active)")
    .eq("status", "pending").eq("relationship_subscriptions.active", true)
    .lte("available_at", new Date().toISOString()).order("created_at").limit(limit);
  if (error) throw new Error("push_queue_read_failed:" + error.message);
  let sent = 0;
  let failed = 0;
  for (const row of rows ?? []) {
    const workerId = crypto.randomUUID();
    const { data: claimed } = await supabase.from("relationship_push_outbox")
      .update({ status: "processing", worker_id: workerId, attempts: Number(row.attempts ?? 0) + 1 })
      .eq("id", row.id).eq("status", "pending").select("id").maybeSingle();
    if (!claimed) continue;
    const sub = row.relationship_subscriptions;
    try {
      if (!isAllowedPushEndpoint(sub.endpoint)) {
        // Defense in depth: never let a stored or legacy subscription reach an arbitrary URL.
        await supabase.from("relationship_subscriptions").update({ active: false })
          .eq("id", sub.id).eq("contact_id", sub.contact_id).eq("channel", "push");
        await supabase.from("relationship_contact_consents").update({
          granted: false, withdrawn_at: new Date().toISOString(),
        }).eq("contact_id", sub.contact_id).eq("channel", "browser_push");
        throw new Error("invalid_push_endpoint");
      }
      await webPush.sendNotification({
        endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_key },
      }, JSON.stringify(row.payload));
      await supabase.from("relationship_push_outbox").update({
        status: "sent", sent_at: new Date().toISOString(), worker_id: null, last_error: null,
      }).eq("id", row.id).eq("worker_id", workerId);
      sent++;
    } catch (error) {
      const message = String(error).slice(0, 500);
      const statusCode = Number((error as { statusCode?: number })?.statusCode ?? 0);
      if (statusCode === 404 || statusCode === 410) {
        await supabase.from("relationship_subscriptions").update({ active: false }).eq("id", sub.id);
        await supabase.from("relationship_contact_consents").update({
          granted: false, withdrawn_at: new Date().toISOString(),
        }).eq("contact_id", sub.contact_id).eq("channel", "browser_push");
      }
      await supabase.from("relationship_push_outbox").update({
        status: "failed", worker_id: null, last_error: message,
        available_at: new Date(Date.now() + 300000).toISOString(),
      }).eq("id", row.id).eq("worker_id", workerId);
      failed++;
    }
  }
  return { selected: rows?.length ?? 0, sent, failed };
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ ok: false, error: "service_unavailable" }, 503);
  const auth = await authorize(request);
  if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

  let input: Record<string, unknown> = {};
  try { input = await request.json(); } catch { /* safe default batch */ }
  const limit = Math.max(1, Math.min(100, Math.trunc(Number(input.limit ?? 50)) || 50));
  try {
    const [email, push] = await Promise.all([dispatchEmail(limit), dispatchPush(limit)]);
    return json({ ok: email.failed === 0 && push.failed === 0, email, push });
  } catch (error) {
    console.error("[relationship-dispatch] failed", String(error));
    return json({ ok: false, error: "dispatch_failed", message: String(error).slice(0, 300) }, 500);
  }
});
