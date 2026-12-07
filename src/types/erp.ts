export type UserRole =
  | 'super_admin'
  | 'warehouse_manager'
  | 'storekeeper'
  | 'approver'
  | 'department_user'
  | 'auditor';

export type EntityStatus = 'active' | 'inactive';

export type ReceiptStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'posted'
  | 'rejected'
  | 'cancelled';

export type IssueRequestStatus =
  | 'draft'
  | 'open'
  | 'pending_approval'
  | 'approved'
  | 'partially_issued'
  | 'fully_issued'
  | 'rejected'
  | 'cancelled';

export type StockIssueStatus = 'draft' | 'posted' | 'partially_issued' | 'cancelled';

export type ReturnStatus =
  | 'pending_inspection'
  | 'accepted'
  | 'quarantined'
  | 'rejected'
  | 'scrapped';

export type ReturnCondition = 'good' | 'opened' | 'damaged' | 'expired' | 'defective';

export type InventoryCountStatus =
  | 'draft'
  | 'in_progress'
  | 'pending_approval'
  | 'approved'
  | 'rejected';

export type InventoryCountScope = 'all' | 'category' | 'specific_items' | 'location';

export type AdjustmentType =
  | 'increase'
  | 'decrease'
  | 'damage'
  | 'loss'
  | 'error_correction'
  | 'expiry'
  | 'count_variance';

export type AdjustmentStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'posted'
  | 'rejected';

export type AssetCondition = 'excellent' | 'good' | 'fair' | 'poor' | 'damaged';

export type AssetStatus =
  | 'in_stock'
  | 'assigned'
  | 'in_use'
  | 'under_maintenance'
  | 'out_of_service'
  | 'retired'
  | 'disposed';

export type AssetMovementType =
  | 'register'
  | 'assign'
  | 'transfer'
  | 'custodian_change'
  | 'return_to_stock'
  | 'maintenance_out'
  | 'maintenance_return'
  | 'retire'
  | 'dispose';

export type MaintenanceType = 'preventive' | 'corrective' | 'emergency';
export type MaintenanceStatus = 'open' | 'in_progress' | 'completed' | 'cancelled';

export type MovementType =
  | 'receiving'
  | 'opening_balance'
  | 'reversal'
  | 'adjustment_in'
  | 'adjustment_out'
  | 'issue'
  | 'direct_issue'
  | 'return_in'
  | 'count_adjustment_in'
  | 'count_adjustment_out'
  | 'supplier_return'
  | 'damage'
  | 'expiry'
  | 'transfer_in'
  | 'transfer_out';

export const MAIN_CATEGORIES = [
  'Medical Supplies',
  'Medical Consumables',
  'Non-Medical Consumables',
  'Medical Equipment',
  'Administrative Supplies',
  'Maintenance & Spare Parts',
  'Office Furniture',
] as const;

export type SystemMainCategory = (typeof MAIN_CATEGORIES)[number];
export type MainCategory = SystemMainCategory | (string & {});

export interface ItemCategoryRecord {
  id: string;
  name: string;
  name_ar: string;
  name_en: string;
  is_system: boolean;
  created_by: string | null;
  created_at: string;
}

export const ASSET_CATEGORIES = [
  'Medical Equipment',
  'Diagnostic & Imaging',
  'ICU & Life Support',
  'Laboratory Device',
  'Surgical Instrument Set',
  'IT & Workstation',
  'Hospital Furniture',
  'Facility & HVAC Equipment',
] as const;

export type AssetCategory = (typeof ASSET_CATEGORIES)[number];

export interface UserProfile {
  id: string;
  email: string;
  full_name_ar: string;
  full_name_en: string;
  role: UserRole;
  department_id: string | null;
  phone: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  departments?: { name_ar: string; name_en: string } | null;
}

export interface Department {
  id: string;
  department_code: string;
  name_ar: string;
  name_en: string;
  department_type: string;
  manager_name: string;
  contact_info: string;
  status: EntityStatus;
  created_at: string;
  updated_at: string;
}

export interface Supplier {
  id: string;
  supplier_code: string;
  name: string;
  contact_person: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  status: EntityStatus;
  created_at: string;
  updated_at: string;
}

export interface Warehouse {
  id: string;
  warehouse_code: string;
  name_ar: string;
  name_en: string;
  location_description: string;
  is_central: boolean;
  status: EntityStatus;
  created_at: string;
}

export interface StorageLocation {
  id: string;
  warehouse_id: string;
  location_code: string;
  zone: string;
  rack: string;
  shelf: string;
  bin: string;
  storage_condition: string;
  description: string;
  status: EntityStatus;
}

export interface ItemUnit {
  id: string;
  item_id: string;
  unit_name: string;
  conversion_factor: number;
  barcode: string;
  is_default: boolean;
}

export interface Item {
  id: string;
  item_code: string;
  barcode: string;
  name_ar: string;
  name_en: string;
  main_category: MainCategory;
  subcategory: string;
  description: string;
  unit_of_measure: string;
  manufacturer: string;
  model_number: string;
  min_stock_level: number;
  max_stock_level: number;
  reorder_level: number;
  is_batch_tracked: boolean;
  is_expiry_tracked: boolean;
  is_serialized: boolean;
  storage_requirements: string;
  status: EntityStatus;
  created_at: string;
  updated_at: string;
  item_units?: ItemUnit[];
}

export interface ReceiptAttachment {
  name: string;
  path: string;
  size: number;
  contentType: string;
  uploadedAt: string;
}

export interface StockReceiptItem {
  id?: string;
  receipt_id?: string;
  item_id: string;
  quantity: number;
  unit: string;
  conversion_factor: number;
  batch_number: string;
  production_date?: string | null;
  expiry_date: string | null;
  serial_number: string;
  storage_location_id: string | null;
  accepted_quantity: number;
  rejected_quantity: number;
  rejection_reason: string;
  items?: Item;
  storage_locations?: StorageLocation | null;
}

export interface StockReceipt {
  id: string;
  receipt_number: string;
  receipt_date: string;
  supplier_id: string | null;
  source_label?: string;
  warehouse_id: string;
  reference_number: string;
  received_by: string;
  approved_by: string | null;
  posted_by: string | null;
  approved_at: string | null;
  posted_at: string | null;
  notes: string;
  rejection_reason: string;
  attachments: ReceiptAttachment[];
  status: ReceiptStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
  suppliers?: Supplier;
  warehouses?: Warehouse;
  stock_receipt_items?: StockReceiptItem[];
  receiver?: UserProfile;
  approver?: UserProfile;
  poster?: UserProfile;
}

export interface IssueRequestItem {
  id?: string;
  request_id?: string;
  item_id: string;
  unit: string;
  conversion_factor: number;
  requested_quantity: number;
  approved_quantity: number;
  issued_quantity: number;
  notes: string;
  items?: Item;
}

export interface IssueRequest {
  id: string;
  request_number: string;
  request_date: string;
  department_id: string;
  warehouse_id: string;
  requested_by: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  reason: string;
  notes: string;
  rejection_reason: string;
  attachments: ReceiptAttachment[];
  status: IssueRequestStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
  departments?: Department;
  warehouses?: Warehouse;
  issue_request_items?: IssueRequestItem[];
  requester?: UserProfile;
  approver?: UserProfile;
}

export interface StockReservation {
  id: string;
  request_id: string;
  request_item_id: string;
  warehouse_id: string;
  item_id: string;
  batch_id: string;
  reserved_quantity: number;
  issued_quantity: number;
  released_quantity: number;
  status: 'active' | 'partially_fulfilled' | 'fulfilled' | 'released';
  created_at: string;
  items?: Item;
  inventory_batches?: InventoryBatch;
}

export interface StockIssueItem {
  id?: string;
  issue_id?: string;
  request_item_id?: string | null;
  item_id: string;
  batch_id?: string | null;
  storage_location_id?: string | null;
  unit: string;
  conversion_factor: number;
  requested_quantity: number;
  approved_quantity: number;
  issued_quantity: number;
  batch_number: string;
  expiry_date: string | null;
  items?: Item;
  storage_locations?: StorageLocation | null;
}

export interface StockIssue {
  id: string;
  issue_number: string;
  issue_type: 'request_based' | 'direct';
  issue_date: string;
  warehouse_id: string;
  department_id: string;
  issue_request_id: string | null;
  requested_by: string | null;
  issued_by: string;
  approved_by: string | null;
  delivered_by_name: string;
  recipient_name: string;
  recipient_employee_id?: string;
  recipient_signature: string;
  reference_number: string;
  purpose?: string;
  notes: string;
  status: StockIssueStatus;
  posted_by: string | null;
  posted_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  departments?: Department;
  warehouses?: Warehouse;
  issue_requests?: IssueRequest | null;
  stock_issue_items?: StockIssueItem[];
  issuer?: UserProfile;
  requester?: UserProfile;
  approver?: UserProfile;
}

export interface HospitalSettings {
  id: string;
  hospital_logo_data_url: string;
  hospital_logo_path: string;
  hospital_logo_mime: string;
  hospital_logo_filename: string;
  updated_by: string | null;
  updated_at: string;
}

export interface StockReturnItem {
  id?: string;
  return_id?: string;
  item_id: string;
  storage_location_id: string | null;
  unit: string;
  conversion_factor: number;
  quantity: number;
  batch_number: string;
  expiry_date: string | null;
  condition: ReturnCondition;
  inspection_result: 'pending' | 'accepted' | 'quarantined' | 'rejected' | 'scrapped';
  rejection_reason: string;
  items?: Item;
  storage_locations?: StorageLocation | null;
}

export interface StockReturn {
  id: string;
  return_number: string;
  return_date: string;
  warehouse_id: string;
  department_id: string;
  original_issue_id: string | null;
  original_issue_number: string;
  returned_by_name: string;
  received_by: string;
  inspected_by: string | null;
  inspected_at: string | null;
  return_reason: string;
  rejection_reason: string;
  notes: string;
  status: ReturnStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
  departments?: Department;
  warehouses?: Warehouse;
  stock_return_items?: StockReturnItem[];
  receiver?: UserProfile;
  inspector?: UserProfile;
}

export interface InventoryCountItem {
  id?: string;
  count_id?: string;
  item_id: string;
  batch_id: string | null;
  storage_location_id: string | null;
  batch_number: string;
  expiry_date: string | null;
  book_quantity: number;
  actual_quantity: number | null;
  variance_quantity?: number;
  notes: string;
  items?: Item;
  storage_locations?: StorageLocation | null;
}

export interface InventoryCount {
  id: string;
  count_number: string;
  count_date: string;
  warehouse_id: string;
  scope: InventoryCountScope;
  scope_filter: Record<string, unknown>;
  is_blind: boolean;
  counted_by: string;
  reviewed_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  rejection_reason: string;
  notes: string;
  status: InventoryCountStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
  warehouses?: Warehouse;
  inventory_count_items?: InventoryCountItem[];
  counter?: UserProfile;
  approver?: UserProfile;
}

export interface StockAdjustment {
  id: string;
  adjustment_number: string;
  adjustment_date: string;
  warehouse_id: string;
  item_id: string;
  batch_id: string | null;
  storage_location_id: string | null;
  batch_number: string;
  expiry_date: string | null;
  adjustment_type: AdjustmentType;
  quantity_change: number;
  reason: string;
  supporting_document: string;
  attachments: ReceiptAttachment[];
  inventory_count_id: string | null;
  status: AdjustmentStatus;
  rejection_reason: string;
  created_by: string;
  approved_by: string | null;
  approved_at: string | null;
  posted_at: string | null;
  created_at: string;
  items?: Item;
  warehouses?: Warehouse;
  creator?: UserProfile;
  approver?: UserProfile;
}

export interface Asset {
  id: string;
  asset_code: string;
  name_ar: string;
  name_en: string;
  category: string;
  manufacturer: string;
  model: string;
  serial_number: string;
  barcode: string;
  purchase_receiving_ref: string;
  receiving_date: string | null;
  department_id: string | null;
  current_location: string;
  custodian_name: string;
  custodian_user_id: string | null;
  condition: AssetCondition;
  status: AssetStatus;
  warranty_expiry: string | null;
  next_maintenance_date: string | null;
  attachments: ReceiptAttachment[];
  notes: string;
  created_at: string;
  updated_at: string;
  departments?: Department | null;
}

export interface AssetMovement {
  id: string;
  movement_number: string;
  asset_id: string;
  movement_type: AssetMovementType;
  from_department_id: string | null;
  to_department_id: string | null;
  from_custodian: string;
  to_custodian: string;
  from_location: string;
  to_location: string;
  condition_at_transfer: string;
  notes: string;
  performed_by: string | null;
  created_at: string;
  assets?: Asset;
  from_department?: Department | null;
  to_department?: Department | null;
}

export interface MaintenancePartUsed {
  item_name: string;
  part_number: string;
  quantity: number;
}

export interface AssetMaintenance {
  id: string;
  maintenance_number: string;
  asset_id: string;
  maintenance_type: MaintenanceType;
  request_date: string;
  reported_by: string | null;
  reported_by_name: string;
  problem_description: string;
  assigned_technician: string;
  start_date: string | null;
  completion_date: string | null;
  next_due_date: string | null;
  maintenance_result: string;
  parts_used: MaintenancePartUsed[];
  status: MaintenanceStatus;
  notes: string;
  attachments: ReceiptAttachment[];
  created_at: string;
  updated_at: string;
  assets?: Asset;
}

export interface ApprovalHistoryRecord {
  id: string;
  document_type: string;
  document_id: string;
  document_number: string;
  decision: 'approved' | 'rejected' | 'cancelled';
  reason: string;
  decided_by: string | null;
  decided_by_name: string;
  decided_at: string;
}

export interface InventoryBatch {
  id: string;
  warehouse_id: string;
  item_id: string;
  storage_location_id: string | null;
  batch_number: string;
  production_date?: string | null;
  expiry_date: string | null;
  serial_number: string;
  available_quantity: number;
  reserved_quantity: number;
  quarantined_quantity: number;
  last_movement_at: string;
  items?: Item;
  storage_locations?: StorageLocation | null;
  warehouses?: Warehouse;
}

export interface InventoryBalance {
  id: string;
  warehouse_id: string;
  item_id: string;
  available_quantity: number;
  reserved_quantity: number;
  total_quantity: number;
  updated_at: string;
  items?: Item;
  warehouses?: Warehouse;
}

export interface StockMovement {
  id: string;
  movement_number: string;
  warehouse_id: string;
  item_id: string;
  batch_id: string | null;
  storage_location_id: string | null;
  department_id?: string | null;
  movement_type: MovementType;
  quantity_change: number;
  balance_before: number;
  balance_after: number;
  unit: string;
  batch_number: string;
  production_date?: string | null;
  expiry_date: string | null;
  serial_number: string;
  reference_type: string;
  reference_id: string | null;
  reference_number: string;
  idempotency_key: string | null;
  notes: string;
  performed_by: string | null;
  created_at: string;
  items?: Item;
  departments?: Department | null;
  user_profiles?: UserProfile | null;
  storage_locations?: StorageLocation | null;
}

export interface AuditLog {
  id: string;
  user_id: string | null;
  user_email: string;
  user_name: string;
  action: string;
  document_type: string;
  document_id: string | null;
  document_number: string;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  details: string;
  created_at: string;
}

export interface ImportBatch {
  id: string;
  file_name: string;
  import_type: 'items' | 'items_and_opening_balances' | 'departments' | 'suppliers';
  total_rows: number;
  inserted_items: number;
  updated_items: number;
  opening_balances_posted: number;
  skipped_duplicates: number;
  error_rows: number;
  status: 'completed' | 'partial' | 'failed';
  errors_summary: Array<{ row: number; message: string }>;
  imported_by: string | null;
  created_at: string;
}

export interface PdfImportBatch {
  id: string;
  import_number: string;
  file_name: string;
  file_size: number;
  file_hash: string;
  page_count: number;
  storage_path: string;
  warehouse_id: string;
  import_mode: 'opening_balance' | 'receiving';
  supplier_id: string | null;
  source_label: string;
  document_date: string;
  extraction_method: 'text' | 'ocr' | 'mixed';
  total_rows: number;
  new_items_count: number;
  existing_matched_count: number;
  excluded_count: number;
  imported_count: number;
  failed_count: number;
  total_quantity: number;
  linked_receipt_id: string | null;
  linked_receipt_number: string;
  status: 'pending_review' | 'processing' | 'completed' | 'partial' | 'failed' | 'cancelled';
  notes: string;
  errors_summary: Array<{ rowIndex: number; pdfPage: number; itemCode: string; message: string }>;
  imported_by: string | null;
  imported_by_name: string;
  created_at: string;
  posted_at: string | null;
  warehouses?: Warehouse | null;
  suppliers?: Supplier | null;
}

export interface PdfImportRowRecord {
  id: string;
  batch_id: string;
  row_index: number;
  pdf_page: number;
  raw_text: string;
  item_code: string;
  barcode: string;
  name_ar: string;
  name_en: string;
  raw_category: string;
  mapped_category: string;
  subcategory: string;
  unit_of_measure: string;
  quantity: number;
  batch_number: string;
  expiry_date: string | null;
  extra_data: Record<string, string>;
  ocr_confidence: number | null;
  needs_review: boolean;
  match_status: 'matched_existing' | 'new_item' | 'ambiguous' | 'excluded';
  matched_item_id: string | null;
  matched_by: string;
  row_status: 'pending' | 'created_and_stocked' | 'linked_and_stocked' | 'excluded' | 'failed';
  error_message: string;
  movement_id: string | null;
  movement_number: string;
  created_at: string;
  items?: Item | null;
}

export interface SystemStatus {
  supabaseConfigured: boolean;
  supabaseUrl: string | null;
  supabaseAnonKeyPresent: boolean;
  serviceRoleConfigured: boolean;
  schemaReady: boolean;
  hasSuperAdmin: boolean;
  canAutoProvision: boolean;
  missingTables: string[];
  errorMessage?: string;
}

export type NavSectionId =
  | 'dashboard'
  | 'items'
  | 'inventory'
  | 'receiving'
  | 'issue_requests'
  | 'direct_issue'
  | 'returns'
  | 'stock_count'
  | 'equipment'
  | 'departments'
  | 'suppliers'
  | 'reports'
  | 'notifications'
  | 'users'
  | 'excel_import'
  | 'pdf_import'
  | 'settings';
