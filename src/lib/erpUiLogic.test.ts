import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConsumptionTrendSeries,
  buildDepartmentConsumption,
  buildGlobalSearchResults,
  buildMovementTimeSeries,
  buildRecentActivityFeed,
  buildUnifiedNotifications,
  buildWarehouseDistribution,
  computeItemStockSummary,
  computeStockHealthBreakdown,
  detectDelayedIssueRequests,
  findDuplicateItem,
  getDashboardQuickActions,
  sortAndPaginateRows,
  validateDirectIssueLines,
} from './erpUiLogic';
import { computeDashboardMetrics } from './inventoryRules';
import type {
  Asset,
  AuditLog,
  Department,
  InventoryBalance,
  InventoryBatch,
  IssueRequest,
  Item,
  StockIssue,
  StockMovement,
  StockReceipt,
  UserProfile,
  Warehouse,
} from '../types/erp';

const sampleItem: Item = {
  id: 'it-1',
  item_code: 'MED-101',
  barcode: '622000101',
  name_ar: 'سرنجة معقمة 5 مل',
  name_en: 'Sterile Syringe 5ml',
  main_category: 'Medical Consumables',
  subcategory: 'Injections',
  description: 'Single use syringe',
  unit_of_measure: 'Box',
  manufacturer: 'MedCare',
  model_number: 'MC-5',
  min_stock_level: 20,
  max_stock_level: 200,
  reorder_level: 30,
  is_batch_tracked: true,
  is_expiry_tracked: true,
  is_serialized: false,
  storage_requirements: 'Dry',
  status: 'active',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z',
};

test('buildGlobalSearchResults matches items, receipts, assets, and departments accurately', () => {
  const depts: Department[] = [
    {
      id: 'd-1',
      department_code: 'ICU',
      name_ar: 'العناية المركزة',
      name_en: 'Intensive Care Unit',
      department_type: 'clinical',
      manager_name: 'Dr. Ali',
      contact_info: '101',
      status: 'active',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];
  const results = buildGlobalSearchResults(
    'MED-101',
    {
      items: [sampleItem],
      receipts: [],
      issueRequests: [],
      stockIssues: [],
      stockReturns: [],
      inventoryCounts: [],
      stockAdjustments: [],
      departments: depts,
      suppliers: [],
      assets: [],
    },
    'en'
  );
  assert.equal(results.length, 1);
  assert.equal(results[0].category, 'items');
  assert.equal(results[0].intent.section, 'items');
  assert.equal(results[0].intent.entityId, 'it-1');

  const deptResults = buildGlobalSearchResults(
    'ICU',
    {
      items: [sampleItem],
      receipts: [],
      issueRequests: [],
      stockIssues: [],
      stockReturns: [],
      inventoryCounts: [],
      stockAdjustments: [],
      departments: depts,
      suppliers: [],
      assets: [],
    },
    'ar'
  );
  assert.equal(deptResults.length, 1);
  assert.equal(deptResults[0].category, 'departments');
});

test('buildMovementTimeSeries aggregates inward and outward quantities across time buckets', () => {
  const ref = new Date('2026-06-15T12:00:00Z');
  const movements: StockMovement[] = [
    {
      id: 'm-1',
      movement_number: 'MOV-1',
      warehouse_id: 'w-1',
      item_id: 'it-1',
      batch_id: null,
      storage_location_id: null,
      movement_type: 'receiving',
      quantity_change: 50,
      balance_before: 0,
      balance_after: 50,
      unit: 'Box',
      batch_number: 'B1',
      expiry_date: '2027-01-01',
      serial_number: '',
      reference_type: 'stock_receipt',
      reference_id: 'rec-1',
      reference_number: 'REC-1',
      idempotency_key: null,
      notes: '',
      performed_by: null,
      created_at: '2026-06-14T10:00:00Z',
    },
    {
      id: 'm-2',
      movement_number: 'MOV-2',
      warehouse_id: 'w-1',
      item_id: 'it-1',
      batch_id: null,
      storage_location_id: null,
      movement_type: 'direct_issue',
      quantity_change: -12,
      balance_before: 50,
      balance_after: 38,
      unit: 'Box',
      batch_number: 'B1',
      expiry_date: '2027-01-01',
      serial_number: '',
      reference_type: 'stock_issue',
      reference_id: 'iss-1',
      reference_number: 'ISS-1',
      idempotency_key: null,
      notes: '',
      performed_by: null,
      created_at: '2026-06-15T09:00:00Z',
    },
  ];
  const series = buildMovementTimeSeries(movements, 7, ref);
  assert.equal(series.length, 7);
  const totalIn = series.reduce((s, b) => s + b.inward, 0);
  const totalOut = series.reduce((s, b) => s + b.outward, 0);
  assert.equal(totalIn, 50);
  assert.equal(totalOut, 12);
});

test('buildDepartmentConsumption sums posted stock issues with conversion factor', () => {
  const ref = new Date('2026-06-15T12:00:00Z');
  const depts: Department[] = [
    {
      id: 'd-er',
      department_code: 'ER',
      name_ar: 'الطوارئ',
      name_en: 'Emergency',
      department_type: 'clinical',
      manager_name: '',
      contact_info: '',
      status: 'active',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];
  const issues: StockIssue[] = [
    {
      id: 'iss-1',
      issue_number: 'ISS-001',
      issue_type: 'direct',
      issue_date: '2026-06-12',
      warehouse_id: 'w-1',
      department_id: 'd-er',
      issue_request_id: null,
      requested_by: null,
      issued_by: 'u-1',
      approved_by: null,
      delivered_by_name: 'Ahmed',
      recipient_name: 'Nurse Mona',
      recipient_signature: '',
      reference_number: '',
      notes: '',
      status: 'posted',
      posted_by: 'u-1',
      posted_at: '2026-06-12T10:00:00Z',
      created_by: 'u-1',
      created_at: '2026-06-12T10:00:00Z',
      updated_at: '2026-06-12T10:00:00Z',
      stock_issue_items: [
        {
          item_id: 'it-1',
          unit: 'Carton',
          conversion_factor: 10,
          requested_quantity: 0,
          approved_quantity: 0,
          issued_quantity: 3,
          batch_number: 'B1',
          expiry_date: '2027-05-01',
        },
      ],
    },
    {
      id: 'iss-draft',
      issue_number: 'ISS-002',
      issue_type: 'direct',
      issue_date: '2026-06-12',
      warehouse_id: 'w-1',
      department_id: 'd-er',
      issue_request_id: null,
      requested_by: null,
      issued_by: 'u-1',
      approved_by: null,
      delivered_by_name: 'Ahmed',
      recipient_name: 'Draft',
      recipient_signature: '',
      reference_number: '',
      notes: '',
      status: 'draft',
      posted_by: null,
      posted_at: null,
      created_by: 'u-1',
      created_at: '2026-06-12T10:00:00Z',
      updated_at: '2026-06-12T10:00:00Z',
      stock_issue_items: [
        {
          item_id: 'it-1',
          unit: 'Box',
          conversion_factor: 1,
          requested_quantity: 0,
          approved_quantity: 0,
          issued_quantity: 99,
          batch_number: 'B1',
          expiry_date: null,
        },
      ],
    },
  ];
  const rows = buildDepartmentConsumption(issues, depts, 30, ref);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].voucherCount, 1);
  assert.equal(rows[0].totalUnitsIssued, 30);
});

test('computeItemStockSummary computes live balance, FEFO batches, and stock status accurately', () => {
  const balances: InventoryBalance[] = [
    {
      id: 'bal-1',
      warehouse_id: 'w-1',
      item_id: 'it-1',
      available_quantity: 12,
      reserved_quantity: 4,
      total_quantity: 16,
      updated_at: '2026-06-10T00:00:00Z',
    },
  ];
  const batches: InventoryBatch[] = [
    {
      id: 'b-late',
      warehouse_id: 'w-1',
      item_id: 'it-1',
      storage_location_id: null,
      batch_number: 'B-LATE',
      expiry_date: '2028-01-01',
      serial_number: '',
      available_quantity: 8,
      reserved_quantity: 0,
      quarantined_quantity: 0,
      last_movement_at: '2026-06-01T00:00:00Z',
    },
    {
      id: 'b-early',
      warehouse_id: 'w-1',
      item_id: 'it-1',
      storage_location_id: null,
      batch_number: 'B-EARLY',
      expiry_date: '2026-08-01',
      serial_number: '',
      available_quantity: 4,
      reserved_quantity: 4,
      quarantined_quantity: 2,
      last_movement_at: '2026-05-01T00:00:00Z',
    },
  ];
  const summary = computeItemStockSummary({
    item: sampleItem,
    balances,
    batches,
    movements: [],
    receipts: [],
    stockIssues: [],
    referenceDate: new Date('2026-06-15T00:00:00Z'),
  });
  assert.equal(summary.available, 12);
  assert.equal(summary.reserved, 4);
  assert.equal(summary.total, 16);
  assert.equal(summary.quarantined, 2);
  assert.equal(summary.stockStatus, 'low_stock');
  assert.equal(summary.earliestExpiry, '2026-08-01');
  assert.equal(summary.batches[0].batch_number, 'B-EARLY');
});

test('buildUnifiedNotifications categorizes alerts cleanly with zero issue approval notifications', () => {
  const ref = new Date('2026-06-15T00:00:00Z');
  const receipt: StockReceipt = {
    id: 'rec-p1',
    receipt_number: 'REC-001',
    receipt_date: '2026-06-14',
    supplier_id: 's-1',
    warehouse_id: 'w-1',
    reference_number: 'INV-1',
    received_by: 'u-1',
    approved_by: null,
    posted_by: null,
    approved_at: null,
    posted_at: null,
    notes: '',
    rejection_reason: '',
    attachments: [],
    status: 'pending_approval',
    created_by: 'u-1',
    created_at: '2026-06-14T10:00:00Z',
    updated_at: '2026-06-14T10:00:00Z',
  };
  const asset: Asset = {
    id: 'ast-1',
    asset_code: 'AST-001',
    name_ar: 'جهاز تنفس',
    name_en: 'Ventilator',
    category: 'ICU',
    manufacturer: 'GE',
    model: 'V1',
    serial_number: 'SN-1',
    barcode: 'AST-001',
    purchase_receiving_ref: '',
    receiving_date: null,
    department_id: null,
    current_location: 'ICU',
    custodian_name: 'Eng. Omar',
    custodian_user_id: null,
    condition: 'good',
    status: 'in_use',
    warranty_expiry: null,
    next_maintenance_date: '2026-06-10',
    attachments: [],
    notes: '',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
  const notifs = buildUnifiedNotifications({
    items: [sampleItem],
    balances: [],
    batches: [],
    receipts: [receipt],
    issueRequests: [
      {
        id: 'req-legacy',
        request_number: 'REQ-OLD',
        request_date: '2026-06-14',
        department_id: 'd-1',
        warehouse_id: 'w-1',
        requested_by: 'u-1',
        reviewed_by: null,
        reviewed_at: null,
        approved_by: null,
        approved_at: null,
        reason: 'Test',
        notes: '',
        rejection_reason: '',
        attachments: [],
        status: 'pending_approval',
        created_by: 'u-1',
        created_at: '2026-06-14T00:00:00Z',
        updated_at: '2026-06-14T00:00:00Z',
      },
    ],
    inventoryCounts: [],
    stockAdjustments: [],
    assets: [asset],
    referenceDate: ref,
  });
  assert.equal(notifs.some((n) => n.id.startsWith('req_pending:')), false);
  assert.equal(notifs.some((n) => n.id === 'rec_pending:rec-p1' && n.category === 'pending_actions'), true);
  assert.equal(notifs.some((n) => n.id === 'low_stock:it-1' && n.severity === 'critical'), true);
  assert.equal(notifs.some((n) => n.id === 'maint:ast-1' && n.category === 'maintenance_alerts'), true);
});

test('Item Master vs Balance vs Movement lifecycle (Syringes 0111: opening 1000 -> issue 1000 -> add 2000) & duplicate guard', () => {
  const syringeItem: Item = {
    ...sampleItem,
    id: 'it-0111',
    item_code: '0111',
    barcode: 'BC-0111',
    name_ar: 'سرنجة 5 سم',
    name_en: 'Syringe 5ml',
    unit_of_measure: 'Piece',
    min_stock_level: 100,
  };

  // Duplicate check blocks same item_code or non-empty barcode, but allows same name with different code/barcode
  assert.equal(
    findDuplicateItem({ items: [syringeItem], itemCode: ' 0111 ', barcode: '' })?.reason,
    'item_code'
  );
  assert.equal(
    findDuplicateItem({ items: [syringeItem], itemCode: '0112', barcode: 'bc-0111' })?.reason,
    'barcode'
  );
  assert.equal(
    findDuplicateItem({ items: [syringeItem], itemCode: '0112', barcode: '' }),
    null
  );

  const movements: StockMovement[] = [
    {
      id: 'm-open',
      movement_number: 'MOV-001',
      warehouse_id: 'w-1',
      item_id: 'it-0111',
      batch_id: 'b-1',
      storage_location_id: null,
      movement_type: 'opening_balance',
      quantity_change: 1000,
      balance_before: 0,
      balance_after: 1000,
      unit: 'Piece',
      batch_number: 'LOT-1',
      expiry_date: '2027-12-31',
      serial_number: '',
      reference_type: 'opening_balance',
      reference_id: 'it-0111',
      reference_number: 'OPEN-0111',
      idempotency_key: 'OPEN-1',
      notes: '',
      performed_by: 'u-1',
      created_at: '2026-06-01T08:00:00Z',
    },
    {
      id: 'm-iss',
      movement_number: 'MOV-002',
      warehouse_id: 'w-1',
      item_id: 'it-0111',
      batch_id: 'b-1',
      storage_location_id: null,
      movement_type: 'direct_issue',
      quantity_change: -1000,
      balance_before: 1000,
      balance_after: 0,
      unit: 'Piece',
      batch_number: 'LOT-1',
      expiry_date: '2027-12-31',
      serial_number: '',
      reference_type: 'stock_issue',
      reference_id: 'iss-1',
      reference_number: 'ISS-001',
      idempotency_key: 'ISS-1',
      notes: '',
      performed_by: 'u-1',
      created_at: '2026-06-02T09:00:00Z',
    },
    {
      id: 'm-add',
      movement_number: 'MOV-003',
      warehouse_id: 'w-1',
      item_id: 'it-0111',
      batch_id: 'b-2',
      storage_location_id: null,
      movement_type: 'receiving',
      quantity_change: 2000,
      balance_before: 0,
      balance_after: 2000,
      unit: 'Piece',
      batch_number: 'LOT-2',
      expiry_date: '2028-06-30',
      serial_number: '',
      reference_type: 'stock_receipt',
      reference_id: 'rcv-2',
      reference_number: 'RCV-002',
      idempotency_key: 'RCV-2',
      notes: '',
      performed_by: 'u-1',
      created_at: '2026-06-03T10:00:00Z',
    },
  ];

  const balances: InventoryBalance[] = [
    {
      id: 'bal-0111',
      warehouse_id: 'w-1',
      item_id: 'it-0111',
      available_quantity: 2000,
      reserved_quantity: 0,
      total_quantity: 2000,
      updated_at: '2026-06-03T10:00:00Z',
    },
  ];
  const batches: InventoryBatch[] = [
    {
      id: 'b-2',
      warehouse_id: 'w-1',
      item_id: 'it-0111',
      storage_location_id: null,
      batch_number: 'LOT-2',
      production_date: '2026-05-01',
      expiry_date: '2028-06-30',
      serial_number: '',
      available_quantity: 2000,
      reserved_quantity: 0,
      quarantined_quantity: 0,
      last_movement_at: '2026-06-03T10:00:00Z',
    },
  ];

  const summary = computeItemStockSummary({
    item: syringeItem,
    balances,
    batches,
    movements,
    receipts: [],
    stockIssues: [],
    referenceDate: new Date('2026-06-15T00:00:00Z'),
  });
  assert.equal(summary.available, 2000);
  assert.equal(summary.totalReceived, 3000);
  assert.equal(summary.totalIssued, 1000);
  assert.equal(summary.stockStatus, 'in_stock');

  // Direct issue line validation rejects over-issue and accepts valid issue
  const overIssue = validateDirectIssueLines({
    warehouseId: 'w-1',
    balances,
    batches,
    lines: [{ item_id: 'it-0111', issued_quantity: 2500, conversion_factor: 1 }],
    referenceDate: new Date('2026-06-15T00:00:00Z'),
  });
  assert.equal(overIssue.valid, false);

  const validIssue = validateDirectIssueLines({
    warehouseId: 'w-1',
    balances,
    batches,
    lines: [{ item_id: 'it-0111', issued_quantity: 500, conversion_factor: 1 }],
    referenceDate: new Date('2026-06-15T00:00:00Z'),
  });
  assert.equal(validIssue.valid, true);
});

test('sortAndPaginateRows sorts deterministically and slices pages safely', () => {
  const rows = [
    { code: 'C', qty: 10 },
    { code: 'A', qty: 30 },
    { code: 'B', qty: 20 },
  ];
  const { sortedRows, pagedRows, totalPages } = sortAndPaginateRows({
    rows,
    sortKey: 'qty',
    sortDir: 'desc',
    getSortValue: (r, k) => (k === 'qty' ? r.qty : r.code),
    page: 2,
    pageSize: 2,
  });
  assert.deepEqual(
    sortedRows.map((r) => r.code),
    ['A', 'B', 'C']
  );
  assert.deepEqual(
    pagedRows.map((r) => r.code),
    ['C']
  );
  assert.equal(totalPages, 2);
});

test('computeDashboardMetrics counts warehouses, out-of-stock items, receipts, and issues accurately', () => {
  const ref = new Date('2026-06-15T12:00:00Z');
  const items: Item[] = [
    sampleItem,
    { ...sampleItem, id: 'it-2', item_code: 'MED-102', barcode: '622000102', name_en: 'Gloves' },
    { ...sampleItem, id: 'it-3', item_code: 'MED-103', barcode: '622000103', status: 'inactive' },
  ];
  const warehouses: Warehouse[] = [
    {
      id: 'w-1',
      warehouse_code: 'WH-CENTRAL',
      name_ar: 'المخزن المركزي',
      name_en: 'Central Warehouse',
      location_description: 'Main',
      is_central: true,
      status: 'active',
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'w-2',
      warehouse_code: 'WH-ER',
      name_ar: 'مخزن الطوارئ',
      name_en: 'ER Sub-store',
      location_description: 'ER',
      is_central: false,
      status: 'inactive',
      created_at: '2026-01-01T00:00:00Z',
    },
  ];
  const balances: InventoryBalance[] = [
    {
      id: 'b-1',
      warehouse_id: 'w-1',
      item_id: 'it-1',
      available_quantity: 50,
      reserved_quantity: 5,
      total_quantity: 55,
      updated_at: '2026-06-15T00:00:00Z',
    },
  ];
  const receipts: StockReceipt[] = [
    {
      id: 'r-1',
      receipt_number: 'RCV-001',
      receipt_date: '2026-06-14',
      supplier_id: null,
      warehouse_id: 'w-1',
      reference_number: '',
      received_by: 'u-1',
      approved_by: 'u-2',
      posted_by: 'u-1',
      approved_at: null,
      posted_at: null,
      notes: '',
      rejection_reason: '',
      attachments: [],
      status: 'posted',
      created_by: 'u-1',
      created_at: '2026-06-14T00:00:00Z',
      updated_at: '2026-06-14T00:00:00Z',
    },
  ];
  const stockIssues: StockIssue[] = [
    {
      id: 'iss-1',
      issue_number: 'ISS-001',
      issue_type: 'direct',
      issue_date: '2026-06-14',
      warehouse_id: 'w-1',
      department_id: 'd-1',
      issue_request_id: null,
      requested_by: null,
      issued_by: 'u-1',
      approved_by: null,
      delivered_by_name: 'Ahmed',
      recipient_name: 'Mona',
      recipient_signature: '',
      reference_number: '',
      notes: '',
      status: 'posted',
      posted_by: 'u-1',
      posted_at: null,
      created_by: 'u-1',
      created_at: '2026-06-14T00:00:00Z',
      updated_at: '2026-06-14T00:00:00Z',
    },
  ];

  const metrics = computeDashboardMetrics({
    items,
    balances,
    batches: [],
    receipts,
    movements: [],
    warehouses,
    stockIssues,
    periodDays: 7,
    referenceDate: ref,
  });

  assert.equal(metrics.activeItems, 2);
  assert.equal(metrics.outOfStockCount, 1); // it-2 has 0 available (it-3 is inactive)
  assert.equal(metrics.totalWarehousesCount, 2);
  assert.equal(metrics.activeWarehousesCount, 1);
  assert.equal(metrics.receiptsCount, 1);
  assert.equal(metrics.postedReceiptsCount, 1);
  assert.equal(metrics.issuesCount, 1);
  assert.equal(metrics.postedIssuesCount, 1);
});

test('buildWarehouseDistribution aggregates item counts and balances per warehouse', () => {
  const warehouses: Warehouse[] = [
    {
      id: 'w-1',
      warehouse_code: 'WH-1',
      name_ar: 'الرئيسي',
      name_en: 'Main',
      location_description: '',
      is_central: true,
      status: 'active',
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'w-2',
      warehouse_code: 'WH-2',
      name_ar: 'الفرعي',
      name_en: 'Sub',
      location_description: '',
      is_central: false,
      status: 'active',
      created_at: '2026-01-01T00:00:00Z',
    },
  ];
  const balances: InventoryBalance[] = [
    {
      id: 'bal-1',
      warehouse_id: 'w-1',
      item_id: 'it-1',
      available_quantity: 40,
      reserved_quantity: 10,
      total_quantity: 50,
      updated_at: '2026-06-01T00:00:00Z',
    },
    {
      id: 'bal-2',
      warehouse_id: 'w-2',
      item_id: 'it-1',
      available_quantity: 15,
      reserved_quantity: 0,
      total_quantity: 15,
      updated_at: '2026-06-01T00:00:00Z',
    },
  ];
  const dist = buildWarehouseDistribution(warehouses, balances, [sampleItem]);
  assert.equal(dist.length, 2);
  assert.equal(dist[0].warehouseId, 'w-1');
  assert.equal(dist[0].itemCount, 1);
  assert.equal(dist[0].totalAvailable, 40);
  assert.equal(dist[0].totalReserved, 10);
  assert.equal(dist[1].totalQuantity, 15);
});

test('buildConsumptionTrendSeries tracks consumed vs received units over selected period', () => {
  const ref = new Date('2026-06-15T12:00:00Z');
  const movements: StockMovement[] = [
    {
      id: 'm1',
      movement_number: 'M1',
      warehouse_id: 'w-1',
      item_id: 'it-1',
      batch_id: null,
      storage_location_id: null,
      movement_type: 'issue',
      quantity_change: -25,
      balance_before: 100,
      balance_after: 75,
      unit: 'Box',
      batch_number: 'B1',
      expiry_date: null,
      serial_number: '',
      reference_type: 'stock_issue',
      reference_id: 'i1',
      reference_number: 'ISS-1',
      idempotency_key: null,
      notes: '',
      performed_by: 'u-1',
      created_at: '2026-06-15T08:00:00Z',
    },
    {
      id: 'm2',
      movement_number: 'M2',
      warehouse_id: 'w-1',
      item_id: 'it-1',
      batch_id: null,
      storage_location_id: null,
      movement_type: 'receiving',
      quantity_change: 60,
      balance_before: 75,
      balance_after: 135,
      unit: 'Box',
      batch_number: 'B2',
      expiry_date: null,
      serial_number: '',
      reference_type: 'stock_receipt',
      reference_id: 'r1',
      reference_number: 'RCV-1',
      idempotency_key: null,
      notes: '',
      performed_by: 'u-1',
      created_at: '2026-06-13T08:00:00Z',
    },
  ];
  const trend = buildConsumptionTrendSeries(movements, 7, ref);
  assert.equal(trend.length, 7);
  assert.equal(trend.reduce((s, p) => s + p.consumedUnits, 0), 25);
  assert.equal(trend.reduce((s, p) => s + p.receivedUnits, 0), 60);
  assert.equal(trend.reduce((s, p) => s + p.outwardEvents, 0), 1);
});

test('detectDelayedIssueRequests flags overdue open requests and ignores closed ones', () => {
  const ref = new Date('2026-06-15T12:00:00Z');
  const requests: IssueRequest[] = [
    {
      id: 'req-old',
      request_number: 'REQ-OLD',
      request_date: '2026-06-10',
      department_id: 'd-1',
      warehouse_id: 'w-1',
      requested_by: 'u-1',
      reviewed_by: null,
      reviewed_at: null,
      approved_by: null,
      approved_at: null,
      reason: 'Ward stock',
      notes: '',
      rejection_reason: '',
      attachments: [],
      status: 'open',
      created_by: 'u-1',
      created_at: '2026-06-10T09:00:00Z',
      updated_at: '2026-06-10T09:00:00Z',
    },
    {
      id: 'req-done',
      request_number: 'REQ-DONE',
      request_date: '2026-06-05',
      department_id: 'd-1',
      warehouse_id: 'w-1',
      requested_by: 'u-1',
      reviewed_by: null,
      reviewed_at: null,
      approved_by: null,
      approved_at: null,
      reason: 'Fulfilled',
      notes: '',
      rejection_reason: '',
      attachments: [],
      status: 'fully_issued',
      created_by: 'u-1',
      created_at: '2026-06-05T09:00:00Z',
      updated_at: '2026-06-05T09:00:00Z',
    },
  ];
  const delayed = detectDelayedIssueRequests(requests, ref, 3);
  assert.equal(delayed.length, 1);
  assert.equal(delayed[0].request.id, 'req-old');
  assert.equal(delayed[0].daysOpen, 5);
});

test('buildRecentActivityFeed combines movements and audit logs while filtering USER_LOGIN noise', () => {
  const userProfiles: UserProfile[] = [
    {
      id: 'u-1',
      email: 'sk@hospital.aast.edu',
      full_name_ar: 'أحمد أمين المخزن',
      full_name_en: 'Ahmed Storekeeper',
      role: 'storekeeper',
      department_id: null,
      phone: '',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];
  const auditLogs: AuditLog[] = [
    {
      id: 'a-login',
      user_id: 'u-1',
      user_email: 'sk@hospital.aast.edu',
      user_name: 'Ahmed Storekeeper',
      action: 'USER_LOGIN',
      document_type: 'auth_session',
      document_id: 'u-1',
      document_number: 'sk@hospital.aast.edu',
      old_values: null,
      new_values: null,
      details: 'Login',
      created_at: '2026-06-15T11:00:00Z',
    },
    {
      id: 'a-rec',
      user_id: 'u-1',
      user_email: 'sk@hospital.aast.edu',
      user_name: 'Ahmed Storekeeper',
      action: 'POST_RECEIPT',
      document_type: 'stock_receipt',
      document_id: 'rec-1',
      document_number: 'RCV-101',
      old_values: null,
      new_values: null,
      details: 'Posted RCV-101',
      created_at: '2026-06-15T10:00:00Z',
    },
  ];
  const feed = buildRecentActivityFeed({
    auditLogs,
    movements: [],
    userProfiles,
    warehouses: [],
    items: [sampleItem],
  });
  assert.equal(feed.length, 1);
  assert.equal(feed[0].documentNumber, 'RCV-101');
  assert.equal(feed[0].intent.section, 'receiving');
});

test('getDashboardQuickActions enforces role-based access control strictly', () => {
  const adminActions = getDashboardQuickActions('super_admin').map((a) => a.id);
  assert.equal(adminActions.includes('add_item'), true);
  assert.equal(adminActions.includes('create_receipt'), true);
  assert.equal(adminActions.includes('direct_issue'), true);
  assert.equal(adminActions.includes('add_supplier'), true);

  const deptActions = getDashboardQuickActions('department_user').map((a) => a.id);
  assert.deepEqual(deptActions, ['create_issue_request', 'view_inventory', 'view_reports']);

  const auditorActions = getDashboardQuickActions('auditor').map((a) => a.id);
  assert.deepEqual(auditorActions, ['view_inventory', 'view_reports']);
});

test('computeStockHealthBreakdown partitions active items into mutually exclusive healthy, low, and out-of-stock buckets', () => {
  const items: Item[] = [
    sampleItem, // min 20, reorder 30 -> healthy if >= 31
    { ...sampleItem, id: 'it-low', item_code: 'MED-102', barcode: 'B2', min_stock_level: 20, reorder_level: 30 },
    { ...sampleItem, id: 'it-out', item_code: 'MED-103', barcode: 'B3', min_stock_level: 10, reorder_level: 20 },
    { ...sampleItem, id: 'it-inactive', item_code: 'MED-104', barcode: 'B4', status: 'inactive' },
  ];
  const balances: InventoryBalance[] = [
    {
      id: 'b-1',
      warehouse_id: 'w-1',
      item_id: 'it-1',
      available_quantity: 80,
      reserved_quantity: 5,
      total_quantity: 85,
      updated_at: '2026-06-15T00:00:00Z',
    },
    {
      id: 'b-2',
      warehouse_id: 'w-1',
      item_id: 'it-low',
      available_quantity: 15,
      reserved_quantity: 0,
      total_quantity: 15,
      updated_at: '2026-06-15T00:00:00Z',
    },
  ];
  const health = computeStockHealthBreakdown(items, balances);
  assert.equal(health.activeItemsCount, 3);
  assert.equal(health.healthyCount, 1);
  assert.equal(health.lowStockCount, 1);
  assert.equal(health.outOfStockCount, 1);
  assert.equal(health.healthPercentage, 33);
  assert.equal(health.totalAvailableUnits, 95);
  assert.equal(health.totalReservedUnits, 5);
});

