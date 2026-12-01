-- Recebimento físico com destino escolhido: Estoque Central ou depósito operacional do mesmo centro.
-- A transferência ocorre na mesma transação do recebimento, preservando atomicidade e idempotência.
BEGIN;

CREATE OR REPLACE FUNCTION public.dbs_control_receive_purchase_items_with_destination(
  p_purchase_id uuid,
  p_actor_user_id uuid,
  p_idempotency_key text,
  p_items jsonb,
  p_destination_stock_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_purchase public.dbs_control_purchases%rowtype;
  v_stock public.dbs_control_operational_stocks%rowtype;
  v_item jsonb;
  v_purchase_item public.dbs_control_purchase_items%rowtype;
  v_result jsonb;
  v_quantity numeric;
  v_transfer_key text;
BEGIN
  IF p_actor_user_id IS NULL OR NOT public.dbs_control_is_inventory_finance_actor(p_actor_user_id) THEN
    RAISE EXCEPTION 'DBS_PURCHASE_RECEIVE_FORBIDDEN' USING errcode='42501';
  END IF;
  IF p_purchase_id IS NULL OR nullif(btrim(p_idempotency_key),'') IS NULL
     OR char_length(btrim(p_idempotency_key)) NOT BETWEEN 8 AND 240
     OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items)=0 THEN
    RAISE EXCEPTION 'DBS_PURCHASE_RECEIPT_ITEMS_REQUIRED' USING errcode='22023';
  END IF;

  SELECT * INTO v_purchase
    FROM public.dbs_control_purchases
   WHERE id=p_purchase_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_PURCHASE_NOT_FOUND' USING errcode='23503';
  END IF;

  IF p_destination_stock_id IS NOT NULL THEN
    SELECT * INTO v_stock
      FROM public.dbs_control_operational_stocks
     WHERE id=p_destination_stock_id
       AND scope_key=v_purchase.scope_key
       AND cost_center_id=v_purchase.cost_center_id
       AND status='active'
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'DBS_PURCHASE_RECEIPT_DESTINATION_INVALID' USING errcode='23503';
    END IF;
  END IF;

  -- A função existente mantém toda a validação de recebimento, custo médio,
  -- rastreabilidade e garantia. Esta chamada e as transferências abaixo são atômicas.
  v_result := public.dbs_control_receive_purchase_items_with_warranties(
    p_purchase_id,p_actor_user_id,p_idempotency_key,p_items
  );

  IF p_destination_stock_id IS NOT NULL THEN
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
    LOOP
      v_quantity := nullif(v_item->>'quantity_received','')::numeric;
      IF v_quantity IS NULL OR v_quantity<=0 THEN
        RAISE EXCEPTION 'DBS_PURCHASE_RECEIPT_QUANTITY_INVALID' USING errcode='22023';
      END IF;
      SELECT * INTO v_purchase_item
        FROM public.dbs_control_purchase_items
       WHERE id=nullif(v_item->>'purchase_item_id','')::uuid
         AND purchase_id=p_purchase_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'DBS_PURCHASE_ITEM_NOT_FOUND' USING errcode='23503';
      END IF;

      v_transfer_key := 'purchase-receipt-destination:' ||
        md5(p_idempotency_key || ':' || v_purchase_item.id::text);
      PERFORM public.dbs_control_operational_stock_transfer(
        p_actor_user_id,
        v_purchase_item.part_id,
        v_quantity,
        NULL,
        p_destination_stock_id,
        v_transfer_key,
        'Recebimento da compra ' || p_purchase_id::text
      );
    END LOOP;
    RETURN v_result || jsonb_build_object(
      'destination_stock_id',p_destination_stock_id,
      'destination_stock_name',v_stock.name,
      'stock_destination','operational'
    );
  END IF;

  RETURN v_result || jsonb_build_object('stock_destination','central');
END;
$function$;

REVOKE ALL ON FUNCTION public.dbs_control_receive_purchase_items_with_destination(uuid,uuid,text,jsonb,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.dbs_control_receive_purchase_items_with_destination(uuid,uuid,text,jsonb,uuid)
  TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
