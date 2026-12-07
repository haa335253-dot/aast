import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildItemCardLedger,
  classifyMaintenanceDue,
  computeCountVariance,
  findSlowMovingItems,
  getExpiryStatus,
  planFEFOIssueAllocations,
  sortBatchesFEFO,
  validateReturnInspection,
  validateStockOutwardBalance,
  validateStockReceiptForPosting,
} from './inventoryRules';
import type { Asset, InventoryBalance, Item, StockMovement } from '../types/erp';

const sampleItem: Item = {
  id: 'item-1',
  item_code: 'MED-001',
  barcode: '123456',
  name_ar: 'شاش طبي معقم',
  name_en: 'Sterile Gauze',
  main_category: 'Medical Consumables',
  subcategory: 'Dressings',
  description: '',
  unit_of_measure: 'Box',
  manufacturer: 'MedCo',
  model_number: '',
  min_stock_level: 10,
  max_stock_level: 100,
  reorder_level: 20,
  is_batch_tracked: true,
  is_expiry_tracked: true,
  is_serialized: false,
  storage_requirements: 'Dry',
  status: 'active',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

test('FEFO sorts earliest non-expired expiry first and puts expired batches last', () => {
  const ref = new Date('2026-06-01T00:00:00Z');
  const sorted = sortBatchesFEFO(
    [
      { id: 'late', expiry_date: '2027-01-01', available_quantity: 50 },
      { id: 'expired', expiry_date: '2026-05-01', available_quantity: 10 },
      { id: 'soon', expiry_date: '2026-07-15', available_quantity: 20 },
      { id: 'none', expiry_date: null, available_quantity: 15 },
    ],
    ref
  );
  assert.deepEqual(
    sorted.map((b) => b.id),
    ['soon', 'late', 'none', 'expired']
  );
});

test('planFEFOIssueAllocations skips expired batches and splits across FEFO batches accurately', () => {
  const ref = new Date('2026-06-01T00:00:00Z');
  const plan = planFEFOIssueAllocations(
    [
      { id: 'b-exp', batch_number: 'EXP-1', expiry_date: '2026-05-01', available_quantity: 100 },
      { id: 'b-2', batch_number: 'B-LATE', expiry_date: '2027-03-01', available_quantity: 40 },
      { id: 'b-1', batch_number: 'B-SOON', expiry_date: '2026-08-01', available_quantity: 20 },
    ],
    30,
    ref
  );
  assert.equal(plan.ok, true);
  assert.equal(plan.totalAvailable, 60);
  assert.deepEqual(plan.allocations, [
    { batchId: 'b-1', batchNumber: 'B-SOON', expiryDate: '2026-08-01', quantity: 20 },
    { batchId: 'b-2', batchNumber: 'B-LATE', expiryDate: '2027-03-01', quantity: 10 },
  ]);

  const overRequest = planFEFOIssueAllocations(
    [
      { id: 'b-exp', batch_number: 'EXP-1', expiry_date: '2026-05-01', available_quantity: 100 },
      { id: 'b-1', batch_number: 'B-SOON', expiry_date: '2026-08-01', available_quantity: 20 },
    ],
    25,
    ref
  );
  assert.equal(overRequest.ok, false);
});

test('getExpiryStatus classifies expired, expiring_soon, and normal accurately', () => {
  const ref = new Date('2026-06-01T00:00:00Z');
  assert.equal(getExpiryStatus('2026-06-01', ref), 'expired');
  assert.equal(getExpiryStatus('2026-07-01', ref), 'expiring_soon');
  assert.equal(getExpiryStatus('2027-01-01', ref), 'normal');
  assert.equal(getExpiryStatus(null, ref), 'no_expiry');
});

test('validateReturnInspection blocks accepting expired stock and enforces reason on rejection', () => {
  const ref = new Date('2026-06-01T00:00:00Z');
  assert.equal(
    validateReturnInspection({
      decision: 'accepted',
      expiryDate: '2026-05-01',
      reason: '',
      referenceDate: ref,
    }).allowed,
    false
  );
  assert.equal(
    validateReturnInspection({
      decision: 'rejected',
      expiryDate: '2027-01-01',
      reason: '',
      referenceDate: ref,
    }).allowed,
    false
  );
  assert.equal(
    validateReturnInspection({
      decision: 'quarantined',
      expiryDate: '2026-05-01',
      reason: 'Seal opened in ward',
      referenceDate: ref,
    }).allowed,
    true
  );
});

test('computeCountVariance detects surplus, shortage, match, and uncounted lines', () => {
  assert.deepEqual(computeCountVariance(100, null), { variance: 0, status: 'uncounted' });
  assert.deepEqual(computeCountVariance(100, 100), { variance: 0, status: 'match' });
  assert.deepEqual(computeCountVariance(100, 96), { variance: -4, status: 'shortage' });
  assert.deepEqual(computeCountVariance(100, 105), { variance: 5, status: 'surplus' });
});

test('classifyMaintenanceDue flags overdue and upcoming preventive maintenance while ignoring retired assets', () => {
  const ref = new Date('2026-06-01T00:00:00Z');
  const baseAsset: Asset = {
    id: 'a1',
    asset_code: 'AST-1',
    name_ar: 'جهاز تنفس',
    name_en: 'Ventilator',
    category: 'ICU & Life Support',
    manufacturer: '',
    model: '',
    serial_number: 'SN1',
    barcode: 'AST-1',
    purchase_receiving_ref: '',
    receiving_date: null,
    department_id: null,
    current_location: 'ICU',
    custodian_name: 'Dr. Ali',
    custodian_user_id: null,
    condition: 'good',
    status: 'in_use',
    warranty_expiry: null,
    next_maintenance_date: '2026-05-20',
    attachments: [],
    notes: '',
    created_at: '',
    updated_at: '',
  };
  const due = classifyMaintenanceDue(
    [
      baseAsset,
      { ...baseAsset, id: 'a2', asset_code: 'AST-2', next_maintenance_date: '2026-06-15' },
      { ...baseAsset, id: 'a3', asset_code: 'AST-3', status: 'retired', next_maintenance_date: '2026-05-01' },
    ],
    ref,
    30
  );
  assert.equal(due.length, 2);
  assert.equal(due[0].status, 'overdue');
  assert.equal(due[1].status, 'due_soon');
});

test('findSlowMovingItems finds active stocked items without recent outward issues', () => {
  const ref = new Date('2026-06-01T00:00:00Z');
  const bal: InventoryBalance[] = [
    {
      id: 'b1',
      warehouse_id: 'w1',
      item_id: sampleItem.id,
      available_quantity: 40,
      reserved_quantity: 0,
      total_quantity: 40,
      updated_at: '',
    },
  ];
  const slow = findSlowMovingItems({
    items: [sampleItem],
    balances: bal,
    movements: [],
    inactiveDays: 60,
    referenceDate: ref,
  });
  assert.equal(slow.length, 1);
  assert.equal(slow[0].available, 40);
});

test('validateStockReceiptForPosting blocks duplicate posting and expired active acceptance', () => {
  const itemsMap = new Map([[sampleItem.id, sampleItem]]);
  const ref = new Date('2026-06-01T00:00:00Z');

  const alreadyPosted = validateStockReceiptForPosting(
    {
      id: 'r1',
      receipt_number: 'RCV-2026-0001',
      status: 'posted',
      stock_receipt_items: [
        {
          item_id: sampleItem.id,
          quantity: 10,
          unit: 'Box',
          conversion_factor: 1,
          batch_number: 'B1',
          expiry_date: '2027-01-01',
          serial_number: '',
          storage_location_id: null,
          accepted_quantity: 10,
          rejected_quantity: 0,
          rejection_reason: '',
        },
      ],
    },
    itemsMap,
    ref
  );
  assert.equal(alreadyPosted.valid, false);

  const expiredBatch = validateStockReceiptForPosting(
    {
      id: 'r2',
      receipt_number: 'RCV-2026-0002',
      status: 'approved',
      stock_receipt_items: [
        {
          item_id: sampleItem.id,
          quantity: 10,
          unit: 'Box',
          conversion_factor: 1,
          batch_number: 'B-OLD',
          expiry_date: '2026-05-15',
          serial_number: '',
          storage_location_id: null,
          accepted_quantity: 10,
          rejected_quantity: 0,
          rejection_reason: '',
        },
      ],
    },
    itemsMap,
    ref
  );
  assert.equal(expiredBatch.valid, false);
  assert.match(expiredBatch.errors[0], /Expired batch/);
});

test('validateStockOutwardBalance prevents negative stock', () => {
  assert.equal(validateStockOutwardBalance(10, 11).allowed, false);
  assert.equal(validateStockOutwardBalance(10, 10).allowed, true);
  assert.equal(validateStockOutwardBalance(10, 10).resultingBalance, 0);
});

test('buildItemCardLedger computes running balances chronologically', () => {
  const movs: StockMovement[] = [
    {
      id: 'm2',
      movement_number: 'MOV-2',
      warehouse_id: 'w1',
      item_id: 'item-1',
      batch_id: null,
      storage_location_id: null,
      movement_type: 'reversal',
      quantity_change: -5,
      balance_before: 25,
      balance_after: 20,
      unit: 'Box',
      batch_number: 'B1',
      expiry_date: null,
      serial_number: '',
      reference_type: 'stock_receipt_reversal',
      reference_id: null,
      reference_number: 'RCV-1',
      idempotency_key: null,
      notes: '',
      performed_by: null,
      created_at: '2026-06-02T10:00:00Z',
    },
    {
      id: 'm1',
      movement_number: 'MOV-1',
      warehouse_id: 'w1',
      item_id: 'item-1',
      batch_id: null,
      storage_location_id: null,
      movement_type: 'receiving',
      quantity_change: 25,
      balance_before: 0,
      balance_after: 25,
      unit: 'Box',
      batch_number: 'B1',
      expiry_date: null,
      serial_number: '',
      reference_type: 'stock_receipt',
      reference_id: null,
      reference_number: 'RCV-1',
      idempotency_key: null,
      notes: '',
      performed_by: null,
      created_at: '2026-06-01T10:00:00Z',
    },
  ];
  const ledger = buildItemCardLedger(movs, 0);
  assert.equal(ledger[0].running_balance, 25);
  assert.equal(ledger[1].running_balance, 20);
});
