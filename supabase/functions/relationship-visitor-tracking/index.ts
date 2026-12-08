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
  const allowOrigin = allowedOrigins.includes(origin)
    ? origin
    : allowedOrigins[0] ?? "https://air-sync-refine.lovable.app";
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": allowOrigin,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
      vary: "Origin",
    },
  });
}

async function hmac(value: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SERVICE_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(signature)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function cleanText(value: unknown, maxLength = 100) {
  if (typeof value !== "string") return null;
  const cleaned = Array.from(value.trim())
    .filter((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)
    .join("")
    .slice(0, maxLength);
  return cleaned || null;
}

function safePath(value: unknown) {
  const raw = cleanText(value, 300);
  if (!raw || !raw.startsWith("/")) return "/";
  const pathname = raw.split("?")[0].split("#")[0] || "/";
  const segments = pathname.split("/").map((segment) => {
    let decoded = segment;
    try { decoded = decodeURIComponent(segment); } catch { /* keep the encoded segment */ }
    if (
      decoded.length > 64 ||
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(decoded) ||
      /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(decoded) ||
      /\+?\d[\d(). -]{6,}\d/.test(decoded)
    ) return ":id";
    return segment;
  });
  return segments.join("/").slice(0, 300) || "/";
}

function safeHost(value: unknown) {
  const raw = cleanText(value, 255);
  if (!raw) return null;
  try {
    const hostname = new URL("https://" + raw.replace(/^https?:\/\//i, "")).hostname.toLowerCase();
    return hostname && hostname.length <= 253 ? hostname : null;
  } catch {
    return null;
  }
}

function validDevice(value: unknown) {
  return ["desktop", "mobile", "tablet", "unknown"].includes(String(value))
    ? String(value)
    : "unknown";
}

function validBrowser(value: unknown) {
  return ["chrome", "edge", "firefox", "safari", "opera", "other"].includes(String(value))
    ? String(value)
    : "other";
}

function safeCampaign(value: unknown) {
  const cleaned = cleanText(value, 100);
  if (!cleaned || cleaned.includes("@") || /\+?\d[\d(). -]{7,}\d/.test(cleaned)) return null;
  return cleaned;
}

function validUuid(value: unknown) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin") ?? "";
  if (request.method === "OPTIONS") return json({ ok: true }, 200, origin);
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, origin);
  if (origin && !allowedOrigins.includes(origin)) return json({ ok: false, error: "origin_not_allowed" }, 403, origin);
  if (!SUPABASE_URL || SERVICE_KEY.length < 32) return json({ ok: false, error: "service_unavailable" }, 503, origin);

  const rawBody = await request.text();
  if (rawBody.length > 8000) return json({ ok: false, error: "payload_too_large" }, 413, origin);
  let input: Record<string, unknown>;
  try { input = JSON.parse(rawBody); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }

  const action = String(input.action ?? "");
  if (!["session_start", "page_view", "contact_intent", "withdraw"].includes(action)) {
    return json({ ok: false, error: "unsupported_action" }, 400, origin);
  }
  if (!validUuid(input.visitorId)) return json({ ok: false, error: "invalid_visitor_id" }, 400, origin);

  const visitorHash = await hmac("visitor:" + input.visitorId);

  if (action === "withdraw") {
    const { error } = await supabase.from("relationship_visitor_sessions")
      .delete().eq("visitor_hash", visitorHash);
    if (error) {
      console.error("[relationship-visitor] withdrawal failed", error.message);
      return json({ ok: false, error: "withdrawal_failed" }, 500, origin);
    }
    return json({ ok: true, withdrawn: true }, 200, origin);
  }

  if (!validUuid(input.sessionId)) return json({ ok: false, error: "invalid_session_id" }, 400, origin);
  if (action === "session_start" && input.consentVersion !== "website-analytics-v1") {
    return json({ ok: false, error: "consent_version_required" }, 400, origin);
  }

  if (action === "session_start") {
    const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (forwarded) {
      const ipHash = await hmac("visitor-start-rate:" + forwarded);
      const { data: allowed, error: rateError } = await supabase.rpc("relationship_consume_intake_limit", {
        p_ip_hash: ipHash,
        p_limit: 30,
        p_window_minutes: 10,
      });
      if (rateError) {
        console.error("[relationship-visitor] rate limit unavailable", rateError.message);
        return json({ ok: false, error: "rate_limit_unavailable" }, 503, origin);
      }
      if (allowed !== true) return json({ ok: false, error: "rate_limited" }, 429, origin);
    }
  }

  const sessionHash = await hmac("session:" + input.sessionId);
  const path = safePath(input.path);
  const referrerHost = action === "session_start" ? safeHost(input.referrerHost) : null;
  const utmSource = action === "session_start" ? safeCampaign(input.utmSource) : null;
  const utmMedium = action === "session_start" ? safeCampaign(input.utmMedium) : null;
  const utmCampaign = action === "session_start" ? safeCampaign(input.utmCampaign) : null;
  const deviceClass = action === "session_start" ? validDevice(input.deviceClass) : "unknown";
  const browserFamily = action === "session_start" ? validBrowser(input.browserFamily) : "other";
  const intentType = action === "contact_intent" && ["whatsapp", "chat_widget"].includes(String(input.intentType))
    ? String(input.intentType)
    : null;

  const { data, error } = await supabase.rpc("relationship_visitor_record_event", {
    p_action: action,
    p_session_hash: sessionHash,
    p_visitor_hash: visitorHash,
    p_path: path,
    p_referrer_host: referrerHost,
    p_utm_source: utmSource,
    p_utm_medium: utmMedium,
    p_utm_campaign: utmCampaign,
    p_device_class: deviceClass,
    p_browser_family: browserFamily,
    p_consent_version: action === "session_start" ? "website-analytics-v1" : null,
    p_intent_type: intentType,
  });

  if (error) {
    console.error("[relationship-visitor] event rejected", error.message);
    return json({ ok: false, error: "event_not_saved" }, 500, origin);
  }
  if (data !== true) return json({ ok: false, error: "session_not_found" }, 404, origin);
  return json({ ok: true }, 200, origin);
});
