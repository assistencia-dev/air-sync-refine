import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.110.8";
import { enrichPublicWebsiteContacts, extractPublicContactMethods } from "./contact-enrichment.ts";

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

function mergeContactMethods(current: unknown, incoming: Array<Record<string, unknown>>) {
  const values = Array.isArray(current) ? current as Array<Record<string, unknown>> : [];
  const seen = new Set(values.map((item) => String(item.value ?? "").trim().toLowerCase()).filter(Boolean));
  for (const item of incoming) {
    const value = String(item.value ?? "").trim().toLowerCase();
    if (!value || seen.has(value)) continue;
    values.push({ ...item, value });
    seen.add(value);
  }
  return values;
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
  const byDomain = new Map<string, Record<string, unknown>>();
  for (const [index, raw] of organic.entries()) {
    const item = raw as Record<string, unknown>;
    const url = typeof item.link === "string" ? item.link : "";
    if (!/^https?:\/\//i.test(url)) continue;
    const domain = normalizeDomain(url);
    if (!domain) continue;
    const snippet = typeof item.snippet === "string" ? item.snippet.slice(0, 1200) : "";
    const contacts = extractPublicContactMethods(String(item.title ?? "") + " " + snippet, url, "serper_search");
    byDomain.set(domain, {
      id: String(index) + "-" + crypto.randomUUID(),
      company: String(item.title ?? "Resultado sem título").slice(0, 240),
      website: url, domain,
      email: contacts.emails[0]?.value ?? "", phone: contacts.phones[0]?.value ?? "",
      emails: contacts.emails, phones: contacts.phones,
      emailSourceUrl: contacts.emails[0]?.sourceUrl ?? "", phoneSourceUrl: contacts.phones[0]?.sourceUrl ?? "",
      contextSnippet: snippet, searchKeyword: keyword, searchLocation: location,
      sourceUrl: url, position: Number(item.position ?? index + 1),
    });
  }

  // Local Places returns public business phone numbers and websites. It is only
  // called when the user supplied a region, so broad national research uses one
  // provider query while localized research adds one Serper credit for Places.
  let placesLookupAvailable = false;
  if (location) {
    try {
      const placesResponse = await fetch("https://google.serper.dev/places", {
        method: "POST",
        headers: { "X-API-KEY": SEARCH_API_KEY, "content-type": "application/json" },
        body: JSON.stringify({ q: query, num: limit, gl: "br", hl: "pt-br", location }),
        signal: AbortSignal.timeout(18000),
      });
      if (placesResponse.ok) {
        const placesData = await placesResponse.json();
        const places = Array.isArray(placesData?.places) ? placesData.places : [];
        placesLookupAvailable = true;
        for (const [index, raw] of places.entries()) {
          const place = raw as Record<string, unknown>;
          const website = typeof place.website === "string" && /^https?:\/\//i.test(place.website) ? place.website : "";
          const domain = normalizeDomain(website);
          const rawPhone = typeof place.phoneNumber === "string"
            ? place.phoneNumber
            : typeof place.phone === "string" ? place.phone : "";
          let phoneDigits = rawPhone.replace(/\D/g, "");
          if (phoneDigits.startsWith("55") && (phoneDigits.length === 12 || phoneDigits.length === 13)) phoneDigits = phoneDigits.slice(2);
          const phone = phoneDigits.length === 10 || phoneDigits.length === 11 || (phoneDigits.length === 8 && /^(?:4004|3003)\d{4}$/.test(phoneDigits)) ? phoneDigits : "";
          const title = String(place.title ?? "Empresa local").trim().slice(0, 240);
          if (!website && !phone) continue;
          const key = domain || ("place-phone:" + phone + ":" + title.toLowerCase());
          const address = typeof place.address === "string" ? place.address.slice(0, 300) : "";
          const category = typeof place.category === "string" ? place.category.slice(0, 100) : "";
          const placeSourceUrl = typeof place.link === "string" && /^https?:\/\//i.test(place.link)
            ? place.link
            : typeof place.url === "string" && /^https?:\/\//i.test(place.url) ? place.url : "";
          const placePhones = phone ? [{
            value: phone, sourceUrl: placeSourceUrl, sourceType: "serper_places",
            sourceLabel: "Google Perfil da Empresa", confidence: 92,
          }] : [];
          const existing = byDomain.get(key);
          if (existing) {
            existing.phones = mergeContactMethods(existing.phones, placePhones);
            if (!existing.phone && phone) {
              existing.phone = phone;
              existing.phoneSourceUrl = placeSourceUrl || "Google Perfil da Empresa";
            }
            if (!existing.company || String(existing.company).length > String(place.title ?? "").length) {
              existing.company = String(place.title ?? existing.company).slice(0, 240);
            }
            if (address || category) {
              const detail = [category, address].filter(Boolean).join(" · ");
              existing.contextSnippet = [String(existing.contextSnippet ?? ""), detail].filter(Boolean).join(" | ").slice(0, 1200);
            }
            continue;
          }
          byDomain.set(key, {
            id: "places-" + index + "-" + crypto.randomUUID(),
            company: title,
            website, domain, email: "", phone,
            emails: [], phones: placePhones,
            emailSourceUrl: "", phoneSourceUrl: phone ? (placeSourceUrl || "Google Perfil da Empresa") : "",
            contextSnippet: [category, address].filter(Boolean).join(" · ").slice(0, 1200),
            searchKeyword: keyword, searchLocation: location,
            sourceUrl: website, position: Number(place.position ?? limit + index + 1),
          });
        }
      } else {
        console.warn("[relationship-radar] Places lookup unavailable", { status: placesResponse.status });
      }
    } catch (error) {
      console.warn("[relationship-radar] Places request failed; keeping web results", String(error));
    }
  }

  const results = [...byDomain.values()]
    .sort((a, b) => {
      const score = (item: Record<string, unknown>) =>
        (Array.isArray(item.emails) ? item.emails.length : Number(Boolean(item.email))) +
        (Array.isArray(item.phones) ? item.phones.length : Number(Boolean(item.phone)));
      return score(b) - score(a) || Number(a.position ?? 999) - Number(b.position ?? 999);
    })
    .slice(0, limit);

  // Visit only a small, bounded number of public company sites. The helper
  // accepts HTTPS hosts only, limits HTML bytes/time, and follows same-host
  // contact links only. It never submits forms or attempts authenticated pages.
  const websitesToEnrich = results
    .filter((item) => Boolean(item.website) && (!item.email || !item.phone))
    .slice(0, 8);
  for (let offset = 0; offset < websitesToEnrich.length; offset += 4) {
    const batch = websitesToEnrich.slice(offset, offset + 4);
    await Promise.all(batch.map(async (item) => {
      const contact = await enrichPublicWebsiteContacts(String(item.website));
      item.emails = mergeContactMethods(item.emails, contact.emails);
      item.phones = mergeContactMethods(item.phones, contact.phones);
      if (!item.email && contact.email) {
        item.email = contact.email;
        item.emailSourceUrl = contact.emailSourceUrl;
      }
      if (!item.phone && contact.phone) {
        item.phone = contact.phone;
        item.phoneSourceUrl = contact.phoneSourceUrl;
      }
    }));
  }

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
  return json({ ok: true, searchId: search.id, keyword, location, results: marked, contactsFound: {
    emails: marked.reduce((total: number, item: Record<string, unknown>) => total + (Array.isArray(item.emails) ? item.emails.length : Number(Boolean(item.email))), 0),
    phones: marked.reduce((total: number, item: Record<string, unknown>) => total + (Array.isArray(item.phones) ? item.phones.length : Number(Boolean(item.phone))), 0),
  }, placesLookupAvailable, durationMs: Date.now() - started }, 200, origin);
});
