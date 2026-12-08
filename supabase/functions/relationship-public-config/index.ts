import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.110.8";
const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { autoRefreshToken: false, persistSession: false } },
);
const allowedOrigins = (Deno.env.get("RELATIONSHIP_ALLOWED_ORIGINS") ??
  "https://air-sync-refine.lovable.app,https://dbsair.com.br,https://www.dbsair.com.br,http://localhost:5173,http://localhost:3000")
  .split(",").map((value) => value.trim()).filter(Boolean);
Deno.serve((request) => {
  const origin = request.headers.get("origin") ?? "";
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": allowedOrigins.includes(origin) ? origin : (allowedOrigins[0] ?? "https://air-sync-refine.lovable.app"),
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
    "vary": "Origin",
  };
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "GET" && request.method !== "POST") return new Response(JSON.stringify({ ok: false, error: "method_not_allowed" }), { status: 405, headers });
  if (origin && !allowedOrigins.includes(origin)) return new Response(JSON.stringify({ ok: false, error: "origin_not_allowed" }), { status: 403, headers });
  const publicKey = Deno.env.get("RELATIONSHIP_VAPID_PUBLIC_KEY") ?? "";
  const { data: settings } = await supabase.from("relationship_settings")
    .select("chat_online,welcome_message,offline_message").eq("id", true).maybeSingle();
  return new Response(JSON.stringify({
    ok: true,
    pushAvailable: Boolean(publicKey),
    vapidPublicKey: publicKey || null,
    chatOnline: settings?.chat_online !== false,
    welcomeMessage: settings?.welcome_message ?? "Olá! Como podemos ajudar sua empresa?",
    offlineMessage: settings?.offline_message ?? "Nossa equipe está temporariamente indisponível. Deixe sua mensagem e retornaremos.",
  }), { headers });
});
