import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.110.8";
import { isAllowedPushEndpoint } from "../_shared/push-endpoint.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SITE_URL = (Deno.env.get("RELATIONSHIP_SITE_URL") ?? "https://air-sync-refine.lovable.app").replace(/\/+$/, "");
const allowedOrigins = (Deno.env.get("RELATIONSHIP_ALLOWED_ORIGINS") ??
  "https://air-sync-refine.lovable.app")
  .split(",").map((value) => value.trim()).filter(Boolean);
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function response(body: Record<string, unknown>, status = 200, origin = "") {
  const allowOrigin = allowedOrigins.includes(origin) ? origin : allowedOrigins[0] ?? "https://air-sync-refine.lovable.app";
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": allowOrigin,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
      "vary": "Origin",
    },
  });
}
async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32))).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function hasEmailDeliveryConfig() {
  return Boolean(Deno.env.get("RESEND_API_KEY") && Deno.env.get("RELATIONSHIP_FROM_EMAIL"));
}

async function dispatchPending() {
  if (!SERVICE_KEY || !SUPABASE_URL || !hasEmailDeliveryConfig()) return;
  try {
    const result = await fetch(SUPABASE_URL + "/functions/v1/relationship-dispatch", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        apikey: SERVICE_KEY,
        authorization: "Bearer " + SERVICE_KEY,
      },
      body: JSON.stringify({ limit: 20 }),
      signal: AbortSignal.timeout(12000),
    });
    if (!result.ok) console.error("[relationship] dispatcher returned non-2xx", result.status);
  } catch (error) {
    console.error("[relationship] email dispatcher invocation failed", String(error));
  }
}

async function enforceRateLimit(request: Request, purpose: string, limit: number) {
  // The project service key is already a private runtime secret. Use it as a
  // safe fallback so an optional dedicated salt never blocks customer intake.
  const configuredSalt = Deno.env.get("RELATIONSHIP_RATE_LIMIT_SALT") ?? "";
  const salt = configuredSalt.length >= 32 ? configuredSalt : SERVICE_KEY;
  if (salt.length < 32) return { ok: false, status: 503, error: "rate_limit_secret_missing" };
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const ipHash = await sha256(salt + ":" + purpose + ":" + forwarded);
  const { data, error } = await supabase.rpc("relationship_consume_intake_limit", {
    p_ip_hash: ipHash, p_limit: limit, p_window_minutes: 60,
  });
  if (error) return { ok: false, status: 503, error: "rate_limit_unavailable" };
  if (data !== true) return { ok: false, status: 429, error: "rate_limited" };
  return { ok: true, status: 200, error: "" };
}

async function createConversationAccessLink(conversationId: string) {
  const accessToken = randomToken();
  const { data: link, error } = await supabase.from("relationship_conversation_access_links").insert({
    conversation_id: conversationId,
    token_hash: await sha256(accessToken),
    expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  }).select("id").single();
  if (error || !link) return { ok: false, token: "", linkId: "", error: "conversation_access_link_failed" };
  return { ok: true, token: accessToken, linkId: String(link.id), error: "" };
}

async function enqueueConversationAccess(conversationId: string, email: string, name: string) {
  const access = await createConversationAccessLink(conversationId);
  if (!access.ok) return { ok: false, sent: false, token: "", error: access.error };
  const accessToken = access.token;
  const { error: queueError } = await supabase.from("relationship_email_outbox").insert({
    event_type: "conversation_reply",
    recipient_email: email,
    subject: "Acesse sua conversa com a DBS Air",
    idempotency_key: "conversation-access/" + access.linkId,
    payload: {
      access_purpose: "email_access",
      contact_name: name,
      subject: "Conversa com a equipe DBS Air",
      message: "Use o botão abaixo para confirmar seu e-mail e abrir sua conversa. O link é pessoal e válido por 30 dias.",
      access_token: accessToken,
    },
  });
  if (queueError) return { ok: false, sent: false, token: accessToken, error: "conversation_access_email_queue_failed" };
  await dispatchPending();
  const { data: delivery } = await supabase.from("relationship_email_outbox").select("status,last_error")
    .eq("idempotency_key", "conversation-access/" + access.linkId).maybeSingle();
  if (delivery?.status === "failed") {
    console.error("[relationship] access email delivery failed", String(delivery.last_error ?? "unknown").slice(0, 200));
    return { ok: false, sent: false, token: accessToken, error: "email_delivery_failed" };
  }
  return { ok: true, sent: delivery?.status === "sent", token: accessToken, error: "" };
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin") ?? "";
  if (request.method === "OPTIONS") return response({ ok: true }, 200, origin);
  if (request.method !== "POST") return response({ ok: false, error: "method_not_allowed" }, 405, origin);
  if (!SUPABASE_URL || !SERVICE_KEY) return response({ ok: false, error: "service_unavailable" }, 503, origin);
  if (origin && !allowedOrigins.includes(origin)) return response({ ok: false, error: "origin_not_allowed" }, 403, origin);

  let input: Record<string, unknown>;
  try { input = await request.json(); } catch { return response({ ok: false, error: "invalid_json" }, 400, origin); }
  const action = String(input.action ?? "capture_lead");

  if (action === "verify_email") {
    const token = String(input.token ?? "").trim();
    if (token.length < 40 || token.length > 128) return response({ ok: false, error: "invalid_token" }, 400, origin);
    const { data: verification, error } = await supabase.from("relationship_email_verifications")
      .select("id,subscription_id,expires_at,verified_at").eq("token_hash", await sha256(token)).maybeSingle();
    if (error || !verification || verification.verified_at || new Date(verification.expires_at).getTime() < Date.now()) {
      return response({ ok: false, error: "verification_expired_or_invalid" }, 400, origin);
    }
    const now = new Date().toISOString();
    // Atomically claim the one-time token; concurrent replays cannot confirm a different row.
    const { data: claimed, error: verifyError } = await supabase.from("relationship_email_verifications")
      .update({ verified_at: now }).eq("id", verification.id).is("verified_at", null)
      .gt("expires_at", now).select("subscription_id").maybeSingle();
    if (verifyError) return response({ ok: false, error: "verification_failed" }, 500, origin);
    if (!claimed || claimed.subscription_id !== verification.subscription_id) {
      return response({ ok: false, error: "verification_expired_or_invalid" }, 400, origin);
    }
    // A stale verification link must not re-enable a subscription the contact already cancelled.
    const { data: subscription, error: subError } = await supabase.from("relationship_subscriptions")
      .update({ email_verified_at: now }).eq("id", claimed.subscription_id)
      .eq("channel", "email").eq("active", true).select("contact_id").maybeSingle();
    if (subError) return response({ ok: false, error: "subscription_update_failed" }, 500, origin);
    if (!subscription) return response({ ok: false, error: "subscription_not_available" }, 409, origin);
    await supabase.from("relationship_contact_consents").update({
      granted: true, consented_at: now, withdrawn_at: null,
      evidence: { source: "email_confirmation", confirmed_at: now },
    }).eq("contact_id", subscription.contact_id).eq("channel", "email_marketing");
    return response({ ok: true, verified: true }, 200, origin);
  }

  if (action === "unsubscribe") {
    const token = String(input.token ?? "").trim();
    if (!token || token.length > 128) return response({ ok: false, error: "invalid_token" }, 400, origin);
    const now = new Date().toISOString();
    // Match and deactivate the exact bearer-token row in one database operation.
    const { data: subscription, error } = await supabase.from("relationship_subscriptions")
      .update({ active: false }).eq("unsubscribe_token", token)
      .select("id,contact_id,channel").maybeSingle();
    if (error) return response({ ok: false, error: "unsubscribe_failed" }, 500, origin);
    if (!subscription) return response({ ok: false, error: "subscription_not_found" }, 404, origin);
    const consentChannel = subscription.channel === "push" ? "browser_push" : "email_marketing";
    const { error: consentError } = await supabase.from("relationship_contact_consents").update({
      granted: false, withdrawn_at: now, evidence: { source: "unsubscribe", withdrawn_at: now },
    }).eq("contact_id", subscription.contact_id).eq("channel", consentChannel);
    if (consentError) return response({ ok: false, error: "unsubscribe_failed" }, 500, origin);
    return response({ ok: true, unsubscribed: true }, 200, origin);
  }

  if (action === "request_access") {
    const email = String(input.email ?? "").trim().toLowerCase().slice(0, 254);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return response({ ok: false, error: "invalid_email" }, 400, origin);
    }
    if (!Deno.env.get("RESEND_API_KEY") || !Deno.env.get("RELATIONSHIP_FROM_EMAIL")) {
      return response({ ok: false, error: "email_delivery_not_configured" }, 503, origin);
    }
    const rate = await enforceRateLimit(request, "request_access", 5);
    if (!rate.ok) return response({ ok: false, error: rate.error }, rate.status, origin);
    const genericMessage = "Se houver uma conversa vinculada a este e-mail, enviaremos um link seguro para retomá-la. Confira também a pasta de spam.";
    const { data: contact, error: contactError } = await supabase.from("relationship_contacts")
      .select("id,full_name").eq("email_normalized", email).maybeSingle();
    if (contactError || !contact) return response({ ok: true, message: genericMessage }, 200, origin);
    const { data: thread, error: threadError } = await supabase.from("relationship_conversations")
      .select("id").eq("contact_id", contact.id).eq("source_type", "website_chat")
      .in("thread_type", ["commercial", "relationship"])
      .order("last_message_at", { ascending: false }).limit(1).maybeSingle();
    if (threadError || !thread) return response({ ok: true, message: genericMessage }, 200, origin);
    const queued = await enqueueConversationAccess(thread.id, email, String(contact.full_name ?? ""));
    if (!queued.ok) {
      console.error("[relationship] access-link queue failed", queued.error);
      return response({ ok: false, error: queued.error }, 500, origin);
    }
    return response({ ok: true, message: genericMessage }, 200, origin);
  }

  if (action === "subscribe_push") {
    const contactId = String(input.contactId ?? "");
    const subscription = input.subscription as Record<string, unknown> | undefined;
    const keys = subscription?.keys as Record<string, unknown> | undefined;
    if (!/^[0-9a-f-]{36}$/i.test(contactId) || !subscription ||
      !isAllowedPushEndpoint(subscription.endpoint) ||
      typeof keys?.p256dh !== "string" || !/^[A-Za-z0-9_=-]{40,200}$/.test(keys.p256dh) ||
      typeof keys?.auth !== "string" || !/^[A-Za-z0-9_=-]{16,64}$/.test(keys.auth)) {
      return response({ ok: false, error: "invalid_push_subscription" }, 400, origin);
    }
    const accessToken = String(input.token ?? "").trim();
    if (accessToken.length < 40 || accessToken.length > 128) return response({ ok: false, error: "invalid_conversation_token" }, 400, origin);
    const tokenHash = await sha256(accessToken);
    let authorizedContactId = "";
    const { data: sessionThread } = await supabase.from("relationship_conversations")
      .select("contact_id").eq("public_access_token_hash", tokenHash).eq("contact_id", contactId).maybeSingle();
    if (sessionThread) {
      authorizedContactId = String(sessionThread.contact_id);
    } else {
      const { data: accessLink } = await supabase.from("relationship_conversation_access_links")
        .select("conversation_id,expires_at").eq("token_hash", tokenHash).gt("expires_at", new Date().toISOString()).maybeSingle();
      if (accessLink) {
        const { data: linkedThread } = await supabase.from("relationship_conversations")
          .select("contact_id").eq("id", accessLink.conversation_id).eq("contact_id", contactId).maybeSingle();
        if (linkedThread) authorizedContactId = String(linkedThread.contact_id);
      }
    }
    if (!authorizedContactId) return response({ ok: false, error: "conversation_not_found" }, 404, origin);
    const endpoint = subscription.endpoint;
    const { data: existingEndpoint, error: endpointError } = await supabase.from("relationship_subscriptions")
      .select("id,contact_id,channel").eq("endpoint", endpoint).maybeSingle();
    if (endpointError) return response({ ok: false, error: "push_subscription_check_failed" }, 500, origin);
    if (existingEndpoint && (existingEndpoint.channel !== "push" || existingEndpoint.contact_id !== contactId)) {
      return response({ ok: false, error: "push_endpoint_already_claimed" }, 409, origin);
    }
    if (existingEndpoint) {
      const { data: updated, error: updateError } = await supabase.from("relationship_subscriptions")
        .update({ p256dh: keys.p256dh, auth_key: keys.auth, active: true })
        .eq("id", existingEndpoint.id).eq("contact_id", contactId).eq("channel", "push")
        .select("id").maybeSingle();
      if (updateError || !updated) return response({ ok: false, error: "push_subscription_save_failed" }, 409, origin);
    } else {
      // A unique-endpoint race may fail, but it can never transfer ownership to another contact.
      const { error: insertError } = await supabase.from("relationship_subscriptions").insert({
        contact_id: contactId, channel: "push", endpoint,
        p256dh: keys.p256dh, auth_key: keys.auth, active: true,
      });
      if (insertError) return response({ ok: false, error: insertError.code === "23505" ? "push_endpoint_already_claimed" : "push_subscription_save_failed" }, insertError.code === "23505" ? 409 : 500, origin);
    }
    await supabase.from("relationship_contact_consents").upsert({
      contact_id: contactId, channel: "browser_push", granted: true,
      consented_at: new Date().toISOString(), withdrawn_at: null, source: "website",
      evidence: { origin, user_agent: (request.headers.get("user-agent") ?? "").slice(0, 300) },
    }, { onConflict: "contact_id,channel" });
    return response({ ok: true, subscribed: true }, 200, origin);
  }

  if (action !== "capture_lead") return response({ ok: false, error: "unsupported_action" }, 400, origin);
  if (String(input.company_website ?? "").trim()) return response({ ok: true, accepted: true }, 202, origin);
  const name = String(input.name ?? "").trim().slice(0, 160);
  const email = String(input.email ?? "").trim().toLowerCase().slice(0, 254);
  const company = String(input.company ?? "").trim().slice(0, 180);
  const phone = String(input.phone ?? "").trim().slice(0, 40);
  const message = String(input.message ?? "").trim().slice(0, 12000);
  const emailOptIn = input.consentEmail === true;
  const sourceUrl = String(input.sourceUrl ?? "").startsWith("https://") ? String(input.sourceUrl).slice(0, 800) : SITE_URL;
  if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || message.length < 3) {
    return response({ ok: false, error: "name_email_message_required" }, 400, origin);
  }

  const rate = await enforceRateLimit(request, "capture_lead", 8);
  if (!rate.ok) return response({ ok: false, error: rate.error }, rate.status, origin);

  let contactId: string;
  const { data: existing, error: findError } = await supabase.from("relationship_contacts")
    .select("id").eq("email_normalized", email).maybeSingle();
  if (findError) return response({ ok: false, error: "contact_lookup_failed" }, 500, origin);
  if (existing?.id) {
    // Never append a public message to a CRM contact's existing conversation
    // based only on a caller-supplied email address. First prove mailbox control.
    if (!hasEmailDeliveryConfig()) {
      return response({ ok: false, error: "email_delivery_not_configured" }, 503, origin);
    }

    const { data: existingThread, error: existingThreadError } = await supabase.from("relationship_conversations")
      .select("id").eq("contact_id", existing.id).eq("source_type", "website_chat")
      .in("thread_type", ["commercial", "relationship"])
      .order("last_message_at", { ascending: false }).limit(1).maybeSingle();
    if (existingThreadError) {
      return response({ ok: false, error: "conversation_lookup_failed" }, 500, origin);
    }

    let verifiedThread = existingThread;
    if (!verifiedThread) {
      // Keep a new thread closed until the recipient proves access through the
      // one-time link delivered to the address already stored in the CRM.
      const createdThread = await supabase.from("relationship_conversations").insert({
        contact_id: existing.id,
        thread_type: "commercial",
        subject: company ? "Contato comercial · " + company : "Contato pelo site DBS Air",
        status: "closed",
        source_type: "website_chat",
      }).select("id").single();
      if (createdThread.error || !createdThread.data) {
        return response({ ok: false, error: "conversation_creation_failed" }, 500, origin);
      }
      verifiedThread = createdThread.data;
    }

    const accessQueued = await enqueueConversationAccess(verifiedThread.id, email, name);
    if (!accessQueued.ok) {
      console.error("[relationship] existing contact verification link failed", accessQueued.error);
      return response({ ok: false, error: "secure_email_access_unavailable" }, 503, origin);
    }
    return response({
      ok: true,
      received: false,
      awaitingEmail: true,
      emailLinkSent: accessQueued.sent === true,
      message: "Por segurança, este e-mail já está associado a um cadastro DBS Air. Enviamos um link seguro para confirmar que você controla esse endereço. Abra o link e envie sua mensagem diretamente na conversa.",
    }, 200, origin);
  } else {
    const { data: created, error: createError } = await supabase.from("relationship_contacts").insert({
      full_name: name, email, company_name: company || null, phone: phone || null,
      source_type: "website_chat", source_url: sourceUrl,
    }).select("id").single();
    if (createError || !created) return response({ ok: false, error: "lead_creation_failed" }, 500, origin);
    contactId = created.id;
  }

  const { data: settings } = await supabase.from("relationship_settings")
    .select("chat_online,welcome_message,offline_message").eq("id", true).maybeSingle();
  let { data: conversation, error: conversationError } = await supabase.from("relationship_conversations")
    .select("id").eq("contact_id", contactId).eq("source_type", "website_chat")
    .in("thread_type", ["commercial", "relationship"]).neq("status", "closed")
    .order("last_message_at", { ascending: false }).limit(1).maybeSingle();
  if (conversationError) return response({ ok: false, error: "conversation_lookup_failed" }, 500, origin);
  if (!conversation) {
    const inserted = await supabase.from("relationship_conversations").insert({
      contact_id: contactId, thread_type: "commercial",
      subject: company ? "Contato comercial · " + company : "Contato pelo site DBS Air",
      status: settings?.chat_online === false ? "waiting_dbs" : "open",
      source_type: "website_chat",
    }).select("id").single();
    conversation = inserted.data;
    conversationError = inserted.error;
    if (conversationError?.code === "23505") {
      const retry = await supabase.from("relationship_conversations")
        .select("id").eq("contact_id", contactId).eq("source_type", "website_chat")
        .in("thread_type", ["commercial", "relationship"]).neq("status", "closed")
        .order("last_message_at", { ascending: false }).limit(1).maybeSingle();
      conversation = retry.data;
      conversationError = retry.error;
    }
  }
  if (conversationError || !conversation) return response({ ok: false, error: "conversation_creation_failed" }, 500, origin);
  const { error: messageError } = await supabase.from("relationship_messages").insert({
    conversation_id: conversation.id, sender_type: "visitor", body: message, visibility: "public",
  });
  if (messageError) return response({ ok: false, error: "message_creation_failed" }, 500, origin);
  await supabase.from("relationship_conversations").update({
    status: settings?.chat_online === false ? "waiting_dbs" : "open",
    last_message_at: new Date().toISOString(),
  }).eq("id", conversation.id);
  let emailLinkSent = false;
  let conversationToken = "";
  if (hasEmailDeliveryConfig()) {
    const accessQueued = await enqueueConversationAccess(conversation.id, email, name);
    emailLinkSent = accessQueued.ok && accessQueued.sent === true;
    if (!emailLinkSent) {
      // Open a private browser session instead of losing the customer's message
      // when the mail provider is unavailable or temporarily rejects delivery.
      conversationToken = accessQueued.token || "";
      console.error("[relationship] secure email link unavailable; using browser session", accessQueued.error || "email_not_confirmed_sent");
    }
  } else {
    const access = await createConversationAccessLink(conversation.id);
    conversationToken = access.ok ? access.token : "";
    if (!access.ok) console.error("[relationship] browser session creation failed", access.error);
  }

  if (emailOptIn && hasEmailDeliveryConfig()) {
    const now = new Date().toISOString();
    await supabase.from("relationship_contact_consents").upsert({
      contact_id: contactId, channel: "email_marketing", granted: true, consented_at: now,
      withdrawn_at: null, source: "website",
      evidence: { source_url: sourceUrl, purpose: "DBS Air news and service communications", form_version: "relationship-v1" },
    }, { onConflict: "contact_id,channel" });
    let { data: emailSub } = await supabase.from("relationship_subscriptions").select("id,email_verified_at,unsubscribe_token")
      .eq("contact_id", contactId).eq("channel", "email").eq("email", email).maybeSingle();
    if (!emailSub) {
      const { data: insertedSub } = await supabase.from("relationship_subscriptions").insert({
        contact_id: contactId, channel: "email", email, active: true,
      }).select("id,email_verified_at,unsubscribe_token").single();
      emailSub = insertedSub;
    }
    if (emailSub && !emailSub.email_verified_at) {
      const token = randomToken();
      await supabase.from("relationship_email_verifications").insert({
        subscription_id: emailSub.id, token_hash: await sha256(token),
        expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      });
      await supabase.from("relationship_email_outbox").insert({
        event_type: "email_verification", recipient_email: email,
        subject: "Confirme seu e-mail para receber novidades da DBS Air",
        idempotency_key: "email-verification/" + emailSub.id + "/" + token.slice(0, 16),
        payload: {
          name, verification_url: SITE_URL + "/site?relationship_verify=" + token,
          unsubscribe_url: SITE_URL + "/site?relationship_unsubscribe=" + emailSub.unsubscribe_token,
        },
      });
    }
  }

  await dispatchPending();
  return response({
    ok: true,
    received: true,
    awaitingEmail: emailLinkSent,
    emailLinkSent,
    ...(emailLinkSent || !conversationToken ? {} : { contactId, conversationId: conversation.id, conversationToken }),
    chatOnline: settings?.chat_online !== false,
    message: emailLinkSent
      ? "Sua mensagem foi recebida. Enviamos um link seguro para " + email + ". Confirme o e-mail para abrir e continuar a conversa com a DBS."
      : conversationToken
        ? "Sua mensagem foi recebida. Você já pode continuar a conversa nesta janela, e a equipe DBS poderá respondê-la pelo Relacionamento."
        : "Sua mensagem foi recebida pela DBS. Nossa equipe já pode consultá-la no Relacionamento e retornará pelos contatos informados.",
  }, 200, origin);
});
