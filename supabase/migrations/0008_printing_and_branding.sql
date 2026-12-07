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
