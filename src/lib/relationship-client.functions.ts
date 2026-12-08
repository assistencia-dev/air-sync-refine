import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function currentPortalClient(context: { userId: string }) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as any;
  const { data: profile, error } = await db.from("users")
    .select("id,auth_id,full_name,email,status,company_id")
    .eq("auth_id", context.userId).maybeSingle();
  if (error || !profile || profile.status !== "ativo") {
    throw new Error("Seu acesso ao portal está inativo ou não foi encontrado. Entre em contato com a DBS.");
  }
  let companyName: string | null = null;
  if (profile.company_id) {
    const { data: company } = await db.from("companies")
      .select("trade_name,legal_name").eq("id", profile.company_id).maybeSingle();
    companyName = String(company?.trade_name ?? company?.legal_name ?? "").trim() || null;
  }
  return { db, profile, companyName };
}

async function dispatchClientMessageQueue(db: any) {
  try {
    const { error } = await db.functions.invoke("relationship-dispatch", { body: { limit: 100 } });
    if (error) console.error("[Portal do Cliente] aviso mantido na fila:", error.message);
  } catch (error) {
    console.error("[Portal do Cliente] despachante indisponível; aviso mantido na fila:", String(error));
  }
}

/** Vincula, de forma idempotente, cada chamado do usuário autenticado a uma conversa privada do portal. */
export const getMyRelationshipSupportThreads = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db, profile, companyName } = await currentPortalClient(context);
    const { data: tickets, error: ticketError } = await db.from("tickets")
      .select("id,protocol_number,occurrence_type,status,description,created_at,closed_at")
      .eq("created_by_user_id", profile.id)
      .order("created_at", { ascending: false }).limit(150);
    if (ticketError) throw new Error("Não foi possível carregar seus chamados para o atendimento: " + ticketError.message);
    if (!tickets?.length) return [];

    const email = String(profile.email ?? "").trim().toLowerCase();
    const { data: initialContact, error: contactError } = await db.from("relationship_contacts")
      .select("id").eq("portal_user_id", profile.id).maybeSingle();
    if (contactError) throw new Error("Não foi possível localizar seu cadastro de relacionamento.");
    let contact = initialContact;

    if (!contact && email) {
      const byEmail = await db.from("relationship_contacts")
        .select("id").eq("email_normalized", email).maybeSingle();
      if (byEmail.error) throw new Error("Não foi possível localizar seu cadastro pelo e-mail.");
      contact = byEmail.data;
    }

    if (contact) {
      const { error } = await db.from("relationship_contacts").update({
        portal_user_id: profile.id,
        lifecycle_status: "customer",
        last_activity_at: new Date().toISOString(),
      }).eq("id", contact.id);
      if (error && error.code !== "23505") throw new Error("Não foi possível vincular seu cadastro ao portal.");
      if (error?.code === "23505") {
        const linked = await db.from("relationship_contacts").select("id")
          .eq("portal_user_id", profile.id).maybeSingle();
        if (linked.error || !linked.data) throw new Error("Seu cadastro já está vinculado a outro acesso. Contate a DBS.");
        contact = linked.data;
      }
    } else {
      const { data: created, error } = await db.from("relationship_contacts").insert({
        portal_user_id: profile.id,
        full_name: String(profile.full_name ?? "Cliente DBS").trim().slice(0, 160) || "Cliente DBS",
        email: email || null,
        company_name: companyName,
        lifecycle_status: "customer",
        funnel_status: "won",
        source_type: "manual",
      }).select("id").single();
      if (error || !created) {
        if (error?.code === "23505") {
          const linked = await db.from("relationship_contacts").select("id")
            .eq("portal_user_id", profile.id).maybeSingle();
          if (linked.error || !linked.data) throw new Error("Não foi possível concluir o vínculo seguro do seu cadastro.");
          contact = linked.data;
        } else {
          throw new Error("Não foi possível preparar seu canal de atendimento.");
        }
      } else {
        contact = created;
      }
    }

    const ticketIds = tickets.map((ticket: any) => ticket.id);
    const { data: existingRows, error: threadError } = await db.from("relationship_conversations")
      .select("id,ticket_id,status,subject,last_message_at")
      .in("ticket_id", ticketIds);
    if (threadError) throw new Error("Não foi possível localizar as conversas dos seus chamados.");
    const byTicket = new Map((existingRows ?? []).map((thread: any) => [thread.ticket_id, thread]));

    for (const ticket of tickets) {
      if (byTicket.has(ticket.id)) continue;
      const { data: inserted, error } = await db.from("relationship_conversations").insert({
        contact_id: contact.id,
        ticket_id: ticket.id,
        thread_type: "support_link",
        subject: "Chamado " + ticket.protocol_number,
        status: "open",
        source_type: "client_portal",
      }).select("id,ticket_id,status,subject,last_message_at").single();
      if (error || !inserted) {
        if (error?.code === "23505") {
          const retry = await db.from("relationship_conversations")
            .select("id,ticket_id,status,subject,last_message_at").eq("ticket_id", ticket.id).maybeSingle();
          if (retry.error || !retry.data) throw new Error("Não foi possível preparar a conversa do chamado " + ticket.protocol_number + ".");
          byTicket.set(ticket.id, retry.data);
        } else {
          throw new Error("Não foi possível preparar a conversa do chamado " + ticket.protocol_number + ".");
        }
      } else {
        byTicket.set(ticket.id, inserted);
      }
    }

    const conversationIds = [...byTicket.values()].map((item: any) => item.id);
    const { data: latestMessages, error: messagesError } = await db.from("relationship_messages")
      .select("id,conversation_id,sender_type,body,created_at")
      .in("conversation_id", conversationIds)
      .eq("visibility", "public")
      .order("created_at", { ascending: false }).limit(500);
    if (messagesError) throw new Error("Não foi possível carregar a última mensagem dos chamados.");
    const latestByConversation = new Map<string, any>();
    for (const message of latestMessages ?? []) {
      if (!latestByConversation.has(message.conversation_id)) latestByConversation.set(message.conversation_id, message);
    }

    return tickets.map((ticket: any) => {
      const thread = byTicket.get(ticket.id) as any;
      return {
        id: thread.id,
        ticketId: ticket.id,
        protocolNumber: ticket.protocol_number,
        occurrenceType: ticket.occurrence_type,
        ticketStatus: ticket.status,
        description: ticket.description,
        createdAt: ticket.created_at,
        status: thread.status,
        subject: thread.subject,
        lastMessageAt: thread.last_message_at,
        latestMessage: latestByConversation.get(thread.id) ?? null,
      };
    });
  });

async function ownedTicketConversation(db: any, profileId: string, conversationId: string) {
  const { data: thread, error: threadError } = await db.from("relationship_conversations")
    .select("id,ticket_id,status").eq("id", conversationId).maybeSingle();
  if (threadError || !thread || !thread.ticket_id) throw new Error("Conversa de chamado não encontrada.");
  const { data: ticket, error: ticketError } = await db.from("tickets")
    .select("id,created_by_user_id").eq("id", thread.ticket_id).maybeSingle();
  if (ticketError || !ticket || ticket.created_by_user_id !== profileId) {
    throw new Error("Você não tem permissão para acessar esta conversa.");
  }
  return thread;
}

export const getMyRelationshipTicketMessages = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { conversationId: string }) => {
    if (!/^[0-9a-f-]{36}$/i.test(input?.conversationId ?? "")) throw new Error("Conversa inválida.");
    return { conversationId: input.conversationId };
  })
  .handler(async ({ context, data }) => {
    const { db, profile } = await currentPortalClient(context);
    await ownedTicketConversation(db, profile.id, data.conversationId);
    const { data: messages, error } = await db.from("relationship_messages")
      .select("id,sender_type,body,created_at")
      .eq("conversation_id", data.conversationId)
      .eq("visibility", "public")
      .order("created_at", { ascending: true }).limit(500);
    if (error) throw new Error("Não foi possível carregar as mensagens deste chamado.");
    return messages ?? [];
  });

export const sendMyRelationshipTicketMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { conversationId: string; body: string }) => {
    if (!/^[0-9a-f-]{36}$/i.test(input?.conversationId ?? "")) throw new Error("Conversa inválida.");
    const body = String(input?.body ?? "").trim();
    if (!body || body.length > 12000) throw new Error("A mensagem deve ter entre 1 e 12.000 caracteres.");
    return { conversationId: input.conversationId, body };
  })
  .handler(async ({ context, data }) => {
    const { db, profile } = await currentPortalClient(context);
    await ownedTicketConversation(db, profile.id, data.conversationId);
    const { error: insertError } = await db.from("relationship_messages").insert({
      conversation_id: data.conversationId,
      sender_type: "client",
      sender_user_id: profile.id,
      body: data.body,
      visibility: "public",
    });
    if (insertError) throw new Error("Não foi possível enviar sua mensagem. Tente novamente.");
    const { error: updateError } = await db.from("relationship_conversations").update({
      status: "waiting_dbs",
      last_message_at: new Date().toISOString(),
    }).eq("id", data.conversationId);
    if (updateError) throw new Error("Sua mensagem foi registrada, mas não foi possível atualizar o status da conversa.");
    await dispatchClientMessageQueue(db);
    return { ok: true };
  });
