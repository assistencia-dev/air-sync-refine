import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { DBS_SUPABASE_PUBLISHABLE_KEY, DBS_SUPABASE_URL } from "@/integrations/supabase/project-config";
import { escapePostgrestLikePattern, INVALID_LOGIN_MESSAGE, parseLoginIdentifier } from "@/lib/login-security";
import type { Json } from "@/integrations/supabase/types";

const BOOTSTRAP_USERNAME = "DBSASSISTENCIA123";
const BOOTSTRAP_EMAIL = "dbsassistencia123@dbsair.internal";
let loginIdentityFallbackLogged = false;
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

async function resolveLoginIdentityFallback(adminDb: any, parsed: { kind: "email" | "username" | "cpf"; value: string }) {
  let query = adminDb.from("users").select("email, status").limit(2);
  if (parsed.kind === "email") {
    query = query.ilike("email", escapePostgrestLikePattern(parsed.value));
  } else if (parsed.kind === "username") {
    query = query.ilike("username", escapePostgrestLikePattern(parsed.value));
  } else {
    const formattedCpf = parsed.value.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
    query = query.in("cpf", [parsed.value, formattedCpf]);
  }

  const { data, error } = await query.maybeSingle();
  if (error) throw new Error("Autenticação temporariamente indisponível. Tente novamente mais tarde.");
  return data;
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
    const INITIAL_ADMIN_CONFIGURATION_ERROR = "A conta inicial não existe. Configure a variável de senha inicial no ambiente do servidor (mínimo de 12 caracteres) antes de usar a inicialização.";
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const parsed = parseLoginIdentifier(data.identifier);

    if (!parsed || !data.password || data.password.length > 1024) {
      throw new Error(INVALID_LOGIN_MESSAGE);
    }

    const adminDb = supabaseAdmin as any;
    const { data: identities, error: lookupError } = await adminDb.rpc("dbs_resolve_login_identity", {
      p_kind: parsed.kind,
      p_identifier: parsed.value,
    });

    let identity = Array.isArray(identities) && identities.length === 1 ? identities[0] : null;
    if (lookupError) {
      if (!loginIdentityFallbackLogged) {
        console.error("[DBS Air] Resolvedor adicional de identidade indisponível; usando consulta exata compatível.", lookupError.code ?? "RPC_UNAVAILABLE");
        loginIdentityFallbackLogged = true;
      }
      identity = await resolveLoginIdentityFallback(adminDb, parsed);
    }

    const bootstrapUsername = String(process.env.DBS_SUPER_ADMIN_BOOTSTRAP_USERNAME || BOOTSTRAP_USERNAME)
      .trim()
      .toLocaleLowerCase("en-US");

    if (!identity && parsed.kind === "username" && parsed.value === bootstrapUsername) {
      const BOOTSTRAP_PASSWORD = process.env.DBS_SUPER_ADMIN_BOOTSTRAP_PASSWORD;
      if (!BOOTSTRAP_PASSWORD || BOOTSTRAP_PASSWORD.length < 12) {
        throw new Error(INITIAL_ADMIN_CONFIGURATION_ERROR);
      }
      if (data.password !== BOOTSTRAP_PASSWORD) throw new Error(INVALID_LOGIN_MESSAGE);

      const { data: created, error: createError } = await adminDb.auth.admin.createUser({
        email: BOOTSTRAP_EMAIL,
        password: BOOTSTRAP_PASSWORD,
        email_confirm: true,
        user_metadata: { username: bootstrapUsername },
      });
      if (createError && !/already/i.test(createError.message)) {
        throw new Error("Não foi possível inicializar a conta administrativa.");
      }

      const authId = created?.user?.id || await findBootstrapAuthId(adminDb, BOOTSTRAP_EMAIL);
      if (!authId) throw new Error("Não foi possível inicializar a conta administrativa.");

      const { error: profileError } = await adminDb.from("users").upsert(
        {
          auth_id: authId,
          username: bootstrapUsername,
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

    // Verify the password before applying internal account status so a blocked
    // username/CPF cannot be enumerated by an unauthenticated caller.
    let authResponse: Response;
    try {
      authResponse = await fetch(`${DBS_SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method: "POST",
        headers: {
          apikey: DBS_SUPABASE_PUBLISHABLE_KEY,
          "content-type": "application/json",
        },
        body: JSON.stringify({ email: identity.email, password: data.password }),
      });
    } catch {
      throw new Error("Não foi possível conectar ao serviço de autenticação. Tente novamente.");
    }

    let authPayload: any = null;
    try {
      authPayload = await authResponse.json();
    } catch {
      authPayload = null;
    }
    if (!authResponse.ok) {
      const authErrorCode = String(authPayload?.error_code ?? authPayload?.code ?? authPayload?.error ?? "")
        .toLocaleLowerCase("en-US");
      const authErrorMessage = String(authPayload?.msg ?? authPayload?.message ?? "")
        .toLocaleLowerCase("en-US");

      if (authResponse.status === 429) {
        throw new Error("Muitas tentativas de acesso. Aguarde alguns minutos e tente novamente.");
      }
      if (authResponse.status >= 500) {
        console.error("[DBS Air] Serviço oficial de autenticação indisponível.", {
          status: authResponse.status,
          code: authErrorCode || "AUTH_SERVER_ERROR",
        });
        throw new Error("O serviço de autenticação está temporariamente indisponível. Tente novamente em instantes.");
      }
      if (
        ["invalid_credentials", "invalid_grant"].includes(authErrorCode)
        || /invalid login credentials/.test(authErrorMessage)
      ) {
        throw new Error(INVALID_LOGIN_MESSAGE);
      }

      console.error("[DBS Air] Resposta não esperada do serviço oficial de autenticação.", {
        status: authResponse.status,
        code: authErrorCode || "UNCLASSIFIED_AUTH_ERROR",
      });
      throw new Error("Não foi possível concluir a autenticação agora. Verifique o acesso e tente novamente.");
    }
    if (typeof authPayload?.access_token !== "string" || typeof authPayload?.refresh_token !== "string") {
      console.error("[DBS Air] O Supabase Auth respondeu sem os tokens de sessão esperados.");
      throw new Error("O serviço de autenticação não confirmou a sessão. Tente novamente.");
    }
    if (identity.status && identity.status !== "ativo") {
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
