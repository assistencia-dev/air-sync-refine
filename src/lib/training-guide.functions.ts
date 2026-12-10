import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const NATIVE_ADMIN_USERNAMES = new Set(["DBS123", "DBSASSISTENCIA123"]);

/**
 * The training guide is deliberately returned only after server-side role
 * validation. Never import restrictedTrainingGuide into a browser module.
 */
export const getRestrictedTrainingGuide = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: profile, error } = await context.supabase
      .from("users")
      .select("id, username, role_key, status")
      .eq("auth_id", context.userId)
      .maybeSingle();

    if (error) throw new Error("Não foi possível validar seu acesso à central de treinamento.");
    if (!profile || profile.status !== "ativo") {
      throw new Error("Acesso restrito. Entre em contato com a administração DBS Air.");
    }

    const allowed =
      profile.role_key === "SUPER_ADMIN" ||
      profile.role_key === "ADMIN_OPERACIONAL" ||
      NATIVE_ADMIN_USERNAMES.has(profile.username ?? "");

    if (!allowed) {
      throw new Error("A central de treinamento está disponível somente para a administração autorizada.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const adminDb = supabaseAdmin as any;
    const { data: guide, error: guideError } = await adminDb
      .from("restricted_training_guides")
      .select("sections")
      .eq("guide_key", "admin_v1")
      .maybeSingle();

    if (guideError || !Array.isArray(guide?.sections)) {
      throw new Error("O conteúdo da central de treinamento está indisponível.");
    }

    return guide.sections;
  });
