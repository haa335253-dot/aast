import type { NavSectionId, UserRole } from '../types/erp';

export type PermissionAction =
  | 'view_dashboard'
  | 'manage_items'
  | 'view_items'
  | 'manage_inventory_locations'
  | 'view_inventory'
  | 'create_receipt'
  | 'approve_receipt'
  | 'post_receipt'
  | 'reverse_receipt'
  | 'create_issue_request'
  | 'issue_stock'
  | 'create_return'
  | 'inspect_return'
  | 'manage_stock_count'
  | 'approve_stock_count'
  | 'create_adjustment'
  | 'approve_adjustment'
  | 'manage_assets'
  | 'create_maintenance'
  | 'manage_maintenance'
  | 'manage_departments'
  | 'manage_suppliers'
  | 'view_reports'
  | 'export_reports'
  | 'print_documents'
  | 'print_draft_documents'
  | 'export_pdf'
  | 'manage_users'
  | 'view_audit_logs'
  | 'import_excel'
  | 'import_pdf'
  | 'manage_settings';

const ROLE_PERMISSIONS: Record<UserRole, ReadonlySet<PermissionAction>> = {
  super_admin: new Set<PermissionAction>([
    'view_dashboard',
    'manage_items',
    'view_items',
    'manage_inventory_locations',
    'view_inventory',
    'create_receipt',
    'approve_receipt',
    'post_receipt',
    'reverse_receipt',
    'create_issue_request',
    'issue_stock',
    'create_return',
    'inspect_return',
    'manage_stock_count',
    'approve_stock_count',
    'create_adjustment',
    'approve_adjustment',
    'manage_assets',
    'create_maintenance',
    'manage_maintenance',
    'manage_departments',
    'manage_suppliers',
    'view_reports',
    'export_reports',
    'print_documents',
    'print_draft_documents',
    'export_pdf',
    'manage_users',
    'view_audit_logs',
    'import_excel',
    'import_pdf',
    'manage_settings',
  ]),
  warehouse_manager: new Set<PermissionAction>([
    'view_dashboard',
    'manage_items',
    'view_items',
    'manage_inventory_locations',
    'view_inventory',
    'create_receipt',
    'approve_receipt',
    'post_receipt',
    'reverse_receipt',
    'create_issue_request',
    'issue_stock',
    'create_return',
    'inspect_return',
    'manage_stock_count',
    'approve_stock_count',
    'create_adjustment',
    'approve_adjustment',
    'manage_assets',
    'create_maintenance',
    'manage_maintenance',
    'manage_departments',
    'manage_suppliers',
    'view_reports',
    'export_reports',
    'print_documents',
    'print_draft_documents',
    'export_pdf',
    'view_audit_logs',
    'import_excel',
    'import_pdf',
    'manage_settings',
  ]),
  storekeeper: new Set<PermissionAction>([
    'view_dashboard',
    'manage_items',
    'view_items',
    'manage_inventory_locations',
    'view_inventory',
    'create_receipt',
    'post_receipt',
    'create_issue_request',
    'issue_stock',
    'create_return',
    'inspect_return',
    'manage_stock_count',
    'create_adjustment',
    'manage_assets',
    'create_maintenance',
    'manage_maintenance',
    'manage_suppliers',
    'view_reports',
    'export_reports',
    'print_documents',
    'print_draft_documents',
    'export_pdf',
    'import_excel',
    'import_pdf',
  ]),
  approver: new Set<PermissionAction>([
    'view_dashboard',
    'view_items',
    'view_inventory',
    'approve_receipt',
    'inspect_return',
    'approve_stock_count',
    'approve_adjustment',
    'view_reports',
    'export_reports',
    'print_documents',
    'print_draft_documents',
    'export_pdf',
    'view_audit_logs',
  ]),
  department_user: new Set<PermissionAction>([
    'view_dashboard',
    'view_items',
    'view_inventory',
    'create_issue_request',
    'create_return',
    'create_maintenance',
    'view_reports',
    'print_documents',
    'print_draft_documents',
    'export_pdf',
  ]),
  auditor: new Set<PermissionAction>([
    'view_dashboard',
    'view_items',
    'view_inventory',
    'view_reports',
    'export_reports',
    'print_documents',
    'export_pdf',
    'view_audit_logs',
  ]),
};

export function hasPermission(role: UserRole | undefined | null, action: PermissionAction): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.has(action) ?? false;
}

export function canAccessSection(role: UserRole | undefined | null, section: NavSectionId): boolean {
  if (!role) return false;
  switch (section) {
    case 'users':
      return hasPermission(role, 'manage_users') || hasPermission(role, 'view_audit_logs');
    case 'excel_import':
      return hasPermission(role, 'import_excel');
    case 'pdf_import':
      return hasPermission(role, 'import_pdf');
    case 'settings':
      return hasPermission(role, 'manage_settings');
    default:
      return true;
  }
}

export type ApprovalActionKey =
  | 'approve_receipt'
  | 'approve_stock_count'
  | 'approve_adjustment';

export function canApproveDocument(params: {
  currentUserId: string;
  currentUserRole: UserRole;
  createdBy: string;
  receivedBy?: string;
  requestedBy?: string;
  countedBy?: string;
  action?: ApprovalActionKey;
}): { allowed: boolean; reason?: 'unauthorized_role' | 'self_approval_forbidden' } {
  const action = params.action ?? 'approve_receipt';
  if (!hasPermission(params.currentUserRole, action)) {
    return { allowed: false, reason: 'unauthorized_role' };
  }
  if (
    params.currentUserId === params.createdBy ||
    (params.receivedBy && params.currentUserId === params.receivedBy) ||
    (params.requestedBy && params.currentUserId === params.requestedBy) ||
    (params.countedBy && params.currentUserId === params.countedBy)
  ) {
    return { allowed: false, reason: 'self_approval_forbidden' };
  }
  return { allowed: true };
}
