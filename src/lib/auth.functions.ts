import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { normalizeLoginIdentifier } from "@/lib/login-identifier.mjs";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";

const BOOTSTRAP_EMAIL = "dbsassistencia123@dbsair.internal";
const INVALID_LOGIN_ERROR = "Usuário ou senha inválidos.";

async function hmacHex(secret: string, value: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function consumePublicLoginAttempt(identifierKey: string) {
  const request = getRequest();
  const headers = request?.headers;
  // Prefer edge-provided client IP headers; the raw IP and identifier never leave this handler.
  const forwarded = headers?.get("x-forwarded-for")?.split(",")[0]?.trim();
  const clientIp = headers?.get("cf-connecting-ip")?.trim()
    || headers?.get("x-real-ip")?.trim()
    || forwarded
    || "unknown";
  const secret = process.env.DBS_LOGIN_RATE_LIMIT_SECRET
    || process.env.DBS_SUPABASE_SERVICE_ROLE_KEY
    || process.env.DBS_SUPABASE_SECRET_KEY
    || process.env.SUPABASE_SECRET_KEY
    || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error(INVALID_LOGIN_ERROR);

  const [ipHash, identifierHash] = await Promise.all([
    hmacHex(secret, "ip:" + clientIp),
    hmacHex(secret, "identifier:" + identifierKey),
  ]);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await (supabaseAdmin as any).rpc("dbs_auth_consume_login_attempts", {
    p_key_hashes: [ipHash, identifierHash],
    p_max_attempts: 10,
    p_window_seconds: 600,
  });
  if (error) {
    console.error("[auth] Login rate-limit check failed:", error.message);
    throw new Error(INVALID_LOGIN_ERROR);
  }
  if (data !== true) throw new Error(INVALID_LOGIN_ERROR);
}

async function findBootstrapAuthId(supabaseAdmin: any, email: string) {
  const perPage = 1000;
  for (let page = 1; ; page += 1) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
    if (error) throw new Error("Não foi possível confirmar o administrador inicial.");
    const found = (data?.users ?? []).find((user: any) => String(user.email || "").toLowerCase() === email.toLowerCase());
    if (found?.id) return String(found.id);
    if (!Array.isArray(data?.users) || data.users.length < perPage) return null;
  }
}

async function createResolvedLoginSession(email: string, password: string) {
  const [{ createClient }, { DBS_SUPABASE_URL, DBS_SUPABASE_PUBLISHABLE_KEY }] = await Promise.all([
    import("@supabase/supabase-js"),
    import("@/integrations/supabase/project-config"),
  ]);
  if (!DBS_SUPABASE_URL || !DBS_SUPABASE_PUBLISHABLE_KEY) {
    throw new Error(INVALID_LOGIN_ERROR);
  }

  const authClient = createClient(DBS_SUPABASE_URL, DBS_SUPABASE_PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { data, error } = await authClient.auth.signInWithPassword({ email, password });
  if (error || !data.session?.access_token || !data.session?.refresh_token) {
    throw new Error(INVALID_LOGIN_ERROR);
  }

  // Return only the session credentials after successful authentication.
  // Never return the resolved account e-mail to the public login caller.
  return {
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
  };
}

/**
 * Resolves and authenticates a username, e-mail or CPF without returning an
 * account e-mail. Exact identity lookup and IP/identifier rate limits run
 * before Auth sign-in; invalid identities and wrong passwords share one error.
 */
export const resolveLogin = createServerFn({ method: "POST" })
  .validator((input: { identifier: string; password: string }) => ({
    identifier: typeof input?.identifier === "string" ? input.identifier.trim() : "",
    password: typeof input?.password === "string" ? input.password : "",
  }))
  .handler(async ({ data }) => {
    if (!data.identifier || !data.password || data.password.length > 1024) {
      throw new Error(INVALID_LOGIN_ERROR);
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const normalized = normalizeLoginIdentifier(data.identifier);
    const rateKey = normalized ? normalized.kind + ":" + normalized.value : "invalid";
    await consumePublicLoginAttempt(rateKey);

    if (normalized) {
      const { data: matches, error: lookupError } = await (supabaseAdmin as any).rpc("dbs_auth_resolve_login_identity", {
        p_kind: normalized.kind,
        p_value: normalized.value,
      });
      if (lookupError) {
        console.error("[auth] Exact login lookup failed:", lookupError.message);
        throw new Error(INVALID_LOGIN_ERROR);
      }
      const found = Array.isArray(matches) ? matches[0] : null;
      if (found?.email) {
        // Keep the suspended-account notice only after the account identity is confirmed.
        if (found.status && found.status !== "ativo") {
          throw new Error("Acesso suspenso. Entre em contato com a DBS Air.");
        }
        return createResolvedLoginSession(String(found.email), data.password);
      }
    }

    const bootstrapUsername = String(process.env.DBS_SUPER_ADMIN_BOOTSTRAP_USERNAME || "").trim();
    const bootstrapPassword = process.env.DBS_SUPER_ADMIN_BOOTSTRAP_PASSWORD;
    const isBootstrapIdentifier = Boolean(
      normalized
      && normalized.kind === "username"
      && bootstrapUsername
      && normalized.value === bootstrapUsername.toLowerCase(),
    );
    if (!isBootstrapIdentifier) throw new Error(INVALID_LOGIN_ERROR);

    if (!bootstrapPassword || bootstrapPassword.length < 12) {
      throw new Error(
        "A conta inicial não existe. Configure DBS_SUPER_ADMIN_BOOTSTRAP_USERNAME e DBS_SUPER_ADMIN_BOOTSTRAP_PASSWORD no ambiente do servidor (senha mínima de 12 caracteres) antes de usar a inicialização.",
      );
    }
    if (data.password !== bootstrapPassword) throw new Error(INVALID_LOGIN_ERROR);

    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email: BOOTSTRAP_EMAIL,
      password: bootstrapPassword,
      email_confirm: true,
      user_metadata: { username: bootstrapUsername },
    });
    if (createErr && !/already/i.test(createErr.message)) {
      console.error("[auth] Bootstrap administrator creation failed:", createErr.message);
      throw new Error(INVALID_LOGIN_ERROR);
    }
    const authId = created?.user?.id ?? await findBootstrapAuthId(supabaseAdmin, BOOTSTRAP_EMAIL);
    if (!authId) throw new Error(INVALID_LOGIN_ERROR);

    const { error: profileError } = await supabaseAdmin.from("users").upsert(
      {
        auth_id: authId,
        username: bootstrapUsername,
        email: BOOTSTRAP_EMAIL,
        full_name: "Super Administrador DBS Air",
        role_key: "SUPER_ADMIN",
      },
      { onConflict: "auth_id" },
    );
    if (profileError) {
      console.error("[auth] Bootstrap administrator profile upsert failed:", profileError.message);
      throw new Error(INVALID_LOGIN_ERROR);
    }
    return createResolvedLoginSession(BOOTSTRAP_EMAIL, data.password);
  });

/** Backwards-compatible profile lookup. Related labels are optional and never gate the role. */
export const getMyProfile = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("users")
      .select("id, username, full_name, email, role_key, unit_id, company_id, is_unit_manager, status")
      .eq("auth_id", context.userId)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) return null;
    if (data.status && data.status !== "ativo") {
      throw new Error("Acesso suspenso. Entre em contato com a DBS Air.");
    }

    let unit: { name: string; cnpj: string | null; address_json: Json | null } | null = null;
    let company: { legal_name: string; trade_name: string | null } | null = null;
    if (data.unit_id) {
      const result = await supabaseAdmin
        .from("units")
        .select("name, cnpj, address_json")
        .eq("id", data.unit_id)
        .maybeSingle();
      if (!result.error) unit = result.data;
    }
    if (data.company_id) {
      const result = await supabaseAdmin
        .from("companies")
        .select("legal_name, trade_name")
        .eq("id", data.company_id)
        .maybeSingle();
      if (!result.error) company = result.data;
    }

    return { ...data, unit, company };
  });
