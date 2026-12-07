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
