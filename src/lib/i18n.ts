import type {
  AdjustmentStatus,
  AdjustmentType,
  AssetCondition,
  AssetStatus,
  InventoryCountStatus,
  IssueRequestStatus,
  ItemCategoryRecord,
  MainCategory,
  MaintenanceStatus,
  MaintenanceType,
  MovementType,
  NavSectionId,
  ReceiptStatus,
  ReturnCondition,
  ReturnStatus,
  StockIssueStatus,
  SystemMainCategory,
  UserRole,
} from '../types/erp';

export type Language = 'ar' | 'en';

export const CATEGORY_LABELS: Record<SystemMainCategory, { ar: string; en: string }> &
  Record<string, { ar: string; en: string } | undefined> = {
  'Medical Supplies': { ar: 'المستلزمات الطبية', en: 'Medical Supplies' },
  'Medical Consumables': { ar: 'المستهلكات الطبية', en: 'Medical Consumables' },
  'Non-Medical Consumables': { ar: 'المستهلكات غير الطبية', en: 'Non-Medical Consumables' },
  'Medical Equipment': { ar: 'الأجهزة الطبية', en: 'Medical Equipment' },
  'Administrative Supplies': { ar: 'الأدوات الإدارية والمكتبية', en: 'Administrative Supplies' },
  'Maintenance & Spare Parts': { ar: 'الصيانة وقطع الغيار', en: 'Maintenance & Spare Parts' },
  'Office Furniture': { ar: 'الأثاث المكتبي', en: 'Office Furniture' },
};

export function getCategoryLabel(
  category: MainCategory | string,
  lang: Language,
  customCategories?: ItemCategoryRecord[]
): string {
  const sys = CATEGORY_LABELS[category];
  if (sys) return sys[lang];
  if (customCategories) {
    const match = customCategories.find((c) => c.name === category);
    if (match) return (lang === 'ar' ? match.name_ar : match.name_en) || match.name;
  }
  return category || '-';
}

export const ROLE_LABELS: Record<UserRole, { ar: string; en: string }> = {
  super_admin: { ar: 'مدير النظام الرئيسي', en: 'Super Admin' },
  warehouse_manager: { ar: 'مدير المخازن', en: 'Warehouse Manager' },
  storekeeper: { ar: 'أمين المخزن', en: 'Storekeeper' },
  approver: { ar: 'معتمد المستندات', en: 'Approver' },
  department_user: { ar: 'مستخدم قسم', en: 'Department User' },
  auditor: { ar: 'مراجع / قراءة فقط', en: 'Auditor / Read Only' },
};

export const ROLE_DESCRIPTIONS: Record<UserRole, { ar: string; en: string }> = {
  super_admin: {
    ar: 'تحكم كامل بالنظام والمستخدمين والاعتمادات والإعدادات',
    en: 'Full system governance, user provisioning, approvals, and settings',
  },
  warehouse_manager: {
    ar: 'إدارة المخزن والاعتمادات والترحيل والجرد والتقارير',
    en: 'Warehouse supervision, approvals, posting, counts, and analytics',
  },
  storekeeper: {
    ar: 'تنفيذ الاستلام والصرف المباشر والمرتجع والجرد الفعلي',
    en: 'Day-to-day receiving, direct issuing, returns inspection, and counting',
  },
  approver: {
    ar: 'مراجعة واعتماد مستندات الوارد والجرد والتسويات المخزنية',
    en: 'Independent review and approval of receipts, counts, and adjustments',
  },
  department_user: {
    ar: 'إنشاء طلبات الصرف ومتابعة حالتها وعهدة القسم',
    en: 'Submit department issue requests and track fulfillment status',
  },
  auditor: {
    ar: 'صلاحية اطلاع وتدقيق ومراجعة جميع السجلات والتقارير فقط',
    en: 'Read-only compliance review across stock ledgers, reports, and audit logs',
  },
};

export const RECEIPT_STATUS_LABELS: Record<ReceiptStatus, { ar: string; en: string }> = {
  draft: { ar: 'مسودة', en: 'Draft' },
  pending_approval: { ar: 'قيد الاعتماد', en: 'Pending Approval' },
  approved: { ar: 'معتمد (جاهز للترحيل)', en: 'Approved' },
  posted: { ar: 'مرحّل للمخزون', en: 'Posted' },
  rejected: { ar: 'مرفوض', en: 'Rejected' },
  cancelled: { ar: 'معكوس / ملغي', en: 'Reversed / Cancelled' },
};

export const ISSUE_REQUEST_STATUS_LABELS: Record<IssueRequestStatus, { ar: string; en: string }> = {
  draft: { ar: 'مسودة', en: 'Draft' },
  open: { ar: 'مفتوح للصرف المباشر', en: 'Open for Issue' },
  pending_approval: { ar: 'قيد الاعتماد (تاريخي)', en: 'Pending Approval (Legacy)' },
  approved: { ar: 'مؤهل للصرف (تاريخي)', en: 'Ready (Legacy)' },
  partially_issued: { ar: 'منصرف جزئيًا', en: 'Partially Issued' },
  fully_issued: { ar: 'منصرف بالكامل', en: 'Fully Issued' },
  rejected: { ar: 'مرفوض (تاريخي)', en: 'Rejected (Legacy)' },
  cancelled: { ar: 'ملغي', en: 'Cancelled' },
};

export const STOCK_ISSUE_STATUS_LABELS: Record<StockIssueStatus, { ar: string; en: string }> = {
  draft: { ar: 'مسودة', en: 'Draft' },
  posted: { ar: 'مرحّل للصرف', en: 'Posted' },
  partially_issued: { ar: 'منصرف جزئيًا', en: 'Partially Issued' },
  cancelled: { ar: 'ملغي', en: 'Cancelled' },
};

export const RETURN_STATUS_LABELS: Record<ReturnStatus, { ar: string; en: string }> = {
  pending_inspection: { ar: 'بانتظار الفحص', en: 'Pending Inspection' },
  accepted: { ar: 'مقبول (تمت الإضافة للمتاح)', en: 'Accepted' },
  quarantined: { ar: 'معزول (حجر مخزني)', en: 'Quarantined' },
  rejected: { ar: 'مرفوض', en: 'Rejected' },
  scrapped: { ar: 'معدوم / تالف', en: 'Scrapped' },
};

export const RETURN_CONDITION_LABELS: Record<ReturnCondition, { ar: string; en: string }> = {
  good: { ar: 'سليم / مغلق', en: 'Good / Sealed' },
  opened: { ar: 'مفتوح', en: 'Opened' },
  damaged: { ar: 'تالف', en: 'Damaged' },
  expired: { ar: 'منتهي الصلاحية', en: 'Expired' },
  defective: { ar: 'معيب فنيًا', en: 'Defective' },
};

export const COUNT_STATUS_LABELS: Record<InventoryCountStatus, { ar: string; en: string }> = {
  draft: { ar: 'مسودة', en: 'Draft' },
  in_progress: { ar: 'قيد الجرد الفعلي', en: 'In Progress' },
  pending_approval: { ar: 'قيد الاعتماد والمراجعة', en: 'Pending Approval' },
  approved: { ar: 'معتمد (أنتج تسويات)', en: 'Approved' },
  rejected: { ar: 'مرفوض', en: 'Rejected' },
};

export const ADJUSTMENT_TYPE_LABELS: Record<AdjustmentType, { ar: string; en: string }> = {
  increase: { ar: 'زيادة رصيد', en: 'Stock Increase' },
  decrease: { ar: 'نقص رصيد', en: 'Stock Decrease' },
  damage: { ar: 'تلف', en: 'Damage' },
  loss: { ar: 'فقد', en: 'Loss' },
  error_correction: { ar: 'تصحيح خطأ', en: 'Error Correction' },
  expiry: { ar: 'انتهاء صلاحية', en: 'Expiry Write-off' },
  count_variance: { ar: 'تسوية ناتجة عن الجرد', en: 'Inventory Count Variance' },
};

export const ADJUSTMENT_STATUS_LABELS: Record<AdjustmentStatus, { ar: string; en: string }> = {
  draft: { ar: 'مسودة', en: 'Draft' },
  pending_approval: { ar: 'قيد الاعتماد', en: 'Pending Approval' },
  approved: { ar: 'معتمد', en: 'Approved' },
  posted: { ar: 'معتمد ومرحّل', en: 'Posted' },
  rejected: { ar: 'مرفوض', en: 'Rejected' },
};

export const ASSET_STATUS_LABELS: Record<AssetStatus, { ar: string; en: string }> = {
  in_stock: { ar: 'بالمخزن', en: 'In Stock' },
  assigned: { ar: 'مسلّم لقسم/عهدة', en: 'Assigned' },
  in_use: { ar: 'قيد التشغيل', en: 'In Use' },
  under_maintenance: { ar: 'تحت الصيانة', en: 'Under Maintenance' },
  out_of_service: { ar: 'خارج الخدمة', en: 'Out of Service' },
  retired: { ar: 'مكهن / متقاعد', en: 'Retired' },
  disposed: { ar: 'مستبعد / تم التصرف به', en: 'Disposed' },
};

export const ASSET_CONDITION_LABELS: Record<AssetCondition, { ar: string; en: string }> = {
  excellent: { ar: 'ممتازة', en: 'Excellent' },
  good: { ar: 'جيدة', en: 'Good' },
  fair: { ar: 'متوسطة', en: 'Fair' },
  poor: { ar: 'ضعيفة', en: 'Poor' },
  damaged: { ar: 'تالفة', en: 'Damaged' },
};

export const MAINTENANCE_TYPE_LABELS: Record<MaintenanceType, { ar: string; en: string }> = {
  preventive: { ar: 'وقائية', en: 'Preventive' },
  corrective: { ar: 'تصحيحية', en: 'Corrective' },
  emergency: { ar: 'طارئة', en: 'Emergency' },
};

export const MAINTENANCE_STATUS_LABELS: Record<MaintenanceStatus, { ar: string; en: string }> = {
  open: { ar: 'طلب مفتوح', en: 'Open' },
  in_progress: { ar: 'جاري التنفيذ', en: 'In Progress' },
  completed: { ar: 'مكتملة', en: 'Completed' },
  cancelled: { ar: 'ملغاة', en: 'Cancelled' },
};

export const MOVEMENT_TYPE_LABELS: Record<MovementType, { ar: string; en: string }> = {
  receiving: { ar: 'وارد استلام', en: 'Receiving' },
  opening_balance: { ar: 'رصيد افتتاحي', en: 'Opening Balance' },
  reversal: { ar: 'عكس وارد', en: 'Reversal' },
  adjustment_in: { ar: 'تسوية بالزيادة', en: 'Adjustment (+)' },
  adjustment_out: { ar: 'تسوية بالنقص', en: 'Adjustment (-)' },
  issue: { ar: 'صرف بناءً على طلب', en: 'Request Issue' },
  direct_issue: { ar: 'صرف مباشر', en: 'Direct Issue' },
  return_in: { ar: 'مرتجع مقبول', en: 'Accepted Return' },
  count_adjustment_in: { ar: 'تسوية جرد (+)', en: 'Count Adj (+)' },
  count_adjustment_out: { ar: 'تسوية جرد (-)', en: 'Count Adj (-)' },
  supplier_return: { ar: 'مرتجع لمورد', en: 'Supplier Return' },
  damage: { ar: 'تالف / إهلاك', en: 'Damage Write-off' },
  expiry: { ar: 'منتهي الصلاحية', en: 'Expiry Write-off' },
  transfer_in: { ar: 'تحويل وارد', en: 'Transfer In' },
  transfer_out: { ar: 'تحويل صادر', en: 'Transfer Out' },
};

export const NAV_LABELS: Record<NavSectionId, { ar: string; en: string }> = {
  dashboard: { ar: 'لوحة التحكم', en: 'Dashboard' },
  items: { ar: 'الأصناف والتصنيفات', en: 'Items & Categories' },
  inventory: { ar: 'إدارة المخزون', en: 'Inventory Management' },
  receiving: { ar: 'الوارد والاستلام', en: 'Stock Receiving' },
  issue_requests: { ar: 'طلبات الصرف', en: 'Issue Requests' },
  direct_issue: { ar: 'الصرف وإذن الصرف', en: 'Stock Issuing' },
  returns: { ar: 'المرتجعات', en: 'Returns' },
  stock_count: { ar: 'الجرد والتسويات', en: 'Stock Count & Adjustments' },
  equipment: { ar: 'الأجهزة والعهد والصيانة', en: 'Equipment, Custody & Maint.' },
  departments: { ar: 'الأقسام', en: 'Departments' },
  suppliers: { ar: 'الموردون', en: 'Suppliers' },
  reports: { ar: 'التقارير', en: 'Reports' },
  notifications: { ar: 'الإشعارات', en: 'Notifications' },
  users: { ar: 'المستخدمون والصلاحيات', en: 'Users & Permissions' },
  excel_import: { ar: 'استيراد Excel', en: 'Excel Import' },
  pdf_import: { ar: 'استيراد الأصناف من PDF', en: 'PDF Inventory Import' },
  settings: { ar: 'الإعدادات', en: 'Settings' },
};

export type NavGroupId = 'home' | 'catalog' | 'operations' | 'control' | 'admin';

export const NAV_GROUP_LABELS: Record<NavGroupId, { ar: string; en: string }> = {
  home: { ar: 'الرئيسية والمتابعة', en: 'Overview & Alerts' },
  catalog: { ar: 'دليل الأصناف والمخزون', en: 'Catalog & Stock' },
  operations: { ar: 'حركة الوارد والصرف', en: 'Inbound & Outbound' },
  control: { ar: 'الجرد والأصول والشركاء', en: 'Audit, Assets & Partners' },
  admin: { ar: 'التقارير وإدارة النظام', en: 'Reports & Administration' },
};

export const STOCK_STATUS_LABELS = {
  in_stock: { ar: 'متوفر', en: 'In Stock' },
  low_stock: { ar: 'منخفض', en: 'Low Stock' },
  out_of_stock: { ar: 'نفد الرصيد', en: 'Out of Stock' },
  inactive: { ar: 'موقوف', en: 'Inactive' },
} as const;

export const UI_TEXT = {
  ar: {
    systemTitle: 'نظام إدارة مخازن مستشفى الأكاديمية',
    systemSubtitle: 'الأكاديمية العربية للعلوم والتكنولوجيا والنقل البحري',
    centralWarehouse: 'المخزن المركزي',
    signIn: 'تسجيل الدخول',
    signOut: 'تسجيل الخروج',
    email: 'البريد الإلكتروني',
    password: 'كلمة المرور',
    search: 'بحث...',
    globalSearchPlaceholder: 'بحث شامل (صنف، إذن، طلب، مورد، جهاز...)',
    searchShortcut: 'Ctrl+K',
    add: 'إضافة',
    edit: 'تعديل',
    save: 'حفظ',
    cancel: 'إلغاء',
    close: 'إغلاق',
    activate: 'تفعيل',
    deactivate: 'إيقاف',
    active: 'نشط',
    inactive: 'موقوف',
    status: 'الحالة',
    actions: 'الإجراءات',
    loading: 'جاري التحميل...',
    noData: 'لا توجد بيانات مسجلة حتى الآن',
    print: 'طباعة',
    exportExcel: 'تصدير Excel',
    exportPdf: 'تصدير PDF / طباعة',
    refresh: 'تحديث',
    lastRefresh: 'آخر تحديث',
    columns: 'الأعمدة',
    presets: 'فلاتر محفوظة',
    savePreset: 'حفظ الفلتر الحالي',
    rowsPerPage: 'صفوف/صفحة',
    showing: 'عرض',
    of: 'من',
    selectedRows: 'صف محدد',
    clearSelection: 'إلغاء التحديد',
    unsavedTitle: 'تغييرات غير محفوظة',
    unsavedMessage: 'لديك تعديلات غير محفوظة في هذا النموذج. هل تريد تجاهلها وإغلاق النافذة؟',
    keepEditing: 'الاستمرار في التعديل',
    discardChanges: 'تجاهل التغييرات',
    collapseSidebar: 'طي القائمة الجانبية',
    expandSidebar: 'توسيع القائمة الجانبية',
    markAllRead: 'تحديد الكل كمقروء',
    markRead: 'تحديد كمقروء',
    viewAllNotifications: 'عرض كافة الإشعارات والسجل',
    noSearchResults: 'لم يتم العثور على نتائج مطابقة',
  },
  en: {
    systemTitle: 'AAST Hospital Inventory Management System',
    systemSubtitle: 'Arab Academy for Science, Technology & Maritime Transport',
    centralWarehouse: 'Central Warehouse',
    signIn: 'Sign In',
    signOut: 'Sign Out',
    email: 'Email Address',
    password: 'Password',
    search: 'Search...',
    globalSearchPlaceholder: 'Global search (item, voucher, request, supplier, asset...)',
    searchShortcut: 'Ctrl+K',
    add: 'Add New',
    edit: 'Edit',
    save: 'Save',
    cancel: 'Cancel',
    close: 'Close',
    activate: 'Activate',
    deactivate: 'Deactivate',
    active: 'Active',
    inactive: 'Inactive',
    status: 'Status',
    actions: 'Actions',
    loading: 'Loading...',
    noData: 'No records found yet',
    print: 'Print',
    exportExcel: 'Export Excel',
    exportPdf: 'Export PDF / Print',
    refresh: 'Refresh',
    lastRefresh: 'Last updated',
    columns: 'Columns',
    presets: 'Saved Views',
    savePreset: 'Save Current Filter',
    rowsPerPage: 'Rows',
    showing: 'Showing',
    of: 'of',
    selectedRows: 'selected',
    clearSelection: 'Clear',
    unsavedTitle: 'Unsaved Changes',
    unsavedMessage: 'You have unsaved changes in this form. Discard changes and close?',
    keepEditing: 'Keep Editing',
    discardChanges: 'Discard Changes',
    collapseSidebar: 'Collapse sidebar',
    expandSidebar: 'Expand sidebar',
    markAllRead: 'Mark all read',
    markRead: 'Mark read',
    viewAllNotifications: 'View All & History',
    noSearchResults: 'No matching records found',
  },
} as const;
