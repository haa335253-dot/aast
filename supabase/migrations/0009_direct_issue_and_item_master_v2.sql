-- =============================================================================
-- AAST Hospital Inventory Management System - Direct Issuing (No Approval Gate)
-- + Strict Separation of Item Master, Balances & Transactions + Quick Add Stock
-- =============================================================================

-- 1. Support production_date across receipts, batches & stock movements
ALTER TABLE public.stock_receipt_items
  ADD COLUMN IF NOT EXISTS production_date DATE;

ALTER TABLE public.inventory_batches
  ADD COLUMN IF NOT EXISTS production_date DATE;

ALTER TABLE public.stock_movements
  ADD COLUMN IF NOT EXISTS production_date DATE;

-- 2. Allow supplier_id to be optional on direct/manual stock additions (with source_label)
ALTER TABLE public.stock_receipts
  ALTER COLUMN supplier_id DROP NOT NULL;

ALTER TABLE public.stock_receipts
  ADD COLUMN IF NOT EXISTS source_label TEXT NOT NULL DEFAULT '';

-- 3. Expand stock_movements.movement_type for full lifecycle tracking
DO $$
DECLARE
  v_constraint TEXT;
BEGIN
  SELECT c.conname INTO v_constraint
  FROM pg_constraint c
  JOIN pg_class t ON c.conrelid = t.oid
  JOIN pg_namespace n ON t.relnamespace = n.oid
  WHERE n.nspname = 'public'
    AND t.relname = 'stock_movements'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%movement_type%';

  IF v_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.stock_movements DROP CONSTRAINT %I', v_constraint);
  END IF;
END $$;

ALTER TABLE public.stock_movements
  ADD CONSTRAINT stock_movements_movement_type_check
  CHECK (
    movement_type IN (
      'receiving',
      'opening_balance',
      'reversal',
      'adjustment_in',
      'adjustment_out',
      'issue',
      'direct_issue',
      'return_in',
      'count_adjustment_in',
      'count_adjustment_out',
      'supplier_return',
      'damage',
      'expiry',
      'transfer_in',
      'transfer_out'
    )
  );

-- 4. Update stock_issues status check (Draft, Posted, Partially Issued, Cancelled)
DO $$
DECLARE
  v_constraint TEXT;
BEGIN
  SELECT c.conname INTO v_constraint
  FROM pg_constraint c
  JOIN pg_class t ON c.conrelid = t.oid
  JOIN pg_namespace n ON t.relnamespace = n.oid
  WHERE n.nspname = 'public'
    AND t.relname = 'stock_issues'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%status%';

  IF v_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.stock_issues DROP CONSTRAINT %I', v_constraint);
  END IF;
END $$;

ALTER TABLE public.stock_issues
  ADD CONSTRAINT stock_issues_status_check
  CHECK (status IN ('draft', 'posted', 'partially_issued', 'cancelled'));

-- 5. Update issue_requests status check to support approval-free 'open' state alongside historical rows
DO $$
DECLARE
  v_constraint TEXT;
BEGIN
  SELECT c.conname INTO v_constraint
  FROM pg_constraint c
  JOIN pg_class t ON c.conrelid = t.oid
  JOIN pg_namespace n ON t.relnamespace = n.oid
  WHERE n.nspname = 'public'
    AND t.relname = 'issue_requests'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%status%';

  IF v_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.issue_requests DROP CONSTRAINT %I', v_constraint);
  END IF;
END $$;

ALTER TABLE public.issue_requests
  ADD CONSTRAINT issue_requests_status_check
  CHECK (
    status IN (
      'draft',
      'open',
      'pending_approval',
      'approved',
      'partially_issued',
      'fully_issued',
      'rejected',
      'cancelled'
    )
  );

-- 6. Prevent duplicate non-empty barcodes on items table (when clean)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.items
    WHERE trim(COALESCE(barcode, '')) <> ''
    GROUP BY lower(trim(barcode))
    HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uidx_items_barcode_nonempty
      ON public.items (lower(trim(barcode)))
      WHERE trim(COALESCE(barcode, '')) <> '';
  END IF;
END $$;

-- 7. Fix RLS policies on issue_requests & issue_request_items (eliminate 42501 line insert failure)
DROP POLICY IF EXISTS "insert_issue_requests" ON public.issue_requests;
CREATE POLICY "insert_issue_requests" ON public.issue_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper', 'department_user')
    AND status IN ('draft', 'open')
    AND created_by = auth.uid()
  );

DROP POLICY IF EXISTS "update_issue_requests" ON public.issue_requests;
CREATE POLICY "update_issue_requests" ON public.issue_requests
  FOR UPDATE TO authenticated
  USING (
    (
      public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
      AND status IN ('draft', 'open', 'pending_approval', 'rejected')
    )
    OR (
      public.current_user_role() = 'department_user'
      AND created_by = auth.uid()
      AND status IN ('draft', 'open', 'rejected')
    )
  )
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper', 'department_user')
    AND status IN ('draft', 'open', 'cancelled')
  );

DROP POLICY IF EXISTS "manage_issue_request_items" ON public.issue_request_items;
CREATE POLICY "manage_issue_request_items" ON public.issue_request_items
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.issue_requests r
      WHERE r.id = request_id
        AND r.status IN ('draft', 'open', 'pending_approval', 'rejected')
        AND (
          public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
          OR (public.current_user_role() = 'department_user' AND r.created_by = auth.uid())
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.issue_requests r
      WHERE r.id = request_id
        AND r.status IN ('draft', 'open', 'pending_approval', 'rejected')
        AND (
          public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
          OR (public.current_user_role() = 'department_user' AND r.created_by = auth.uid())
        )
    )
  );

-- 8. Protect posted stock_issues & their lines from direct edits or deletion
CREATE OR REPLACE FUNCTION public.prevent_posted_stock_issue_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('posted', 'partially_issued') THEN
      RAISE EXCEPTION 'Posted stock issue voucher % cannot be deleted. Use a documented return or reversal.', OLD.issue_number;
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.status IN ('posted', 'partially_issued')
       AND current_setting('app.allow_posted_mutation', true) IS DISTINCT FROM '1' THEN
      RAISE EXCEPTION 'Posted stock issue voucher % is immutable and cannot be edited directly.', OLD.issue_number;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_stock_issues_prevent_posted_mutation ON public.stock_issues;
CREATE TRIGGER trg_stock_issues_prevent_posted_mutation
  BEFORE UPDATE OR DELETE ON public.stock_issues
  FOR EACH ROW EXECUTE FUNCTION public.prevent_posted_stock_issue_mutation();

CREATE OR REPLACE FUNCTION public.prevent_posted_stock_issue_item_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_status TEXT;
  v_issue_num TEXT;
  v_issue_id UUID;
BEGIN
  v_issue_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.issue_id ELSE NEW.issue_id END;
  SELECT status, issue_number INTO v_status, v_issue_num
  FROM public.stock_issues
  WHERE id = v_issue_id;

  IF v_status IN ('posted', 'partially_issued')
     AND current_setting('app.allow_posted_mutation', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'Items of posted stock issue voucher % cannot be modified or deleted.', COALESCE(v_issue_num, v_issue_id::text);
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS trg_stock_issue_items_prevent_posted_mutation ON public.stock_issue_items;
CREATE TRIGGER trg_stock_issue_items_prevent_posted_mutation
  BEFORE INSERT OR UPDATE OR DELETE ON public.stock_issue_items
  FOR EACH ROW EXECUTE FUNCTION public.prevent_posted_stock_issue_item_mutation();

-- 9. Atomic Save Issue Request (Approval-Free: Draft or Open for Direct Issuing)
CREATE OR REPLACE FUNCTION public.save_issue_request_atomic(
  p_request_id UUID,
  p_request_date DATE,
  p_department_id UUID,
  p_warehouse_id UUID,
  p_reason TEXT,
  p_notes TEXT,
  p_attachments JSONB,
  p_status TEXT,
  p_lines JSONB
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
  v_req_id UUID;
  v_req_num TEXT;
  v_existing public.issue_requests%ROWTYPE;
  v_line JSONB;
  v_qty NUMERIC(14, 3);
  v_cf NUMERIC(14, 4);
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

  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'warehouse_manager', 'storekeeper', 'department_user') THEN
    RAISE EXCEPTION 'Unauthorized: role % cannot create or edit issue requests', COALESCE(v_role, 'none');
  END IF;

  IF p_status NOT IN ('draft', 'open') THEN
    RAISE EXCEPTION 'Invalid issue request status: must be draft or open';
  END IF;

  IF p_department_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.departments WHERE id = p_department_id) THEN
    RAISE EXCEPTION 'Department is required and must exist';
  END IF;

  IF p_warehouse_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = p_warehouse_id) THEN
    RAISE EXCEPTION 'Warehouse is required and must exist';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'At least one item line is required';
  END IF;

  IF p_request_id IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.issue_requests WHERE id = p_request_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Issue request not found';
    END IF;
    IF v_existing.status NOT IN ('draft', 'open', 'rejected') THEN
      RAISE EXCEPTION 'Issue request % cannot be edited from status %', v_existing.request_number, v_existing.status;
    END IF;
    IF v_role = 'department_user' AND v_existing.created_by <> v_uid THEN
      RAISE EXCEPTION 'Unauthorized: you can only edit your own department draft requests';
    END IF;

    v_req_id := v_existing.id;
    v_req_num := v_existing.request_number;

    UPDATE public.issue_requests
    SET
      request_date = COALESCE(p_request_date, CURRENT_DATE),
      department_id = p_department_id,
      warehouse_id = p_warehouse_id,
      reason = COALESCE(p_reason, ''),
      notes = COALESCE(p_notes, ''),
      attachments = COALESCE(p_attachments, '[]'::jsonb),
      status = p_status,
      updated_at = NOW()
    WHERE id = v_req_id;

    DELETE FROM public.issue_request_items WHERE request_id = v_req_id;
  ELSE
    v_req_num := public.generate_issue_request_number();
    INSERT INTO public.issue_requests (
      request_number, request_date, department_id, warehouse_id,
      requested_by, reason, notes, attachments, status, created_by
    ) VALUES (
      v_req_num, COALESCE(p_request_date, CURRENT_DATE), p_department_id, p_warehouse_id,
      v_uid, COALESCE(p_reason, ''), COALESCE(p_notes, ''), COALESCE(p_attachments, '[]'::jsonb),
      p_status, v_uid
    )
    RETURNING id INTO v_req_id;
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_qty := ROUND(COALESCE((v_line->>'requested_quantity')::NUMERIC, 0), 3);
    v_cf := COALESCE((v_line->>'conversion_factor')::NUMERIC, 1);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Requested quantity must be greater than zero';
    END IF;
    IF v_cf <= 0 THEN
      v_cf := 1;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.items WHERE id = (v_line->>'item_id')::UUID) THEN
      RAISE EXCEPTION 'Referenced item does not exist';
    END IF;

    INSERT INTO public.issue_request_items (
      request_id, item_id, unit, conversion_factor,
      requested_quantity, approved_quantity, issued_quantity, notes
    ) VALUES (
      v_req_id,
      (v_line->>'item_id')::UUID,
      COALESCE(NULLIF(trim(v_line->>'unit'), ''), 'Unit'),
      v_cf,
      v_qty,
      CASE WHEN p_status = 'open' THEN v_qty ELSE 0 END,
      0,
      COALESCE(v_line->>'notes', '')
    );
    v_lines_count := v_lines_count + 1;
  END LOOP;

  INSERT INTO public.audit_logs (
    user_id, user_email, user_name, action, document_type, document_id, document_number,
    new_values, details
  ) VALUES (
    v_uid, v_email, v_name,
    CASE WHEN p_status = 'open' THEN 'SUBMIT_DIRECT_ISSUE_REQUEST' ELSE 'SAVE_ISSUE_REQUEST_DRAFT' END,
    'issue_request', v_req_id, v_req_num,
    jsonb_build_object('status', p_status, 'lines_count', v_lines_count, 'department_id', p_department_id),
    CASE WHEN p_status = 'open'
      THEN 'Issue request saved as open for direct warehouse issuing (no approval required)'
      ELSE 'Issue request saved as draft'
    END
  );

  RETURN jsonb_build_object(
    'success', true,
    'request_id', v_req_id,
    'request_number', v_req_num,
    'status', p_status,
    'lines_count', v_lines_count
  );
END;
$$;

-- 10. Upgrade post_stock_issue so request-based issuing works directly on 'open' requests (without requiring prior reservation/approval) AND on legacy 'approved'/'partially_issued' requests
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
  v_res_for_line NUMERIC(14, 3);
  v_swap_needed NUMERIC(14, 3);
  v_rel NUMERIC(14, 3);
  v_mov_num TEXT;
  v_idem_key TEXT;
  v_lines_count INT := 0;
  v_all_issued BOOLEAN;
  v_max_req_qty NUMERIC(14, 3);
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

  IF v_issue.status IN ('posted', 'partially_issued') THEN
    RAISE EXCEPTION 'Duplicate posting blocked: issue % is already posted', v_issue.issue_number;
  END IF;

  IF v_issue.status <> 'draft' THEN
    RAISE EXCEPTION 'Issue % cannot be posted from status %', v_issue.issue_number, v_issue.status;
  END IF;

  IF COALESCE(trim(v_issue.recipient_name), '') = '' THEN
    RAISE EXCEPTION 'Recipient name is required before posting stock issue %', v_issue.issue_number;
  END IF;

  IF v_issue.issue_type = 'request_based' THEN
    IF v_issue.issue_request_id IS NULL THEN
      RAISE EXCEPTION 'Request-based issue must link to an open issue request';
    END IF;
    SELECT * INTO v_req FROM public.issue_requests WHERE id = v_issue.issue_request_id FOR UPDATE;
    IF NOT FOUND OR v_req.status NOT IN ('open', 'approved', 'partially_issued') THEN
      RAISE EXCEPTION 'Linked issue request is not in open, approved, or partially_issued status';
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

      v_max_req_qty := GREATEST(v_req_item.approved_quantity, v_req_item.requested_quantity);
      IF (v_req_item.issued_quantity + v_line.issued_quantity) > v_max_req_qty + 0.0001 THEN
        RAISE EXCEPTION 'Cannot issue more than remaining requested quantity for % (requested: %, already issued: %, attempted: %)',
          v_item.item_code, v_max_req_qty, v_req_item.issued_quantity, v_line.issued_quantity;
      END IF;

      -- Check if legacy reservations exist for this line; if not, deduct from unreserved available stock directly!
      SELECT COALESCE(SUM(reserved_quantity - issued_quantity - released_quantity), 0)
      INTO v_res_for_line
      FROM public.stock_reservations
      WHERE request_item_id = v_req_item.id AND status IN ('active', 'partially_fulfilled');

      IF v_res_for_line >= v_base_qty THEN
        IF v_bal_res < v_base_qty THEN
          RAISE EXCEPTION 'Insufficient reserved balance for item % (reserved: %, attempted: %)',
            v_item.item_code, v_bal_res, v_base_qty;
        END IF;

        v_remaining := v_base_qty;

        IF v_line.batch_id IS NOT NULL THEN
          SELECT * INTO v_batch FROM public.inventory_batches WHERE id = v_line.batch_id FOR UPDATE;
          IF NOT FOUND OR v_batch.item_id <> v_line.item_id OR v_batch.warehouse_id <> v_issue.warehouse_id THEN
            RAISE EXCEPTION 'Invalid batch selected for item %', v_item.item_code;
          END IF;
          IF v_batch.expiry_date IS NOT NULL AND v_batch.expiry_date <= CURRENT_DATE THEN
            RAISE EXCEPTION 'Cannot issue expired batch % (expiry: %) for item %', v_batch.batch_number, v_batch.expiry_date, v_item.item_code;
          END IF;

          SELECT COALESCE(SUM(reserved_quantity - issued_quantity - released_quantity), 0)
          INTO v_res_avail_on_batch
          FROM public.stock_reservations
          WHERE request_item_id = v_req_item.id AND batch_id = v_batch.id AND status IN ('active', 'partially_fulfilled');

          IF (v_res_avail_on_batch + v_batch.available_quantity) < v_base_qty THEN
            RAISE EXCEPTION 'Selected batch % does not have sufficient issuable quantity for item %', v_batch.batch_number, v_item.item_code;
          END IF;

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
            unit, batch_number, production_date, expiry_date, serial_number,
            reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
          ) VALUES (
            v_mov_num, v_issue.warehouse_id, v_line.item_id, v_batch.id, v_batch.storage_location_id, v_issue.department_id,
            'issue', -v_base_qty, v_phys_before, v_phys_after,
            v_item.unit_of_measure, v_batch.batch_number, v_batch.production_date, v_batch.expiry_date, v_batch.serial_number,
            'stock_issue', v_issue.id, v_issue.issue_number, v_idem_key, COALESCE(v_issue.notes, ''), v_uid
          );
        ELSE
          v_phys_before := v_bal_avail + v_bal_res;
          FOR v_res IN
            SELECT r.*, b.production_date, b.expiry_date, b.batch_number, b.serial_number, b.storage_location_id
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
                unit, batch_number, production_date, expiry_date, serial_number,
                reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
              ) VALUES (
                v_mov_num, v_issue.warehouse_id, v_line.item_id, v_res.batch_id, v_res.storage_location_id, v_issue.department_id,
                'issue', -v_take, v_phys_before, v_phys_after,
                v_item.unit_of_measure, v_res.batch_number, v_res.production_date, v_res.expiry_date, v_res.serial_number,
                'stock_issue', v_issue.id, v_issue.issue_number, v_idem_key, COALESCE(v_issue.notes, ''), v_uid
              );

              v_phys_before := v_phys_after;
              v_remaining := v_remaining - v_take;
            END IF;
          END LOOP;

          UPDATE public.inventory_balances
          SET reserved_quantity = reserved_quantity - v_base_qty, updated_at = NOW()
          WHERE warehouse_id = v_issue.warehouse_id AND item_id = v_line.item_id;
        END IF;
      ELSE
        -- Approval-free open request: deduct directly from unreserved available stock via FEFO
        IF v_bal_avail < v_base_qty THEN
          RAISE EXCEPTION 'Insufficient available stock for item %: available %, requested %',
            v_item.item_code, v_bal_avail, v_base_qty;
        END IF;

        SELECT COALESCE(SUM(available_quantity), 0) INTO v_non_exp_avail
        FROM public.inventory_batches
        WHERE warehouse_id = v_issue.warehouse_id
          AND item_id = v_line.item_id
          AND available_quantity > 0
          AND (expiry_date IS NULL OR expiry_date > CURRENT_DATE);

        IF v_non_exp_avail < v_base_qty THEN
          RAISE EXCEPTION 'Insufficient non-expired available stock for item % (non-expired: %, requested: %)',
            v_item.item_code, v_non_exp_avail, v_base_qty;
        END IF;

        v_phys_before := v_bal_avail + v_bal_res;
        IF v_line.batch_id IS NOT NULL THEN
          SELECT * INTO v_batch FROM public.inventory_batches WHERE id = v_line.batch_id FOR UPDATE;
          IF NOT FOUND OR v_batch.item_id <> v_line.item_id OR v_batch.warehouse_id <> v_issue.warehouse_id THEN
            RAISE EXCEPTION 'Invalid batch selected for item %', v_item.item_code;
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
          v_idem_key := 'ISS-' || p_issue_id::text || '-' || v_line.id::text;
          v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

          INSERT INTO public.stock_movements (
            movement_number, warehouse_id, item_id, batch_id, storage_location_id, department_id,
            movement_type, quantity_change, balance_before, balance_after,
            unit, batch_number, production_date, expiry_date, serial_number,
            reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
          ) VALUES (
            v_mov_num, v_issue.warehouse_id, v_line.item_id, v_batch.id, v_batch.storage_location_id, v_issue.department_id,
            'issue', -v_base_qty, v_phys_before, v_phys_after,
            v_item.unit_of_measure, v_batch.batch_number, v_batch.production_date, v_batch.expiry_date, v_batch.serial_number,
            'stock_issue', v_issue.id, v_issue.issue_number, v_idem_key, COALESCE(v_issue.notes, ''), v_uid
          );
        ELSE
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
            v_idem_key := 'ISS-' || p_issue_id::text || '-' || v_line.id::text || '-' || v_batch.id::text;
            v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

            INSERT INTO public.stock_movements (
              movement_number, warehouse_id, item_id, batch_id, storage_location_id, department_id,
              movement_type, quantity_change, balance_before, balance_after,
              unit, batch_number, production_date, expiry_date, serial_number,
              reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
            ) VALUES (
              v_mov_num, v_issue.warehouse_id, v_line.item_id, v_batch.id, v_batch.storage_location_id, v_issue.department_id,
              'issue', -v_take, v_phys_before, v_phys_after,
              v_item.unit_of_measure, v_batch.batch_number, v_batch.production_date, v_batch.expiry_date, v_batch.serial_number,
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
          unit, batch_number, production_date, expiry_date, serial_number,
          reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
        ) VALUES (
          v_mov_num, v_issue.warehouse_id, v_line.item_id, v_batch.id, v_batch.storage_location_id, v_issue.department_id,
          'direct_issue', -v_base_qty, v_phys_before, v_phys_after,
          v_item.unit_of_measure, v_batch.batch_number, v_batch.production_date, v_batch.expiry_date, v_batch.serial_number,
          'stock_issue', v_issue.id, v_issue.issue_number, v_idem_key, COALESCE(v_issue.notes, ''), v_uid
        );
      ELSE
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
            unit, batch_number, production_date, expiry_date, serial_number,
            reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
          ) VALUES (
            v_mov_num, v_issue.warehouse_id, v_line.item_id, v_batch.id, v_batch.storage_location_id, v_issue.department_id,
            'direct_issue', -v_take, v_phys_before, v_phys_after,
            v_item.unit_of_measure, v_batch.batch_number, v_batch.production_date, v_batch.expiry_date, v_batch.serial_number,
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
      WHERE request_id = v_issue.issue_request_id
        AND issued_quantity < GREATEST(approved_quantity, requested_quantity) - 0.0001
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
    'Stock issue posted directly and inventory deducted via FEFO'
  );

  RETURN jsonb_build_object('success', true, 'issue_number', v_issue.issue_number, 'lines_posted', v_lines_count, 'status', 'posted');
END;
$$;

-- 11. Atomic Save & Optional Direct Post Stock Issue (Single Round-Trip, Zero Approval Gate)
CREATE OR REPLACE FUNCTION public.save_and_post_stock_issue(
  p_issue_id UUID,
  p_issue_type TEXT,
  p_issue_date DATE,
  p_warehouse_id UUID,
  p_department_id UUID,
  p_issue_request_id UUID,
  p_delivered_by_name TEXT,
  p_recipient_name TEXT,
  p_recipient_employee_id TEXT,
  p_recipient_signature TEXT,
  p_reference_number TEXT,
  p_purpose TEXT,
  p_notes TEXT,
  p_post_now BOOLEAN,
  p_lines JSONB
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
  v_issue_id UUID;
  v_issue_num TEXT;
  v_existing public.stock_issues%ROWTYPE;
  v_req public.issue_requests%ROWTYPE;
  v_line JSONB;
  v_qty NUMERIC(14, 3);
  v_cf NUMERIC(14, 4);
  v_lines_count INT := 0;
  v_post_res JSONB;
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
    RAISE EXCEPTION 'Unauthorized: role % cannot create or post stock issues', COALESCE(v_role, 'none');
  END IF;

  IF p_issue_type NOT IN ('direct', 'request_based') THEN
    RAISE EXCEPTION 'Invalid issue type %', p_issue_type;
  END IF;

  IF p_warehouse_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = p_warehouse_id) THEN
    RAISE EXCEPTION 'Warehouse is required and must exist';
  END IF;

  IF p_department_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.departments WHERE id = p_department_id) THEN
    RAISE EXCEPTION 'Receiving department is required and must exist';
  END IF;

  IF p_post_now AND COALESCE(trim(p_recipient_name), '') = '' THEN
    RAISE EXCEPTION 'Recipient name is required to post a stock issue';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'At least one item line is required';
  END IF;

  IF p_issue_type = 'request_based' THEN
    IF p_issue_request_id IS NULL THEN
      RAISE EXCEPTION 'Issue request reference is required for request-based issue';
    END IF;
    SELECT * INTO v_req FROM public.issue_requests WHERE id = p_issue_request_id;
    IF NOT FOUND OR v_req.status NOT IN ('open', 'approved', 'partially_issued') THEN
      RAISE EXCEPTION 'Linked issue request is not available for issuing';
    END IF;
  END IF;

  IF p_issue_id IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.stock_issues WHERE id = p_issue_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Stock issue voucher not found';
    END IF;
    IF v_existing.status <> 'draft' THEN
      RAISE EXCEPTION 'Posted or cancelled voucher % cannot be edited directly', v_existing.issue_number;
    END IF;

    v_issue_id := v_existing.id;
    v_issue_num := v_existing.issue_number;

    UPDATE public.stock_issues
    SET
      issue_type = p_issue_type,
      issue_date = COALESCE(p_issue_date, CURRENT_DATE),
      warehouse_id = p_warehouse_id,
      department_id = p_department_id,
      issue_request_id = CASE WHEN p_issue_type = 'request_based' THEN p_issue_request_id ELSE NULL END,
      requested_by = CASE WHEN p_issue_type = 'request_based' THEN v_req.requested_by ELSE NULL END,
      delivered_by_name = COALESCE(p_delivered_by_name, v_name),
      recipient_name = COALESCE(p_recipient_name, ''),
      recipient_employee_id = COALESCE(p_recipient_employee_id, ''),
      recipient_signature = COALESCE(p_recipient_signature, ''),
      reference_number = COALESCE(p_reference_number, ''),
      purpose = COALESCE(p_purpose, ''),
      notes = COALESCE(p_notes, ''),
      updated_at = NOW()
    WHERE id = v_issue_id;

    DELETE FROM public.stock_issue_items WHERE issue_id = v_issue_id;
  ELSE
    v_issue_num := public.generate_issue_number();
    INSERT INTO public.stock_issues (
      issue_number, issue_type, issue_date, warehouse_id, department_id,
      issue_request_id, requested_by, issued_by, approved_by,
      delivered_by_name, recipient_name, recipient_employee_id, recipient_signature,
      reference_number, purpose, notes, status, created_by
    ) VALUES (
      v_issue_num,
      p_issue_type,
      COALESCE(p_issue_date, CURRENT_DATE),
      p_warehouse_id,
      p_department_id,
      CASE WHEN p_issue_type = 'request_based' THEN p_issue_request_id ELSE NULL END,
      CASE WHEN p_issue_type = 'request_based' THEN v_req.requested_by ELSE NULL END,
      v_uid,
      NULL,
      COALESCE(NULLIF(trim(p_delivered_by_name), ''), v_name),
      COALESCE(p_recipient_name, ''),
      COALESCE(p_recipient_employee_id, ''),
      COALESCE(p_recipient_signature, ''),
      COALESCE(p_reference_number, ''),
      COALESCE(p_purpose, ''),
      COALESCE(p_notes, ''),
      'draft',
      v_uid
    )
    RETURNING id INTO v_issue_id;
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_qty := ROUND(COALESCE((v_line->>'issued_quantity')::NUMERIC, 0), 3);
    v_cf := COALESCE((v_line->>'conversion_factor')::NUMERIC, 1);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Issued quantity must be greater than zero';
    END IF;
    IF v_cf <= 0 THEN
      v_cf := 1;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.items WHERE id = (v_line->>'item_id')::UUID) THEN
      RAISE EXCEPTION 'Referenced item does not exist';
    END IF;

    INSERT INTO public.stock_issue_items (
      issue_id, request_item_id, item_id, batch_id, unit, conversion_factor,
      requested_quantity, approved_quantity, issued_quantity, batch_number, expiry_date
    ) VALUES (
      v_issue_id,
      NULLIF(trim(COALESCE(v_line->>'request_item_id', '')), '')::UUID,
      (v_line->>'item_id')::UUID,
      NULLIF(trim(COALESCE(v_line->>'batch_id', '')), '')::UUID,
      COALESCE(NULLIF(trim(v_line->>'unit'), ''), 'Unit'),
      v_cf,
      ROUND(COALESCE((v_line->>'requested_quantity')::NUMERIC, 0), 3),
      ROUND(COALESCE((v_line->>'approved_quantity')::NUMERIC, 0), 3),
      v_qty,
      COALESCE(v_line->>'batch_number', ''),
      NULLIF(trim(COALESCE(v_line->>'expiry_date', '')), '')::DATE
    );
    v_lines_count := v_lines_count + 1;
  END LOOP;

  IF p_post_now THEN
    v_post_res := public.post_stock_issue(v_issue_id);
    RETURN jsonb_build_object(
      'success', true,
      'issue_id', v_issue_id,
      'issue_number', v_issue_num,
      'status', COALESCE(v_post_res->>'status', 'posted'),
      'lines_count', v_lines_count
    );
  END IF;

  INSERT INTO public.audit_logs (
    user_id, user_email, user_name, action, document_type, document_id, document_number,
    new_values, details
  ) VALUES (
    v_uid, v_email, v_name, 'SAVE_ISSUE_DRAFT', 'stock_issue', v_issue_id, v_issue_num,
    jsonb_build_object('status', 'draft', 'lines_count', v_lines_count, 'issue_type', p_issue_type),
    'Stock issue draft saved without inventory deduction'
  );

  RETURN jsonb_build_object(
    'success', true,
    'issue_id', v_issue_id,
    'issue_number', v_issue_num,
    'status', 'draft',
    'lines_count', v_lines_count
  );
END;
$$;

-- 12. Cancel Draft Stock Issue (only allowed on draft vouchers)
CREATE OR REPLACE FUNCTION public.cancel_stock_issue_draft(
  p_issue_id UUID,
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
  v_issue public.stock_issues%ROWTYPE;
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
    RAISE EXCEPTION 'Unauthorized: role % cannot cancel stock issue drafts', COALESCE(v_role, 'none');
  END IF;

  SELECT * INTO v_issue FROM public.stock_issues WHERE id = p_issue_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock issue voucher not found';
  END IF;

  IF v_issue.status <> 'draft' THEN
    RAISE EXCEPTION 'Only draft stock issue vouchers can be cancelled (current status: %)', v_issue.status;
  END IF;

  UPDATE public.stock_issues
  SET status = 'cancelled',
      notes = CASE WHEN COALESCE(trim(p_reason), '') <> '' THEN trim(COALESCE(notes, '') || ' | Cancelled: ' || p_reason) ELSE notes END,
      updated_at = NOW()
  WHERE id = p_issue_id;

  INSERT INTO public.audit_logs (
    user_id, user_email, user_name, action, document_type, document_id, document_number,
    old_values, new_values, details
  ) VALUES (
    v_uid, v_email, v_name, 'CANCEL_ISSUE_DRAFT', 'stock_issue', v_issue.id, v_issue.issue_number,
    jsonb_build_object('status', v_issue.status),
    jsonb_build_object('status', 'cancelled', 'reason', COALESCE(p_reason, '')),
    'Draft stock issue voucher cancelled'
  );

  RETURN jsonb_build_object('success', true, 'issue_number', v_issue.issue_number, 'status', 'cancelled');
END;
$$;

-- 13. Create Item Master + Optional Opening Balance (Strict Separation of Master vs Balance vs Ledger)
CREATE OR REPLACE FUNCTION public.create_item_with_opening_balance(
  p_item JSONB,
  p_units JSONB DEFAULT '[]'::jsonb,
  p_opening JSONB DEFAULT NULL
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
  v_item_code TEXT;
  v_barcode TEXT;
  v_uom TEXT;
  v_item_id UUID;
  v_unit JSONB;
  v_open_qty NUMERIC(14, 3);
  v_open_cf NUMERIC(14, 4);
  v_base_qty NUMERIC(14, 3) := 0;
  v_wh_id UUID;
  v_loc_id UUID;
  v_batch_num TEXT;
  v_prod_date DATE;
  v_exp_date DATE;
  v_doc_ref TEXT;
  v_notes TEXT;
  v_batch_id UUID;
  v_mov_num TEXT;
  v_idem_key TEXT;
  v_is_batch_tracked BOOLEAN;
  v_is_expiry_tracked BOOLEAN;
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
    RAISE EXCEPTION 'Unauthorized: role % cannot create catalog items', COALESCE(v_role, 'none');
  END IF;

  v_item_code := trim(COALESCE(p_item->>'item_code', ''));
  v_barcode := trim(COALESCE(p_item->>'barcode', ''));
  v_uom := COALESCE(NULLIF(trim(p_item->>'unit_of_measure'), ''), 'Piece');
  v_is_batch_tracked := COALESCE((p_item->>'is_batch_tracked')::BOOLEAN, false);
  v_is_expiry_tracked := COALESCE((p_item->>'is_expiry_tracked')::BOOLEAN, false);

  IF v_item_code = '' THEN
    RAISE EXCEPTION 'Item code is required';
  END IF;

  IF EXISTS (SELECT 1 FROM public.items WHERE lower(trim(item_code)) = lower(v_item_code)) THEN
    RAISE EXCEPTION 'DUPLICATE_ITEM_CODE: Item code % already exists', v_item_code;
  END IF;

  IF v_barcode <> '' AND EXISTS (SELECT 1 FROM public.items WHERE lower(trim(barcode)) = lower(v_barcode)) THEN
    RAISE EXCEPTION 'DUPLICATE_BARCODE: Barcode % already exists', v_barcode;
  END IF;

  INSERT INTO public.items (
    item_code, barcode, name_ar, name_en, main_category, subcategory, description,
    unit_of_measure, manufacturer, model_number,
    min_stock_level, max_stock_level, reorder_level,
    is_batch_tracked, is_expiry_tracked, is_serialized,
    storage_requirements, status, created_by
  ) VALUES (
    v_item_code,
    v_barcode,
    trim(COALESCE(p_item->>'name_ar', '')),
    trim(COALESCE(p_item->>'name_en', '')),
    p_item->>'main_category',
    COALESCE(p_item->>'subcategory', ''),
    COALESCE(p_item->>'description', ''),
    v_uom,
    COALESCE(p_item->>'manufacturer', ''),
    COALESCE(p_item->>'model_number', ''),
    COALESCE((p_item->>'min_stock_level')::NUMERIC, 0),
    COALESCE((p_item->>'max_stock_level')::NUMERIC, 0),
    COALESCE((p_item->>'reorder_level')::NUMERIC, 0),
    v_is_batch_tracked,
    v_is_expiry_tracked,
    COALESCE((p_item->>'is_serialized')::BOOLEAN, false),
    COALESCE(p_item->>'storage_requirements', ''),
    COALESCE(NULLIF(p_item->>'status', ''), 'active'),
    v_uid
  )
  RETURNING id INTO v_item_id;

  -- Base unit row + any additional UoMs
  INSERT INTO public.item_units (item_id, unit_name, conversion_factor, barcode, is_default)
  VALUES (v_item_id, v_uom, 1, v_barcode, true)
  ON CONFLICT (item_id, unit_name) DO NOTHING;

  IF p_units IS NOT NULL AND jsonb_typeof(p_units) = 'array' THEN
    FOR v_unit IN SELECT * FROM jsonb_array_elements(p_units)
    LOOP
      IF COALESCE(trim(v_unit->>'unit_name'), '') <> '' THEN
        INSERT INTO public.item_units (item_id, unit_name, conversion_factor, barcode, is_default)
        VALUES (
          v_item_id,
          trim(v_unit->>'unit_name'),
          GREATEST(0.0001, COALESCE((v_unit->>'conversion_factor')::NUMERIC, 1)),
          COALESCE(trim(v_unit->>'barcode'), ''),
          COALESCE((v_unit->>'is_default')::BOOLEAN, false)
        )
        ON CONFLICT (item_id, unit_name) DO NOTHING;
      END IF;
    END LOOP;
  END IF;

  -- Optional Opening Balance (ONLY created if quantity > 0)
  v_open_qty := ROUND(COALESCE((p_opening->>'quantity')::NUMERIC, 0), 3);
  IF v_open_qty > 0 THEN
    v_wh_id := NULLIF(trim(COALESCE(p_opening->>'warehouse_id', '')), '')::UUID;
    IF v_wh_id IS NULL THEN
      SELECT id INTO v_wh_id FROM public.warehouses WHERE is_central = true AND status = 'active' LIMIT 1;
    END IF;
    IF v_wh_id IS NULL THEN
      RAISE EXCEPTION 'Warehouse is required to record an opening balance';
    END IF;

    v_open_cf := GREATEST(0.0001, COALESCE((p_opening->>'conversion_factor')::NUMERIC, 1));
    v_base_qty := ROUND(v_open_qty * v_open_cf, 3);
    v_loc_id := NULLIF(trim(COALESCE(p_opening->>'storage_location_id', '')), '')::UUID;
    v_batch_num := trim(COALESCE(p_opening->>'batch_number', ''));
    v_prod_date := NULLIF(trim(COALESCE(p_opening->>'production_date', '')), '')::DATE;
    v_exp_date := NULLIF(trim(COALESCE(p_opening->>'expiry_date', '')), '')::DATE;
    v_doc_ref := COALESCE(NULLIF(trim(p_opening->>'document_reference'), ''), 'OPEN-' || v_item_code);
    v_notes := COALESCE(p_opening->>'notes', 'Opening balance recorded on item creation');

    IF v_is_batch_tracked AND v_batch_num = '' THEN
      RAISE EXCEPTION 'Batch number is required for opening balance of batch-tracked item %', v_item_code;
    END IF;
    IF v_is_expiry_tracked AND v_exp_date IS NULL THEN
      RAISE EXCEPTION 'Expiry date is required for opening balance of expiry-tracked item %', v_item_code;
    END IF;
    IF v_exp_date IS NOT NULL AND v_exp_date <= CURRENT_DATE THEN
      RAISE EXCEPTION 'Cannot record expired opening balance (%) for item %', v_exp_date, v_item_code;
    END IF;

    INSERT INTO public.inventory_batches (
      warehouse_id, item_id, storage_location_id, batch_number, production_date, expiry_date, serial_number,
      available_quantity, last_movement_at
    ) VALUES (
      v_wh_id, v_item_id, v_loc_id, v_batch_num, v_prod_date, v_exp_date, '',
      v_base_qty, NOW()
    )
    ON CONFLICT (warehouse_id, item_id, location_key, batch_number, serial_number)
    DO UPDATE SET
      available_quantity = public.inventory_batches.available_quantity + EXCLUDED.available_quantity,
      production_date = COALESCE(EXCLUDED.production_date, public.inventory_batches.production_date),
      expiry_date = COALESCE(EXCLUDED.expiry_date, public.inventory_batches.expiry_date),
      last_movement_at = NOW()
    RETURNING id INTO v_batch_id;

    INSERT INTO public.inventory_balances (warehouse_id, item_id, available_quantity, reserved_quantity)
    VALUES (v_wh_id, v_item_id, v_base_qty, 0)
    ON CONFLICT (warehouse_id, item_id)
    DO UPDATE SET
      available_quantity = public.inventory_balances.available_quantity + v_base_qty,
      updated_at = NOW();

    v_idem_key := 'OPEN-' || v_item_id::text || '-' || v_wh_id::text;
    v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

    INSERT INTO public.stock_movements (
      movement_number, warehouse_id, item_id, batch_id, storage_location_id,
      movement_type, quantity_change, balance_before, balance_after,
      unit, batch_number, production_date, expiry_date, serial_number,
      reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
    ) VALUES (
      v_mov_num, v_wh_id, v_item_id, v_batch_id, v_loc_id,
      'opening_balance', v_base_qty, 0, v_base_qty,
      v_uom, v_batch_num, v_prod_date, v_exp_date, '',
      'opening_balance', v_item_id, v_doc_ref, v_idem_key, v_notes, v_uid
    );
  END IF;

  INSERT INTO public.audit_logs (
    user_id, user_email, user_name, action, document_type, document_id, document_number,
    new_values, details
  ) VALUES (
    v_uid, v_email, v_name,
    CASE WHEN v_base_qty > 0 THEN 'CREATE_ITEM_WITH_OPENING_BALANCE' ELSE 'CREATE_ITEM' END,
    'item', v_item_id, v_item_code,
    jsonb_build_object('item_code', v_item_code, 'barcode', v_barcode, 'opening_quantity', v_base_qty),
    CASE WHEN v_base_qty > 0
      THEN 'Item master created with documented opening balance (' || v_base_qty || ' ' || v_uom || ')'
      ELSE 'Item master created without initial stock movement'
    END
  );

  RETURN jsonb_build_object(
    'success', true,
    'item_id', v_item_id,
    'item_code', v_item_code,
    'opening_quantity_posted', v_base_qty
  );
END;
$$;

-- 14. Quick Add Stock Quantity to Existing Item (Documented Receiving Transaction on Same Item ID)
CREATE OR REPLACE FUNCTION public.quick_add_item_stock(
  p_warehouse_id UUID,
  p_item_id UUID,
  p_quantity NUMERIC,
  p_unit TEXT DEFAULT NULL,
  p_conversion_factor NUMERIC DEFAULT 1,
  p_supplier_id UUID DEFAULT NULL,
  p_source_label TEXT DEFAULT '',
  p_reference_number TEXT DEFAULT '',
  p_batch_number TEXT DEFAULT '',
  p_production_date DATE DEFAULT NULL,
  p_expiry_date DATE DEFAULT NULL,
  p_storage_location_id UUID DEFAULT NULL,
  p_receipt_date DATE DEFAULT CURRENT_DATE,
  p_notes TEXT DEFAULT '',
  p_attachments JSONB DEFAULT '[]'::jsonb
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
  v_item public.items%ROWTYPE;
  v_cf NUMERIC(14, 4);
  v_base_qty NUMERIC(14, 3);
  v_receipt_id UUID;
  v_receipt_item_id UUID;
  v_receipt_num TEXT;
  v_batch_id UUID;
  v_phys_before NUMERIC(14, 3);
  v_phys_after NUMERIC(14, 3);
  v_avail NUMERIC(14, 3);
  v_res NUMERIC(14, 3);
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

  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'warehouse_manager', 'storekeeper') THEN
    RAISE EXCEPTION 'Unauthorized: role % cannot add stock quantities', COALESCE(v_role, 'none');
  END IF;

  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Added quantity must be greater than zero';
  END IF;

  SELECT * INTO v_item FROM public.items WHERE id = p_item_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target item not found';
  END IF;

  IF p_warehouse_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = p_warehouse_id) THEN
    RAISE EXCEPTION 'Warehouse is required and must exist';
  END IF;

  IF v_item.is_batch_tracked AND COALESCE(trim(p_batch_number), '') = '' THEN
    RAISE EXCEPTION 'Batch number is required for batch-tracked item % (%)', v_item.name_en, v_item.item_code;
  END IF;

  IF v_item.is_expiry_tracked AND p_expiry_date IS NULL THEN
    RAISE EXCEPTION 'Expiry date is required for expiry-tracked item % (%)', v_item.name_en, v_item.item_code;
  END IF;

  IF p_expiry_date IS NOT NULL AND p_expiry_date <= CURRENT_DATE THEN
    RAISE EXCEPTION 'Expired batch cannot be added to active stock for item % (expiry: %)', v_item.item_code, p_expiry_date;
  END IF;

  v_cf := GREATEST(0.0001, COALESCE(p_conversion_factor, 1));
  v_base_qty := ROUND(p_quantity * v_cf, 3);
  v_receipt_num := public.generate_receipt_number();

  INSERT INTO public.stock_receipts (
    receipt_number, receipt_date, supplier_id, source_label, warehouse_id,
    reference_number, received_by, posted_by, posted_at,
    notes, attachments, status, created_by
  ) VALUES (
    v_receipt_num,
    COALESCE(p_receipt_date, CURRENT_DATE),
    p_supplier_id,
    COALESCE(p_source_label, ''),
    p_warehouse_id,
    COALESCE(p_reference_number, ''),
    v_uid,
    v_uid,
    NOW(),
    COALESCE(p_notes, ''),
    COALESCE(p_attachments, '[]'::jsonb),
    'posted',
    v_uid
  )
  RETURNING id INTO v_receipt_id;

  INSERT INTO public.stock_receipt_items (
    receipt_id, item_id, quantity, unit, conversion_factor,
    batch_number, production_date, expiry_date, serial_number,
    storage_location_id, accepted_quantity, rejected_quantity, rejection_reason
  ) VALUES (
    v_receipt_id,
    p_item_id,
    ROUND(p_quantity, 3),
    COALESCE(NULLIF(trim(p_unit), ''), v_item.unit_of_measure),
    v_cf,
    COALESCE(trim(p_batch_number), ''),
    p_production_date,
    p_expiry_date,
    '',
    p_storage_location_id,
    ROUND(p_quantity, 3),
    0,
    ''
  )
  RETURNING id INTO v_receipt_item_id;

  INSERT INTO public.inventory_batches (
    warehouse_id, item_id, storage_location_id, batch_number, production_date, expiry_date, serial_number,
    available_quantity, last_movement_at
  ) VALUES (
    p_warehouse_id,
    p_item_id,
    p_storage_location_id,
    COALESCE(trim(p_batch_number), ''),
    p_production_date,
    p_expiry_date,
    '',
    v_base_qty,
    NOW()
  )
  ON CONFLICT (warehouse_id, item_id, location_key, batch_number, serial_number)
  DO UPDATE SET
    available_quantity = public.inventory_batches.available_quantity + EXCLUDED.available_quantity,
    production_date = COALESCE(EXCLUDED.production_date, public.inventory_batches.production_date),
    expiry_date = COALESCE(EXCLUDED.expiry_date, public.inventory_batches.expiry_date),
    last_movement_at = NOW()
  RETURNING id INTO v_batch_id;

  INSERT INTO public.inventory_balances (warehouse_id, item_id, available_quantity, reserved_quantity)
  VALUES (p_warehouse_id, p_item_id, 0, 0)
  ON CONFLICT (warehouse_id, item_id) DO NOTHING;

  SELECT available_quantity, reserved_quantity INTO v_avail, v_res
  FROM public.inventory_balances
  WHERE warehouse_id = p_warehouse_id AND item_id = p_item_id
  FOR UPDATE;

  v_phys_before := v_avail + v_res;
  v_phys_after := v_phys_before + v_base_qty;

  UPDATE public.inventory_balances
  SET available_quantity = available_quantity + v_base_qty, updated_at = NOW()
  WHERE warehouse_id = p_warehouse_id AND item_id = p_item_id;

  v_idem_key := 'QUICK-RCV-' || v_receipt_id::text || '-' || v_receipt_item_id::text;
  v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

  INSERT INTO public.stock_movements (
    movement_number, warehouse_id, item_id, batch_id, storage_location_id,
    movement_type, quantity_change, balance_before, balance_after,
    unit, batch_number, production_date, expiry_date, serial_number,
    reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
  ) VALUES (
    v_mov_num,
    p_warehouse_id,
    p_item_id,
    v_batch_id,
    p_storage_location_id,
    'receiving',
    v_base_qty,
    v_phys_before,
    v_phys_after,
    v_item.unit_of_measure,
    COALESCE(trim(p_batch_number), ''),
    p_production_date,
    p_expiry_date,
    '',
    'stock_receipt',
    v_receipt_id,
    v_receipt_num,
    v_idem_key,
    COALESCE(NULLIF(trim(p_notes), ''), COALESCE(NULLIF(trim(p_source_label), ''), 'Quick stock addition')),
    v_uid
  );

  INSERT INTO public.audit_logs (
    user_id, user_email, user_name, action, document_type, document_id, document_number,
    old_values, new_values, details
  ) VALUES (
    v_uid, v_email, v_name,
    'QUICK_ADD_STOCK',
    'stock_receipt', v_receipt_id, v_receipt_num,
    jsonb_build_object('item_code', v_item.item_code, 'balance_before', v_phys_before),
    jsonb_build_object('item_code', v_item.item_code, 'added_quantity', v_base_qty, 'balance_after', v_phys_after),
    'Quick stock receipt posted directly on existing item ' || v_item.item_code
  );

  RETURN jsonb_build_object(
    'success', true,
    'receipt_id', v_receipt_id,
    'receipt_number', v_receipt_num,
    'movement_number', v_mov_num,
    'balance_before', v_phys_before,
    'balance_after', v_phys_after
  );
END;
$$;

-- Grants for all new RPCs
GRANT EXECUTE ON FUNCTION public.save_issue_request_atomic(UUID, DATE, UUID, UUID, TEXT, TEXT, JSONB, TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_and_post_stock_issue(UUID, TEXT, DATE, UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_stock_issue_draft(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_item_with_opening_balance(JSONB, JSONB, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.quick_add_item_stock(UUID, UUID, NUMERIC, TEXT, NUMERIC, UUID, TEXT, TEXT, TEXT, DATE, DATE, UUID, DATE, TEXT, JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';
