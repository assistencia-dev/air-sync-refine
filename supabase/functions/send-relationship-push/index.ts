import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import webpush from "npm:web-push@3.6.7";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.110.8";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const internalSecret = Deno.env.get("RELATIONSHIP_INTERNAL_SECRET") ?? "";
const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
const vapidSubject = Deno.env.get("VAPID_SUBJECT") ?? "mailto:contato@dbsair.com.br";
const db = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (!internalSecret || request.headers.get("x-relationship-secret") !== internalSecret) return json({ ok: false, error: "forbidden" }, 403);
  if (!supabaseUrl || !serviceRoleKey || !vapidPublicKey || !vapidPrivateKey) return json({ ok: false, error: "push_not_configured" }, 503);

  try {
    const payload = await request.json();
    const publicationId = String(payload?.publicationId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(publicationId)) return json({ ok: false, error: "invalid_publication_id" }, 400);

    const { data: publication, error: publicationError } = await db.from("relationship_publications")
      .select("id,title,body,cta_url,audience,status")
      .eq("id", publicationId)
      .maybeSingle();
    if (publicationError || !publication || publication.status !== "published") return json({ ok: false, error: "publication_not_found" }, 404);

    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
    const { data: subscriptions, error } = await db.from("relationship_push_subscriptions")
      .select("id,contact_id,endpoint,p256dh,auth,relationship_contacts!inner(id,source_type,linked_client_id,linked_user_id,email_opt_in)")
      .is("revoked_at", null)
      .limit(5000);
    if (error) throw error;

    const eligible = (subscriptions ?? []).filter((item: any) => {
      const contact = item.relationship_contacts;
      if (!contact) return false;
      if (publication.audience === "leads") return !contact.linked_client_id && !contact.linked_user_id;
      if (publication.audience === "clients") return Boolean(contact.linked_client_id || contact.linked_user_id);
      return true;
    });

    let sent = 0;
    let failed = 0;
    for (const sub of eligible) {
      const delivery = {
        publication_id: publicationId,
        contact_id: sub.contact_id,
        channel: "push",
      };
      const { error: reserveError } = await db.from("relationship_publication_deliveries")
        .upsert({ ...delivery, status: "pending" }, { onConflict: "publication_id,contact_id,channel", ignoreDuplicates: true });
      if (reserveError) console.error(JSON.stringify({ event: "push_delivery_reserve_failed", contactId: sub.contact_id, error: reserveError.message }));
      const { data: priorDelivery } = await db.from("relationship_publication_deliveries")
        .select("status").eq("publication_id", publicationId).eq("contact_id", sub.contact_id).eq("channel", "push").maybeSingle();
      if (priorDelivery?.status === "sent" || priorDelivery?.status === "read") continue;

      try {
        await webpush.sendNotification({
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
          expirationTime: null,
        }, JSON.stringify({
          title: publication.title,
          body: publication.body.slice(0, 220),
          url: publication.cta_url || "/site",
          tag: `dbs-publication-${publicationId}`,
        }));
        await db.from("relationship_publication_deliveries")
          .upsert({ ...delivery, status: "sent", sent_at: new Date().toISOString(), error_message: null }, { onConflict: "publication_id,contact_id,channel" });
        sent += 1;
      } catch (sendError) {
        const statusCode = Number((sendError as { statusCode?: number })?.statusCode ?? 0);
        if (statusCode === 404 || statusCode === 410) {
          await db.from("relationship_push_subscriptions").update({ revoked_at: new Date().toISOString() }).eq("id", sub.id);
        }
        await db.from("relationship_publication_deliveries").upsert({
          ...delivery,
          status: "failed",
          error_message: (sendError instanceof Error ? sendError.message : "push_delivery_failed").slice(0, 500),
        }, { onConflict: "publication_id,contact_id,channel" });
        failed += 1;
      }
    }

    return json({ ok: failed === 0, eligible: eligible.length, sent, failed });
  } catch (error) {
    console.error(JSON.stringify({ event: "relationship_push_failed", message: error instanceof Error ? error.message : "unknown_error" }));
    return json({ ok: false, error: "push_dispatch_failed" }, 500);
  }
});
