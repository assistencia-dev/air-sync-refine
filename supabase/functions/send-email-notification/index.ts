import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.110.8";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const internalSecret = Deno.env.get("RELATIONSHIP_INTERNAL_SECRET") ?? "";
const resendApiKey = Deno.env.get("RESEND_API_KEY") ?? "";
const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") ?? "";

const db = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type,x-relationship-secret", "access-control-allow-methods": "POST,OPTIONS" } });
  }
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (!internalSecret || request.headers.get("x-relationship-secret") !== internalSecret) {
    return json({ ok: false, error: "forbidden" }, 403);
  }
  if (!supabaseUrl || !serviceRoleKey || !resendApiKey || !fromEmail) {
    return json({ ok: false, error: "email_service_not_configured" }, 503);
  }

  let outboxId = "";
  try {
    const payload = await request.json();
    outboxId = String(payload?.outboxId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(outboxId)) return json({ ok: false, error: "invalid_outbox_id" }, 400);

    const { data: row, error: readError } = await db
      .from("relationship_email_outbox")
      .select("id,to_email,subject,html_body,idempotency_key,status,attempts,publication_id,contact_id")
      .eq("id", outboxId)
      .maybeSingle();

    if (readError || !row) {
      console.error(JSON.stringify({ event: "relationship_email_outbox_read_failed", outboxId, error: readError?.message }));
      return json({ ok: false, error: "outbox_not_found" }, 404);
    }
    if (row.status === "sent") return json({ ok: true, status: "sent", duplicate: true });
    if (!row.to_email || !row.subject || !row.html_body) {
      return json({ ok: false, error: "outbox_payload_incomplete" }, 422);
    }

    await db.from("relationship_email_outbox")
      .update({ attempts: Number(row.attempts ?? 0) + 1, status: "pending", last_error: null, updated_at: new Date().toISOString() })
      .eq("id", outboxId);

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "authorization": `Bearer ${resendApiKey}`,
        "content-type": "application/json",
        "idempotency-key": row.idempotency_key,
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [row.to_email],
        subject: row.subject,
        html: row.html_body,
        tags: [{ name: "system", value: "dbs-air-relacionamento" }],
      }),
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = String(result?.message ?? result?.name ?? `Resend HTTP ${response.status}`).slice(0, 1000);
      await db.from("relationship_email_outbox")
        .update({ status: "failed", last_error: message, updated_at: new Date().toISOString() })
        .eq("id", outboxId);
      if (row.publication_id && row.contact_id) await db.from("relationship_publication_deliveries").update({ status: "failed", error_message: message }).eq("publication_id", row.publication_id).eq("contact_id", row.contact_id).eq("channel", "email");
      console.error(JSON.stringify({ event: "relationship_email_send_failed", outboxId, status: response.status, message }));
      return json({ ok: false, error: "resend_delivery_failed", message }, 502);
    }

    await db.from("relationship_email_outbox")
      .update({
        status: "sent",
        resend_message_id: typeof result?.id === "string" ? result.id : null,
        sent_at: new Date().toISOString(),
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", outboxId);
    if (row.publication_id && row.contact_id) {
      await db.from("relationship_publication_deliveries")
        .update({ status: "sent", sent_at: new Date().toISOString(), error_message: null })
        .eq("publication_id", row.publication_id).eq("contact_id", row.contact_id).eq("channel", "email");
    }

    return json({ ok: true, status: "sent", resendId: result?.id ?? null });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown_error";
    if (outboxId) {
      await db.from("relationship_email_outbox")
        .update({ status: "failed", last_error: message.slice(0, 1000), updated_at: new Date().toISOString() })
        .eq("id", outboxId);
    }
    console.error(JSON.stringify({ event: "relationship_email_unexpected_error", outboxId, message }));
    return json({ ok: false, error: "email_dispatch_failed" }, 500);
  }
});
