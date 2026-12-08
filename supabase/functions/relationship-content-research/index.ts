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

function cleanText(value: unknown, limit: number) {
  return typeof value === "string" ? value.replace(/<[^>]*>/g, " ").replace(/\\s+/g, " ").trim().slice(0, limit) : "";
}

function safeHttpUrl(value: unknown) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : "";
  } catch {
    return "";
  }
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin") ?? "";
  if (request.method === "OPTIONS") return json({ ok: true }, 200, origin);
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, origin);
  if (origin && !allowedOrigins.includes(origin)) return json({ ok: false, error: "origin_not_allowed" }, 403, origin);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ ok: false, error: "service_unavailable" }, 503, origin);

  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\\s+/i, "").trim();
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
  const query = String(body.query ?? "").trim().slice(0, 240);
  const mode = String(body.mode ?? "news");
  const timeRange = String(body.timeRange ?? "month");
  const limit = Math.max(1, Math.min(10, Math.trunc(Number(body.limit ?? 8) || 8)));
  const endpointByMode: Record<string, string> = { news: "news", scholar: "scholar", web: "search" };
  const tbsByRange: Record<string, string> = {
    day: "qdr:d", week: "qdr:w", month: "qdr:m", year: "qdr:y",
  };
  if (query.length < 3) return json({ ok: false, error: "query_required" }, 400, origin);
  if (!endpointByMode[mode]) return json({ ok: false, error: "invalid_research_mode" }, 400, origin);
  if (!SEARCH_API_KEY) return json({ ok: false, error: "search_api_key_missing" }, 503, origin);

  // One selected Serper vertical per action keeps API-credit use predictable.
  const endpoint = endpointByMode[mode];
  let external: Response;
  try {
    external = await fetch("https://google.serper.dev/" + endpoint, {
      method: "POST",
      headers: { "X-API-KEY": SEARCH_API_KEY, "content-type": "application/json" },
      body: JSON.stringify({
        q: query, num: limit, gl: "br", hl: "pt-br",
        ...(tbsByRange[timeRange] ? { tbs: tbsByRange[timeRange] } : {}),
      }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    console.error("[relationship-content-research] provider request failed", String(error));
    return json({ ok: false, error: "search_provider_unavailable" }, 502, origin);
  }

  if (!external.ok) {
    const message = external.status === 401 || external.status === 403
      ? "A Serper recusou a chave configurada."
      : external.status === 429 ? "Limite de consultas da Serper atingido."
      : "A Serper não conseguiu concluir a pesquisa.";
    return json({
      ok: false,
      error: external.status === 401 || external.status === 403 ? "search_api_key_invalid"
        : external.status === 429 ? "search_rate_limited" : "search_provider_error",
      message,
    }, 502, origin);
  }

  let data: Record<string, unknown>;
  try { data = await external.json(); } catch {
    return json({ ok: false, error: "invalid_provider_response" }, 502, origin);
  }
  const collection = mode === "news"
    ? (Array.isArray(data.news) ? data.news : Array.isArray(data.organic) ? data.organic : [])
    : (Array.isArray(data.organic) ? data.organic : Array.isArray(data.scholar) ? data.scholar : []);
  const seen = new Set<string>();
  const results = collection.flatMap((raw, index) => {
    const item = raw as Record<string, unknown>;
    const url = safeHttpUrl(item.link ?? item.url);
    const title = cleanText(item.title, 360);
    if (!url || title.length < 4 || seen.has(url)) return [];
    seen.add(url);
    const sourceRecord = item.source && typeof item.source === "object"
      ? item.source as Record<string, unknown> : null;
    const domain = (() => { try { return new URL(url).hostname.replace(/^www\\./, ""); } catch { return ""; } })();
    return [{
      id: mode + "-" + index + "-" + url,
      title,
      url,
      snippet: cleanText(item.snippet ?? item.description ?? item.abstract, 1800),
      publisher: cleanText(sourceRecord?.name ?? item.source ?? item.publicationInfo, 180),
      publishedAt: cleanText(item.date ?? item.published ?? item.year, 80),
      domain,
      authors: cleanText(item.authors, 300),
      citedBy: cleanText(item.citedBy?.toString?.() ?? "", 80),
      mode,
    }];
  }).slice(0, limit);

  return json({
    ok: true, mode, query, results,
    resultsCount: results.length,
    providerCredits: typeof data.credits === "number" ? data.credits : null,
    note: "Resultados e trechos de pesquisa para curadoria. Abra a fonte original e confirme as informações antes de publicar.",
  }, 200, origin);
});
