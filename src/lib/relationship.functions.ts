import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { DBS_SUPABASE_URL } from "@/integrations/supabase/project-config";

type AdminContext = { userId: string; supabase: any };
type RadarResult = {
  company: string;
  website: string;
  domain?: string;
  email: string | null;
  phone: string | null;
  context_snippet: string;
  search_keyword: string;
  source_url: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/i;
const ALLOWED_FUNNEL = ["new", "qualified", "meeting", "proposal", "won", "lost"] as const;
const BLOCKED_CATEGORIES = ["job_board", "news", "directory", "competitor", "other"] as const;

function normalizeEmail(value: string | null | undefined) {
  const email = String(value ?? "").trim().toLowerCase();
  return email && EMAIL_RE.test(email) ? email : null;
}

function normalizeDomain(value: string | null | undefined) {
  const input = String(value ?? "").trim().toLowerCase();
  if (!input) return null;
  try {
    const host = new URL(input.startsWith("http://") || input.startsWith("https://") ? input : `https://${input}`).hostname;
    return host.replace(/^www\./, "").replace(/\.$/, "");
  } catch {
    return input.replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0].replace(/:\d+$/, "") || null;
  }
}

function domainMatches(domain: string | null, blocked: string) {
  if (!domain) return false;
  const normalized = normalizeDomain(blocked);
  return !!normalized && (domain === normalized || domain.endsWith(`.${normalized}`));
}

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] ?? char);
}

function htmlEmail(title: string, body: string, ctaText?: string | null, ctaUrl?: string | null, unsubscribeUrl?: string | null) {
  const safeTitle = escapeHtml(title);
  const safeBody = escapeHtml(body).replace(/\n/g, "<br>");
  const button = ctaText && ctaUrl && /^https:\/\//i.test(ctaUrl)
    ? `<p style="margin:28px 0"><a href="${escapeHtml(ctaUrl)}" style="background:#1769D1;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:700">${escapeHtml(ctaText)}</a></p>`
    : "";
  const unsubscribe = unsubscribeUrl && /^https:\/\//i.test(unsubscribeUrl) ? `<p style="margin-top:12px;font-size:11px;color:#64748B">Você pode <a href="${escapeHtml(unsubscribeUrl)}" style="color:#2563EB">cancelar o recebimento de novidades por e-mail</a>.</p>` : "";
  return `<!doctype html><html><body style="margin:0;background:#F8FAFC;font-family:Arial,sans-serif;color:#172B4D"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:28px 12px"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;border:1px solid #E2E8F0;border-radius:14px;padding:30px"><tr><td><div style="font-size:12px;font-weight:700;letter-spacing:2px;color:#1769D1">DBS AIR</div><h1 style="font-size:22px;margin:16px 0;color:#172B4D">${safeTitle}</h1><div style="font-size:15px;line-height:1.7;color:#475569">${safeBody}</div>${button}${unsubscribe}<p style="margin-top:30px;font-size:12px;color:#94A3B8">Mensagem automática do DBS Air · Relacionamento</p></td></tr></table></td></tr></table></body></html>`;
}

async function createEmailUnsubscribeSignature(email: string) {
  const secret = process.env.RELATIONSHIP_INTERNAL_SECRET;
  if (!secret) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(email));
  return Array.from(new Uint8Array(signature)).map((value) => value.toString(16).padStart(2, "0")).join("");
}
async function createEmailUnsubscribeUrl(email: string) {
  const signature = await createEmailUnsubscribeSignature(email);
  if (!signature) return null;
  return `https://air-sync-refine.lovable.app/relationship-unsubscribe?email=${encodeURIComponent(email)}&signature=${signature}`;
}
async function hashToken(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest)).map((value) => value.toString(16).padStart(2, "0")).join("");
}

async function requireSuperAdmin(context: AdminContext) {
  const supabaseAdmin: any = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const { data: user, error } = await supabaseAdmin
    .from("users")
    .select("id,auth_id,full_name,username,email,role_key,status")
    .eq("auth_id", context.userId)
    .maybeSingle();
  if (error || !user || user.status !== "ativo") throw new Error("Perfil administrativo não encontrado ou inativo.");
  if (user.role_key !== "SUPER_ADMIN") throw new Error("Apenas o Super Admin pode acessar o módulo Relacionamento.");
  return { db: supabaseAdmin as any, user };
}

async function queueEmail(db: any, input: {
  to: string; subject: string; html: string; kind: "new_lead" | "thread_reply" | "publication";
  contactId?: string | null; threadId?: string | null; publicationId?: string | null;
}) {
  const idempotencyKey = `relationship-${input.kind}-${crypto.randomUUID()}`;
  const { data, error } = await db.from("relationship_email_outbox").insert({
    to_email: input.to,
    subject: input.subject,
    html_body: input.html,
    message_kind: input.kind,
    contact_id: input.contactId ?? null,
    thread_id: input.threadId ?? null,
    publication_id: input.publicationId ?? null,
    idempotency_key: idempotencyKey,
  }).select("id").single();
  if (error || !data) {
    console.error("[Relationship] Não foi possível registrar e-mail na fila:", error?.message);
    return { queued: false, id: null };
  }
  const delivery = await dispatchEmailOutbox(data.id);
  return { queued: true, id: data.id, dispatched: delivery.dispatched };
}

async function dispatchEmailOutbox(outboxId: string) {
  const secret = process.env.RELATIONSHIP_INTERNAL_SECRET;
  if (!secret) return { dispatched: false, reason: "RELATIONSHIP_INTERNAL_SECRET não configurado" };
  try {
    const response = await fetch(`${DBS_SUPABASE_URL}/functions/v1/send-email-notification`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-relationship-secret": secret },
      body: JSON.stringify({ outboxId }),
    });
    if (!response.ok) {
      console.error("[Relationship] Falha ao acionar Resend:", response.status);
      return { dispatched: false, reason: `HTTP ${response.status}` };
    }
    return { dispatched: true };
  } catch (error) {
    console.error("[Relationship] Falha de conexão com Edge Function de e-mail:", error);
    return { dispatched: false, reason: "edge_function_unreachable" };
  }
}

async function dispatchPush(publicationId: string) {
  const secret = process.env.RELATIONSHIP_INTERNAL_SECRET;
  if (!secret) return { dispatched: false, reason: "RELATIONSHIP_INTERNAL_SECRET não configurado" };
  try {
    const response = await fetch(`${DBS_SUPABASE_URL}/functions/v1/send-relationship-push`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-relationship-secret": secret },
      body: JSON.stringify({ publicationId }),
    });
    const body = await response.json().catch(() => ({}));
    return { dispatched: response.ok, result: body };
  } catch {
    return { dispatched: false, reason: "push_function_unreachable" };
  }
}

/** Visitante: cria lead/conversa sem acesso direto às tabelas do banco. */
export const startPublicRelationshipConversation = createServerFn({ method: "POST" })
  .validator((input: { name: string; email: string; company?: string; phone?: string; message: string; emailOptIn?: boolean; website?: string }) => {
    const name = String(input?.name ?? "").trim();
    const email = normalizeEmail(input?.email);
    const message = String(input?.message ?? "").trim();
    if (!name || name.length < 2 || name.length > 180) throw new Error("Informe seu nome.");
    if (!email) throw new Error("Informe um e-mail válido.");
    if (message.length < 5 || message.length > 4000) throw new Error("Escreva uma mensagem de 5 a 4.000 caracteres.");
    if (String(input?.website ?? "").trim()) throw new Error("Não foi possível validar o envio.");
    return {
      name, email, message, company: String(input.company ?? "").trim().slice(0, 180),
      phone: String(input.phone ?? "").trim().slice(0, 60),
      emailOptIn: input.emailOptIn === true,
    };
  })
  .handler(async ({ data }) => {
    const supabaseAdmin: any = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const token = `${crypto.randomUUID()}.${crypto.randomUUID()}`;
    const tokenHash = await hashToken(token);
    const now = new Date().toISOString();

    let contact: any = null;
    const { data: existing, error: existingError } = await supabaseAdmin
      .from("relationship_contacts")
      .select("id,full_name,email,company_name,email_opt_in")
      .eq("email_normalized", data.email)
      .maybeSingle();
    if (existingError) throw new Error("Não foi possível consultar o contato. Tente novamente.");

    if (existing) {
      contact = existing;
      const update: Record<string, unknown> = { updated_at: now };
      if (data.company) update.company_name = data.company;
      if (data.phone) update.phone = data.phone;
      if (data.emailOptIn && !existing.email_opt_in) {
        update.email_opt_in = true;
        update.email_opt_in_at = now;
        update.email_opt_in_source = "site_widget";
      }
      await supabaseAdmin.from("relationship_contacts").update(update).eq("id", existing.id);
    } else {
      const { data: inserted, error } = await supabaseAdmin.from("relationship_contacts").insert({
        full_name: data.name,
        email: data.email,
        email_normalized: data.email,
        company_name: data.company || null,
        phone: data.phone || null,
        source_type: "website",
        funnel_status: "new",
        email_opt_in: data.emailOptIn,
        email_opt_in_at: data.emailOptIn ? now : null,
        email_opt_in_source: data.emailOptIn ? "site_widget" : null,
      }).select("id,full_name,email,company_name").single();
      if (error || !inserted) throw new Error("Não foi possível registrar seu contato. Tente novamente.");
      contact = inserted;
    }

    const recentSince = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const { count: recentThreads, error: rateError } = await supabaseAdmin.from("relationship_threads")
      .select("id", { count: "exact", head: true }).eq("contact_id", contact.id).gte("created_at", recentSince);
    if (rateError) console.error("[Relationship] Falha na verificação de frequência do chat:", rateError.message);
    if ((recentThreads ?? 0) >= 5) throw new Error("Recebemos várias mensagens recentes deste e-mail. Aguarde alguns minutos para enviar outra conversa.");

    const subject = data.company ? `Contato pelo site — ${data.company}` : "Novo contato pelo site DBS Air";
    const { data: thread, error: threadError } = await supabaseAdmin.from("relationship_threads").insert({
      contact_id: contact.id,
      subject,
      thread_type: "commercial",
      status: "open",
      priority: "normal",
      public_access_token_hash: tokenHash,
    }).select("id").single();
    if (threadError || !thread) throw new Error("O contato foi registrado, mas não foi possível abrir a conversa. Tente novamente.");

    const { error: messageError } = await supabaseAdmin.from("relationship_messages").insert({
      thread_id: thread.id,
      sender_type: "visitor",
      sender_name: data.name,
      body: data.message,
      is_internal_note: false,
    });
    if (messageError) {
      await supabaseAdmin.from("relationship_threads").delete().eq("id", thread.id);
      throw new Error("Não foi possível registrar sua mensagem. Tente novamente.");
    }

    const adminEmail = process.env.RELATIONSHIP_ADMIN_EMAIL;
    if (adminEmail && EMAIL_RE.test(adminEmail)) {
      const content = [
        `Novo contato recebido pelo site DBS Air.`,
        `Nome: ${data.name}`,
        `E-mail: ${data.email}`,
        `Empresa: ${data.company || "Não informada"}`,
        `Telefone: ${data.phone || "Não informado"}`,
        `Mensagem: ${data.message}`,
      ].join("\n");
      await queueEmail(supabaseAdmin, {
        to: adminEmail,
        subject: "Novo lead recebido pelo DBS Air",
        html: htmlEmail("Novo contato recebido", content, "Abrir Relacionamento", "https://air-sync-refine.lovable.app/admin?tab=relationship"),
        kind: "new_lead",
        contactId: contact.id,
        threadId: thread.id,
      });
    }

    return {
      ok: true,
      threadId: thread.id,
      accessToken: token,
      contactName: contact.full_name ?? data.name,
      message: "Sua mensagem foi enviada. A equipe DBS poderá continuar esta conversa por aqui e pelo e-mail informado.",
    };
  });

/** Visitante: resposta autenticada por token aleatório vinculado a esta conversa. */
export const replyPublicRelationshipConversation = createServerFn({ method: "POST" })
  .validator((input: { threadId: string; accessToken: string; message: string; website?: string }) => {
    const message = String(input?.message ?? "").trim();
    if (!input?.threadId || !input?.accessToken || message.length < 1 || message.length > 4000) throw new Error("Mensagem ou conversa inválida.");
    if (String(input?.website ?? "").trim()) throw new Error("Não foi possível validar o envio.");
    return { threadId: input.threadId, accessToken: input.accessToken, message };
  })
  .handler(async ({ data }) => {
    const supabaseAdmin: any = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const hash = await hashToken(data.accessToken);
    const { data: thread, error } = await supabaseAdmin
      .from("relationship_threads")
      .select("id,contact_id,status,public_access_token_hash")
      .eq("id", data.threadId)
      .eq("public_access_token_hash", hash)
      .maybeSingle();
    if (error || !thread) throw new Error("Conversa não encontrada. Reabra o chat para iniciar um novo contato.");
    if (thread.status === "resolved") throw new Error("Esta conversa foi encerrada. Inicie um novo contato.");
    const recentSince = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const { count: recentMessages, error: rateError } = await supabaseAdmin.from("relationship_messages")
      .select("id", { count: "exact", head: true }).eq("thread_id", thread.id).gte("created_at", recentSince);
    if (rateError) console.error("[Relationship] Falha na verificação de frequência de mensagens:", rateError.message);
    if ((recentMessages ?? 0) >= 15) throw new Error("Você enviou várias mensagens em sequência. Aguarde alguns minutos.");
    const { data: contact } = await supabaseAdmin.from("relationship_contacts").select("full_name").eq("id", thread.contact_id).maybeSingle();
    const { error: insertError } = await supabaseAdmin.from("relationship_messages").insert({
      thread_id: thread.id, sender_type: "visitor", sender_name: contact?.full_name ?? "Visitante", body: data.message,
    });
    if (insertError) throw new Error("Não foi possível enviar a mensagem.");
    await supabaseAdmin.from("relationship_threads").update({ last_message_at: new Date().toISOString(), status: "open" }).eq("id", thread.id);
    const adminEmail = process.env.RELATIONSHIP_ADMIN_EMAIL;
    const recentEmailSince = new Date(Date.now() - 90 * 1000).toISOString();
    const { count: recentAlerts } = await supabaseAdmin.from("relationship_email_outbox")
      .select("id", { count: "exact", head: true }).eq("thread_id", thread.id).eq("message_kind", "new_lead").gte("created_at", recentEmailSince);
    if (adminEmail && EMAIL_RE.test(adminEmail) && (recentAlerts ?? 0) === 0) {
      await queueEmail(supabaseAdmin, {
        to: adminEmail,
        subject: "Nova mensagem no Relacionamento DBS Air",
        html: htmlEmail("Nova mensagem recebida", data.message, "Responder no painel", "https://air-sync-refine.lovable.app/admin?tab=relationship"),
        kind: "new_lead",
        contactId: thread.contact_id,
        threadId: thread.id,
      });
    }
    return { ok: true };
  });

/** Visitante: salva somente uma inscrição Push após gesto explícito e token da conversa. */
export const savePublicPushSubscription = createServerFn({ method: "POST" })
  .validator((input: { threadId: string; accessToken: string; subscription: { endpoint: string; expirationTime?: number | null; keys: { p256dh: string; auth: string } } }) => {
    if (!input?.threadId || !input?.accessToken || !input?.subscription?.endpoint || !input?.subscription?.keys?.p256dh || !input?.subscription?.keys?.auth) throw new Error("Inscrição de notificações inválida.");
    if (!input.subscription.endpoint.startsWith("https://")) throw new Error("Endpoint de notificações inválido.");
    return input;
  })
  .handler(async ({ data }) => {
    const supabaseAdmin: any = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const tokenHash = await hashToken(data.accessToken);
    const { data: thread } = await supabaseAdmin.from("relationship_threads")
      .select("id,contact_id").eq("id", data.threadId).eq("public_access_token_hash", tokenHash).maybeSingle();
    if (!thread) throw new Error("A conversa não foi validada.");
    const { error } = await supabaseAdmin.from("relationship_push_subscriptions").upsert({
      contact_id: thread.contact_id,
      endpoint: data.subscription.endpoint,
      p256dh: data.subscription.keys.p256dh,
      auth: data.subscription.keys.auth,
      expiration_time: data.subscription.expirationTime ?? null,
      revoked_at: null,
    }, { onConflict: "endpoint" });
    if (error) throw new Error("Não foi possível salvar a autorização de notificações.");
    return { ok: true };
  });

/** Cliente autenticado: abre conversa ligada ao usuário atual sem mudar o portal/chamados. */
export const startAuthenticatedRelationshipConversation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { subject: string; message: string; threadType?: "commercial" | "support" | "customer_success" }) => {
    const subject = String(input?.subject ?? "").trim().slice(0, 180);
    const message = String(input?.message ?? "").trim();
    if (subject.length < 3 || message.length < 5 || message.length > 4000) throw new Error("Informe o assunto e uma mensagem válida.");
    return { subject, message, threadType: input.threadType ?? "support" };
  })
  .handler(async ({ context, data }) => {
    const supabaseAdmin: any = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: user, error: userError } = await supabaseAdmin.from("users")
      .select("id,full_name,email,company_id,role_key,status")
      .eq("auth_id", context.userId).maybeSingle();
    if (userError || !user || user.status !== "ativo" || !["GESTOR_CONTA", "GESTOR_REGIONAL", "CLIENTE_PF"].includes(user.role_key)) throw new Error("Somente usuários de clientes ativos podem iniciar conversas pelo portal.");
    const email = normalizeEmail(user.email);
    if (!email) throw new Error("Seu cadastro não possui e-mail válido. Atualize seus dados com a DBS.");
    let { data: contact } = await supabaseAdmin.from("relationship_contacts")
      .select("id,full_name").eq("email_normalized", email).maybeSingle();
    if (!contact) {
      const { data: created, error } = await supabaseAdmin.from("relationship_contacts").insert({
        full_name: user.full_name ?? email,
        email, email_normalized: email, source_type: "existing_client",
        linked_user_id: user.id, linked_company_id: user.company_id,
        funnel_status: "won",
      }).select("id,full_name").single();
      if (error || !created) throw new Error("Não foi possível vincular seu contato ao Relacionamento.");
      contact = created;
    } else {
      await supabaseAdmin.from("relationship_contacts").update({
        linked_user_id: user.id, linked_company_id: user.company_id, source_type: "existing_client", updated_at: new Date().toISOString(),
      }).eq("id", contact.id);
    }
    const { data: thread, error: threadError } = await supabaseAdmin.from("relationship_threads").insert({
      contact_id: contact.id, subject: data.subject, thread_type: data.threadType, status: "open",
    }).select("id").single();
    if (threadError || !thread) throw new Error("Não foi possível abrir sua conversa.");
    const { error: messageError } = await supabaseAdmin.from("relationship_messages").insert({
      thread_id: thread.id, sender_type: "client", sender_user_id: user.id, sender_name: user.full_name ?? "Cliente", body: data.message,
    });
    if (messageError) throw new Error("Não foi possível registrar sua mensagem.");
    const adminEmail = process.env.RELATIONSHIP_ADMIN_EMAIL;
    if (adminEmail && EMAIL_RE.test(adminEmail)) {
      await queueEmail(supabaseAdmin, {
        to: adminEmail, subject: "Novo contato de cliente no DBS Air",
        html: htmlEmail("Novo contato de cliente", `Cliente: ${user.full_name ?? email}\nAssunto: ${data.subject}\nMensagem: ${data.message}`, "Abrir Relacionamento", "https://air-sync-refine.lovable.app/admin?tab=relationship"),
        kind: "new_lead", contactId: contact.id, threadId: thread.id,
      });
    }
    return { ok: true, threadId: thread.id };
  });

export const listMyRelationshipThreads = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const supabaseAdmin: any = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: user } = await supabaseAdmin.from("users").select("id,status").eq("auth_id", context.userId).maybeSingle();
    if (!user || user.status !== "ativo") throw new Error("Sessão inválida.");
    const { data: contacts, error: contactsError } = await supabaseAdmin.from("relationship_contacts").select("id").eq("linked_user_id", user.id);
    if (contactsError) throw new Error(contactsError.message);
    const ids = (contacts ?? []).map((item: any) => item.id);
    if (!ids.length) return [];
    const { data, error } = await supabaseAdmin.from("relationship_threads")
      .select("id,subject,thread_type,status,priority,last_message_at,created_at,relationship_messages(id,sender_type,sender_name,body,is_internal_note,created_at)")
      .in("contact_id", ids).order("last_message_at", { ascending: false }).limit(50);
    if (error) throw new Error(error.message);
    return (data ?? []).map((thread: any) => ({
      ...thread,
      relationship_messages: (thread.relationship_messages ?? []).filter((message: any) => !message.is_internal_note),
    }));
  });

export const replyAuthenticatedRelationshipThread = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { threadId: string; message: string }) => {
    const message = String(input?.message ?? "").trim();
    if (!input?.threadId || !message || message.length > 4000) throw new Error("Mensagem inválida.");
    return { threadId: input.threadId, message };
  })
  .handler(async ({ context, data }) => {
    const supabaseAdmin: any = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: user } = await supabaseAdmin.from("users").select("id,full_name,status").eq("auth_id", context.userId).maybeSingle();
    if (!user || user.status !== "ativo") throw new Error("Sessão inválida.");
    const { data: thread } = await supabaseAdmin.from("relationship_threads")
      .select("id,contact_id,status,relationship_contacts!inner(id,linked_user_id)")
      .eq("id", data.threadId).maybeSingle();
    const linkedUserId = (thread as any)?.relationship_contacts?.linked_user_id;
    if (!thread || linkedUserId !== user.id || thread.status === "resolved") throw new Error("Conversa indisponível para este usuário.");
    const { error } = await supabaseAdmin.from("relationship_messages").insert({
      thread_id: thread.id, sender_type: "client", sender_user_id: user.id, sender_name: user.full_name ?? "Cliente", body: data.message,
    });
    if (error) throw new Error("Não foi possível enviar a mensagem.");
    await supabaseAdmin.from("relationship_threads").update({ last_message_at: new Date().toISOString(), status: "open" }).eq("id", thread.id);
    const adminEmail = process.env.RELATIONSHIP_ADMIN_EMAIL;
    if (adminEmail && EMAIL_RE.test(adminEmail)) {
      await queueEmail(supabaseAdmin, {
        to: adminEmail, subject: "Nova resposta de cliente no DBS Air",
        html: htmlEmail("Nova resposta de cliente", data.message, "Abrir Relacionamento", "https://air-sync-refine.lovable.app/admin?tab=relationship"),
        kind: "new_lead", contactId: thread.contact_id, threadId: thread.id,
      });
    }
    return { ok: true };
  });

export const listRelationshipInbox = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await requireSuperAdmin(context);
    const { data, error } = await db.from("relationship_threads")
      .select("id,contact_id,subject,thread_type,status,priority,assigned_admin_user_id,related_ticket_id,last_message_at,created_at,relationship_contacts(id,full_name,email,company_name,phone,source_type,source_keyword,lead_score,funnel_status,linked_client_id,linked_user_id)")
      .order("last_message_at", { ascending: false }).limit(150);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const getRelationshipThread = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { threadId: string }) => {
    if (!input?.threadId) throw new Error("Conversa inválida.");
    return input;
  })
  .handler(async ({ context, data }) => {
    const { db } = await requireSuperAdmin(context);
    const { data: thread, error } = await db.from("relationship_threads")
      .select("*,relationship_contacts(*)").eq("id", data.threadId).maybeSingle();
    if (error || !thread) throw new Error("Conversa não encontrada.");
    const { data: messages, error: messagesError } = await db.from("relationship_messages")
      .select("id,sender_type,sender_user_id,sender_name,body,is_internal_note,created_at")
      .eq("thread_id", data.threadId).order("created_at", { ascending: true }).limit(500);
    if (messagesError) throw new Error(messagesError.message);
    return { ...thread, messages: messages ?? [] };
  });

export const sendRelationshipAdminMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { threadId: string; message: string; internalNote?: boolean }) => {
    const message = String(input?.message ?? "").trim();
    if (!input?.threadId || !message || message.length > 12000) throw new Error("Mensagem inválida.");
    return { threadId: input.threadId, message, internalNote: input.internalNote === true };
  })
  .handler(async ({ context, data }) => {
    const { db, user } = await requireSuperAdmin(context);
    const { data: thread, error } = await db.from("relationship_threads")
      .select("id,contact_id,subject,status,relationship_contacts(id,full_name,email,email_opt_in)")
      .eq("id", data.threadId).maybeSingle();
    if (error || !thread) throw new Error("Conversa não encontrada.");
    const contact = (thread as any).relationship_contacts;
    const { error: messageError } = await db.from("relationship_messages").insert({
      thread_id: thread.id, sender_type: "admin", sender_user_id: user.id, sender_name: user.full_name ?? user.username ?? "DBS",
      body: data.message, is_internal_note: data.internalNote,
    });
    if (messageError) throw new Error(messageError.message);
    await db.from("relationship_threads").update({ last_message_at: new Date().toISOString(), status: "in_progress", assigned_admin_user_id: user.id }).eq("id", thread.id);

    let emailQueued = false;
    if (!data.internalNote && contact?.email && EMAIL_RE.test(contact.email)) {
      const recentEmailSince = new Date(Date.now() - 90 * 1000).toISOString();
      const { count: recentReplies } = await db.from("relationship_email_outbox")
        .select("id", { count: "exact", head: true }).eq("thread_id", thread.id).eq("message_kind", "thread_reply").gte("created_at", recentEmailSince);
      if ((recentReplies ?? 0) === 0) {
      const queued = await queueEmail(db, {
        to: contact.email,
        subject: `A DBS respondeu sua conversa — ${thread.subject}`,
        html: htmlEmail("A DBS respondeu sua mensagem", data.message, "Continuar conversa", "https://air-sync-refine.lovable.app/site"),
        kind: "thread_reply",
        contactId: contact.id,
        threadId: thread.id,
      });
      emailQueued = queued.queued;
      }
    }
    return { ok: true, emailQueued };
  });

export const updateRelationshipThread = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { threadId: string; status?: string; priority?: string; threadType?: string }) => {
    if (!input?.threadId) throw new Error("Conversa inválida.");
    const allowedStatus = ["open", "in_progress", "waiting_contact", "resolved"];
    const allowedPriority = ["low", "normal", "high", "critical"];
    const allowedType = ["commercial", "support", "customer_success"];
    if (input.status && !allowedStatus.includes(input.status)) throw new Error("Status inválido.");
    if (input.priority && !allowedPriority.includes(input.priority)) throw new Error("Prioridade inválida.");
    if (input.threadType && !allowedType.includes(input.threadType)) throw new Error("Tipo inválido.");
    return input;
  })
  .handler(async ({ context, data }) => {
    const { db } = await requireSuperAdmin(context);
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (data.status) patch.status = data.status;
    if (data.priority) patch.priority = data.priority;
    if (data.threadType) patch.thread_type = data.threadType;
    const { error } = await db.from("relationship_threads").update(patch).eq("id", data.threadId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const listRelationshipContacts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await requireSuperAdmin(context);
    const { data, error } = await db.from("relationship_contacts")
      .select("id,full_name,email,company_name,website,phone,source_type,source_keyword,source_url,context_snippet,funnel_status,lead_score,email_opt_in,email_verified_at,linked_company_id,linked_client_id,linked_user_id,created_at,updated_at")
      .order("updated_at", { ascending: false }).limit(500);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const updateRelationshipContact = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { contactId: string; funnelStatus?: string; leadScore?: number; notes?: string }) => {
    if (!input?.contactId) throw new Error("Contato inválido.");
    if (input.funnelStatus && !ALLOWED_FUNNEL.includes(input.funnelStatus as any)) throw new Error("Etapa do pipeline inválida.");
    if (input.leadScore !== undefined && (!Number.isInteger(input.leadScore) || input.leadScore < 0 || input.leadScore > 100)) throw new Error("Pontuação deve ficar entre 0 e 100.");
    if (input.notes !== undefined && String(input.notes).length > 5000) throw new Error("Observação muito longa.");
    return input;
  })
  .handler(async ({ context, data }) => {
    const { db } = await requireSuperAdmin(context);
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (data.funnelStatus) patch.funnel_status = data.funnelStatus;
    if (data.leadScore !== undefined) patch.lead_score = data.leadScore;
    if (data.notes !== undefined) patch.notes = data.notes;
    const { error } = await db.from("relationship_contacts").update(patch).eq("id", data.contactId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const runRelationshipRadarSearch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { keyword: string; location?: string; limit?: number }) => {
    const keyword = String(input?.keyword ?? "").trim();
    const location = String(input?.location ?? "").trim();
    if (keyword.length < 2 || keyword.length > 180) throw new Error("Informe uma palavra-chave entre 2 e 180 caracteres.");
    if (location.length > 120) throw new Error("Localização muito longa.");
    return { keyword, location, limit: Math.max(1, Math.min(20, Math.trunc(input.limit ?? 10))) };
  })
  .handler(async ({ context, data }) => {
    const { db, user } = await requireSuperAdmin(context);
    const { data: response, error } = await context.supabase.functions.invoke("radar-leads-search", { body: data });
    if (error || !response?.ok) throw new Error(response?.error === "SEARCH_API_KEY_not_configured"
      ? "O Radar ainda não está configurado: falta SEARCH_API_KEY no Supabase."
      : response?.error ?? error?.message ?? "Não foi possível buscar oportunidades.");
    const results = Array.isArray(response.results) ? response.results as RadarResult[] : [];
    const { error: historyError } = await db.from("relationship_search_history").insert({
      keyword: data.keyword, location: data.location || null, results_count: results.length, created_by: user.id,
    });
    if (historyError) console.error("[Relationship] Falha ao salvar histórico do Radar:", historyError.message);
    return { ...response, results };
  });

export const listRelationshipRadarHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await requireSuperAdmin(context);
    const { data, error } = await db.from("relationship_search_history")
      .select("id,keyword,location,results_count,created_at").order("created_at", { ascending: false }).limit(30);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const listRelationshipBlockedDomains = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await requireSuperAdmin(context);
    const { data, error } = await db.from("relationship_blocked_domains")
      .select("id,domain,category,reason,created_at").order("domain");
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const saveRelationshipBlockedDomain = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { domain: string; category?: string; reason?: string }) => {
    const domain = normalizeDomain(input?.domain);
    const category = input?.category ?? "other";
    if (!domain || domain.length > 253 || domain.includes(" ")) throw new Error("Informe um domínio válido.");
    if (!BLOCKED_CATEGORIES.includes(category as any)) throw new Error("Categoria de domínio inválida.");
    return { domain, category, reason: String(input?.reason ?? "").trim().slice(0, 500) };
  })
  .handler(async ({ context, data }) => {
    const { db, user } = await requireSuperAdmin(context);
    const { error } = await db.from("relationship_blocked_domains").upsert({
      domain: data.domain, category: data.category, reason: data.reason || null, created_by: user.id,
    }, { onConflict: "domain" });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deleteRelationshipBlockedDomain = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { id: string }) => {
    if (!input?.id) throw new Error("Domínio inválido.");
    return input;
  })
  .handler(async ({ context, data }) => {
    const { db } = await requireSuperAdmin(context);
    const { error } = await db.from("relationship_blocked_domains").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const importRelationshipRadarLeads = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { keyword: string; results: RadarResult[]; temporaryExclusions?: string[] }) => {
    const keyword = String(input?.keyword ?? "").trim().slice(0, 180);
    if (!keyword || !Array.isArray(input?.results) || input.results.length < 1 || input.results.length > 50) throw new Error("Selecione de 1 a 50 oportunidades.");
    return { keyword, results: input.results, temporaryExclusions: (input.temporaryExclusions ?? []).map((value) => normalizeDomain(value)).filter(Boolean) as string[] };
  })
  .handler(async ({ context, data }) => {
    const { db } = await requireSuperAdmin(context);
    const { data: blockedRows, error: blockedError } = await db.from("relationship_blocked_domains").select("domain");
    if (blockedError) throw new Error(blockedError.message);
    const blocked = (blockedRows ?? []).map((item: any) => item.domain as string);
    const inserted: any[] = [];
    const duplicates: string[] = [];
    const excluded: string[] = [];

    for (const result of data.results) {
      const website = String(result.website ?? "").trim();
      const domain = normalizeDomain(website);
      const email = normalizeEmail(result.email);
      const isBlocked = blocked.some((item: string) => domainMatches(domain, item))
        || data.temporaryExclusions.some((item) => domainMatches(domain, item));
      if (!website || !domain || isBlocked) {
        excluded.push(String(result.company ?? website));
        continue;
      }

      let query = db.from("relationship_contacts").select("id,full_name").limit(1);
      if (email && domain) query = query.or(`email_normalized.eq.${email},website_normalized.eq.${domain}`);
      else if (email) query = query.eq("email_normalized", email);
      else query = query.eq("website_normalized", domain);
      const { data: found, error: findError } = await query.maybeSingle();
      if (findError) throw new Error(findError.message);
      if (found) {
        duplicates.push(String(result.company ?? domain));
        continue;
      }

      const { data: row, error: insertError } = await db.from("relationship_contacts").insert({
        full_name: String(result.company ?? "Empresa identificada").trim().slice(0, 180),
        email, email_normalized: email,
        website, website_normalized: domain,
        phone: String(result.phone ?? "").slice(0, 60) || null,
        source_type: "radar_keyword",
        source_keyword: data.keyword,
        source_url: String(result.source_url ?? website).slice(0, 1000),
        context_snippet: String(result.context_snippet ?? "").slice(0, 1600),
        funnel_status: "new",
        lead_score: 0,
        email_opt_in: false,
      }).select("id,full_name").maybeSingle();

      if (insertError?.code === "23505") {
        duplicates.push(String(result.company ?? domain));
      } else if (insertError) {
        throw new Error(insertError.message);
      } else if (row) inserted.push(row);
    }
    return { imported: inserted.length, duplicates, excluded, contacts: inserted };
  });

export const listRelationshipPublications = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await requireSuperAdmin(context);
    const { data, error } = await db.from("relationship_publications")
      .select("id,title,body,cta_text,cta_url,audience,status,published_at,created_at")
      .order("created_at", { ascending: false }).limit(100);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const saveRelationshipPublication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { id?: string; title: string; body: string; ctaText?: string; ctaUrl?: string; audience?: string }) => {
    const title = String(input?.title ?? "").trim();
    const body = String(input?.body ?? "").trim();
    const audience = input?.audience ?? "subscribers";
    if (title.length < 3 || title.length > 180 || body.length < 3 || body.length > 12000) throw new Error("Informe título e conteúdo.");
    if (!["all", "leads", "clients", "subscribers"].includes(audience)) throw new Error("Público inválido.");
    const ctaUrl = String(input?.ctaUrl ?? "").trim();
    if (ctaUrl && !/^https:\/\//i.test(ctaUrl)) throw new Error("O link de ação deve começar com https://.");
    return { id: input.id, title, body, ctaText: String(input?.ctaText ?? "").trim().slice(0, 80), ctaUrl, audience };
  })
  .handler(async ({ context, data }) => {
    const { db, user } = await requireSuperAdmin(context);
    const patch = {
      title: data.title, body: data.body, cta_text: data.ctaText || null, cta_url: data.ctaUrl || null, audience: data.audience,
      updated_at: new Date().toISOString(),
    };
    const query = data.id
      ? db.from("relationship_publications").update(patch).eq("id", data.id).select("id").single()
      : db.from("relationship_publications").insert({ ...patch, created_by: user.id }).select("id").single();
    const { data: saved, error } = await query;
    if (error || !saved) throw new Error(error?.message ?? "Não foi possível salvar a publicação.");
    return { ok: true, id: saved.id };
  });

export const publishRelationshipPublication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { publicationId: string }) => {
    if (!input?.publicationId) throw new Error("Publicação inválida.");
    return input;
  })
  .handler(async ({ context, data }) => {
    const { db } = await requireSuperAdmin(context);
    const { data: publication, error } = await db.from("relationship_publications")
      .select("id,title,body,cta_text,cta_url,audience,status").eq("id", data.publicationId).maybeSingle();
    if (error || !publication) throw new Error("Publicação não encontrada.");
    if (publication.status === "published") return { ok: true, alreadyPublished: true };
    await db.from("relationship_publications").update({ status: "published", published_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", publication.id);

    let contactQuery = db.from("relationship_contacts").select("id,email,full_name,source_type,linked_client_id,linked_user_id,email_opt_in").limit(2000);
    if (publication.audience === "leads") contactQuery = contactQuery.is("linked_client_id", null).is("linked_user_id", null);
    if (publication.audience === "clients") contactQuery = contactQuery.or("linked_client_id.not.is.null,linked_user_id.not.is.null");
    if (publication.audience === "subscribers") contactQuery = contactQuery.eq("email_opt_in", true);
    const { data: contacts, error: contactsError } = await contactQuery;
    if (contactsError) throw new Error(contactsError.message);
    let inAppCreated = 0;
    let queued = 0;
    for (const contact of contacts ?? []) {
      if (contact.linked_user_id) {
        const { error: inAppError } = await db.from("relationship_publication_deliveries").upsert({
          publication_id: publication.id, contact_id: contact.id, channel: "in_app", status: "sent", sent_at: new Date().toISOString(),
        }, { onConflict: "publication_id,contact_id,channel", ignoreDuplicates: true });
        if (!inAppError) inAppCreated += 1;
      }

      // E-mail de campanha exige opt-in afirmativo; o lead do Radar nunca recebe campanha por padrão.
      if (!contact.email_opt_in || !contact.email || !EMAIL_RE.test(contact.email)) continue;
      const { error: reserveError } = await db.from("relationship_publication_deliveries").upsert({
        publication_id: publication.id, contact_id: contact.id, channel: "email", status: "pending",
      }, { onConflict: "publication_id,contact_id,channel", ignoreDuplicates: true });
      if (reserveError) continue;
      const { data: existing } = await db.from("relationship_publication_deliveries")
        .select("id,status").eq("publication_id", publication.id).eq("contact_id", contact.id).eq("channel", "email").maybeSingle();
      if (existing?.status === "sent") continue;
      const content = `${publication.body}\\n\\n${publication.cta_text ? `${publication.cta_text}: ${publication.cta_url}` : ""}`;
      const queuedEmail = await queueEmail(db, {
        to: contact.email, subject: publication.title,
        html: htmlEmail(publication.title, content, publication.cta_text, publication.cta_url, await createEmailUnsubscribeUrl(contact.email)),
        kind: "publication", contactId: contact.id, publicationId: publication.id,
      });
      if (queuedEmail.queued) queued += 1;
    }
    const pushResult = await dispatchPush(publication.id);
    return { ok: true, inAppCreated, emailQueued: queued, push: pushResult };
  });

export const retryRelationshipEmailOutbox = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { outboxId?: string }) => input ?? {})
  .handler(async ({ context, data }) => {
    const { db } = await requireSuperAdmin(context);
    let query = db.from("relationship_email_outbox").select("id").in("status", ["pending", "failed"]).order("created_at").limit(data.outboxId ? 1 : 50);
    if (data.outboxId) query = query.eq("id", data.outboxId);
    const { data: rows, error } = await query;
    if (error) throw new Error(error.message);
    let attempted = 0;
    for (const row of rows ?? []) {
      await dispatchEmailOutbox(row.id);
      attempted += 1;
    }
    return { ok: true, attempted };
  });

export const getRelationshipSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await requireSuperAdmin(context);
    const { data, error } = await db.from("relationship_module_settings").select("id,chat_online,welcome_message,business_hours_message,updated_at").eq("id", true).maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  });

export const saveRelationshipSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { chatOnline: boolean; welcomeMessage: string; businessHoursMessage: string }) => {
    const welcomeMessage = String(input?.welcomeMessage ?? "").trim();
    const businessHoursMessage = String(input?.businessHoursMessage ?? "").trim();
    if (welcomeMessage.length > 500 || businessHoursMessage.length > 500) throw new Error("Mensagens limitadas a 500 caracteres.");
    return { chatOnline: input.chatOnline === true, welcomeMessage, businessHoursMessage };
  })
  .handler(async ({ context, data }) => {
    const { db, user } = await requireSuperAdmin(context);
    const { error } = await db.from("relationship_module_settings").upsert({
      id: true, chat_online: data.chatOnline, welcome_message: data.welcomeMessage || "Olá! Como podemos ajudar sua empresa?",
      business_hours_message: data.businessHoursMessage || "Recebemos sua mensagem. Nossa equipe responderá assim que possível.",
      updated_by: user.id, updated_at: new Date().toISOString(),
    }, { onConflict: "id" });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const listRelationshipOperationalTickets = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await requireSuperAdmin(context);
    const { data, error } = await db.from("tickets")
      .select("id,protocol_number,occurrence_type,description,status,priority,created_at,closed_at,users:users!tickets_created_by_user_id_fkey(full_name,email),unit:units!tickets_unit_id_fkey(name,cnpj)")
      .order("created_at", { ascending: false }).limit(100);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const getRelationshipOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await requireSuperAdmin(context);
    const [contacts, openThreads, leads, subscribers, pendingEmails] = await Promise.all([
      db.from("relationship_contacts").select("id", { count: "exact", head: true }),
      db.from("relationship_threads").select("id", { count: "exact", head: true }).neq("status", "resolved"),
      db.from("relationship_contacts").select("id", { count: "exact", head: true }).in("funnel_status", ["new", "qualified", "meeting", "proposal"]),
      db.from("relationship_contacts").select("id", { count: "exact", head: true }).eq("email_opt_in", true),
      db.from("relationship_email_outbox").select("id", { count: "exact", head: true }).in("status", ["pending", "failed"]),
    ]);
    return {
      contacts: contacts.count ?? 0,
      openThreads: openThreads.count ?? 0,
      activeLeads: leads.count ?? 0,
      subscribers: subscribers.count ?? 0,
      pendingEmails: pendingEmails.count ?? 0,
    };
  });


export const getPublicRelationshipSettings = createServerFn({ method: "GET" })
  .handler(async () => {
    const supabaseAdmin: any = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data, error } = await supabaseAdmin.from("relationship_module_settings")
      .select("chat_online,welcome_message,business_hours_message").eq("id", true).maybeSingle();
    if (error || !data) return { chat_online: true, welcome_message: "Olá! Como podemos ajudar sua empresa?", business_hours_message: "Recebemos sua mensagem. Nossa equipe responderá assim que possível." };
    return data;
  });

export const getPublicRelationshipConversation = createServerFn({ method: "GET" })
  .validator((input: { threadId: string; accessToken: string }) => {
    if (!input?.threadId || !input?.accessToken) throw new Error("Conversa inválida.");
    return input;
  })
  .handler(async ({ data }) => {
    const supabaseAdmin: any = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const tokenHash = await hashToken(data.accessToken);
    const { data: thread, error } = await supabaseAdmin.from("relationship_threads")
      .select("id,subject,status,last_message_at,created_at")
      .eq("id", data.threadId).eq("public_access_token_hash", tokenHash).maybeSingle();
    if (error || !thread) throw new Error("Não foi possível localizar esta conversa.");
    const { data: messages, error: messagesError } = await supabaseAdmin.from("relationship_messages")
      .select("id,sender_type,sender_name,body,created_at")
      .eq("thread_id", data.threadId).eq("is_internal_note", false)
      .order("created_at", { ascending: true }).limit(150);
    if (messagesError) throw new Error(messagesError.message);
    return { ...thread, messages: messages ?? [] };
  });

/** Notificações internas do portal: disponíveis somente para contatos vinculados ao usuário autenticado. */
export const listMyRelationshipNotifications = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db: any = supabaseAdmin;
    const { data: user } = await db.from("users").select("id,status").eq("auth_id", context.userId).maybeSingle();
    if (!user || user.status !== "ativo") throw new Error("Sessão inválida.");
    const { data: contacts, error: contactError } = await db.from("relationship_contacts").select("id").eq("linked_user_id", user.id);
    if (contactError) throw new Error(contactError.message);
    const ids = (contacts ?? []).map((item: any) => item.id);
    if (!ids.length) return [];
    const { data, error } = await db.from("relationship_publication_deliveries")
      .select("id,status,read_at,sent_at,relationship_publications!inner(id,title,body,cta_text,cta_url,published_at)")
      .in("contact_id", ids).eq("channel", "in_app").order("sent_at", { ascending: false }).limit(100);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const markMyRelationshipNotificationRead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { deliveryId: string }) => { if (!input?.deliveryId) throw new Error("Notificação inválida."); return input; })
  .handler(async ({ context, data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db: any = supabaseAdmin;
    const { data: user } = await db.from("users").select("id,status").eq("auth_id", context.userId).maybeSingle();
    if (!user || user.status !== "ativo") throw new Error("Sessão inválida.");
    const { data: contacts } = await db.from("relationship_contacts").select("id").eq("linked_user_id", user.id);
    const ids = (contacts ?? []).map((item: any) => item.id);
    if (!ids.length) throw new Error("Notificação não encontrada.");
    const { data: updated, error } = await db.from("relationship_publication_deliveries")
      .update({ status: "read", read_at: new Date().toISOString() }).eq("id", data.deliveryId).eq("channel", "in_app").in("contact_id", ids).select("id").maybeSingle();
    if (error || !updated) throw new Error(error?.message ?? "Notificação não encontrada.");
    return { ok: true };
  });

export const listRelationshipDeliveryMetrics = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await requireSuperAdmin(context);
    const { data, error } = await db.from("relationship_publication_deliveries")
      .select("publication_id,channel,status,read_at").order("created_at", { ascending: false }).limit(10000);
    if (error) throw new Error(error.message);
    const grouped: Record<string, { inApp: number; read: number; emailSent: number; emailFailed: number; pushSent: number; pushFailed: number }> = {};
    for (const item of data ?? []) {
      const row = grouped[item.publication_id] ?? { inApp: 0, read: 0, emailSent: 0, emailFailed: 0, pushSent: 0, pushFailed: 0 };
      if (item.channel === "in_app") { row.inApp += 1; if (item.status === "read" || item.read_at) row.read += 1; }
      if (item.channel === "email" && item.status === "sent") row.emailSent += 1;
      if (item.channel === "email" && item.status === "failed") row.emailFailed += 1;
      if (item.channel === "push" && item.status === "sent") row.pushSent += 1;
      if (item.channel === "push" && item.status === "failed") row.pushFailed += 1;
      grouped[item.publication_id] = row;
    }
    return grouped;
  });

export const unsubscribeRelationshipEmail = createServerFn({ method: "POST" })
  .validator((input: { email: string; signature: string }) => {
    const email = normalizeEmail(input?.email);
    const signature = String(input?.signature ?? "").toLowerCase();
    if (!email || !/^[a-f0-9]{64}$/.test(signature)) throw new Error("Link de cancelamento inválido.");
    return { email, signature };
  })
  .handler(async ({ data }) => {
    const expected = await createEmailUnsubscribeSignature(data.email);
    if (!expected || expected !== data.signature) throw new Error("Link de cancelamento inválido ou expirado.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db: any = supabaseAdmin;
    const { error } = await db.from("relationship_contacts").update({
      email_opt_in: false, email_opt_in_at: null, email_opt_in_source: null, updated_at: new Date().toISOString(),
    }).eq("email_normalized", data.email);
    if (error) throw new Error("Não foi possível atualizar sua preferência de e-mail.");
    return { ok: true };
  });
