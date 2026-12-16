-- DBS Air | Correct actor identity mapping for authenticated DBS Control RPCs.
-- auth.uid() is public.users.auth_id; business relations and helper functions use public.users.id.
-- This migration preserves existing RPC signatures, SECURITY DEFINER mode and application behavior,
-- while ensuring authorization and audit references use the internal user primary key.
BEGIN;

DO $preflight$
DECLARE
  v_signature text;
BEGIN
  FOREACH v_signature IN ARRAY ARRAY[
    'public.dbs_control_assign_gas_cylinder(text,text,uuid,integer,text)',
    'public.dbs_control_initialize_existing_gas_cylinder_weights(uuid,numeric,numeric)',
    'public.dbs_control_list_my_car_stock(uuid)',
    'public.dbs_control_list_my_gas_cylinders(uuid)',
    'public.dbs_control_list_work_order_quote_items(uuid)',
    'public.dbs_control_refill_gas_cylinder(uuid,integer)',
    'public.dbs_control_consume_car_stock_item(uuid,uuid,numeric,text)',
    'public.dbs_control_register_gas_usage(uuid,uuid,text,text,text)',
    'public.dbs_control_transfer_to_car_stock(uuid,uuid,numeric,text,text)',
    'public.dbs_control_confirm_quote_installation(uuid,text)',
    'public.dbs_control_register_gas_usage_weighted(uuid,uuid,text,text,numeric,numeric,text)'
  ] LOOP
    IF to_regprocedure(v_signature) IS NULL THEN
      RAISE EXCEPTION 'DBS_ACTOR_ID_PREFLIGHT_FAILED: missing %', v_signature;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc
      WHERE oid = to_regprocedure(v_signature)
        AND prosecdef
    ) THEN
      RAISE EXCEPTION 'DBS_ACTOR_ID_PREFLIGHT_FAILED: unexpected function security mode for %', v_signature;
    END IF;
  END LOOP;
END;
$preflight$;

CREATE OR REPLACE FUNCTION public.dbs_control_assign_gas_cylinder(
  p_serial_number text,
  p_refrigerant_type text,
  p_employee_id uuid,
  p_total_charges integer,
  p_vehicle_label text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_user public.users%rowtype;
  v_employee_user public.users%rowtype;
  v_scope text;
  v_row public.dbs_control_gas_cylinders%rowtype;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'DBS_GAS_ASSIGN_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE auth_id = v_actor AND status = 'ativo';

  IF NOT FOUND OR NOT public.dbs_control_is_admin_actor(v_user.id) THEN
    RAISE EXCEPTION 'DBS_GAS_ASSIGN_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF nullif(trim(p_serial_number), '') IS NULL
     OR nullif(trim(p_refrigerant_type), '') IS NULL
     OR p_total_charges IS NULL OR p_total_charges <= 0 THEN
    RAISE EXCEPTION 'DBS_GAS_ASSIGN_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.rh_employees
    WHERE id = p_employee_id AND is_active = true
  ) THEN
    RAISE EXCEPTION 'DBS_GAS_EMPLOYEE_INVALID' USING ERRCODE = '23503';
  END IF;

  SELECT u.* INTO v_employee_user
  FROM public.rh_employee_access ea
  JOIN public.users u ON u.id = ea.user_id
  WHERE ea.employee_id = p_employee_id
    AND ea.access_enabled = true
    AND u.status = 'ativo';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_GAS_EMPLOYEE_ACCESS_MISSING' USING ERRCODE = '23503';
  END IF;

  IF v_user.company_id IS NOT NULL
     AND v_employee_user.company_id IS DISTINCT FROM v_user.company_id THEN
    RAISE EXCEPTION 'DBS_GAS_COMPANY_MISMATCH' USING ERRCODE = '42501';
  END IF;

  v_scope := CASE
    WHEN v_employee_user.company_id IS NOT NULL
      THEN 'company:' || v_employee_user.company_id::text
    ELSE 'user:' || v_employee_user.id::text
  END;

  INSERT INTO public.dbs_control_gas_cylinders(
    company_id, scope_key, serial_number, refrigerant_type, employee_id,
    vehicle_label, total_charges, remaining_charges, created_by
  ) VALUES (
    v_employee_user.company_id, v_scope, trim(p_serial_number),
    upper(trim(p_refrigerant_type)), p_employee_id,
    nullif(trim(p_vehicle_label), ''), p_total_charges, p_total_charges, v_user.id
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'ok', true,
    'cylinder_id', v_row.id,
    'serial_number', v_row.serial_number,
    'remaining_charges', v_row.remaining_charges
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.dbs_control_initialize_existing_gas_cylinder_weights(
  p_cylinder_id uuid,
  p_tare_weight_kg numeric,
  p_initial_gross_weight_kg numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_user public.users%rowtype;
  v_row public.dbs_control_gas_cylinders%rowtype;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'DBS_GAS_WEIGHT_INITIALIZE_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE auth_id = v_actor AND status = 'ativo';

  IF NOT FOUND OR NOT public.dbs_control_is_admin_actor(v_user.id) THEN
    RAISE EXCEPTION 'DBS_GAS_WEIGHT_INITIALIZE_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF p_tare_weight_kg IS NULL OR p_initial_gross_weight_kg IS NULL
     OR p_tare_weight_kg < 0 OR p_initial_gross_weight_kg <= p_tare_weight_kg THEN
    RAISE EXCEPTION 'DBS_GAS_INITIAL_WEIGHTS_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
  FROM public.dbs_control_gas_cylinders
  WHERE id = p_cylinder_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_GAS_CYLINDER_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  IF v_user.company_id IS NOT NULL
     AND v_row.company_id IS DISTINCT FROM v_user.company_id THEN
    RAISE EXCEPTION 'DBS_GAS_WEIGHT_INITIALIZE_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF v_row.tare_weight_kg IS NOT NULL OR v_row.current_gross_weight_kg IS NOT NULL THEN
    RAISE EXCEPTION 'DBS_GAS_WEIGHTS_ALREADY_INITIALIZED' USING ERRCODE = '23514';
  END IF;

  UPDATE public.dbs_control_gas_cylinders
  SET tare_weight_kg = p_tare_weight_kg,
      initial_gross_weight_kg = p_initial_gross_weight_kg,
      current_gross_weight_kg = p_initial_gross_weight_kg,
      updated_at = now()
  WHERE id = p_cylinder_id;

  RETURN jsonb_build_object(
    'ok', true,
    'cylinder_id', p_cylinder_id,
    'tare_weight_kg', p_tare_weight_kg,
    'initial_gross_weight_kg', p_initial_gross_weight_kg,
    'current_gross_weight_kg', p_initial_gross_weight_kg,
    'remaining_net_weight_kg', p_initial_gross_weight_kg - p_tare_weight_kg
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.dbs_control_list_my_car_stock(p_work_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_user public.users%rowtype;
  v_employee uuid;
  v_os public.dbs_control_work_orders%rowtype;
  v_scope record;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE auth_id = v_actor AND status = 'ativo';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_os
  FROM public.dbs_control_work_orders
  WHERE id = p_work_order_id AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_OS_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  SELECT * INTO v_scope
  FROM public.dbs_control_inventory_scope_for_work_order(p_work_order_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_OS_SCOPE_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  IF v_user.company_id IS NOT NULL
     AND v_user.company_id IS DISTINCT FROM v_scope.company_id THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT ea.employee_id INTO v_employee
  FROM public.users u
  JOIN public.rh_employee_access ea
    ON ea.user_id = u.id AND ea.access_enabled = true
  WHERE u.id = v_user.id AND u.status = 'ativo'
  UNION
  SELECT re.id
  FROM public.users u
  JOIN public.rh_employees re
    ON re.ponto_portal_user_id = u.id
   AND re.dbs_control_access_enabled = true
   AND re.is_active = true
  WHERE u.id = v_user.id AND u.status = 'ativo';

  IF public.dbs_control_is_admin_actor(v_user.id) THEN
    RETURN coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', cs.id,
        'part_id', cs.part_id,
        'name', p.name,
        'sku', p.sku,
        'quantity', cs.quantity,
        'vehicle_label', cs.vehicle_label,
        'unit_cost_cents', cs.unit_cost_cents
      ) ORDER BY p.name)
      FROM public.dbs_control_car_stock cs
      JOIN public.dbs_control_parts p ON p.id = cs.part_id
      WHERE cs.status = 'active'
        AND cs.quantity > 0
        AND cs.scope_key = v_scope.scope_key
    ), '[]'::jsonb);
  END IF;

  IF v_employee IS NULL OR v_os.assigned_employee_id IS DISTINCT FROM v_employee THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', cs.id,
      'part_id', cs.part_id,
      'name', p.name,
      'sku', p.sku,
      'quantity', cs.quantity,
      'vehicle_label', cs.vehicle_label,
      'unit_cost_cents', cs.unit_cost_cents
    ) ORDER BY p.name)
    FROM public.dbs_control_car_stock cs
    JOIN public.dbs_control_parts p ON p.id = cs.part_id
    WHERE cs.employee_id = v_employee
      AND cs.status = 'active'
      AND cs.quantity > 0
      AND cs.scope_key = v_scope.scope_key
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.dbs_control_list_my_gas_cylinders(p_work_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_user public.users%rowtype;
  v_employee uuid;
  v_os public.dbs_control_work_orders%rowtype;
  v_scope record;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'DBS_GAS_UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE auth_id = v_actor AND status = 'ativo';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_GAS_UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_os
  FROM public.dbs_control_work_orders
  WHERE id = p_work_order_id AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_OS_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  SELECT * INTO v_scope
  FROM public.dbs_control_inventory_scope_for_work_order(p_work_order_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_OS_SCOPE_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  IF v_user.company_id IS NOT NULL
     AND v_user.company_id IS DISTINCT FROM v_scope.company_id THEN
    RAISE EXCEPTION 'DBS_GAS_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT ea.employee_id INTO v_employee
  FROM public.users u
  JOIN public.rh_employee_access ea
    ON ea.user_id = u.id AND ea.access_enabled = true
  WHERE u.id = v_user.id AND u.status = 'ativo'
  UNION
  SELECT re.id
  FROM public.users u
  JOIN public.rh_employees re
    ON re.ponto_portal_user_id = u.id
   AND re.dbs_control_access_enabled = true
   AND re.is_active = true
  WHERE u.id = v_user.id AND u.status = 'ativo';

  IF public.dbs_control_is_admin_actor(v_user.id) THEN
    v_employee := v_os.assigned_employee_id;
  END IF;

  IF v_employee IS NULL OR v_os.assigned_employee_id IS DISTINCT FROM v_employee THEN
    RAISE EXCEPTION 'DBS_GAS_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', id,
      'serial_number', serial_number,
      'refrigerant_type', refrigerant_type,
      'total_charges', total_charges,
      'used_charges', used_charges,
      'remaining_charges', remaining_charges,
      'refill_count', refill_count,
      'vehicle_label', vehicle_label,
      'status', status,
      'tare_weight_kg', tare_weight_kg,
      'initial_gross_weight_kg', initial_gross_weight_kg,
      'current_gross_weight_kg', current_gross_weight_kg,
      'remaining_net_weight_kg',
        CASE
          WHEN tare_weight_kg IS NOT NULL AND current_gross_weight_kg IS NOT NULL
            THEN greatest(current_gross_weight_kg - tare_weight_kg, 0)
          ELSE NULL
        END
    ) ORDER BY assigned_at DESC)
    FROM public.dbs_control_gas_cylinders
    WHERE employee_id = v_employee AND status = 'active'
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.dbs_control_list_work_order_quote_items(p_work_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_user public.users%rowtype;
  v_os public.dbs_control_work_orders%rowtype;
  v_scope record;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'DBS_QUOTE_ITEMS_UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE auth_id = v_actor AND status = 'ativo';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_QUOTE_ITEMS_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_os
  FROM public.dbs_control_work_orders
  WHERE id = p_work_order_id AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_OS_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  SELECT * INTO v_scope
  FROM public.dbs_control_inventory_scope_for_work_order(p_work_order_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_OS_SCOPE_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  IF v_user.company_id IS NOT NULL
     AND v_user.company_id IS DISTINCT FROM v_scope.company_id THEN
    RAISE EXCEPTION 'DBS_QUOTE_ITEMS_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF NOT public.dbs_control_is_admin_actor(v_user.id) AND NOT EXISTS (
    SELECT 1
    FROM public.users u
    LEFT JOIN public.rh_employee_access ea
      ON ea.user_id = u.id AND ea.access_enabled = true
    LEFT JOIN public.rh_employees re
      ON re.ponto_portal_user_id = u.id
     AND re.dbs_control_access_enabled = true
     AND re.is_active = true
    WHERE u.id = v_user.id
      AND u.status = 'ativo'
      AND u.role_key::text = 'COLABORADOR'
      AND v_os.assigned_employee_id = coalesce(ea.employee_id, re.id)
      AND coalesce(u.company_id, v_scope.company_id) = v_scope.company_id
  ) THEN
    RAISE EXCEPTION 'DBS_QUOTE_ITEMS_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', i.id,
      'item_type', i.item_type,
      'part_id', i.part_id,
      'description', i.description,
      'measure_unit', i.measure_unit,
      'quantity', i.quantity,
      'unit_sale_cents', i.unit_sale_cents,
      'total_cents', i.total_cents,
      'reservation_status', coalesce(r.status, 'not_reserved'),
      'installation_confirmed', ins.work_order_id IS NOT NULL,
      'installation_confirmed_at', ins.confirmed_at
    ) ORDER BY i.created_at, i.id)
    FROM public.dbs_control_quotes q
    JOIN public.dbs_control_quote_items i ON i.quote_id = q.id
    LEFT JOIN public.dbs_control_work_order_reservations r
      ON r.work_order_id = q.work_order_id AND r.part_id = i.part_id
    LEFT JOIN public.dbs_control_quote_installations ins
      ON ins.work_order_id = q.work_order_id
    WHERE q.work_order_id = p_work_order_id
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.dbs_control_refill_gas_cylinder(
  p_cylinder_id uuid,
  p_total_charges integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_user public.users%rowtype;
  v_row public.dbs_control_gas_cylinders%rowtype;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'DBS_GAS_REFILL_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE auth_id = v_actor AND status = 'ativo';

  IF NOT FOUND OR NOT public.dbs_control_is_admin_actor(v_user.id) THEN
    RAISE EXCEPTION 'DBS_GAS_REFILL_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF p_total_charges IS NULL OR p_total_charges <= 0 THEN
    RAISE EXCEPTION 'DBS_GAS_REFILL_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
  FROM public.dbs_control_gas_cylinders
  WHERE id = p_cylinder_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_GAS_CYLINDER_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  IF v_user.company_id IS NOT NULL
     AND v_row.company_id IS DISTINCT FROM v_user.company_id THEN
    RAISE EXCEPTION 'DBS_GAS_REFILL_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  UPDATE public.dbs_control_gas_cylinders
  SET total_charges = p_total_charges,
      used_charges = 0,
      remaining_charges = p_total_charges,
      refill_count = refill_count + 1,
      status = 'active',
      updated_at = now()
  WHERE id = p_cylinder_id;

  RETURN jsonb_build_object(
    'ok', true,
    'cylinder_id', p_cylinder_id,
    'remaining_charges', p_total_charges
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.dbs_control_consume_car_stock_item(
  p_work_order_id uuid,
  p_car_stock_id uuid,
  p_quantity numeric,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_user public.users%rowtype;
  v_os public.dbs_control_work_orders%rowtype;
  v_stock public.dbs_control_car_stock%rowtype;
  v_employee uuid;
  v_scope record;
  v_part_id uuid;
  v_cost integer;
  v_wop uuid;
  v_key text := nullif(trim(p_idempotency_key), '');
  v_previous public.dbs_control_car_stock_consumptions%rowtype;
  v_ledger jsonb;
  v_ledger_id uuid;
  v_total bigint;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE auth_id = v_actor AND status = 'ativo';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  IF p_quantity IS NULL OR p_quantity <= 0
     OR v_key IS NULL OR char_length(v_key) NOT BETWEEN 8 AND 240 THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_os
  FROM public.dbs_control_work_orders
  WHERE id = p_work_order_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_OS_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  SELECT ea.employee_id INTO v_employee
  FROM public.users u
  JOIN public.rh_employee_access ea
    ON ea.user_id = u.id AND ea.access_enabled = true
  WHERE u.id = v_user.id AND u.status = 'ativo'
  UNION
  SELECT re.id
  FROM public.users u
  JOIN public.rh_employees re
    ON re.ponto_portal_user_id = u.id
   AND re.dbs_control_access_enabled = true
   AND re.is_active = true
  WHERE u.id = v_user.id AND u.status = 'ativo';

  IF public.dbs_control_is_admin_actor(v_user.id) THEN
    v_employee := v_os.assigned_employee_id;
  END IF;

  IF v_employee IS NULL OR v_os.assigned_employee_id IS DISTINCT FROM v_employee THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_NOT_ASSIGNED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_scope
  FROM public.dbs_control_inventory_scope_for_work_order(p_work_order_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_OS_SCOPE_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  IF v_user.company_id IS NOT NULL
     AND v_user.company_id IS DISTINCT FROM v_scope.company_id THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_NOT_ASSIGNED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_stock
  FROM public.dbs_control_car_stock
  WHERE id = p_car_stock_id
    AND employee_id = v_employee
    AND scope_key = v_scope.scope_key
    AND status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_ITEM_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  SELECT * INTO v_previous
  FROM public.dbs_control_car_stock_consumptions
  WHERE idempotency_key = v_key;

  IF FOUND THEN
    IF v_previous.work_order_id <> p_work_order_id
       OR v_previous.car_stock_id <> p_car_stock_id
       OR v_previous.employee_id <> v_employee
       OR v_previous.quantity <> p_quantity THEN
      RAISE EXCEPTION 'DBS_CAR_STOCK_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'replayed', true,
      'work_order_id', p_work_order_id,
      'work_order_part_id', v_previous.work_order_part_id
    );
  END IF;

  IF v_stock.quantity < p_quantity THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_BALANCE_INSUFFICIENT' USING ERRCODE = '23514';
  END IF;

  v_part_id := v_stock.part_id;
  v_cost := v_stock.unit_cost_cents;

  UPDATE public.dbs_control_car_stock
  SET quantity = quantity - p_quantity,
      version = version + 1,
      updated_by = v_user.id,
      updated_at = now()
  WHERE id = v_stock.id;

  INSERT INTO public.dbs_control_work_order_parts(
    work_order_id, part_id, quantity, unit_cents, cost_cents,
    consumption_status, idempotency_key
  ) VALUES (
    p_work_order_id, v_part_id, p_quantity,
    coalesce((SELECT sale_cents FROM public.dbs_control_parts WHERE id = v_part_id), 0),
    v_cost, 'consumed', v_key
  )
  RETURNING id INTO v_wop;

  INSERT INTO public.dbs_control_car_stock_consumptions(
    car_stock_id, work_order_id, work_order_part_id, employee_id,
    quantity, unit_cost_cents, idempotency_key, created_by
  ) VALUES (
    v_stock.id, p_work_order_id, v_wop, v_employee,
    p_quantity, v_cost, v_key, v_user.id
  );

  v_total := round(p_quantity * v_cost)::bigint;

  IF v_total > 0 THEN
    v_ledger := public.post_treasury_ledger_entry(
      v_scope.scope_key,
      v_scope.company_id,
      current_date,
      current_date,
      'work_order_car_stock_cogs',
      'Consumo de peça do carro · OS ' || coalesce(v_os.protocol, p_work_order_id::text),
      left(v_key, 150) || ':ledger',
      'work-order-car-stock:' || v_key,
      v_user.id,
      'posted',
      jsonb_build_object('source', 'dbs_control_car_stock', 'work_order_id', p_work_order_id, 'part_id', v_part_id),
      jsonb_build_array(
        jsonb_build_object('account_code', '5.1.01', 'account_name', 'Custo de peças aplicadas', 'account_type', 'expense', 'debit_cents', v_total, 'credit_cents', 0),
        jsonb_build_object('account_code', '1.1.03', 'account_name', 'Estoque de peças', 'account_type', 'asset', 'debit_cents', 0, 'credit_cents', v_total)
      )
    );
    v_ledger_id := nullif(v_ledger->>'entry_id', '')::uuid;
  END IF;

  INSERT INTO public.dbs_control_work_order_financials(
    work_order_id, company_id, scope_key, parts_cost_cents
  ) VALUES (
    p_work_order_id, v_scope.company_id, v_scope.scope_key, v_total
  )
  ON CONFLICT (work_order_id) DO UPDATE
  SET parts_cost_cents = public.dbs_control_work_order_financials.parts_cost_cents + excluded.parts_cost_cents,
      version = public.dbs_control_work_order_financials.version + 1,
      updated_at = now();

  RETURN jsonb_build_object(
    'ok', true,
    'replayed', false,
    'work_order_id', p_work_order_id,
    'work_order_part_id', v_wop,
    'quantity_remaining', v_stock.quantity - p_quantity,
    'cost_cents', v_total,
    'ledger_entry_id', v_ledger_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.dbs_control_register_gas_usage(
  p_work_order_id uuid,
  p_cylinder_id uuid,
  p_equipment_reference text,
  p_application_note text,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_user public.users%rowtype;
  v_employee uuid;
  v_os public.dbs_control_work_orders%rowtype;
  v_cylinder public.dbs_control_gas_cylinders%rowtype;
  v_key text := nullif(trim(p_idempotency_key), '');
  v_previous public.dbs_control_gas_usage%rowtype;
  v_scope record;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'DBS_GAS_UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE auth_id = v_actor AND status = 'ativo';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_GAS_UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  IF v_key IS NULL OR char_length(v_key) NOT BETWEEN 8 AND 240 THEN
    RAISE EXCEPTION 'DBS_GAS_IDEMPOTENCY_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_os
  FROM public.dbs_control_work_orders
  WHERE id = p_work_order_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_OS_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  SELECT ea.employee_id INTO v_employee
  FROM public.users u
  JOIN public.rh_employee_access ea
    ON ea.user_id = u.id AND ea.access_enabled = true
  WHERE u.id = v_user.id AND u.status = 'ativo'
  UNION
  SELECT re.id
  FROM public.users u
  JOIN public.rh_employees re
    ON re.ponto_portal_user_id = u.id
   AND re.dbs_control_access_enabled = true
   AND re.is_active = true
  WHERE u.id = v_user.id AND u.status = 'ativo';

  IF public.dbs_control_is_admin_actor(v_user.id) THEN
    v_employee := v_os.assigned_employee_id;
  END IF;

  IF v_employee IS NULL OR v_os.assigned_employee_id IS DISTINCT FROM v_employee THEN
    RAISE EXCEPTION 'DBS_GAS_NOT_ASSIGNED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_scope
  FROM public.dbs_control_inventory_scope_for_work_order(p_work_order_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_OS_SCOPE_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  IF v_user.company_id IS NOT NULL
     AND v_user.company_id IS DISTINCT FROM v_scope.company_id THEN
    RAISE EXCEPTION 'DBS_GAS_NOT_ASSIGNED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_previous
  FROM public.dbs_control_gas_usage
  WHERE idempotency_key = v_key;

  IF FOUND THEN
    IF v_previous.work_order_id <> p_work_order_id
       OR v_previous.cylinder_id <> p_cylinder_id
       OR v_previous.employee_id <> v_employee THEN
      RAISE EXCEPTION 'DBS_GAS_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'replayed', true,
      'work_order_id', p_work_order_id,
      'cylinder_id', p_cylinder_id
    );
  END IF;

  SELECT * INTO v_cylinder
  FROM public.dbs_control_gas_cylinders
  WHERE id = p_cylinder_id
    AND employee_id = v_employee
    AND scope_key = v_scope.scope_key
    AND status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_GAS_CYLINDER_NOT_ASSIGNED' USING ERRCODE = '42501';
  END IF;

  IF v_cylinder.remaining_charges < 1 THEN
    RAISE EXCEPTION 'DBS_GAS_CYLINDER_EMPTY' USING ERRCODE = '23514';
  END IF;

  UPDATE public.dbs_control_gas_cylinders
  SET used_charges = used_charges + 1,
      remaining_charges = remaining_charges - 1,
      status = CASE WHEN remaining_charges - 1 = 0 THEN 'empty' ELSE 'active' END,
      updated_at = now()
  WHERE id = p_cylinder_id;

  INSERT INTO public.dbs_control_gas_usage(
    cylinder_id, work_order_id, employee_id, equipment_reference,
    application_note, idempotency_key, created_by
  ) VALUES (
    p_cylinder_id, p_work_order_id, v_employee,
    nullif(trim(p_equipment_reference), ''),
    nullif(trim(p_application_note), ''),
    v_key, v_user.id
  );

  RETURN jsonb_build_object(
    'ok', true,
    'replayed', false,
    'work_order_id', p_work_order_id,
    'cylinder_id', p_cylinder_id,
    'serial_number', v_cylinder.serial_number,
    'refrigerant_type', v_cylinder.refrigerant_type,
    'remaining_charges', v_cylinder.remaining_charges - 1,
    'used_charges', v_cylinder.used_charges + 1
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.dbs_control_transfer_to_car_stock(
  p_employee_id uuid,
  p_part_id uuid,
  p_quantity numeric,
  p_vehicle_label text,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_user public.users%rowtype;
  v_employee_user public.users%rowtype;
  v_part public.dbs_control_parts%rowtype;
  v_scope text;
  v_existing public.dbs_control_car_stock%rowtype;
  v_new numeric;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_TRANSFER_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE auth_id = v_actor AND status = 'ativo';

  IF NOT FOUND OR NOT public.dbs_control_is_admin_actor(v_user.id) THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_TRANSFER_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF p_quantity IS NULL OR p_quantity <= 0
     OR p_idempotency_key IS NULL
     OR char_length(trim(p_idempotency_key)) NOT BETWEEN 8 AND 240 THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_TRANSFER_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT u.* INTO v_employee_user
  FROM public.rh_employee_access ea
  JOIN public.users u ON u.id = ea.user_id
  WHERE ea.employee_id = p_employee_id
    AND ea.access_enabled = true
    AND u.status = 'ativo';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_EMPLOYEE_ACCESS_MISSING' USING ERRCODE = '23503';
  END IF;

  IF v_user.company_id IS NOT NULL
     AND v_employee_user.company_id IS DISTINCT FROM v_user.company_id THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_COMPANY_MISMATCH' USING ERRCODE = '42501';
  END IF;

  v_scope := CASE
    WHEN v_employee_user.company_id IS NOT NULL
      THEN 'company:' || v_employee_user.company_id::text
    ELSE 'user:' || v_employee_user.id::text
  END;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(v_scope || ':car-stock-transfer:' || p_idempotency_key, 0)
  );

  IF EXISTS (
    SELECT 1
    FROM public.dbs_control_car_stock_consumptions
    WHERE idempotency_key = p_idempotency_key
  ) THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
  END IF;

  SELECT * INTO v_part
  FROM public.dbs_control_parts
  WHERE id = p_part_id
  FOR UPDATE;

  IF NOT FOUND OR v_part.status <> 'ativo'
     OR v_part.stock_quantity - v_part.reserved_quantity < p_quantity THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_INSUFFICIENT' USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.rh_employees
    WHERE id = p_employee_id AND is_active = true
  ) THEN
    RAISE EXCEPTION 'DBS_CAR_STOCK_EMPLOYEE_INVALID' USING ERRCODE = '23503';
  END IF;

  UPDATE public.dbs_control_parts
  SET stock_quantity = stock_quantity - p_quantity,
      version = version + 1,
      updated_at = now()
  WHERE id = p_part_id
  RETURNING stock_quantity INTO v_new;

  INSERT INTO public.dbs_control_inventory_movements(
    company_id, scope_key, part_id, movement_type, quantity_delta,
    unit_cost_cents, balance_after, idempotency_key, created_by, metadata
  ) VALUES (
    v_employee_user.company_id, v_scope, p_part_id, 'adjustment',
    -p_quantity, v_part.cost_cents, v_new, left(p_idempotency_key, 200),
    v_user.id,
    jsonb_build_object(
      'source', 'car_stock_transfer',
      'employee_id', p_employee_id,
      'vehicle_label', coalesce(nullif(trim(p_vehicle_label), ''), 'Veículo do colaborador')
    )
  );

  INSERT INTO public.dbs_control_car_stock(
    scope_key, company_id, employee_id, part_id, vehicle_label,
    quantity, unit_cost_cents, created_by, updated_by
  ) VALUES (
    v_scope, v_employee_user.company_id, p_employee_id, p_part_id,
    coalesce(nullif(trim(p_vehicle_label), ''), 'Veículo do colaborador'),
    p_quantity, coalesce(v_part.cost_cents, 0), v_user.id, v_user.id
  )
  ON CONFLICT (scope_key, employee_id, part_id, vehicle_label)
  DO UPDATE SET
    quantity = public.dbs_control_car_stock.quantity + excluded.quantity,
    unit_cost_cents = excluded.unit_cost_cents,
    version = public.dbs_control_car_stock.version + 1,
    updated_by = v_user.id,
    updated_at = now()
  RETURNING * INTO v_existing;

  RETURN jsonb_build_object(
    'ok', true,
    'car_stock_id', v_existing.id,
    'quantity', v_existing.quantity,
    'part_id', p_part_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.dbs_control_confirm_quote_installation(
  p_work_order_id uuid,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_user public.users%rowtype;
  v_os public.dbs_control_work_orders%rowtype;
  v_scope record;
  v_quote_id uuid;
  v_existing public.dbs_control_quote_installations%rowtype;
  v_result jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'DBS_QUOTE_CONFIRM_UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE auth_id = v_actor AND status = 'ativo';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_QUOTE_CONFIRM_UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  IF p_idempotency_key IS NULL
     OR char_length(btrim(p_idempotency_key)) NOT BETWEEN 8 AND 220 THEN
    RAISE EXCEPTION 'DBS_QUOTE_CONFIRM_IDEMPOTENCY_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_os
  FROM public.dbs_control_work_orders
  WHERE id = p_work_order_id AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_OS_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  SELECT * INTO v_scope
  FROM public.dbs_control_inventory_scope_for_work_order(p_work_order_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_OS_SCOPE_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  IF v_user.company_id IS NOT NULL
     AND v_user.company_id IS DISTINCT FROM v_scope.company_id THEN
    RAISE EXCEPTION 'DBS_QUOTE_CONFIRM_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF NOT public.dbs_control_is_admin_actor(v_user.id) AND NOT EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.dbs_control_work_orders wo ON wo.id = p_work_order_id
    LEFT JOIN public.rh_employee_access ea
      ON ea.user_id = u.id AND ea.access_enabled = true
    LEFT JOIN public.rh_employees re
      ON re.ponto_portal_user_id = u.id
     AND re.dbs_control_access_enabled = true
     AND re.is_active = true
    WHERE u.id = v_user.id
      AND u.status = 'ativo'
      AND u.role_key::text = 'COLABORADOR'
      AND wo.assigned_employee_id = coalesce(ea.employee_id, re.id)
      AND coalesce(u.company_id, v_scope.company_id) = v_scope.company_id
  ) THEN
    RAISE EXCEPTION 'DBS_QUOTE_CONFIRM_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT q.id INTO v_quote_id
  FROM public.dbs_control_quotes q
  WHERE q.work_order_id = p_work_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_QUOTE_CONFIRM_NO_APPROVED_ITEMS' USING ERRCODE = '23503';
  END IF;

  SELECT * INTO v_existing
  FROM public.dbs_control_quote_installations
  WHERE work_order_id = p_work_order_id
  FOR UPDATE;

  IF FOUND THEN
    RETURN coalesce(v_existing.result, '{}'::jsonb) || jsonb_build_object(
      'ok', true,
      'replayed', true,
      'installation_confirmed', true,
      'work_order_id', p_work_order_id
    );
  END IF;

  v_result := public.dbs_control_consume_work_order_reservations(
    p_work_order_id,
    v_user.id,
    'quote-install:' || p_idempotency_key
  );

  INSERT INTO public.dbs_control_quote_installations(
    work_order_id, quote_id, idempotency_key, confirmed_by, result
  ) VALUES (
    p_work_order_id, v_quote_id, p_idempotency_key, v_user.id, v_result
  );

  RETURN v_result || jsonb_build_object(
    'installation_confirmed', true,
    'work_order_id', p_work_order_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.dbs_control_register_gas_usage_weighted(
  p_work_order_id uuid,
  p_cylinder_id uuid,
  p_equipment_reference text,
  p_application_note text,
  p_gross_weight_before_kg numeric,
  p_gross_weight_after_kg numeric,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_user public.users%rowtype;
  v_os public.dbs_control_work_orders%rowtype;
  v_employee uuid;
  v_scope record;
  v_cylinder public.dbs_control_gas_cylinders%rowtype;
  v_existing public.dbs_control_gas_usage%rowtype;
  v_result jsonb;
  v_consumed numeric(12,3);
  v_key text := nullif(trim(p_idempotency_key), '');
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'DBS_GAS_UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE auth_id = v_actor AND status = 'ativo';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_GAS_UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  IF v_key IS NULL OR char_length(v_key) NOT BETWEEN 8 AND 240 THEN
    RAISE EXCEPTION 'DBS_GAS_IDEMPOTENCY_REQUIRED' USING ERRCODE = '22023';
  END IF;

  IF p_gross_weight_before_kg IS NULL OR p_gross_weight_after_kg IS NULL
     OR p_gross_weight_before_kg < 0 OR p_gross_weight_after_kg < 0
     OR p_gross_weight_after_kg > p_gross_weight_before_kg THEN
    RAISE EXCEPTION 'DBS_GAS_WEIGHT_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_os
  FROM public.dbs_control_work_orders
  WHERE id = p_work_order_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_OS_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  SELECT ea.employee_id INTO v_employee
  FROM public.users u
  JOIN public.rh_employee_access ea
    ON ea.user_id = u.id AND ea.access_enabled = true
  WHERE u.id = v_user.id AND u.status = 'ativo'
  UNION
  SELECT re.id
  FROM public.users u
  JOIN public.rh_employees re
    ON re.ponto_portal_user_id = u.id
   AND re.dbs_control_access_enabled = true
   AND re.is_active = true
  WHERE u.id = v_user.id AND u.status = 'ativo';

  IF public.dbs_control_is_admin_actor(v_user.id) THEN
    v_employee := v_os.assigned_employee_id;
  END IF;

  IF v_employee IS NULL OR v_os.assigned_employee_id IS DISTINCT FROM v_employee THEN
    RAISE EXCEPTION 'DBS_GAS_NOT_ASSIGNED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_scope
  FROM public.dbs_control_inventory_scope_for_work_order(p_work_order_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DBS_OS_SCOPE_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  IF v_user.company_id IS NOT NULL
     AND v_user.company_id IS DISTINCT FROM v_scope.company_id THEN
    RAISE EXCEPTION 'DBS_GAS_NOT_ASSIGNED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_cylinder
  FROM public.dbs_control_gas_cylinders
  WHERE id = p_cylinder_id
    AND employee_id = v_employee
    AND scope_key = v_scope.scope_key
  FOR UPDATE;

  IF NOT FOUND OR v_cylinder.tare_weight_kg IS NULL THEN
    RAISE EXCEPTION 'DBS_GAS_TARE_WEIGHT_REQUIRED' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_existing
  FROM public.dbs_control_gas_usage
  WHERE idempotency_key = v_key;

  IF FOUND THEN
    IF v_existing.work_order_id <> p_work_order_id
       OR v_existing.cylinder_id <> p_cylinder_id
       OR v_existing.employee_id <> v_employee
       OR abs(coalesce(v_existing.gross_weight_before_kg, -1) - p_gross_weight_before_kg) > 0.001
       OR abs(coalesce(v_existing.gross_weight_after_kg, -1) - p_gross_weight_after_kg) > 0.001 THEN
      RAISE EXCEPTION 'DBS_GAS_WEIGHT_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'replayed', true,
      'work_order_id', p_work_order_id,
      'cylinder_id', p_cylinder_id,
      'gas_consumed_kg', v_existing.gas_consumed_kg,
      'gross_weight_after_kg', v_existing.gross_weight_after_kg,
      'remaining_net_weight_kg', greatest(v_existing.gross_weight_after_kg - v_cylinder.tare_weight_kg, 0)
    );
  END IF;

  IF p_gross_weight_after_kg < v_cylinder.tare_weight_kg THEN
    RAISE EXCEPTION 'DBS_GAS_WEIGHT_BELOW_TARE' USING ERRCODE = '23514';
  END IF;

  IF v_cylinder.current_gross_weight_kg IS NULL THEN
    RAISE EXCEPTION 'DBS_GAS_INITIAL_WEIGHT_REQUIRED' USING ERRCODE = '23514';
  END IF;

  IF abs(v_cylinder.current_gross_weight_kg - p_gross_weight_before_kg) > 0.05 THEN
    RAISE EXCEPTION 'DBS_GAS_WEIGHT_STALE: atualize a pesagem antes de registrar o consumo.' USING ERRCODE = '40001';
  END IF;

  v_consumed := round((p_gross_weight_before_kg - p_gross_weight_after_kg)::numeric, 3);

  IF v_consumed <= 0 THEN
    RAISE EXCEPTION 'DBS_GAS_NO_WEIGHT_CHANGE' USING ERRCODE = '22023';
  END IF;

  v_result := public.dbs_control_register_gas_usage(
    p_work_order_id,
    p_cylinder_id,
    p_equipment_reference,
    p_application_note,
    v_key
  );

  IF coalesce((v_result->>'replayed')::boolean, false) = false THEN
    UPDATE public.dbs_control_gas_cylinders
    SET current_gross_weight_kg = p_gross_weight_after_kg,
        updated_at = now()
    WHERE id = p_cylinder_id;

    UPDATE public.dbs_control_gas_usage
    SET gross_weight_before_kg = p_gross_weight_before_kg,
        gross_weight_after_kg = p_gross_weight_after_kg,
        gas_consumed_kg = v_consumed
    WHERE idempotency_key = v_key;
  END IF;

  RETURN v_result || jsonb_build_object(
    'gas_consumed_kg', v_consumed,
    'remaining_net_weight_kg', greatest(p_gross_weight_after_kg - v_cylinder.tare_weight_kg, 0),
    'gross_weight_after_kg', p_gross_weight_after_kg
  );
END;
$function$;

-- Ensure every changed RPC resolves the JWT subject through users.auth_id and never
-- passes that subject directly to helpers expecting the internal users.id.
DO $postflight$
DECLARE
  v_signature text;
  v_definition text;
  v_normalized text;
BEGIN
  FOREACH v_signature IN ARRAY ARRAY[
    'public.dbs_control_assign_gas_cylinder(text,text,uuid,integer,text)',
    'public.dbs_control_initialize_existing_gas_cylinder_weights(uuid,numeric,numeric)',
    'public.dbs_control_list_my_car_stock(uuid)',
    'public.dbs_control_list_my_gas_cylinders(uuid)',
    'public.dbs_control_list_work_order_quote_items(uuid)',
    'public.dbs_control_refill_gas_cylinder(uuid,integer)',
    'public.dbs_control_consume_car_stock_item(uuid,uuid,numeric,text)',
    'public.dbs_control_register_gas_usage(uuid,uuid,text,text,text)',
    'public.dbs_control_transfer_to_car_stock(uuid,uuid,numeric,text,text)',
    'public.dbs_control_confirm_quote_installation(uuid,text)',
    'public.dbs_control_register_gas_usage_weighted(uuid,uuid,text,text,numeric,numeric,text)'
  ] LOOP
    SELECT pg_get_functiondef(to_regprocedure(v_signature)::oid)
      INTO v_definition;
    v_normalized := regexp_replace(v_definition, '\s+', '', 'g');

    IF position('auth_id=v_actor' IN v_normalized) = 0 THEN
      RAISE EXCEPTION 'DBS_ACTOR_ID_POSTFLIGHT_FAILED: missing auth_id mapping in %', v_signature;
    END IF;

    IF position('u.id=v_actor' IN v_normalized) > 0
       OR position('dbs_control_is_admin_actor(v_actor)' IN v_normalized) > 0 THEN
      RAISE EXCEPTION 'DBS_ACTOR_ID_POSTFLIGHT_FAILED: raw JWT subject used as internal user ID in %', v_signature;
    END IF;
  END LOOP;
END;
$postflight$;

COMMIT;
