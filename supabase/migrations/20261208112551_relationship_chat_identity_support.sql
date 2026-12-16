-- DBS Air | Continuidade segura do chat e atendimento de clientes autenticados.
-- Migração exclusivamente aditiva: mantém todos os chamados, tickets_timeline e dados operacionais.
begin;

alter table public.relationship_contacts
  add column if not exists portal_user_id uuid references public.users(id) on delete set null;

create unique index if not exists relationship_contacts_portal_user_unique_idx
  on public.relationship_contacts(portal_user_id)
  where portal_user_id is not null;

-- O contato passa a ter uma única conversa comercial ativa no chat público.
-- Chamados autenticados continuam com uma conversa independente por ticket.
create unique index if not exists relationship_active_website_chat_contact_unique_idx
  on public.relationship_conversations(contact_id)
  where contact_id is not null
    and source_type = 'website_chat'
    and thread_type in ('commercial', 'relationship')
    and status <> 'closed';

-- A mesma fila de alerta já usada pelo chat público passa a receber mensagens
-- enviadas no Portal do Cliente, sem escrever no histórico operacional do chamado.
create or replace function public.relationship_enqueue_visitor_reply()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_thread public.relationship_conversations%rowtype;
  v_contact public.relationship_contacts%rowtype;
begin
  if new.sender_type in ('visitor', 'client') and new.visibility = 'public' then
    select * into v_thread
      from public.relationship_conversations
      where id = new.conversation_id;

    if v_thread.contact_id is not null then
      select * into v_contact
        from public.relationship_contacts
        where id = v_thread.contact_id;

      insert into public.relationship_email_outbox(
        event_type, recipient_email, subject, payload, idempotency_key
      ) values (
        'visitor_message', null, 'Nova mensagem recebida pelo DBS Air',
        jsonb_build_object(
          'contact_id', v_contact.id,
          'name', v_contact.full_name,
          'email', v_contact.email,
          'company', v_contact.company_name,
          'conversation_id', v_thread.id,
          'subject', v_thread.subject,
          'message', new.body,
          'source', case when new.sender_type = 'client' then 'Portal do Cliente' else 'Chat do site' end
        ),
        'visitor-message/' || new.id::text
      )
      on conflict (idempotency_key) do nothing;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.relationship_enqueue_visitor_reply() from public, anon, authenticated;

commit;
