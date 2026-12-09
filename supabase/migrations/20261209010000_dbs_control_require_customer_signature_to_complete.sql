-- Require a durable customer-signature attachment before an OS can transition
-- to a completed status. Keep the existing RPC's authentication, version,
-- idempotency, stock and event-audit behavior intact.
-- This migration is additive: it changes one function definition only.

begin;

do $migration$
declare
  v_definition text;
  v_old_completion text := $old$
    v_candidate_completed := lower(trim(coalesce(v_candidate.status, ''))) in ('concluida','concluída','concluido','concluído','completed','complete');
$old$;
  v_new_completion text := $new$
    v_candidate_completed := lower(trim(coalesce(v_candidate.status, ''))) in ('concluida','concluída','concluido','concluído','completed','complete');
    if v_candidate_completed and not v_current_completed and not exists (
      select 1
      from public.dbs_control_work_order_attachments a
      where a.work_order_id = v_current.id
        and lower(trim(coalesce(a.attachment_type, ''))) = 'assinatura'
        and nullif(btrim(coalesce(a.storage_path, '')), '') is not null
        and lower(trim(coalesce(a.file_type, ''))) in ('image/png', 'image/jpeg', 'image/webp')
        and exists (
          select 1
          from storage.objects stored_file
          where stored_file.bucket_id = 'dbs-control-os'
            and stored_file.name = a.storage_path
        )
    ) then
      v_result := jsonb_build_object(
        'ok', false, 'status', 'failed', 'work_order_id', v_current.id,
        'protocol', v_current.protocol, 'version', v_current.version,
        'changed_at', v_changed_at
      );
      update public.dbs_control_sync_commands
      set status = 'failed', aggregate_id = v_current.id, result = v_result,
          error_code = 'DBS_OS_SIGNATURE_REQUIRED',
          error_message = 'A assinatura do cliente é obrigatória e precisa estar salva no armazenamento seguro antes de concluir a OS.',
          applied_at = v_changed_at
      where id = v_command.id;
      return query select false, 'failed', v_current.id, v_current.protocol, v_current.version,
        v_command.id, v_key, 'DBS_OS_SIGNATURE_REQUIRED',
        'A assinatura do cliente é obrigatória e precisa estar salva no armazenamento seguro antes de concluir a OS.', v_changed_at;
      return;
    end if;
$new$;
  v_old_status_update text := $old$
        status = v_candidate.status,
$old$;
  v_new_status_update text := $new$
        status = v_candidate.status,
        completion_status_code = case when v_candidate_completed then 'concluida' else v_candidate.completion_status_code end,
$new$;
  v_old_count integer;
begin
  select pg_get_functiondef('public.dbs_control_apply_work_order_delta(jsonb)'::regprocedure)
    into v_definition;

  if v_definition is null then
    raise exception 'Não foi possível localizar public.dbs_control_apply_work_order_delta(jsonb).';
  end if;

  if position('DBS_OS_SIGNATURE_REQUIRED' in v_definition) > 0 then
    raise notice 'A validação de assinatura obrigatória já está instalada; nenhuma alteração foi necessária.';
    return;
  end if;

  v_old_count := (char_length(v_definition) - char_length(replace(v_definition, v_old_completion, '')))
    / char_length(v_old_completion);
  if v_old_count <> 1 then
    raise exception 'Trecho de validação de conclusão inesperado: esperado 1 ocorrência, encontrado %.', v_old_count;
  end if;

  v_old_count := (char_length(v_definition) - char_length(replace(v_definition, v_old_status_update, '')))
    / char_length(v_old_status_update);
  if v_old_count <> 1 then
    raise exception 'Trecho de atualização de status inesperado: esperado 1 ocorrência, encontrado %.', v_old_count;
  end if;

  v_definition := replace(v_definition, v_old_completion, v_new_completion);
  v_definition := replace(v_definition, v_old_status_update, v_new_status_update);

  execute v_definition;
end;
$migration$;

commit;
