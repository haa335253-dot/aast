import type {
  Asset,
  InventoryBalance,
  InventoryBatch,
  InventoryCountStatus,
  Item,
  MainCategory,
  ReturnStatus,
  StockIssue,
  StockMovement,
  StockReceipt,
  Warehouse,
} from '../types/erp';

export type ExpiryStatus = 'expired' | 'expiring_soon' | 'normal' | 'no_expiry';

export function getExpiryStatus(
  expiryDate: string | null | undefined,
  referenceDate: Date = new Date(),
  soonThresholdDays: number = 90
): ExpiryStatus {
  if (!expiryDate) return 'no_expiry';
  const ref = new Date(referenceDate.toISOString().slice(0, 10) + 'T00:00:00Z');
  const exp = new Date(expiryDate.slice(0, 10) + 'T00:00:00Z');
  if (Number.isNaN(exp.getTime())) return 'no_expiry';

  const diffDays = Math.floor((exp.getTime() - ref.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return 'expired';
  if (diffDays <= soonThresholdDays) return 'expiring_soon';
  return 'normal';
}

/**
 * Sorts batches using FEFO (First Expired, First Out):
 * - Non-expired batches with earliest expiry date come first.
 * - Batches without an expiry date come after dated non-expired batches.
 * - Expired batches (if any exist in quarantine/history) are placed last.
 */
export function sortBatchesFEFO<T extends { expiry_date: string | null; available_quantity: number }>(
  batches: T[],
  referenceDate: Date = new Date()
): T[] {
  return [...batches].sort((a, b) => {
    const statusA = getExpiryStatus(a.expiry_date, referenceDate);
    const statusB = getExpiryStatus(b.expiry_date, referenceDate);

    if (statusA === 'expired' && statusB !== 'expired') return 1;
    if (statusB === 'expired' && statusA !== 'expired') return -1;

    if (a.expiry_date && b.expiry_date) {
      return a.expiry_date.localeCompare(b.expiry_date);
    }
    if (a.expiry_date && !b.expiry_date) return -1;
    if (!a.expiry_date && b.expiry_date) return 1;
    return b.available_quantity - a.available_quantity;
  });
}

export interface FEFOAllocation {
  batchId: string;
  batchNumber: string;
  expiryDate: string | null;
  quantity: number;
}

/**
 * Plans FEFO allocations across non-expired batches with positive available_quantity.
 * Strictly skips expired batches and quarantined stock.
 */
export function planFEFOIssueAllocations(
  batches: Array<Pick<InventoryBatch, 'id' | 'batch_number' | 'expiry_date' | 'available_quantity'>>,
  requiredQuantity: number,
  referenceDate: Date = new Date()
): { ok: boolean; allocations: FEFOAllocation[]; totalAvailable: number; error?: string } {
  if (requiredQuantity <= 0) {
    return { ok: false, allocations: [], totalAvailable: 0, error: 'Required quantity must be positive.' };
  }

  const eligible = sortBatchesFEFO(
    batches.filter(
      (b) => Number(b.available_quantity) > 0 && getExpiryStatus(b.expiry_date, referenceDate) !== 'expired'
    ),
    referenceDate
  );

  const totalAvailable = Number(
    eligible.reduce((sum, b) => sum + Number(b.available_quantity), 0).toFixed(3)
  );

  if (totalAvailable < requiredQuantity - 0.0001) {
    return {
      ok: false,
      allocations: [],
      totalAvailable,
      error: `Insufficient non-expired stock: available ${totalAvailable}, requested ${requiredQuantity}.`,
    };
  }

  let remaining = requiredQuantity;
  const allocations: FEFOAllocation[] = [];
  for (const batch of eligible) {
    if (remaining <= 0.0001) break;
    const take = Number(Math.min(remaining, Number(batch.available_quantity)).toFixed(3));
    if (take > 0) {
      allocations.push({
        batchId: batch.id,
        batchNumber: batch.batch_number,
        expiryDate: batch.expiry_date,
        quantity: take,
      });
      remaining = Number((remaining - take).toFixed(3));
    }
  }

  return { ok: true, allocations, totalAvailable };
}

export function validateReturnInspection(params: {
  decision: Exclude<ReturnStatus, 'pending_inspection'>;
  expiryDate: string | null;
  reason: string;
  referenceDate?: Date;
}): { allowed: boolean; error?: string } {
  if (
    params.decision === 'accepted' &&
    params.expiryDate &&
    getExpiryStatus(params.expiryDate, params.referenceDate ?? new Date()) === 'expired'
  ) {
    return {
      allowed: false,
      error: 'Expired returned items cannot be accepted into active stock.',
    };
  }
  if (
    (params.decision === 'rejected' ||
      params.decision === 'quarantined' ||
      params.decision === 'scrapped') &&
    !params.reason.trim()
  ) {
    return {
      allowed: false,
      error: 'Inspection reason is required for quarantined, rejected, or scrapped returns.',
    };
  }
  return { allowed: true };
}

export function shouldHideBookQuantities(
  isBlind: boolean,
  status: InventoryCountStatus | string
): boolean {
  return Boolean(isBlind && (status === 'draft' || status === 'in_progress'));
}

export function computeCountVariance(
  bookQuantity: number,
  actualQuantity: number | null | undefined
): {
  variance: number;
  status: 'uncounted' | 'match' | 'surplus' | 'shortage';
} {
  if (actualQuantity === null || actualQuantity === undefined || Number.isNaN(actualQuantity)) {
    return { variance: 0, status: 'uncounted' };
  }
  const variance = Number((actualQuantity - bookQuantity).toFixed(3));
  if (Math.abs(variance) < 0.0001) return { variance: 0, status: 'match' };
  return { variance, status: variance > 0 ? 'surplus' : 'shortage' };
}

export function classifyMaintenanceDue(
  assets: Asset[],
  referenceDate: Date = new Date(),
  soonDays: number = 30
): Array<{ asset: Asset; status: 'overdue' | 'due_soon'; daysDelta: number }> {
  const ref = new Date(referenceDate.toISOString().slice(0, 10) + 'T00:00:00Z');
  const results: Array<{ asset: Asset; status: 'overdue' | 'due_soon'; daysDelta: number }> = [];

  for (const asset of assets) {
    if (!asset.next_maintenance_date || asset.status === 'retired' || asset.status === 'disposed') {
      continue;
    }
    const due = new Date(asset.next_maintenance_date.slice(0, 10) + 'T00:00:00Z');
    if (Number.isNaN(due.getTime())) continue;
    const daysDelta = Math.floor((due.getTime() - ref.getTime()) / (1000 * 60 * 60 * 24));
    if (daysDelta <= 0) {
      results.push({ asset, status: 'overdue', daysDelta });
    } else if (daysDelta <= soonDays) {
      results.push({ asset, status: 'due_soon', daysDelta });
    }
  }

  return results.sort((a, b) => a.daysDelta - b.daysDelta);
}

export function findSlowMovingItems(params: {
  items: Item[];
  balances: InventoryBalance[];
  movements: StockMovement[];
  inactiveDays?: number;
  referenceDate?: Date;
}): Array<{ item: Item; available: number; lastMovementAt: string | null }> {
  const { items, balances, movements, inactiveDays = 60, referenceDate = new Date() } = params;
  const cutoffMs = referenceDate.getTime() - inactiveDays * 24 * 60 * 60 * 1000;

  const balMap = new Map<string, number>();
  for (const b of balances) {
    balMap.set(b.item_id, (balMap.get(b.item_id) ?? 0) + Number(b.available_quantity));
  }

  const lastOutwardByItem = new Map<string, string>();
  const hasRecentOutward = new Set<string>();
  for (const m of movements) {
    const isOutward =
      m.movement_type === 'issue' ||
      m.movement_type === 'direct_issue' ||
      m.movement_type === 'adjustment_out' ||
      m.movement_type === 'count_adjustment_out' ||
      m.movement_type === 'supplier_return' ||
      m.movement_type === 'damage' ||
      m.movement_type === 'expiry' ||
      m.movement_type === 'transfer_out';
    if (!isOutward) continue;
    const prev = lastOutwardByItem.get(m.item_id);
    if (!prev || m.created_at > prev) {
      lastOutwardByItem.set(m.item_id, m.created_at);
    }
    if (new Date(m.created_at).getTime() >= cutoffMs) {
      hasRecentOutward.add(m.item_id);
    }
  }

  return items
    .filter((it) => it.status === 'active' && (balMap.get(it.id) ?? 0) > 0 && !hasRecentOutward.has(it.id))
    .map((it) => ({
      item: it,
      available: balMap.get(it.id) ?? 0,
      lastMovementAt: lastOutwardByItem.get(it.id) ?? null,
    }));
}

export interface ReceiptValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateStockReceiptForPosting(
  receipt: Pick<StockReceipt, 'id' | 'receipt_number' | 'status' | 'stock_receipt_items'>,
  itemsMap: Map<string, Item>,
  referenceDate: Date = new Date()
): ReceiptValidationResult {
  const errors: string[] = [];

  if (receipt.status === 'posted') {
    errors.push(`Receipt ${receipt.receipt_number} is already posted.`);
  } else if (receipt.status !== 'approved') {
    errors.push(`Receipt ${receipt.receipt_number} must be approved before posting.`);
  }

  const lines = receipt.stock_receipt_items ?? [];
  if (lines.length === 0) {
    errors.push('Receipt must contain at least one line item.');
  }

  lines.forEach((line, index) => {
    const rowLabel = `Line ${index + 1}`;
    const item = itemsMap.get(line.item_id);
    if (!item) {
      errors.push(`${rowLabel}: Item not found.`);
      return;
    }

    if (line.quantity <= 0) {
      errors.push(`${rowLabel} (${item.item_code}): Quantity must be greater than zero.`);
    }
    if (line.accepted_quantity < 0 || line.rejected_quantity < 0) {
      errors.push(`${rowLabel} (${item.item_code}): Negative quantities are not allowed.`);
    }
    if (Math.abs(line.accepted_quantity + line.rejected_quantity - line.quantity) > 0.0001) {
      errors.push(
        `${rowLabel} (${item.item_code}): Accepted + Rejected must equal total Quantity.`
      );
    }
    if (line.rejected_quantity > 0 && !line.rejection_reason.trim()) {
      errors.push(`${rowLabel} (${item.item_code}): Rejection reason is required.`);
    }
    if (item.is_batch_tracked && !line.batch_number.trim()) {
      errors.push(`${rowLabel} (${item.item_code}): Batch number is required.`);
    }
    if (item.is_expiry_tracked) {
      if (!line.expiry_date) {
        errors.push(`${rowLabel} (${item.item_code}): Expiry date is required.`);
      } else if (
        line.accepted_quantity > 0 &&
        getExpiryStatus(line.expiry_date, referenceDate) === 'expired'
      ) {
        errors.push(
          `${rowLabel} (${item.item_code}): Expired batch (${line.expiry_date}) cannot be accepted into active stock.`
        );
      }
    }
    if (item.is_serialized && line.accepted_quantity > 0 && !line.serial_number.trim()) {
      errors.push(`${rowLabel} (${item.item_code}): Serial number is required.`);
    }
  });

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function validateStockOutwardBalance(
  currentAvailable: number,
  requestedDeduction: number
): { allowed: boolean; resultingBalance: number; error?: string } {
  if (requestedDeduction <= 0) {
    return { allowed: false, resultingBalance: currentAvailable, error: 'Deduction must be positive.' };
  }
  const resultingBalance = Number((currentAvailable - requestedDeduction).toFixed(3));
  if (resultingBalance < 0) {
    return {
      allowed: false,
      resultingBalance: currentAvailable,
      error: `Negative stock prohibited: available ${currentAvailable}, requested ${requestedDeduction}.`,
    };
  }
  return { allowed: true, resultingBalance };
}

export interface ItemCardEntry extends StockMovement {
  running_balance: number;
}

export function buildItemCardLedger(
  movements: StockMovement[],
  openingBalance: number = 0
): ItemCardEntry[] {
  const chronological = [...movements].sort((a, b) =>
    a.created_at.localeCompare(b.created_at)
  );
  let running = openingBalance;
  return chronological.map((m) => {
    running = Number((running + Number(m.quantity_change)).toFixed(3));
    return {
      ...m,
      running_balance: running,
    };
  });
}

export interface DashboardMetrics {
  totalItems: number;
  activeItems: number;
  totalWarehousesCount: number;
  activeWarehousesCount: number;
  totalAvailableQuantity: number;
  totalReservedQuantity: number;
  outOfStockCount: number;
  belowMinimumCount: number;
  nearReorderCount: number;
  expiringSoonBatchesCount: number;
  expiredBatchesCount: number;
  receivedInPeriodQuantity: number;
  issuedInPeriodQuantity: number;
  receiptsCount: number;
  postedReceiptsCount: number;
  receiptsInPeriodCount: number;
  issuesCount: number;
  postedIssuesCount: number;
  issuesInPeriodCount: number;
  pendingApprovalCount: number;
  categorySummary: Array<{
    category: MainCategory;
    itemCount: number;
    totalQuantity: number;
  }>;
  topMovingItems: Array<{
    itemId: string;
    itemCode: string;
    nameAr: string;
    nameEn: string;
    movementCount: number;
    totalQuantityMoved: number;
  }>;
}

export function computeDashboardMetrics(params: {
  items: Item[];
  balances: InventoryBalance[];
  batches: InventoryBatch[];
  receipts: StockReceipt[];
  movements: StockMovement[];
  warehouses?: Warehouse[];
  stockIssues?: StockIssue[];
  periodDays?: number;
  referenceDate?: Date;
}): DashboardMetrics {
  const {
    items,
    balances,
    batches,
    receipts,
    movements,
    warehouses = [],
    stockIssues = [],
    periodDays = 30,
    referenceDate = new Date(),
  } = params;

  const balanceByItem = new Map<string, { available: number; reserved: number }>();
  for (const b of balances) {
    const prev = balanceByItem.get(b.item_id) ?? { available: 0, reserved: 0 };
    balanceByItem.set(b.item_id, {
      available: prev.available + Number(b.available_quantity),
      reserved: prev.reserved + Number(b.reserved_quantity),
    });
  }

  let totalAvailableQuantity = 0;
  let totalReservedQuantity = 0;
  let outOfStockCount = 0;
  let belowMinimumCount = 0;
  let nearReorderCount = 0;
  const catMap = new Map<MainCategory, { itemCount: number; totalQuantity: number }>();

  for (const item of items) {
    const bal = balanceByItem.get(item.id) ?? { available: 0, reserved: 0 };
    const qty = bal.available;
    if (item.status === 'active') {
      totalAvailableQuantity += bal.available;
      totalReservedQuantity += bal.reserved;
      if (qty <= 0) {
        outOfStockCount += 1;
      }
      if (qty < Number(item.min_stock_level)) {
        belowMinimumCount += 1;
      } else if (item.reorder_level > 0 && qty <= Number(item.reorder_level)) {
        nearReorderCount += 1;
      }
    }
    const existing = catMap.get(item.main_category) ?? { itemCount: 0, totalQuantity: 0 };
    existing.itemCount += 1;
    existing.totalQuantity += bal.available + bal.reserved;
    catMap.set(item.main_category, existing);
  }

  let expiringSoonBatchesCount = 0;
  let expiredBatchesCount = 0;
  for (const batch of batches) {
    if (Number(batch.available_quantity) <= 0) continue;
    const status = getExpiryStatus(batch.expiry_date, referenceDate, 90);
    if (status === 'expiring_soon') expiringSoonBatchesCount += 1;
    if (status === 'expired') expiredBatchesCount += 1;
  }

  const cutoffMs = referenceDate.getTime() - periodDays * 24 * 60 * 60 * 1000;
  let receivedInPeriodQuantity = 0;
  let issuedInPeriodQuantity = 0;
  const itemMovementAgg = new Map<string, { count: number; totalQty: number }>();

  for (const mov of movements) {
    const createdMs = new Date(mov.created_at).getTime();
    if (mov.movement_type === 'receiving' && createdMs >= cutoffMs) {
      receivedInPeriodQuantity += Number(mov.quantity_change);
    }
    if ((mov.movement_type === 'issue' || mov.movement_type === 'direct_issue') && createdMs >= cutoffMs) {
      issuedInPeriodQuantity += Math.abs(Number(mov.quantity_change));
    }
    const agg = itemMovementAgg.get(mov.item_id) ?? { count: 0, totalQty: 0 };
    agg.count += 1;
    agg.totalQty += Math.abs(Number(mov.quantity_change));
    itemMovementAgg.set(mov.item_id, agg);
  }

  const itemsMap = new Map(items.map((i) => [i.id, i]));
  const topMovingItems = Array.from(itemMovementAgg.entries())
    .map(([itemId, agg]) => {
      const item = itemsMap.get(itemId);
      return {
        itemId,
        itemCode: item?.item_code ?? '-',
        nameAr: item?.name_ar ?? '-',
        nameEn: item?.name_en ?? '-',
        movementCount: agg.count,
        totalQuantityMoved: Number(agg.totalQty.toFixed(3)),
      };
    })
    .sort((a, b) => b.totalQuantityMoved - a.totalQuantityMoved)
    .slice(0, 6);

  const pendingApprovalCount = receipts.filter((r) => r.status === 'pending_approval').length;

  const activeWarehousesCount = warehouses.filter((w) => w.status === 'active').length;
  const postedReceiptsCount = receipts.filter((r) => r.status === 'posted').length;
  const receiptsInPeriodCount = receipts.filter((r) => {
    const ms = new Date((r.receipt_date || r.created_at).slice(0, 10) + 'T00:00:00Z').getTime();
    return Number.isFinite(ms) && ms >= cutoffMs;
  }).length;

  const postedIssuesCount = stockIssues.filter(
    (i) => i.status === 'posted' || i.status === 'partially_issued'
  ).length;
  const issuesInPeriodCount = stockIssues.filter((i) => {
    const ms = new Date((i.issue_date || i.created_at).slice(0, 10) + 'T00:00:00Z').getTime();
    return Number.isFinite(ms) && ms >= cutoffMs;
  }).length;

  const categorySummary = Array.from(catMap.entries()).map(([category, stats]) => ({
    category,
    itemCount: stats.itemCount,
    totalQuantity: Number(stats.totalQuantity.toFixed(3)),
  }));

  return {
    totalItems: items.length,
    activeItems: items.filter((i) => i.status === 'active').length,
    totalWarehousesCount: warehouses.length,
    activeWarehousesCount,
    totalAvailableQuantity: Number(totalAvailableQuantity.toFixed(3)),
    totalReservedQuantity: Number(totalReservedQuantity.toFixed(3)),
    outOfStockCount,
    belowMinimumCount,
    nearReorderCount,
    expiringSoonBatchesCount,
    expiredBatchesCount,
    receivedInPeriodQuantity: Number(receivedInPeriodQuantity.toFixed(3)),
    issuedInPeriodQuantity: Number(issuedInPeriodQuantity.toFixed(3)),
    receiptsCount: receipts.length,
    postedReceiptsCount,
    receiptsInPeriodCount,
    issuesCount: stockIssues.length,
    postedIssuesCount,
    issuesInPeriodCount,
    pendingApprovalCount,
    categorySummary,
    topMovingItems,
  };
}
