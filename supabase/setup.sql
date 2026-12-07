-- =============================================================================
-- AAST Hospital Inventory Management System - Complete Idempotent Setup Script
-- Run this file ONCE in the Supabase SQL Editor (or via npm run db:setup).
-- Safe against existing data: uses IF NOT EXISTS & ON CONFLICT DO NOTHING.
-- =============================================================================

-- >>> BEGIN 0001_aast_inventory_schema.sql <<<
-- =============================================================================
-- AAST Hospital Inventory Management System - Phase 1 Schema
-- Arab Academy for Science, Technology & Maritime Transport Hospital
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Warehouses (starts with 1 Central Warehouse, extensible for future warehouses)
CREATE TABLE IF NOT EXISTS public.warehouses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_code TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  location_description TEXT DEFAULT '',
  is_central BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Storage Locations (Zones, Racks, Shelves, Bins inside warehouses)
CREATE TABLE IF NOT EXISTS public.storage_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  location_code TEXT NOT NULL,
  zone TEXT NOT NULL DEFAULT '',
  rack TEXT NOT NULL DEFAULT '',
  shelf TEXT NOT NULL DEFAULT '',
  bin TEXT NOT NULL DEFAULT '',
  storage_condition TEXT NOT NULL DEFAULT 'ambient',
  description TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (warehouse_id, location_code)
);

-- 3. Hospital Departments (no hardcoded hospital departments; user-managed/importable)
CREATE TABLE IF NOT EXISTS public.departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_code TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  department_type TEXT NOT NULL DEFAULT 'clinical',
  manager_name TEXT DEFAULT '',
  contact_info TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. User Profiles linked to Supabase Auth
CREATE TABLE IF NOT EXISTS public.user_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name_ar TEXT NOT NULL DEFAULT '',
  full_name_en TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (
    role IN (
      'super_admin',
      'warehouse_manager',
      'storekeeper',
      'approver',
      'department_user',
      'auditor'
    )
  ),
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  phone TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Suppliers (master records without financial ledger)
CREATE TABLE IF NOT EXISTS public.suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  contact_person TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  address TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Items Master Catalog
CREATE TABLE IF NOT EXISTS public.items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_code TEXT NOT NULL UNIQUE,
  barcode TEXT DEFAULT '',
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  main_category TEXT NOT NULL CHECK (
    main_category IN (
      'Medical Supplies',
      'Medical Consumables',
      'Non-Medical Consumables',
      'Medical Equipment',
      'Administrative Supplies',
      'Maintenance & Spare Parts',
      'Office Furniture'
    )
  ),
  subcategory TEXT DEFAULT '',
  description TEXT DEFAULT '',
  unit_of_measure TEXT NOT NULL,
  manufacturer TEXT DEFAULT '',
  model_number TEXT DEFAULT '',
  min_stock_level NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (min_stock_level >= 0),
  max_stock_level NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (max_stock_level >= 0),
  reorder_level NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  is_batch_tracked BOOLEAN NOT NULL DEFAULT false,
  is_expiry_tracked BOOLEAN NOT NULL DEFAULT false,
  is_serialized BOOLEAN NOT NULL DEFAULT false,
  storage_requirements TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Additional Units of Measure per Item
CREATE TABLE IF NOT EXISTS public.item_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  unit_name TEXT NOT NULL,
  conversion_factor NUMERIC(14, 4) NOT NULL DEFAULT 1 CHECK (conversion_factor > 0),
  barcode TEXT DEFAULT '',
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (item_id, unit_name)
);

-- 8. Stock Receiving Header
CREATE TABLE IF NOT EXISTS public.stock_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number TEXT NOT NULL UNIQUE,
  receipt_date DATE NOT NULL DEFAULT CURRENT_DATE,
  supplier_id UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  reference_number TEXT DEFAULT '',
  received_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  approved_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  posted_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  posted_at TIMESTAMPTZ,
  notes TEXT DEFAULT '',
  rejection_reason TEXT DEFAULT '',
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'pending_approval', 'approved', 'posted', 'rejected', 'cancelled')
  ),
  created_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Stock Receiving Line Items
CREATE TABLE IF NOT EXISTS public.stock_receipt_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id UUID NOT NULL REFERENCES public.stock_receipts(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE RESTRICT,
  quantity NUMERIC(14, 3) NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL,
  conversion_factor NUMERIC(14, 4) NOT NULL DEFAULT 1 CHECK (conversion_factor > 0),
  batch_number TEXT NOT NULL DEFAULT '',
  expiry_date DATE,
  serial_number TEXT NOT NULL DEFAULT '',
  storage_location_id UUID REFERENCES public.storage_locations(id) ON DELETE SET NULL,
  accepted_quantity NUMERIC(14, 3) NOT NULL CHECK (accepted_quantity >= 0),
  rejected_quantity NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (rejected_quantity >= 0),
  rejection_reason TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (accepted_quantity + rejected_quantity = quantity)
);

-- 10. Inventory Batches (FEFO & Quarantine isolation)
CREATE TABLE IF NOT EXISTS public.inventory_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE RESTRICT,
  storage_location_id UUID REFERENCES public.storage_locations(id) ON DELETE SET NULL,
  location_key TEXT GENERATED ALWAYS AS (COALESCE(storage_location_id::text, 'NONE')) STORED,
  batch_number TEXT NOT NULL DEFAULT '',
  expiry_date DATE,
  serial_number TEXT NOT NULL DEFAULT '',
  available_quantity NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (available_quantity >= 0),
  reserved_quantity NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0),
  quarantined_quantity NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (quarantined_quantity >= 0),
  last_movement_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (warehouse_id, item_id, location_key, batch_number, serial_number)
);

-- 11. Aggregated Inventory Balances (kept strictly consistent with stock_movements)
CREATE TABLE IF NOT EXISTS public.inventory_balances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE RESTRICT,
  available_quantity NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (available_quantity >= 0),
  reserved_quantity NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0),
  total_quantity NUMERIC(14, 3) GENERATED ALWAYS AS (available_quantity + reserved_quantity) STORED,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (warehouse_id, item_id)
);

-- 12. Immutable Stock Movements Ledger
CREATE TABLE IF NOT EXISTS public.stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  movement_number TEXT NOT NULL UNIQUE,
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE RESTRICT,
  batch_id UUID REFERENCES public.inventory_batches(id) ON DELETE RESTRICT,
  storage_location_id UUID REFERENCES public.storage_locations(id) ON DELETE SET NULL,
  movement_type TEXT NOT NULL CHECK (
    movement_type IN ('receiving', 'opening_balance', 'reversal', 'adjustment_in', 'adjustment_out')
  ),
  quantity_change NUMERIC(14, 3) NOT NULL,
  balance_before NUMERIC(14, 3) NOT NULL CHECK (balance_before >= 0),
  balance_after NUMERIC(14, 3) NOT NULL CHECK (balance_after >= 0),
  unit TEXT NOT NULL,
  batch_number TEXT NOT NULL DEFAULT '',
  expiry_date DATE,
  serial_number TEXT NOT NULL DEFAULT '',
  reference_type TEXT NOT NULL,
  reference_id UUID,
  reference_number TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT UNIQUE,
  notes TEXT DEFAULT '',
  performed_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. Immutable Audit Log
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID,
  user_email TEXT DEFAULT '',
  user_name TEXT DEFAULT '',
  action TEXT NOT NULL,
  document_type TEXT NOT NULL,
  document_id UUID,
  document_number TEXT DEFAULT '',
  old_values JSONB,
  new_values JSONB,
  details TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. Excel Import Batches History
CREATE TABLE IF NOT EXISTS public.import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name TEXT NOT NULL,
  import_type TEXT NOT NULL CHECK (import_type IN ('items', 'items_and_opening_balances', 'departments', 'suppliers')),
  total_rows INTEGER NOT NULL DEFAULT 0,
  inserted_items INTEGER NOT NULL DEFAULT 0,
  updated_items INTEGER NOT NULL DEFAULT 0,
  opening_balances_posted INTEGER NOT NULL DEFAULT 0,
  skipped_duplicates INTEGER NOT NULL DEFAULT 0,
  error_rows INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'partial', 'failed')),
  errors_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
  imported_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Performance Indexes
CREATE INDEX IF NOT EXISTS idx_items_code ON public.items(item_code);
CREATE INDEX IF NOT EXISTS idx_items_barcode ON public.items(barcode);
CREATE INDEX IF NOT EXISTS idx_items_category ON public.items(main_category);
CREATE INDEX IF NOT EXISTS idx_storage_locations_wh ON public.storage_locations(warehouse_id);
CREATE INDEX IF NOT EXISTS idx_receipts_status_date ON public.stock_receipts(status, receipt_date DESC);
CREATE INDEX IF NOT EXISTS idx_receipt_items_receipt ON public.stock_receipt_items(receipt_id);
CREATE INDEX IF NOT EXISTS idx_batches_fefo ON public.inventory_batches(warehouse_id, item_id, expiry_date ASC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_balances_item ON public.inventory_balances(item_id);
CREATE INDEX IF NOT EXISTS idx_movements_item_date ON public.stock_movements(item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_movements_ref ON public.stock_movements(reference_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON public.audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_doc ON public.audit_logs(document_type, document_number);

-- Seed the single initial Central Warehouse (idempotent)
INSERT INTO public.warehouses (warehouse_code, name_ar, name_en, location_description, is_central, status)
VALUES (
  'WH-CENTRAL',
  'المخزن المركزي لمستشفى الأكاديمية',
  'AAST Hospital Central Warehouse',
  'Central Medical & General Supplies Store',
  true,
  'active'
)
ON CONFLICT (warehouse_code) DO NOTHING;


-- >>> BEGIN 0002_rls_and_security.sql <<<
-- =============================================================================
-- AAST Hospital Inventory Management System - RLS Policies & Immutability Guards
-- =============================================================================

-- Helper functions for RLS evaluation
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.user_profiles WHERE id = auth.uid() AND is_active = true LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_profiles WHERE id = auth.uid() AND is_active = true
  );
$$;

-- Updated_at trigger helper
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- Immutability triggers for stock_movements and audit_logs
CREATE OR REPLACE FUNCTION public.prevent_immutable_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Operation forbidden: % records are immutable and cannot be modified or deleted.', TG_TABLE_NAME;
END;
$$;

DROP TRIGGER IF EXISTS trg_stock_movements_immutable ON public.stock_movements;
CREATE TRIGGER trg_stock_movements_immutable
  BEFORE UPDATE OR DELETE ON public.stock_movements
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_mutation();

-- Updated_at triggers
DROP TRIGGER IF EXISTS trg_warehouses_updated ON public.warehouses;
CREATE TRIGGER trg_warehouses_updated BEFORE UPDATE ON public.warehouses FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_locations_updated ON public.storage_locations;
CREATE TRIGGER trg_locations_updated BEFORE UPDATE ON public.storage_locations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_departments_updated ON public.departments;
CREATE TRIGGER trg_departments_updated BEFORE UPDATE ON public.departments FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_users_updated ON public.user_profiles;
CREATE TRIGGER trg_users_updated BEFORE UPDATE ON public.user_profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_suppliers_updated ON public.suppliers;
CREATE TRIGGER trg_suppliers_updated BEFORE UPDATE ON public.suppliers FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_items_updated ON public.items;
CREATE TRIGGER trg_items_updated BEFORE UPDATE ON public.items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_receipts_updated ON public.stock_receipts;
CREATE TRIGGER trg_receipts_updated BEFORE UPDATE ON public.stock_receipts FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Enable RLS on all tables
ALTER TABLE public.warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.item_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_receipt_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_batches ENABLE ROW LEVEL SECURITY;

-- Policies: user_profiles
DROP POLICY IF EXISTS "users_read_profiles" ON public.user_profiles;
CREATE POLICY "users_read_profiles" ON public.user_profiles
  FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper', 'approver', 'auditor')
  );

DROP POLICY IF EXISTS "admin_manage_profiles" ON public.user_profiles;
CREATE POLICY "admin_manage_profiles" ON public.user_profiles
  FOR ALL TO authenticated
  USING (public.current_user_role() = 'super_admin')
  WITH CHECK (public.current_user_role() = 'super_admin');

-- Policies: warehouses
DROP POLICY IF EXISTS "active_read_warehouses" ON public.warehouses;
CREATE POLICY "active_read_warehouses" ON public.warehouses
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "admin_manage_warehouses" ON public.warehouses;
CREATE POLICY "admin_manage_warehouses" ON public.warehouses
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('super_admin', 'warehouse_manager'))
  WITH CHECK (public.current_user_role() IN ('super_admin', 'warehouse_manager'));

-- Policies: storage_locations
DROP POLICY IF EXISTS "active_read_locations" ON public.storage_locations;
CREATE POLICY "active_read_locations" ON public.storage_locations
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "warehouse_manage_locations" ON public.storage_locations;
CREATE POLICY "warehouse_manage_locations" ON public.storage_locations
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'))
  WITH CHECK (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'));

-- Policies: departments
DROP POLICY IF EXISTS "active_read_departments" ON public.departments;
CREATE POLICY "active_read_departments" ON public.departments
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "manage_departments" ON public.departments;
CREATE POLICY "manage_departments" ON public.departments
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('super_admin', 'warehouse_manager'))
  WITH CHECK (public.current_user_role() IN ('super_admin', 'warehouse_manager'));

-- Policies: suppliers
DROP POLICY IF EXISTS "active_read_suppliers" ON public.suppliers;
CREATE POLICY "active_read_suppliers" ON public.suppliers
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "manage_suppliers" ON public.suppliers;
CREATE POLICY "manage_suppliers" ON public.suppliers
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'))
  WITH CHECK (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'));

-- Policies: items & item_units
DROP POLICY IF EXISTS "active_read_items" ON public.items;
CREATE POLICY "active_read_items" ON public.items
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "manage_items" ON public.items;
CREATE POLICY "manage_items" ON public.items
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'))
  WITH CHECK (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'));

DROP POLICY IF EXISTS "active_read_item_units" ON public.item_units;
CREATE POLICY "active_read_item_units" ON public.item_units
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "manage_item_units" ON public.item_units;
CREATE POLICY "manage_item_units" ON public.item_units
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'))
  WITH CHECK (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'));

-- Policies: stock_receipts & stock_receipt_items
DROP POLICY IF EXISTS "active_read_receipts" ON public.stock_receipts;
CREATE POLICY "active_read_receipts" ON public.stock_receipts
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "insert_draft_receipts" ON public.stock_receipts;
CREATE POLICY "insert_draft_receipts" ON public.stock_receipts
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND status IN ('draft', 'pending_approval')
    AND created_by = auth.uid()
  );

DROP POLICY IF EXISTS "update_receipts" ON public.stock_receipts;
CREATE POLICY "update_receipts" ON public.stock_receipts
  FOR UPDATE TO authenticated
  USING (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper', 'approver')
    AND status <> 'posted'
  )
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper', 'approver')
  );

DROP POLICY IF EXISTS "active_read_receipt_items" ON public.stock_receipt_items;
CREATE POLICY "active_read_receipt_items" ON public.stock_receipt_items
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "manage_receipt_items" ON public.stock_receipt_items;
CREATE POLICY "manage_receipt_items" ON public.stock_receipt_items
  FOR ALL TO authenticated
  USING (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND EXISTS (
      SELECT 1 FROM public.stock_receipts r
      WHERE r.id = receipt_id AND r.status IN ('draft', 'rejected')
    )
  )
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND EXISTS (
      SELECT 1 FROM public.stock_receipts r
      WHERE r.id = receipt_id AND r.status IN ('draft', 'rejected')
    )
  );

-- Policies: inventory_batches & inventory_balances (read-only directly; mutated via atomic RPCs)
DROP POLICY IF EXISTS "active_read_batches" ON public.inventory_batches;
CREATE POLICY "active_read_batches" ON public.inventory_batches
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "active_read_balances" ON public.inventory_balances;
CREATE POLICY "active_read_balances" ON public.inventory_balances
  FOR SELECT TO authenticated
  USING (public.is_active_user());

-- Policies: stock_movements (read + append only; never update/delete)
DROP POLICY IF EXISTS "active_read_movements" ON public.stock_movements;
CREATE POLICY "active_read_movements" ON public.stock_movements
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "block_update_movements" ON public.stock_movements;
CREATE POLICY "block_update_movements" ON public.stock_movements
  FOR UPDATE TO authenticated USING (false);

DROP POLICY IF EXISTS "block_delete_movements" ON public.stock_movements;
CREATE POLICY "block_delete_movements" ON public.stock_movements
  FOR DELETE TO authenticated USING (false);

-- Policies: audit_logs (read + append; never update/delete)
DROP POLICY IF EXISTS "active_read_audit" ON public.audit_logs;
CREATE POLICY "active_read_audit" ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "active_insert_audit" ON public.audit_logs;
CREATE POLICY "active_insert_audit" ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_active_user());

DROP POLICY IF EXISTS "block_update_audit" ON public.audit_logs;
CREATE POLICY "block_update_audit" ON public.audit_logs
  FOR UPDATE TO authenticated USING (false);

DROP POLICY IF EXISTS "block_delete_audit" ON public.audit_logs;
CREATE POLICY "block_delete_audit" ON public.audit_logs
  FOR DELETE TO authenticated USING (false);

-- Policies: import_batches
DROP POLICY IF EXISTS "active_read_imports" ON public.import_batches;
CREATE POLICY "active_read_imports" ON public.import_batches
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "manage_imports" ON public.import_batches;
CREATE POLICY "manage_imports" ON public.import_batches
  FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'));

-- Storage bucket & policies for receipt attachments
DO $$
BEGIN
  INSERT INTO storage.buckets (id, name, public, file_size_limit)
  VALUES ('receipt-attachments', 'receipt-attachments', false, 26214400)
  ON CONFLICT (id) DO NOTHING;

  DROP POLICY IF EXISTS "auth_read_receipt_attachments" ON storage.objects;
  CREATE POLICY "auth_read_receipt_attachments" ON storage.objects
    FOR SELECT TO authenticated
    USING (bucket_id = 'receipt-attachments' AND public.is_active_user());

  DROP POLICY IF EXISTS "auth_upload_receipt_attachments" ON storage.objects;
  CREATE POLICY "auth_upload_receipt_attachments" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
      bucket_id = 'receipt-attachments'
      AND public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    );
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'Skipping storage.objects policy update due to table ownership; bucket managed via Storage API.';
END $$;


-- >>> BEGIN 0003_transactional_rpcs.sql <<<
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


-- >>> BEGIN 0004_grants_and_schema_reload.sql <<<
-- =============================================================================
-- AAST Hospital Inventory Management System - Schema & Table Grants + Cache Reload
-- Ensures PostgreSQL role privileges exist alongside strict RLS policies
-- =============================================================================

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO postgres, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;

GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO postgres, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO postgres, service_role, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL PRIVILEGES ON TABLES TO postgres, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL PRIVILEGES ON SEQUENCES TO postgres, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO postgres, service_role, authenticated;

NOTIFY pgrst, 'reload schema';


-- >>> BEGIN 0005_phase2_schema.sql <<<
-- =============================================================================
-- AAST Hospital Inventory Management System - Phase 2 Schema
-- Issue Requests, Reservations, Issuing, Returns, Physical Counts, Adjustments,
-- Equipment/Assets, Custody Transfers, Maintenance & Unified Approvals
-- =============================================================================

-- Expand stock_movements.movement_type and add department_id for consumption reporting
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
      'count_adjustment_out'
    )
  );

ALTER TABLE public.stock_movements
  ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL;

-- 15. Issue Requests Header
CREATE TABLE IF NOT EXISTS public.issue_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_number TEXT NOT NULL UNIQUE,
  request_date DATE NOT NULL DEFAULT CURRENT_DATE,
  department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE RESTRICT,
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  requested_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  reviewed_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  approved_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  reason TEXT NOT NULL DEFAULT '',
  notes TEXT DEFAULT '',
  rejection_reason TEXT DEFAULT '',
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (
    status IN (
      'draft',
      'pending_approval',
      'approved',
      'partially_issued',
      'fully_issued',
      'rejected',
      'cancelled'
    )
  ),
  created_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 16. Issue Request Line Items
CREATE TABLE IF NOT EXISTS public.issue_request_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES public.issue_requests(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE RESTRICT,
  unit TEXT NOT NULL,
  conversion_factor NUMERIC(14, 4) NOT NULL DEFAULT 1 CHECK (conversion_factor > 0),
  requested_quantity NUMERIC(14, 3) NOT NULL CHECK (requested_quantity > 0),
  approved_quantity NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (approved_quantity >= 0),
  issued_quantity NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (issued_quantity >= 0),
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 17. Batch-Level Stock Reservations (populated on Issue Request approval)
CREATE TABLE IF NOT EXISTS public.stock_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES public.issue_requests(id) ON DELETE CASCADE,
  request_item_id UUID NOT NULL REFERENCES public.issue_request_items(id) ON DELETE CASCADE,
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE RESTRICT,
  batch_id UUID NOT NULL REFERENCES public.inventory_batches(id) ON DELETE RESTRICT,
  reserved_quantity NUMERIC(14, 3) NOT NULL CHECK (reserved_quantity >= 0),
  issued_quantity NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (issued_quantity >= 0),
  released_quantity NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (released_quantity >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'partially_fulfilled', 'fulfilled', 'released')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 18. Stock Issues Header (Request-Based & Direct Issue)
CREATE TABLE IF NOT EXISTS public.stock_issues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_number TEXT NOT NULL UNIQUE,
  issue_type TEXT NOT NULL CHECK (issue_type IN ('request_based', 'direct')),
  issue_date DATE NOT NULL DEFAULT CURRENT_DATE,
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE RESTRICT,
  issue_request_id UUID REFERENCES public.issue_requests(id) ON DELETE RESTRICT,
  requested_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  issued_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  approved_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  delivered_by_name TEXT DEFAULT '',
  recipient_name TEXT NOT NULL DEFAULT '',
  recipient_signature TEXT DEFAULT '',
  reference_number TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'posted', 'cancelled')),
  posted_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  posted_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 19. Stock Issue Line Items
CREATE TABLE IF NOT EXISTS public.stock_issue_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id UUID NOT NULL REFERENCES public.stock_issues(id) ON DELETE CASCADE,
  request_item_id UUID REFERENCES public.issue_request_items(id) ON DELETE SET NULL,
  item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE RESTRICT,
  batch_id UUID REFERENCES public.inventory_batches(id) ON DELETE RESTRICT,
  storage_location_id UUID REFERENCES public.storage_locations(id) ON DELETE SET NULL,
  unit TEXT NOT NULL,
  conversion_factor NUMERIC(14, 4) NOT NULL DEFAULT 1 CHECK (conversion_factor > 0),
  requested_quantity NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (requested_quantity >= 0),
  approved_quantity NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (approved_quantity >= 0),
  issued_quantity NUMERIC(14, 3) NOT NULL CHECK (issued_quantity > 0),
  batch_number TEXT NOT NULL DEFAULT '',
  expiry_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 20. Department Stock Returns Header
CREATE TABLE IF NOT EXISTS public.stock_returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_number TEXT NOT NULL UNIQUE,
  return_date DATE NOT NULL DEFAULT CURRENT_DATE,
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE RESTRICT,
  original_issue_id UUID REFERENCES public.stock_issues(id) ON DELETE SET NULL,
  original_issue_number TEXT DEFAULT '',
  returned_by_name TEXT NOT NULL DEFAULT '',
  received_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  inspected_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  inspected_at TIMESTAMPTZ,
  return_reason TEXT NOT NULL DEFAULT '',
  rejection_reason TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending_inspection' CHECK (
    status IN ('pending_inspection', 'accepted', 'quarantined', 'rejected', 'scrapped')
  ),
  created_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 21. Department Stock Return Line Items
CREATE TABLE IF NOT EXISTS public.stock_return_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id UUID NOT NULL REFERENCES public.stock_returns(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE RESTRICT,
  storage_location_id UUID REFERENCES public.storage_locations(id) ON DELETE SET NULL,
  unit TEXT NOT NULL,
  conversion_factor NUMERIC(14, 4) NOT NULL DEFAULT 1 CHECK (conversion_factor > 0),
  quantity NUMERIC(14, 3) NOT NULL CHECK (quantity > 0),
  batch_number TEXT NOT NULL DEFAULT '',
  expiry_date DATE,
  condition TEXT NOT NULL DEFAULT 'good' CHECK (
    condition IN ('good', 'opened', 'damaged', 'expired', 'defective')
  ),
  inspection_result TEXT NOT NULL DEFAULT 'pending' CHECK (
    inspection_result IN ('pending', 'accepted', 'quarantined', 'rejected', 'scrapped')
  ),
  rejection_reason TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 22. Physical Inventory Count Sessions
CREATE TABLE IF NOT EXISTS public.inventory_counts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  count_number TEXT NOT NULL UNIQUE,
  count_date DATE NOT NULL DEFAULT CURRENT_DATE,
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  scope TEXT NOT NULL DEFAULT 'all' CHECK (scope IN ('all', 'category', 'specific_items', 'location')),
  scope_filter JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_blind BOOLEAN NOT NULL DEFAULT true,
  counted_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  reviewed_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  rejection_reason TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'in_progress', 'pending_approval', 'approved', 'rejected')
  ),
  created_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 23. Physical Inventory Count Lines
CREATE TABLE IF NOT EXISTS public.inventory_count_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  count_id UUID NOT NULL REFERENCES public.inventory_counts(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE RESTRICT,
  batch_id UUID REFERENCES public.inventory_batches(id) ON DELETE SET NULL,
  storage_location_id UUID REFERENCES public.storage_locations(id) ON DELETE SET NULL,
  batch_number TEXT NOT NULL DEFAULT '',
  expiry_date DATE,
  book_quantity NUMERIC(14, 3) NOT NULL DEFAULT 0,
  actual_quantity NUMERIC(14, 3),
  variance_quantity NUMERIC(14, 3) GENERATED ALWAYS AS (COALESCE(actual_quantity, 0) - book_quantity) STORED,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 24. Stock Adjustments (never posted until approved)
CREATE TABLE IF NOT EXISTS public.stock_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  adjustment_number TEXT NOT NULL UNIQUE,
  adjustment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE RESTRICT,
  batch_id UUID REFERENCES public.inventory_batches(id) ON DELETE RESTRICT,
  storage_location_id UUID REFERENCES public.storage_locations(id) ON DELETE SET NULL,
  batch_number TEXT NOT NULL DEFAULT '',
  expiry_date DATE,
  adjustment_type TEXT NOT NULL CHECK (
    adjustment_type IN (
      'increase',
      'decrease',
      'damage',
      'loss',
      'error_correction',
      'expiry',
      'count_variance'
    )
  ),
  quantity_change NUMERIC(14, 3) NOT NULL CHECK (quantity_change <> 0),
  reason TEXT NOT NULL,
  supporting_document TEXT DEFAULT '',
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  inventory_count_id UUID REFERENCES public.inventory_counts(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (
    status IN ('draft', 'pending_approval', 'approved', 'posted', 'rejected')
  ),
  rejection_reason TEXT DEFAULT '',
  created_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  approved_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  posted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 25. Equipment & Fixed Assets (Strictly separated from consumable inventory)
CREATE TABLE IF NOT EXISTS public.assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_code TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  category TEXT NOT NULL,
  manufacturer TEXT DEFAULT '',
  model TEXT DEFAULT '',
  serial_number TEXT DEFAULT '',
  barcode TEXT DEFAULT '',
  purchase_receiving_ref TEXT DEFAULT '',
  receiving_date DATE,
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  current_location TEXT DEFAULT '',
  custodian_name TEXT DEFAULT '',
  custodian_user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  condition TEXT NOT NULL DEFAULT 'excellent' CHECK (
    condition IN ('excellent', 'good', 'fair', 'poor', 'damaged')
  ),
  status TEXT NOT NULL DEFAULT 'in_stock' CHECK (
    status IN (
      'in_stock',
      'assigned',
      'in_use',
      'under_maintenance',
      'out_of_service',
      'retired',
      'disposed'
    )
  ),
  warranty_expiry DATE,
  next_maintenance_date DATE,
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT DEFAULT '',
  created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 26. Asset Custody & Movement History (Immutable)
CREATE TABLE IF NOT EXISTS public.asset_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  movement_number TEXT NOT NULL UNIQUE,
  asset_id UUID NOT NULL REFERENCES public.assets(id) ON DELETE CASCADE,
  movement_type TEXT NOT NULL CHECK (
    movement_type IN (
      'register',
      'assign',
      'transfer',
      'custodian_change',
      'return_to_stock',
      'maintenance_out',
      'maintenance_return',
      'retire',
      'dispose'
    )
  ),
  from_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  to_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  from_custodian TEXT DEFAULT '',
  to_custodian TEXT DEFAULT '',
  from_location TEXT DEFAULT '',
  to_location TEXT DEFAULT '',
  condition_at_transfer TEXT DEFAULT 'good',
  notes TEXT DEFAULT '',
  performed_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 27. Equipment Maintenance Requests & History
CREATE TABLE IF NOT EXISTS public.asset_maintenance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  maintenance_number TEXT NOT NULL UNIQUE,
  asset_id UUID NOT NULL REFERENCES public.assets(id) ON DELETE CASCADE,
  maintenance_type TEXT NOT NULL CHECK (maintenance_type IN ('preventive', 'corrective', 'emergency')),
  request_date DATE NOT NULL DEFAULT CURRENT_DATE,
  reported_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  reported_by_name TEXT DEFAULT '',
  problem_description TEXT NOT NULL,
  assigned_technician TEXT DEFAULT '',
  start_date DATE,
  completion_date DATE,
  next_due_date DATE,
  maintenance_result TEXT DEFAULT '',
  parts_used JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'completed', 'cancelled')),
  notes TEXT DEFAULT '',
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 28. Unified Approval History Ledger (Immutable)
CREATE TABLE IF NOT EXISTS public.approval_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_type TEXT NOT NULL,
  document_id UUID NOT NULL,
  document_number TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'cancelled')),
  reason TEXT DEFAULT '',
  decided_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  decided_by_name TEXT DEFAULT '',
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for Phase 2 queries & reports
CREATE INDEX IF NOT EXISTS idx_issue_req_status_date ON public.issue_requests(status, request_date DESC);
CREATE INDEX IF NOT EXISTS idx_issue_req_dept ON public.issue_requests(department_id);
CREATE INDEX IF NOT EXISTS idx_stock_res_req ON public.stock_reservations(request_id, status);
CREATE INDEX IF NOT EXISTS idx_stock_issues_date ON public.stock_issues(issue_date DESC, status);
CREATE INDEX IF NOT EXISTS idx_stock_issues_dept ON public.stock_issues(department_id);
CREATE INDEX IF NOT EXISTS idx_stock_returns_status ON public.stock_returns(status, return_date DESC);
CREATE INDEX IF NOT EXISTS idx_inv_counts_status ON public.inventory_counts(status, count_date DESC);
CREATE INDEX IF NOT EXISTS idx_stock_adj_status ON public.stock_adjustments(status, adjustment_date DESC);
CREATE INDEX IF NOT EXISTS idx_assets_dept_status ON public.assets(department_id, status);
CREATE INDEX IF NOT EXISTS idx_assets_barcode ON public.assets(barcode);
CREATE INDEX IF NOT EXISTS idx_asset_mov_asset ON public.asset_movements(asset_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_asset_maint_asset ON public.asset_maintenance(asset_id, status, next_due_date);
CREATE INDEX IF NOT EXISTS idx_approval_hist_doc ON public.approval_history(document_type, document_id, decided_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_dept ON public.stock_movements(department_id, created_at DESC);


-- >>> BEGIN 0006_phase2_rls.sql <<<
-- =============================================================================
-- AAST Hospital Inventory Management System - Phase 2 RLS & Immutability Guards
-- =============================================================================

-- Immutability triggers for Phase 2 append-only ledgers
DROP TRIGGER IF EXISTS trg_asset_movements_immutable ON public.asset_movements;
CREATE TRIGGER trg_asset_movements_immutable
  BEFORE UPDATE OR DELETE ON public.asset_movements
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_approval_history_immutable ON public.approval_history;
CREATE TRIGGER trg_approval_history_immutable
  BEFORE UPDATE OR DELETE ON public.approval_history
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_mutation();

-- Prevent deleting past inventory count sessions (Requirement 4)
CREATE OR REPLACE FUNCTION public.prevent_delete_inventory_count()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Operation forbidden: physical inventory count sessions cannot be deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_inventory_counts_no_delete ON public.inventory_counts;
CREATE TRIGGER trg_inventory_counts_no_delete
  BEFORE DELETE ON public.inventory_counts
  FOR EACH ROW EXECUTE FUNCTION public.prevent_delete_inventory_count();

-- Updated_at triggers
DROP TRIGGER IF EXISTS trg_issue_requests_updated ON public.issue_requests;
CREATE TRIGGER trg_issue_requests_updated BEFORE UPDATE ON public.issue_requests FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_stock_res_updated ON public.stock_reservations;
CREATE TRIGGER trg_stock_res_updated BEFORE UPDATE ON public.stock_reservations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_stock_issues_updated ON public.stock_issues;
CREATE TRIGGER trg_stock_issues_updated BEFORE UPDATE ON public.stock_issues FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_stock_returns_updated ON public.stock_returns;
CREATE TRIGGER trg_stock_returns_updated BEFORE UPDATE ON public.stock_returns FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_inv_counts_updated ON public.inventory_counts;
CREATE TRIGGER trg_inv_counts_updated BEFORE UPDATE ON public.inventory_counts FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_stock_adj_updated ON public.stock_adjustments;
CREATE TRIGGER trg_stock_adj_updated BEFORE UPDATE ON public.stock_adjustments FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_assets_updated ON public.assets;
CREATE TRIGGER trg_assets_updated BEFORE UPDATE ON public.assets FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_asset_maint_updated ON public.asset_maintenance;
CREATE TRIGGER trg_asset_maint_updated BEFORE UPDATE ON public.asset_maintenance FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Enable RLS on all Phase 2 tables
ALTER TABLE public.issue_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issue_request_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_issue_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_return_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_count_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_maintenance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_history ENABLE ROW LEVEL SECURITY;

-- Helper: current user department_id
CREATE OR REPLACE FUNCTION public.current_user_department_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT department_id FROM public.user_profiles WHERE id = auth.uid() AND is_active = true LIMIT 1;
$$;

-- Policies: issue_requests & issue_request_items
DROP POLICY IF EXISTS "read_issue_requests" ON public.issue_requests;
CREATE POLICY "read_issue_requests" ON public.issue_requests
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper', 'approver', 'auditor')
    OR (
      public.is_active_user()
      AND (
        created_by = auth.uid()
        OR requested_by = auth.uid()
        OR (public.current_user_department_id() IS NOT NULL AND department_id = public.current_user_department_id())
      )
    )
  );

DROP POLICY IF EXISTS "insert_issue_requests" ON public.issue_requests;
CREATE POLICY "insert_issue_requests" ON public.issue_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper', 'department_user')
    AND status IN ('draft', 'pending_approval')
    AND created_by = auth.uid()
  );

DROP POLICY IF EXISTS "update_issue_requests" ON public.issue_requests;
CREATE POLICY "update_issue_requests" ON public.issue_requests
  FOR UPDATE TO authenticated
  USING (
    (
      public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
      AND status IN ('draft', 'pending_approval', 'rejected')
    )
    OR (
      public.current_user_role() = 'department_user'
      AND created_by = auth.uid()
      AND status IN ('draft', 'rejected')
    )
  )
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper', 'department_user')
    AND status IN ('draft', 'pending_approval', 'cancelled')
  );

DROP POLICY IF EXISTS "read_issue_request_items" ON public.issue_request_items;
CREATE POLICY "read_issue_request_items" ON public.issue_request_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.issue_requests r
      WHERE r.id = request_id
        AND (
          public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper', 'approver', 'auditor')
          OR r.created_by = auth.uid()
          OR r.requested_by = auth.uid()
          OR (public.current_user_department_id() IS NOT NULL AND r.department_id = public.current_user_department_id())
        )
    )
  );

DROP POLICY IF EXISTS "manage_issue_request_items" ON public.issue_request_items;
CREATE POLICY "manage_issue_request_items" ON public.issue_request_items
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.issue_requests r
      WHERE r.id = request_id
        AND r.status IN ('draft', 'rejected')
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
        AND r.status IN ('draft', 'rejected')
        AND (
          public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
          OR (public.current_user_role() = 'department_user' AND r.created_by = auth.uid())
        )
    )
  );

-- Policies: stock_reservations (read-only; mutated atomically via RPCs)
DROP POLICY IF EXISTS "read_stock_reservations" ON public.stock_reservations;
CREATE POLICY "read_stock_reservations" ON public.stock_reservations
  FOR SELECT TO authenticated
  USING (public.is_active_user());

-- Policies: stock_issues & stock_issue_items
DROP POLICY IF EXISTS "read_stock_issues" ON public.stock_issues;
CREATE POLICY "read_stock_issues" ON public.stock_issues
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper', 'approver', 'auditor')
    OR (
      public.is_active_user()
      AND (
        requested_by = auth.uid()
        OR (public.current_user_department_id() IS NOT NULL AND department_id = public.current_user_department_id())
      )
    )
  );

DROP POLICY IF EXISTS "manage_stock_issues" ON public.stock_issues;
CREATE POLICY "manage_stock_issues" ON public.stock_issues
  FOR ALL TO authenticated
  USING (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND status = 'draft'
  )
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND status = 'draft'
    AND created_by = auth.uid()
  );

DROP POLICY IF EXISTS "read_stock_issue_items" ON public.stock_issue_items;
CREATE POLICY "read_stock_issue_items" ON public.stock_issue_items
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "manage_stock_issue_items" ON public.stock_issue_items;
CREATE POLICY "manage_stock_issue_items" ON public.stock_issue_items
  FOR ALL TO authenticated
  USING (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND EXISTS (
      SELECT 1 FROM public.stock_issues s WHERE s.id = issue_id AND s.status = 'draft'
    )
  )
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND EXISTS (
      SELECT 1 FROM public.stock_issues s WHERE s.id = issue_id AND s.status = 'draft'
    )
  );

-- Policies: stock_returns & stock_return_items
DROP POLICY IF EXISTS "read_stock_returns" ON public.stock_returns;
CREATE POLICY "read_stock_returns" ON public.stock_returns
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "insert_stock_returns" ON public.stock_returns;
CREATE POLICY "insert_stock_returns" ON public.stock_returns
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper', 'department_user')
    AND status = 'pending_inspection'
    AND created_by = auth.uid()
  );

DROP POLICY IF EXISTS "read_stock_return_items" ON public.stock_return_items;
CREATE POLICY "read_stock_return_items" ON public.stock_return_items
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "insert_stock_return_items" ON public.stock_return_items;
CREATE POLICY "insert_stock_return_items" ON public.stock_return_items
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper', 'department_user')
    AND EXISTS (
      SELECT 1 FROM public.stock_returns r WHERE r.id = return_id AND r.status = 'pending_inspection'
    )
  );

-- Policies: inventory_counts & inventory_count_items
DROP POLICY IF EXISTS "read_inventory_counts" ON public.inventory_counts;
CREATE POLICY "read_inventory_counts" ON public.inventory_counts
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "insert_inventory_counts" ON public.inventory_counts;
CREATE POLICY "insert_inventory_counts" ON public.inventory_counts
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND status IN ('draft', 'in_progress')
    AND created_by = auth.uid()
  );

DROP POLICY IF EXISTS "update_inventory_counts" ON public.inventory_counts;
CREATE POLICY "update_inventory_counts" ON public.inventory_counts
  FOR UPDATE TO authenticated
  USING (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND status IN ('draft', 'in_progress')
  )
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND status IN ('draft', 'in_progress', 'pending_approval')
  );

DROP POLICY IF EXISTS "block_delete_inventory_counts" ON public.inventory_counts;
CREATE POLICY "block_delete_inventory_counts" ON public.inventory_counts
  FOR DELETE TO authenticated USING (false);

DROP POLICY IF EXISTS "read_inventory_count_items" ON public.inventory_count_items;
CREATE POLICY "read_inventory_count_items" ON public.inventory_count_items
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "manage_inventory_count_items" ON public.inventory_count_items;
CREATE POLICY "manage_inventory_count_items" ON public.inventory_count_items
  FOR ALL TO authenticated
  USING (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND EXISTS (
      SELECT 1 FROM public.inventory_counts c
      WHERE c.id = count_id AND c.status IN ('draft', 'in_progress')
    )
  )
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND EXISTS (
      SELECT 1 FROM public.inventory_counts c
      WHERE c.id = count_id AND c.status IN ('draft', 'in_progress')
    )
  );

-- Policies: stock_adjustments
DROP POLICY IF EXISTS "read_stock_adjustments" ON public.stock_adjustments;
CREATE POLICY "read_stock_adjustments" ON public.stock_adjustments
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "insert_stock_adjustments" ON public.stock_adjustments;
CREATE POLICY "insert_stock_adjustments" ON public.stock_adjustments
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    AND status IN ('draft', 'pending_approval')
    AND created_by = auth.uid()
  );

-- Policies: assets, asset_movements, asset_maintenance
DROP POLICY IF EXISTS "read_assets" ON public.assets;
CREATE POLICY "read_assets" ON public.assets
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "manage_assets" ON public.assets;
CREATE POLICY "manage_assets" ON public.assets
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'))
  WITH CHECK (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'));

DROP POLICY IF EXISTS "read_asset_movements" ON public.asset_movements;
CREATE POLICY "read_asset_movements" ON public.asset_movements
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "insert_asset_movements" ON public.asset_movements;
CREATE POLICY "insert_asset_movements" ON public.asset_movements
  FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'));

DROP POLICY IF EXISTS "block_update_asset_movements" ON public.asset_movements;
CREATE POLICY "block_update_asset_movements" ON public.asset_movements
  FOR UPDATE TO authenticated USING (false);

DROP POLICY IF EXISTS "block_delete_asset_movements" ON public.asset_movements;
CREATE POLICY "block_delete_asset_movements" ON public.asset_movements
  FOR DELETE TO authenticated USING (false);

DROP POLICY IF EXISTS "read_asset_maintenance" ON public.asset_maintenance;
CREATE POLICY "read_asset_maintenance" ON public.asset_maintenance
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "insert_asset_maintenance" ON public.asset_maintenance;
CREATE POLICY "insert_asset_maintenance" ON public.asset_maintenance
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper', 'department_user')
  );

DROP POLICY IF EXISTS "update_asset_maintenance" ON public.asset_maintenance;
CREATE POLICY "update_asset_maintenance" ON public.asset_maintenance
  FOR UPDATE TO authenticated
  USING (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'))
  WITH CHECK (public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper'));

-- Policies: approval_history (read + append via RPCs; immutable)
DROP POLICY IF EXISTS "read_approval_history" ON public.approval_history;
CREATE POLICY "read_approval_history" ON public.approval_history
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "block_update_approval_history" ON public.approval_history;
CREATE POLICY "block_update_approval_history" ON public.approval_history
  FOR UPDATE TO authenticated USING (false);

DROP POLICY IF EXISTS "block_delete_approval_history" ON public.approval_history;
CREATE POLICY "block_delete_approval_history" ON public.approval_history
  FOR DELETE TO authenticated USING (false);


-- >>> BEGIN 0007_phase2_rpcs.sql <<<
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


-- >>> BEGIN 0008_printing_and_branding.sql <<<
-- =============================================================================
-- AAST Hospital Inventory Management System - Official Printing, Branding & Logo
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.hospital_settings (
  id UUID PRIMARY KEY DEFAULT '00000000-0000-0000-0000-000000000001'::uuid,
  hospital_logo_data_url TEXT NOT NULL DEFAULT '',
  hospital_logo_path TEXT NOT NULL DEFAULT '',
  hospital_logo_mime TEXT NOT NULL DEFAULT '',
  hospital_logo_filename TEXT NOT NULL DEFAULT '',
  updated_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.hospital_settings (id)
VALUES ('00000000-0000-0000-0000-000000000001'::uuid)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.hospital_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "active_read_hospital_settings" ON public.hospital_settings;
CREATE POLICY "active_read_hospital_settings" ON public.hospital_settings
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "managers_insert_hospital_settings" ON public.hospital_settings;
CREATE POLICY "managers_insert_hospital_settings" ON public.hospital_settings
  FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() IN ('super_admin', 'warehouse_manager'));

DROP POLICY IF EXISTS "managers_update_hospital_settings" ON public.hospital_settings;
CREATE POLICY "managers_update_hospital_settings" ON public.hospital_settings
  FOR UPDATE TO authenticated
  USING (public.current_user_role() IN ('super_admin', 'warehouse_manager'))
  WITH CHECK (public.current_user_role() IN ('super_admin', 'warehouse_manager'));

GRANT SELECT, INSERT, UPDATE ON public.hospital_settings TO authenticated;
GRANT ALL PRIVILEGES ON public.hospital_settings TO postgres, service_role;

ALTER TABLE public.stock_issues
  ADD COLUMN IF NOT EXISTS recipient_employee_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT '';

NOTIFY pgrst, 'reload schema';


-- >>> BEGIN 0009_direct_issue_and_item_master_v2.sql <<<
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


-- >>> BEGIN 0010_pdf_inventory_import.sql <<<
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


-- >>> BEGIN 0011_production_readiness_and_storage.sql <<<
-- =============================================================================
-- AAST Hospital Inventory Management System - Production Readiness, Storage RLS,
-- Missing Foreign-Key Indexes & Explicit Role Grants (Safe & Idempotent)
-- =============================================================================

-- 1. Tighten SELECT policies on PDF import & category tables to active users only
DROP POLICY IF EXISTS "read_item_categories" ON public.item_categories;
CREATE POLICY "read_item_categories" ON public.item_categories
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "read_pdf_import_batches" ON public.pdf_import_batches;
CREATE POLICY "read_pdf_import_batches" ON public.pdf_import_batches
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "read_pdf_import_rows" ON public.pdf_import_rows;
CREATE POLICY "read_pdf_import_rows" ON public.pdf_import_rows
  FOR SELECT TO authenticated
  USING (public.is_active_user());

-- 2. Ensure private storage bucket & RLS policies work natively for authenticated users
DO $$
BEGIN
  INSERT INTO storage.buckets (id, name, public, file_size_limit)
  VALUES ('receipt-attachments', 'receipt-attachments', false, 26214400)
  ON CONFLICT (id) DO NOTHING;

  DROP POLICY IF EXISTS "auth_read_receipt_attachments" ON storage.objects;
  CREATE POLICY "auth_read_receipt_attachments" ON storage.objects
    FOR SELECT TO authenticated
    USING (bucket_id = 'receipt-attachments' AND public.is_active_user());

  DROP POLICY IF EXISTS "auth_upload_receipt_attachments" ON storage.objects;
  CREATE POLICY "auth_upload_receipt_attachments" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
      bucket_id = 'receipt-attachments'
      AND public.current_user_role() IN (
        'super_admin',
        'warehouse_manager',
        'storekeeper',
        'approver',
        'department_user'
      )
    );

  DROP POLICY IF EXISTS "auth_update_receipt_attachments" ON storage.objects;
  CREATE POLICY "auth_update_receipt_attachments" ON storage.objects
    FOR UPDATE TO authenticated
    USING (
      bucket_id = 'receipt-attachments'
      AND public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    )
    WITH CHECK (
      bucket_id = 'receipt-attachments'
      AND public.current_user_role() IN ('super_admin', 'warehouse_manager', 'storekeeper')
    );
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'Storage bucket or storage.objects policy skipped due to table ownership; ensure receipt-attachments bucket exists in Supabase Storage.';
END $$;

-- 3. Additional foreign-key & query performance indexes (idempotent)
CREATE INDEX IF NOT EXISTS idx_user_profiles_role_active ON public.user_profiles(role, is_active);
CREATE INDEX IF NOT EXISTS idx_item_units_item ON public.item_units(item_id);
CREATE INDEX IF NOT EXISTS idx_receipt_items_item ON public.stock_receipt_items(item_id);
CREATE INDEX IF NOT EXISTS idx_issue_req_items_req ON public.issue_request_items(request_id);
CREATE INDEX IF NOT EXISTS idx_issue_req_items_item ON public.issue_request_items(item_id);
CREATE INDEX IF NOT EXISTS idx_stock_issue_items_issue ON public.stock_issue_items(issue_id);
CREATE INDEX IF NOT EXISTS idx_stock_issue_items_item ON public.stock_issue_items(item_id);
CREATE INDEX IF NOT EXISTS idx_stock_return_items_ret ON public.stock_return_items(return_id);
CREATE INDEX IF NOT EXISTS idx_inv_count_items_cnt ON public.inventory_count_items(count_id);

-- 4. Explicit role grants across all tables, sequences, and functions
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO postgres, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO postgres, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO postgres, service_role, authenticated;

NOTIFY pgrst, 'reload schema';

