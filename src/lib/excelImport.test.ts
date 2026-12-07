import test from 'node:test';
import assert from 'node:assert/strict';
import {
  autoDetectColumnMapping,
  buildOpeningBalanceIdempotencyKey,
  validateAndNormalizeImportRows,
} from './excelImport';

test('autoDetectColumnMapping maps Arabic and English spreadsheet headers', () => {
  const mapping = autoDetectColumnMapping([
    'كود الصنف',
    'الاسم بالعربية',
    'English Name',
    'Main Category',
    'الوحدة',
    'الرصيد الافتتاحي',
    'رقم التشغيلة',
    'تاريخ الصلاحية',
  ]);
  assert.equal(mapping.item_code, 'كود الصنف');
  assert.equal(mapping.name_ar, 'الاسم بالعربية');
  assert.equal(mapping.name_en, 'English Name');
  assert.equal(mapping.main_category, 'Main Category');
  assert.equal(mapping.unit_of_measure, 'الوحدة');
  assert.equal(mapping.opening_quantity, 'الرصيد الافتتاحي');
  assert.equal(mapping.batch_number, 'رقم التشغيلة');
  assert.equal(mapping.expiry_date, 'تاريخ الصلاحية');
});

test('validateAndNormalizeImportRows catches duplicates, negative balances, and expired batches', () => {
  const mapping = autoDetectColumnMapping([
    'item_code',
    'name_ar',
    'name_en',
    'main_category',
    'unit_of_measure',
    'is_batch_tracked',
    'is_expiry_tracked',
    'opening_quantity',
    'batch_number',
    'expiry_date',
  ]);

  const rows = validateAndNormalizeImportRows({
    rows: [
      {
        rowIndex: 2,
        raw: {
          item_code: 'MED-100',
          name_ar: 'سرنجة 5 سم',
          name_en: 'Syringe 5ml',
          main_category: 'Medical Consumables',
          unit_of_measure: 'Box',
          is_batch_tracked: 'yes',
          is_expiry_tracked: 'yes',
          opening_quantity: 50,
          batch_number: 'LOT-A',
          expiry_date: '2027-12-31',
        },
      },
      {
        rowIndex: 3,
        raw: {
          item_code: 'MED-100', // duplicate in file
          name_ar: 'سرنجة مكررة',
          name_en: 'Duplicate Syringe',
          main_category: 'Medical Consumables',
          unit_of_measure: 'Box',
          is_batch_tracked: 'no',
          is_expiry_tracked: 'no',
          opening_quantity: -5, // negative qty
          batch_number: '',
          expiry_date: '',
        },
      },
      {
        rowIndex: 4,
        raw: {
          item_code: 'MED-200',
          name_ar: 'محلول ملح',
          name_en: 'Saline',
          main_category: 'Medical Supplies',
          unit_of_measure: 'Bottle',
          is_batch_tracked: 'true',
          is_expiry_tracked: 'true',
          opening_quantity: 20,
          batch_number: 'LOT-EXP',
          expiry_date: '2025-01-01', // expired
        },
      },
    ],
    mapping,
    existingItemCodes: new Set(['MED-999']),
    warehouseCode: 'WH-CENTRAL',
    includeOpeningBalance: true,
    referenceDate: new Date('2026-06-01T00:00:00Z'),
  });

  assert.equal(rows[0].errors.length, 0);
  assert.equal(rows[1].isDuplicateInFile, true);
  assert.ok(rows[1].errors.some((e) => e.includes('Duplicate')));
  assert.ok(rows[1].errors.some((e) => e.includes('Invalid Opening Quantity')));
  assert.ok(rows[2].errors.some((e) => e.includes('Expired batch')));
});

test('buildOpeningBalanceIdempotencyKey generates deterministic keys preventing double import', () => {
  const key1 = buildOpeningBalanceIdempotencyKey({
    warehouseCode: 'wh-central',
    itemCode: 'med-100',
    batchNumber: 'lot-1',
    locationCode: 'z1-r1',
  });
  const key2 = buildOpeningBalanceIdempotencyKey({
    warehouseCode: 'WH-CENTRAL',
    itemCode: 'MED-100',
    batchNumber: 'LOT-1',
    locationCode: 'Z1-R1',
  });
  assert.equal(key1, key2);
});
