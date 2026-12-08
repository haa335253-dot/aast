import type {
  Asset,
  AuditLog,
  Department,
  InventoryBalance,
  InventoryBatch,
  InventoryCount,
  IssueRequest,
  Item,
  NavSectionId,
  StockAdjustment,
  StockIssue,
  StockMovement,
  StockReceipt,
  StockReturn,
  Supplier,
  UserProfile,
  UserRole,
  Warehouse,
} from '../types/erp';
import { classifyMaintenanceDue, getExpiryStatus, sortBatchesFEFO } from './inventoryRules';
import { MOVEMENT_TYPE_LABELS, type Language } from './i18n';
import { canAccessSection, hasPermission } from './permissions';

export interface NavigationIntent {
  section: NavSectionId;
  entityType?:
    | 'item'
    | 'receipt'
    | 'issue_request'
    | 'stock_issue'
    | 'return'
    | 'count'
    | 'adjustment'
    | 'department'
    | 'supplier'
    | 'asset'
    | 'maint';
  entityId?: string;
  filterStatus?: string;
  subTab?: string;
  nonce: number;
}

export type GlobalSearchCategory =
  | 'items'
  | 'receipts'
  | 'issue_requests'
  | 'stock_issues'
  | 'returns'
  | 'counts'
  | 'adjustments'
  | 'departments'
  | 'suppliers'
  | 'assets';

export interface GlobalSearchResultItem {
  id: string;
  category: GlobalSearchCategory;
  title: string;
  subtitle: string;
  code: string;
  intent: Omit<NavigationIntent, 'nonce'>;
}

export interface GlobalSearchDataset {
  items: Item[];
  receipts: StockReceipt[];
  issueRequests: IssueRequest[];
  stockIssues: StockIssue[];
  stockReturns: StockReturn[];
  inventoryCounts: InventoryCount[];
  stockAdjustments: StockAdjustment[];
  departments: Department[];
  suppliers: Supplier[];
  assets: Asset[];
}

export function buildGlobalSearchResults(
  rawQuery: string,
  dataset: GlobalSearchDataset,
  lang: Language,
  limitPerCategory: number = 4
): GlobalSearchResultItem[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const isAr = lang === 'ar';
  const results: GlobalSearchResultItem[] = [];

  const matches = (parts: Array<string | null | undefined>) =>
    parts.some((p) => (p ?? '').toLowerCase().includes(q));

  // 1. Items
  let count = 0;
  for (const it of dataset.items) {
    if (count >= limitPerCategory) break;
    if (matches([it.item_code, it.barcode, it.name_ar, it.name_en, it.manufacturer])) {
      results.push({
        id: `item:${it.id}`,
        category: 'items',
        code: it.item_code,
        title: isAr ? it.name_ar : it.name_en,
        subtitle: `${it.main_category} · ${it.unit_of_measure}`,
        intent: { section: 'items', entityType: 'item', entityId: it.id },
      });
      count += 1;
    }
  }

  // 2. Stock Receipts
  count = 0;
  for (const r of dataset.receipts) {
    if (count >= limitPerCategory) break;
    if (matches([r.receipt_number, r.reference_number, r.suppliers?.name, r.notes])) {
      results.push({
        id: `rec:${r.id}`,
        category: 'receipts',
        code: r.receipt_number,
        title: r.suppliers?.name || r.receipt_number,
        subtitle: `${r.receipt_date} · ${r.status}`,
        intent: { section: 'receiving', entityType: 'receipt', entityId: r.id },
      });
      count += 1;
    }
  }

  // 3. Issue Requests
  count = 0;
  for (const req of dataset.issueRequests) {
    if (count >= limitPerCategory) break;
    if (matches([req.request_number, req.reason, req.departments?.name_ar, req.departments?.name_en])) {
      results.push({
        id: `req:${req.id}`,
        category: 'issue_requests',
        code: req.request_number,
        title: req.departments ? (isAr ? req.departments.name_ar : req.departments.name_en) : req.request_number,
        subtitle: `${req.request_date} · ${req.status}`,
        intent: { section: 'issue_requests', entityType: 'issue_request', entityId: req.id },
      });
      count += 1;
    }
  }

  // 4. Stock Issues
  count = 0;
  for (const iss of dataset.stockIssues) {
    if (count >= limitPerCategory) break;
    if (matches([iss.issue_number, iss.recipient_name, iss.reference_number, iss.departments?.name_ar, iss.departments?.name_en])) {
      results.push({
        id: `iss:${iss.id}`,
        category: 'stock_issues',
        code: iss.issue_number,
        title: iss.recipient_name || iss.issue_number,
        subtitle: `${iss.issue_date} · ${iss.departments ? (isAr ? iss.departments.name_ar : iss.departments.name_en) : iss.issue_type}`,
        intent: { section: 'direct_issue', entityType: 'stock_issue', entityId: iss.id },
      });
      count += 1;
    }
  }

  // 5. Returns
  count = 0;
  for (const ret of dataset.stockReturns) {
    if (count >= limitPerCategory) break;
    if (matches([ret.return_number, ret.return_reason, ret.original_issue_number, ret.returned_by_name])) {
      results.push({
        id: `ret:${ret.id}`,
        category: 'returns',
        code: ret.return_number,
        title: ret.return_reason || ret.return_number,
        subtitle: `${ret.return_date} · ${ret.status}`,
        intent: { section: 'returns', entityType: 'return', entityId: ret.id },
      });
      count += 1;
    }
  }

  // 6. Counts & Adjustments
  count = 0;
  for (const cnt of dataset.inventoryCounts) {
    if (count >= limitPerCategory) break;
    if (matches([cnt.count_number, cnt.notes])) {
      results.push({
        id: `cnt:${cnt.id}`,
        category: 'counts',
        code: cnt.count_number,
        title: cnt.count_number,
        subtitle: `${cnt.count_date} · ${cnt.status}`,
        intent: { section: 'stock_count', entityType: 'count', entityId: cnt.id, subTab: 'counts' },
      });
      count += 1;
    }
  }

  count = 0;
  for (const adj of dataset.stockAdjustments) {
    if (count >= limitPerCategory) break;
    if (matches([adj.adjustment_number, adj.reason, adj.supporting_document, adj.items?.item_code])) {
      results.push({
        id: `adj:${adj.id}`,
        category: 'adjustments',
        code: adj.adjustment_number,
        title: adj.reason || adj.adjustment_number,
        subtitle: `${adj.adjustment_date} · ${adj.status}`,
        intent: { section: 'stock_count', entityType: 'adjustment', entityId: adj.id, subTab: 'adjustments' },
      });
      count += 1;
    }
  }

  // 7. Departments
  count = 0;
  for (const d of dataset.departments) {
    if (count >= limitPerCategory) break;
    if (matches([d.department_code, d.name_ar, d.name_en, d.manager_name])) {
      results.push({
        id: `dept:${d.id}`,
        category: 'departments',
        code: d.department_code,
        title: isAr ? d.name_ar : d.name_en,
        subtitle: d.manager_name || d.department_type,
        intent: { section: 'departments', entityType: 'department', entityId: d.id },
      });
      count += 1;
    }
  }

  // 8. Suppliers
  count = 0;
  for (const s of dataset.suppliers) {
    if (count >= limitPerCategory) break;
    if (matches([s.supplier_code, s.name, s.contact_person, s.phone])) {
      results.push({
        id: `sup:${s.id}`,
        category: 'suppliers',
        code: s.supplier_code,
        title: s.name,
        subtitle: s.contact_person || s.phone || '-',
        intent: { section: 'suppliers', entityType: 'supplier', entityId: s.id },
      });
      count += 1;
    }
  }

  // 9. Equipment / Assets
  count = 0;
  for (const a of dataset.assets) {
    if (count >= limitPerCategory) break;
    if (matches([a.asset_code, a.barcode, a.serial_number, a.name_ar, a.name_en, a.custodian_name])) {
      results.push({
        id: `ast:${a.id}`,
        category: 'assets',
        code: a.asset_code,
        title: isAr ? a.name_ar : a.name_en,
        subtitle: `${a.serial_number || a.category} · ${a.custodian_name || a.status}`,
        intent: { section: 'equipment', entityType: 'asset', entityId: a.id },
      });
      count += 1;
    }
  }

  return results;
}

export interface MovementSeriesBucket {
  dateKey: string;
  label: string;
  inward: number;
  outward: number;
}

export function buildMovementTimeSeries(
  movements: StockMovement[],
  periodDays: number = 30,
  referenceDate: Date = new Date()
): MovementSeriesBucket[] {
  const bucketCount = periodDays <= 7 ? 7 : periodDays <= 30 ? 10 : 12;
  const daysPerBucket = Math.max(1, Math.ceil(periodDays / bucketCount));

  const endDay = new Date(referenceDate.toISOString().slice(0, 10) + 'T00:00:00Z');
  const startMs = endDay.getTime() - (periodDays - 1) * 86400000;

  const buckets: MovementSeriesBucket[] = [];
  for (let i = 0; i < bucketCount; i++) {
    const bStart = new Date(startMs + i * daysPerBucket * 86400000);
    const key = bStart.toISOString().slice(0, 10);
    buckets.push({
      dateKey: key,
      label: key.slice(5),
      inward: 0,
      outward: 0,
    });
  }

  for (const m of movements) {
    const mDate = new Date((m.created_at || '').slice(0, 10) + 'T00:00:00Z');
    if (Number.isNaN(mDate.getTime())) continue;
    const diffDays = Math.floor((mDate.getTime() - startMs) / 86400000);
    if (diffDays < 0 || diffDays >= periodDays) continue;
    const idx = Math.min(bucketCount - 1, Math.floor(diffDays / daysPerBucket));
    const qty = Number(m.quantity_change) || 0;
    if (
      m.movement_type === 'receiving' ||
      m.movement_type === 'opening_balance' ||
      m.movement_type === 'return_in' ||
      m.movement_type === 'adjustment_in' ||
      m.movement_type === 'count_adjustment_in' ||
      m.movement_type === 'transfer_in'
    ) {
      buckets[idx].inward = Number((buckets[idx].inward + Math.abs(qty)).toFixed(3));
    } else if (
      m.movement_type === 'issue' ||
      m.movement_type === 'direct_issue' ||
      m.movement_type === 'adjustment_out' ||
      m.movement_type === 'count_adjustment_out' ||
      m.movement_type === 'reversal' ||
      m.movement_type === 'supplier_return' ||
      m.movement_type === 'damage' ||
      m.movement_type === 'expiry' ||
      m.movement_type === 'transfer_out'
    ) {
      buckets[idx].outward = Number((buckets[idx].outward + Math.abs(qty)).toFixed(3));
    }
  }

  return buckets;
}

export interface DepartmentConsumptionRow {
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  voucherCount: number;
  totalUnitsIssued: number;
}

export function buildDepartmentConsumption(
  stockIssues: StockIssue[],
  departments: Department[],
  periodDays: number = 30,
  referenceDate: Date = new Date()
): DepartmentConsumptionRow[] {
  const deptMap = new Map(departments.map((d) => [d.id, d]));
  const cutoffMs = referenceDate.getTime() - periodDays * 86400000;
  const agg = new Map<string, { vouchers: Set<string>; units: number }>();

  for (const iss of stockIssues) {
    if (iss.status !== 'posted' && iss.status !== 'partially_issued') continue;
    const dtMs = new Date(iss.issue_date + 'T00:00:00Z').getTime();
    if (!Number.isNaN(dtMs) && dtMs < cutoffMs) continue;
    const entry = agg.get(iss.department_id) ?? { vouchers: new Set<string>(), units: 0 };
    entry.vouchers.add(iss.id);
    for (const line of iss.stock_issue_items ?? []) {
      entry.units += (Number(line.issued_quantity) || 0) * (Number(line.conversion_factor) || 1);
    }
    agg.set(iss.department_id, entry);
  }

  return Array.from(agg.entries())
    .map(([deptId, val]) => {
      const dept = deptMap.get(deptId);
      return {
        departmentId: deptId,
        departmentNameAr: dept?.name_ar || deptId,
        departmentNameEn: dept?.name_en || deptId,
        voucherCount: val.vouchers.size,
        totalUnitsIssued: Number(val.units.toFixed(3)),
      };
    })
    .sort((a, b) => b.totalUnitsIssued - a.totalUnitsIssued)
    .slice(0, 6);
}

export type UnifiedNotificationCategory =
  | 'pending_actions'
  | 'inventory_alerts'
  | 'expiry_alerts'
  | 'maintenance_alerts';

export type NotificationSeverity = 'critical' | 'warning' | 'info';

export interface UnifiedNotification {
  id: string;
  category: UnifiedNotificationCategory;
  severity: NotificationSeverity;
  titleAr: string;
  titleEn: string;
  subtitleAr: string;
  subtitleEn: string;
  timestamp: string;
  intent: Omit<NavigationIntent, 'nonce'>;
}

export function buildUnifiedNotifications(params: {
  items: Item[];
  balances: InventoryBalance[];
  batches: InventoryBatch[];
  receipts: StockReceipt[];
  issueRequests: IssueRequest[];
  inventoryCounts: InventoryCount[];
  stockAdjustments: StockAdjustment[];
  assets: Asset[];
  referenceDate?: Date;
}): UnifiedNotification[] {
  const {
    items,
    balances,
    batches,
    receipts,
    issueRequests,
    inventoryCounts,
    stockAdjustments,
    assets,
    referenceDate = new Date(),
  } = params;

  const list: UnifiedNotification[] = [];

  // Note: Issue requests no longer require an approval step (direct issuing workflow).
  // Pending Receipts
  for (const r of receipts) {
    if (r.status === 'pending_approval') {
      list.push({
        id: `rec_pending:${r.id}`,
        category: 'pending_actions',
        severity: 'warning',
        titleAr: `إذن استلام وارد بانتظار الاعتماد: ${r.receipt_number}`,
        titleEn: `Stock Receipt Pending: ${r.receipt_number}`,
        subtitleAr: `${r.suppliers?.name || '-'} · ${r.receipt_date}`,
        subtitleEn: `${r.suppliers?.name || '-'} · ${r.receipt_date}`,
        timestamp: r.created_at,
        intent: { section: 'receiving', entityType: 'receipt', entityId: r.id },
      });
    }
  }

  // Pending Counts
  for (const c of inventoryCounts) {
    if (c.status === 'pending_approval') {
      list.push({
        id: `cnt_pending:${c.id}`,
        category: 'pending_actions',
        severity: 'warning',
        titleAr: `محضر جرد بانتظار الاعتماد: ${c.count_number}`,
        titleEn: `Inventory Count Pending: ${c.count_number}`,
        subtitleAr: c.count_date,
        subtitleEn: c.count_date,
        timestamp: c.created_at,
        intent: { section: 'stock_count', entityType: 'count', entityId: c.id, subTab: 'counts' },
      });
    }
  }

  // Pending Adjustments
  for (const a of stockAdjustments) {
    if (a.status === 'pending_approval') {
      list.push({
        id: `adj_pending:${a.id}`,
        category: 'pending_actions',
        severity: 'warning',
        titleAr: `تسوية مخزنية بانتظار الاعتماد: ${a.adjustment_number}`,
        titleEn: `Stock Adjustment Pending: ${a.adjustment_number}`,
        subtitleAr: `${a.items?.name_ar || ''} (${a.quantity_change})`,
        subtitleEn: `${a.items?.name_en || ''} (${a.quantity_change})`,
        timestamp: a.created_at,
        intent: { section: 'stock_count', entityType: 'adjustment', entityId: a.id, subTab: 'adjustments' },
      });
    }
  }

  // Low Stock / Out of Stock
  const balMap = new Map<string, number>();
  for (const b of balances) {
    balMap.set(b.item_id, (balMap.get(b.item_id) ?? 0) + Number(b.available_quantity));
  }
  for (const it of items) {
    if (it.status !== 'active') continue;
    const av = balMap.get(it.id) ?? 0;
    if (av < Number(it.min_stock_level) || (it.reorder_level > 0 && av <= Number(it.reorder_level))) {
      const isCritical = av <= 0;
      list.push({
        id: `low_stock:${it.id}`,
        category: 'inventory_alerts',
        severity: isCritical ? 'critical' : 'warning',
        titleAr: isCritical
          ? `نفاد رصيد صنف: ${it.item_code} · ${it.name_ar}`
          : `انخفاض المخزون عن الحد: ${it.item_code} · ${it.name_ar}`,
        titleEn: isCritical
          ? `Out of Stock: ${it.item_code} · ${it.name_en}`
          : `Low Stock Alert: ${it.item_code} · ${it.name_en}`,
        subtitleAr: `المتاح: ${av} ${it.unit_of_measure} / الحد الأدنى: ${it.min_stock_level}`,
        subtitleEn: `Available: ${av} ${it.unit_of_measure} / Min: ${it.min_stock_level}`,
        timestamp: it.updated_at || it.created_at,
        intent: { section: 'items', entityType: 'item', entityId: it.id },
      });
    }
  }

  // Expiry & Expired Batches
  const sortedBatches = sortBatchesFEFO(
    batches.filter((b) => Number(b.available_quantity) > 0 && Boolean(b.expiry_date)),
    referenceDate
  );
  for (const b of sortedBatches) {
    const st = getExpiryStatus(b.expiry_date, referenceDate, 90);
    if (st !== 'expired' && st !== 'expiring_soon') continue;
    list.push({
      id: `expiry:${b.id}`,
      category: 'expiry_alerts',
      severity: st === 'expired' ? 'critical' : 'warning',
      titleAr:
        st === 'expired'
          ? `تشغيلة منتهية الصلاحية: ${b.items?.name_ar || b.item_id}`
          : `قريبة انتهاء الصلاحية: ${b.items?.name_ar || b.item_id}`,
      titleEn:
        st === 'expired'
          ? `Expired Batch: ${b.items?.name_en || b.item_id}`
          : `Expiring Soon: ${b.items?.name_en || b.item_id}`,
      subtitleAr: `تشغيلة ${b.batch_number || '-'} · الصلاحية ${b.expiry_date} · المتاح ${b.available_quantity}`,
      subtitleEn: `Batch ${b.batch_number || '-'} · Exp ${b.expiry_date} · Avail ${b.available_quantity}`,
      timestamp: b.last_movement_at || b.expiry_date || '',
      intent: { section: 'inventory', subTab: 'balances' },
    });
  }

  // Maintenance Due / Overdue
  for (const { asset, status, daysDelta } of classifyMaintenanceDue(assets, referenceDate, 30)) {
    list.push({
      id: `maint:${asset.id}`,
      category: 'maintenance_alerts',
      severity: status === 'overdue' ? 'critical' : 'warning',
      titleAr:
        status === 'overdue'
          ? `صيانة متأخرة: ${asset.asset_code} · ${asset.name_ar}`
          : `صيانة دورية مستحقة: ${asset.asset_code} · ${asset.name_ar}`,
      titleEn:
        status === 'overdue'
          ? `Overdue Maintenance: ${asset.asset_code} · ${asset.name_en}`
          : `Maintenance Due Soon: ${asset.asset_code} · ${asset.name_en}`,
      subtitleAr: `الموعد: ${asset.next_maintenance_date || '-'} (${status === 'overdue' ? `متأخر ${Math.abs(daysDelta)} يوم` : `خلال ${daysDelta} يوم`})`,
      subtitleEn: `Due: ${asset.next_maintenance_date || '-'} (${status === 'overdue' ? `${Math.abs(daysDelta)}d overdue` : `in ${daysDelta}d`})`,
      timestamp: asset.next_maintenance_date || asset.updated_at,
      intent: { section: 'equipment', entityType: 'asset', entityId: asset.id },
    });
  }

  return list;
}

export type ItemStockStatus = 'in_stock' | 'low_stock' | 'out_of_stock' | 'inactive';

export interface ItemStockSummary {
  available: number;
  reserved: number;
  total: number;
  quarantined: number;
  totalReceived: number;
  totalIssued: number;
  stockStatus: ItemStockStatus;
  earliestExpiry: string | null;
  batches: InventoryBatch[];
  movements: StockMovement[];
  receiptLines: Array<{ receipt: StockReceipt; quantity: number; accepted: number; batch: string; expiry: string | null }>;
  issueLines: Array<{ issue: StockIssue; quantity: number; batch: string; expiry: string | null }>;
}

export function computeItemStockSummary(params: {
  item: Item;
  balances: InventoryBalance[];
  batches: InventoryBatch[];
  movements: StockMovement[];
  receipts: StockReceipt[];
  stockIssues: StockIssue[];
  referenceDate?: Date;
}): ItemStockSummary {
  const { item, balances, batches, movements, receipts, stockIssues, referenceDate = new Date() } = params;
  const itemBalances = balances.filter((b) => b.item_id === item.id);
  const available = Number(
    itemBalances.reduce((s, b) => s + Number(b.available_quantity), 0).toFixed(3)
  );
  const reserved = Number(
    itemBalances.reduce((s, b) => s + Number(b.reserved_quantity), 0).toFixed(3)
  );
  const total = Number((available + reserved).toFixed(3));

  const itemBatches = sortBatchesFEFO(
    batches.filter((b) => b.item_id === item.id),
    referenceDate
  );
  const quarantined = Number(
    itemBatches.reduce((s, b) => s + Number(b.quarantined_quantity), 0).toFixed(3)
  );
  const earliestExpiry =
    itemBatches.find((b) => Number(b.available_quantity) > 0 && b.expiry_date)?.expiry_date ?? null;

  let stockStatus: ItemStockStatus;
  if (item.status !== 'active') {
    stockStatus = 'inactive';
  } else if (available <= 0) {
    stockStatus = 'out_of_stock';
  } else if (
    available < Number(item.min_stock_level) ||
    (item.reorder_level > 0 && available <= Number(item.reorder_level))
  ) {
    stockStatus = 'low_stock';
  } else {
    stockStatus = 'in_stock';
  }

  const itemMovements = movements
    .filter((m) => m.item_id === item.id)
    .slice()
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  const receiptLines: ItemStockSummary['receiptLines'] = [];
  for (const r of receipts) {
    for (const li of r.stock_receipt_items ?? []) {
      if (li.item_id === item.id) {
        receiptLines.push({
          receipt: r,
          quantity: Number(li.quantity),
          accepted: Number(li.accepted_quantity),
          batch: li.batch_number,
          expiry: li.expiry_date,
        });
      }
    }
  }

  const issueLines: ItemStockSummary['issueLines'] = [];
  for (const iss of stockIssues) {
    for (const li of iss.stock_issue_items ?? []) {
      if (li.item_id === item.id) {
        issueLines.push({
          issue: iss,
          quantity: Number(li.issued_quantity),
          batch: li.batch_number,
          expiry: li.expiry_date,
        });
      }
    }
  }

  const totalReceived =
    itemMovements.length > 0
      ? Number(
          itemMovements
            .filter(
              (m) =>
                m.movement_type === 'receiving' ||
                m.movement_type === 'opening_balance' ||
                m.movement_type === 'return_in' ||
                m.movement_type === 'transfer_in' ||
                m.movement_type === 'adjustment_in' ||
                m.movement_type === 'count_adjustment_in'
            )
            .reduce((s, m) => s + Math.abs(Number(m.quantity_change) || 0), 0)
            .toFixed(3)
        )
      : Number(
          receiptLines
            .filter((rl) => rl.receipt.status === 'posted')
            .reduce((s, rl) => s + rl.accepted, 0)
            .toFixed(3)
        );

  const totalIssued =
    itemMovements.length > 0
      ? Number(
          itemMovements
            .filter((m) => m.movement_type === 'issue' || m.movement_type === 'direct_issue')
            .reduce((s, m) => s + Math.abs(Number(m.quantity_change) || 0), 0)
            .toFixed(3)
        )
      : Number(
          issueLines
            .filter((il) => il.issue.status === 'posted' || il.issue.status === 'partially_issued')
            .reduce((s, il) => s + il.quantity, 0)
            .toFixed(3)
        );

  return {
    available,
    reserved,
    total,
    quarantined,
    totalReceived,
    totalIssued,
    stockStatus,
    earliestExpiry,
    batches: itemBatches,
    movements: itemMovements,
    receiptLines,
    issueLines,
  };
}

export function findDuplicateItem(params: {
  items: Item[];
  itemCode: string;
  barcode?: string | null;
  excludeItemId?: string | null;
}): { reason: 'item_code' | 'barcode'; item: Item } | null {
  const normCode = params.itemCode.trim().toLowerCase();
  const normBarcode = (params.barcode ?? '').trim().toLowerCase();

  for (const item of params.items) {
    if (params.excludeItemId && item.id === params.excludeItemId) continue;
    if (normCode && item.item_code.trim().toLowerCase() === normCode) {
      return { reason: 'item_code', item };
    }
    if (normBarcode && (item.barcode ?? '').trim().toLowerCase() === normBarcode) {
      return { reason: 'barcode', item };
    }
  }
  return null;
}

export function validateDirectIssueLines(params: {
  lines: Array<{
    item_id: string;
    batch_id?: string | null;
    issued_quantity: number;
    conversion_factor: number;
  }>;
  warehouseId: string;
  balances: InventoryBalance[];
  batches: InventoryBatch[];
  referenceDate?: Date;
}): { valid: boolean; errors: string[] } {
  const { lines, warehouseId, balances, batches, referenceDate = new Date() } = params;
  const errors: string[] = [];

  if (!warehouseId) {
    errors.push('Warehouse is required.');
    return { valid: false, errors };
  }
  if (lines.length === 0) {
    errors.push('At least one issue line is required.');
    return { valid: false, errors };
  }

  const availByItem = new Map<string, number>();
  for (const b of balances) {
    if (b.warehouse_id === warehouseId) {
      availByItem.set(b.item_id, (availByItem.get(b.item_id) ?? 0) + Number(b.available_quantity));
    }
  }

  const requestedByItem = new Map<string, number>();
  lines.forEach((line, idx) => {
    const qty = Number(line.issued_quantity);
    const cf = Number(line.conversion_factor) || 1;
    if (!line.item_id) {
      errors.push(`Line ${idx + 1}: Item is required.`);
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      errors.push(`Line ${idx + 1}: Issued quantity must be greater than zero.`);
      return;
    }
    const baseQty = Number((qty * cf).toFixed(3));
    requestedByItem.set(line.item_id, Number(((requestedByItem.get(line.item_id) ?? 0) + baseQty).toFixed(3)));

    if (line.batch_id) {
      const batch = batches.find((b) => b.id === line.batch_id && b.warehouse_id === warehouseId && b.item_id === line.item_id);
      if (!batch) {
        errors.push(`Line ${idx + 1}: Selected batch was not found in this warehouse.`);
      } else if (getExpiryStatus(batch.expiry_date, referenceDate) === 'expired') {
        errors.push(`Line ${idx + 1}: Selected batch ${batch.batch_number} is expired.`);
      } else if (Number(batch.available_quantity) < baseQty - 0.0001) {
        errors.push(`Line ${idx + 1}: Batch ${batch.batch_number} available (${batch.available_quantity}) is less than requested (${baseQty}).`);
      }
    }
  });

  for (const [itemId, totalBaseReq] of requestedByItem.entries()) {
    const totalAvail = availByItem.get(itemId) ?? 0;
    const nonExpBatchAvail = batches
      .filter(
        (b) =>
          b.warehouse_id === warehouseId &&
          b.item_id === itemId &&
          Number(b.available_quantity) > 0 &&
          getExpiryStatus(b.expiry_date, referenceDate) !== 'expired'
      )
      .reduce((s, b) => s + Number(b.available_quantity), 0);

    const issuable = Math.min(totalAvail, nonExpBatchAvail);
    if (issuable < totalBaseReq - 0.0001) {
      errors.push(`Item ${itemId}: Insufficient non-expired available stock (available ${issuable}, requested ${totalBaseReq}).`);
    }
  }

  return { valid: errors.length === 0, errors };
}

export function sortAndPaginateRows<T>(params: {
  rows: T[];
  sortKey?: string | null;
  sortDir?: 'asc' | 'desc';
  getSortValue?: (row: T, key: string) => string | number | null | undefined;
  page: number;
  pageSize: number;
}): { sortedRows: T[]; pagedRows: T[]; totalPages: number; safePage: number } {
  const { rows, sortKey, sortDir = 'asc', getSortValue, page, pageSize } = params;
  const sortedRows = [...rows];
  if (sortKey && getSortValue) {
    sortedRows.sort((a, b) => {
      const va = getSortValue(a, sortKey);
      const vb = getSortValue(b, sortKey);
      let cmp = 0;
      if (typeof va === 'number' && typeof vb === 'number') {
        cmp = va - vb;
      } else {
        cmp = String(va ?? '').localeCompare(String(vb ?? ''), undefined, { numeric: true });
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }
  const safeSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(sortedRows.length / safeSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * safeSize;
  const pagedRows = sortedRows.slice(start, start + safeSize);
  return { sortedRows, pagedRows, totalPages, safePage };
}

export interface WarehouseDistributionRow {
  warehouseId: string;
  warehouseCode: string;
  nameAr: string;
  nameEn: string;
  isCentral: boolean;
  status: Warehouse['status'];
  itemCount: number;
  totalAvailable: number;
  totalReserved: number;
  totalQuantity: number;
}

export function buildWarehouseDistribution(
  warehouses: Warehouse[],
  balances: InventoryBalance[],
  items: Item[] = []
): WarehouseDistributionRow[] {
  const activeItemIds = new Set(
    items.filter((it) => it.status === 'active').map((it) => it.id)
  );
  const hasItemList = items.length > 0;

  const agg = new Map<
    string,
    { itemIds: Set<string>; available: number; reserved: number }
  >();

  for (const b of balances) {
    const avail = Number(b.available_quantity) || 0;
    const res = Number(b.reserved_quantity) || 0;
    const entry = agg.get(b.warehouse_id) ?? {
      itemIds: new Set<string>(),
      available: 0,
      reserved: 0,
    };
    if ((avail > 0 || res > 0) && (!hasItemList || activeItemIds.has(b.item_id))) {
      entry.itemIds.add(b.item_id);
    }
    entry.available += avail;
    entry.reserved += res;
    agg.set(b.warehouse_id, entry);
  }

  return warehouses
    .map((wh) => {
      const stats = agg.get(wh.id);
      const totalAvailable = Number((stats?.available ?? 0).toFixed(3));
      const totalReserved = Number((stats?.reserved ?? 0).toFixed(3));
      return {
        warehouseId: wh.id,
        warehouseCode: wh.warehouse_code,
        nameAr: wh.name_ar,
        nameEn: wh.name_en,
        isCentral: Boolean(wh.is_central),
        status: wh.status,
        itemCount: stats?.itemIds.size ?? 0,
        totalAvailable,
        totalReserved,
        totalQuantity: Number((totalAvailable + totalReserved).toFixed(3)),
      };
    })
    .sort((a, b) => b.totalQuantity - a.totalQuantity || Number(b.isCentral) - Number(a.isCentral));
}

export interface ConsumptionTrendPoint {
  dateKey: string;
  label: string;
  consumedUnits: number;
  receivedUnits: number;
  outwardEvents: number;
}

export function buildConsumptionTrendSeries(
  movements: StockMovement[],
  periodDays: number = 7,
  referenceDate: Date = new Date()
): ConsumptionTrendPoint[] {
  const bucketCount = periodDays <= 7 ? 7 : periodDays <= 30 ? 10 : 12;
  const daysPerBucket = Math.max(1, Math.ceil(periodDays / bucketCount));

  const endDay = new Date(referenceDate.toISOString().slice(0, 10) + 'T00:00:00Z');
  const startMs = endDay.getTime() - (periodDays - 1) * 86400000;

  const points: ConsumptionTrendPoint[] = [];
  for (let i = 0; i < bucketCount; i++) {
    const bStart = new Date(startMs + i * daysPerBucket * 86400000);
    const key = bStart.toISOString().slice(0, 10);
    points.push({
      dateKey: key,
      label: key.slice(5),
      consumedUnits: 0,
      receivedUnits: 0,
      outwardEvents: 0,
    });
  }

  for (const m of movements) {
    const mDate = new Date((m.created_at || '').slice(0, 10) + 'T00:00:00Z');
    if (Number.isNaN(mDate.getTime())) continue;
    const diffDays = Math.floor((mDate.getTime() - startMs) / 86400000);
    if (diffDays < 0 || diffDays >= periodDays) continue;
    const idx = Math.min(bucketCount - 1, Math.floor(diffDays / daysPerBucket));
    const qty = Math.abs(Number(m.quantity_change) || 0);

    if (
      m.movement_type === 'issue' ||
      m.movement_type === 'direct_issue' ||
      m.movement_type === 'damage' ||
      m.movement_type === 'expiry'
    ) {
      points[idx].consumedUnits = Number((points[idx].consumedUnits + qty).toFixed(3));
      points[idx].outwardEvents += 1;
    } else if (m.movement_type === 'receiving' || m.movement_type === 'return_in') {
      points[idx].receivedUnits = Number((points[idx].receivedUnits + qty).toFixed(3));
    }
  }

  return points;
}

export interface DelayedIssueRequestAlert {
  request: IssueRequest;
  daysOpen: number;
}

export function detectDelayedIssueRequests(
  issueRequests: IssueRequest[],
  referenceDate: Date = new Date(),
  thresholdDays: number = 3
): DelayedIssueRequestAlert[] {
  const refDayMs = new Date(referenceDate.toISOString().slice(0, 10) + 'T00:00:00Z').getTime();
  const delayed: DelayedIssueRequestAlert[] = [];

  for (const req of issueRequests) {
    if (
      req.status !== 'open' &&
      req.status !== 'approved' &&
      req.status !== 'partially_issued'
    ) {
      continue;
    }
    const rawDate = (req.request_date || req.created_at || '').slice(0, 10);
    const reqMs = new Date(rawDate + 'T00:00:00Z').getTime();
    if (Number.isNaN(reqMs)) continue;
    const daysOpen = Math.floor((refDayMs - reqMs) / 86400000);
    if (daysOpen >= thresholdDays) {
      delayed.push({ request: req, daysOpen });
    }
  }

  return delayed.sort((a, b) => b.daysOpen - a.daysOpen);
}

export interface RecentActivityItem {
  id: string;
  source: 'audit' | 'movement';
  timestamp: string;
  actorName: string;
  operationAr: string;
  operationEn: string;
  subjectAr: string;
  subjectEn: string;
  warehouseAr: string;
  warehouseEn: string;
  documentNumber: string;
  quantityChange?: number;
  intent: Omit<NavigationIntent, 'nonce'>;
}

const AUDIT_ACTION_LABELS: Record<string, { ar: string; en: string; section: NavSectionId }> = {
  USER_LOGIN: { ar: 'تسجيل دخول', en: 'User Sign In', section: 'users' },
  CREATE_USER: { ar: 'إنشاء مستخدم', en: 'Create User', section: 'users' },
  UPDATE_USER: { ar: 'تحديث مستخدم', en: 'Update User', section: 'users' },
  CREATE_ITEM: { ar: 'إضافة صنف', en: 'Create Item', section: 'items' },
  UPDATE_ITEM: { ar: 'تعديل صنف', en: 'Update Item', section: 'items' },
  CREATE_RECEIPT: { ar: 'إنشاء إذن استلام', en: 'Create Receipt', section: 'receiving' },
  SUBMIT_RECEIPT: { ar: 'إرسال استلام للاعتماد', en: 'Submit Receipt', section: 'receiving' },
  APPROVE_RECEIPT: { ar: 'اعتماد إذن استلام', en: 'Approve Receipt', section: 'receiving' },
  POST_RECEIPT: { ar: 'ترحيل إذن استلام', en: 'Post Receipt', section: 'receiving' },
  REVERSE_RECEIPT: { ar: 'عكس إذن استلام', en: 'Reverse Receipt', section: 'receiving' },
  CREATE_ISSUE_REQUEST: { ar: 'إنشاء طلب صرف', en: 'Create Issue Request', section: 'issue_requests' },
  CREATE_ISSUE: { ar: 'إذن صرف مخزني', en: 'Stock Issue', section: 'direct_issue' },
  POST_ISSUE: { ar: 'ترحيل إذن صرف', en: 'Post Stock Issue', section: 'direct_issue' },
  CREATE_RETURN: { ar: 'تسجيل مرتجع', en: 'Record Return', section: 'returns' },
  INSPECT_RETURN: { ar: 'فحص مرتجع', en: 'Inspect Return', section: 'returns' },
  CREATE_COUNT: { ar: 'بدء محضر جرد', en: 'Start Stock Count', section: 'stock_count' },
  APPROVE_COUNT: { ar: 'اعتماد محضر جرد', en: 'Approve Stock Count', section: 'stock_count' },
  CREATE_ADJUSTMENT: { ar: 'تسوية مخزنية', en: 'Stock Adjustment', section: 'stock_count' },
  APPROVE_ADJUSTMENT: { ar: 'اعتماد تسوية مخزنية', en: 'Approve Adjustment', section: 'stock_count' },
};

function resolveAuditIntent(log: AuditLog): Omit<NavigationIntent, 'nonce'> {
  const docType = (log.document_type || '').toLowerCase();
  if (docType.includes('receipt')) {
    return { section: 'receiving', entityType: 'receipt', entityId: log.document_id || undefined };
  }
  if (docType.includes('issue_request')) {
    return { section: 'issue_requests', entityType: 'issue_request', entityId: log.document_id || undefined };
  }
  if (docType.includes('issue')) {
    return { section: 'direct_issue', entityType: 'stock_issue', entityId: log.document_id || undefined };
  }
  if (docType.includes('return')) {
    return { section: 'returns', entityType: 'return', entityId: log.document_id || undefined };
  }
  if (docType.includes('count')) {
    return { section: 'stock_count', entityType: 'count', entityId: log.document_id || undefined, subTab: 'counts' };
  }
  if (docType.includes('adjustment')) {
    return { section: 'stock_count', entityType: 'adjustment', entityId: log.document_id || undefined, subTab: 'adjustments' };
  }
  if (docType.includes('item')) {
    return { section: 'items', entityType: 'item', entityId: log.document_id || undefined };
  }
  if (docType.includes('asset') || docType.includes('maintenance')) {
    return { section: 'equipment', entityType: 'asset', entityId: log.document_id || undefined };
  }
  const meta = AUDIT_ACTION_LABELS[log.action];
  return { section: meta?.section ?? 'dashboard' };
}

export function buildRecentActivityFeed(params: {
  auditLogs: AuditLog[];
  movements: StockMovement[];
  userProfiles?: UserProfile[];
  warehouses?: Warehouse[];
  items?: Item[];
  limitCount?: number;
}): RecentActivityItem[] {
  const {
    auditLogs,
    movements,
    userProfiles = [],
    warehouses = [],
    items = [],
    limitCount = 40,
  } = params;

  const userMap = new Map(userProfiles.map((u) => [u.id, u]));
  const whMap = new Map(warehouses.map((w) => [w.id, w]));
  const itemMap = new Map(items.map((it) => [it.id, it]));

  const entries: RecentActivityItem[] = [];

  for (const mov of movements.slice(0, limitCount)) {
    const item = mov.items || itemMap.get(mov.item_id);
    const wh = whMap.get(mov.warehouse_id);
    const performer = mov.user_profiles || (mov.performed_by ? userMap.get(mov.performed_by) : undefined);
    const actorName =
      performer?.full_name_ar ||
      performer?.full_name_en ||
      performer?.email ||
      '-';
    const movLabel = MOVEMENT_TYPE_LABELS[mov.movement_type];

    entries.push({
      id: `mov:${mov.id}`,
      source: 'movement',
      timestamp: mov.created_at || '',
      actorName,
      operationAr: movLabel?.ar ?? mov.movement_type,
      operationEn: movLabel?.en ?? mov.movement_type,
      subjectAr: item ? `${item.item_code} · ${item.name_ar}` : mov.item_id,
      subjectEn: item ? `${item.item_code} · ${item.name_en}` : mov.item_id,
      warehouseAr: wh?.name_ar ?? '-',
      warehouseEn: wh?.name_en ?? '-',
      documentNumber: mov.reference_number || mov.movement_number,
      quantityChange: Number(mov.quantity_change) || 0,
      intent: { section: 'inventory', subTab: 'movements' },
    });
  }

  for (const log of auditLogs.slice(0, limitCount)) {
    if (log.action === 'USER_LOGIN') continue;
    const label = AUDIT_ACTION_LABELS[log.action];
    entries.push({
      id: `aud:${log.id}`,
      source: 'audit',
      timestamp: log.created_at || '',
      actorName: log.user_name || log.user_email || '-',
      operationAr: label?.ar ?? log.action,
      operationEn: label?.en ?? log.action,
      subjectAr: log.details || log.document_type || '-',
      subjectEn: log.details || log.document_type || '-',
      warehouseAr: '-',
      warehouseEn: '-',
      documentNumber: log.document_number || '-',
      intent: resolveAuditIntent(log),
    });
  }

  return entries
    .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
    .slice(0, limitCount);
}

export type DashboardQuickActionId =
  | 'add_item'
  | 'create_receipt'
  | 'direct_issue'
  | 'create_issue_request'
  | 'add_supplier'
  | 'view_inventory'
  | 'stock_count'
  | 'view_reports';

export interface DashboardQuickAction {
  id: DashboardQuickActionId;
  labelAr: string;
  labelEn: string;
  descAr: string;
  descEn: string;
  intent: Omit<NavigationIntent, 'nonce'>;
}

export function getDashboardQuickActions(role: UserRole | undefined | null): DashboardQuickAction[] {
  if (!role) return [];
  const actions: DashboardQuickAction[] = [];

  if (hasPermission(role, 'manage_items') && canAccessSection(role, 'items')) {
    actions.push({
      id: 'add_item',
      labelAr: 'إضافة صنف جديد',
      labelEn: 'Add New Item',
      descAr: 'تعريف صنف طبي أو مستهلك بالدليل',
      descEn: 'Register catalog item & thresholds',
      intent: { section: 'items' },
    });
  }

  if (hasPermission(role, 'create_receipt') && canAccessSection(role, 'receiving')) {
    actions.push({
      id: 'create_receipt',
      labelAr: 'تسجيل إذن استلام',
      labelEn: 'Record Stock Receipt',
      descAr: 'استلام وارد مورد وفحص التشغيلات',
      descEn: 'Log supplier delivery & batches',
      intent: { section: 'receiving' },
    });
  }

  if (hasPermission(role, 'issue_stock') && canAccessSection(role, 'direct_issue')) {
    actions.push({
      id: 'direct_issue',
      labelAr: 'إصدار إذن صرف',
      labelEn: 'Record Stock Issue',
      descAr: 'صرف مباشر للأقسام وفق FEFO',
      descEn: 'Issue stock to wards via FEFO',
      intent: { section: 'direct_issue' },
    });
  }

  if (hasPermission(role, 'create_issue_request') && canAccessSection(role, 'issue_requests')) {
    actions.push({
      id: 'create_issue_request',
      labelAr: 'إنشاء طلب صرف',
      labelEn: 'Create Issue Request',
      descAr: 'تقديم طلب احتياج للأقسام العلاجية',
      descEn: 'Submit department requisition',
      intent: { section: 'issue_requests' },
    });
  }

  if (hasPermission(role, 'manage_suppliers') && canAccessSection(role, 'suppliers')) {
    actions.push({
      id: 'add_supplier',
      labelAr: 'إدارة الموردين',
      labelEn: 'Manage Suppliers',
      descAr: 'إضافة وتحديث بيانات الموردين',
      descEn: 'Register & update vendor profiles',
      intent: { section: 'suppliers' },
    });
  }

  if (hasPermission(role, 'view_inventory') && canAccessSection(role, 'inventory')) {
    actions.push({
      id: 'view_inventory',
      labelAr: 'مراجعة المخزون والأرصدة',
      labelEn: 'View Stock Balances',
      descAr: 'استعراض أرصدة المخازن والتشغيلات',
      descEn: 'Inspect warehouse balances & lots',
      intent: { section: 'inventory', subTab: 'balances' },
    });
  }

  if (
    (hasPermission(role, 'manage_stock_count') || hasPermission(role, 'approve_stock_count')) &&
    canAccessSection(role, 'stock_count')
  ) {
    actions.push({
      id: 'stock_count',
      labelAr: 'الجرد والتسويات',
      labelEn: 'Stock Count & Adjustments',
      descAr: 'بدء جرد فعلي أو اعتماد تسوية',
      descEn: 'Run physical count or review variances',
      intent: { section: 'stock_count', subTab: 'counts' },
    });
  }

  if (hasPermission(role, 'view_reports') && canAccessSection(role, 'reports')) {
    actions.push({
      id: 'view_reports',
      labelAr: 'التقارير الرسمية',
      labelEn: 'Official Reports',
      descAr: 'تصدير وطباعة تقارير المستشفى',
      descEn: 'Export & print institutional reports',
      intent: { section: 'reports' },
    });
  }

  return actions;
}

export interface StockHealthBreakdown {
  activeItemsCount: number;
  healthyCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  healthPercentage: number;
  totalAvailableUnits: number;
  totalReservedUnits: number;
}

export function computeStockHealthBreakdown(
  items: Item[],
  balances: InventoryBalance[]
): StockHealthBreakdown {
  const availMap = new Map<string, { avail: number; res: number }>();
  for (const b of balances) {
    const prev = availMap.get(b.item_id) ?? { avail: 0, res: 0 };
    availMap.set(b.item_id, {
      avail: prev.avail + Number(b.available_quantity || 0),
      res: prev.res + Number(b.reserved_quantity || 0),
    });
  }

  let activeItemsCount = 0;
  let healthyCount = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let totalAvailableUnits = 0;
  let totalReservedUnits = 0;

  for (const item of items) {
    if (item.status !== 'active') continue;
    activeItemsCount += 1;
    const bal = availMap.get(item.id) ?? { avail: 0, res: 0 };
    totalAvailableUnits += bal.avail;
    totalReservedUnits += bal.res;

    if (bal.avail <= 0) {
      outOfStockCount += 1;
    } else if (
      bal.avail < Number(item.min_stock_level) ||
      (item.reorder_level > 0 && bal.avail <= Number(item.reorder_level))
    ) {
      lowStockCount += 1;
    } else {
      healthyCount += 1;
    }
  }

  const healthPercentage =
    activeItemsCount === 0
      ? 100
      : Math.round((healthyCount / activeItemsCount) * 100);

  return {
    activeItemsCount,
    healthyCount,
    lowStockCount,
    outOfStockCount,
    healthPercentage,
    totalAvailableUnits: Number(totalAvailableUnits.toFixed(3)),
    totalReservedUnits: Number(totalReservedUnits.toFixed(3)),
  };
}

