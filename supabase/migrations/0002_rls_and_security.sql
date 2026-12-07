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
