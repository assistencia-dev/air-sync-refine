import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.110.8";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SEARCH_API_KEY = Deno.env.get("SEARCH_API_KEY") ?? "";
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const allowedOrigins = (Deno.env.get("RELATIONSHIP_ALLOWED_ORIGINS") ??
  "https://air-sync-refine.lovable.app")
  .split(",").map((value) => value.trim()).filter(Boolean);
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
function normalizeDomain(value: string) {
  try {
    const candidate = value.startsWith("http") ? value : "https://" + value;
    return new URL(candidate).hostname.toLowerCase().replace(/^www\./, "");
  } catch { return ""; }
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin") ?? "";
  if (request.method === "OPTIONS") return json({ ok: true }, 200, origin);
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, origin);
  if (origin && !allowedOrigins.includes(origin)) return json({ ok: false, error: "origin_not_allowed" }, 403, origin);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ ok: false, error: "service_unavailable" }, 503, origin);
  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return json({ ok: false, error: "unauthorized" }, 401, origin);
  const { data: authData, error: authError } = await supabase.auth.getUser(token);
  if (authError || !authData.user) return json({ ok: false, error: "unauthorized" }, 401, origin);
  const { data: profile, error: profileError } = await supabase.from("users")
    .select("id,role_key,status").eq("auth_id", authData.user.id).maybeSingle();
  if (profileError || !profile || profile.status !== "ativo" || profile.role_key !== "SUPER_ADMIN") {
    return json({ ok: false, error: "super_admin_required" }, 403, origin);
  }

  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
  const keyword = String(body.keyword ?? "").trim().slice(0, 180);
  const location = String(body.location ?? "").trim().slice(0, 120);
  const requestedLimit = Number(body.limit ?? 10);
  const limit = Math.max(1, Math.min(30, Number.isFinite(requestedLimit) ? Math.trunc(requestedLimit) : 10));
  if (keyword.length < 2) return json({ ok: false, error: "keyword_required" }, 400, origin);
  if (!SEARCH_API_KEY) return json({ ok: false, error: "search_api_key_missing", message: "Configure SEARCH_API_KEY nos Secrets do Supabase." }, 503, origin);

  const query = location ? keyword + " " + location : keyword;
  const started = Date.now();
  let external: Response;
  try {
    external = await fetch("https://google.serper.dev/search", {
      method: "POST",
      headers: { "X-API-KEY": SEARCH_API_KEY, "content-type": "application/json" },
      body: JSON.stringify({ q: query, num: limit, gl: "br", hl: "pt-br", ...(location ? { location } : {}) }),
      signal: AbortSignal.timeout(25000),
    });
  } catch (error) {
    console.error("[relationship-radar] provider request failed", String(error));
    return json({ ok: false, error: "search_provider_unavailable" }, 502, origin);
  }
  if (!external.ok) {
    const providerStatus = external.status;
    const known: Record<number, { code: string; message: string }> = {
      401: { code: "search_api_key_invalid", message: "A Serper recusou a SEARCH_API_KEY. Confira se a chave está correta e ativa nos Secrets do Supabase." },
      403: { code: "search_api_key_forbidden", message: "A chave Serper não tem permissão para esta busca. Confira a conta e as permissões do provedor." },
      402: { code: "search_quota_exhausted", message: "A cota ou os créditos da conta Serper foram esgotados." },
      429: { code: "search_rate_limited", message: "O limite de buscas da Serper foi atingido. Aguarde e tente novamente." },
    };
    const item = known[providerStatus];
    const code = item?.code ?? (providerStatus >= 500 ? "search_provider_unavailable" : "search_provider_error");
    const message = item?.message ?? "O provedor de pesquisa respondeu com erro (HTTP " + providerStatus + ").";
    console.error("[relationship-radar] provider error", { status: providerStatus, code });
    return json({ ok: false, error: code, message, providerStatus }, providerStatus === 429 ? 429 : 502, origin);
  }

  const data = await external.json();
  const organic = Array.isArray(data?.organic) ? data.organic : [];
  const results = organic.map((item: Record<string, unknown>, index: number) => {
    const url = typeof item.link === "string" ? item.link : "";
    const snippet = typeof item.snippet === "string" ? item.snippet.slice(0, 1200) : "";
    const combined = String(item.title ?? "") + " " + snippet;
    const email = combined.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] ?? "";
    const phone = combined.match(/(?:\+?55\s?)?(?:\(?\d{2}\)?\s?)?(?:9\d{4}|\d{4})[-.\s]?\d{4}/)?.[0] ?? "";
    return {
      id: String(index) + "-" + crypto.randomUUID(),
      company: String(item.title ?? "Resultado sem título").slice(0, 240),
      website: url, domain: normalizeDomain(url), email, phone,
      contextSnippet: snippet, searchKeyword: keyword, searchLocation: location,
      sourceUrl: url, position: Number(item.position ?? index + 1),
    };
  }).filter((item: Record<string, unknown>) => item.website.startsWith("https://") || item.website.startsWith("http://"));

  const { data: search, error: historyError } = await supabase.from("relationship_radar_searches").insert({
    keyword, location: location || null, results_count: results.length, created_by: profile.id,
  }).select("id").single();
  if (historyError) {
    console.error("[relationship-radar] search history write failed", historyError.message);
    return json({ ok: false, error: "search_history_save_failed" }, 500, origin);
  }

  const { data: blocked } = await supabase.from("relationship_blocked_domains").select("domain_normalized");
  const blockedDomains = (blocked ?? []).map((row: { domain_normalized: string }) => row.domain_normalized);
  const marked = results.map((item: Record<string, unknown>) => ({
    ...item,
    blocked: blockedDomains.some((domain: string) => item.domain === domain || String(item.domain).endsWith("." + domain)),
  }));
  return json({ ok: true, searchId: search.id, keyword, location, results: marked, durationMs: Date.now() - started }, 200, origin);
});
