import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { DBS_SUPABASE_PUBLISHABLE_KEY, DBS_SUPABASE_URL } from "@/integrations/supabase/project-config";
import { INVALID_LOGIN_MESSAGE, parseLoginIdentifier } from "@/lib/login-security";
import type { Json } from "@/integrations/supabase/types";

const BOOTSTRAP_EMAIL = "dbsassistencia123@dbsair.internal";
const BOOTSTRAP_PASSWORD_CONFIGURATION_ERROR =
  "A conta inicial não existe. Configure DBS_SUPER_ADMIN_BOOTSTRAP_PASSWORD no ambiente do servidor (mínimo de 12 caracteres) antes de usar a inicialização.";

function toHex(value: ArrayBuffer): string {
  return Array.from(new Uint8Array(value), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function keyedDigest(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toHex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}

async function enforceLoginRateLimit(identifier: string, supabaseAdmin: any) {
  const headers = getRequest()?.headers;
  const forwarded = headers?.get("x-forwarded-for")
    ?.split(",").map((value) => value.trim()).filter(Boolean);
  const ip = headers?.get("cf-connecting-ip")
    || headers?.get("x-real-ip")
    || headers?.get("true-client-ip")
    || forwarded?.at(-1);
  if (!ip) {
    // Never collapse every anonymous visitor into a shared "unknown IP" bucket.
    // The hosting proxy must forward a trusted client-IP header for login.
    throw new Error("Autenticação temporariamente indisponível. Tente novamente mais tarde.");
  }

  const hashSecret = process.env.DBS_LOGIN_RATE_LIMIT_HASH_SECRET
    || process.env.DBS_SUPABASE_SERVICE_ROLE_KEY
    || process.env.DBS_SUPABASE_SECRET_KEY
    || process.env.SUPABASE_SECRET_KEY
    || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!hashSecret) throw new Error("Autenticação temporariamente indisponível. Tente novamente mais tarde.");

  const [identifierHash, ipHash] = await Promise.all([
    keyedDigest("identifier:" + identifier.toLocaleLowerCase("en-US"), hashSecret),
    keyedDigest("ip:" + ip, hashSecret),
  ]);
  const { data, error } = await supabaseAdmin.rpc("dbs_consume_login_attempt", {
    p_identifier_hash: identifierHash,
    p_ip_hash: ipHash,
  });
  if (error) throw new Error("Autenticação temporariamente indisponível. Tente novamente mais tarde.");
  if (data !== true) throw new Error("Muitas tentativas de acesso. Aguarde 10 minutos e tente novamente.");
}

async function findBootstrapAuthId(supabaseAdmin: any, email: string): Promise<string | null> {
  for (let page = 1; page <= 1000; page += 1) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error("Não foi possível confirmar a conta inicial no Auth.");
    const users = Array.isArray(data?.users) ? data.users : [];
    const match = users.find((user: any) => String(user.email || "").toLocaleLowerCase("en-US") === email.toLocaleLowerCase("en-US"));
    if (match?.id) return String(match.id);
    if (users.length < 1000) return null;
  }
  throw new Error("Não foi possível confirmar a conta inicial no Auth.");
}

/**
 * Resolves and authenticates a literal e-mail, username, or CPF entirely on
 * the server. Only session tokens are returned; the mapped internal e-mail
 * is never sent to an unauthenticated browser.
 */
export const resolveLogin = createServerFn({ method: "POST" })
  .validator((input: { identifier: string; password: string }) => ({
    identifier: typeof input?.identifier === "string" ? input.identifier.trim().slice(0, 320) : "",
    password: typeof input?.password === "string" ? input.password : "",
  }))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const raw = data.identifier;
    const parsed = parseLoginIdentifier(raw);

    await enforceLoginRateLimit(parsed?.value ?? raw.toLocaleLowerCase("en-US"), supabaseAdmin);

    if (!parsed || !data.password || data.password.length > 1024) {
      throw new Error(INVALID_LOGIN_MESSAGE);
    }

    const adminDb = supabaseAdmin as any;
    const { data: identities, error: lookupError } = await adminDb.rpc("dbs_resolve_login_identity", {
      p_kind: parsed.kind,
      p_identifier: parsed.value,
    });
    if (lookupError) throw new Error("Autenticação temporariamente indisponível. Tente novamente mais tarde.");

    let identity = Array.isArray(identities) && identities.length === 1 ? identities[0] : null;
    const bootstrapUsername = String(process.env.DBS_SUPER_ADMIN_BOOTSTRAP_USERNAME || "")
      .trim()
      .toLocaleLowerCase("en-US");

    if (!identity && parsed.kind === "username" && bootstrapUsername && parsed.value === bootstrapUsername) {
      const bootstrapPassword = process.env.DBS_SUPER_ADMIN_BOOTSTRAP_PASSWORD;
      if (!bootstrapPassword || bootstrapPassword.length < 12) {
        throw new Error(BOOTSTRAP_PASSWORD_CONFIGURATION_ERROR);
      }
      if (data.password !== bootstrapPassword) throw new Error(INVALID_LOGIN_MESSAGE);

      const { data: created, error: createError } = await adminDb.auth.admin.createUser({
        email: BOOTSTRAP_EMAIL,
        password: bootstrapPassword,
        email_confirm: true,
        user_metadata: { username: process.env.DBS_SUPER_ADMIN_BOOTSTRAP_USERNAME },
      });
      if (createError && !/already/i.test(createError.message)) {
        throw new Error("Não foi possível inicializar a conta administrativa.");
      }

      const authId = created?.user?.id || await findBootstrapAuthId(adminDb, BOOTSTRAP_EMAIL);
      if (!authId) throw new Error("Não foi possível inicializar a conta administrativa.");

      const { error: profileError } = await adminDb.from("users").upsert(
        {
          auth_id: authId,
          username: process.env.DBS_SUPER_ADMIN_BOOTSTRAP_USERNAME,
          email: BOOTSTRAP_EMAIL,
          full_name: "Super Administrador DBS Air",
          role_key: "SUPER_ADMIN",
        },
        { onConflict: "auth_id" },
      );
      if (profileError) throw new Error("Não foi possível inicializar a conta administrativa.");
      identity = { email: BOOTSTRAP_EMAIL, status: "ativo" };
    }

    if (!identity?.email) throw new Error(INVALID_LOGIN_MESSAGE);
    if (identity.status && identity.status !== "ativo") {
      throw new Error("Acesso suspenso. Entre em contato com a DBS Air.");
    }

    const authResponse = await fetch(`${DBS_SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        apikey: DBS_SUPABASE_PUBLISHABLE_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify({ email: identity.email, password: data.password }),
    });
    let authPayload: any = null;
    try {
      authPayload = await authResponse.json();
    } catch {
      authPayload = null;
    }
    if (!authResponse.ok || typeof authPayload?.access_token !== "string" || typeof authPayload?.refresh_token !== "string") {
      throw new Error(INVALID_LOGIN_MESSAGE);
    }

    return {
      access_token: authPayload.access_token,
      refresh_token: authPayload.refresh_token,
      expires_in: Number(authPayload.expires_in || 0),
      expires_at: Number(authPayload.expires_at || 0),
      token_type: String(authPayload.token_type || "bearer"),
    };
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
