import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.110.8";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const allowedOrigins = (Deno.env.get("RELATIONSHIP_ALLOWED_ORIGINS") ??
  "https://air-sync-refine.lovable.app")
  .split(",").map((value) => value.trim()).filter(Boolean);
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});
function json(body: Record<string, unknown>, status = 200, origin = "") {
  const allowed = allowedOrigins.includes(origin) ? origin : allowedOrigins[0] ?? "https://air-sync-refine.lovable.app";
  return new Response(JSON.stringify(body), {
    status, headers: {
      "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
      "access-control-allow-origin": allowed, "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "authorization, apikey, content-type, x-client-info", "vary": "Origin",
    },
  });
}
async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function dispatchPending() {
  try {
    await fetch(SUPABASE_URL + "/functions/v1/relationship-dispatch", {
      method: "POST",
      headers: { "content-type": "application/json", apikey: SERVICE_KEY, authorization: "Bearer " + SERVICE_KEY },
      body: JSON.stringify({ limit: 20 }), signal: AbortSignal.timeout(10000),
    });
  } catch (error) {
    console.error("[relationship] reply notification queued for retry", String(error));
  }
}
Deno.serve(async (request) => {
  const origin = request.headers.get("origin") ?? "";
  if (request.method === "OPTIONS") return json({ ok: true }, 200, origin);
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, origin);
  if (origin && !allowedOrigins.includes(origin)) return json({ ok: false, error: "origin_not_allowed" }, 403, origin);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ ok: false, error: "service_unavailable" }, 503, origin);
  let input: Record<string, unknown>;
  try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }

  const token = String(input.token ?? "").trim();
  if (token.length < 40 || token.length > 128) return json({ ok: false, error: "invalid_conversation_token" }, 400, origin);
  const tokenHash = await sha256(token);
  let thread: Record<string, unknown> | null = null;
  const { data: sessionThread, error: threadError } = await supabase.from("relationship_conversations")
    .select("id,contact_id,status,public_access_token_hash,source_type,thread_type")
    .eq("public_access_token_hash", tokenHash).maybeSingle();
  if (threadError) return json({ ok: false, error: "conversation_not_found" }, 404, origin);
  if (sessionThread) {
    thread = sessionThread;
  } else {
    const { data: accessLink, error: accessError } = await supabase.from("relationship_conversation_access_links")
      .select("conversation_id,expires_at").eq("token_hash", tokenHash).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (accessError || !accessLink) return json({ ok: false, error: "conversation_not_found" }, 404, origin);
    const { data: linkedThread, error: linkedError } = await supabase.from("relationship_conversations")
      .select("id,contact_id,status,public_access_token_hash,source_type,thread_type").eq("id", accessLink.conversation_id).maybeSingle();
    if (linkedError || !linkedThread) return json({ ok: false, error: "conversation_not_found" }, 404, origin);
    thread = linkedThread;
    await supabase.from("relationship_conversation_access_links").update({ last_used_at: new Date().toISOString() })
      .eq("token_hash", tokenHash);
  }

  const action = String(input.action ?? "list");
  if (action === "list_notifications") {
    if (!thread.contact_id) return json({ ok: true, notifications: [] }, 200, origin);
    const { data: notifications, error } = await supabase.from("relationship_notifications")
      .select("id,publication_id,title,body,cta_text,cta_url,created_at")
      .eq("contact_id", thread.contact_id).order("created_at", { ascending: false }).limit(50);
    if (error) return json({ ok: false, error: "notifications_unavailable" }, 500, origin);
    const ids = (notifications ?? []).map((item: { id: string }) => item.id);
    const { data: reads } = ids.length
      ? await supabase.from("relationship_notification_reads").select("notification_id")
          .eq("contact_id", thread.contact_id).in("notification_id", ids)
      : { data: [] };
    const readIds = new Set((reads ?? []).map((item: { notification_id: string }) => item.notification_id));
    return json({
      ok: true,
      notifications: (notifications ?? []).map((item: Record<string, unknown>) => ({
        ...item, isRead: readIds.has(String(item.id)),
      })),
    }, 200, origin);
  }
  if (action === "get_notification_article") {
    const notificationId = String(input.notificationId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(notificationId)) {
      return json({ ok: false, error: "invalid_notification" }, 400, origin);
    }
    if (!thread.contact_id) return json({ ok: false, error: "notification_not_found" }, 404, origin);
    const { data: owned, error: ownedError } = await supabase.from("relationship_notifications")
      .select("id,publication_id")
      .eq("id", notificationId)
      .eq("contact_id", thread.contact_id)
      .maybeSingle();
    if (ownedError || !owned?.publication_id) {
      return json({ ok: false, error: "notification_not_found" }, 404, origin);
    }
    const { data: publication, error: publicationError } = await supabase.from("relationship_publications")
      .select("id,title,summary,body,cta_text,cta_url,published_at,status")
      .eq("id", owned.publication_id)
      .eq("status", "published")
      .maybeSingle();
    if (publicationError || !publication) {
      return json({ ok: false, error: "article_not_available" }, 404, origin);
    }
    return json({ ok: true, publication }, 200, origin);
  }
  if (action === "mark_notification_read") {
    const notificationId = String(input.notificationId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(notificationId)) return json({ ok: false, error: "invalid_notification" }, 400, origin);
    const { data: owned } = await supabase.from("relationship_notifications").select("id")
      .eq("id", notificationId).eq("contact_id", thread.contact_id).maybeSingle();
    if (!owned) return json({ ok: false, error: "notification_not_found" }, 404, origin);
    const { error } = await supabase.from("relationship_notification_reads").insert({
      notification_id: notificationId, contact_id: thread.contact_id,
    });
    if (error && error.code !== "23505") return json({ ok: false, error: "notification_read_failed" }, 500, origin);
    return json({ ok: true, read: true }, 200, origin);
  }
  if (action === "list") {
    const { data: messages, error } = await supabase.from("relationship_messages")
      .select("id,sender_type,body,created_at").eq("conversation_id", thread.id)
      .eq("visibility", "public").order("created_at", { ascending: true }).limit(100);
    if (error) return json({ ok: false, error: "messages_unavailable" }, 500, origin);
    return json({ ok: true, status: thread.status, contactId: thread.contact_id, conversationId: thread.id, messages: messages ?? [] }, 200, origin);
  }
  if (action !== "send") return json({ ok: false, error: "unsupported_action" }, 400, origin);
  const mayReopenClosedWebsiteChat =
    thread.source_type === "website_chat" &&
    (thread.thread_type === "commercial" || thread.thread_type === "relationship");
  if (thread.status === "closed" && !mayReopenClosedWebsiteChat) {
    return json({ ok: false, error: "conversation_closed" }, 409, origin);
  }
  const message = String(input.message ?? "").trim().slice(0, 12000);
  if (message.length < 1) return json({ ok: false, error: "message_required" }, 400, origin);
  // Rate-limit by the unguessable conversation token, not caller-controlled IP headers.
  const rateHash = await sha256("conversation:" + tokenHash);
  const { data: allowed, error: rateError } = await supabase.rpc("relationship_consume_intake_limit", {
    p_ip_hash: rateHash, p_limit: 30, p_window_minutes: 60,
  });
  if (rateError || allowed !== true) return json({ ok: false, error: "rate_limited" }, 429, origin);
  const { error: insertError } = await supabase.from("relationship_messages").insert({
    conversation_id: thread.id, sender_type: "visitor", body: message, visibility: "public",
  });
  if (insertError) return json({ ok: false, error: "message_save_failed" }, 500, origin);
  await supabase.from("relationship_conversations").update({
    status: "open", last_message_at: new Date().toISOString(),
  }).eq("id", thread.id);
  await dispatchPending();
  const { data: messages } = await supabase.from("relationship_messages")
    .select("id,sender_type,body,created_at").eq("conversation_id", thread.id)
    .eq("visibility", "public").order("created_at", { ascending: true }).limit(100);
  return json({ ok: true, contactId: thread.contact_id, conversationId: thread.id, messages: messages ?? [] }, 200, origin);
});
