-- DBS CONTROL: reforça a identidade do recibo contra vínculo RH antigo/inativo.
-- A tabela/recibos não são alterados; somente a validação do RPC fica mais restritiva.

create or replace function public.dbs_control_record_work_order_delivery_receipts(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_stage text := lower(coalesce(p_payload->>'stage', ''));
  v_employee_id uuid := nullif(p_payload->>'employee_id', '')::uuid;
  v_recipient_user_id uuid := nullif(p_payload->>'recipient_user_id', '')::uuid;
  v_company_id uuid := nullif(p_payload->>'company_id', '')::uuid;
  v_client_instance_id uuid := nullif(p_payload->>'client_instance_id', '')::uuid;
  v_orders jsonb := coalesce(p_payload->'orders', '[]'::jsonb);
  v_item jsonb;
  v_order_id uuid;
  v_requested_version bigint;
  v_current_version bigint;
  v_assigned_employee_id uuid;
  v_client_id uuid;
  v_client_company_id uuid;
  v_results jsonb := '[]'::jsonb;
  v_accepted integer := 0;
  v_rejected integer := 0;
  v_receipt public.dbs_control_work_order_delivery_receipts%rowtype;
  v_reason text;
begin
  if v_stage not in ('received', 'viewed') then
    raise exception 'DBS_DELIVERY_STAGE_INVALID: stage deve ser received ou viewed.' using errcode = '22023';
  end if;
  if v_employee_id is null or v_recipient_user_id is null or v_client_instance_id is null then
    raise exception 'DBS_DELIVERY_IDENTITY_REQUIRED: identidade do colaborador, login e sessão são obrigatórios.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_orders) is distinct from 'array' then
    raise exception 'DBS_DELIVERY_BATCH_INVALID: confirme OS em uma lista válida.' using errcode = '22023';
  end if;
  if jsonb_array_length(v_orders) < 1 or jsonb_array_length(v_orders) > 200 then
    raise exception 'DBS_DELIVERY_BATCH_INVALID: envie entre 1 e 200 confirmações por lote.' using errcode = '22023';
  end if;

  -- O cadastro RH precisa estar ativo e com DBS liberado neste exato instante.
  if not exists (
    select 1
    from public.rh_employees re
    where re.id = v_employee_id
      and re.is_active = true
      and re.dbs_control_access_enabled = true
  ) then
    raise exception 'DBS_DELIVERY_EMPLOYEE_INACTIVE: o vínculo RH está inativo ou sem acesso DBS habilitado.' using errcode = '42501';
  end if;

  -- O login ativo precisa continuar vinculado a esse mesmo funcionário.
  if not exists (
    select 1
    from public.users u
    where u.id = v_recipient_user_id
      and u.status = 'ativo'
      and u.role_key = 'COLABORADOR'
      and (
        exists (
          select 1 from public.rh_employee_access ea
          where ea.user_id = u.id
            and ea.employee_id = v_employee_id
            and ea.access_enabled = true
        )
        or exists (
          select 1 from public.rh_employees re
          where re.ponto_portal_user_id = u.id
            and re.id = v_employee_id
            and re.dbs_control_access_enabled = true
            and re.is_active = true
        )
      )
  ) then
    raise exception 'DBS_DELIVERY_IDENTITY_MISMATCH: o login não está mais vinculado ao colaborador.' using errcode = '42501';
  end if;

  for v_item in
    select item.value from jsonb_array_elements(v_orders) as item(value)
  loop
    v_order_id := nullif(v_item->>'work_order_id', '')::uuid;
    v_requested_version := nullif(v_item->>'version', '')::bigint;
    v_reason := null;
    v_current_version := null;
    v_assigned_employee_id := null;
    v_client_company_id := null;

    if v_order_id is null or v_requested_version is null or v_requested_version < 1 then
      v_reason := 'invalid_order_or_version';
    else
      select w.version, w.assigned_employee_id, w.client_id, c.company_id
        into v_current_version, v_assigned_employee_id, v_client_id, v_client_company_id
      from public.dbs_control_work_orders w
      left join public.dbs_control_clients c on c.id = w.client_id
      where w.id = v_order_id;

      if not found then
        v_reason := 'work_order_not_found';
      elsif v_assigned_employee_id is distinct from v_employee_id then
        v_reason := 'work_order_not_assigned';
      elsif v_company_id is not null and v_client_company_id is distinct from v_company_id then
        v_reason := 'company_scope_mismatch';
      elsif v_requested_version > coalesce(v_current_version, 0) then
        v_reason := 'version_ahead_of_server';
      end if;
    end if;

    if v_reason is not null then
      v_rejected := v_rejected + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'work_order_id', v_order_id,
        'requested_version', v_requested_version,
        'ok', false,
        'reason', v_reason,
        'current_version', v_current_version
      ));
      continue;
    end if;

    insert into public.dbs_control_work_order_delivery_receipts as existing (
      company_id, work_order_id, employee_id, recipient_user_id, client_instance_id,
      received_version, first_received_at, last_received_at,
      viewed_version, first_viewed_at, last_viewed_at, created_at, updated_at
    ) values (
      v_client_company_id, v_order_id, v_employee_id, v_recipient_user_id, v_client_instance_id,
      v_requested_version, now(), now(),
      case when v_stage = 'viewed' then v_requested_version else 0 end,
      case when v_stage = 'viewed' then now() else null end,
      case when v_stage = 'viewed' then now() else null end,
      now(), now()
    )
    on conflict (work_order_id, employee_id, recipient_user_id, client_instance_id)
    do update set
      company_id = excluded.company_id,
      received_version = greatest(existing.received_version, excluded.received_version),
      first_received_at = coalesce(existing.first_received_at, now()),
      last_received_at = case when excluded.received_version >= existing.received_version then now() else existing.last_received_at end,
      viewed_version = case when v_stage = 'viewed' then greatest(existing.viewed_version, excluded.viewed_version) else existing.viewed_version end,
      first_viewed_at = case when v_stage = 'viewed' then coalesce(existing.first_viewed_at, now()) else existing.first_viewed_at end,
      last_viewed_at = case when v_stage = 'viewed' and excluded.viewed_version >= existing.viewed_version then now() else existing.last_viewed_at end,
      updated_at = now()
    returning * into v_receipt;

    v_accepted := v_accepted + 1;
    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'work_order_id', v_order_id,
      'requested_version', v_requested_version,
      'received_version', v_receipt.received_version,
      'viewed_version', v_receipt.viewed_version,
      'current_version', v_current_version,
      'ok', true,
      'up_to_date', v_requested_version = v_current_version
    ));
  end loop;

  return jsonb_build_object(
    'ok', v_rejected = 0,
    'stage', v_stage,
    'accepted_count', v_accepted,
    'rejected_count', v_rejected,
    'results', v_results
  );
end;
$function$;

revoke all on function public.dbs_control_record_work_order_delivery_receipts(jsonb) from public, anon, authenticated;
grant execute on function public.dbs_control_record_work_order_delivery_receipts(jsonb) to service_role;
