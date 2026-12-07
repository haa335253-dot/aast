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
