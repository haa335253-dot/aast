import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildIssueVoucherPdfSpec,
  generateOfficialPdfBytes,
  type OfficialPdfDocumentSpec,
  type PdfFontProvider,
} from './pdfExportService';
import { computeIssueVoucherPrintData } from './printDocumentLogic';
import type { Item, StockIssue, StockMovement } from '../types/erp';

const nodeFontProvider: PdfFontProvider = {
  async loadFonts() {
    const reg = fs.readFileSync(path.resolve(process.cwd(), 'public', 'fonts', 'Cairo-Regular.ttf'));
    const bold = fs.readFileSync(path.resolve(process.cwd(), 'public', 'fonts', 'Cairo-Bold.ttf'));
    return { regular: new Uint8Array(reg), bold: new Uint8Array(bold) };
  },
};

test('generateOfficialPdfBytes builds valid multi-page Arabic RTL Issue Voucher PDF with PNG logo', async () => {
  // 1x1 valid PNG pixel
  const tinyPngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  const itemsMap = new Map<string, Item>([
    [
      'it-1',
      {
        id: 'it-1',
        item_code: 'MED-100',
        barcode: '999',
        name_ar: 'قفازات فحص طبية معقمة',
        name_en: 'Sterile Examination Gloves',
        main_category: 'Medical Supplies',
        subcategory: 'PPE',
        description: 'علبة 100 زوج مقاس متوسط',
        unit_of_measure: 'علبة',
        manufacturer: 'MedCare',
        model_number: 'GL-M',
        min_stock_level: 10,
        max_stock_level: 200,
        reorder_level: 20,
        is_batch_tracked: true,
        is_expiry_tracked: true,
        is_serialized: false,
        storage_requirements: 'ambient',
        status: 'active',
        created_at: '',
        updated_at: '',
      },
    ],
  ]);

  const lines = Array.from({ length: 24 }, (_, idx) => ({
    id: `line-${idx}`,
    issue_id: 'iss-multi',
    item_id: 'it-1',
    batch_id: `b-${idx}`,
    unit: 'علبة',
    conversion_factor: 1,
    requested_quantity: 5,
    approved_quantity: 5,
    issued_quantity: 2,
    batch_number: `B-${100 + idx}`,
    expiry_date: '2027-05-01',
  }));

  const movements: StockMovement[] = lines.map((l, idx) => ({
    id: `mov-${idx}`,
    movement_number: `MOV-${idx}`,
    warehouse_id: 'wh-1',
    item_id: 'it-1',
    batch_id: l.batch_id!,
    storage_location_id: null,
    movement_type: 'issue',
    quantity_change: -2,
    balance_before: 100 - idx * 2,
    balance_after: 98 - idx * 2,
    unit: 'علبة',
    batch_number: l.batch_number,
    expiry_date: l.expiry_date,
    serial_number: '',
    reference_type: 'stock_issue',
    reference_id: 'iss-multi',
    reference_number: 'ISS-2026-0777',
    idempotency_key: null,
    notes: '',
    performed_by: 'u-1',
    created_at: `2026-11-29T10:${String(idx).padStart(2, '0')}:00Z`,
  }));

  const issue: StockIssue = {
    id: 'iss-multi',
    issue_number: 'ISS-2026-0777',
    issue_type: 'direct',
    issue_date: '2026-11-29',
    warehouse_id: 'wh-1',
    department_id: 'dept-1',
    issue_request_id: null,
    requested_by: null,
    issued_by: 'u-1',
    approved_by: null,
    delivered_by_name: 'أمين المخزن محمد',
    recipient_name: 'د. أحمد فؤاد',
    recipient_employee_id: 'EMP-902',
    recipient_signature: '',
    reference_number: '',
    purpose: 'تجهيز عيادة الجراحة',
    notes: 'صرف متعدد التشغيلات',
    status: 'posted',
    posted_by: 'u-1',
    posted_at: '2026-11-29T11:00:00Z',
    created_by: 'u-1',
    created_at: '2026-11-29T10:00:00Z',
    updated_at: '2026-11-29T11:00:00Z',
    stock_issue_items: lines,
  };

  const model = computeIssueVoucherPrintData({
    issue,
    itemsMap,
    movements,
    balances: [],
    printNow: new Date('2026-11-29T12:30:00Z'),
  });

  const spec = buildIssueVoucherPdfSpec(model, tinyPngDataUrl);
  const bytes = await generateOfficialPdfBytes(spec, nodeFontProvider);
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-');
  assert.ok(bytes.length > 15000);
});

test('generateOfficialPdfBytes handles draft watermarks and official report tables cleanly', async () => {
  const reportSpec: OfficialPdfDocumentSpec = {
    docCategory: 'report',
    filenameType: 'Report_balances',
    titleAr: '1. أرصدة المخزون الحالية',
    docNumberLabel: 'كود التقرير',
    docNumberValue: 'RPT-BALANCES',
    docDateLabel: 'تاريخ التقرير',
    docDateValue: '2026-11-29',
    printTimestamp: '2026-11-29 15:00',
    orientation: 'portrait',
    isDraft: true,
    metaPairs: [
      { label: 'الفترة', value: '2026-11-01 إلى 2026-11-29' },
      { label: 'التصنيف', value: 'كل التصنيفات' },
    ],
    table: {
      headers: ['الكود', 'الصنف', 'المتاح', 'الوحدة'],
      rows: [
        ['MED-001', 'سرنجة 5 مل', 120, 'قطعة'],
        ['MED-002', 'شاش طبي معقم', 45, 'عبوة'],
      ],
    },
    signatureBlocks: [{ title: 'إعداد أمين المخزن' }, { title: 'اعتماد مدير المخازن' }],
  };

  const bytes = await generateOfficialPdfBytes(reportSpec, nodeFontProvider);
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-');
});
