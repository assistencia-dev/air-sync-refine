-- DBS Air | Corrigir vínculo entre auth.uid() e public.users.auth_id nas RPCs de proposta.
-- Mantém a autorização administrativa centralizada em dbs_control_is_admin_actor(),
-- mas passa o users.id interno correto ao helper e às referências FK.
BEGIN;

CREATE OR REPLACE FUNCTION public.dbs_control_save_quote(p_quote jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=public,pg_temp
AS $$
DECLARE
  v_actor uuid:=auth.uid();
  v_user public.users%rowtype;
  v_quote public.dbs_control_quotes%rowtype;
  v_scope text;
  v_key text:=nullif(btrim(p_quote->>'idempotencyKey'),'');
  v_quote_number text:=nullif(btrim(p_quote->>'id'),'');
  v_client uuid:=nullif(p_quote->>'clienteId','')::uuid;
  v_cost_center_id uuid:=nullif(p_quote->>'costCenterId','')::uuid;
  v_item jsonb;
  v_part uuid;
  v_qty numeric(18,4);
  v_unit numeric;
  v_line bigint;
  v_subtotal bigint;
  v_discount bigint;
  v_total bigint;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'DBS_QUOTE_SAVE_FORBIDDEN' USING ERRCODE='42501';
  END IF;

  -- auth.uid() is users.auth_id; helper accepts the internal users.id.
  SELECT * INTO v_user
    FROM public.users
   WHERE auth_id=v_actor AND status='ativo';
  IF NOT FOUND OR NOT public.dbs_control_is_admin_actor(v_user.id) THEN
    RAISE EXCEPTION 'DBS_QUOTE_SAVE_FORBIDDEN' USING ERRCODE='42501';
  END IF;

  IF jsonb_typeof(p_quote) IS DISTINCT FROM 'object' OR v_quote_number IS NULL OR
     v_key IS NULL OR char_length(v_key) NOT BETWEEN 8 AND 240 OR
     v_client IS NULL OR jsonb_typeof(p_quote->'itens') IS DISTINCT FROM 'array' OR
     jsonb_array_length(p_quote->'itens')=0 THEN
    RAISE EXCEPTION 'DBS_QUOTE_SAVE_INPUT_INVALID' USING ERRCODE='22023';
  END IF;

  v_scope:=CASE WHEN v_user.company_id IS NOT NULL
    THEN 'company:'||v_user.company_id::text
    ELSE 'user:'||v_actor::text
  END;

  IF v_cost_center_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.dbs_control_cost_centers cc
     WHERE cc.id=v_cost_center_id AND cc.scope_key=v_scope AND cc.status='active'
  ) THEN
    RAISE EXCEPTION 'DBS_QUOTE_COST_CENTER_INVALID' USING ERRCODE='23503';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.dbs_control_clients c
     WHERE c.id=v_client AND c.status='ativo'
  ) THEN
    RAISE EXCEPTION 'DBS_QUOTE_CLIENT_UNAVAILABLE' USING ERRCODE='23503';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_scope||':quote:'||v_quote_number,0));
  SELECT * INTO v_quote FROM public.dbs_control_quotes
   WHERE scope_key=v_scope AND idempotency_key=v_key FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object('ok',true,'replayed',true,
      'quote_id',v_quote.id,'quote_number',v_quote.quote_number);
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.dbs_control_quotes
     WHERE scope_key=v_scope AND quote_number=v_quote_number
  ) THEN
    RAISE EXCEPTION 'DBS_QUOTE_NUMBER_CONFLICT' USING ERRCODE='23505';
  END IF;

  v_subtotal:=round(coalesce(nullif(p_quote->>'subtotal','')::numeric,0)*100)::bigint;
  v_discount:=round(coalesce(nullif(p_quote->>'desconto','')::numeric,0)*100)::bigint;
  v_total:=round(coalesce(nullif(p_quote->>'total','')::numeric,0)*100)::bigint;

  INSERT INTO public.dbs_control_quotes(
    scope_key,company_id,client_id,cost_center_id,quote_number,status,description,payment_terms,
    subtotal_cents,discount_cents,total_cents,idempotency_key,metadata
  ) VALUES (
    v_scope,v_user.company_id,v_client,v_cost_center_id,v_quote_number,'draft',
    nullif(p_quote->>'desc',''),nullif(p_quote->>'pagamento',''),
    greatest(v_subtotal,0),greatest(v_discount,0),greatest(v_total,0),v_key,
    jsonb_build_object('source','dbs_control_quote_ui','legacy_payload',
      jsonb_build_object('data',p_quote->>'data','validade',p_quote->>'validade'))
  ) RETURNING * INTO v_quote;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_quote->'itens')
  LOOP
    v_qty:=nullif(v_item->>'quantidade','')::numeric;
    v_unit:=coalesce(nullif(v_item->>'valorUnitario','')::numeric,0);
    IF v_qty IS NULL OR v_qty<=0 OR v_unit<0 THEN
      RAISE EXCEPTION 'DBS_QUOTE_ITEM_INVALID' USING ERRCODE='22023';
    END IF;
    v_part:=NULL;
    IF coalesce(v_item->>'tipo','')='peca' AND nullif(v_item->>'catalogoId','') IS NOT NULL THEN
      v_part:=nullif(v_item->>'catalogoId','')::uuid;
      IF NOT EXISTS (
        SELECT 1 FROM public.dbs_control_sales_catalog c WHERE c.part_id=v_part
      ) THEN
        RAISE EXCEPTION 'DBS_QUOTE_CATALOG_PART_UNAVAILABLE' USING ERRCODE='23503';
      END IF;
    END IF;
    v_line:=round(coalesce(nullif(v_item->>'total','')::numeric,v_qty*v_unit)*100)::bigint;
    INSERT INTO public.dbs_control_quote_items(
      quote_id,item_type,part_id,description,measure_unit,quantity,unit_sale_cents,total_cents,source_item
    ) VALUES (
      v_quote.id,
      CASE WHEN v_part IS NOT NULL THEN 'catalog'
           WHEN coalesce(v_item->>'tipo','')='servico' THEN 'service'
           ELSE 'manual' END,
      v_part,coalesce(nullif(v_item->>'descricao',''),'Item do orçamento'),
      nullif(coalesce(v_item->>'unidade','UN'),''),v_qty,
      round(v_unit*100)::integer,greatest(v_line,0),v_item
    );
  END LOOP;

  RETURN jsonb_build_object('ok',true,'replayed',false,
    'quote_id',v_quote.id,'quote_number',v_quote.quote_number);
END;
$$;

CREATE OR REPLACE FUNCTION public.dbs_control_approve_quote_and_create_work_order(
  p_quote_id uuid,
  p_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=public,pg_temp
AS $$
DECLARE
  v_actor uuid:=auth.uid();
  v_user public.users%rowtype;
  v_quote public.dbs_control_quotes%rowtype;
  v_client public.dbs_control_clients%rowtype;
  v_os public.dbs_control_work_orders%rowtype;
  v_key text:=nullif(btrim(p_idempotency_key),'');
  v_items jsonb;
  v_reservation jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'DBS_QUOTE_APPROVAL_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_user
    FROM public.users
   WHERE auth_id=v_actor AND status='ativo';
  IF NOT FOUND OR NOT public.dbs_control_is_admin_actor(v_user.id) THEN
    RAISE EXCEPTION 'DBS_QUOTE_APPROVAL_FORBIDDEN' USING ERRCODE='42501';
  END IF;

  IF p_quote_id IS NULL OR v_key IS NULL OR char_length(v_key) NOT BETWEEN 8 AND 240 THEN
    RAISE EXCEPTION 'DBS_QUOTE_APPROVAL_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('quote-approve:'||p_quote_id::text,0));
  SELECT * INTO v_quote FROM public.dbs_control_quotes WHERE id=p_quote_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_QUOTE_NOT_FOUND' USING ERRCODE='23503';
  END IF;
  IF v_quote.work_order_id IS NOT NULL THEN
    SELECT * INTO v_os FROM public.dbs_control_work_orders WHERE id=v_quote.work_order_id;
    RETURN jsonb_build_object('ok',true,'replayed',true,'quote_id',v_quote.id,
      'work_order_id',v_os.id,'protocol',v_os.protocol);
  END IF;
  IF v_quote.cost_center_id IS NULL THEN
    RAISE EXCEPTION 'DBS_QUOTE_COST_CENTER_REQUIRED' USING ERRCODE='23514';
  END IF;
  IF v_quote.status NOT IN ('draft','approved') THEN
    RAISE EXCEPTION 'DBS_QUOTE_STATUS_NOT_APPROVABLE' USING ERRCODE='23514';
  END IF;
  SELECT * INTO v_client FROM public.dbs_control_clients
   WHERE id=v_quote.client_id AND status='ativo';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_QUOTE_CLIENT_UNAVAILABLE' USING ERRCODE='23514';
  END IF;
  IF v_user.company_id IS NOT NULL
     AND v_user.company_id IS DISTINCT FROM v_quote.company_id THEN
    RAISE EXCEPTION 'DBS_QUOTE_SCOPE_MISMATCH' USING ERRCODE='42501';
  END IF;

  INSERT INTO public.dbs_control_work_orders(
    protocol,protocolo,client_id,created_by_user_id,type,priority,status,description,total_cents,cost_center_id
  ) VALUES (
    v_quote.quote_number||'-'||substr(replace(gen_random_uuid()::text,'-',''),1,6),
    v_quote.quote_number,v_quote.client_id,v_user.id,'corretiva','normal','aberta',
    coalesce(v_quote.description,'Orçamento aprovado '||v_quote.quote_number),
    v_quote.total_cents::integer,v_quote.cost_center_id
  ) RETURNING * INTO v_os;

  UPDATE public.dbs_control_quotes SET status='converted',work_order_id=v_os.id,
    approved_by=v_user.id,approved_at=coalesce(approved_at,now()),
    idempotency_key=v_key,updated_at=now()
   WHERE id=v_quote.id;

  SELECT coalesce(jsonb_agg(jsonb_build_object('part_id',i.part_id,'quantity',i.quantity)
      ORDER BY i.part_id),'[]'::jsonb)
    INTO v_items FROM public.dbs_control_quote_items i
   WHERE i.quote_id=v_quote.id AND i.item_type='catalog' AND i.part_id IS NOT NULL;
  IF jsonb_array_length(v_items)>0 THEN
    v_reservation:=public.dbs_control_reserve_work_order_parts(jsonb_build_object(
      'actor_user_id',v_user.id,'work_order_id',v_os.id,
      'idempotency_key','quote:'||v_quote.id::text||':'||md5(v_key),'items',v_items
    ));
  ELSE
    v_reservation:=jsonb_build_object('ok',true,'reservations','[]'::jsonb);
  END IF;

  RETURN jsonb_build_object('ok',true,'replayed',false,'quote_id',v_quote.id,
    'work_order_id',v_os.id,'protocol',v_os.protocol,'reservation',v_reservation);
END;
$$;

CREATE OR REPLACE FUNCTION public.dbs_control_approve_quote_by_number(
  p_quote_number text,
  p_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=public,pg_temp
AS $$
DECLARE
  v_actor uuid:=auth.uid();
  v_user public.users%rowtype;
  v_quote_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'DBS_QUOTE_APPROVAL_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_user
    FROM public.users
   WHERE auth_id=v_actor AND status='ativo';
  IF NOT FOUND OR NOT public.dbs_control_is_admin_actor(v_user.id) THEN
    RAISE EXCEPTION 'DBS_QUOTE_APPROVAL_FORBIDDEN' USING ERRCODE='42501';
  END IF;

  SELECT q.id INTO v_quote_id
    FROM public.dbs_control_quotes q
   WHERE q.quote_number=nullif(btrim(p_quote_number),'')
     AND (v_user.company_id IS NULL OR q.company_id IS NULL OR q.company_id=v_user.company_id)
   ORDER BY q.created_at DESC
   LIMIT 1
   FOR UPDATE OF q;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_QUOTE_NOT_FOUND' USING ERRCODE='23503';
  END IF;

  RETURN public.dbs_control_approve_quote_and_create_work_order(v_quote_id,p_idempotency_key);
END;
$$;

NOTIFY pgrst,'reload schema';
COMMIT;
