import {
  MAIN_CATEGORIES,
  type Item,
  type ItemCategoryRecord,
  type PdfImportBatch,
} from '../types/erp';
import { CATEGORY_LABELS } from './i18n';
import { getExpiryStatus } from './inventoryRules';

export interface PdfTextToken {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence?: number;
}

export interface PdfExtractedPage {
  pageNumber: number;
  method: 'text' | 'ocr';
  ocrConfidence: number | null;
  pageWidth: number;
  pageHeight: number;
  tokens: PdfTextToken[];
  plainText: string;
}

export type PdfMappedColumnKey =
  | 'item_code'
  | 'barcode'
  | 'item_name'
  | 'name_ar'
  | 'name_en'
  | 'category'
  | 'subcategory'
  | 'unit'
  | 'quantity'
  | 'batch_number'
  | 'expiry_date';

export interface PdfDetectedColumn {
  key: PdfMappedColumnKey | 'extra';
  headerText: string;
  minX: number;
  maxX: number;
  centerX: number;
}

export type PdfRowMatchStatus = 'matched_existing' | 'new_item' | 'ambiguous' | 'excluded';
export type PdfCategoryMatchStatus = 'matched' | 'missing' | 'unmapped_custom';

export interface PdfReviewRow {
  rowIndex: number;
  pdfPage: number;
  rawText: string;
  item_code: string;
  barcode: string;
  name_ar: string;
  name_en: string;
  raw_category: string;
  mapped_category: string;
  categoryStatus: PdfCategoryMatchStatus;
  subcategory: string;
  unit_of_measure: string;
  quantity: number;
  quantityInput: string;
  batch_number: string;
  expiry_date: string | null;
  extra_data: Record<string, string>;
  ocr_confidence: number | null;
  extractionMethod: 'text' | 'ocr';
  match_status: PdfRowMatchStatus;
  matched_item_id: string | null;
  matched_by: 'item_code' | 'barcode' | 'manual' | 'name_hint' | 'none';
  suggestedItemIds: string[];
  excluded: boolean;
  isDuplicateInFile: boolean;
  needs_review: boolean;
  reviewReasons: string[];
  errors: string[];
}

export interface PdfImportSummary {
  totalRows: number;
  includedRows: number;
  newItemsCount: number;
  existingMatchedCount: number;
  ambiguousCount: number;
  duplicatesInFileCount: number;
  errorRowsCount: number;
  reviewRowsCount: number;
  excludedCount: number;
  itemsWithQtyAddedCount: number;
  totalImportedQuantity: number;
  unmappedCategories: string[];
  canCommit: boolean;
}

export interface DuplicatePdfWarning {
  isDuplicateFile: boolean;
  matchingBatches: PdfImportBatch[];
}

const ARABIC_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
const ARABIC_PRESENTATION_RE = /[\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LATIN_CHAR_RE = /[A-Za-z]/;

export function normalizeDigitsAndText(input: string): string {
  if (!input) return '';
  let str = input;
  // Convert Arabic-Indic and Eastern Arabic digits to ASCII 0-9
  str = str
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

  // If string contains Arabic presentation forms (common in visual-order PDF exports),
  // reverse visual-order presentation segments before NFKC so logical Arabic reads properly.
  if (ARABIC_PRESENTATION_RE.test(str)) {
    // Only reverse contiguous runs containing Arabic presentation forms / spaces inside them
    const trimmed = str.trim();
    if (ARABIC_PRESENTATION_RE.test(trimmed) && !LATIN_CHAR_RE.test(trimmed)) {
      str = Array.from(trimmed).reverse().join('');
    } else if (ARABIC_PRESENTATION_RE.test(trimmed)) {
      str = trimmed.replace(/[\uFB50-\uFDFF\uFE70-\uFEFF\u0600-\u06FF ]+/g, (seg) =>
        ARABIC_PRESENTATION_RE.test(seg) ? Array.from(seg).reverse().join('') : seg
      );
    }
  }

  return str
    .normalize('NFKC')
    .replace(/\u200F|\u200E|\u061C/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeLookupKey(value: string): string {
  return normalizeDigitsAndText(value)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // strip Arabic diacritics
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePdfDate(raw: string): { iso: string | null; valid: boolean } {
  const cleaned = normalizeDigitsAndText(raw);
  if (!cleaned) return { iso: null, valid: true };

  // YYYY-MM-DD or YYYY/MM/DD
  const ymd = cleaned.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (ymd) {
    const iso = `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
    const dt = new Date(`${iso}T00:00:00Z`);
    if (!Number.isNaN(dt.getTime()) && dt.toISOString().startsWith(iso)) {
      return { iso, valid: true };
    }
    return { iso: null, valid: false };
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = cleaned.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const dt = new Date(`${iso}T00:00:00Z`);
      if (!Number.isNaN(dt.getTime()) && dt.toISOString().startsWith(iso)) {
        return { iso, valid: true };
      }
    }
    return { iso: null, valid: false };
  }

  // MM/YYYY or YYYY-MM (month expiry -> last day of month)
  const my = cleaned.match(/^(\d{1,2})[-/](\d{4})$/);
  if (my) {
    const month = Number(my[1]);
    const year = Number(my[2]);
    if (month >= 1 && month <= 12) {
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      return {
        iso: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
        valid: true,
      };
    }
  }

  return { iso: null, valid: false };
}

export function parsePdfQuantity(raw: string): { qty: number; valid: boolean; present: boolean } {
  const cleaned = normalizeDigitsAndText(raw).replace(/[,،\s]/g, '');
  if (!cleaned) return { qty: 0, valid: true, present: false };
  // Allow numeric tokens optionally followed by unit or punctuation only when purely numeric
  const numericOnly = cleaned.match(/^-?\d+(?:\.\d+)?$/);
  if (!numericOnly) {
    return { qty: 0, valid: false, present: true };
  }
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return { qty: 0, valid: false, present: true };
  return { qty: Number(n.toFixed(3)), valid: n >= 0, present: true };
}

const HEADER_MATCHERS: Array<{ key: PdfMappedColumnKey; aliases: string[] }> = [
  {
    key: 'item_code',
    aliases: ['item code', 'code', 'sku', 'part no', 'item_code', 'كود الصنف', 'الكود', 'كود', 'رمز الصنف', 'رقم الصنف'],
  },
  {
    key: 'barcode',
    aliases: ['barcode', 'bar code', 'ean', 'upc', 'gtin', 'الباركود', 'باركود'],
  },
  {
    key: 'name_ar',
    aliases: ['arabic name', 'name ar', 'name_ar', 'الاسم العربي', 'الاسم بالعربية', 'اسم الصنف بالعربية'],
  },
  {
    key: 'name_en',
    aliases: ['english name', 'name en', 'name_en', 'الاسم الانجليزي', 'الاسم بالإنجليزية', 'اسم الصنف بالانجليزية'],
  },
  {
    key: 'item_name',
    aliases: ['item name', 'item', 'product', 'description', 'name', 'اسم الصنف', 'الصنف', 'الاسم', 'البيان', 'الوصف'],
  },
  {
    key: 'subcategory',
    aliases: ['subcategory', 'sub category', 'sub_category', 'التصنيف الفرعي', 'الفئة الفرعية'],
  },
  {
    key: 'category',
    aliases: ['category', 'main category', 'main_category', 'group', 'التصنيف', 'التصنيف الرئيسي', 'الفئة', 'المجموعة'],
  },
  {
    key: 'unit',
    aliases: ['unit', 'uom', 'unit of measure', 'pack', 'packing', 'الوحدة', 'وحدة القياس', 'العبوة'],
  },
  {
    key: 'quantity',
    aliases: ['quantity', 'qty', 'opening balance', 'opening qty', 'balance', 'stock', 'count', 'الكمية', 'الرصيد', 'الرصيد الافتتاحي', 'العدد', 'كمية'],
  },
  {
    key: 'batch_number',
    aliases: ['batch', 'batch no', 'batch number', 'lot', 'lot no', 'lot number', 'رقم التشغيلة', 'التشغيلة', 'تشغيلة', 'لوط'],
  },
  {
    key: 'expiry_date',
    aliases: ['expiry', 'exp', 'exp date', 'expiry date', 'expiration', 'تاريخ الصلاحية', 'الصلاحية', 'الانتهاء', 'تاريخ الانتهاء'],
  },
];

function classifyHeaderToken(text: string): PdfMappedColumnKey | 'extra' | null {
  const norm = normalizeLookupKey(text).replace(/[_:\-]+/g, ' ').trim();
  if (!norm) return null;

  for (const matcher of HEADER_MATCHERS) {
    if (matcher.aliases.some((alias) => normalizeLookupKey(alias) === norm)) {
      return matcher.key;
    }
  }

  for (const matcher of HEADER_MATCHERS) {
    if (matcher.aliases.some((alias) => norm.includes(normalizeLookupKey(alias)))) {
      return matcher.key;
    }
  }

  return 'extra';
}

function joinTokensInCell(tokens: PdfTextToken[]): string {
  if (tokens.length === 0) return '';
  const combinedPreview = tokens.map((t) => normalizeDigitsAndText(t.text)).join(' ');
  const arabicCount = (combinedPreview.match(/[\u0600-\u06FF]/g) || []).length;
  const latinCount = (combinedPreview.match(/[A-Za-z]/g) || []).length;
  const isRtlCell = arabicCount > latinCount;

  const sorted = [...tokens].sort((a, b) => (isRtlCell ? b.x - a.x : a.x - b.x));
  return normalizeDigitsAndText(sorted.map((t) => normalizeDigitsAndText(t.text)).join(' '));
}

function groupTokensIntoVisualLines(tokens: PdfTextToken[]): PdfTextToken[][] {
  if (tokens.length === 0) return [];
  const heights = tokens.map((t) => t.height).filter((h) => h > 0).sort((a, b) => a - b);
  const medianHeight = heights.length > 0 ? heights[Math.floor(heights.length / 2)] : 10;
  const yTolerance = Math.max(4.5, Math.min(12, medianHeight * 0.6));

  // Sort top-to-bottom (note: pdfjs tokens may already be converted to top-down Y, or bottom-up;
  // callers of extractRowsFromPdfPages normalize Y to top-down ascending, i.e., top of page = 0).
  const sorted = [...tokens]
    .filter((t) => normalizeDigitsAndText(t.text) !== '')
    .sort((a, b) => a.y - b.y);

  const lines: Array<{ anchorY: number; items: PdfTextToken[] }> = [];
  for (const tok of sorted) {
    const existing = lines.find((ln) => Math.abs(ln.anchorY - tok.y) <= yTolerance);
    if (existing) {
      existing.items.push(tok);
      existing.anchorY =
        existing.items.reduce((s, it) => s + it.y, 0) / existing.items.length;
    } else {
      lines.push({ anchorY: tok.y, items: [tok] });
    }
  }
  return lines.map((ln) => ln.items);
}

function detectHeaderColumnsOnLine(lineTokens: PdfTextToken[]): PdfDetectedColumn[] | null {
  // Merge tokens on the same header line that sit horizontally very close (< 8pt) so multi-word headers stay intact
  const sorted = [...lineTokens].sort((a, b) => a.x - b.x);
  const mergedCells: Array<{ tokens: PdfTextToken[]; minX: number; maxX: number }> = [];

  for (const tok of sorted) {
    const tokRight = tok.x + Math.max(tok.width, 8);
    const prev = mergedCells[mergedCells.length - 1];
    if (prev && tok.x - prev.maxX <= 9) {
      prev.tokens.push(tok);
      prev.maxX = Math.max(prev.maxX, tokRight);
    } else {
      mergedCells.push({ tokens: [tok], minX: tok.x, maxX: tokRight });
    }
  }

  if (mergedCells.length < 2) return null;

  let recognizedColumns = 0;
  let hasCoreAnchor = false;
  const columns: PdfDetectedColumn[] = [];

  for (const cell of mergedCells) {
    const headerText = joinTokensInCell(cell.tokens);
    const classified = classifyHeaderToken(headerText);
    if (!classified) continue;
    if (classified !== 'extra') {
      recognizedColumns++;
      if (classified === 'item_code' || classified === 'item_name' || classified === 'name_ar' || classified === 'name_en' || classified === 'quantity') {
        hasCoreAnchor = true;
      }
    }
    columns.push({
      key: classified,
      headerText,
      minX: cell.minX,
      maxX: cell.maxX,
      centerX: (cell.minX + cell.maxX) / 2,
    });
  }

  // Require at least 2 recognized columns + at least one core anchor (code/name/qty) to be confident it's a table header
  if (recognizedColumns < 2 || !hasCoreAnchor) return null;
  return columns;
}

function isIgnorableNoiseLine(text: string): boolean {
  const norm = normalizeLookupKey(text);
  if (!norm) return true;
  if (/^(page|صفحه)\s*\d+(\s*(of|من|\/)\s*\d+)?$/.test(norm)) return true;
  if (/^\d+\s*\/\s*\d+$/.test(norm)) return true;
  if (/^(total|grand total|subtotal|الاجمالي|المجموع|اجمالي الكميات|نهايه التقرير)/.test(norm)) {
    return true;
  }
  return false;
}

function splitArabicAndEnglish(text: string): { ar: string; en: string } {
  const cleaned = normalizeDigitsAndText(text);
  if (!cleaned) return { ar: '', en: '' };
  const hasAr = ARABIC_CHAR_RE.test(cleaned);
  const hasEn = LATIN_CHAR_RE.test(cleaned);
  if (hasAr && !hasEn) return { ar: cleaned, en: '' };
  if (!hasAr && hasEn) return { ar: '', en: cleaned };

  // Mixed string: check if delimited by "/" or "|" or "-"
  const parts = cleaned.split(/\s*[|/–-]\s*/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const arParts = parts.filter((p) => ARABIC_CHAR_RE.test(p));
    const enParts = parts.filter((p) => LATIN_CHAR_RE.test(p) && !ARABIC_CHAR_RE.test(p));
    if (arParts.length > 0 && enParts.length > 0) {
      return { ar: arParts.join(' - '), en: enParts.join(' - ') };
    }
  }
  return { ar: cleaned, en: cleaned };
}

export function mapPdfCategory(
  rawCategory: string,
  customCategories: ItemCategoryRecord[] = []
): { mapped: string; status: PdfCategoryMatchStatus } {
  const clean = normalizeDigitsAndText(rawCategory);
  if (!clean) {
    return { mapped: '', status: 'missing' };
  }
  const needle = normalizeLookupKey(clean);

  // Check exact match against the 7 official system categories (EN or AR)
  for (const cat of MAIN_CATEGORIES) {
    if (normalizeLookupKey(cat) === needle) {
      return { mapped: cat, status: 'matched' };
    }
    const arLabel = CATEGORY_LABELS[cat]?.ar ?? '';
    if (arLabel && normalizeLookupKey(arLabel) === needle) {
      return { mapped: cat, status: 'matched' };
    }
  }

  // Check registered custom categories from Supabase
  for (const c of customCategories) {
    if (
      normalizeLookupKey(c.name) === needle ||
      (c.name_ar && normalizeLookupKey(c.name_ar) === needle) ||
      (c.name_en && normalizeLookupKey(c.name_en) === needle)
    ) {
      return { mapped: c.name, status: 'matched' };
    }
  }

  // Do NOT guess unknown categories; surface to user for mapping or confirmation
  return { mapped: '', status: 'unmapped_custom' };
}

function buildRowFromCells(params: {
  rowIndex: number;
  pdfPage: number;
  extractionMethod: 'text' | 'ocr';
  ocrConfidence: number | null;
  rawText: string;
  fields: Partial<Record<PdfMappedColumnKey, string>>;
  extraData: Record<string, string>;
  customCategories: ItemCategoryRecord[];
}): PdfReviewRow | null {
  const { rowIndex, pdfPage, extractionMethod, ocrConfidence, rawText, fields, extraData, customCategories } = params;

  const itemCode = normalizeDigitsAndText(fields.item_code || '');
  const barcode = normalizeDigitsAndText(fields.barcode || '');
  let nameAr = normalizeDigitsAndText(fields.name_ar || '');
  let nameEn = normalizeDigitsAndText(fields.name_en || '');
  if (!nameAr && !nameEn && fields.item_name) {
    const split = splitArabicAndEnglish(fields.item_name);
    nameAr = split.ar;
    nameEn = split.en;
  }

  const rawCategory = normalizeDigitsAndText(fields.category || '');
  const catMatch = mapPdfCategory(rawCategory, customCategories);
  const subcategory = normalizeDigitsAndText(fields.subcategory || '');
  const unit = normalizeDigitsAndText(fields.unit || '');
  const qtyParsed = parsePdfQuantity(fields.quantity || '');
  const batchNumber = normalizeDigitsAndText(fields.batch_number || '');
  const dateParsed = normalizePdfDate(fields.expiry_date || '');

  // Skip rows that have neither code, barcode, nor any name
  if (!itemCode && !barcode && !nameAr && !nameEn) {
    return null;
  }

  // Filter out pure header echo or page marker rows
  if (
    normalizeLookupKey(itemCode) === 'item code' ||
    normalizeLookupKey(itemCode) === 'كود الصنف' ||
    normalizeLookupKey(nameAr) === 'اسم الصنف'
  ) {
    return null;
  }

  const reviewReasons: string[] = [];
  const errors: string[] = [];

  if (!qtyParsed.valid) {
    errors.push(`Invalid quantity value: "${fields.quantity || ''}"`);
    reviewReasons.push('الكمية غير واضحة / Invalid quantity');
  }
  if (!dateParsed.valid) {
    errors.push(`Invalid expiry date: "${fields.expiry_date || ''}"`);
    reviewReasons.push('تاريخ الصلاحية غير صالح / Invalid expiry date');
  }
  if (ocrConfidence !== null && ocrConfidence < 75) {
    reviewReasons.push(`انخفاض ثقة OCR (${Math.round(ocrConfidence)}%)`);
  }
  if (catMatch.status === 'unmapped_custom') {
    reviewReasons.push(`تصنيف جديد يحتاج تأكيد: "${rawCategory}"`);
  }
  if (!itemCode) {
    reviewReasons.push('كود الصنف غير موجود بالملف / Missing Item Code');
  }
  if (!unit) {
    reviewReasons.push('وحدة القياس غير محددة / Missing Unit');
  }

  return {
    rowIndex,
    pdfPage,
    rawText,
    item_code: itemCode,
    barcode,
    name_ar: nameAr,
    name_en: nameEn,
    raw_category: rawCategory,
    mapped_category: catMatch.mapped,
    categoryStatus: catMatch.status,
    subcategory,
    unit_of_measure: unit,
    quantity: qtyParsed.valid ? qtyParsed.qty : 0,
    quantityInput: fields.quantity ? normalizeDigitsAndText(fields.quantity) : qtyParsed.present ? String(qtyParsed.qty) : '0',
    batch_number: batchNumber,
    expiry_date: dateParsed.iso,
    extra_data: extraData,
    ocr_confidence: ocrConfidence,
    extractionMethod,
    match_status: 'new_item',
    matched_item_id: null,
    matched_by: 'none',
    suggestedItemIds: [],
    excluded: false,
    isDuplicateInFile: false,
    needs_review: reviewReasons.length > 0,
    reviewReasons,
    errors,
  };
}

function parseUnstructuredLine(lineTokens: PdfTextToken[]): {
  fields: Partial<Record<PdfMappedColumnKey, string>>;
  extraData: Record<string, string>;
} | null {
  // Group tokens separated by small gaps, splitting on wider column gaps (>= 14pt)
  const sorted = [...lineTokens].sort((a, b) => a.x - b.x);
  const segments: PdfTextToken[][] = [];
  for (const tok of sorted) {
    const prev = segments[segments.length - 1];
    if (!prev) {
      segments.push([tok]);
    } else {
      const prevEnd = Math.max(...prev.map((p) => p.x + Math.max(p.width, 6)));
      if (tok.x - prevEnd >= 14) {
        segments.push([tok]);
      } else {
        prev.push(tok);
      }
    }
  }

  const cells = segments
    .map((seg) => joinTokensInCell(seg))
    .flatMap((cell) => cell.split(/\s*[|\t]\s*/))
    .map((s) => s.trim())
    .filter(Boolean);

  if (cells.length < 2) return null;

  const fields: Partial<Record<PdfMappedColumnKey, string>> = {};
  const extraData: Record<string, string> = {};
  const nameTokens: string[] = [];

  for (const cell of cells) {
    const dateCheck = normalizePdfDate(cell);
    if (!fields.expiry_date && dateCheck.valid && dateCheck.iso && /[-/.]/.test(cell)) {
      fields.expiry_date = cell;
      continue;
    }

    const qtyCheck = parsePdfQuantity(cell);
    if (qtyCheck.present && qtyCheck.valid && /^\d+(?:\.\d+)?$/.test(cell.replace(/[,،]/g, ''))) {
      // Distinguish 8-14 digit barcodes from quantities cleanly
      const digitsOnly = cell.replace(/[,،]/g, '');
      if (digitsOnly.length >= 8 && !digitsOnly.includes('.') && !fields.barcode) {
        fields.barcode = digitsOnly;
      } else if (!fields.quantity) {
        fields.quantity = cell;
      } else {
        extraData[`num_${Object.keys(extraData).length + 1}`] = cell;
      }
      continue;
    }

    // Alphanumeric code pattern (e.g. MED-001, SYR_0111, A-102)
    if (!fields.item_code && /^[A-Za-z0-9][A-Za-z0-9\-_/]{1,24}$/.test(cell) && /\d/.test(cell)) {
      fields.item_code = cell;
      continue;
    }

    nameTokens.push(cell);
  }

  if (nameTokens.length > 0) {
    // Do NOT guess unit or category from free text; keep text intact in item_name
    fields.item_name = nameTokens.join(' - ');
  }

  return { fields, extraData };
}

export function extractRowsFromPdfPages(
  pages: PdfExtractedPage[],
  customCategories: ItemCategoryRecord[] = []
): PdfReviewRow[] {
  const rows: PdfReviewRow[] = [];
  let activeColumns: PdfDetectedColumn[] | null = null;
  let nextRowIndex = 1;

  for (const page of pages) {
    const lines = groupTokensIntoVisualLines(page.tokens);

    for (const lineTokens of lines) {
      const joinedLine = joinTokensInCell(lineTokens);
      if (isIgnorableNoiseLine(joinedLine)) continue;

      const maybeHeader = detectHeaderColumnsOnLine(lineTokens);
      if (maybeHeader) {
        activeColumns = maybeHeader;
        continue;
      }

      if (activeColumns && activeColumns.length >= 2) {
        // Assign each token on this visual row to the closest header column
        const cellBuckets = new Map<number, PdfTextToken[]>();
        for (const tok of lineTokens) {
          const tokCenter = tok.x + Math.max(tok.width, 4) / 2;
          let bestIdx = 0;
          let bestDist = Infinity;
          activeColumns.forEach((col, idx) => {
            // Zero distance if inside column bounds, otherwise distance to nearest edge
            const dist =
              tokCenter >= col.minX - 10 && tokCenter <= col.maxX + 10
                ? Math.abs(tokCenter - col.centerX) * 0.1
                : Math.abs(tokCenter - col.centerX);
            if (dist < bestDist) {
              bestDist = dist;
              bestIdx = idx;
            }
          });
          const bucket = cellBuckets.get(bestIdx) ?? [];
          bucket.push(tok);
          cellBuckets.set(bestIdx, bucket);
        }

        const fields: Partial<Record<PdfMappedColumnKey, string>> = {};
        const extraData: Record<string, string> = {};

        activeColumns.forEach((col, idx) => {
          const cellText = joinTokensInCell(cellBuckets.get(idx) ?? []);
          if (!cellText) return;
          if (col.key === 'extra') {
            extraData[col.headerText] = cellText;
          } else {
            fields[col.key] = fields[col.key]
              ? `${fields[col.key]} ${cellText}`.trim()
              : cellText;
          }
        });

        const avgConf =
          page.method === 'ocr'
            ? (() => {
                const confs = lineTokens
                  .map((t) => t.confidence)
                  .filter((c): c is number => typeof c === 'number' && Number.isFinite(c));
                if (confs.length > 0) {
                  return Number((confs.reduce((s, c) => s + c, 0) / confs.length).toFixed(1));
                }
                return page.ocrConfidence;
              })()
            : null;

        const row = buildRowFromCells({
          rowIndex: nextRowIndex,
          pdfPage: page.pageNumber,
          extractionMethod: page.method,
          ocrConfidence: avgConf,
          rawText: joinedLine,
          fields,
          extraData,
          customCategories,
        });
        if (row) {
          rows.push(row);
          nextRowIndex++;
        }
      } else {
        // Fallback: headerless line extraction (strictly conservative, no guessing)
        const parsed = parseUnstructuredLine(lineTokens);
        if (!parsed) continue;
        const row = buildRowFromCells({
          rowIndex: nextRowIndex,
          pdfPage: page.pageNumber,
          extractionMethod: page.method,
          ocrConfidence: page.method === 'ocr' ? page.ocrConfidence : null,
          rawText: joinedLine,
          fields: parsed.fields,
          extraData: parsed.extraData,
          customCategories,
        });
        if (row) {
          rows.push(row);
          nextRowIndex++;
        }
      }
    }
  }

  return rows;
}

/**
 * 3-Tier Matching against existing Supabase Items Catalog:
 * 1. Exact Item Code (case-insensitive)
 * 2. Exact non-empty Barcode (case-insensitive)
 * 3. Name + Category + Unit review hint -> AMBIGUOUS (never auto-selected!)
 */
export function matchPdfRowsAgainstCatalog(params: {
  rows: PdfReviewRow[];
  catalogItems: Item[];
  customCategories?: ItemCategoryRecord[];
  importMode?: 'opening_balance' | 'receiving';
  referenceDate?: Date;
}): PdfReviewRow[] {
  const {
    rows,
    catalogItems,
    customCategories = [],
    importMode = 'opening_balance',
    referenceDate = new Date(),
  } = params;

  const byCode = new Map<string, Item>();
  const byBarcode = new Map<string, Item>();
  for (const it of catalogItems) {
    if (it.item_code) byCode.set(normalizeLookupKey(it.item_code), it);
    if (it.barcode && it.barcode.trim()) byBarcode.set(normalizeLookupKey(it.barcode), it);
  }

  // First pass: check in-file duplicate occurrences among non-excluded rows
  const seenCodes = new Map<string, number>();
  const seenBarcodes = new Map<string, number>();
  for (const r of rows) {
    if (r.excluded) continue;
    const ck = r.item_code ? normalizeLookupKey(r.item_code) : '';
    const bk = r.barcode ? normalizeLookupKey(r.barcode) : '';
    if (ck) seenCodes.set(ck, (seenCodes.get(ck) ?? 0) + 1);
    if (bk) seenBarcodes.set(bk, (seenBarcodes.get(bk) ?? 0) + 1);
  }

  return rows.map((row) => {
    const errors: string[] = [];
    const reviewReasons: string[] = [];

    if (row.excluded) {
      return {
        ...row,
        match_status: 'excluded',
        isDuplicateInFile: false,
        needs_review: false,
        reviewReasons: [],
        errors: [],
      };
    }

    const codeKey = row.item_code ? normalizeLookupKey(row.item_code) : '';
    const barcodeKey = row.barcode ? normalizeLookupKey(row.barcode) : '';
    const isDuplicateInFile =
      (codeKey !== '' && (seenCodes.get(codeKey) ?? 0) > 1) ||
      (barcodeKey !== '' && (seenBarcodes.get(barcodeKey) ?? 0) > 1);

    if (isDuplicateInFile) {
      reviewReasons.push('تكرار داخل نفس ملف PDF / Duplicate inside PDF');
    }

    // Re-evaluate category status if raw_category exists and mapped_category is empty
    let mappedCategory = row.mapped_category;
    let categoryStatus = row.categoryStatus;
    if (!mappedCategory && row.raw_category) {
      const recheck = mapPdfCategory(row.raw_category, customCategories);
      mappedCategory = recheck.mapped;
      categoryStatus = recheck.status;
    } else if (mappedCategory) {
      categoryStatus = 'matched';
    } else {
      categoryStatus = 'missing';
    }

    // Determine match status (preserve explicit manual user selection first!)
    let matchStatus: PdfRowMatchStatus = row.match_status;
    let matchedItemId: string | null = row.matched_item_id;
    let matchedBy = row.matched_by;
    let suggestedItemIds: string[] = [];

    if (matchedBy === 'manual' && matchedItemId) {
      const exists = catalogItems.some((it) => it.id === matchedItemId);
      if (exists) {
        matchStatus = 'matched_existing';
      } else {
        matchedItemId = null;
        matchedBy = 'none';
        matchStatus = 'new_item';
      }
    } else if (matchedBy === 'manual' && matchedItemId === null && row.match_status === 'new_item') {
      // User explicitly confirmed creating as new item despite an ambiguous name hint
      matchStatus = 'new_item';
    } else {
      // Tier 1: Item Code exact match
      const codeMatch = codeKey ? byCode.get(codeKey) : undefined;
      if (codeMatch) {
        matchStatus = 'matched_existing';
        matchedItemId = codeMatch.id;
        matchedBy = 'item_code';
      } else {
        // Tier 2: Barcode exact match
        const barcodeMatch = barcodeKey ? byBarcode.get(barcodeKey) : undefined;
        if (barcodeMatch) {
          matchStatus = 'matched_existing';
          matchedItemId = barcodeMatch.id;
          matchedBy = 'barcode';
        } else {
          // Tier 3: Name + Category + Unit similarity hint (never auto-selects!)
          const arKey = normalizeLookupKey(row.name_ar);
          const enKey = normalizeLookupKey(row.name_en);
          const catKey = normalizeLookupKey(mappedCategory || row.raw_category);
          const unitKey = normalizeLookupKey(row.unit_of_measure);

          const hints = catalogItems.filter((it) => {
            const itAr = normalizeLookupKey(it.name_ar);
            const itEn = normalizeLookupKey(it.name_en);
            const nameHit =
              (arKey.length >= 3 && (itAr === arKey || itAr.includes(arKey) || arKey.includes(itAr))) ||
              (enKey.length >= 3 && (itEn === enKey || itEn.includes(enKey) || enKey.includes(itEn)));
            if (!nameHit) return false;
            // Boost confidence of hint check when category or unit aligns or wasn't supplied
            const catAligned = !catKey || normalizeLookupKey(it.main_category) === catKey;
            const unitAligned = !unitKey || normalizeLookupKey(it.unit_of_measure) === unitKey;
            return catAligned || unitAligned;
          });

          if (hints.length > 0) {
            matchStatus = 'ambiguous';
            matchedItemId = null;
            matchedBy = 'name_hint';
            suggestedItemIds = hints.slice(0, 6).map((h) => h.id);
            reviewReasons.push('تشابه بالاسم مع أصناف موجودة — يرجى تأكيد المطابقة أو الإنشاء كصنف جديد');
          } else {
            matchStatus = 'new_item';
            matchedItemId = null;
            matchedBy = 'none';
          }
        }
      }
    }

    // Field & Stock Validation
    const qtyValid = Number.isFinite(row.quantity) && row.quantity >= 0;
    if (!qtyValid) {
      errors.push('الكمية غير صالحة / Invalid quantity');
    } else if (importMode === 'receiving' && row.quantity <= 0) {
      errors.push('وضع الوارد يتطلب كمية أكبر من صفر / Receiving requires quantity > 0');
    }

    if (row.expiry_date) {
      const expCheck = normalizePdfDate(row.expiry_date);
      if (!expCheck.valid) {
        errors.push('تاريخ الصلاحية غير صالح / Invalid expiry date');
      } else if (row.quantity > 0 && getExpiryStatus(expCheck.iso, referenceDate) === 'expired') {
        errors.push('لا يمكن استيراد تشغيلة منتهية الصلاحية للمخزون المتاح / Expired batch');
      }
    }

    if (matchStatus === 'new_item') {
      if (!row.item_code.trim()) errors.push('كود الصنف مطلوب لإنشاء صنف جديد / Item Code required');
      if (!row.name_ar.trim() && !row.name_en.trim()) {
        errors.push('اسم الصنف مطلوب / Item Name required');
      }
      if (!mappedCategory.trim()) {
        errors.push('التصنيف مطلوب لإنشاء صنف جديد / Category required');
      }
      if (!row.unit_of_measure.trim()) {
        errors.push('وحدة القياس مطلوبة لإنشاء صنف جديد / Unit required');
      }
    } else if (matchStatus === 'ambiguous') {
      reviewReasons.push('مطابقة الصنف غير مؤكدة / Match confirmation required');
    }

    if (row.ocr_confidence !== null && row.ocr_confidence < 75) {
      reviewReasons.push(`انخفاض ثقة OCR (${Math.round(row.ocr_confidence)}%)`);
    }
    if (categoryStatus === 'unmapped_custom' && !mappedCategory) {
      reviewReasons.push(`تصنيف غير مطابق (${row.raw_category})`);
    }

    return {
      ...row,
      mapped_category: mappedCategory,
      categoryStatus,
      match_status: matchStatus,
      matched_item_id: matchedItemId,
      matched_by: matchedBy,
      suggestedItemIds,
      isDuplicateInFile,
      errors,
      reviewReasons,
      needs_review: reviewReasons.length > 0 || errors.length > 0,
    };
  });
}

export function evaluatePdfImportSummary(rows: PdfReviewRow[]): PdfImportSummary {
  const excludedRows = rows.filter((r) => r.excluded || r.match_status === 'excluded');
  const included = rows.filter((r) => !r.excluded && r.match_status !== 'excluded');
  const newItems = included.filter((r) => r.match_status === 'new_item');
  const existingMatched = included.filter((r) => r.match_status === 'matched_existing');
  const ambiguous = included.filter((r) => r.match_status === 'ambiguous');
  const duplicatesInFile = included.filter((r) => r.isDuplicateInFile);
  const errorRows = included.filter((r) => r.errors.length > 0);
  const reviewRows = included.filter((r) => r.needs_review);
  const itemsWithQty = included.filter((r) => Number(r.quantity) > 0);
  const totalImportedQuantity = Number(
    itemsWithQty.reduce((s, r) => s + Number(r.quantity || 0), 0).toFixed(3)
  );

  const unmappedSet = new Set<string>();
  for (const r of included) {
    if (r.categoryStatus === 'unmapped_custom' && !r.mapped_category.trim() && r.raw_category.trim()) {
      unmappedSet.add(r.raw_category.trim());
    }
  }
  const unmappedCategories = Array.from(unmappedSet);

  const canCommit =
    included.length > 0 &&
    errorRows.length === 0 &&
    ambiguous.length === 0 &&
    unmappedCategories.length === 0;

  return {
    totalRows: rows.length,
    includedRows: included.length,
    newItemsCount: newItems.length,
    existingMatchedCount: existingMatched.length,
    ambiguousCount: ambiguous.length,
    duplicatesInFileCount: duplicatesInFile.length,
    errorRowsCount: errorRows.length,
    reviewRowsCount: reviewRows.length,
    excludedCount: excludedRows.length,
    itemsWithQtyAddedCount: itemsWithQty.length,
    totalImportedQuantity,
    unmappedCategories,
    canCommit,
  };
}

export function detectDuplicatePdfImport(params: {
  fileHash: string;
  previousBatches: PdfImportBatch[];
}): DuplicatePdfWarning {
  const cleanHash = params.fileHash.trim().toLowerCase();
  if (!cleanHash) return { isDuplicateFile: false, matchingBatches: [] };

  const matchingBatches = params.previousBatches.filter(
    (b) =>
      b.file_hash.trim().toLowerCase() === cleanHash &&
      (b.status === 'completed' || b.status === 'partial' || b.status === 'processing')
  );

  return {
    isDuplicateFile: matchingBatches.length > 0,
    matchingBatches,
  };
}

export function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const safeSize = Math.max(1, chunkSize);
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}
