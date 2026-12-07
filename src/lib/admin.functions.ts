import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Lists all users (admin only). Uses admin client to bypass restrictive users RLS. */
export const listAllUsers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const adminDb = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: me, error: meErr } = await adminDb
      .from("users")
      .select("id, role_key, status")
      .eq("auth_id", context.userId)
      .maybeSingle();
    if (meErr || !me || me.status !== "ativo") throw new Error("Perfil administrativo não encontrado ou inativo.");
    if (me.role_key !== "SUPER_ADMIN" && me.role_key !== "ADMIN_OPERACIONAL") {
      throw new Error("Acesso negado.");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const pageSize = 500;
    const allUsers: any[] = [];
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabaseAdmin
        .from("users")
        .select(
          "id, auth_id, full_name, username, email, cpf, role_key, status, unit_id, company_id, is_unit_manager, unit:units!users_unit_id_fkey(name), company:companies!users_company_id_fkey(legal_name, trade_name)",
        )
        .not("auth_id", "is", null)
        .order("created_at", { ascending: false })
        .range(offset, offset + pageSize - 1);
      if (error) throw new Error(error.message);
      allUsers.push(...(data ?? []));
      if (!data || data.length < pageSize) break;
    }
    return allUsers;
  });

/** SUPER_ADMIN toggles user active/blocked. Records audit_log entry. */
export const setUserStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { user_id: string; status: "ativo" | "bloqueado" }) => {
    if (!input?.user_id) throw new Error("Usuário inválido.");
    if (input.status !== "ativo" && input.status !== "bloqueado")
      throw new Error("Status inválido.");
    return input;
  })
  .handler(async ({ context, data }) => {
    const adminDb = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: me } = await adminDb
      .from("users")
      .select("id, role_key, status")
      .eq("auth_id", context.userId)
      .maybeSingle();
    if (!me || me.status !== "ativo" || me.role_key !== "SUPER_ADMIN") {
      throw new Error("Somente SUPER_ADMIN pode alterar o status de usuários.");
    }
    if (me.id === data.user_id && data.status === "bloqueado") {
      throw new Error("Você não pode bloquear a própria conta.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error: upErr } = await supabaseAdmin
      .from("users")
      .update({ status: data.status })
      .eq("id", data.user_id);
    if (upErr) throw new Error(upErr.message);

    const { error: auditError } = await supabaseAdmin.from("audit_log").insert({
      actor_user_id: me.id,
      target_user_id: data.user_id,
      action: data.status === "ativo" ? "reactivated_user" : "deactivated_user",
      metadata_json: { at: new Date().toISOString() },
    });
    if (auditError) throw new Error("Status atualizado, mas a auditoria falhou: " + auditError.message);
    return { ok: true };
  });

/** SUPER_ADMIN edits a linked user without deleting historical tickets or attachments. */
export const updateClientUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      user_id: string;
      full_name: string;
      email: string;
      cpf?: string | null;
      role_key: "GESTOR_CONTA" | "GESTOR_REGIONAL" | "CLIENTE_PF" | "COLABORADOR";
      company_id?: string | null;
      unit_id?: string | null;
      is_unit_manager?: boolean;
    }) => {
      if (!input?.user_id) throw new Error("Usuário inválido.");
      if (!input.full_name?.trim()) throw new Error("Informe o nome completo.");
      if (!input.email?.trim() || !input.email.includes("@")) throw new Error("E-mail inválido.");
      if (!["GESTOR_CONTA", "GESTOR_REGIONAL", "CLIENTE_PF", "COLABORADOR"].includes(input.role_key)) {
        throw new Error("Papel inválido.");
      }
      return {
        ...input,
        full_name: input.full_name.trim(),
        email: input.email.trim().toLowerCase(),
        cpf: input.cpf?.replace(/\D+/g, "") || null,
        company_id: input.company_id || null,
        unit_id: input.unit_id || null,
        is_unit_manager: !!input.is_unit_manager,
      };
    },
  )
  .handler(async ({ context, data }) => {
    const adminDb = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: me } = await adminDb
      .from("users")
      .select("id, role_key, status")
      .eq("auth_id", context.userId)
      .maybeSingle();
    if (!me || me.status !== "ativo" || me.role_key !== "SUPER_ADMIN") {
      throw new Error("Somente SUPER_ADMIN pode editar acessos.");
    }
    if (me.id === data.user_id)
      throw new Error("Edite sua própria conta pela configuração de perfil.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: target, error: targetErr } = await supabaseAdmin
      .from("users")
      .select("id, auth_id, email, full_name, role_key, company_id, unit_id")
      .eq("id", data.user_id)
      .maybeSingle();
    if (targetErr || !target) throw new Error("Usuário não encontrado.");

    const { error: authErr } = await supabaseAdmin.auth.admin.updateUserById(target.auth_id, {
      email: data.email,
      user_metadata: { full_name: data.full_name },
    });
    if (authErr) throw new Error(authErr.message);

    const { error: updateErr } = await supabaseAdmin
      .from("users")
      .update({
        full_name: data.full_name,
        email: data.email,
        cpf: data.cpf,
        role_key: data.role_key,
        company_id: data.company_id,
        unit_id: data.unit_id,
        is_unit_manager: data.is_unit_manager,
      })
      .eq("id", data.user_id);
    if (updateErr) throw new Error(updateErr.message);

    const { error: auditError } = await supabaseAdmin.from("audit_log").insert({
      actor_user_id: me.id,
      target_user_id: data.user_id,
      action: "updated_user",
      metadata_json: {
        previous: {
          email: target.email,
          full_name: target.full_name,
          role_key: target.role_key,
          company_id: target.company_id,
          unit_id: target.unit_id,
        },
        next: {
          email: data.email,
          full_name: data.full_name,
          role_key: data.role_key,
          company_id: data.company_id,
          unit_id: data.unit_id,
        },
        at: new Date().toISOString(),
      },
    });
    if (auditError) throw new Error("Usuário atualizado, mas a auditoria falhou: " + auditError.message);
    return { ok: true };
  });

/** Lists companies and units for admin selection when creating accesses. */
export const listCompaniesUnits = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const adminDb = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: me } = await adminDb
      .from("users")
      .select("role_key, status")
      .eq("auth_id", context.userId)
      .maybeSingle();
    if (!me || me.status !== "ativo" || (me.role_key !== "SUPER_ADMIN" && me.role_key !== "ADMIN_OPERACIONAL")) {
      throw new Error("Acesso negado.");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [companies, units] = await Promise.all([
      supabaseAdmin.from("companies").select("id, legal_name, trade_name").order("legal_name"),
      supabaseAdmin.from("units").select("id, name, company_id").order("name"),
    ]);
    if (companies.error) throw new Error(companies.error.message);
    if (units.error) throw new Error(units.error.message);
    return { companies: companies.data ?? [], units: units.data ?? [] };
  });

/** SUPER_ADMIN creates a client access (Auth user + public.users profile).
 *  Mode A: vincula a empresa/unidade existentes (company_id/unit_id).
 *  Mode B: cliente novo — cria empresa + unidade na hora. */
export const createClientUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      full_name: string;
      email: string;
      cpf?: string;
      role_key: "SUPER_ADMIN" | "GESTOR_CONTA" | "GESTOR_REGIONAL" | "CLIENTE_PF" | "COLABORADOR";
      create_company?: boolean;
      unit_id?: string | null;
      company_id?: string | null;
      password: string;
      is_unit_manager?: boolean;
      new_company_name?: string | null;
      new_company_cnpj?: string | null;
      new_unit_name?: string | null;
    }) => {
      if (!input?.full_name?.trim()) throw new Error("Informe o nome completo.");
      if (!input?.email?.trim() || !input.email.includes("@")) throw new Error("E-mail inválido.");
      if (!["SUPER_ADMIN", "GESTOR_CONTA", "GESTOR_REGIONAL", "CLIENTE_PF", "COLABORADOR"].includes(input.role_key)) {
        throw new Error("Papel inválido.");
      }
      if (!input?.password || input.password.length < 8)
        throw new Error("Senha temporária muito curta.");
      const company_id = input.company_id || null;
      const create_company = !!input.create_company && input.role_key !== "COLABORADOR" && input.role_key !== "SUPER_ADMIN";
      const new_company_name = input.new_company_name?.trim() || null;
      const new_company_cnpj = input.new_company_cnpj?.trim() || null;
      if (create_company && !company_id && (!new_company_name || !new_company_cnpj)) {
        throw new Error("Para cliente novo, informe Nome da Empresa e CNPJ.");
      }
      return {
        full_name: input.full_name.trim(),
        email: input.email.trim().toLowerCase(),
        cpf: input.cpf?.replace(/\D+/g, "") || null,
        role_key: input.role_key,
        create_company,
        unit_id: input.unit_id || null,
        company_id,
        password: input.password,
        is_unit_manager: !!input.is_unit_manager,
        new_company_name,
        new_company_cnpj,
        new_unit_name: input.new_unit_name?.trim() || null,
      };
    },
  )
  .handler(async ({ context, data }) => {
    const adminDb = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: me } = await adminDb
      .from("users")
      .select("id, role_key, status")
      .eq("auth_id", context.userId)
      .maybeSingle();
    if (!me || me.status !== "ativo" || me.role_key !== "SUPER_ADMIN") {
      throw new Error("Somente SUPER_ADMIN pode criar acessos.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    let finalCompanyId = data.company_id;
    let finalUnitId = data.unit_id;
    let isUnitManager = data.is_unit_manager;

    // Cliente novo: cria empresa + unidade automaticamente
    if (data.create_company && !finalCompanyId && data.role_key !== "COLABORADOR" && data.role_key !== "SUPER_ADMIN") {
      const { data: newCompany, error: companyErr } = await supabaseAdmin
        .from("companies")
        .insert({
          legal_name: data.new_company_name!,
          trade_name: data.new_company_name!,
          cnpj_matriz: data.new_company_cnpj!,
          account_type: "avulso",
        })
        .select()
        .single();
      if (companyErr) throw new Error("Erro ao criar empresa: " + companyErr.message);
      finalCompanyId = newCompany.id;

      const { data: newUnit, error: unitErr } = await supabaseAdmin
        .from("units")
        .insert({
          company_id: finalCompanyId,
          name: data.new_unit_name || data.new_company_name!,
          cnpj: data.new_company_cnpj!,
        })
        .select()
        .single();
      if (unitErr) throw new Error("Erro ao criar unidade: " + unitErr.message);
      finalUnitId = newUnit.id;
      isUnitManager = true; // única unidade do cliente
    }

    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email: data.email,
      password: data.password,
      email_confirm: true,
      user_metadata: { full_name: data.full_name },
    });
    if (createErr || !created?.user?.id) {
      throw new Error(createErr?.message || "Falha ao criar usuário no Auth.");
    }
    const authId = created.user.id;

    const { error: insErr } = await supabaseAdmin.from("users").insert({
      auth_id: authId,
      full_name: data.full_name,
      email: data.email,
      cpf: data.cpf,
      role_key: data.role_key,
      unit_id: finalUnitId,
      company_id: finalCompanyId,
      is_unit_manager: isUnitManager,
      status: "ativo",
      created_by: me.id,
    });
    if (insErr) {
      await supabaseAdmin.auth.admin.deleteUser(authId);
      throw new Error(insErr.message);
    }

    const { error: auditError } = await supabaseAdmin.from("audit_log").insert({
      actor_user_id: me.id,
      action: "created_user",
      metadata_json: {
        email: data.email,
        role_key: data.role_key,
        company_id: finalCompanyId,
        unit_id: finalUnitId,
        created_company: !data.company_id,
        at: new Date().toISOString(),
      },
    });
    if (auditError) throw new Error("Usuário criado, mas a auditoria falhou: " + auditError.message);

    return { ok: true, email: data.email };
  });

/**
 * Permanently removes a user's login while keeping a blocked profile tombstone.
 *
 * A collaborator can be linked from both `users` and the RH access tables. The
 * old implementation removed only the Auth identity and blocked `users`, which
 * left a stale RH/DBS CONTROL link behind. Revoke every operational link first
 * so a retry is safe and no deleted collaborator can retain a module session.
 * Historical OS, tickets, payroll and audit rows are intentionally preserved.
 */
export const permanentlyRemoveUserAccess = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { user_id: string; confirmation: string }) => {
    if (!input?.user_id || input.confirmation !== "EXCLUIR PERMANENTEMENTE")
      throw new Error("Confirmação de exclusão inválida.");
    return input;
  })
  .handler(async ({ context, data }) => {
    const adminDb = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const { data: me } = await adminDb.from("users").select("id, role_key, status").eq("auth_id", context.userId).maybeSingle();
    if (!me || me.status !== "ativo" || me.role_key !== "SUPER_ADMIN") throw new Error("Somente um SUPER_ADMIN ativo pode excluir acessos permanentemente.");
    if (me.id === data.user_id) throw new Error("Não é permitido excluir o próprio acesso.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: target, error: targetErr } = await supabaseAdmin.from("users").select("id, auth_id, full_name, email, role_key, status").eq("id", data.user_id).maybeSingle();
    if (targetErr || !target) throw new Error("Usuário não encontrado.");
    if (target.role_key === "SUPER_ADMIN") throw new Error("Por segurança, a conta SUPER_ADMIN não pode ser removida por esta tela.");

    const [{ data: linkedEmployees, error: linkedEmployeesError }, { data: accessRows, error: accessRowsError }] = await Promise.all([
      supabaseAdmin.from("rh_employees")
        .select("id, full_name, ponto_portal_user_id, ponto_access_enabled, dbs_control_access_enabled")
        .eq("ponto_portal_user_id", target.id),
      supabaseAdmin.from("rh_employee_access")
        .select("id, employee_id, access_enabled")
        .eq("user_id", target.id),
    ]);
    if (linkedEmployeesError) throw new Error("Não foi possível localizar o vínculo RH: " + linkedEmployeesError.message);
    if (accessRowsError) throw new Error("Não foi possível localizar o vínculo de acesso RH: " + accessRowsError.message);

    // Block the profile before touching Auth: if Auth deletion fails, the
    // account remains fail-closed and the operation can be retried safely.
    const { error: profileErr } = await supabaseAdmin.from("users").update({ status: "bloqueado" }).eq("id", target.id);
    if (profileErr) throw new Error("Não foi possível bloquear o perfil histórico: " + profileErr.message);

    const employeeIds = [...new Set([
      ...(linkedEmployees ?? []).map((row: any) => String(row.id)),
      ...(accessRows ?? []).map((row: any) => String(row.employee_id)),
    ].filter(Boolean))];

    if (employeeIds.length) {
      const { error: employeeError } = await supabaseAdmin.from("rh_employees")
        .update({ ponto_access_enabled: false, dbs_control_access_enabled: false, ponto_portal_user_id: null })
        .in("id", employeeIds);
      if (employeeError) throw new Error("Perfil bloqueado, mas não foi possível revogar o vínculo RH: " + employeeError.message);
    }
    if ((accessRows ?? []).length) {
      const { error: accessError } = await supabaseAdmin.from("rh_employee_access")
        .update({ access_enabled: false })
        .eq("user_id", target.id);
      if (accessError) throw new Error("Perfil bloqueado, mas não foi possível revogar o acesso RH: " + accessError.message);
    }

    if (target.auth_id) {
      const { error: authErr } = await supabaseAdmin.auth.admin.deleteUser(target.auth_id);
      // Auth deletion is idempotent from the operator's perspective: a user
      // already removed in a previous attempt is still fully revoked here.
      if (authErr && !/not found|user.*does not exist|already.*removed/i.test(authErr.message)) {
        throw new Error("Acesso bloqueado, mas não foi possível remover o login: " + authErr.message);
      }
    }

    const now = new Date().toISOString();
    const { error: auditError } = await supabaseAdmin.from("audit_log").insert({
      actor_user_id: me.id,
      target_user_id: target.id,
      action: "permanently_removed_user_access",
      metadata_json: {
        previous_role: target.role_key,
        previous_status: target.status,
        linked_employee_ids: employeeIds,
        preserved_history: true,
        at: now,
      },
    });
    if (auditError) throw new Error("Acesso removido, mas o registro de auditoria falhou: " + auditError.message);

    for (const employeeId of employeeIds) {
      const { error: rhAuditError } = await supabaseAdmin.from("rh_audit_log").insert({
        employee_id: employeeId,
        actor_user_id: me.id,
        action: "ACESSO_COLABORADOR_REMOVIDO",
        entity_type: "users",
        entity_id: target.id,
        after_data: { access_enabled: false, dbs_control_access_enabled: false, history_preserved: true, at: now },
      });
      if (rhAuditError) throw new Error("Acesso removido, mas a auditoria RH falhou: " + rhAuditError.message);
    }

    return { ok: true, already_blocked: target.status !== "ativo", linked_employee_ids: employeeIds };
  });
