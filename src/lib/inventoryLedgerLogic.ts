import { roundQty } from './firestoreIds';

export interface BatchCandidate {
  id: string;
  warehouse_id: string;
  item_id: string;
  storage_location_id: string | null;
  batch_number: string;
  production_date: string | null;
  expiry_date: string | null;
  serial_number: string;
  available_quantity: number;
  reserved_quantity: number;
  quarantined_quantity: number;
  created_at?: string;
}

export interface FefoAllocation {
  batch: BatchCandidate;
  quantity: number;
}

export function isDateExpired(expiryDate: string | null | undefined, todayIso?: string): boolean {
  if (!expiryDate) return false;
  const clean = expiryDate.trim().slice(0, 10);
  if (!clean) return false;
  const today = (todayIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  return clean <= today;
}

export function sortBatchesFefo<T extends Pick<BatchCandidate, 'expiry_date' | 'created_at'>>(batches: T[]): T[] {
  return [...batches].sort((a, b) => {
    const expA = a.expiry_date ? a.expiry_date.slice(0, 10) : '9999-12-31';
    const expB = b.expiry_date ? b.expiry_date.slice(0, 10) : '9999-12-31';
    if (expA !== expB) return expA.localeCompare(expB);
    return (a.created_at || '').localeCompare(b.created_at || '');
  });
}

/**
 * Pure FEFO deduction planner. Excludes quarantined quantities completely (only reads available_quantity)
 * and blocks expired batches strictly.
 */
export function planFefoDeductions(params: {
  batches: BatchCandidate[];
  neededBaseQty: number;
  explicitBatchId?: string | null;
  todayIso?: string;
  itemLabel?: string;
}): FefoAllocation[] {
  const needed = roundQty(params.neededBaseQty);
  if (needed <= 0) {
    throw new Error('Deduction quantity must be greater than zero');
  }

  const label = params.itemLabel || 'item';

  if (params.explicitBatchId) {
    const target = params.batches.find((b) => b.id === params.explicitBatchId);
    if (!target) {
      throw new Error(`Invalid batch selected for ${label}`);
    }
    if (isDateExpired(target.expiry_date, params.todayIso)) {
      throw new Error(`Cannot issue expired batch ${target.batch_number || target.id} (${target.expiry_date})`);
    }
    if (roundQty(target.available_quantity) < needed) {
      throw new Error(
        `Batch ${target.batch_number || target.id} has only ${target.available_quantity} available (requested ${needed})`
      );
    }
    return [{ batch: target, quantity: needed }];
  }

  const eligible = sortBatchesFefo(
    params.batches.filter(
      (b) => roundQty(b.available_quantity) > 0 && !isDateExpired(b.expiry_date, params.todayIso)
    )
  );

  const nonExpiredAvailable = roundQty(
    eligible.reduce((sum, b) => sum + roundQty(b.available_quantity), 0)
  );
  if (nonExpiredAvailable + 0.0001 < needed) {
    throw new Error(
      `Insufficient non-expired available stock for ${label} (non-expired available: ${nonExpiredAvailable}, requested: ${needed})`
    );
  }

  let remaining = needed;
  const plan: FefoAllocation[] = [];
  for (const batch of eligible) {
    if (remaining <= 0.0001) break;
    const avail = roundQty(batch.available_quantity);
    if (avail <= 0) continue;
    const take = roundQty(Math.min(remaining, avail));
    if (take > 0) {
      plan.push({ batch, quantity: take });
      remaining = roundQty(remaining - take);
    }
  }

  if (remaining > 0.0001) {
    throw new Error(`Insufficient non-expired batch stock for ${label}`);
  }

  return plan;
}

/**
 * Pure adjustment decrease planner (for approved decreases / expiry write-offs).
 * May touch expired batches when adjustmentType is 'expiry' or 'damage' if explicitly needed,
 * while never creating negative batch quantities.
 */
export function planAdjustmentDecrease(params: {
  batches: BatchCandidate[];
  decreaseQty: number;
  explicitBatchId?: string | null;
  label?: string;
}): FefoAllocation[] {
  const needed = roundQty(params.decreaseQty);
  if (needed <= 0) throw new Error('Decrease quantity must be positive');

  if (params.explicitBatchId) {
    const target = params.batches.find((b) => b.id === params.explicitBatchId);
    if (!target || roundQty(target.available_quantity) < needed) {
      throw new Error(`Insufficient batch available quantity for adjustment (${params.label || ''})`);
    }
    return [{ batch: target, quantity: needed }];
  }

  const ordered = sortBatchesFefo(params.batches.filter((b) => roundQty(b.available_quantity) > 0));
  const totalAvail = roundQty(ordered.reduce((sum, b) => sum + roundQty(b.available_quantity), 0));
  if (totalAvail + 0.0001 < needed) {
    throw new Error(
      `Negative stock prevented: available unreserved balance (${totalAvail}) is less than adjustment decrease (${needed})`
    );
  }

  let remaining = needed;
  const plan: FefoAllocation[] = [];
  for (const batch of ordered) {
    if (remaining <= 0.0001) break;
    const take = roundQty(Math.min(remaining, roundQty(batch.available_quantity)));
    if (take > 0) {
      plan.push({ batch, quantity: take });
      remaining = roundQty(remaining - take);
    }
  }
  return plan;
}
