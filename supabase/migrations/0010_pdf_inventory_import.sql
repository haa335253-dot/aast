-- =============================================================================
-- AAST Hospital Inventory Management System - PDF Inventory Import Module
-- Supports: Custom Confirmed Categories, Documented PDF Import Batches,
-- Row-Level Review Persistence, Duplicate File/Data Guards, & Atomic Commit
-- =============================================================================

-- 1. Item Categories Registry (7 core institutional categories + user-confirmed categories)
CREATE TABLE IF NOT EXISTS public.item_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL DEFAULT '',
  name_en TEXT NOT NULL DEFAULT '',
  is_system BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.item_categories (name, name_ar, name_en, is_system) VALUES
  ('Medical Supplies', 'المستلزمات الطبية', 'Medical Supplies', true),
  ('Medical Consumables', 'المستهلكات الطبية', 'Medical Consumables', true),
  ('Non-Medical Consumables', 'المستهلكات غير الطبية', 'Non-Medical Consumables', true),
  ('Medical Equipment', 'الأجهزة الطبية', 'Medical Equipment', true),
  ('Administrative Supplies', 'الأدوات الإدارية والمكتبية', 'Administrative Supplies', true),
  ('Maintenance & Spare Parts', 'الصيانة وقطع الغيار', 'Maintenance & Spare Parts', true),
  ('Office Furniture', 'الأثاث المكتبي', 'Office Furniture', true)
ON CONFLICT (name) DO NOTHING;

-- Relax hardcoded 7-value CHECK on public.items.main_category so confirmed custom categories work cleanly
DO $$
DECLARE
  v_constraint TEXT;
BEGIN
  SELECT c.conname INTO v_constraint
  FROM pg_constraint c
  JOIN pg_class t ON c.conrelid = t.oid
  JOIN pg_namespace n ON t.relnamespace = n.oid
  WHERE n.nspname = 'public'
    AND t.relname = 'items'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%main_category%';

  IF v_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.items DROP CONSTRAINT %I', v_constraint);
  END IF;
END $$;

ALTER TABLE public.items
  DROP CONSTRAINT IF EXISTS items_main_category_nonempty_check;

ALTER TABLE public.items
  ADD CONSTRAINT items_main_category_nonempty_check
  CHECK (length(trim(COALESCE(main_category, ''))) > 0);

-- 2. PDF Import Sequence & Document Tables
CREATE SEQUENCE IF NOT EXISTS public.pdf_import_seq START 1;

CREATE OR REPLACE FUNCTION public.generate_pdf_import_number()
RETURNS TEXT
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN 'PDF-IMP-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.pdf_import_seq')::text, 6, '0');
END;
$$;

CREATE TABLE IF NOT EXISTS public.pdf_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  import_number TEXT NOT NULL UNIQUE DEFAULT public.generate_pdf_import_number(),
  file_name TEXT NOT NULL,
  file_size BIGINT NOT NULL DEFAULT 0,
  file_hash TEXT NOT NULL,
  page_count INT NOT NULL DEFAULT 0,
  storage_path TEXT NOT NULL DEFAULT '',
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  import_mode TEXT NOT NULL CHECK (import_mode IN ('opening_balance', 'receiving')),
  supplier_id UUID REFERENCES public.suppliers(id) ON DELETE SET NULL,
  source_label TEXT NOT NULL DEFAULT '',
  document_date DATE NOT NULL DEFAULT CURRENT_DATE,
  extraction_method TEXT NOT NULL DEFAULT 'text' CHECK (extraction_method IN ('text', 'ocr', 'mixed')),
  total_rows INT NOT NULL DEFAULT 0,
  new_items_count INT NOT NULL DEFAULT 0,
  existing_matched_count INT NOT NULL DEFAULT 0,
  excluded_count INT NOT NULL DEFAULT 0,
  imported_count INT NOT NULL DEFAULT 0,
  failed_count INT NOT NULL DEFAULT 0,
  total_quantity NUMERIC(14, 3) NOT NULL DEFAULT 0,
  linked_receipt_id UUID REFERENCES public.stock_receipts(id) ON DELETE SET NULL,
  linked_receipt_number TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK (
    status IN ('pending_review', 'processing', 'completed', 'partial', 'failed', 'cancelled')
  ),
  notes TEXT NOT NULL DEFAULT '',
  errors_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
  imported_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  imported_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  posted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_pdf_import_batches_hash ON public.pdf_import_batches(file_hash);
CREATE INDEX IF NOT EXISTS idx_pdf_import_batches_created_at ON public.pdf_import_batches(created_at DESC);

CREATE TABLE IF NOT EXISTS public.pdf_import_rows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.pdf_import_batches(id) ON DELETE CASCADE,
  row_index INT NOT NULL,
  pdf_page INT NOT NULL DEFAULT 1,
  raw_text TEXT NOT NULL DEFAULT '',
  item_code TEXT NOT NULL DEFAULT '',
  barcode TEXT NOT NULL DEFAULT '',
  name_ar TEXT NOT NULL DEFAULT '',
  name_en TEXT NOT NULL DEFAULT '',
  raw_category TEXT NOT NULL DEFAULT '',
  mapped_category TEXT NOT NULL DEFAULT '',
  subcategory TEXT NOT NULL DEFAULT '',
  unit_of_measure TEXT NOT NULL DEFAULT '',
  quantity NUMERIC(14, 3) NOT NULL DEFAULT 0,
  batch_number TEXT NOT NULL DEFAULT '',
  expiry_date DATE,
  extra_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  ocr_confidence NUMERIC(5, 2),
  needs_review BOOLEAN NOT NULL DEFAULT false,
  match_status TEXT NOT NULL DEFAULT 'new_item' CHECK (
    match_status IN ('matched_existing', 'new_item', 'ambiguous', 'excluded')
  ),
  matched_item_id UUID REFERENCES public.items(id) ON DELETE SET NULL,
  matched_by TEXT NOT NULL DEFAULT '',
  row_status TEXT NOT NULL DEFAULT 'pending' CHECK (
    row_status IN ('pending', 'created_and_stocked', 'linked_and_stocked', 'excluded', 'failed')
  ),
  error_message TEXT NOT NULL DEFAULT '',
  movement_id UUID REFERENCES public.stock_movements(id) ON DELETE SET NULL,
  movement_number TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (batch_id, row_index)
);

CREATE INDEX IF NOT EXISTS idx_pdf_import_rows_batch ON public.pdf_import_rows(batch_id, row_index);

-- 3. Enable RLS & Policies
ALTER TABLE public.item_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pdf_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pdf_import_rows ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_item_categories" ON public.item_categories;
CREATE POLICY "read_item_categories" ON public.item_categories
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "manage_item_categories" ON public.item_categories;
CREATE POLICY "manage_item_categories" ON public.item_categories
  FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'));

DROP POLICY IF EXISTS "read_pdf_import_batches" ON public.pdf_import_batches;
CREATE POLICY "read_pdf_import_batches" ON public.pdf_import_batches
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "insert_pdf_import_batches" ON public.pdf_import_batches;
CREATE POLICY "insert_pdf_import_batches" ON public.pdf_import_batches
  FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'));

DROP POLICY IF EXISTS "update_pdf_import_batches" ON public.pdf_import_batches;
CREATE POLICY "update_pdf_import_batches" ON public.pdf_import_batches
  FOR UPDATE TO authenticated
  USING (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND status IN ('pending_review', 'failed')
  )
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
  );

DROP POLICY IF EXISTS "read_pdf_import_rows" ON public.pdf_import_rows;
CREATE POLICY "read_pdf_import_rows" ON public.pdf_import_rows
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "manage_pdf_import_rows" ON public.pdf_import_rows;
CREATE POLICY "manage_pdf_import_rows" ON public.pdf_import_rows
  FOR ALL TO authenticated
  USING (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND EXISTS (
      SELECT 1 FROM public.pdf_import_batches b
      WHERE b.id = batch_id AND b.status IN ('pending_review', 'failed')
    )
  )
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND EXISTS (
      SELECT 1 FROM public.pdf_import_batches b
      WHERE b.id = batch_id AND b.status IN ('pending_review', 'failed')
    )
  );

-- 4. RPC: Create Confirmed Item Category
CREATE OR REPLACE FUNCTION public.create_confirmed_item_category(
  p_name TEXT,
  p_name_ar TEXT DEFAULT '',
  p_name_en TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID;
  v_role TEXT;
  v_clean_name TEXT;
  v_cat public.item_categories%ROWTYPE;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT role INTO v_role FROM public.user_profiles WHERE id = v_uid AND is_active = true;
  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'warehouse_manager', 'storekeeper') THEN
    RAISE EXCEPTION 'Unauthorized: role % cannot create categories', COALESCE(v_role, 'none');
  END IF;

  v_clean_name := trim(COALESCE(p_name, ''));
  IF v_clean_name = '' THEN
    RAISE EXCEPTION 'Category name is required';
  END IF;

  INSERT INTO public.item_categories (name, name_ar, name_en, is_system, created_by)
  VALUES (
    v_clean_name,
    COALESCE(NULLIF(trim(p_name_ar), ''), v_clean_name),
    COALESCE(NULLIF(trim(p_name_en), ''), v_clean_name),
    false,
    v_uid
  )
  ON CONFLICT (name) DO UPDATE SET
    name_ar = COALESCE(NULLIF(trim(EXCLUDED.name_ar), ''), public.item_categories.name_ar),
    name_en = COALESCE(NULLIF(trim(EXCLUDED.name_en), ''), public.item_categories.name_en)
  RETURNING * INTO v_cat;

  RETURN jsonb_build_object(
    'success', true,
    'category', to_jsonb(v_cat)
  );
END;
$$;

-- 5. RPC: Atomic Commit of a Documented PDF Import Batch (All-or-Nothing)
CREATE OR REPLACE FUNCTION public.commit_pdf_import_batch(
  p_batch_id UUID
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
  v_batch public.pdf_import_batches%ROWTYPE;
  v_row public.pdf_import_rows%ROWTYPE;
  v_item public.items%ROWTYPE;
  v_target_item_id UUID;
  v_receipt_id UUID;
  v_receipt_num TEXT := '';
  v_receipt_item_id UUID;
  v_batch_id UUID;
  v_avail NUMERIC(14, 3);
  v_res NUMERIC(14, 3);
  v_phys_before NUMERIC(14, 3);
  v_phys_after NUMERIC(14, 3);
  v_mov_id UUID;
  v_mov_num TEXT;
  v_idem_key TEXT;
  v_new_items INT := 0;
  v_linked_items INT := 0;
  v_excluded INT := 0;
  v_imported INT := 0;
  v_total_qty NUMERIC(14, 3) := 0;
  v_included_count INT := 0;
  v_has_batch_col BOOLEAN;
  v_has_expiry_col BOOLEAN;
  v_attachments JSONB := '[]'::jsonb;
  v_clean_code TEXT;
  v_clean_barcode TEXT;
  v_clean_cat TEXT;
  v_clean_uom TEXT;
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
    RAISE EXCEPTION 'Unauthorized: role % cannot commit PDF inventory imports', COALESCE(v_role, 'none');
  END IF;

  SELECT * INTO v_batch FROM public.pdf_import_batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PDF import batch not found';
  END IF;

  IF v_batch.status IN ('completed', 'processing') THEN
    RAISE EXCEPTION 'DUPLICATE_IMPORT_COMMIT: PDF import % has already been posted (status: %)', v_batch.import_number, v_batch.status;
  END IF;

  IF v_batch.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cancelled PDF import % cannot be committed', v_batch.import_number;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = v_batch.warehouse_id) THEN
    RAISE EXCEPTION 'Selected warehouse does not exist';
  END IF;

  -- Mark processing inside this transaction lock
  UPDATE public.pdf_import_batches SET status = 'processing' WHERE id = p_batch_id;

  -- Pre-flight check: count included rows and reject unresolved ambiguities before any mutation
  SELECT count(*) INTO v_included_count
  FROM public.pdf_import_rows
  WHERE batch_id = p_batch_id AND match_status <> 'excluded';

  IF v_included_count = 0 THEN
    RAISE EXCEPTION 'No included rows to import in batch %', v_batch.import_number;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.pdf_import_rows
    WHERE batch_id = p_batch_id AND match_status = 'ambiguous'
  ) THEN
    RAISE EXCEPTION 'Unresolved ambiguous item matches remain. Resolve every ambiguous row before committing.';
  END IF;

  -- If importing as Receiving, create ONE documented posted stock_receipts header linked to the PDF
  IF v_batch.import_mode = 'receiving' THEN
    v_receipt_num := public.generate_receipt_number();
    IF COALESCE(trim(v_batch.storage_path), '') <> '' THEN
      v_attachments := jsonb_build_array(
        jsonb_build_object(
          'name', v_batch.file_name,
          'path', v_batch.storage_path,
          'size', v_batch.file_size,
          'contentType', 'application/pdf',
          'uploadedAt', COALESCE(v_batch.created_at, NOW())
        )
      );
    END IF;

    INSERT INTO public.stock_receipts (
      receipt_number, receipt_date, supplier_id, source_label, warehouse_id,
      reference_number, received_by, posted_by, posted_at,
      notes, attachments, status, created_by
    ) VALUES (
      v_receipt_num,
      COALESCE(v_batch.document_date, CURRENT_DATE),
      v_batch.supplier_id,
      COALESCE(NULLIF(trim(v_batch.source_label), ''), 'PDF Import ' || v_batch.import_number),
      v_batch.warehouse_id,
      v_batch.import_number,
      v_uid,
      v_uid,
      NOW(),
      COALESCE(NULLIF(trim(v_batch.notes), ''), 'Imported from PDF: ' || v_batch.file_name),
      v_attachments,
      'posted',
      v_uid
    )
    RETURNING id INTO v_receipt_id;
  END IF;

  FOR v_row IN
    SELECT * FROM public.pdf_import_rows
    WHERE batch_id = p_batch_id
    ORDER BY row_index ASC
    FOR UPDATE
  LOOP
    IF v_row.match_status = 'excluded' THEN
      UPDATE public.pdf_import_rows
      SET row_status = 'excluded', error_message = ''
      WHERE id = v_row.id;
      v_excluded := v_excluded + 1;
      CONTINUE;
    END IF;

    v_clean_code := trim(COALESCE(v_row.item_code, ''));
    v_clean_barcode := trim(COALESCE(v_row.barcode, ''));
    v_clean_cat := trim(COALESCE(v_row.mapped_category, ''));
    v_clean_uom := trim(COALESCE(v_row.unit_of_measure, ''));

    IF v_row.quantity < 0 THEN
      RAISE EXCEPTION 'Row % (PDF page %): Quantity cannot be negative (%)', v_row.row_index, v_row.pdf_page, v_row.quantity;
    END IF;

    IF v_batch.import_mode = 'receiving' AND v_row.quantity <= 0 THEN
      RAISE EXCEPTION 'Row % (PDF page %): Receiving import requires quantity > 0 for item %', v_row.row_index, v_row.pdf_page, COALESCE(NULLIF(v_clean_code, ''), v_row.name_ar, v_row.name_en);
    END IF;

    IF v_row.expiry_date IS NOT NULL AND v_row.quantity > 0 AND v_row.expiry_date <= CURRENT_DATE THEN
      RAISE EXCEPTION 'Row % (PDF page %): Cannot import expired batch (%) into active stock', v_row.row_index, v_row.pdf_page, v_row.expiry_date;
    END IF;

    IF v_row.match_status = 'matched_existing' THEN
      IF v_row.matched_item_id IS NULL THEN
        RAISE EXCEPTION 'Row % (PDF page %): Matched item reference is missing', v_row.row_index, v_row.pdf_page;
      END IF;
      SELECT * INTO v_item FROM public.items WHERE id = v_row.matched_item_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Row % (PDF page %): Matched item no longer exists in catalog', v_row.row_index, v_row.pdf_page;
      END IF;
      v_target_item_id := v_item.id;
      v_linked_items := v_linked_items + 1;
    ELSE
      -- Creating new item master (never guesses missing required catalog fields)
      IF v_clean_code = '' THEN
        RAISE EXCEPTION 'Row % (PDF page %): Item Code is required to create a new item', v_row.row_index, v_row.pdf_page;
      END IF;
      IF trim(COALESCE(v_row.name_ar, '')) = '' AND trim(COALESCE(v_row.name_en, '')) = '' THEN
        RAISE EXCEPTION 'Row % (PDF page %): Arabic or English Item Name is required for code %', v_row.row_index, v_row.pdf_page, v_clean_code;
      END IF;
      IF v_clean_cat = '' THEN
        RAISE EXCEPTION 'Row % (PDF page %): Category is required for new item %', v_row.row_index, v_row.pdf_page, v_clean_code;
      END IF;
      IF v_clean_uom = '' THEN
        RAISE EXCEPTION 'Row % (PDF page %): Unit of Measure is required for new item %', v_row.row_index, v_row.pdf_page, v_clean_code;
      END IF;

      IF EXISTS (SELECT 1 FROM public.items WHERE lower(trim(item_code)) = lower(v_clean_code)) THEN
        RAISE EXCEPTION 'Row % (PDF page %): Item code % already exists in catalog. Link it to the existing item instead of creating a duplicate.', v_row.row_index, v_row.pdf_page, v_clean_code;
      END IF;

      IF v_clean_barcode <> '' AND EXISTS (SELECT 1 FROM public.items WHERE lower(trim(barcode)) = lower(v_clean_barcode)) THEN
        RAISE EXCEPTION 'Row % (PDF page %): Barcode % already exists in catalog. Link it to the existing item instead of creating a duplicate.', v_row.row_index, v_row.pdf_page, v_clean_barcode;
      END IF;

      -- Ensure category exists in registry (user confirmed in UI)
      INSERT INTO public.item_categories (name, name_ar, name_en, is_system, created_by)
      VALUES (v_clean_cat, v_clean_cat, v_clean_cat, false, v_uid)
      ON CONFLICT (name) DO NOTHING;

      v_has_batch_col := trim(COALESCE(v_row.batch_number, '')) <> '';
      v_has_expiry_col := v_row.expiry_date IS NOT NULL;

      INSERT INTO public.items (
        item_code, barcode, name_ar, name_en, main_category, subcategory,
        unit_of_measure, is_batch_tracked, is_expiry_tracked, status, created_by
      ) VALUES (
        v_clean_code,
        v_clean_barcode,
        COALESCE(NULLIF(trim(v_row.name_ar), ''), trim(v_row.name_en)),
        COALESCE(NULLIF(trim(v_row.name_en), ''), trim(v_row.name_ar)),
        v_clean_cat,
        COALESCE(trim(v_row.subcategory), ''),
        v_clean_uom,
        v_has_batch_col,
        v_has_expiry_col,
        'active',
        v_uid
      )
      RETURNING * INTO v_item;

      INSERT INTO public.item_units (item_id, unit_name, conversion_factor, barcode, is_default)
      VALUES (v_item.id, v_clean_uom, 1, v_clean_barcode, true)
      ON CONFLICT (item_id, unit_name) DO NOTHING;

      v_target_item_id := v_item.id;
      v_new_items := v_new_items + 1;
    END IF;

    v_mov_id := NULL;
    v_mov_num := '';

    IF v_row.quantity > 0 THEN
      IF v_batch.import_mode = 'receiving' THEN
        INSERT INTO public.stock_receipt_items (
          receipt_id, item_id, quantity, unit, conversion_factor,
          batch_number, expiry_date, serial_number,
          storage_location_id, accepted_quantity, rejected_quantity, rejection_reason
        ) VALUES (
          v_receipt_id,
          v_target_item_id,
          v_row.quantity,
          COALESCE(NULLIF(v_clean_uom, ''), v_item.unit_of_measure),
          1,
          COALESCE(trim(v_row.batch_number), ''),
          v_row.expiry_date,
          '',
          NULL,
          v_row.quantity,
          0,
          ''
        )
        RETURNING id INTO v_receipt_item_id;
      END IF;

      INSERT INTO public.inventory_batches (
        warehouse_id, item_id, storage_location_id, batch_number, expiry_date, serial_number,
        available_quantity, last_movement_at
      ) VALUES (
        v_batch.warehouse_id,
        v_target_item_id,
        NULL,
        COALESCE(trim(v_row.batch_number), ''),
        v_row.expiry_date,
        '',
        v_row.quantity,
        NOW()
      )
      ON CONFLICT (warehouse_id, item_id, location_key, batch_number, serial_number)
      DO UPDATE SET
        available_quantity = public.inventory_batches.available_quantity + EXCLUDED.available_quantity,
        expiry_date = COALESCE(EXCLUDED.expiry_date, public.inventory_batches.expiry_date),
        last_movement_at = NOW()
      RETURNING id INTO v_batch_id;

      INSERT INTO public.inventory_balances (warehouse_id, item_id, available_quantity, reserved_quantity)
      VALUES (v_batch.warehouse_id, v_target_item_id, 0, 0)
      ON CONFLICT (warehouse_id, item_id) DO NOTHING;

      SELECT available_quantity, reserved_quantity INTO v_avail, v_res
      FROM public.inventory_balances
      WHERE warehouse_id = v_batch.warehouse_id AND item_id = v_target_item_id
      FOR UPDATE;

      v_phys_before := v_avail + v_res;
      v_phys_after := v_phys_before + v_row.quantity;

      UPDATE public.inventory_balances
      SET available_quantity = available_quantity + v_row.quantity,
          updated_at = NOW()
      WHERE warehouse_id = v_batch.warehouse_id AND item_id = v_target_item_id;

      v_idem_key := 'PDF-' || upper(v_batch.import_mode) || '-' || p_batch_id::text || '-ROW-' || v_row.row_index::text;
      v_mov_num := 'MOV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('public.stock_movement_seq')::text, 6, '0');

      INSERT INTO public.stock_movements (
        movement_number, warehouse_id, item_id, batch_id, storage_location_id,
        movement_type, quantity_change, balance_before, balance_after,
        unit, batch_number, expiry_date, serial_number,
        reference_type, reference_id, reference_number, idempotency_key, notes, performed_by
      ) VALUES (
        v_mov_num,
        v_batch.warehouse_id,
        v_target_item_id,
        v_batch_id,
        NULL,
        v_batch.import_mode,
        v_row.quantity,
        v_phys_before,
        v_phys_after,
        v_item.unit_of_measure,
        COALESCE(trim(v_row.batch_number), ''),
        v_row.expiry_date,
        '',
        CASE WHEN v_batch.import_mode = 'receiving' THEN 'stock_receipt' ELSE 'pdf_import' END,
        CASE WHEN v_batch.import_mode = 'receiving' THEN v_receipt_id ELSE p_batch_id END,
        CASE WHEN v_batch.import_mode = 'receiving' THEN v_receipt_num ELSE v_batch.import_number END,
        v_idem_key,
        'PDF Import ' || v_batch.import_number || ' (Page ' || v_row.pdf_page || '): ' || v_batch.file_name,
        v_uid
      )
      RETURNING id INTO v_mov_id;

      v_total_qty := v_total_qty + v_row.quantity;
    END IF;

    UPDATE public.pdf_import_rows
    SET
      matched_item_id = v_target_item_id,
      row_status = CASE WHEN v_row.match_status = 'matched_existing' THEN 'linked_and_stocked' ELSE 'created_and_stocked' END,
      error_message = '',
      movement_id = v_mov_id,
      movement_number = v_mov_num
    WHERE id = v_row.id;

    v_imported := v_imported + 1;
  END LOOP;

  UPDATE public.pdf_import_batches
  SET
    new_items_count = v_new_items,
    existing_matched_count = v_linked_items,
    excluded_count = v_excluded,
    imported_count = v_imported,
    failed_count = 0,
    total_quantity = v_total_qty,
    linked_receipt_id = v_receipt_id,
    linked_receipt_number = v_receipt_num,
    status = 'completed',
    imported_by = v_uid,
    imported_by_name = v_name,
    posted_at = NOW()
  WHERE id = p_batch_id;

  INSERT INTO public.audit_logs (
    user_id, user_email, user_name, action, document_type, document_id, document_number,
    new_values, details
  ) VALUES (
    v_uid, v_email, v_name,
    'COMMIT_PDF_IMPORT',
    'pdf_import_batch', p_batch_id, v_batch.import_number,
    jsonb_build_object(
      'file_name', v_batch.file_name,
      'file_hash', v_batch.file_hash,
      'import_mode', v_batch.import_mode,
      'new_items', v_new_items,
      'linked_items', v_linked_items,
      'excluded', v_excluded,
      'total_quantity', v_total_qty,
      'linked_receipt_number', v_receipt_num
    ),
    'PDF inventory import committed (' || v_batch.import_mode || ') from ' || v_batch.file_name
  );

  RETURN jsonb_build_object(
    'success', true,
    'batch_id', p_batch_id,
    'import_number', v_batch.import_number,
    'status', 'completed',
    'new_items_count', v_new_items,
    'existing_matched_count', v_linked_items,
    'excluded_count', v_excluded,
    'imported_count', v_imported,
    'total_quantity', v_total_qty,
    'linked_receipt_id', v_receipt_id,
    'linked_receipt_number', v_receipt_num
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.generate_pdf_import_number() TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_confirmed_item_category(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.commit_pdf_import_batch(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
