-- =============================================================================
-- AAST Hospital Inventory Management System - Atomic Transactional RPCs
-- =============================================================================

-- Sequence for human-readable movement numbers
CREATE SEQUENCE IF NOT EXISTS public.stock_movement_seq START 1;
CREATE SEQUENCE IF NOT EXISTS public.stock_receipt_seq START 1;

CREATE OR REPLACE FUNCTION public.generate_receipt_number()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seq BIGINT;
BEGIN
  v_seq := nextval('public.stock_receipt_seq');
  RETURN 'RCV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(v_seq::text, 5, '0');
END;
$$;

-- 1. Approve or Reject Stock Receipt (strictly prevents self-approval)
CREATE OR REPLACE FUNCTION public.approve_stock_receipt(
  p_receipt_id UUID,
  p_decision TEXT,
  p_reason TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID;
  v_role TEXT;
  v_email TEXT;
  v_name TEXT;
  v_receipt public.stock_receipts%ROWTYPE;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT role, email, COALESCE(NULLIF(full_name_en, ''), full_name_ar, email)
  INTO v_role, v_email, v_name
  FROM public.user_profiles
  WHERE id = v_uid AND is_active = true;

  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'warehouse_manager', 'approver') THEN
    RAISE EXCEPTION 'Unauthorized: only Approver, Warehouse Manager, or Super Admin can approve receipts';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid decision: must be approved or rejected';
  END IF;

  SELECT * INTO v_receipt FROM public.stock_receipts WHERE id = p_receipt_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock receipt not found';
  END IF;

  IF v_receipt.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'Receipt % cannot be reviewed from status %', v_receipt.receipt_number, v_receipt.status;
  END IF;

  -- CRITICAL RULE: Users cannot approve their own created or received documents
  IF v_receipt.created_by = v_uid OR v_receipt.received_by = v_uid THEN
    RAISE EXCEPTION 'Self-approval forbidden: you cannot approve your own receiving document (%)', v_receipt.receipt_number;
  END IF;

  UPDATE public.stock_receipts
  SET
    status = p_decision,
    approved_by = CASE WHEN p_decision = 'approved' THEN v_uid ELSE NULL END,
    approved_at = CASE WHEN p_decision = 'approved' THEN NOW() ELSE NULL END,
    rejection_reason = CASE WHEN p_decision = 'rejected' THEN COALESCE(p_reason, '') ELSE '' END,
    updated_at = NOW()
  WHERE id = p_receipt_id;

  INSERT INTO public.audit_logs (
    user_id, user_email, user_name, action, document_type, document_id, document_number,
    old_values, new_values, details
  ) VALUES (
    v_uid, v_email, v_name,
    CASE WHEN p_decision = 'approved' THEN 'APPROVE_RECEIPT' ELSE 'REJECT_RECEIPT' END,
    'stock_receipt', v_receipt.id, v_receipt.receipt_number,
    jsonb_build_object('status', v_receipt.status),
    jsonb_build_object('status', p_decision, 'rejection_reason', p_reason),
    CASE WHEN p_decision = 'approved'
      THEN 'Receipt approved for stock posting'
      ELSE 'Receipt rejected: ' || COALESCE(p_reason, '')
    END
  );

  RETURN jsonb_build_object('success', true, 'status', p_decision, 'receipt_number', v_receipt.receipt_number);
END;
$$;

-- 2. Post Approved Stock Receipt to Inventory (atomic, idempotent, FEFO/Expiry/Quarantine safe)
CREATE OR REPLACE FUNCTION public.post_stock_receipt(p_receipt_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID;
  v_role TEXT;
  v_email TEXT;
  v_name TEXT;
  v_receipt public.stock_receipts%ROWTYPE;
  v_line RECORD;
  v_item public.items%ROWTYPE;
  v_base_accepted NUMERIC(14, 3);
  v_base_rejected NUMERIC(14, 3);
  v_bal_before NUMERIC(14, 3);
  v_bal_after NUMERIC(14, 3);
  v_batch_id UUID;
  v_mov_num TEXT;
  v_idem_key TEXT;
  v_lines_count INT := 0;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT role, email, COALESCE(NULLIF(full_name_en, ''), full_name_ar, email)
  INTO v_role, v_email, v_name
  FROM public.user_profiles
  WHERE id = v_uid AND is_active = true;

  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'warehouse_manager', 'storekeeper') THEN
    RAISE EXCEPTION 'Unauthorized: role % cannot post stock receipts', COALESCE(v_role, 'none');
  END IF;

  -- Lock header row to prevent concurrent duplicate posting
  SELECT * INTO v_receipt FROM public.stock_receipts WHERE id = p_receipt_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock receipt not found';
  END IF;

  IF v_receipt.status = 'posted' THEN
    RAISE EXCEPTION 'Duplicate posting blocked: receipt % is already posted', v_receipt.receipt_number;
  END IF;

  IF v_receipt.status <> 'approved' THEN
    RAISE EXCEPTION 'Receipt % must be approved before posting (current status: %)', v_receipt.receipt_number, v_receipt.status;
  END IF;

  FOR v_line IN
    SELECT * FROM public.stock_receipt_items WHERE receipt_id = p_receipt_id ORDER BY created_at ASC
  LOOP
    v_lines_count := v_lines_count + 1;
    SELECT * INTO v_item FROM public.items WHERE id = v_line.item_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Item % not found', v_line.item_id;
    END IF;

    -- Validate batch/expiry/serial rules
    IF v_item.is_batch_tracked AND COALESCE(trim(v_line.batch_number), '') = '' THEN
      RAISE EXCEPTION 'Batch number required for item % (%)', v_item.name_en, v_item.item_code;
    END IF;

    IF v_item.is_expiry_tracked THEN
      IF v_line.expiry_date IS NULL THEN
        RAISE EXCEPTION 'Expiry date required for item % (%)', v_item.name_en, v_item.item_code;
      END IF;
      IF v_line.expiry_date <= CURRENT_DATE AND v_line.accepted_quantity > 0 THEN
        RAISE EXCEPTION 'Expired batch cannot be accepted into active stock for item % (expiry: %)', v_item.item_code, v_line.expiry_date;
      END IF;
    END IF;

    IF v_item.is_serialized AND COALESCE(trim(v_line.serial_number), '') = '' AND v_line.accepted_quantity > 0 THEN
      RAISE EXCEPTION 'Serial number required for serialized item % (%)', v_item.name_en, v_item.item_code;
    END IF;

    v_base_accepted := ROUND(v_line.accepted_quantity * v_line.conversion_factor, 3);
    v_base_rejected := ROUND(v_line.rejected_quantity * v_line.conversion_factor, 3);

    -- Upsert batch record (accepted -> available_quantity; rejected -> isolated quarantined_quantity)
    INSERT INTO public.inventory_batches (
      warehouse_id, item_id, storage_location_id, batch_number, expiry_date, serial_number,
      available_quantity, quarantined_quantity, last_movement_at
    ) VALUES (
      v_receipt.warehouse_id,
      v_line.item_id,
      v_line.storage_location_id,
      COALESCE(trim(v_line.batch_number), ''),
      v_line.expiry_date,
      COALESCE(trim(v_line.serial_number), ''),
      v_base_accepted,
      v_base_rejected,
      NOW()
    )
    ON CONFLICT (warehouse_id, item_id, location_key, batch_number, serial_number)
    DO UPDATE SET
      available_quantity = public.inventory_batches.available_quantity + EXCLUDED.available_quantity,
      quarantined_quantity = public.inventory_batches.quarantined_quantity + EXCLUDED.quarantined_quantity,
      expiry_date = COALESCE(EXCLUDED.expiry_date, public.inventory_batches.expiry_date),
      last_movement_at = NOW()
    RETURNING id INTO v_batch_id;

    -- Only accepted quantities increase active inventory_balances and create receiving movement
    IF v_base_accepted > 0 THEN
      INSERT INTO public.inventory_balances (warehouse_id, item_id, available_quantity, reserved_quantity)
      VALUES (v_receipt.warehouse_id, v_line.item_id, 0, 0)
      ON CONFLICT (warehouse_id, item_id) DO NOTHING;

      SELECT available_quantity INTO v_bal_before
      FROM public.inventory_balances
      WHERE warehouse_id = v_receipt.warehouse_id AND item_id = v_line.item_id
      FOR UPDATE;

      v_bal_after := v_bal_before + v_base_accepted;

      UPDATE public.inventory_balances
      SET available_quantity = v_bal_after, updated_at = NOW()
      WHERE warehouse_id = v_receipt.warehouse_id AND item_id = v_line.item_id;

      v_idem_key := 'RCV-' || p_receipt_id::text || '-' || v_line.id::text;
      v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

      INSERT INTO public.stock_movements (
        movement_number, warehouse_id, item_id, batch_id, storage_location_id,
        movement_type, quantity_change, balance_before, balance_after,
        unit, batch_number, expiry_date, serial_number,
        reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
      ) VALUES (
        v_mov_num, v_receipt.warehouse_id, v_line.item_id, v_batch_id, v_line.storage_location_id,
        'receiving', v_base_accepted, v_bal_before, v_bal_after,
        v_item.unit_of_measure, COALESCE(trim(v_line.batch_number), ''), v_line.expiry_date, COALESCE(trim(v_line.serial_number), ''),
        'stock_receipt', v_receipt.id, v_receipt.receipt_number, v_idem_key,
        CASE WHEN v_base_rejected > 0 THEN 'Rejected qty isolated in quarantine: ' || v_base_rejected ELSE '' END,
        v_uid
      );
    END IF;
  END LOOP;

  IF v_lines_count = 0 THEN
    RAISE EXCEPTION 'Cannot post empty stock receipt %', v_receipt.receipt_number;
  END IF;

  UPDATE public.stock_receipts
  SET status = 'posted', posted_by = v_uid, posted_at = NOW(), updated_at = NOW()
  WHERE id = p_receipt_id;

  INSERT INTO public.audit_logs (
    user_id, user_email, user_name, action, document_type, document_id, document_number,
    old_values, new_values, details
  ) VALUES (
    v_uid, v_email, v_name,
    'POST_RECEIPT', 'stock_receipt', v_receipt.id, v_receipt.receipt_number,
    jsonb_build_object('status', 'approved'),
    jsonb_build_object('status', 'posted', 'lines_posted', v_lines_count),
    'Stock receipt posted to warehouse inventory ledger'
  );

  RETURN jsonb_build_object('success', true, 'receipt_number', v_receipt.receipt_number, 'lines_posted', v_lines_count);
END;
$$;

-- 3. Reverse a Posted Stock Receipt (creates immutable reversal movements; never deletes movements)
CREATE OR REPLACE FUNCTION public.reverse_stock_receipt(
  p_receipt_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID;
  v_role TEXT;
  v_email TEXT;
  v_name TEXT;
  v_receipt public.stock_receipts%ROWTYPE;
  v_mov RECORD;
  v_bal_before NUMERIC(14, 3);
  v_bal_after NUMERIC(14, 3);
  v_batch_avail NUMERIC(14, 3);
  v_mov_num TEXT;
  v_idem_key TEXT;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT role, email, COALESCE(NULLIF(full_name_en, ''), full_name_ar, email)
  INTO v_role, v_email, v_name
  FROM public.user_profiles
  WHERE id = v_uid AND is_active = true;

  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'warehouse_manager') THEN
    RAISE EXCEPTION 'Unauthorized: only Warehouse Manager or Super Admin can reverse posted receipts';
  END IF;

  IF COALESCE(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Reversal reason is required';
  END IF;

  SELECT * INTO v_receipt FROM public.stock_receipts WHERE id = p_receipt_id FOR UPDATE;
  IF NOT FOUND OR v_receipt.status <> 'posted' THEN
    RAISE EXCEPTION 'Only posted receipts can be reversed';
  END IF;

  FOR v_mov IN
    SELECT * FROM public.stock_movements
    WHERE reference_type = 'stock_receipt' AND reference_id = p_receipt_id AND movement_type = 'receiving'
  LOOP
    v_idem_key := 'REV-' || v_mov.id::text;
    IF EXISTS (SELECT 1 FROM public.stock_movements WHERE idempotency_key = v_idem_key) THEN
      RAISE EXCEPTION 'Receipt % has already been reversed', v_receipt.receipt_number;
    END IF;

    SELECT available_quantity INTO v_bal_before
    FROM public.inventory_balances
    WHERE warehouse_id = v_mov.warehouse_id AND item_id = v_mov.item_id
    FOR UPDATE;

    IF v_bal_before < v_mov.quantity_change THEN
      RAISE EXCEPTION 'Negative balance prevented: cannot reverse % units when available balance is %', v_mov.quantity_change, v_bal_before;
    END IF;

    SELECT available_quantity INTO v_batch_avail
    FROM public.inventory_batches
    WHERE id = v_mov.batch_id
    FOR UPDATE;

    IF v_batch_avail < v_mov.quantity_change THEN
      RAISE EXCEPTION 'Negative batch balance prevented during reversal';
    END IF;

    v_bal_after := v_bal_before - v_mov.quantity_change;

    UPDATE public.inventory_balances
    SET available_quantity = v_bal_after, updated_at = NOW()
    WHERE warehouse_id = v_mov.warehouse_id AND item_id = v_mov.item_id;

    UPDATE public.inventory_batches
    SET available_quantity = available_quantity - v_mov.quantity_change, last_movement_at = NOW()
    WHERE id = v_mov.batch_id;

    v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

    INSERT INTO public.stock_movements (
      movement_number, warehouse_id, item_id, batch_id, storage_location_id,
      movement_type, quantity_change, balance_before, balance_after,
      unit, batch_number, expiry_date, serial_number,
      reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
    ) VALUES (
      v_mov_num, v_mov.warehouse_id, v_mov.item_id, v_mov.batch_id, v_mov.storage_location_id,
      'reversal', -v_mov.quantity_change, v_bal_before, v_bal_after,
      v_mov.unit, v_mov.batch_number, v_mov.expiry_date, v_mov.serial_number,
      'stock_receipt_reversal', v_receipt.id, v_receipt.receipt_number, v_idem_key,
      'Reversal: ' || p_reason, v_uid
    );
  END LOOP;

  UPDATE public.stock_receipts
  SET status = 'cancelled', rejection_reason = 'Reversed: ' || p_reason, updated_at = NOW()
  WHERE id = p_receipt_id;

  INSERT INTO public.audit_logs (
    user_id, user_email, user_name, action, document_type, document_id, document_number,
    old_values, new_values, details
  ) VALUES (
    v_uid, v_email, v_name,
    'REVERSE_RECEIPT', 'stock_receipt', v_receipt.id, v_receipt.receipt_number,
    jsonb_build_object('status', 'posted'),
    jsonb_build_object('status', 'cancelled', 'reason', p_reason),
    'Posted receipt reversed via compensating stock movements'
  );

  RETURN jsonb_build_object('success', true, 'receipt_number', v_receipt.receipt_number);
END;
$$;

-- 4. Idempotent Opening Balance Commit (for Excel Import)
CREATE OR REPLACE FUNCTION public.commit_opening_balance(
  p_warehouse_id UUID,
  p_item_id UUID,
  p_location_id UUID,
  p_batch_number TEXT,
  p_expiry_date DATE,
  p_serial_number TEXT,
  p_quantity NUMERIC,
  p_unit TEXT,
  p_idempotency_key TEXT,
  p_import_batch_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID;
  v_role TEXT;
  v_bal_before NUMERIC(14, 3);
  v_bal_after NUMERIC(14, 3);
  v_batch_id UUID;
  v_mov_num TEXT;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT role INTO v_role FROM public.user_profiles WHERE id = v_uid AND is_active = true;
  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'warehouse_manager', 'storekeeper') THEN
    RAISE EXCEPTION 'Unauthorized to commit opening balances';
  END IF;

  IF p_quantity <= 0 THEN
    RAISE EXCEPTION 'Opening balance quantity must be positive';
  END IF;

  -- Idempotency check: prevent duplicate opening balance on re-import
  IF EXISTS (SELECT 1 FROM public.stock_movements WHERE idempotency_key = p_idempotency_key) THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'duplicate_opening_balance');
  END IF;

  IF p_expiry_date IS NOT NULL AND p_expiry_date <= CURRENT_DATE THEN
    RAISE EXCEPTION 'Cannot import expired opening balance (expiry: %)', p_expiry_date;
  END IF;

  INSERT INTO public.inventory_batches (
    warehouse_id, item_id, storage_location_id, batch_number, expiry_date, serial_number,
    available_quantity, last_movement_at
  ) VALUES (
    p_warehouse_id, p_item_id, p_location_id,
    COALESCE(trim(p_batch_number), ''), p_expiry_date, COALESCE(trim(p_serial_number), ''),
    p_quantity, NOW()
  )
  ON CONFLICT (warehouse_id, item_id, location_key, batch_number, serial_number)
  DO UPDATE SET
    available_quantity = public.inventory_batches.available_quantity + EXCLUDED.available_quantity,
    expiry_date = COALESCE(EXCLUDED.expiry_date, public.inventory_batches.expiry_date),
    last_movement_at = NOW()
  RETURNING id INTO v_batch_id;

  INSERT INTO public.inventory_balances (warehouse_id, item_id, available_quantity, reserved_quantity)
  VALUES (p_warehouse_id, p_item_id, 0, 0)
  ON CONFLICT (warehouse_id, item_id) DO NOTHING;

  SELECT available_quantity INTO v_bal_before
  FROM public.inventory_balances
  WHERE warehouse_id = p_warehouse_id AND item_id = p_item_id
  FOR UPDATE;

  v_bal_after := v_bal_before + p_quantity;

  UPDATE public.inventory_balances
  SET available_quantity = v_bal_after, updated_at = NOW()
  WHERE warehouse_id = p_warehouse_id AND item_id = p_item_id;

  v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

  INSERT INTO public.stock_movements (
    movement_number, warehouse_id, item_id, batch_id, storage_location_id,
    movement_type, quantity_change, balance_before, balance_after,
    unit, batch_number, expiry_date, serial_number,
    reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
  ) VALUES (
    v_mov_num, p_warehouse_id, p_item_id, v_batch_id, p_location_id,
    'opening_balance', p_quantity, v_bal_before, v_bal_after,
    p_unit, COALESCE(trim(p_batch_number), ''), p_expiry_date, COALESCE(trim(p_serial_number), ''),
    'excel_import', p_import_batch_id, p_idempotency_key, p_idempotency_key,
    'Opening balance imported from Excel', v_uid
  );

  RETURN jsonb_build_object('skipped', false, 'balance_after', v_bal_after);
END;
$$;
