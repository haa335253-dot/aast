-- =============================================================================
-- AAST Hospital Inventory Management System - Phase 2 Transactional RPCs
-- Atomic Reservations, Issuing (Request & Direct), Returns Inspection,
-- Physical Count Approval, Stock Adjustments Posting & Unified Approval History
-- =============================================================================

CREATE SEQUENCE IF NOT EXISTS public.issue_request_seq START 1;
CREATE SEQUENCE IF NOT EXISTS public.stock_issue_seq START 1;
CREATE SEQUENCE IF NOT EXISTS public.stock_return_seq START 1;
CREATE SEQUENCE IF NOT EXISTS public.inventory_count_seq START 1;
CREATE SEQUENCE IF NOT EXISTS public.stock_adjustment_seq START 1;
CREATE SEQUENCE IF NOT EXISTS public.asset_seq START 1;
CREATE SEQUENCE IF NOT EXISTS public.asset_movement_seq START 1;
CREATE SEQUENCE IF NOT EXISTS public.asset_maintenance_seq START 1;

CREATE OR REPLACE FUNCTION public.generate_issue_request_number()
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN 'REQ-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.issue_request_seq')::text, 5, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_issue_number()
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN 'ISS-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_issue_seq')::text, 5, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_return_number()
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN 'RET-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_return_seq')::text, 5, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_count_number()
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN 'CNT-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.inventory_count_seq')::text, 5, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_adjustment_number()
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN 'ADJ-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_adjustment_seq')::text, 5, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_asset_code()
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN 'AST-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.asset_seq')::text, 5, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_asset_movement_number()
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN 'AMV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.asset_movement_seq')::text, 6, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_maintenance_number()
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN 'MNT-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.asset_maintenance_seq')::text, 5, '0');
END;
$$;

-- Enhance Phase 1 approve_stock_receipt to also write to unified approval_history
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

  IF p_decision = 'rejected' AND COALESCE(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Rejection reason is required';
  END IF;

  SELECT * INTO v_receipt FROM public.stock_receipts WHERE id = p_receipt_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock receipt not found';
  END IF;

  IF v_receipt.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'Receipt % cannot be reviewed from status %', v_receipt.receipt_number, v_receipt.status;
  END IF;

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

  INSERT INTO public.approval_history (
    document_type, document_id, document_number, decision, reason, decided_by, decided_by_name
  ) VALUES (
    'stock_receipt', v_receipt.id, v_receipt.receipt_number, p_decision, COALESCE(p_reason, ''), v_uid, v_name
  );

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

-- Keep physical balance_before/after consistent with (available_quantity + reserved_quantity)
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
  v_phys_before NUMERIC(14, 3);
  v_phys_after NUMERIC(14, 3);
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

    INSERT INTO public.inventory_batches (
      warehouse_id, item_id, storage_location_id, batch_number, expiry_date, serial_number,
      available_quantity, quarantined_quantity, last_movement_at
    ) VALUES (
      v_receipt.warehouse_id, v_line.item_id, v_line.storage_location_id,
      COALESCE(trim(v_line.batch_number), ''), v_line.expiry_date, COALESCE(trim(v_line.serial_number), ''),
      v_base_accepted, v_base_rejected, NOW()
    )
    ON CONFLICT (warehouse_id, item_id, location_key, batch_number, serial_number)
    DO UPDATE SET
      available_quantity = public.inventory_batches.available_quantity + EXCLUDED.available_quantity,
      quarantined_quantity = public.inventory_batches.quarantined_quantity + EXCLUDED.quarantined_quantity,
      expiry_date = COALESCE(EXCLUDED.expiry_date, public.inventory_batches.expiry_date),
      last_movement_at = NOW()
    RETURNING id INTO v_batch_id;

    IF v_base_accepted > 0 THEN
      INSERT INTO public.inventory_balances (warehouse_id, item_id, available_quantity, reserved_quantity)
      VALUES (v_receipt.warehouse_id, v_line.item_id, 0, 0)
      ON CONFLICT (warehouse_id, item_id) DO NOTHING;

      SELECT (available_quantity + reserved_quantity) INTO v_phys_before
      FROM public.inventory_balances
      WHERE warehouse_id = v_receipt.warehouse_id AND item_id = v_line.item_id
      FOR UPDATE;

      v_phys_after := v_phys_before + v_base_accepted;

      UPDATE public.inventory_balances
      SET available_quantity = available_quantity + v_base_accepted, updated_at = NOW()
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
        'receiving', v_base_accepted, v_phys_before, v_phys_after,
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

-- 1. Approve or Reject Issue Request (FEFO Atomic Reservation on Approval)
CREATE OR REPLACE FUNCTION public.approve_issue_request(
  p_request_id UUID,
  p_decision TEXT,
  p_reason TEXT DEFAULT '',
  p_approved_lines JSONB DEFAULT NULL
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
  v_req public.issue_requests%ROWTYPE;
  v_line RECORD;
  v_item public.items%ROWTYPE;
  v_override_qty NUMERIC(14, 3);
  v_app_qty NUMERIC(14, 3);
  v_base_qty NUMERIC(14, 3);
  v_avail NUMERIC(14, 3);
  v_non_exp_avail NUMERIC(14, 3);
  v_remaining NUMERIC(14, 3);
  v_batch RECORD;
  v_alloc NUMERIC(14, 3);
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
    RAISE EXCEPTION 'Unauthorized: only Approver, Warehouse Manager, or Super Admin can approve issue requests';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid decision: must be approved or rejected';
  END IF;

  IF p_decision = 'rejected' AND COALESCE(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Rejection reason is required';
  END IF;

  SELECT * INTO v_req FROM public.issue_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Issue request not found';
  END IF;

  IF v_req.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'Issue request % cannot be reviewed from status %', v_req.request_number, v_req.status;
  END IF;

  IF v_req.created_by = v_uid OR v_req.requested_by = v_uid THEN
    RAISE EXCEPTION 'Self-approval forbidden: you cannot approve your own issue request (%)', v_req.request_number;
  END IF;

  IF p_decision = 'rejected' THEN
    UPDATE public.issue_requests
    SET status = 'rejected', rejection_reason = COALESCE(p_reason, ''), updated_at = NOW()
    WHERE id = p_request_id;

    INSERT INTO public.approval_history (
      document_type, document_id, document_number, decision, reason, decided_by, decided_by_name
    ) VALUES (
      'issue_request', v_req.id, v_req.request_number, 'rejected', COALESCE(p_reason, ''), v_uid, v_name
    );

    INSERT INTO public.audit_logs (
      user_id, user_email, user_name, action, document_type, document_id, document_number,
      old_values, new_values, details
    ) VALUES (
      v_uid, v_email, v_name, 'REJECT_ISSUE_REQUEST', 'issue_request', v_req.id, v_req.request_number,
      jsonb_build_object('status', v_req.status),
      jsonb_build_object('status', 'rejected', 'rejection_reason', p_reason),
      'Issue request rejected: ' || COALESCE(p_reason, '')
    );

    RETURN jsonb_build_object('success', true, 'status', 'rejected', 'request_number', v_req.request_number);
  END IF;

  -- Decision = 'approved': reserve stock atomically in FEFO order across non-expired batches
  FOR v_line IN
    SELECT * FROM public.issue_request_items WHERE request_id = p_request_id ORDER BY created_at ASC FOR UPDATE
  LOOP
    SELECT * INTO v_item FROM public.items WHERE id = v_line.item_id;
    v_app_qty := v_line.requested_quantity;

    IF p_approved_lines IS NOT NULL AND (p_approved_lines ? v_line.id::text) THEN
      v_override_qty := (p_approved_lines ->> v_line.id::text)::NUMERIC;
      IF v_override_qty <= 0 OR v_override_qty > v_line.requested_quantity THEN
        RAISE EXCEPTION 'Approved quantity (%) for % must be between 0 and requested (%)',
          v_override_qty, v_item.item_code, v_line.requested_quantity;
      END IF;
      v_app_qty := v_override_qty;
    END IF;

    v_base_qty := ROUND(v_app_qty * v_line.conversion_factor, 3);

    SELECT available_quantity INTO v_avail
    FROM public.inventory_balances
    WHERE warehouse_id = v_req.warehouse_id AND item_id = v_line.item_id
    FOR UPDATE;

    IF v_avail IS NULL OR v_avail < v_base_qty THEN
      RAISE EXCEPTION 'Insufficient available stock to reserve % (%) for item %: available %, required %',
        v_app_qty, v_line.unit, v_item.item_code, COALESCE(v_avail, 0), v_base_qty;
    END IF;

    -- Verify sufficient NON-EXPIRED unreserved batch stock exists
    SELECT COALESCE(SUM(available_quantity), 0) INTO v_non_exp_avail
    FROM public.inventory_batches
    WHERE warehouse_id = v_req.warehouse_id
      AND item_id = v_line.item_id
      AND available_quantity > 0
      AND (expiry_date IS NULL OR expiry_date > CURRENT_DATE);

    IF v_non_exp_avail < v_base_qty THEN
      RAISE EXCEPTION 'Insufficient non-expired stock for item %: non-expired available %, required %',
        v_item.item_code, v_non_exp_avail, v_base_qty;
    END IF;

    v_remaining := v_base_qty;
    FOR v_batch IN
      SELECT * FROM public.inventory_batches
      WHERE warehouse_id = v_req.warehouse_id
        AND item_id = v_line.item_id
        AND available_quantity > 0
        AND (expiry_date IS NULL OR expiry_date > CURRENT_DATE)
      ORDER BY expiry_date ASC NULLS LAST, created_at ASC
      FOR UPDATE
    LOOP
      EXIT WHEN v_remaining <= 0;
      v_alloc := LEAST(v_batch.available_quantity, v_remaining);

      UPDATE public.inventory_batches
      SET
        available_quantity = available_quantity - v_alloc,
        reserved_quantity = reserved_quantity + v_alloc,
        last_movement_at = NOW()
      WHERE id = v_batch.id;

      INSERT INTO public.stock_reservations (
        request_id, request_item_id, warehouse_id, item_id, batch_id, reserved_quantity, status
      ) VALUES (
        v_req.id, v_line.id, v_req.warehouse_id, v_line.item_id, v_batch.id, v_alloc, 'active'
      );

      v_remaining := v_remaining - v_alloc;
    END LOOP;

    IF v_remaining > 0 THEN
      RAISE EXCEPTION 'Unable to allocate full reservation for item %', v_item.item_code;
    END IF;

    UPDATE public.inventory_balances
    SET
      available_quantity = available_quantity - v_base_qty,
      reserved_quantity = reserved_quantity + v_base_qty,
      updated_at = NOW()
    WHERE warehouse_id = v_req.warehouse_id AND item_id = v_line.item_id;

    UPDATE public.issue_request_items
    SET approved_quantity = v_app_qty
    WHERE id = v_line.id;
  END LOOP;

  UPDATE public.issue_requests
  SET
    status = 'approved',
    approved_by = v_uid,
    approved_at = NOW(),
    rejection_reason = '',
    updated_at = NOW()
  WHERE id = p_request_id;

  INSERT INTO public.approval_history (
    document_type, document_id, document_number, decision, reason, decided_by, decided_by_name
  ) VALUES (
    'issue_request', v_req.id, v_req.request_number, 'approved', COALESCE(p_reason, ''), v_uid, v_name
  );

  INSERT INTO public.audit_logs (
    user_id, user_email, user_name, action, document_type, document_id, document_number,
    old_values, new_values, details
  ) VALUES (
    v_uid, v_email, v_name, 'APPROVE_ISSUE_REQUEST', 'issue_request', v_req.id, v_req.request_number,
    jsonb_build_object('status', v_req.status),
    jsonb_build_object('status', 'approved'),
    'Issue request approved and quantities reserved'
  );

  RETURN jsonb_build_object('success', true, 'status', 'approved', 'request_number', v_req.request_number);
END;
$$;

-- 2. Cancel Issue Request (safely releases unissued reservations back to available stock)
CREATE OR REPLACE FUNCTION public.cancel_issue_request(
  p_request_id UUID,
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
  v_req public.issue_requests%ROWTYPE;
  v_res RECORD;
  v_unissued NUMERIC(14, 3);
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT role, email, COALESCE(NULLIF(full_name_en, ''), full_name_ar, email)
  INTO v_role, v_email, v_name
  FROM public.user_profiles
  WHERE id = v_uid AND is_active = true;

  SELECT * INTO v_req FROM public.issue_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Issue request not found';
  END IF;

  IF v_req.status IN ('fully_issued', 'cancelled', 'rejected') THEN
    RAISE EXCEPTION 'Cannot cancel issue request in status %', v_req.status;
  END IF;

  IF v_req.status IN ('approved', 'partially_issued')
     AND v_role NOT IN ('super_admin', 'warehouse_manager', 'approver') THEN
    RAISE EXCEPTION 'Only Warehouse Manager, Approver, or Super Admin can cancel an approved/reserved request';
  END IF;

  IF v_req.status IN ('draft', 'pending_approval')
     AND v_role = 'department_user'
     AND v_req.created_by <> v_uid THEN
    RAISE EXCEPTION 'Unauthorized to cancel another user draft request';
  END IF;

  -- Release any unissued reservations
  FOR v_res IN
    SELECT * FROM public.stock_reservations
    WHERE request_id = p_request_id AND status IN ('active', 'partially_fulfilled')
    FOR UPDATE
  LOOP
    v_unissued := GREATEST(0, v_res.reserved_quantity - v_res.issued_quantity - v_res.released_quantity);
    IF v_unissued > 0 THEN
      UPDATE public.inventory_batches
      SET
        reserved_quantity = GREATEST(0, reserved_quantity - v_unissued),
        available_quantity = available_quantity + v_unissued,
        last_movement_at = NOW()
      WHERE id = v_res.batch_id;

      UPDATE public.inventory_balances
      SET
        reserved_quantity = GREATEST(0, reserved_quantity - v_unissued),
        available_quantity = available_quantity + v_unissued,
        updated_at = NOW()
      WHERE warehouse_id = v_res.warehouse_id AND item_id = v_res.item_id;

      UPDATE public.stock_reservations
      SET
        released_quantity = released_quantity + v_unissued,
        status = 'released',
        updated_at = NOW()
      WHERE id = v_res.id;
    ELSE
      UPDATE public.stock_reservations SET status = 'fulfilled', updated_at = NOW() WHERE id = v_res.id;
    END IF;
  END LOOP;

  UPDATE public.issue_requests
  SET status = 'cancelled', rejection_reason = COALESCE(p_reason, ''), updated_at = NOW()
  WHERE id = p_request_id;

  INSERT INTO public.approval_history (
    document_type, document_id, document_number, decision, reason, decided_by, decided_by_name
  ) VALUES (
    'issue_request', v_req.id, v_req.request_number, 'cancelled', COALESCE(p_reason, ''), v_uid, v_name
  );

  INSERT INTO public.audit_logs (
    user_id, user_email, user_name, action, document_type, document_id, document_number,
    old_values, new_values, details
  ) VALUES (
    v_uid, v_email, v_name, 'CANCEL_ISSUE_REQUEST', 'issue_request', v_req.id, v_req.request_number,
    jsonb_build_object('status', v_req.status),
    jsonb_build_object('status', 'cancelled', 'reason', p_reason),
    'Issue request cancelled and remaining reservations released'
  );

  RETURN jsonb_build_object('success', true, 'request_number', v_req.request_number);
END;
$$;

-- 3. Post Stock Issue (Supports Request-Based & Direct Issuing, Partial Issuing, FEFO, No Negative/Expired/Quarantined)
CREATE OR REPLACE FUNCTION public.post_stock_issue(p_issue_id UUID)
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
  v_issue public.stock_issues%ROWTYPE;
  v_req public.issue_requests%ROWTYPE;
  v_line RECORD;
  v_item public.items%ROWTYPE;
  v_req_item public.issue_request_items%ROWTYPE;
  v_batch public.inventory_batches%ROWTYPE;
  v_res RECORD;
  v_base_qty NUMERIC(14, 3);
  v_remaining NUMERIC(14, 3);
  v_take NUMERIC(14, 3);
  v_phys_before NUMERIC(14, 3);
  v_phys_after NUMERIC(14, 3);
  v_bal_avail NUMERIC(14, 3);
  v_bal_res NUMERIC(14, 3);
  v_non_exp_avail NUMERIC(14, 3);
  v_res_avail_on_batch NUMERIC(14, 3);
  v_swap_needed NUMERIC(14, 3);
  v_rel NUMERIC(14, 3);
  v_mov_num TEXT;
  v_idem_key TEXT;
  v_lines_count INT := 0;
  v_all_issued BOOLEAN;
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
    RAISE EXCEPTION 'Unauthorized: role % cannot post stock issues', COALESCE(v_role, 'none');
  END IF;

  SELECT * INTO v_issue FROM public.stock_issues WHERE id = p_issue_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock issue document not found';
  END IF;

  IF v_issue.status = 'posted' THEN
    RAISE EXCEPTION 'Duplicate posting blocked: issue % is already posted', v_issue.issue_number;
  END IF;

  IF v_issue.status <> 'draft' THEN
    RAISE EXCEPTION 'Issue % cannot be posted from status %', v_issue.issue_number, v_issue.status;
  END IF;

  IF v_issue.issue_type = 'request_based' THEN
    IF v_issue.issue_request_id IS NULL THEN
      RAISE EXCEPTION 'Request-based issue must link to an approved issue request';
    END IF;
    SELECT * INTO v_req FROM public.issue_requests WHERE id = v_issue.issue_request_id FOR UPDATE;
    IF NOT FOUND OR v_req.status NOT IN ('approved', 'partially_issued') THEN
      RAISE EXCEPTION 'Linked issue request is not in approved or partially_issued status';
    END IF;
  END IF;

  FOR v_line IN
    SELECT * FROM public.stock_issue_items WHERE issue_id = p_issue_id ORDER BY created_at ASC
  LOOP
    v_lines_count := v_lines_count + 1;
    SELECT * INTO v_item FROM public.items WHERE id = v_line.item_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Item not found';
    END IF;

    v_base_qty := ROUND(v_line.issued_quantity * v_line.conversion_factor, 3);
    IF v_base_qty <= 0 THEN
      RAISE EXCEPTION 'Issued quantity must be positive for %', v_item.item_code;
    END IF;

    SELECT available_quantity, reserved_quantity INTO v_bal_avail, v_bal_res
    FROM public.inventory_balances
    WHERE warehouse_id = v_issue.warehouse_id AND item_id = v_line.item_id
    FOR UPDATE;

    IF v_bal_avail IS NULL THEN
      RAISE EXCEPTION 'No inventory balance found for item % in warehouse', v_item.item_code;
    END IF;

    IF v_issue.issue_type = 'request_based' THEN
      SELECT * INTO v_req_item FROM public.issue_request_items
      WHERE id = v_line.request_item_id AND request_id = v_issue.issue_request_id FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Matching issue request line not found for %', v_item.item_code;
      END IF;

      IF (v_req_item.issued_quantity + v_line.issued_quantity) > v_req_item.approved_quantity + 0.0001 THEN
        RAISE EXCEPTION 'Cannot issue more than approved remaining quantity for % (approved: %, already issued: %, attempted: %)',
          v_item.item_code, v_req_item.approved_quantity, v_req_item.issued_quantity, v_line.issued_quantity;
      END IF;

      IF v_bal_res < v_base_qty THEN
        RAISE EXCEPTION 'Insufficient reserved balance for item % (reserved: %, attempted: %)',
          v_item.item_code, v_bal_res, v_base_qty;
      END IF;

      v_remaining := v_base_qty;

      IF v_line.batch_id IS NOT NULL THEN
        -- Specific non-expired batch chosen by storekeeper
        SELECT * INTO v_batch FROM public.inventory_batches WHERE id = v_line.batch_id FOR UPDATE;
        IF NOT FOUND OR v_batch.item_id <> v_line.item_id OR v_batch.warehouse_id <> v_issue.warehouse_id THEN
          RAISE EXCEPTION 'Invalid batch selected for item %', v_item.item_code;
        END IF;
        IF v_batch.expiry_date IS NOT NULL AND v_batch.expiry_date <= CURRENT_DATE THEN
          RAISE EXCEPTION 'Cannot issue expired batch % (expiry: %) for item %', v_batch.batch_number, v_batch.expiry_date, v_item.item_code;
        END IF;

        -- Consume from this request's reservation on this batch first
        SELECT COALESCE(SUM(reserved_quantity - issued_quantity - released_quantity), 0)
        INTO v_res_avail_on_batch
        FROM public.stock_reservations
        WHERE request_item_id = v_req_item.id AND batch_id = v_batch.id AND status IN ('active', 'partially_fulfilled');

        IF (v_res_avail_on_batch + v_batch.available_quantity) < v_base_qty THEN
          RAISE EXCEPTION 'Selected batch % does not have sufficient issuable quantity for item %', v_batch.batch_number, v_item.item_code;
        END IF;

        -- Consume reservations on this batch
        FOR v_res IN
          SELECT * FROM public.stock_reservations
          WHERE request_item_id = v_req_item.id AND batch_id = v_batch.id AND status IN ('active', 'partially_fulfilled')
          ORDER BY created_at ASC FOR UPDATE
        LOOP
          EXIT WHEN v_remaining <= 0;
          v_take := LEAST(v_remaining, v_res.reserved_quantity - v_res.issued_quantity - v_res.released_quantity);
          IF v_take > 0 THEN
            UPDATE public.inventory_batches SET reserved_quantity = reserved_quantity - v_take, last_movement_at = NOW() WHERE id = v_batch.id;
            UPDATE public.stock_reservations
            SET issued_quantity = issued_quantity + v_take,
                status = CASE WHEN (issued_quantity + v_take + released_quantity) >= reserved_quantity THEN 'fulfilled' ELSE 'partially_fulfilled' END,
                updated_at = NOW()
            WHERE id = v_res.id;
            v_remaining := v_remaining - v_take;
          END IF;
        END LOOP;

        -- If more needed from this batch, release equivalent reservation from other batches and deduct from this batch's available
        IF v_remaining > 0 THEN
          v_swap_needed := v_remaining;
          FOR v_res IN
            SELECT * FROM public.stock_reservations
            WHERE request_item_id = v_req_item.id AND status IN ('active', 'partially_fulfilled')
            ORDER BY created_at ASC FOR UPDATE
          LOOP
            EXIT WHEN v_swap_needed <= 0;
            v_rel := LEAST(v_swap_needed, v_res.reserved_quantity - v_res.issued_quantity - v_res.released_quantity);
            IF v_rel > 0 THEN
              UPDATE public.inventory_batches
              SET reserved_quantity = reserved_quantity - v_rel, available_quantity = available_quantity + v_rel, last_movement_at = NOW()
              WHERE id = v_res.batch_id;

              UPDATE public.stock_reservations
              SET issued_quantity = issued_quantity + v_rel,
                  status = CASE WHEN (issued_quantity + v_rel + released_quantity) >= reserved_quantity THEN 'fulfilled' ELSE 'partially_fulfilled' END,
                  updated_at = NOW()
              WHERE id = v_res.id;
              v_swap_needed := v_swap_needed - v_rel;
            END IF;
          END LOOP;

          UPDATE public.inventory_batches
          SET available_quantity = available_quantity - v_remaining, last_movement_at = NOW()
          WHERE id = v_batch.id;
        END IF;

        v_phys_before := v_bal_avail + v_bal_res;
        v_phys_after := v_phys_before - v_base_qty;

        UPDATE public.inventory_balances
        SET reserved_quantity = reserved_quantity - v_base_qty, updated_at = NOW()
        WHERE warehouse_id = v_issue.warehouse_id AND item_id = v_line.item_id;

        v_idem_key := 'ISS-' || p_issue_id::text || '-' || v_line.id::text || '-' || v_batch.id::text;
        v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

        INSERT INTO public.stock_movements (
          movement_number, warehouse_id, item_id, batch_id, storage_location_id, department_id,
          movement_type, quantity_change, balance_before, balance_after,
          unit, batch_number, expiry_date, serial_number,
          reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
        ) VALUES (
          v_mov_num, v_issue.warehouse_id, v_line.item_id, v_batch.id, v_batch.storage_location_id, v_issue.department_id,
          'issue', -v_base_qty, v_phys_before, v_phys_after,
          v_item.unit_of_measure, v_batch.batch_number, v_batch.expiry_date, v_batch.serial_number,
          'stock_issue', v_issue.id, v_issue.issue_number, v_idem_key, COALESCE(v_issue.notes, ''), v_uid
        );
      ELSE
        -- Auto-allocate from active reservations in FEFO order
        v_phys_before := v_bal_avail + v_bal_res;
        FOR v_res IN
          SELECT r.*, b.expiry_date, b.batch_number, b.serial_number, b.storage_location_id
          FROM public.stock_reservations r
          JOIN public.inventory_batches b ON b.id = r.batch_id
          WHERE r.request_item_id = v_req_item.id AND r.status IN ('active', 'partially_fulfilled')
          ORDER BY b.expiry_date ASC NULLS LAST, r.created_at ASC
          FOR UPDATE OF r, b
        LOOP
          EXIT WHEN v_remaining <= 0;
          IF v_res.expiry_date IS NOT NULL AND v_res.expiry_date <= CURRENT_DATE THEN
            RAISE EXCEPTION 'Reserved batch % has expired (%) and cannot be issued', v_res.batch_number, v_res.expiry_date;
          END IF;

          v_take := LEAST(v_remaining, v_res.reserved_quantity - v_res.issued_quantity - v_res.released_quantity);
          IF v_take > 0 THEN
            UPDATE public.inventory_batches SET reserved_quantity = reserved_quantity - v_take, last_movement_at = NOW() WHERE id = v_res.batch_id;
            UPDATE public.stock_reservations
            SET issued_quantity = issued_quantity + v_take,
                status = CASE WHEN (issued_quantity + v_take + released_quantity) >= reserved_quantity THEN 'fulfilled' ELSE 'partially_fulfilled' END,
                updated_at = NOW()
            WHERE id = v_res.id;

            v_phys_after := v_phys_before - v_take;
            v_idem_key := 'ISS-' || p_issue_id::text || '-' || v_line.id::text || '-' || v_res.id::text;
            v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

            INSERT INTO public.stock_movements (
              movement_number, warehouse_id, item_id, batch_id, storage_location_id, department_id,
              movement_type, quantity_change, balance_before, balance_after,
              unit, batch_number, expiry_date, serial_number,
              reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
            ) VALUES (
              v_mov_num, v_issue.warehouse_id, v_line.item_id, v_res.batch_id, v_res.storage_location_id, v_issue.department_id,
              'issue', -v_take, v_phys_before, v_phys_after,
              v_item.unit_of_measure, v_res.batch_number, v_res.expiry_date, v_res.serial_number,
              'stock_issue', v_issue.id, v_issue.issue_number, v_idem_key, COALESCE(v_issue.notes, ''), v_uid
            );

            v_phys_before := v_phys_after;
            v_remaining := v_remaining - v_take;
          END IF;
        END LOOP;

        IF v_remaining > 0 THEN
          RAISE EXCEPTION 'Insufficient active reservations to issue % for %', v_base_qty, v_item.item_code;
        END IF;

        UPDATE public.inventory_balances
        SET reserved_quantity = reserved_quantity - v_base_qty, updated_at = NOW()
        WHERE warehouse_id = v_issue.warehouse_id AND item_id = v_line.item_id;
      END IF;

      UPDATE public.issue_request_items
      SET issued_quantity = issued_quantity + v_line.issued_quantity
      WHERE id = v_req_item.id;

    ELSE
      -- DIRECT ISSUE: Must NOT touch reserved_quantity, expired batches, or quarantined_quantity
      IF v_bal_avail < v_base_qty THEN
        RAISE EXCEPTION 'Insufficient unreserved available stock for item %: available %, requested % (reserved: %)',
          v_item.item_code, v_bal_avail, v_base_qty, v_bal_res;
      END IF;

      SELECT COALESCE(SUM(available_quantity), 0) INTO v_non_exp_avail
      FROM public.inventory_batches
      WHERE warehouse_id = v_issue.warehouse_id
        AND item_id = v_line.item_id
        AND available_quantity > 0
        AND (expiry_date IS NULL OR expiry_date > CURRENT_DATE);

      IF v_non_exp_avail < v_base_qty THEN
        RAISE EXCEPTION 'Insufficient non-expired available stock for direct issue of % (non-expired: %, requested: %)',
          v_item.item_code, v_non_exp_avail, v_base_qty;
      END IF;

      v_phys_before := v_bal_avail + v_bal_res;

      IF v_line.batch_id IS NOT NULL THEN
        SELECT * INTO v_batch FROM public.inventory_batches WHERE id = v_line.batch_id FOR UPDATE;
        IF NOT FOUND OR v_batch.item_id <> v_line.item_id OR v_batch.warehouse_id <> v_issue.warehouse_id THEN
          RAISE EXCEPTION 'Invalid batch selected for direct issue of %', v_item.item_code;
        END IF;
        IF v_batch.expiry_date IS NOT NULL AND v_batch.expiry_date <= CURRENT_DATE THEN
          RAISE EXCEPTION 'Cannot issue expired batch % (%)', v_batch.batch_number, v_batch.expiry_date;
        END IF;
        IF v_batch.available_quantity < v_base_qty THEN
          RAISE EXCEPTION 'Batch % has only % available (requested %)', v_batch.batch_number, v_batch.available_quantity, v_base_qty;
        END IF;

        UPDATE public.inventory_batches
        SET available_quantity = available_quantity - v_base_qty, last_movement_at = NOW()
        WHERE id = v_batch.id;

        v_phys_after := v_phys_before - v_base_qty;
        v_idem_key := 'DISS-' || p_issue_id::text || '-' || v_line.id::text;
        v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

        INSERT INTO public.stock_movements (
          movement_number, warehouse_id, item_id, batch_id, storage_location_id, department_id,
          movement_type, quantity_change, balance_before, balance_after,
          unit, batch_number, expiry_date, serial_number,
          reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
        ) VALUES (
          v_mov_num, v_issue.warehouse_id, v_line.item_id, v_batch.id, v_batch.storage_location_id, v_issue.department_id,
          'direct_issue', -v_base_qty, v_phys_before, v_phys_after,
          v_item.unit_of_measure, v_batch.batch_number, v_batch.expiry_date, v_batch.serial_number,
          'stock_issue', v_issue.id, v_issue.issue_number, v_idem_key, COALESCE(v_issue.notes, ''), v_uid
        );
      ELSE
        -- FEFO automatic batch deduction
        v_remaining := v_base_qty;
        FOR v_batch IN
          SELECT * FROM public.inventory_batches
          WHERE warehouse_id = v_issue.warehouse_id
            AND item_id = v_line.item_id
            AND available_quantity > 0
            AND (expiry_date IS NULL OR expiry_date > CURRENT_DATE)
          ORDER BY expiry_date ASC NULLS LAST, created_at ASC
          FOR UPDATE
        LOOP
          EXIT WHEN v_remaining <= 0;
          v_take := LEAST(v_remaining, v_batch.available_quantity);
          UPDATE public.inventory_batches
          SET available_quantity = available_quantity - v_take, last_movement_at = NOW()
          WHERE id = v_batch.id;

          v_phys_after := v_phys_before - v_take;
          v_idem_key := 'DISS-' || p_issue_id::text || '-' || v_line.id::text || '-' || v_batch.id::text;
          v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

          INSERT INTO public.stock_movements (
            movement_number, warehouse_id, item_id, batch_id, storage_location_id, department_id,
            movement_type, quantity_change, balance_before, balance_after,
            unit, batch_number, expiry_date, serial_number,
            reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
          ) VALUES (
            v_mov_num, v_issue.warehouse_id, v_line.item_id, v_batch.id, v_batch.storage_location_id, v_issue.department_id,
            'direct_issue', -v_take, v_phys_before, v_phys_after,
            v_item.unit_of_measure, v_batch.batch_number, v_batch.expiry_date, v_batch.serial_number,
            'stock_issue', v_issue.id, v_issue.issue_number, v_idem_key, COALESCE(v_issue.notes, ''), v_uid
          );

          v_phys_before := v_phys_after;
          v_remaining := v_remaining - v_take;
        END LOOP;
      END IF;

      UPDATE public.inventory_balances
      SET available_quantity = available_quantity - v_base_qty, updated_at = NOW()
      WHERE warehouse_id = v_issue.warehouse_id AND item_id = v_line.item_id;
    END IF;
  END LOOP;

  IF v_lines_count = 0 THEN
    RAISE EXCEPTION 'Cannot post empty stock issue %', v_issue.issue_number;
  END IF;

  IF v_issue.issue_type = 'request_based' THEN
    SELECT NOT EXISTS (
      SELECT 1 FROM public.issue_request_items
      WHERE request_id = v_issue.issue_request_id AND issued_quantity < approved_quantity - 0.0001
    ) INTO v_all_issued;

    UPDATE public.issue_requests
    SET status = CASE WHEN v_all_issued THEN 'fully_issued' ELSE 'partially_issued' END, updated_at = NOW()
    WHERE id = v_issue.issue_request_id;
  END IF;

  UPDATE public.stock_issues
  SET status = 'posted', posted_by = v_uid, posted_at = NOW(), updated_at = NOW()
  WHERE id = p_issue_id;

  INSERT INTO public.audit_logs (
    user_id, user_email, user_name, action, document_type, document_id, document_number,
    old_values, new_values, details
  ) VALUES (
    v_uid, v_email, v_name,
    CASE WHEN v_issue.issue_type = 'direct' THEN 'POST_DIRECT_ISSUE' ELSE 'POST_REQUEST_ISSUE' END,
    'stock_issue', v_issue.id, v_issue.issue_number,
    jsonb_build_object('status', 'draft'),
    jsonb_build_object('status', 'posted', 'lines_posted', v_lines_count, 'recipient', v_issue.recipient_name),
    'Stock issue posted and inventory deducted via FEFO'
  );

  RETURN jsonb_build_object('success', true, 'issue_number', v_issue.issue_number, 'lines_posted', v_lines_count);
END;
$$;

-- 4. Inspect Department Return (Only Accepted non-expired enters available stock; Quarantined goes to quarantine)
CREATE OR REPLACE FUNCTION public.inspect_stock_return(
  p_return_id UUID,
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
  v_ret public.stock_returns%ROWTYPE;
  v_line RECORD;
  v_item public.items%ROWTYPE;
  v_base_qty NUMERIC(14, 3);
  v_batch_id UUID;
  v_phys_before NUMERIC(14, 3);
  v_phys_after NUMERIC(14, 3);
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

  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'warehouse_manager', 'storekeeper', 'approver') THEN
    RAISE EXCEPTION 'Unauthorized to inspect stock returns';
  END IF;

  IF p_decision NOT IN ('accepted', 'quarantined', 'rejected', 'scrapped') THEN
    RAISE EXCEPTION 'Invalid return inspection decision';
  END IF;

  IF p_decision IN ('rejected', 'quarantined', 'scrapped') AND COALESCE(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Reason is required for quarantined, rejected, or scrapped returns';
  END IF;

  SELECT * INTO v_ret FROM public.stock_returns WHERE id = p_return_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Return document not found';
  END IF;

  IF v_ret.status <> 'pending_inspection' THEN
    RAISE EXCEPTION 'Return % already inspected (status: %)', v_ret.return_number, v_ret.status;
  END IF;

  FOR v_line IN
    SELECT * FROM public.stock_return_items WHERE return_id = p_return_id ORDER BY created_at ASC
  LOOP
    SELECT * INTO v_item FROM public.items WHERE id = v_line.item_id;
    v_base_qty := ROUND(v_line.quantity * v_line.conversion_factor, 3);

    IF p_decision = 'accepted' THEN
      IF v_line.expiry_date IS NOT NULL AND v_line.expiry_date <= CURRENT_DATE THEN
        RAISE EXCEPTION 'Expired returned item % (expiry: %) cannot be accepted into available stock', v_item.item_code, v_line.expiry_date;
      END IF;

      INSERT INTO public.inventory_batches (
        warehouse_id, item_id, storage_location_id, batch_number, expiry_date, serial_number,
        available_quantity, last_movement_at
      ) VALUES (
        v_ret.warehouse_id, v_line.item_id, v_line.storage_location_id,
        COALESCE(trim(v_line.batch_number), ''), v_line.expiry_date, '',
        v_base_qty, NOW()
      )
      ON CONFLICT (warehouse_id, item_id, location_key, batch_number, serial_number)
      DO UPDATE SET
        available_quantity = public.inventory_batches.available_quantity + EXCLUDED.available_quantity,
        expiry_date = COALESCE(EXCLUDED.expiry_date, public.inventory_batches.expiry_date),
        last_movement_at = NOW()
      RETURNING id INTO v_batch_id;

      INSERT INTO public.inventory_balances (warehouse_id, item_id, available_quantity, reserved_quantity)
      VALUES (v_ret.warehouse_id, v_line.item_id, 0, 0)
      ON CONFLICT (warehouse_id, item_id) DO NOTHING;

      SELECT (available_quantity + reserved_quantity) INTO v_phys_before
      FROM public.inventory_balances
      WHERE warehouse_id = v_ret.warehouse_id AND item_id = v_line.item_id
      FOR UPDATE;

      v_phys_after := v_phys_before + v_base_qty;

      UPDATE public.inventory_balances
      SET available_quantity = available_quantity + v_base_qty, updated_at = NOW()
      WHERE warehouse_id = v_ret.warehouse_id AND item_id = v_line.item_id;

      v_idem_key := 'RET-' || p_return_id::text || '-' || v_line.id::text;
      v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

      INSERT INTO public.stock_movements (
        movement_number, warehouse_id, item_id, batch_id, storage_location_id, department_id,
        movement_type, quantity_change, balance_before, balance_after,
        unit, batch_number, expiry_date, serial_number,
        reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
      ) VALUES (
        v_mov_num, v_ret.warehouse_id, v_line.item_id, v_batch_id, v_line.storage_location_id, v_ret.department_id,
        'return_in', v_base_qty, v_phys_before, v_phys_after,
        v_item.unit_of_measure, COALESCE(trim(v_line.batch_number), ''), v_line.expiry_date, '',
        'stock_return', v_ret.id, v_ret.return_number, v_idem_key, COALESCE(v_ret.return_reason, ''), v_uid
      );

    ELSIF p_decision = 'quarantined' THEN
      -- Isolated in quarantined_quantity; NEVER increases available_quantity
      INSERT INTO public.inventory_batches (
        warehouse_id, item_id, storage_location_id, batch_number, expiry_date, serial_number,
        available_quantity, quarantined_quantity, last_movement_at
      ) VALUES (
        v_ret.warehouse_id, v_line.item_id, v_line.storage_location_id,
        COALESCE(trim(v_line.batch_number), ''), v_line.expiry_date, '',
        0, v_base_qty, NOW()
      )
      ON CONFLICT (warehouse_id, item_id, location_key, batch_number, serial_number)
      DO UPDATE SET
        quarantined_quantity = public.inventory_batches.quarantined_quantity + EXCLUDED.quarantined_quantity,
        last_movement_at = NOW();
    END IF;

    UPDATE public.stock_return_items
    SET
      inspection_result = p_decision,
      rejection_reason = CASE WHEN p_decision <> 'accepted' THEN COALESCE(p_reason, '') ELSE '' END
    WHERE id = v_line.id;
  END LOOP;

  UPDATE public.stock_returns
  SET
    status = p_decision,
    inspected_by = v_uid,
    inspected_at = NOW(),
    rejection_reason = CASE WHEN p_decision <> 'accepted' THEN COALESCE(p_reason, '') ELSE '' END,
    updated_at = NOW()
  WHERE id = p_return_id;

  INSERT INTO public.audit_logs (
    user_id, user_email, user_name, action, document_type, document_id, document_number,
    old_values, new_values, details
  ) VALUES (
    v_uid, v_email, v_name,
    'INSPECT_RETURN', 'stock_return', v_ret.id, v_ret.return_number,
    jsonb_build_object('status', 'pending_inspection'),
    jsonb_build_object('status', p_decision, 'reason', p_reason),
    'Department stock return inspected: ' || p_decision
  );

  RETURN jsonb_build_object('success', true, 'status', p_decision, 'return_number', v_ret.return_number);
END;
$$;

-- 5. Approve or Reject Physical Inventory Count (Never edits stock directly; generates pending Stock Adjustments for variances)
CREATE OR REPLACE FUNCTION public.approve_inventory_count(
  p_count_id UUID,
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
  v_cnt public.inventory_counts%ROWTYPE;
  v_line RECORD;
  v_adj_num TEXT;
  v_created_adjustments INT := 0;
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
    RAISE EXCEPTION 'Unauthorized: only Approver, Warehouse Manager, or Super Admin can approve inventory counts';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid decision';
  END IF;

  IF p_decision = 'rejected' AND COALESCE(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Rejection reason is required';
  END IF;

  SELECT * INTO v_cnt FROM public.inventory_counts WHERE id = p_count_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory count session not found';
  END IF;

  IF v_cnt.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'Inventory count % must be pending_approval (current: %)', v_cnt.count_number, v_cnt.status;
  END IF;

  IF v_cnt.created_by = v_uid OR v_cnt.counted_by = v_uid THEN
    RAISE EXCEPTION 'Self-approval forbidden: you cannot approve your own inventory count (%)', v_cnt.count_number;
  END IF;

  IF p_decision = 'rejected' THEN
    UPDATE public.inventory_counts
    SET status = 'rejected', reviewed_by = v_uid, rejection_reason = COALESCE(p_reason, ''), updated_at = NOW()
    WHERE id = p_count_id;

    INSERT INTO public.approval_history (
      document_type, document_id, document_number, decision, reason, decided_by, decided_by_name
    ) VALUES (
      'inventory_count', v_cnt.id, v_cnt.count_number, 'rejected', COALESCE(p_reason, ''), v_uid, v_name
    );

    INSERT INTO public.audit_logs (
      user_id, user_email, user_name, action, document_type, document_id, document_number,
      old_values, new_values, details
    ) VALUES (
      v_uid, v_email, v_name, 'REJECT_INVENTORY_COUNT', 'inventory_count', v_cnt.id, v_cnt.count_number,
      jsonb_build_object('status', v_cnt.status),
      jsonb_build_object('status', 'rejected', 'rejection_reason', p_reason),
      'Inventory count rejected: ' || COALESCE(p_reason, '')
    );

    RETURN jsonb_build_object('success', true, 'status', 'rejected', 'adjustments_created', 0);
  END IF;

  -- Generate Stock Adjustments for every non-zero variance (requires adjustment approval to post)
  FOR v_line IN
    SELECT * FROM public.inventory_count_items
    WHERE count_id = p_count_id AND actual_quantity IS NOT NULL AND variance_quantity <> 0
  LOOP
    v_adj_num := public.generate_adjustment_number();
    INSERT INTO public.stock_adjustments (
      adjustment_number, adjustment_date, warehouse_id, item_id, batch_id, storage_location_id,
      batch_number, expiry_date, adjustment_type, quantity_change, reason, supporting_document,
      inventory_count_id, status, created_by
    ) VALUES (
      v_adj_num, CURRENT_DATE, v_cnt.warehouse_id, v_line.item_id, v_line.batch_id, v_line.storage_location_id,
      v_line.batch_number, v_line.expiry_date, 'count_variance', v_line.variance_quantity,
      'Variance from physical count ' || v_cnt.count_number, v_cnt.count_number,
      v_cnt.id, 'pending_approval', v_cnt.counted_by
    );
    v_created_adjustments := v_created_adjustments + 1;
  END LOOP;

  UPDATE public.inventory_counts
  SET status = 'approved', reviewed_by = v_uid, approved_by = v_uid, approved_at = NOW(), updated_at = NOW()
  WHERE id = p_count_id;

  INSERT INTO public.approval_history (
    document_type, document_id, document_number, decision, reason, decided_by, decided_by_name
  ) VALUES (
    'inventory_count', v_cnt.id, v_cnt.count_number, 'approved', COALESCE(p_reason, ''), v_uid, v_name
  );

  INSERT INTO public.audit_logs (
    user_id, user_email, user_name, action, document_type, document_id, document_number,
    old_values, new_values, details
  ) VALUES (
    v_uid, v_email, v_name, 'APPROVE_INVENTORY_COUNT', 'inventory_count', v_cnt.id, v_cnt.count_number,
    jsonb_build_object('status', 'pending_approval'),
    jsonb_build_object('status', 'approved', 'adjustments_created', v_created_adjustments),
    'Inventory count approved and variance adjustments generated'
  );

  RETURN jsonb_build_object('success', true, 'status', 'approved', 'adjustments_created', v_created_adjustments);
END;
$$;

-- 6. Approve & Post (or Reject) Stock Adjustment (never posts without approval; blocks self-approval & negative stock)
CREATE OR REPLACE FUNCTION public.approve_and_post_stock_adjustment(
  p_adjustment_id UUID,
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
  v_adj public.stock_adjustments%ROWTYPE;
  v_item public.items%ROWTYPE;
  v_batch public.inventory_batches%ROWTYPE;
  v_batch_id UUID;
  v_bal_avail NUMERIC(14, 3);
  v_bal_res NUMERIC(14, 3);
  v_phys_before NUMERIC(14, 3);
  v_phys_after NUMERIC(14, 3);
  v_remaining NUMERIC(14, 3);
  v_take NUMERIC(14, 3);
  v_mov_type TEXT;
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

  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'warehouse_manager', 'approver') THEN
    RAISE EXCEPTION 'Unauthorized: only Approver, Warehouse Manager, or Super Admin can approve adjustments';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid decision';
  END IF;

  IF p_decision = 'rejected' AND COALESCE(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Rejection reason is required';
  END IF;

  SELECT * INTO v_adj FROM public.stock_adjustments WHERE id = p_adjustment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock adjustment not found';
  END IF;

  IF v_adj.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'Adjustment % cannot be reviewed from status %', v_adj.adjustment_number, v_adj.status;
  END IF;

  IF v_adj.created_by = v_uid THEN
    RAISE EXCEPTION 'Self-approval forbidden: you cannot approve your own adjustment (%)', v_adj.adjustment_number;
  END IF;

  IF p_decision = 'rejected' THEN
    UPDATE public.stock_adjustments
    SET status = 'rejected', rejection_reason = COALESCE(p_reason, ''), updated_at = NOW()
    WHERE id = p_adjustment_id;

    INSERT INTO public.approval_history (
      document_type, document_id, document_number, decision, reason, decided_by, decided_by_name
    ) VALUES (
      'stock_adjustment', v_adj.id, v_adj.adjustment_number, 'rejected', COALESCE(p_reason, ''), v_uid, v_name
    );

    INSERT INTO public.audit_logs (
      user_id, user_email, user_name, action, document_type, document_id, document_number,
      old_values, new_values, details
    ) VALUES (
      v_uid, v_email, v_name, 'REJECT_ADJUSTMENT', 'stock_adjustment', v_adj.id, v_adj.adjustment_number,
      jsonb_build_object('status', v_adj.status),
      jsonb_build_object('status', 'rejected', 'rejection_reason', p_reason),
      'Stock adjustment rejected: ' || COALESCE(p_reason, '')
    );

    RETURN jsonb_build_object('success', true, 'status', 'rejected');
  END IF;

  SELECT * INTO v_item FROM public.items WHERE id = v_adj.item_id;

  INSERT INTO public.inventory_balances (warehouse_id, item_id, available_quantity, reserved_quantity)
  VALUES (v_adj.warehouse_id, v_adj.item_id, 0, 0)
  ON CONFLICT (warehouse_id, item_id) DO NOTHING;

  SELECT available_quantity, reserved_quantity INTO v_bal_avail, v_bal_res
  FROM public.inventory_balances
  WHERE warehouse_id = v_adj.warehouse_id AND item_id = v_adj.item_id
  FOR UPDATE;

  v_phys_before := v_bal_avail + v_bal_res;

  IF v_adj.quantity_change > 0 THEN
    v_mov_type := CASE WHEN v_adj.inventory_count_id IS NOT NULL THEN 'count_adjustment_in' ELSE 'adjustment_in' END;

    IF v_adj.batch_id IS NOT NULL THEN
      UPDATE public.inventory_batches
      SET available_quantity = available_quantity + v_adj.quantity_change, last_movement_at = NOW()
      WHERE id = v_adj.batch_id
      RETURNING id INTO v_batch_id;
    ELSE
      INSERT INTO public.inventory_batches (
        warehouse_id, item_id, storage_location_id, batch_number, expiry_date, serial_number,
        available_quantity, last_movement_at
      ) VALUES (
        v_adj.warehouse_id, v_adj.item_id, v_adj.storage_location_id,
        COALESCE(trim(v_adj.batch_number), ''), v_adj.expiry_date, '',
        v_adj.quantity_change, NOW()
      )
      ON CONFLICT (warehouse_id, item_id, location_key, batch_number, serial_number)
      DO UPDATE SET
        available_quantity = public.inventory_batches.available_quantity + EXCLUDED.available_quantity,
        last_movement_at = NOW()
      RETURNING id INTO v_batch_id;
    END IF;

    UPDATE public.inventory_balances
    SET available_quantity = available_quantity + v_adj.quantity_change, updated_at = NOW()
    WHERE warehouse_id = v_adj.warehouse_id AND item_id = v_adj.item_id;

    v_phys_after := v_phys_before + v_adj.quantity_change;
    v_idem_key := 'ADJ-' || p_adjustment_id::text;
    v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

    INSERT INTO public.stock_movements (
      movement_number, warehouse_id, item_id, batch_id, storage_location_id,
      movement_type, quantity_change, balance_before, balance_after,
      unit, batch_number, expiry_date, serial_number,
      reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
    ) VALUES (
      v_mov_num, v_adj.warehouse_id, v_adj.item_id, v_batch_id, v_adj.storage_location_id,
      v_mov_type, v_adj.quantity_change, v_phys_before, v_phys_after,
      v_item.unit_of_measure, COALESCE(trim(v_adj.batch_number), ''), v_adj.expiry_date, '',
      'stock_adjustment', v_adj.id, v_adj.adjustment_number, v_idem_key, v_adj.reason, v_uid
    );
  ELSE
    v_remaining := ABS(v_adj.quantity_change);
    v_mov_type := CASE WHEN v_adj.inventory_count_id IS NOT NULL THEN 'count_adjustment_out' ELSE 'adjustment_out' END;

    IF v_bal_avail < v_remaining THEN
      RAISE EXCEPTION 'Negative stock prevented: available unreserved balance (%) is less than adjustment decrease (%)', v_bal_avail, v_remaining;
    END IF;

    IF v_adj.batch_id IS NOT NULL THEN
      SELECT * INTO v_batch FROM public.inventory_batches WHERE id = v_adj.batch_id FOR UPDATE;
      IF NOT FOUND OR v_batch.available_quantity < v_remaining THEN
        RAISE EXCEPTION 'Insufficient batch available quantity for adjustment (%)', v_adj.adjustment_number;
      END IF;
      UPDATE public.inventory_batches SET available_quantity = available_quantity - v_remaining, last_movement_at = NOW() WHERE id = v_batch.id;

      v_phys_after := v_phys_before - v_remaining;
      v_idem_key := 'ADJ-' || p_adjustment_id::text;
      v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

      INSERT INTO public.stock_movements (
        movement_number, warehouse_id, item_id, batch_id, storage_location_id,
        movement_type, quantity_change, balance_before, balance_after,
        unit, batch_number, expiry_date, serial_number,
        reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
      ) VALUES (
        v_mov_num, v_adj.warehouse_id, v_adj.item_id, v_batch.id, v_batch.storage_location_id,
        v_mov_type, -v_remaining, v_phys_before, v_phys_after,
        v_item.unit_of_measure, v_batch.batch_number, v_batch.expiry_date, v_batch.serial_number,
        'stock_adjustment', v_adj.id, v_adj.adjustment_number, v_idem_key, v_adj.reason, v_uid
      );
    ELSE
      FOR v_batch IN
        SELECT * FROM public.inventory_batches
        WHERE warehouse_id = v_adj.warehouse_id AND item_id = v_adj.item_id AND available_quantity > 0
        ORDER BY expiry_date ASC NULLS LAST, created_at ASC
        FOR UPDATE
      LOOP
        EXIT WHEN v_remaining <= 0;
        v_take := LEAST(v_remaining, v_batch.available_quantity);
        UPDATE public.inventory_batches SET available_quantity = available_quantity - v_take, last_movement_at = NOW() WHERE id = v_batch.id;

        v_phys_after := v_phys_before - v_take;
        v_idem_key := 'ADJ-' || p_adjustment_id::text || '-' || v_batch.id::text;
        v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

        INSERT INTO public.stock_movements (
          movement_number, warehouse_id, item_id, batch_id, storage_location_id,
          movement_type, quantity_change, balance_before, balance_after,
          unit, batch_number, expiry_date, serial_number,
          reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
        ) VALUES (
          v_mov_num, v_adj.warehouse_id, v_adj.item_id, v_batch.id, v_batch.storage_location_id,
          v_mov_type, -v_take, v_phys_before, v_phys_after,
          v_item.unit_of_measure, v_batch.batch_number, v_batch.expiry_date, v_batch.serial_number,
          'stock_adjustment', v_adj.id, v_adj.adjustment_number, v_idem_key, v_adj.reason, v_uid
        );

        v_phys_before := v_phys_after;
        v_remaining := v_remaining - v_take;
      END LOOP;
    END IF;

    UPDATE public.inventory_balances
    SET available_quantity = available_quantity - ABS(v_adj.quantity_change), updated_at = NOW()
    WHERE warehouse_id = v_adj.warehouse_id AND item_id = v_adj.item_id;
  END IF;

  UPDATE public.stock_adjustments
  SET status = 'posted', approved_by = v_uid, approved_at = NOW(), posted_at = NOW(), updated_at = NOW()
  WHERE id = p_adjustment_id;

  INSERT INTO public.approval_history (
    document_type, document_id, document_number, decision, reason, decided_by, decided_by_name
  ) VALUES (
    'stock_adjustment', v_adj.id, v_adj.adjustment_number, 'approved', COALESCE(p_reason, v_adj.reason), v_uid, v_name
  );

  INSERT INTO public.audit_logs (
    user_id, user_email, user_name, action, document_type, document_id, document_number,
    old_values, new_values, details
  ) VALUES (
    v_uid, v_email, v_name, 'APPROVE_AND_POST_ADJUSTMENT', 'stock_adjustment', v_adj.id, v_adj.adjustment_number,
    jsonb_build_object('status', 'pending_approval'),
    jsonb_build_object('status', 'posted', 'quantity_change', v_adj.quantity_change),
    'Stock adjustment approved and posted to inventory ledger'
  );

  RETURN jsonb_build_object('success', true, 'status', 'posted', 'adjustment_number', v_adj.adjustment_number);
END;
$$;

-- Keep Phase 1 reverse_stock_receipt and commit_opening_balance physical ledger parity (available + reserved)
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
  v_bal_avail NUMERIC(14, 3);
  v_bal_res NUMERIC(14, 3);
  v_phys_before NUMERIC(14, 3);
  v_phys_after NUMERIC(14, 3);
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

    SELECT available_quantity, reserved_quantity INTO v_bal_avail, v_bal_res
    FROM public.inventory_balances
    WHERE warehouse_id = v_mov.warehouse_id AND item_id = v_mov.item_id
    FOR UPDATE;

    IF v_bal_avail < v_mov.quantity_change THEN
      RAISE EXCEPTION 'Negative balance prevented: cannot reverse % units when unreserved available balance is %', v_mov.quantity_change, v_bal_avail;
    END IF;

    SELECT available_quantity INTO v_batch_avail
    FROM public.inventory_batches
    WHERE id = v_mov.batch_id
    FOR UPDATE;

    IF v_batch_avail < v_mov.quantity_change THEN
      RAISE EXCEPTION 'Negative batch balance prevented during reversal';
    END IF;

    v_phys_before := v_bal_avail + v_bal_res;
    v_phys_after := v_phys_before - v_mov.quantity_change;

    UPDATE public.inventory_balances
    SET available_quantity = available_quantity - v_mov.quantity_change, updated_at = NOW()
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
      'reversal', -v_mov.quantity_change, v_phys_before, v_phys_after,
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
  v_phys_before NUMERIC(14, 3);
  v_phys_after NUMERIC(14, 3);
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

  SELECT (available_quantity + reserved_quantity) INTO v_phys_before
  FROM public.inventory_balances
  WHERE warehouse_id = p_warehouse_id AND item_id = p_item_id
  FOR UPDATE;

  v_phys_after := v_phys_before + p_quantity;

  UPDATE public.inventory_balances
  SET available_quantity = available_quantity + p_quantity, updated_at = NOW()
  WHERE warehouse_id = p_warehouse_id AND item_id = p_item_id;

  v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

  INSERT INTO public.stock_movements (
    movement_number, warehouse_id, item_id, batch_id, storage_location_id,
    movement_type, quantity_change, balance_before, balance_after,
    unit, batch_number, expiry_date, serial_number,
    reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
  ) VALUES (
    v_mov_num, p_warehouse_id, p_item_id, v_batch_id, p_location_id,
    'opening_balance', p_quantity, v_phys_before, v_phys_after,
    p_unit, COALESCE(trim(p_batch_number), ''), p_expiry_date, COALESCE(trim(p_serial_number), ''),
    'excel_import', p_import_batch_id, p_idempotency_key, p_idempotency_key,
    'Opening balance imported from Excel', v_uid
  );

  RETURN jsonb_build_object('skipped', false, 'balance_after', v_phys_after);
END;
$$;

-- Grants & PostgREST Schema Cache Reload for all Phase 2 tables, sequences, and functions
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO postgres, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO postgres, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO postgres, service_role, authenticated;

NOTIFY pgrst, 'reload schema';
