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
