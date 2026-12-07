import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isDateExpired,
  planAdjustmentDecrease,
  planFefoDeductions,
  type BatchCandidate,
} from './inventoryLedgerLogic';

function makeBatch(overrides: Partial<BatchCandidate>): BatchCandidate {
  return {
    id: 'b_default',
    warehouse_id: 'wh_central',
    item_id: 'itm_1',
    storage_location_id: null,
    batch_number: 'LOT-1',
    production_date: null,
    expiry_date: '2028-01-01',
    serial_number: '',
    available_quantity: 10,
    reserved_quantity: 0,
    quarantined_quantity: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('isDateExpired detects today and past expiry dates accurately', () => {
  assert.equal(isDateExpired('2026-05-01', '2026-05-01'), true);
  assert.equal(isDateExpired('2026-04-30', '2026-05-01'), true);
  assert.equal(isDateExpired('2026-05-02', '2026-05-01'), false);
  assert.equal(isDateExpired(null, '2026-05-01'), false);
});

test('planFefoDeductions picks earliest non-expired batch first and ignores expired & quarantined stock', () => {
  const batches: BatchCandidate[] = [
    makeBatch({ id: 'b_later', batch_number: 'LATER', expiry_date: '2028-10-01', available_quantity: 20 }),
    makeBatch({ id: 'b_expired', batch_number: 'EXP', expiry_date: '2026-01-01', available_quantity: 50 }),
    makeBatch({
      id: 'b_quarantine_only',
      batch_number: 'QUAR',
      expiry_date: '2027-02-01',
      available_quantity: 0,
      quarantined_quantity: 40,
    }),
    makeBatch({ id: 'b_sooner', batch_number: 'SOON', expiry_date: '2027-06-01', available_quantity: 5 }),
  ];

  const allocations = planFefoDeductions({
    batches,
    neededBaseQty: 8,
    todayIso: '2026-12-01',
    itemLabel: 'Gloves',
  });

  assert.equal(allocations.length, 2);
  assert.equal(allocations[0].batch.id, 'b_sooner');
  assert.equal(allocations[0].quantity, 5);
  assert.equal(allocations[1].batch.id, 'b_later');
  assert.equal(allocations[1].quantity, 3);
});

test('planFefoDeductions blocks expired explicit batch and insufficient non-expired stock', () => {
  const batches: BatchCandidate[] = [
    makeBatch({ id: 'b_expired', expiry_date: '2026-01-01', available_quantity: 100 }),
  ];

  assert.throws(
    () =>
      planFefoDeductions({
        batches,
        neededBaseQty: 5,
        todayIso: '2026-12-01',
        itemLabel: 'Syringe',
      }),
    /Insufficient non-expired available stock/
  );

  assert.throws(
    () =>
      planFefoDeductions({
        batches,
        neededBaseQty: 5,
        explicitBatchId: 'b_expired',
        todayIso: '2026-12-01',
        itemLabel: 'Syringe',
      }),
    /expired batch/
  );
});

test('planAdjustmentDecrease prevents negative stock balances', () => {
  const batches: BatchCandidate[] = [makeBatch({ id: 'b1', available_quantity: 4 })];
  assert.throws(
    () => planAdjustmentDecrease({ batches, decreaseQty: 6, label: 'ADJ-1' }),
    /Negative stock prevented/
  );
});
