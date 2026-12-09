import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function relationshipAdmin(context: { userId: string }) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // New relationship_* tables are additive and intentionally not present in the generated DB types yet.
  // Keep the existing canonical client and explicitly check every query result.
  const db = supabaseAdmin as any;
  const { data: profile, error } = await db.from("users")
    .select("id,auth_id,role_key,status,email,full_name")
    .eq("auth_id", context.userId).maybeSingle();
  if (error || !profile || profile.status !== "ativo" || profile.role_key !== "SUPER_ADMIN") {
    throw new Error("Acesso restrito ao Super Admin.");
  }
  return { db, profile };
}

async function dispatchRelationshipQueue(db: any) {
  try {
    const { error } = await db.functions.invoke("relationship-dispatch", { body: { limit: 100 } });
    if (error) console.error("[Relacionamento] fila mantida para nova tentativa:", error.message);
  } catch (error) {
    console.error("[Relacionamento] despachante indisponível; fila mantida:", String(error));
  }
}

function normalizeDomain(value: string) {
  try {
    const raw = value.trim();
    const url = new URL(raw.startsWith("http://") || raw.startsWith("https://") ? raw : "https://" + raw);
    return url.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}
function blockedMatch(domain: string, blocked: string[]) {
  return blocked.some((item) => domain === item || domain.endsWith("." + item));
}
function validateWebUrl(value: string | null | undefined) {
  if (!value) return null;
  const parsed = new URL(value);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("O link deve usar HTTP ou HTTPS.");
  return parsed.toString();
}

export const getRelationshipDashboard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await relationshipAdmin(context);
    const count = async (table: string, filters?: (query: any) => any) => {
      let query = db.from(table).select("id", { count: "exact", head: true });
      if (filters) query = filters(query);
      const { count: value, error } = await query;
      if (error) throw new Error(error.message);
      return value ?? 0;
    };
    const [leads, conversations, activeSubscriptions, publications, pendingEmails] = await Promise.all([
      count("relationship_contacts", (q) => q.eq("lifecycle_status", "prospect")),
      count("relationship_conversations", (q) => q.neq("status", "closed")),
      count("relationship_subscriptions", (q) => q.eq("active", true)),
      count("relationship_publications", (q) => q.eq("status", "published")),
      count("relationship_email_outbox", (q) => q.in("status", ["pending", "failed"])),
    ]);
    return { leads, conversations, activeSubscriptions, publications, pendingEmails };
  });

export const listRelationshipInbox = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await relationshipAdmin(context);
    const { data: threads, error } = await db.from("relationship_conversations")
      .select("id,contact_id,thread_type,subject,status,source_type,assigned_user_id,last_message_at,created_at,relationship_contacts(id,full_name,email,company_name,phone,source_type,funnel_status,lead_score,lifecycle_status)")
      .order("last_message_at", { ascending: false }).limit(100);
    if (error) throw new Error(error.message);
    const ids = (threads ?? []).map((item: any) => item.id);
    if (!ids.length) return [];
    const { data: messages, error: messageError } = await db.from("relationship_messages")
      .select("id,conversation_id,sender_type,body,visibility,created_at")
      .in("conversation_id", ids).order("created_at", { ascending: false }).limit(300);
    if (messageError) throw new Error(messageError.message);
    const latest = new Map<string, any>();
    for (const message of messages ?? []) {
      if (!latest.has(message.conversation_id)) latest.set(message.conversation_id, message);
    }
    return (threads ?? []).map((thread: any) => ({ ...thread, latest_message: latest.get(thread.id) ?? null }));
  });

export const getRelationshipMessages = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { conversationId: string }) => {
    if (!/^[0-9a-f-]{36}$/i.test(input?.conversationId ?? "")) throw new Error("Conversa inválida.");
    return { conversationId: input.conversationId };
  })
  .handler(async ({ context, data }) => {
    const { db } = await relationshipAdmin(context);
    const { data: messages, error } = await db.from("relationship_messages")
      .select("id,conversation_id,sender_type,sender_user_id,body,visibility,created_at")
      .eq("conversation_id", data.conversationId).order("created_at", { ascending: true }).limit(500);
    if (error) throw new Error(error.message);
    return messages ?? [];
  });

export const sendRelationshipMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { conversationId: string; body: string; visibility: "public" | "internal" }) => {
    if (!/^[0-9a-f-]{36}$/i.test(input?.conversationId ?? "")) throw new Error("Conversa inválida.");
    const body = String(input?.body ?? "").trim();
    if (body.length < 1 || body.length > 12000) throw new Error("A mensagem deve ter entre 1 e 12.000 caracteres.");
    if (input.visibility !== "public" && input.visibility !== "internal") throw new Error("Visibilidade inválida.");
    return { conversationId: input.conversationId, body, visibility: input.visibility };
  })
  .handler(async ({ context, data }) => {
    const { db, profile } = await relationshipAdmin(context);
    const { data: inserted, error } = await db.from("relationship_messages").insert({
      conversation_id: data.conversationId, sender_type: "admin", sender_user_id: profile.id,
      body: data.body, visibility: data.visibility,
    }).select("id").single();
    if (error) throw new Error(error.message);
    await db.from("relationship_conversations").update({
      status: data.visibility === "public" ? "waiting_contact" : "open",
      last_message_at: new Date().toISOString(),
    }).eq("id", data.conversationId);
    if (data.visibility === "public") await dispatchRelationshipQueue(db);
    return { ok: true, id: inserted.id, emailQueued: data.visibility === "public" };
  });

export const updateRelationshipConversation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { id: string; status: "open" | "waiting_dbs" | "waiting_contact" | "closed" }) => {
    if (!/^[0-9a-f-]{36}$/i.test(input?.id ?? "")) throw new Error("Conversa inválida.");
    if (!["open", "waiting_dbs", "waiting_contact", "closed"].includes(input.status)) throw new Error("Status inválido.");
    return input;
  })
  .handler(async ({ context, data }) => {
    const { db } = await relationshipAdmin(context);
    const { error } = await db.from("relationship_conversations").update({ status: data.status }).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const listRelationshipLeads = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { search?: string; funnel?: string }) => ({
    search: String(input?.search ?? "").trim().replace(/[^\p{L}\p{N}@.\s-]/gu, "").slice(0, 120),
    funnel: String(input?.funnel ?? "all"),
  }))
  .handler(async ({ context, data }) => {
    const { db } = await relationshipAdmin(context);
    let query = db.from("relationship_contacts")
      .select("id,full_name,email,company_name,phone,website,website_domain,lifecycle_status,funnel_status,source_type,source_url,search_keyword,search_location,context_snippet,lead_score,internal_notes,linked_client_id,last_activity_at,created_at")
      .order("last_activity_at", { ascending: false }).limit(300);
    if (data.funnel !== "all") query = query.eq("funnel_status", data.funnel);
    if (data.search) query = query.or("full_name.ilike.%" + data.search.replace(/[%_]/g, "") + "%,company_name.ilike.%" + data.search.replace(/[%_]/g, "") + "%,email.ilike.%" + data.search.replace(/[%_]/g, "") + "%");
    const { data: rows, error } = await query;
    if (error) throw new Error(error.message);
    const contacts = rows ?? [];
    if (!contacts.length) return contacts;
    const { data: methods, error: methodsError } = await db.from("relationship_contact_methods")
      .select("id,contact_id,method_type,value,source_type,source_url,source_label,confidence,last_seen_at")
      .in("contact_id", contacts.map((item: any) => item.id));
    if (methodsError) throw new Error(methodsError.message);
    const methodsByContact = new Map<string, any[]>();
    for (const method of methods ?? []) {
      const current = methodsByContact.get(method.contact_id) ?? [];
      current.push(method);
      methodsByContact.set(method.contact_id, current);
    }
    return contacts.map((contact: any) => ({
      ...contact,
      contactMethods: methodsByContact.get(contact.id) ?? [],
    }));
  });

export const createRelationshipLead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { name: string; email?: string; company?: string; phone?: string; website?: string }) => {
    const name = String(input?.name ?? "").trim().slice(0, 160);
    const email = String(input?.email ?? "").trim().toLowerCase().slice(0, 254);
    if (name.length < 2) throw new Error("Informe o nome do contato.");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("E-mail inválido.");
    return {
      name, email: email || null,
      company: String(input?.company ?? "").trim().slice(0, 180) || null,
      phone: String(input?.phone ?? "").trim().slice(0, 40) || null,
      website: input?.website ? validateWebUrl(input.website) : null,
    };
  })
  .handler(async ({ context, data }) => {
    const { db } = await relationshipAdmin(context);
    const { data: inserted, error } = await db.from("relationship_contacts").insert({
      full_name: data.name, email: data.email, company_name: data.company, phone: data.phone,
      website: data.website, source_type: "manual",
    }).select("id").single();
    if (error) {
      if (error.code === "23505") throw new Error("Já existe um contato com este e-mail.");
      throw new Error(error.message);
    }
    return inserted;
  });

export const listRelationshipLinkableClients = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await relationshipAdmin(context);
    const { data, error } = await db.from("dbs_control_clients")
      .select("id,legal_name,trade_name,cnpj,contact_name,email,phone,status")
      .is("archived_at", null).is("deleted_at", null)
      .order("legal_name", { ascending: true }).limit(1000);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const linkRelationshipLeadToClient = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { leadId: string; clientId: string }) => {
    if (!/^[0-9a-f-]{36}$/i.test(input?.leadId ?? "") || !/^[0-9a-f-]{36}$/i.test(input?.clientId ?? "")) {
      throw new Error("Selecione um lead e um cliente válidos.");
    }
    return input;
  })
  .handler(async ({ context, data }) => {
    const { db } = await relationshipAdmin(context);
    const [lead, client] = await Promise.all([
      db.from("relationship_contacts").select("id,linked_client_id").eq("id", data.leadId).maybeSingle(),
      db.from("dbs_control_clients").select("id").eq("id", data.clientId).is("archived_at", null).is("deleted_at", null).maybeSingle(),
    ]);
    if (lead.error || !lead.data) throw new Error(lead.error?.message ?? "Lead não encontrado.");
    if (client.error || !client.data) throw new Error(client.error?.message ?? "Cliente ativo não encontrado.");
    const { error } = await db.from("relationship_contacts").update({
      linked_client_id: data.clientId, lifecycle_status: "customer",
      funnel_status: "won", last_activity_at: new Date().toISOString(),
    }).eq("id", data.leadId);
    if (error) throw new Error(error.message);
    return { ok: true, linkedClientId: data.clientId };
  });

export const updateRelationshipLead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { id: string; funnelStatus: string; leadScore: number; internalNotes?: string; lifecycleStatus?: string }) => {
    if (!/^[0-9a-f-]{36}$/i.test(input?.id ?? "")) throw new Error("Contato inválido.");
    if (!["new", "qualified", "meeting", "proposal", "won", "lost"].includes(input.funnelStatus)) throw new Error("Etapa inválida.");
    const score = Math.max(0, Math.min(100, Math.trunc(Number(input.leadScore))));
    if (!Number.isFinite(score)) throw new Error("Pontuação inválida.");
    const lifecycle = input.lifecycleStatus ?? "prospect";
    if (!["prospect", "customer", "inactive"].includes(lifecycle)) throw new Error("Situação inválida.");
    return { id: input.id, funnelStatus: input.funnelStatus, leadScore: score, lifecycleStatus: lifecycle, internalNotes: String(input.internalNotes ?? "").slice(0, 6000) };
  })
  .handler(async ({ context, data }) => {
    const { db } = await relationshipAdmin(context);
    const { error } = await db.from("relationship_contacts").update({
      funnel_status: data.funnelStatus, lead_score: data.leadScore,
      lifecycle_status: data.lifecycleStatus, internal_notes: data.internalNotes,
      last_activity_at: new Date().toISOString(),
    }).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const getRelationshipRadarAdmin = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await relationshipAdmin(context);
    const [blocked, searches] = await Promise.all([
      db.from("relationship_blocked_domains").select("id,domain,domain_normalized,category,reason,created_at").order("domain"),
      db.from("relationship_radar_searches").select("id,keyword,location,results_count,created_at").order("created_at", { ascending: false }).limit(20),
    ]);
    if (blocked.error) throw new Error(blocked.error.message);
    if (searches.error) throw new Error(searches.error.message);
    return { blocked: blocked.data ?? [], searches: searches.data ?? [] };
  });

export const addRelationshipBlockedDomain = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { domain: string; category: string; reason?: string }) => {
    const domain = normalizeDomain(String(input?.domain ?? ""));
    if (!domain || domain.length < 3 || !domain.includes(".")) throw new Error("Informe um domínio válido.");
    const category = String(input?.category ?? "other");
    if (!["job_board", "news", "directory", "competitor", "other"].includes(category)) throw new Error("Categoria inválida.");
    return { domain, category, reason: String(input?.reason ?? "").trim().slice(0, 400) };
  })
  .handler(async ({ context, data }) => {
    const { db, profile } = await relationshipAdmin(context);
    const { data: inserted, error } = await db.from("relationship_blocked_domains").insert({
      domain: data.domain, category: data.category, reason: data.reason || null, created_by: profile.id,
    }).select("id").single();
    if (error) {
      if (error.code === "23505") throw new Error("Esse domínio já está bloqueado.");
      throw new Error(error.message);
    }
    return inserted;
  });

export const removeRelationshipBlockedDomain = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { id: string }) => {
    if (!/^[0-9a-f-]{36}$/i.test(input?.id ?? "")) throw new Error("Domínio inválido.");
    return input;
  })
  .handler(async ({ context, data }) => {
    const { db } = await relationshipAdmin(context);
    const { error } = await db.from("relationship_blocked_domains").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const importRadarLeads = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { keyword: string; location?: string; excludedDomains?: string[]; results: Array<Record<string, unknown>> }) => {
    if (!Array.isArray(input?.results) || input.results.length < 1 || input.results.length > 30) {
      throw new Error("Selecione de 1 a 30 resultados para importar.");
    }
    const normalizeMethods = (raw: unknown, fallback: string, methodType: "email" | "phone") => {
      const rows = Array.isArray(raw) ? raw.slice(0, 12) : [];
      if (fallback) rows.push({ value: fallback, sourceType: "manual", sourceLabel: "Preenchido manualmente" });
      const seen = new Set<string>();
      return rows.flatMap((entry: any) => {
        const value = String(entry?.value ?? "").trim().slice(0, methodType === "email" ? 254 : 40);
        const normalized = methodType === "email" ? value.toLowerCase() : value.replace(/\D/g, "");
        if (!value || seen.has(normalized)) return [];
        seen.add(normalized);
        const rawUrl = String(entry?.sourceUrl ?? "").trim();
        const sourceUrl = /^https?:\/\//i.test(rawUrl) ? validateWebUrl(rawUrl) : null;
        const sourceType = ["serper_search", "serper_places", "company_website", "manual"].includes(String(entry?.sourceType))
          ? String(entry.sourceType) : "company_website";
        return [{
          value,
          sourceUrl,
          sourceType,
          sourceLabel: String(entry?.sourceLabel ?? "").trim().slice(0, 120) || null,
          confidence: Math.max(0, Math.min(100, Math.trunc(Number(entry?.confidence ?? 70) || 70))),
        }];
      });
    };
    return {
      keyword: String(input.keyword ?? "").slice(0, 180),
      location: String(input.location ?? "").slice(0, 120),
      excludedDomains: (Array.isArray(input.excludedDomains) ? input.excludedDomains : [])
        .slice(0, 100).map((value) => normalizeDomain(String(value))).filter(Boolean),
      results: input.results.map((item) => {
        const company = String(item.company ?? "Empresa não identificada").trim().slice(0, 160);
        const website = validateWebUrl(String(item.website ?? ""));
        const emails = normalizeMethods(item.emails, String(item.email ?? "").trim().toLowerCase(), "email");
        const phones = normalizeMethods(item.phones, String(item.phone ?? "").trim(), "phone");
        if (!website && !emails.length && !phones.length) throw new Error("O resultado precisa ter site, e-mail ou telefone para ser importado.");
        const sourceRaw = String(item.sourceUrl ?? item.website ?? "").trim();
        return {
          company, website, emails, phones,
          email: emails[0]?.value ?? "",
          phone: phones[0]?.value ?? "",
          context: String(item.contextSnippet ?? "").trim().slice(0, 1200),
          sourceUrl: /^https?:\/\//i.test(sourceRaw) ? validateWebUrl(sourceRaw) : null,
          domain: normalizeDomain(String(item.website ?? "")),
        };
      }),
    };
  })
  .handler(async ({ context, data }) => {
    const { db } = await relationshipAdmin(context);
    const { data: blockedRows, error: blockedError } = await db.from("relationship_blocked_domains").select("domain_normalized");
    if (blockedError) throw new Error(blockedError.message);
    const blocked = (blockedRows ?? []).map((item: any) => item.domain_normalized);
    const report = { imported: 0, enrichedExisting: 0, duplicates: 0, blocked: 0, invalid: 0, insertedIds: [] as string[] };

    const saveMethods = async (contactId: string, methods: Array<any>, methodType: "email" | "phone") => {
      if (!methods.length) return;
      const rows = methods.map((method) => ({
        contact_id: contactId,
        method_type: methodType,
        value: method.value,
        source_type: method.sourceType,
        source_url: method.sourceUrl,
        source_label: method.sourceLabel,
        confidence: method.confidence,
        last_seen_at: new Date().toISOString(),
      }));
      const { error } = await db.from("relationship_contact_methods")
        .upsert(rows, { onConflict: "contact_id,method_type,value_normalized" });
      if (error) throw new Error("Não foi possível salvar as fontes dos contatos: " + error.message);
    };

    for (const item of data.results) {
      if (!item.website && !item.emails.length && !item.phones.length) { report.invalid++; continue; }
      if (item.domain && (blockedMatch(item.domain, blocked) || blockedMatch(item.domain, data.excludedDomains))) {
        report.blocked++;
        continue;
      }

      // Prefer matching by company domain so a new public contact method enriches
      // the existing company instead of creating a duplicate CRM card.
      let existingContact: { id: string; email?: string | null; phone?: string | null } | null = null;
      if (item.domain) {
        const found = await db.from("relationship_contacts").select("id,email,phone")
          .eq("website_domain", item.domain).limit(1).maybeSingle();
        if (found.error) throw new Error(found.error.message);
        existingContact = found.data ?? null;
      }

      if (existingContact) {
        const patch: Record<string, unknown> = { last_activity_at: new Date().toISOString() };
        if (!existingContact.email && item.email) {
          const conflict = await db.from("relationship_contacts").select("id")
            .eq("email_normalized", item.email).neq("id", existingContact.id).limit(1);
          if (conflict.error) throw new Error(conflict.error.message);
          if (!conflict.data?.length) patch.email = item.email;
        }
        if (!existingContact.phone && item.phone) patch.phone = item.phone;
        const { error: updateError } = await db.from("relationship_contacts")
          .update(patch).eq("id", existingContact.id);
        if (updateError) throw new Error(updateError.message);
        await saveMethods(existingContact.id, item.emails, "email");
        await saveMethods(existingContact.id, item.phones, "phone");
        report.enrichedExisting++;
        report.insertedIds.push(existingContact.id);
        continue;
      }

      // A contact already associated with another company must not be silently
      // reassigned based on a matching email or phone.
      let duplicate = false;
      for (const method of item.emails) {
        const found = await db.from("relationship_contacts").select("id")
          .eq("email_normalized", method.value.toLowerCase()).limit(1);
        if (found.error) throw new Error(found.error.message);
        if (found.data?.length) { duplicate = true; break; }
      }
      if (!duplicate) {
        for (const method of item.phones) {
          const found = await db.from("relationship_contacts").select("id")
            .eq("phone", method.value).limit(1);
          if (found.error) throw new Error(found.error.message);
          if (found.data?.length) { duplicate = true; break; }
        }
      }
      if (duplicate) { report.duplicates++; continue; }

      const { data: inserted, error } = await db.from("relationship_contacts").insert({
        full_name: item.company, email: item.email || null, website: item.website,
        company_name: item.company, phone: item.phone || null,
        source_type: "radar_keyword", source_url: item.sourceUrl || item.website,
        search_keyword: data.keyword, search_location: data.location || null,
        context_snippet: item.context, funnel_status: "new", lifecycle_status: "prospect",
      }).select("id").single();
      if (error) {
        if (error.code === "23505") { report.duplicates++; continue; }
        throw new Error(error.message);
      }
      await saveMethods(inserted.id, item.emails, "email");
      await saveMethods(inserted.id, item.phones, "phone");
      report.imported++;
      report.insertedIds.push(inserted.id);
    }
    return report;
  });

export const listRelationshipPublications = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await relationshipAdmin(context);
    const { data, error } = await db.from("relationship_publications")
      .select("id,title,summary,body,audience,target_contact_id,send_email,send_push,status,published_at,created_at")
      .order("created_at", { ascending: false }).limit(100);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const createRelationshipPublication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { title: string; summary?: string; body: string; ctaText?: string; ctaUrl?: string; audience: string; targetContactId?: string; sendEmail: boolean; sendPush: boolean; publishNow: boolean }) => {
    const title = String(input?.title ?? "").trim().slice(0, 180);
    const body = String(input?.body ?? "").trim().slice(0, 12000);
    if (title.length < 3 || body.length < 1) throw new Error("Informe título e conteúdo.");
    if (!["all", "subscribers", "leads", "customers", "specific_contact"].includes(input.audience)) throw new Error("Público inválido.");
    if (input.audience === "specific_contact" && !/^[0-9a-f-]{36}$/i.test(input.targetContactId ?? "")) throw new Error("Selecione o contato.");
    return {
      title, body, summary: String(input.summary ?? "").slice(0, 500),
      ctaText: String(input.ctaText ?? "").slice(0, 80),
      ctaUrl: input.ctaUrl ? validateWebUrl(input.ctaUrl) : null,
      audience: input.audience, targetContactId: input.targetContactId ?? null,
      sendEmail: input.sendEmail === true, sendPush: input.sendPush === true, publishNow: input.publishNow === true,
    };
  })
  .handler(async ({ context, data }) => {
    const { db, profile } = await relationshipAdmin(context);
    const { data: publication, error: createError } = await db.from("relationship_publications").insert({
      title: data.title, summary: data.summary || null, body: data.body,
      cta_text: data.ctaText || null, cta_url: data.ctaUrl,
      audience: data.audience, target_contact_id: data.targetContactId,
      send_email: data.sendEmail, send_push: data.sendPush,
      status: data.publishNow ? "published" : "draft",
      published_at: data.publishNow ? new Date().toISOString() : null,
      created_by: profile.id,
    }).select("id").single();
    if (createError || !publication) throw new Error(createError?.message ?? "Não foi possível salvar a publicação.");
    if (!data.publishNow) return { id: publication.id, notificationCount: 0, emailQueued: 0, pushQueued: 0 };

    let contactQuery = db.from("relationship_contacts")
      .select("id,full_name,email,lifecycle_status,funnel_status");
    if (data.audience === "leads") contactQuery = contactQuery.eq("lifecycle_status", "prospect");
    if (data.audience === "customers") contactQuery = contactQuery.eq("lifecycle_status", "customer");
    if (data.audience === "specific_contact") contactQuery = contactQuery.eq("id", data.targetContactId);
    if (data.audience === "subscribers") {
      const { data: subs, error: subError } = await db.from("relationship_subscriptions").select("contact_id").eq("active", true);
      if (subError) throw new Error(subError.message);
      const ids = Array.from(new Set((subs ?? []).map((item: any) => item.contact_id)));
      if (!ids.length) return { id: publication.id, notificationCount: 0, emailQueued: 0, pushQueued: 0 };
      contactQuery = contactQuery.in("id", ids);
    }
    const { data: contacts, error: contactsError } = await contactQuery.limit(2000);
    if (contactsError) throw new Error(contactsError.message);
    const contactRows = contacts ?? [];
    let createdNotifications: Array<{ id: string; contact_id: string }> = [];
    if (contactRows.length) {
      const { data: notificationRows, error } = await db.from("relationship_notifications")
        .insert(contactRows.map((contact: any) => ({
          publication_id: publication.id, contact_id: contact.id,
          title: data.title, body: data.summary || data.body,
          cta_text: data.ctaText || null, cta_url: data.ctaUrl,
        })))
        .select("id,contact_id");
      if (error) throw new Error(error.message);
      createdNotifications = notificationRows ?? [];
    }
    const notificationIdByContact = new Map(createdNotifications.map((item) => [item.contact_id, item.id]));
    const ids = contactRows.map((contact: any) => contact.id);
    if (!ids.length) return { id: publication.id, notificationCount: 0, emailQueued: 0, pushQueued: 0 };

    const { data: consents, error: consentError } = await db.from("relationship_contact_consents")
      .select("contact_id,channel").eq("granted", true).is("withdrawn_at", null).in("contact_id", ids);
    if (consentError) throw new Error(consentError.message);
    const consentSet = new Set((consents ?? []).map((item: any) => item.contact_id + ":" + item.channel));
    const contactMap = new Map(contactRows.map((contact: any) => [contact.id, contact]));
    let emailQueued = 0;
    let pushQueued = 0;

    if (data.sendEmail) {
      const { data: emailSubs, error } = await db.from("relationship_subscriptions")
        .select("id,contact_id,email,unsubscribe_token,email_verified_at")
        .eq("channel", "email").eq("active", true).not("email_verified_at", "is", null).in("contact_id", ids);
      if (error) throw new Error(error.message);
      const jobs = (emailSubs ?? []).filter((sub: any) => consentSet.has(sub.contact_id + ":email_marketing"))
        .map((sub: any) => {
          const contact = contactMap.get(sub.contact_id) as any;
          return {
            event_type: "campaign", recipient_email: sub.email, subject: data.title,
            idempotency_key: "campaign/" + publication.id + "/" + sub.id,
            payload: {
              title: data.title, body: data.body, cta_text: data.ctaText, cta_url: data.ctaUrl,
              name: contact?.full_name ?? "", unsubscribe_url: "https://air-sync-refine.lovable.app/site?relationship_unsubscribe=" + sub.unsubscribe_token,
            },
          };
        });
      if (jobs.length) {
        const { error: queueError } = await db.from("relationship_email_outbox").upsert(jobs, { onConflict: "idempotency_key", ignoreDuplicates: true });
        if (queueError) throw new Error(queueError.message);
        emailQueued = jobs.length;
      }
    }
    if (data.sendPush) {
      const { data: pushSubs, error } = await db.from("relationship_subscriptions")
        .select("id,contact_id").eq("channel", "push").eq("active", true).in("contact_id", ids);
      if (error) throw new Error(error.message);
      const jobs = (pushSubs ?? []).filter((sub: any) => consentSet.has(sub.contact_id + ":browser_push"))
        .map((sub: any) => ({
          subscription_id: sub.id, idempotency_key: "campaign-push/" + publication.id + "/" + sub.id,
          payload: {
            title: data.title,
            body: data.summary || data.body.slice(0, 180),
            url: notificationIdByContact.has(sub.contact_id)
              ? "/site?relationship_notification=" + encodeURIComponent(notificationIdByContact.get(sub.contact_id)!)
              : "/site",
          },
        }));
      if (jobs.length) {
        const { error: queueError } = await db.from("relationship_push_outbox").upsert(jobs, { onConflict: "idempotency_key", ignoreDuplicates: true });
        if (queueError) throw new Error(queueError.message);
        pushQueued = jobs.length;
      }
    }
    if (emailQueued || pushQueued) await dispatchRelationshipQueue(db);
    return { id: publication.id, notificationCount: contactRows.length, emailQueued, pushQueued };
  });

export const getRelationshipSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await relationshipAdmin(context);
    const { data, error } = await db.from("relationship_settings")
      .select("chat_online,welcome_message,offline_message,updated_at").eq("id", true).single();
    if (error) throw new Error(error.message);
    return data;
  });

export const saveRelationshipSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { chatOnline: boolean; welcomeMessage: string; offlineMessage: string }) => {
    const welcomeMessage = String(input?.welcomeMessage ?? "").trim().slice(0, 500);
    const offlineMessage = String(input?.offlineMessage ?? "").trim().slice(0, 500);
    if (!welcomeMessage || !offlineMessage) throw new Error("Preencha as duas mensagens.");
    return { chatOnline: input.chatOnline === true, welcomeMessage, offlineMessage };
  })
  .handler(async ({ context, data }) => {
    const { db, profile } = await relationshipAdmin(context);
    const { error } = await db.from("relationship_settings").upsert({
      id: true, chat_online: data.chatOnline,
      welcome_message: data.welcomeMessage, offline_message: data.offlineMessage, updated_by: profile.id,
    }, { onConflict: "id" });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const getRelationshipQueueStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await relationshipAdmin(context);
    const [emails, pushes] = await Promise.all([
      db.from("relationship_email_outbox").select("id,event_type,recipient_email,subject,status,attempts,last_error,created_at,sent_at").order("created_at", { ascending: false }).limit(100),
      db.from("relationship_push_outbox").select("id,status,attempts,last_error,created_at,sent_at").order("created_at", { ascending: false }).limit(100),
    ]);
    if (emails.error) throw new Error(emails.error.message);
    if (pushes.error) throw new Error(pushes.error.message);
    return { emails: emails.data ?? [], pushes: pushes.data ?? [] };
  });

export const retryRelationshipQueue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db } = await relationshipAdmin(context);
    const now = new Date().toISOString();
    const [emails, pushes] = await Promise.all([
      db.from("relationship_email_outbox").update({ status: "pending", available_at: now, last_error: null, worker_id: null }).eq("status", "failed").select("id"),
      db.from("relationship_push_outbox").update({ status: "pending", available_at: now, last_error: null, worker_id: null }).eq("status", "failed").select("id"),
    ]);
    if (emails.error) throw new Error(emails.error.message);
    if (pushes.error) throw new Error(pushes.error.message);
    await dispatchRelationshipQueue(db);
    return { emailQueued: emails.data?.length ?? 0, pushQueued: pushes.data?.length ?? 0 };
  });
