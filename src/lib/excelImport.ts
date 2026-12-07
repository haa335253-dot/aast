import * as XLSX from 'xlsx';
import { MAIN_CATEGORIES, type MainCategory } from '../types/erp';
import { getExpiryStatus } from './inventoryRules';

export type SystemImportField =
  | 'item_code'
  | 'barcode'
  | 'name_ar'
  | 'name_en'
  | 'main_category'
  | 'subcategory'
  | 'unit_of_measure'
  | 'manufacturer'
  | 'model_number'
  | 'min_stock_level'
  | 'max_stock_level'
  | 'reorder_level'
  | 'is_batch_tracked'
  | 'is_expiry_tracked'
  | 'is_serialized'
  | 'storage_requirements'
  | 'opening_quantity'
  | 'batch_number'
  | 'expiry_date'
  | 'serial_number'
  | 'storage_location_code';

export type ColumnMapping = Partial<Record<SystemImportField, string>>;

export interface ParsedExcelRow {
  rowIndex: number;
  raw: Record<string, unknown>;
}

export interface NormalizedImportRow {
  rowIndex: number;
  item_code: string;
  barcode: string;
  name_ar: string;
  name_en: string;
  main_category: MainCategory;
  subcategory: string;
  unit_of_measure: string;
  manufacturer: string;
  model_number: string;
  min_stock_level: number;
  max_stock_level: number;
  reorder_level: number;
  is_batch_tracked: boolean;
  is_expiry_tracked: boolean;
  is_serialized: boolean;
  storage_requirements: string;
  opening_quantity: number;
  batch_number: string;
  expiry_date: string | null;
  serial_number: string;
  storage_location_code: string;
  opening_balance_key: string;
  errors: string[];
  isDuplicateInFile: boolean;
  existsInDb: boolean;
}

const HEADER_ALIASES: Record<SystemImportField, string[]> = {
  item_code: ['item_code', 'code', 'sku', 'كود الصنف', 'الكود'],
  barcode: ['barcode', 'ean', 'upc', 'الباركود'],
  name_ar: ['name_ar', 'arabic_name', 'اسم الصنف', 'الاسم بالعربية', 'الاسم'],
  name_en: ['name_en', 'english_name', 'name', 'الاسم بالانجليزية'],
  main_category: ['main_category', 'category', 'التصنيف الرئيسي', 'التصنيف'],
  subcategory: ['subcategory', 'sub_category', 'التصنيف الفرعي'],
  unit_of_measure: ['unit_of_measure', 'unit', 'uom', 'الوحدة', 'وحدة القياس'],
  manufacturer: ['manufacturer', 'brand', 'الشركة المصنعة'],
  model_number: ['model_number', 'model', 'رقم الموديل'],
  min_stock_level: ['min_stock_level', 'min_level', 'minimum', 'الحد الأدنى'],
  max_stock_level: ['max_stock_level', 'max_level', 'maximum', 'الحد الأقصى'],
  reorder_level: ['reorder_level', 'reorder', 'حد إعادة الطلب'],
  is_batch_tracked: ['is_batch_tracked', 'batch_tracked', 'تتبع التشغيلة'],
  is_expiry_tracked: ['is_expiry_tracked', 'expiry_tracked', 'تتبع الصلاحية'],
  is_serialized: ['is_serialized', 'serialized', 'تتبع السيريال'],
  storage_requirements: ['storage_requirements', 'storage', 'شروط التخزين'],
  opening_quantity: ['opening_quantity', 'opening_balance', 'quantity', 'qty', 'الرصيد الافتتاحي', 'الكمية'],
  batch_number: ['batch_number', 'batch', 'lot', 'رقم التشغيلة'],
  expiry_date: ['expiry_date', 'expiry', 'exp_date', 'تاريخ الصلاحية'],
  serial_number: ['serial_number', 'serial', 'الرقم التسلسلي'],
  storage_location_code: ['storage_location_code', 'location_code', 'location', 'موقع التخزين'],
};

export function autoDetectColumnMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const normalizedHeaders = headers.map((h) => ({
    original: h,
    norm: h.trim().toLowerCase().replace(/[\s-]+/g, '_'),
  }));

  (Object.keys(HEADER_ALIASES) as SystemImportField[]).forEach((field) => {
    const aliases = HEADER_ALIASES[field];
    const match = normalizedHeaders.find(
      (h) =>
        aliases.includes(h.norm) ||
        aliases.includes(h.original.trim().toLowerCase())
    );
    if (match) {
      mapping[field] = match.original;
    }
  });

  return mapping;
}

export function buildOpeningBalanceIdempotencyKey(params: {
  warehouseCode: string;
  itemCode: string;
  batchNumber?: string;
  serialNumber?: string;
  locationCode?: string;
}): string {
  const wh = params.warehouseCode.trim().toUpperCase();
  const item = params.itemCode.trim().toUpperCase();
  const batch = (params.batchNumber ?? '').trim().toUpperCase() || 'NOBATCH';
  const serial = (params.serialNumber ?? '').trim().toUpperCase() || 'NOSERIAL';
  const loc = (params.locationCode ?? '').trim().toUpperCase() || 'NOLOC';
  return `OPENING::${wh}::${item}::${loc}::${batch}::${serial}`;
}

function parseBool(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  const str = String(val ?? '').trim().toLowerCase();
  return ['true', 'yes', '1', 'y', 'نعم', 'صح'].includes(str);
}

function parseNumber(val: unknown, fallback: number = 0): { num: number; valid: boolean } {
  if (val === null || val === undefined || String(val).trim() === '') {
    return { num: fallback, valid: true };
  }
  const n = Number(val);
  if (Number.isNaN(n) || !Number.isFinite(n)) {
    return { num: fallback, valid: false };
  }
  return { num: n, valid: true };
}

function normalizeDateString(val: unknown): { iso: string | null; valid: boolean } {
  if (val === null || val === undefined || String(val).trim() === '') {
    return { iso: null, valid: true };
  }
  if (typeof val === 'number') {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      return { iso: `${parsed.y}-${m}-${d}`, valid: true };
    }
    return { iso: null, valid: false };
  }
  const str = String(val).trim();
  const match = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) {
    const iso = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
    const dt = new Date(iso + 'T00:00:00Z');
    return Number.isNaN(dt.getTime()) ? { iso: null, valid: false } : { iso, valid: true };
  }
  const dt = new Date(str);
  if (!Number.isNaN(dt.getTime())) {
    return { iso: dt.toISOString().slice(0, 10), valid: true };
  }
  return { iso: null, valid: false };
}

export function validateAndNormalizeImportRows(params: {
  rows: ParsedExcelRow[];
  mapping: ColumnMapping;
  existingItemCodes: Set<string>;
  warehouseCode: string;
  includeOpeningBalance: boolean;
  referenceDate?: Date;
}): NormalizedImportRow[] {
  const {
    rows,
    mapping,
    existingItemCodes,
    warehouseCode,
    includeOpeningBalance,
    referenceDate = new Date(),
  } = params;

  const seenCodes = new Set<string>();
  const getVal = (raw: Record<string, unknown>, field: SystemImportField): unknown => {
    const col = mapping[field];
    return col ? raw[col] : undefined;
  };

  return rows.map((r) => {
    const errors: string[] = [];
    const item_code = String(getVal(r.raw, 'item_code') ?? '').trim();
    const barcode = String(getVal(r.raw, 'barcode') ?? '').trim();
    const name_ar = String(getVal(r.raw, 'name_ar') ?? '').trim();
    const name_en = String(getVal(r.raw, 'name_en') ?? '').trim();
    const rawCat = String(getVal(r.raw, 'main_category') ?? '').trim();
    const subcategory = String(getVal(r.raw, 'subcategory') ?? '').trim();
    const unit_of_measure = String(getVal(r.raw, 'unit_of_measure') ?? '').trim();
    const manufacturer = String(getVal(r.raw, 'manufacturer') ?? '').trim();
    const model_number = String(getVal(r.raw, 'model_number') ?? '').trim();
    const storage_requirements = String(getVal(r.raw, 'storage_requirements') ?? '').trim();
    const batch_number = String(getVal(r.raw, 'batch_number') ?? '').trim();
    const serial_number = String(getVal(r.raw, 'serial_number') ?? '').trim();
    const storage_location_code = String(getVal(r.raw, 'storage_location_code') ?? '').trim();

    if (!item_code) errors.push('Missing Item Code');
    if (!name_ar && !name_en) errors.push('Missing Item Name (Arabic or English)');
    if (!unit_of_measure) errors.push('Missing Unit of Measure');

    const matchedCategory = MAIN_CATEGORIES.find(
      (c) => c.toLowerCase() === rawCat.toLowerCase()
    );
    if (!matchedCategory) {
      errors.push(`Invalid Main Category "${rawCat || '(empty)'}"`);
    }

    const minRes = parseNumber(getVal(r.raw, 'min_stock_level'), 0);
    const maxRes = parseNumber(getVal(r.raw, 'max_stock_level'), 0);
    const reorderRes = parseNumber(getVal(r.raw, 'reorder_level'), 0);
    const qtyRes = parseNumber(getVal(r.raw, 'opening_quantity'), 0);
    const expRes = normalizeDateString(getVal(r.raw, 'expiry_date'));

    if (!minRes.valid || minRes.num < 0) errors.push('Invalid Minimum Stock Level');
    if (!maxRes.valid || maxRes.num < 0) errors.push('Invalid Maximum Stock Level');
    if (!reorderRes.valid || reorderRes.num < 0) errors.push('Invalid Reorder Level');

    const is_batch_tracked = parseBool(getVal(r.raw, 'is_batch_tracked'));
    const is_expiry_tracked = parseBool(getVal(r.raw, 'is_expiry_tracked'));
    const is_serialized = parseBool(getVal(r.raw, 'is_serialized'));

    if (includeOpeningBalance) {
      if (!qtyRes.valid || qtyRes.num < 0) {
        errors.push('Invalid Opening Quantity (negative numbers prohibited)');
      }
      if (!expRes.valid) {
        errors.push('Invalid Expiry Date format');
      }
      if (qtyRes.num > 0) {
        if (is_batch_tracked && !batch_number) {
          errors.push('Batch Number required for batch-tracked item with opening balance');
        }
        if (is_expiry_tracked && !expRes.iso) {
          errors.push('Expiry Date required for expiry-tracked item with opening balance');
        }
        if (expRes.iso && getExpiryStatus(expRes.iso, referenceDate) === 'expired') {
          errors.push(`Expired batch (${expRes.iso}) cannot be imported as active opening balance`);
        }
        if (is_serialized && !serial_number) {
          errors.push('Serial Number required for serialized item');
        }
      }
    }

    const normalizedCode = item_code.toUpperCase();
    const isDuplicateInFile = Boolean(normalizedCode && seenCodes.has(normalizedCode));
    if (normalizedCode) {
      if (isDuplicateInFile) {
        errors.push(`Duplicate Item Code "${item_code}" in Excel file`);
      }
      seenCodes.add(normalizedCode);
    }

    const existsInDb = Boolean(normalizedCode && existingItemCodes.has(normalizedCode));

    return {
      rowIndex: r.rowIndex,
      item_code,
      barcode,
      name_ar: name_ar || name_en,
      name_en: name_en || name_ar,
      main_category: matchedCategory ?? 'Medical Supplies',
      subcategory,
      unit_of_measure,
      manufacturer,
      model_number,
      min_stock_level: minRes.num,
      max_stock_level: maxRes.num,
      reorder_level: reorderRes.num,
      is_batch_tracked,
      is_expiry_tracked,
      is_serialized,
      storage_requirements,
      opening_quantity: includeOpeningBalance ? qtyRes.num : 0,
      batch_number,
      expiry_date: expRes.iso,
      serial_number,
      storage_location_code,
      opening_balance_key: buildOpeningBalanceIdempotencyKey({
        warehouseCode,
        itemCode: item_code,
        batchNumber: batch_number,
        serialNumber: serial_number,
        locationCode: storage_location_code,
      }),
      errors,
      isDuplicateInFile,
      existsInDb,
    };
  });
}

export function parseSpreadsheetBuffer(buffer: ArrayBuffer): {
  headers: string[];
  rows: ParsedExcelRow[];
} {
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return { headers: [], rows: [] };
  const sheet = workbook.Sheets[firstSheetName];
  const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: true,
  });

  const headerSet = new Set<string>();
  jsonRows.forEach((row) => {
    Object.keys(row).forEach((k) => {
      if (!k.startsWith('__EMPTY')) headerSet.add(k);
    });
  });

  return {
    headers: Array.from(headerSet),
    rows: jsonRows.map((raw, idx) => ({
      rowIndex: idx + 2, // 1-based header row + 1
      raw,
    })),
  };
}

export function exportRowsToExcel(
  filename: string,
  sheetName: string,
  rows: Array<Record<string, string | number | boolean | null | undefined>>
): void {
  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  XLSX.writeFile(workbook, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}
