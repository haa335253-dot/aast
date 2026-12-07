import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { reshapeArabicForPdf } from './printDocumentLogic';
import {
  chunkArray,
  detectDuplicatePdfImport,
  evaluatePdfImportSummary,
  extractRowsFromPdfPages,
  mapPdfCategory,
  matchPdfRowsAgainstCatalog,
  normalizeDigitsAndText,
  normalizePdfDate,
  parsePdfQuantity,
  type PdfExtractedPage,
  type PdfTextToken,
} from './pdfImportLogic';
import type { Item, PdfImportBatch } from '../types/erp';

const makeCatalogItem = (overrides: Partial<Item> & Pick<Item, 'id' | 'item_code' | 'name_ar' | 'name_en'>): Item => ({
  barcode: '',
  main_category: 'Medical Consumables',
  subcategory: '',
  description: '',
  unit_of_measure: 'Box',
  manufacturer: '',
  model_number: '',
  min_stock_level: 10,
  max_stock_level: 1000,
  reorder_level: 20,
  is_batch_tracked: true,
  is_expiry_tracked: true,
  is_serialized: false,
  storage_requirements: '',
  status: 'active',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

test('normalizeDigitsAndText converts Arabic-Indic digits and presentation forms cleanly', () => {
  assert.equal(normalizeDigitsAndText('١٢٥٠'), '1250');
  assert.equal(normalizeDigitsAndText('٢٠٢٨/٠٦/٣٠'), '2028/06/30');
  assert.equal(normalizePdfDate('٣٠/٠٦/٢٠٢٨').iso, '2028-06-30');
  assert.deepEqual(parsePdfQuantity('٢٥٠.٥'), { qty: 250.5, valid: true, present: true });
  assert.deepEqual(parsePdfQuantity('غير واضح'), { qty: 0, valid: false, present: true });
});

test('mapPdfCategory matches official EN/AR and custom confirmed categories without guessing', () => {
  assert.deepEqual(mapPdfCategory('Medical Consumables'), {
    mapped: 'Medical Consumables',
    status: 'matched',
  });
  assert.deepEqual(mapPdfCategory('المستلزمات الطبية'), {
    mapped: 'Medical Supplies',
    status: 'matched',
  });
  assert.deepEqual(mapPdfCategory('Lab Reagents'), {
    mapped: '',
    status: 'unmapped_custom',
  });
  assert.deepEqual(mapPdfCategory(''), {
    mapped: '',
    status: 'missing',
  });
  assert.deepEqual(
    mapPdfCategory('Lab Reagents', [
      {
        id: 'cat-1',
        name: 'Lab Reagents',
        name_ar: 'كواشف معملية',
        name_en: 'Lab Reagents',
        is_system: false,
        created_by: null,
        created_at: '2026-01-01T00:00:00Z',
      },
    ]),
    { mapped: 'Lab Reagents', status: 'matched' }
  );
});

test('extractRowsFromPdfPages + 3-tier catalog matching + no-duplicate-item + duplicate-import guard', async () => {
  // Build a real 2-page bilingual Arabic + English PDF using pdf-lib & Cairo fonts
  const regularFontBytes = fs.readFileSync(path.resolve(process.cwd(), 'public/fonts/Cairo-Regular.ttf'));
  const boldFontBytes = fs.readFileSync(path.resolve(process.cwd(), 'public/fonts/Cairo-Bold.ttf'));

  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  const regFont = await pdfDoc.embedFont(regularFontBytes);
  const boldFont = await pdfDoc.embedFont(boldFontBytes);

  // Columns LTR across 595pt page: Code | Arabic Name | Category | Unit | Qty | Batch | Expiry
  const cols = [40, 115, 255, 365, 420, 468, 528];
  const drawRow = (page: ReturnType<PDFDocument['addPage']>, y: number, values: string[], isHeader = false) => {
    const f = isHeader ? boldFont : regFont;
    const size = isHeader ? 9 : 8.5;
    values.forEach((val, idx) => {
      const hasArabic = /[\u0600-\u06FF]/.test(val);
      const text = hasArabic ? reshapeArabicForPdf(val) : val;
      page.drawText(text, { x: cols[idx], y, size, font: f, color: rgb(0.1, 0.1, 0.1) });
    });
  };

  // Page 1 (with header + 2 items)
  const p1 = pdfDoc.addPage([595, 842]);
  drawRow(p1, 780, ['Code', 'الاسم العربي', 'Category', 'Unit', 'Qty', 'Batch', 'Expiry'], true);
  drawRow(p1, 755, ['0111', 'سرنجات طبية معقمة', 'Medical Consumables', 'Box', '1000', 'LOT-26A', '2028-06-30']);
  drawRow(p1, 730, ['NEW-901', 'قفازات فحص نيتريل', 'المستلزمات الطبية', 'Box', '500', 'GLV-09', '2029-01-15']);

  // Page 2 (continuation without repeating header + barcode-only match + ambiguous match + custom category)
  const p2 = pdfDoc.addPage([595, 842]);
  drawRow(p2, 780, ['', 'جهاز قياس ضغط رقمي', 'Medical Equipment', 'Piece', '15', '', '']);
  // Give barcode via extra token on page 2 row by creating a page with barcode column or testing structured pages
  const pdfBytes = await pdfDoc.save();

  // Extract pages via real pdfjs-dist parser (verifying multi-page text layer reading)
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes), verbosity: 0 });
  const parsedDoc = await loadingTask.promise;
  assert.equal(parsedDoc.numPages, 2);

  const extractedPages: PdfExtractedPage[] = [];
  for (let i = 1; i <= parsedDoc.numPages; i++) {
    const page = await parsedDoc.getPage(i);
    const vp = page.getViewport({ scale: 1.0 });
    const tc = await page.getTextContent();
    const tokens: PdfTextToken[] = [];
    for (const it of tc.items) {
      if (!('str' in it) || !it.str.trim()) continue;
      const tx = pdfjsLib.Util.transform(vp.transform, it.transform);
      tokens.push({
        text: it.str,
        x: tx[4],
        y: tx[5] - 8,
        width: Math.max(4, it.width),
        height: 10,
      });
    }
    extractedPages.push({
      pageNumber: i,
      method: 'text',
      ocrConfidence: null,
      pageWidth: vp.width,
      pageHeight: vp.height,
      tokens,
      plainText: tokens.map((t) => t.text).join(' '),
    });
  }
  await loadingTask.destroy();

  const rawRows = extractRowsFromPdfPages(extractedPages);
  assert.equal(rawRows.length, 3);
  assert.equal(rawRows[0].pdfPage, 1);
  assert.equal(rawRows[0].item_code, '0111');
  assert.equal(rawRows[0].quantity, 1000);
  assert.equal(rawRows[0].batch_number, 'LOT-26A');
  assert.equal(rawRows[0].expiry_date, '2028-06-30');
  assert.ok(rawRows[0].name_ar.includes('سرنجات'), `Expected Arabic name, got: ${rawRows[0].name_ar}`);

  assert.equal(rawRows[1].pdfPage, 1);
  assert.equal(rawRows[1].item_code, 'NEW-901');
  assert.equal(rawRows[1].mapped_category, 'Medical Supplies');
  assert.equal(rawRows[1].quantity, 500);

  // Page 2 row inherited table column layout automatically!
  assert.equal(rawRows[2].pdfPage, 2);
  assert.equal(rawRows[2].item_code, '');
  assert.equal(rawRows[2].quantity, 15);
  assert.equal(rawRows[2].mapped_category, 'Medical Equipment');

  // Now test 3-tier matching against catalog
  const catalog: Item[] = [
    makeCatalogItem({
      id: 'item-syringes',
      item_code: '0111',
      barcode: '622000111000',
      name_ar: 'سرنجات طبية معقمة',
      name_en: 'Sterile Syringes',
    }),
    makeCatalogItem({
      id: 'item-bp-monitor',
      item_code: 'EQ-BP-01',
      barcode: '622000999888',
      name_ar: 'جهاز قياس ضغط رقمي',
      name_en: 'Digital BP Monitor',
      main_category: 'Medical Equipment',
      unit_of_measure: 'Piece',
    }),
  ];

  const matched = matchPdfRowsAgainstCatalog({
    rows: rawRows,
    catalogItems: catalog,
    importMode: 'opening_balance',
  });

  // Row 0: matched by Item Code '0111' -> NO duplicate item created!
  assert.equal(matched[0].match_status, 'matched_existing');
  assert.equal(matched[0].matched_by, 'item_code');
  assert.equal(matched[0].matched_item_id, 'item-syringes');

  // Row 1: genuinely new item 'NEW-901'
  assert.equal(matched[1].match_status, 'new_item');
  assert.equal(matched[1].errors.length, 0);

  // Row 2: no code, no barcode, name+category+unit matches catalog -> AMBIGUOUS (must not auto-select!)
  assert.equal(matched[2].match_status, 'ambiguous');
  assert.equal(matched[2].matched_item_id, null);
  assert.deepEqual(matched[2].suggestedItemIds, ['item-bp-monitor']);

  // Summary blocks commit until ambiguous match is resolved
  const summaryBlocked = evaluatePdfImportSummary(matched);
  assert.equal(summaryBlocked.totalRows, 3);
  assert.equal(summaryBlocked.existingMatchedCount, 1);
  assert.equal(summaryBlocked.newItemsCount, 1);
  assert.equal(summaryBlocked.ambiguousCount, 1);
  assert.equal(summaryBlocked.canCommit, false);

  // Resolve Row 2 manually by linking to existing catalog item
  matched[2].matched_item_id = 'item-bp-monitor';
  matched[2].matched_by = 'manual';
  const resolved = matchPdfRowsAgainstCatalog({
    rows: matched,
    catalogItems: catalog,
    importMode: 'opening_balance',
  });
  const summaryReady = evaluatePdfImportSummary(resolved);
  assert.equal(summaryReady.ambiguousCount, 0);
  assert.equal(summaryReady.existingMatchedCount, 2);
  assert.equal(summaryReady.newItemsCount, 1);
  assert.equal(summaryReady.totalImportedQuantity, 1515);
  assert.equal(summaryReady.canCommit, true);

  // Duplicate file guard detects prior completed import with same SHA-256 hash
  const priorBatches: PdfImportBatch[] = [
    {
      id: 'batch-1',
      import_number: 'PDF-IMP-2026-000001',
      file_name: 'inventory.pdf',
      file_size: 4096,
      file_hash: 'abc123def456',
      page_count: 2,
      storage_path: '',
      warehouse_id: 'wh-1',
      import_mode: 'opening_balance',
      supplier_id: null,
      source_label: '',
      document_date: '2026-11-30',
      extraction_method: 'text',
      total_rows: 3,
      new_items_count: 1,
      existing_matched_count: 2,
      excluded_count: 0,
      imported_count: 3,
      failed_count: 0,
      total_quantity: 1515,
      linked_receipt_id: null,
      linked_receipt_number: '',
      status: 'completed',
      notes: '',
      errors_summary: [],
      imported_by: 'u-1',
      imported_by_name: 'Admin',
      created_at: '2026-11-30T00:00:00Z',
      posted_at: '2026-11-30T00:01:00Z',
    },
  ];
  const dupWarn = detectDuplicatePdfImport({
    fileHash: 'ABC123DEF456',
    previousBatches: priorBatches,
  });
  assert.equal(dupWarn.isDuplicateFile, true);
  assert.equal(dupWarn.matchingBatches.length, 1);

  assert.equal(chunkArray([1, 2, 3, 4, 5], 2).length, 3);
});

test('Barcode matching (Tier 2) and receiving validation (qty > 0) & no guessing missing fields', () => {
  const pages: PdfExtractedPage[] = [
    {
      pageNumber: 1,
      method: 'ocr',
      ocrConfidence: 68,
      pageWidth: 600,
      pageHeight: 800,
      plainText: '',
      tokens: [
        // RTL order headers: الكود | الباركود | الاسم | الكمية
        { text: 'الكود', x: 500, y: 50, width: 40, height: 12 },
        { text: 'الباركود', x: 400, y: 50, width: 60, height: 12 },
        { text: 'الاسم', x: 240, y: 50, width: 60, height: 12 },
        { text: 'الكمية', x: 100, y: 50, width: 50, height: 12 },
        // Data row: no code, barcode matches catalog, low OCR confidence (< 75%), missing category & unit
        { text: '622999888777', x: 400, y: 90, width: 70, height: 12, confidence: 68 },
        { text: 'شاش', x: 260, y: 90, width: 30, height: 12, confidence: 66 },
        { text: 'معقم', x: 210, y: 90, width: 30, height: 12, confidence: 70 },
        { text: '0', x: 110, y: 90, width: 20, height: 12, confidence: 64 },
      ],
    },
  ];

  const rows = extractRowsFromPdfPages(pages);
  assert.equal(rows.length, 1);
  // Strictly does NOT guess missing code, category, or unit!
  assert.equal(rows[0].item_code, '');
  assert.equal(rows[0].mapped_category, '');
  assert.equal(rows[0].unit_of_measure, '');
  assert.equal(rows[0].name_ar, 'شاش معقم');
  assert.equal(rows[0].needs_review, true);
  assert.ok((rows[0].ocr_confidence ?? 100) < 75);

  const catalog = [
    makeCatalogItem({
      id: 'item-gauze',
      item_code: 'GAUZE-10',
      barcode: '622999888777',
      name_ar: 'شاش معقم 10x10',
      name_en: 'Sterile Gauze 10x10',
    }),
  ];

  const matchedReceiving = matchPdfRowsAgainstCatalog({
    rows,
    catalogItems: catalog,
    importMode: 'receiving',
  });
  assert.equal(matchedReceiving[0].match_status, 'matched_existing');
  assert.equal(matchedReceiving[0].matched_by, 'barcode');
  // Receiving requires quantity > 0
  assert.ok(matchedReceiving[0].errors.length > 0);
  assert.equal(evaluatePdfImportSummary(matchedReceiving).canCommit, false);
});
