import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const DOCUMENT_KEY = "jornada_5x2_2026-12-16_v1";
const COMPANY_NAME = "DBS AIR REFRIGERACAO LTDA";
const COMPANY_CNPJ = "13.352.707/0001-09";
const EFFECTIVE_DATE = "2026-12-16";
const STORAGE_BUCKET = "rh-files";
const SIGNATURE_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
const PDF_DATA_URL = /^data:application\/pdf;base64,([A-Za-z0-9+/=]+)$/;

function digits(value: unknown) {
  return String(value ?? "").replace(/\D/g, "");
}

function validCpf(value: unknown) {
  const cpf = digits(value);
  if (!/^\d{11}$/.test(cpf) || /(\d)\1{10}/.test(cpf)) return false;
  const calc = (base: string, factor: number) => {
    let sum = 0;
    for (const digit of base) sum += Number(digit) * factor--;
    const remainder = (sum * 10) % 11;
    return remainder === 10 ? 0 : remainder;
  };
  return calc(cpf.slice(0, 9), 10) === Number(cpf[9])
    && calc(cpf.slice(0, 10), 11) === Number(cpf[10]);
}

function isCentralEmployee(employee: any) {
  return employee.registry_employee_id === employee.id
    || (!employee.registry_employee_id && employee.benefit_configured !== true);
}

function isDeletedOrArchived(employee: any) {
  const registration = employee.registration_data && typeof employee.registration_data === "object"
    ? employee.registration_data as Record<string, unknown>
    : {};
  return Boolean(registration.__deleted_at || registration.__dbs_control_deleted || registration.__dbs_control_archived_at);
}

async function getActiveCampaign(db: any) {
  const { data: initialCampaign, error: campaignError } = await db.from("rh_document_campaigns")
    .select("*")
    .eq("document_key", DOCUMENT_KEY)
    .maybeSingle();
  if (campaignError) throw new Error(campaignError.message);
  let campaign = initialCampaign;
  if (!campaign) {
    const created = await db.from("rh_document_campaigns").insert({
      document_key: DOCUMENT_KEY,
      title: "Termo de Ciência e Formalização de Jornada de Trabalho - Escala 5x2",
      company_name: COMPANY_NAME,
      company_cnpj: COMPANY_CNPJ,
      effective_date: EFFECTIVE_DATE,
      document_version: "v1",
    }).select("*").single();
    if (created.error && created.error.code !== "23505") throw new Error(created.error.message);
    if (created.data) campaign = created.data;
    else {
      const retry = await db.from("rh_document_campaigns").select("*").eq("document_key", DOCUMENT_KEY).single();
      if (retry.error) throw new Error(retry.error.message);
      campaign = retry.data;
    }
  }
  return campaign;
}

async function resolveCurrentEmployee(contextUserId: string, db: any) {
  const { data: user, error: userError } = await db.from("users")
    .select("id, auth_id, username, role_key, status, cpf")
    .eq("auth_id", contextUserId)
    .maybeSingle();
  if (userError) throw new Error(userError.message);
  if (!user || user.status !== "ativo") throw new Error("Acesso não está ativo.");
  if (["SUPER_ADMIN", "ADMIN_OPERACIONAL"].includes(String(user.role_key ?? "")) || ["DBS123", "DBSASSISTENCIA123"].includes(String(user.username ?? ""))) {
    throw new Error("Esta assinatura deve ser realizada pelo acesso individual do colaborador.");
  }

  const [pointLink, accessLink] = await Promise.all([
    db.from("rh_employees").select("id")
      .eq("ponto_portal_user_id", user.id).eq("is_active", true).limit(10),
    db.from("rh_employee_access").select("employee_id")
      .eq("user_id", user.id).eq("access_enabled", true)
      .order("updated_at", { ascending: false }).limit(10),
  ]);
  if (pointLink.error) throw new Error(pointLink.error.message);
  if (accessLink.error) throw new Error(accessLink.error.message);

  const candidateIds = [...new Set([
    ...(pointLink.data ?? []).map((row: any) => String(row.id)),
    ...(accessLink.data ?? []).map((row: any) => String(row.employee_id)),
  ].filter(Boolean))];
  if (!candidateIds.length) return null;

  const { data: candidates, error: employeeError } = await db.from("rh_employees")
    .select("id, full_name, unit, registration_data, registry_employee_id, benefit_configured, is_active")
    .in("id", candidateIds)
    .eq("is_active", true);
  if (employeeError) throw new Error(employeeError.message);
  const canonical = (candidates ?? []).filter((row: any) => isCentralEmployee(row) && !isDeletedOrArchived(row));
  if (canonical.length > 1) throw new Error("Há mais de um cadastro de colaborador vinculado a este acesso. O RH precisa corrigir o vínculo antes da assinatura.");
  const employee = canonical[0] ?? null;
  if (!employee) return null;
  const registration = employee.registration_data && typeof employee.registration_data === "object"
    ? employee.registration_data as Record<string, unknown>
    : {};
  return {
    user,
    employee,
    cpf: digits(registration.cpf || user.cpf) || null,
  };
}

function validateSignatureData(value: unknown, label: string) {
  if (typeof value !== "string" || value.length > 700_000 || !SIGNATURE_DATA_URL.test(value)) {
    throw new Error(label + " inválida. Refaça a assinatura no campo indicado.");
  }
  return value;
}

async function createPdfSignedUrl(db: any, storagePath: string) {
  const { data, error } = await db.storage.from(STORAGE_BUCKET).createSignedUrl(storagePath, 600);
  if (error) throw new Error(error.message);
  return data?.signedUrl ?? null;
}

/** RH-only: distribui um registro pendente a cada funcionário central ativo. */
export const listRhJourneyTermCampaign = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = supabaseAdmin as any;
    const { data: actor, error: actorError } = await db.from("users")
      .select("id, username, role_key, status")
      .eq("auth_id", context.userId)
      .maybeSingle();
    if (actorError || !actor || actor.status !== "ativo" ||
        (!["SUPER_ADMIN", "ADMIN_OPERACIONAL"].includes(actor.role_key ?? "") && !["DBS123", "DBSASSISTENCIA123"].includes(actor.username ?? ""))) {
      throw new Error("Acesso restrito ao RH da DBS Air.");
    }

    const campaign = await getActiveCampaign(db);
    const employeeResult = await db.from("rh_employees")
      .select("id, full_name, unit, registration_data, benefit_configured, registry_employee_id, ponto_portal_user_id, is_active")
      .eq("is_active", true)
      .order("full_name");
    if (employeeResult.error) throw new Error(employeeResult.error.message);
    const employees = (employeeResult.data ?? []).filter((employee: any) =>
      isCentralEmployee(employee) && !isDeletedOrArchived(employee)
    );
    const employeeIds = employees.map((employee: any) => String(employee.id));
    const portalUserIds = [...new Set(employees.map((employee: any) => employee.ponto_portal_user_id).filter(Boolean))];
    const [usersResult, accessResult] = await Promise.all([
      portalUserIds.length
        ? db.from("users").select("id, status").in("id", portalUserIds)
        : Promise.resolve({ data: [], error: null }),
      employeeIds.length
        ? db.from("rh_employee_access").select("employee_id,user_id").in("employee_id", employeeIds).eq("access_enabled", true)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (usersResult.error) throw new Error(usersResult.error.message);
    if (accessResult.error) throw new Error(accessResult.error.message);
    const activeUserIds = new Set((usersResult.data ?? []).filter((user: any) => user.status === "ativo").map((user: any) => String(user.id)));
    const accessUserIds = [...new Set((accessResult.data ?? []).map((row: any) => String(row.user_id)).filter(Boolean))];
    const activeAccessUsers = accessUserIds.length
      ? await db.from("users").select("id, status").in("id", accessUserIds)
      : { data: [], error: null };
    if (activeAccessUsers.error) throw new Error(activeAccessUsers.error.message);
    const activeAccessUserIds = new Set((activeAccessUsers.data ?? []).filter((user: any) => user.status === "ativo").map((user: any) => String(user.id)));
    const accessEmployeeIds = new Set((accessResult.data ?? [])
      .filter((row: any) => activeAccessUserIds.has(String(row.user_id)))
      .map((row: any) => String(row.employee_id)));

    const acknowledgements = employees.map((employee: any) => {
      const registration = employee.registration_data && typeof employee.registration_data === "object"
        ? employee.registration_data as Record<string, unknown>
        : {};
      return {
        campaign_id: campaign.id,
        employee_id: employee.id,
        employee_name_snapshot: employee.full_name,
        employee_cpf_snapshot: validCpf(digits(registration.cpf)) ? digits(registration.cpf) : null,
      };
    });
    if (acknowledgements.length) {
      const seeded = await db.from("rh_document_acknowledgements")
        .upsert(acknowledgements, { onConflict: "campaign_id,employee_id", ignoreDuplicates: true });
      if (seeded.error) throw new Error(seeded.error.message);
    }

    const ackResult = await db.from("rh_document_acknowledgements").select("*")
      .eq("campaign_id", campaign.id).order("employee_name_snapshot");
    if (ackResult.error) throw new Error(ackResult.error.message);
    const employeeById = new Map(employees.map((employee: any) => [String(employee.id), employee]));
    const rows = await Promise.all((ackResult.data ?? []).map(async (ack: any) => {
      const employee: any = employeeById.get(String(ack.employee_id));
      const hasPortalAccess = Boolean(
        (employee?.ponto_portal_user_id && activeUserIds.has(String(employee.ponto_portal_user_id)))
        || accessEmployeeIds.has(String(ack.employee_id))
      );
      const pdfUrl = ack.status === "assinado" && ack.final_pdf_storage_path
        ? await createPdfSignedUrl(db, ack.final_pdf_storage_path)
        : null;
      return {
        ...ack,
        has_portal_access: hasPortalAccess,
        unit: employee?.unit ?? "",
        final_pdf_url: pdfUrl,
      };
    }));

    const signed = rows.filter((row: any) => row.status === "assinado").length;
    return {
      campaign: {
        id: campaign.id,
        title: campaign.title,
        company_name: campaign.company_name,
        company_cnpj: campaign.company_cnpj,
        effective_date: campaign.effective_date,
        document_version: campaign.document_version,
        company_signature_name: campaign.company_signature_name,
        company_signature_data: campaign.company_signature_data,
        company_signed_at: campaign.company_signed_at,
      },
      totals: {
        employees: rows.length,
        signed,
        pending: rows.length - signed,
        withoutPortalAccess: rows.filter((row: any) => !row.has_portal_access).length,
        pdfReady: rows.filter((row: any) => Boolean(row.final_pdf_storage_path)).length,
      },
      acknowledgements: rows,
    };
  });

/** RH-only: a assinatura da empresa é única e fica bloqueada depois do primeiro aceite individual. */
export const signRhJourneyTermForCompany = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { signature_name: string; signature_data: string }) => {
    const name = String(input?.signature_name ?? "").trim();
    if (name.length < 3 || name.length > 120) throw new Error("Informe o nome do representante do RH.");
    return { signature_name: name, signature_data: validateSignatureData(input.signature_data, "Assinatura do RH") };
  })
  .handler(async ({ context, data }) => {
    const db = supabaseAdmin as any;
    const { data: actor, error: actorError } = await db.from("users")
      .select("id, username, role_key, status")
      .eq("auth_id", context.userId)
      .maybeSingle();
    if (actorError || !actor || actor.status !== "ativo" ||
        (!["SUPER_ADMIN", "ADMIN_OPERACIONAL"].includes(actor.role_key ?? "") && !["DBS123", "DBSASSISTENCIA123"].includes(actor.username ?? ""))) {
      throw new Error("Acesso restrito ao RH da DBS Air.");
    }
    const campaign = await getActiveCampaign(db);
    if (campaign.company_signed_at || campaign.company_signature_data) {
      throw new Error("O representante da empresa já assinou este termo.");
    }
    const { count, error: countError } = await db.from("rh_document_acknowledgements")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaign.id)
      .eq("status", "assinado");
    if (countError) throw new Error(countError.message);
    if (Number(count ?? 0) > 0) throw new Error("Já existem aceites individuais. A assinatura da empresa não pode ser substituída.");

    const signedAt = new Date().toISOString();
    const result = await db.from("rh_document_campaigns").update({
      company_signature_name: data.signature_name,
      company_signature_data: data.signature_data,
      company_signed_at: signedAt,
      company_signed_by_user_id: actor.id,
      updated_at: signedAt,
    }).eq("id", campaign.id).is("company_signed_at", null)
      .select("id, company_signature_name, company_signed_at").maybeSingle();
    if (result.error) throw new Error(result.error.message);
    if (!result.data) throw new Error("A assinatura da empresa foi concluída em outra sessão. Atualize o painel do RH.");

    await db.from("rh_audit_log").insert({
      actor_user_id: actor.id,
      action: "TERMO_JORNADA_5X2_ASSINATURA_EMPRESA",
      entity_type: "rh_document_campaigns",
      entity_id: campaign.id,
      after_data: { signature_name: data.signature_name, signed_at: signedAt, document_version: campaign.document_version },
    });
    return { ok: true, company_signature_name: result.data.company_signature_name, company_signed_at: result.data.company_signed_at };
  });

/** Colaborador: consulta somente o próprio termo, nunca a lista de colegas. */
export const getMyRhJourneyTerm = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = supabaseAdmin as any;
    const resolved = await resolveCurrentEmployee(context.userId, db);
    if (!resolved) return { eligible: false, available: false };
    const campaign = await getActiveCampaign(db);
    if (!campaign.company_signed_at || !campaign.company_signature_data) {
      return { eligible: true, available: false, employee: { id: resolved.employee.id, full_name: resolved.employee.full_name } };
    }
    const registration = resolved.employee.registration_data && typeof resolved.employee.registration_data === "object"
      ? resolved.employee.registration_data as Record<string, unknown>
      : {};
    const cpfCandidate = digits(registration.cpf || resolved.user.cpf);
    const cpf = validCpf(cpfCandidate) ? cpfCandidate : null;
    const seed = await db.from("rh_document_acknowledgements").upsert({
      campaign_id: campaign.id,
      employee_id: resolved.employee.id,
      employee_name_snapshot: resolved.employee.full_name,
      employee_cpf_snapshot: cpf,
    }, { onConflict: "campaign_id,employee_id", ignoreDuplicates: true });
    if (seed.error) throw new Error(seed.error.message);
    const { data: ack, error } = await db.from("rh_document_acknowledgements").select("*")
      .eq("campaign_id", campaign.id).eq("employee_id", resolved.employee.id).single();
    if (error) throw new Error(error.message);
    if (!ack.employee_cpf_snapshot && cpf && ack.status === "pendente") {
      const cpfUpdate = await db.from("rh_document_acknowledgements").update({ employee_cpf_snapshot: cpf }).eq("id", ack.id).eq("status", "pendente");
      if (cpfUpdate.error) throw new Error(cpfUpdate.error.message);
      ack.employee_cpf_snapshot = cpf;
    }
    const signedPdfUrl = ack.final_pdf_storage_path ? await createPdfSignedUrl(db, ack.final_pdf_storage_path) : null;
    return {
      eligible: true,
      available: true,
      campaign: {
        id: campaign.id,
        title: campaign.title,
        company_name: campaign.company_name,
        company_cnpj: campaign.company_cnpj,
        effective_date: campaign.effective_date,
        document_version: campaign.document_version,
        company_signature_name: campaign.company_signature_name,
        company_signature_data: campaign.company_signature_data,
        company_signed_at: campaign.company_signed_at,
      },
      employee: {
        id: resolved.employee.id,
        full_name: ack.employee_name_snapshot,
        unit: resolved.employee.unit,
        cpf: ack.employee_cpf_snapshot,
        cpf_required: !ack.employee_cpf_snapshot,
      },
      acknowledgement: {
        id: ack.id,
        status: ack.status,
        employee_signature_data: ack.employee_signature_data,
        employee_signed_at: ack.employee_signed_at,
        final_pdf_storage_path: ack.final_pdf_storage_path,
        pdf_url: signedPdfUrl,
      },
    };
  });

/** Colaborador: registra uma única assinatura individual após ciência expressa. */
export const signMyRhJourneyTerm = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { signature_data: string; confirmation_checked: boolean; cpf?: string | null }) => {
    if (input?.confirmation_checked !== true) throw new Error("Confirme que leu o termo antes de assinar.");
    const cpf = input.cpf == null ? null : digits(input.cpf);
    if (cpf && !validCpf(cpf)) throw new Error("CPF inválido. Confira os 11 dígitos.");
    return {
      signature_data: validateSignatureData(input.signature_data, "Assinatura do colaborador"),
      confirmation_checked: true as const,
      cpf,
    };
  })
  .handler(async ({ context, data }) => {
    const db = supabaseAdmin as any;
    const resolved = await resolveCurrentEmployee(context.userId, db);
    if (!resolved) throw new Error("Seu login ainda não está vinculado ao cadastro central de funcionários. Procure o RH.");
    const campaign = await getActiveCampaign(db);
    if (!campaign.company_signed_at || !campaign.company_signature_data) {
      throw new Error("O RH ainda não assinou e liberou o termo para os colaboradores.");
    }
    const registration = resolved.employee.registration_data && typeof resolved.employee.registration_data === "object"
      ? resolved.employee.registration_data as Record<string, unknown>
      : {};
    const knownCpfCandidate = digits(registration.cpf || resolved.user.cpf);
    const knownCpf = validCpf(knownCpfCandidate) ? knownCpfCandidate : "";
    const cpf = knownCpf || data.cpf || "";
    if (!validCpf(cpf)) throw new Error("Informe um CPF válido no campo de assinatura para concluir o termo.");
    const seed = await db.from("rh_document_acknowledgements").upsert({
      campaign_id: campaign.id,
      employee_id: resolved.employee.id,
      employee_name_snapshot: resolved.employee.full_name,
      employee_cpf_snapshot: cpf,
    }, { onConflict: "campaign_id,employee_id", ignoreDuplicates: true });
    if (seed.error) throw new Error(seed.error.message);
    const { data: ack, error: ackError } = await db.from("rh_document_acknowledgements")
      .select("id, status, employee_signature_data, employee_signed_at")
      .eq("campaign_id", campaign.id).eq("employee_id", resolved.employee.id).single();
    if (ackError) throw new Error(ackError.message);
    if (ack.status === "assinado") {
      return { ok: true, already_signed: true, employee_signature_data: ack.employee_signature_data, employee_signed_at: ack.employee_signed_at };
    }

    const signedAt = new Date().toISOString();
    const result = await db.from("rh_document_acknowledgements").update({
      status: "assinado",
      employee_cpf_snapshot: knownCpf || cpf,
      employee_signature_data: data.signature_data,
      employee_signed_at: signedAt,
      employee_signed_by_user_id: resolved.user.id,
      updated_at: signedAt,
    }).eq("id", ack.id).eq("status", "pendente")
      .select("id, employee_signature_data, employee_signed_at").maybeSingle();
    if (result.error) throw new Error(result.error.message);
    if (!result.data) {
      const latest = await db.from("rh_document_acknowledgements")
        .select("status, employee_signature_data, employee_signed_at")
        .eq("id", ack.id).single();
      if (latest.error || latest.data.status !== "assinado") throw new Error("Não foi possível gravar a assinatura. Atualize a página e tente novamente.");
      return { ok: true, already_signed: true, employee_signature_data: latest.data.employee_signature_data, employee_signed_at: latest.data.employee_signed_at };
    }

    await db.from("rh_audit_log").insert({
      employee_id: resolved.employee.id,
      actor_user_id: resolved.user.id,
      action: "TERMO_JORNADA_5X2_ASSINATURA_COLABORADOR",
      entity_type: "rh_document_acknowledgements",
      entity_id: ack.id,
      after_data: { signed_at: signedAt, document_version: campaign.document_version },
    });
    return {
      ok: true,
      already_signed: false,
      employee_signature_data: result.data.employee_signature_data,
      employee_signed_at: result.data.employee_signed_at,
      company_signature_data: campaign.company_signature_data,
      company_signature_name: campaign.company_signature_name,
      company_signed_at: campaign.company_signed_at,
      employee_name: resolved.employee.full_name,
      employee_cpf: knownCpf || cpf,
    };
  });

/** Guarda o PDF individual em bucket privado depois das duas assinaturas. */
export const saveMyRhJourneyTermPdf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { pdf_data_url: string }) => {
    const match = typeof input?.pdf_data_url === "string" ? input.pdf_data_url.match(PDF_DATA_URL) : null;
    if (!match || match[1].length > 5_600_000) throw new Error("PDF inválido ou maior que o limite permitido.");
    return { pdf_data_url: input.pdf_data_url };
  })
  .handler(async ({ context, data }) => {
    const db = supabaseAdmin as any;
    const resolved = await resolveCurrentEmployee(context.userId, db);
    if (!resolved) throw new Error("Colaborador não encontrado.");
    const campaign = await getActiveCampaign(db);
    if (!campaign.company_signed_at || !campaign.company_signature_data) throw new Error("Assinatura da empresa ausente.");
    const { data: ack, error: ackError } = await db.from("rh_document_acknowledgements")
      .select("id, status, employee_signature_data, employee_signed_at")
      .eq("campaign_id", campaign.id).eq("employee_id", resolved.employee.id).single();
    if (ackError) throw new Error(ackError.message);
    if (ack.status !== "assinado" || !ack.employee_signature_data || !ack.employee_signed_at) {
      throw new Error("O PDF só pode ser exportado depois das duas assinaturas.");
    }

    const match = data.pdf_data_url.match(PDF_DATA_URL);
    if (!match) throw new Error("PDF inválido.");
    const bytes = Buffer.from(match[1], "base64");
    if (bytes.length < 500 || bytes.length > 4 * 1024 * 1024 || bytes.subarray(0, 5).toString() !== "%PDF-") {
      throw new Error("O arquivo gerado não é um PDF válido.");
    }

    const storagePath = `rh-journey-terms/${campaign.id}/${resolved.employee.id}.pdf`;
    const upload = await db.storage.from(STORAGE_BUCKET).upload(storagePath, bytes, {
      contentType: "application/pdf",
      upsert: true,
      cacheControl: "60",
    });
    if (upload.error) throw new Error(upload.error.message);
    const generatedAt = new Date().toISOString();
    const update = await db.from("rh_document_acknowledgements").update({
      final_pdf_storage_path: storagePath,
      pdf_generated_at: generatedAt,
      updated_at: generatedAt,
    }).eq("id", ack.id).eq("status", "assinado");
    if (update.error) throw new Error(update.error.message);

    const existingResult = await db.from("rh_employee_documents").select("id")
      .eq("employee_id", resolved.employee.id)
      .eq("document_type", "TERMO_JORNADA_5X2")
      .contains("metadata", { campaign_id: campaign.id })
      .maybeSingle();
    if (existingResult.error) throw new Error(existingResult.error.message);
    const documentPayload = {
      document_type: "TERMO_JORNADA_5X2",
      file_name: "Termo de Ciência - Jornada 5x2.pdf",
      storage_path: storagePath,
      status: "assinado",
      metadata: {
        campaign_id: campaign.id,
        employee_acknowledgement_id: ack.id,
        company_signed_at: campaign.company_signed_at,
        employee_signed_at: ack.employee_signed_at,
      },
      updated_at: generatedAt,
    };
    const documentResult = existingResult.data?.id
      ? await db.from("rh_employee_documents").update(documentPayload).eq("id", existingResult.data.id)
      : await db.from("rh_employee_documents").insert({ employee_id: resolved.employee.id, ...documentPayload });
    if (documentResult.error) throw new Error(documentResult.error.message);

    const signedUrl = await createPdfSignedUrl(db, storagePath);
    return { ok: true, storage_path: storagePath, pdf_url: signedUrl, generated_at: generatedAt };
  });
