import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.110.8";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SITE_URL = (Deno.env.get("RELATIONSHIP_SITE_URL") ?? "https://air-sync-refine.lovable.app").replace(/\/+$/, "");
const allowedOrigins = (Deno.env.get("RELATIONSHIP_ALLOWED_ORIGINS") ??
  "https://air-sync-refine.lovable.app,https://dbsair.com.br,https://www.dbsair.com.br,http://localhost:5173,http://localhost:3000")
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
async function dispatchPending() {
  if (!SERVICE_KEY || !SUPABASE_URL) return;
  try {
    await fetch(SUPABASE_URL + "/functions/v1/relationship-dispatch", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        apikey: SERVICE_KEY,
        authorization: "Bearer " + SERVICE_KEY,
      },
      body: JSON.stringify({ limit: 20 }),
      signal: AbortSignal.timeout(12000),
    });
  } catch (error) {
    console.error("[relationship] email dispatcher invocation failed", String(error));
  }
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
    const { error: verifyError } = await supabase.from("relationship_email_verifications")
      .update({ verified_at: now }).eq("id", verification.id).is("verified_at", null);
    if (verifyError) return response({ ok: false, error: "verification_failed" }, 500, origin);
    const { data: subscription, error: subError } = await supabase.from("relationship_subscriptions")
      .update({ email_verified_at: now, active: true }).eq("id", verification.subscription_id)
      .select("contact_id").single();
    if (subError) return response({ ok: false, error: "subscription_update_failed" }, 500, origin);
    await supabase.from("relationship_contact_consents").update({
      granted: true, consented_at: now, withdrawn_at: null,
      evidence: { source: "email_confirmation", confirmed_at: now },
    }).eq("contact_id", subscription.contact_id).eq("channel", "email_marketing");
    return response({ ok: true, verified: true }, 200, origin);
  }

  if (action === "unsubscribe") {
    const token = String(input.token ?? "").trim();
    if (!token || token.length > 128) return response({ ok: false, error: "invalid_token" }, 400, origin);
    const { data: subscription, error } = await supabase.from("relationship_subscriptions")
      .select("id,contact_id,channel").eq("unsubscribe_token", token).maybeSingle();
    if (error || !subscription) return response({ ok: false, error: "subscription_not_found" }, 404, origin);
    const now = new Date().toISOString();
    await supabase.from("relationship_subscriptions").update({ active: false }).eq("id", subscription.id);
    await supabase.from("relationship_contact_consents").update({
      granted: false, withdrawn_at: now, evidence: { source: "unsubscribe", withdrawn_at: now },
    }).eq("contact_id", subscription.contact_id)
      .eq("channel", subscription.channel === "push" ? "browser_push" : "email_marketing");
    return response({ ok: true, unsubscribed: true }, 200, origin);
  }

  if (action === "subscribe_push") {
    const contactId = String(input.contactId ?? "");
    const subscription = input.subscription as Record<string, unknown> | undefined;
    const keys = subscription?.keys as Record<string, unknown> | undefined;
    if (!/^[0-9a-f-]{36}$/i.test(contactId) || !subscription ||
      typeof subscription.endpoint !== "string" || !subscription.endpoint.startsWith("https://") ||
      typeof keys?.p256dh !== "string" || typeof keys?.auth !== "string") {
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
    const { error: upsertError } = await supabase.from("relationship_subscriptions").upsert({
      contact_id: contactId, channel: "push", endpoint: subscription.endpoint,
      p256dh: keys.p256dh, auth_key: keys.auth, active: true,
    }, { onConflict: "endpoint" });
    if (upsertError) return response({ ok: false, error: "push_subscription_save_failed" }, 500, origin);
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

  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const salt = Deno.env.get("RELATIONSHIP_RATE_LIMIT_SALT") ?? "";
  if (salt.length < 32) return response({ ok: false, error: "rate_limit_secret_missing" }, 503, origin);
  const ipHash = await sha256(salt + ":" + forwarded);
  const { data: allowed, error: rateError } = await supabase.rpc("relationship_consume_intake_limit", {
    p_ip_hash: ipHash, p_limit: 8, p_window_minutes: 60,
  });
  if (rateError || allowed !== true) return response({ ok: false, error: "rate_limited" }, 429, origin);

  let contactId: string;
  const { data: existing, error: findError } = await supabase.from("relationship_contacts")
    .select("id").eq("email_normalized", email).maybeSingle();
  if (findError) return response({ ok: false, error: "contact_lookup_failed" }, 500, origin);
  if (existing?.id) {
    contactId = existing.id;
    // A public visitor must never overwrite an existing CRM identity by merely knowing its email.
    // Keep submitted details on the conversation message; update activity only.
    await supabase.from("relationship_contacts").update({
      last_activity_at: new Date().toISOString(),
    }).eq("id", contactId);
  } else {
    const { data: created, error: createError } = await supabase.from("relationship_contacts").insert({
      full_name: name, email, company_name: company || null, phone: phone || null,
      source_type: "website_chat", source_url: sourceUrl,
    }).select("id").single();
    if (createError || !created) return response({ ok: false, error: "lead_creation_failed" }, 500, origin);
    contactId = created.id;
  }

  const conversationToken = randomToken();
  const conversationTokenHash = await sha256(conversationToken);
  const { data: settings } = await supabase.from("relationship_settings")
    .select("chat_online,welcome_message,offline_message").eq("id", true).maybeSingle();
  const { data: conversation, error: conversationError } = await supabase.from("relationship_conversations").insert({
    contact_id: contactId, thread_type: "commercial",
    subject: company ? "Contato comercial · " + company : "Contato pelo site DBS Air",
    public_access_token_hash: conversationTokenHash,
    status: settings?.chat_online === false ? "waiting_dbs" : "open",
    source_type: "website_chat",
  }).select("id").single();
  if (conversationError || !conversation) return response({ ok: false, error: "conversation_creation_failed" }, 500, origin);
  const { error: messageError } = await supabase.from("relationship_messages").insert({
    conversation_id: conversation.id, sender_type: "visitor", body: message, visibility: "public",
  });
  if (messageError) return response({ ok: false, error: "message_creation_failed" }, 500, origin);

  if (emailOptIn) {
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
    ok: true, contactId, conversationId: conversation.id, conversationToken,
    chatOnline: settings?.chat_online !== false,
    message: settings?.chat_online === false ? settings.offline_message : "Sua mensagem chegou à DBS. Nossa equipe poderá continuar o atendimento por este canal.",
  }, 200, origin);
});
