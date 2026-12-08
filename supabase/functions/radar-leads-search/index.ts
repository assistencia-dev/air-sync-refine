import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.110.8";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const searchApiKey = Deno.env.get("SEARCH_API_KEY") ?? "";
const db = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
function normalizeDomain(value: string) {
  try {
    const host = new URL(value.startsWith("http") ? value : `https://${value}`).hostname.toLowerCase();
    return host.replace(/^www\./, "");
  } catch { return ""; }
}
function cleanCompany(title: string) {
  return title.split(/\s[|–—-]\s/)[0].trim().slice(0, 180);
}
function extractEmail(text: string) {
  return text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0]?.toLowerCase() ?? null;
}
function extractPhone(text: string) {
  const match = text.match(/(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?(?:9?\d{4})[-.\s]?\d{4}/);
  return match?.[0]?.replace(/\s+/g, " ").trim() ?? null;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization,apikey,content-type", "access-control-allow-methods": "POST,OPTIONS" } });
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!token || !supabaseUrl || !serviceRoleKey) return json({ ok: false, error: "unauthorized" }, 401);

  const { data: authData, error: authError } = await db.auth.getUser(token);
  if (authError || !authData.user) return json({ ok: false, error: "invalid_session" }, 401);
  const { data: profile, error: profileError } = await db
    .from("users")
    .select("id,role_key,status")
    .eq("auth_id", authData.user.id)
    .maybeSingle();
  if (profileError || !profile || profile.status !== "ativo" || profile.role_key !== "SUPER_ADMIN") {
    return json({ ok: false, error: "super_admin_required" }, 403);
  }
  if (!searchApiKey) return json({ ok: false, error: "SEARCH_API_KEY_not_configured" }, 503);

  try {
    const payload = await request.json();
    const keyword = String(payload?.keyword ?? "").trim().slice(0, 180);
    const location = String(payload?.location ?? "").trim().slice(0, 120);
    const limit = Math.max(1, Math.min(20, Math.trunc(Number(payload?.limit ?? 10))));
    if (keyword.length < 2) return json({ ok: false, error: "keyword_required" }, 400);

    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count, error: rateError } = await db.from("relationship_search_history")
      .select("id", { count: "exact", head: true })
      .eq("created_by", profile.id)
      .gte("created_at", since);
    if (rateError) console.error(JSON.stringify({ event: "radar_rate_check_failed", error: rateError.message }));
    else if ((count ?? 0) >= 30) return json({ ok: false, error: "radar_hourly_limit_reached" }, 429);

    const searchResponse = await fetch("https://google.serper.dev/search", {
      method: "POST",
      headers: { "X-API-KEY": searchApiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        q: location ? `${keyword} ${location}` : keyword,
        gl: "br",
        hl: "pt-br",
        num: limit,
      }),
    });
    const raw = await searchResponse.json().catch(() => ({}));
    if (!searchResponse.ok) {
      console.error(JSON.stringify({ event: "radar_provider_failed", status: searchResponse.status }));
      return json({ ok: false, error: "search_provider_failed" }, 502);
    }

    const organic = Array.isArray(raw?.organic) ? raw.organic : [];
    const seen = new Set<string>();
    const results = organic.map((item: Record<string, unknown>) => {
      const website = String(item.link ?? "").slice(0, 1000);
      const domain = normalizeDomain(website);
      if (!website || !domain || seen.has(domain)) return null;
      seen.add(domain);
      const snippet = String(item.snippet ?? "").slice(0, 1600);
      const title = cleanCompany(String(item.title ?? "Empresa identificada"));
      const combined = `${String(item.title ?? "")} ${snippet}`;
      return {
        company: title,
        website,
        domain,
        email: extractEmail(combined),
        phone: extractPhone(combined),
        context_snippet: snippet,
        search_keyword: keyword,
        source_url: website,
      };
    }).filter(Boolean).slice(0, limit);

    return json({ ok: true, keyword, location: location || null, results, results_count: results.length });
  } catch (error) {
    console.error(JSON.stringify({ event: "radar_unexpected_error", message: error instanceof Error ? error.message : "unknown_error" }));
    return json({ ok: false, error: "radar_search_failed" }, 500);
  }
});
