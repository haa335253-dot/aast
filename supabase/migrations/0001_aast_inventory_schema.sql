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
