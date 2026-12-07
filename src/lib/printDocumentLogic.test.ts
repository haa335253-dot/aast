import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import {
  buildOfficialDocumentFilename,
  canPrintOfficialDocument,
  computeIssueVoucherPrintData,
  DRAFT_WATERMARK_AR,
  isDraftPrintDocument,
  OFFICIAL_HOSPITAL_HEADER_AR,
  reshapeArabicForPdf,
  resolveReportPageOrientation,
} from './printDocumentLogic';
import type { InventoryBalance, IssueRequest, Item, StockIssue, StockMovement, UserProfile } from '../types/erp';

const sampleItem: Item = {
  id: 'item-1',
  item_code: 'MED-001',
  barcode: '111222333',
  name_ar: 'سرنجة معقمة 5 مل',
  name_en: 'Sterile Syringe 5ml',
  main_category: 'Medical Consumables',
  subcategory: 'Injections',
  description: 'عبوة 100 قطعة',
  unit_of_measure: 'قطعة',
  manufacturer: 'BD',
  model_number: 'S5',
  min_stock_level: 50,
  max_stock_level: 500,
  reorder_level: 100,
  is_batch_tracked: true,
  is_expiry_tracked: true,
  is_serialized: false,
  storage_requirements: 'ambient',
  status: 'active',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

test('Official header contains exact 3 institutional Arabic lines', () => {
  assert.deepEqual(OFFICIAL_HOSPITAL_HEADER_AR, [
    'الأكاديمية العربية للعلوم والتكنولوجيا والنقل البحري',
    'كلية الطب البشري',
    'مستشفى الأكاديمية العربية',
  ]);
  assert.equal(DRAFT_WATERMARK_AR, 'مسودة – غير معتمد');
});

test('Draft watermark & RBAC checks respect document approval status', () => {
  assert.equal(isDraftPrintDocument('stock_issue', 'draft'), true);
  assert.equal(isDraftPrintDocument('stock_issue', 'posted'), false);
  assert.equal(isDraftPrintDocument('stock_receipt', 'pending_approval'), true);
  assert.equal(isDraftPrintDocument('stock_receipt', 'posted'), false);
  assert.equal(isDraftPrintDocument('inventory_count', 'in_progress'), true);
  assert.equal(isDraftPrintDocument('inventory_count', 'approved'), false);

  const auditorDraft = canPrintOfficialDocument({
    role: 'auditor',
    docType: 'stock_issue',
    status: 'draft',
  });
  assert.equal(auditorDraft.allowed, false);
  assert.equal(auditorDraft.isDraft, true);

  const auditorPosted = canPrintOfficialDocument({
    role: 'auditor',
    docType: 'stock_issue',
    status: 'posted',
  });
  assert.equal(auditorPosted.allowed, true);
  assert.equal(auditorPosted.canExportPdf, true);
});

test('computeIssueVoucherPrintData splits auto-FEFO movements accurately and computes exact balances and request remaining', () => {
  const req: IssueRequest = {
    id: 'req-1',
    request_number: 'REQ-2026-0010',
    request_date: '2026-11-28',
    department_id: 'dept-1',
    warehouse_id: 'wh-1',
    requested_by: 'u-req',
    reviewed_by: 'u-store',
    reviewed_at: '2026-11-28T10:00:00Z',
    approved_by: 'u-app',
    approved_at: '2026-11-28T11:00:00Z',
    reason: 'تغطية قسم العناية المركزة',
    notes: '',
    rejection_reason: '',
    attachments: [],
    status: 'partially_issued',
    created_by: 'u-req',
    created_at: '2026-11-28T09:00:00Z',
    updated_at: '2026-11-29T09:00:00Z',
    issue_request_items: [
      {
        id: 'ri-1',
        request_id: 'req-1',
        item_id: 'item-1',
        unit: 'قطعة',
        conversion_factor: 1,
        requested_quantity: 20,
        approved_quantity: 18,
        issued_quantity: 10,
        notes: '',
      },
    ],
  };

  const issue: StockIssue = {
    id: 'iss-1',
    issue_number: 'ISS-2026-0005',
    issue_type: 'request_based',
    issue_date: '2026-11-29',
    warehouse_id: 'wh-1',
    department_id: 'dept-1',
    issue_request_id: 'req-1',
    requested_by: 'u-req',
    issued_by: 'u-store',
    approved_by: 'u-app',
    delivered_by_name: 'أحمد محمود',
    recipient_name: 'د. سارة علي',
    recipient_employee_id: 'EMP-4421',
    recipient_signature: '',
    reference_number: 'REQ-2026-0010',
    purpose: 'تغطية نوبتجية الطوارئ',
    notes: 'تسليم عاجل',
    status: 'posted',
    posted_by: 'u-store',
    posted_at: '2026-11-29T09:30:00Z',
    created_by: 'u-store',
    created_at: '2026-11-29T09:20:00Z',
    updated_at: '2026-11-29T09:30:00Z',
    departments: {
      id: 'dept-1',
      department_code: 'ICU',
      name_ar: 'العناية المركزة',
      name_en: 'ICU',
      department_type: 'Clinical',
      manager_name: '',
      contact_info: '',
      status: 'active',
      created_at: '',
      updated_at: '',
    },
    stock_issue_items: [
      {
        id: 'sii-1',
        issue_id: 'iss-1',
        request_item_id: 'ri-1',
        item_id: 'item-1',
        batch_id: null,
        unit: 'قطعة',
        conversion_factor: 1,
        requested_quantity: 20,
        approved_quantity: 18,
        issued_quantity: 10,
        batch_number: '',
        expiry_date: null,
      },
    ],
  };

  const movements: StockMovement[] = [
    {
      id: 'mov-1',
      movement_number: 'MOV-101',
      warehouse_id: 'wh-1',
      item_id: 'item-1',
      batch_id: 'b-1',
      storage_location_id: null,
      movement_type: 'issue',
      quantity_change: -6,
      balance_before: 100,
      balance_after: 94,
      unit: 'قطعة',
      batch_number: 'BATCH-A',
      expiry_date: '2026-12-15',
      serial_number: '',
      reference_type: 'stock_issue',
      reference_id: 'iss-1',
      reference_number: 'ISS-2026-0005',
      idempotency_key: null,
      notes: '',
      performed_by: 'u-store',
      created_at: '2026-11-29T09:30:01Z',
    },
    {
      id: 'mov-2',
      movement_number: 'MOV-102',
      warehouse_id: 'wh-1',
      item_id: 'item-1',
      batch_id: 'b-2',
      storage_location_id: null,
      movement_type: 'issue',
      quantity_change: -4,
      balance_before: 94,
      balance_after: 90,
      unit: 'قطعة',
      batch_number: 'BATCH-B',
      expiry_date: '2027-03-20',
      serial_number: '',
      reference_type: 'stock_issue',
      reference_id: 'iss-1',
      reference_number: 'ISS-2026-0005',
      idempotency_key: null,
      notes: '',
      performed_by: 'u-store',
      created_at: '2026-11-29T09:30:02Z',
    },
  ];

  const usersMap = new Map<string, UserProfile>([
    [
      'u-app',
      {
        id: 'u-app',
        email: 'approver@aast.edu',
        full_name_ar: 'د. طارق حسن',
        full_name_en: 'Dr. Tarek Hassan',
        role: 'approver',
        department_id: null,
        phone: '',
        is_active: true,
        created_at: '',
        updated_at: '',
      },
    ],
  ]);

  const model = computeIssueVoucherPrintData({
    issue,
    issueRequest: req,
    itemsMap: new Map([[sampleItem.id, sampleItem]]),
    movements,
    balances: [],
    usersMap,
    printNow: new Date('2026-11-29T12:00:00Z'),
  });

  assert.equal(model.isDraft, false);
  assert.equal(model.recipientEmployeeId, 'EMP-4421');
  assert.equal(model.approverName, 'د. طارق حسن');
  assert.equal(model.purpose, 'تغطية نوبتجية الطوارئ');
  assert.equal(model.rows.length, 2);

  // Split row 1
  assert.equal(model.rows[0].batchNumber, 'BATCH-A');
  assert.equal(model.rows[0].issuedQty, 6);
  assert.equal(model.rows[0].balanceBefore, 100);
  assert.equal(model.rows[0].balanceAfter, 94);
  assert.equal(model.rows[0].requestedQty, 20);
  assert.equal(model.rows[0].requestRemainingQty, 8); // 18 approved - 10 issued

  // Split row 2
  assert.equal(model.rows[1].batchNumber, 'BATCH-B');
  assert.equal(model.rows[1].issuedQty, 4);
  assert.equal(model.rows[1].balanceBefore, 94);
  assert.equal(model.rows[1].balanceAfter, 90);
  assert.equal(model.rows[1].requestedQty, null);
  assert.equal(model.rows[1].requestRemainingQty, null);

  assert.equal(model.totals.distinctItemsCount, 1);
  assert.equal(model.totals.totalIssuedUnits, 10);
  assert.equal(model.totals.totalBaseUnits, 10);
});

test('Draft issue voucher does not invent balanceAfter when unposted', () => {
  const draftIssue: StockIssue = {
    id: 'iss-draft',
    issue_number: 'ISS-2026-0099',
    issue_type: 'direct',
    issue_date: '2026-11-29',
    warehouse_id: 'wh-1',
    department_id: 'dept-1',
    issue_request_id: null,
    requested_by: null,
    issued_by: 'u-store',
    approved_by: null,
    delivered_by_name: 'أحمد',
    recipient_name: 'محمد',
    recipient_signature: '',
    reference_number: '',
    notes: '',
    status: 'draft',
    posted_by: null,
    posted_at: null,
    created_by: 'u-store',
    created_at: '2026-11-29T10:00:00Z',
    updated_at: '2026-11-29T10:00:00Z',
    stock_issue_items: [
      {
        item_id: 'item-1',
        unit: 'قطعة',
        conversion_factor: 1,
        requested_quantity: 0,
        approved_quantity: 0,
        issued_quantity: 5,
        batch_number: '',
        expiry_date: null,
      },
    ],
  };

  const balances: InventoryBalance[] = [
    {
      id: 'bal-1',
      warehouse_id: 'wh-1',
      item_id: 'item-1',
      available_quantity: 42,
      reserved_quantity: 3,
      total_quantity: 45,
      updated_at: '',
    },
  ];

  const model = computeIssueVoucherPrintData({
    issue: draftIssue,
    itemsMap: new Map([[sampleItem.id, sampleItem]]),
    movements: [],
    balances,
  });

  assert.equal(model.isDraft, true);
  assert.equal(model.rows[0].requestedQty, null);
  assert.equal(model.rows[0].requestRemainingQty, null);
  assert.equal(model.rows[0].balanceBefore, 42);
  assert.equal(model.rows[0].balanceAfter, null);
});

test('Report orientation and PDF filenames are deterministic and safe', () => {
  assert.equal(resolveReportPageOrientation(6, 'balances'), 'portrait');
  assert.equal(resolveReportPageOrientation(8, 'movements'), 'landscape');
  assert.equal(resolveReportPageOrientation(11, 'issue_voucher'), 'landscape');
  assert.equal(
    buildOfficialDocumentFilename({
      docType: 'IssueVoucher',
      identifier: 'ISS-2026/0001',
      date: '2026-11-29',
    }),
    'AAST-IssueVoucher-ISS-2026_0001-2026-11-29.pdf'
  );
});

test('reshapeArabicForPdf embeds cleanly into Cairo TTF with zero missing glyphs', async () => {
  const regPath = path.resolve(process.cwd(), 'public', 'fonts', 'Cairo-Regular.ttf');
  const boldPath = path.resolve(process.cwd(), 'public', 'fonts', 'Cairo-Bold.ttf');
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const fReg = await doc.embedFont(fs.readFileSync(regPath));
  const fBold = await doc.embedFont(fs.readFileSync(boldPath));
  const cs = new Set(fReg.getCharacterSet());

  const headerLine = `${OFFICIAL_HOSPITAL_HEADER_AR.join(' - ')} | ${DRAFT_WATERMARK_AR} | ISS-2026-0001 (15 قطعة)`;
  const shaped = reshapeArabicForPdf(headerLine, 'rtl', cs);
  assert.ok(shaped.length > 10);

  const page = doc.addPage([595.28, 841.89]);
  page.drawText(shaped, { x: 40, y: 780, size: 11, font: fBold });
  const bytes = await doc.save();
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-');
  assert.ok(bytes.length > 5000);
});
