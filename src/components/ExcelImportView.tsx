import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ImportBatch,
  Item,
  StorageLocation,
  UserProfile,
  Warehouse,
} from '../types/erp';
import { UI_TEXT, type Language } from '../lib/i18n';
import {
  autoDetectColumnMapping,
  exportRowsToExcel,
  parseSpreadsheetBuffer,
  validateAndNormalizeImportRows,
  type ColumnMapping,
  type ParsedExcelRow,
  type SystemImportField,
} from '../lib/excelImport';
import { recordAuditLog } from '../lib/auditService';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { ConfirmDialog } from './ui/ConfirmDialog';

interface ExcelImportViewProps {
  lang: Language;
  supabase: SupabaseClient;
  userProfile: UserProfile;
  warehouses: Warehouse[];
  storageLocations: StorageLocation[];
  items: Item[];
  importBatches: ImportBatch[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
}

const FIELD_DEFINITIONS: Array<{
  field: SystemImportField;
  ar: string;
  en: string;
  required?: boolean;
}> = [
  { field: 'item_code', ar: 'كود الصنف', en: 'Item Code', required: true },
  { field: 'barcode', ar: 'الباركود', en: 'Barcode' },
  { field: 'name_ar', ar: 'الاسم بالعربية', en: 'Arabic Name', required: true },
  { field: 'name_en', ar: 'الاسم بالإنجليزية', en: 'English Name' },
  { field: 'main_category', ar: 'التصنيف الرئيسي', en: 'Main Category', required: true },
  { field: 'subcategory', ar: 'التصنيف الفرعي', en: 'Subcategory' },
  { field: 'unit_of_measure', ar: 'وحدة القياس', en: 'Unit of Measure', required: true },
  { field: 'manufacturer', ar: 'الشركة المصنعة', en: 'Manufacturer' },
  { field: 'model_number', ar: 'رقم الموديل', en: 'Model Number' },
  { field: 'min_stock_level', ar: 'الحد الأدنى', en: 'Min Stock Level' },
  { field: 'max_stock_level', ar: 'الحد الأقصى', en: 'Max Stock Level' },
  { field: 'reorder_level', ar: 'حد إعادة الطلب', en: 'Reorder Level' },
  { field: 'is_batch_tracked', ar: 'تتبع التشغيلة', en: 'Batch Tracked' },
  { field: 'is_expiry_tracked', ar: 'تتبع الصلاحية', en: 'Expiry Tracked' },
  { field: 'is_serialized', ar: 'تتبع السيريال', en: 'Serialized' },
  { field: 'storage_requirements', ar: 'شروط التخزين', en: 'Storage Requirements' },
  { field: 'opening_quantity', ar: 'الرصيد الافتتاحي', en: 'Opening Quantity' },
  { field: 'batch_number', ar: 'رقم التشغيلة', en: 'Batch Number' },
  { field: 'expiry_date', ar: 'تاريخ الصلاحية', en: 'Expiry Date' },
  { field: 'serial_number', ar: 'الرقم التسلسلي', en: 'Serial Number' },
  { field: 'storage_location_code', ar: 'كود موقع التخزين', en: 'Storage Location Code' },
];

export function ExcelImportView({
  lang,
  supabase,
  userProfile,
  warehouses,
  storageLocations,
  items,
  importBatches,
  onRefresh,
  onNotify,
}: ExcelImportViewProps) {
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];

  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<ParsedExcelRow[]>([]);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [includeOpeningBalance, setIncludeOpeningBalance] = useState(true);
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? '');
  const [step, setStep] = useState<'upload' | 'map' | 'preview'>('upload');
  const [committing, setCommitting] = useState(false);
  const [confirmCommitOpen, setConfirmCommitOpen] = useState(false);

  const selectedWarehouse = useMemo(
    () => warehouses.find((w) => w.id === warehouseId) ?? warehouses[0],
    [warehouses, warehouseId]
  );

  const existingCodesSet = useMemo(
    () => new Set(items.map((i) => i.item_code.toUpperCase())),
    [items]
  );

  const normalizedRows = useMemo(() => {
    if (rawRows.length === 0) return [];
    return validateAndNormalizeImportRows({
      rows: rawRows,
      mapping,
      existingItemCodes: existingCodesSet,
      warehouseCode: selectedWarehouse?.warehouse_code || 'WH-CENTRAL',
      includeOpeningBalance,
    });
  }, [rawRows, mapping, existingCodesSet, selectedWarehouse, includeOpeningBalance]);

  const validRows = useMemo(
    () => normalizedRows.filter((r) => r.errors.length === 0),
    [normalizedRows]
  );
  const invalidRows = useMemo(
    () => normalizedRows.filter((r) => r.errors.length > 0),
    [normalizedRows]
  );

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseSpreadsheetBuffer(buf);
      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        onNotify('error', isAr ? 'الملف فارغ أو لا يحتوي على صفوف صالحة' : 'Empty spreadsheet');
        return;
      }
      setFileName(file.name);
      setHeaders(parsed.headers);
      setRawRows(parsed.rows);
      setMapping(autoDetectColumnMapping(parsed.headers));
      setStep('map');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to parse Excel file');
    } finally {
      e.target.value = '';
    }
  };

  const downloadTemplate = () => {
    exportRowsToExcel('AAST_Inventory_Import_Template.xlsx', 'Template', [
      {
        item_code: 'MED-001',
        barcode: '6221234567890',
        name_ar: 'شاش طبي معقم',
        name_en: 'Sterile Gauze 10x10',
        main_category: 'Medical Consumables',
        subcategory: 'Dressings',
        unit_of_measure: 'Box',
        manufacturer: 'MedSupply',
        model_number: '',
        min_stock_level: 20,
        max_stock_level: 500,
        reorder_level: 50,
        is_batch_tracked: 'yes',
        is_expiry_tracked: 'yes',
        is_serialized: 'no',
        storage_requirements: 'Dry & Cool',
        opening_quantity: 100,
        batch_number: 'LOT-2026-01',
        expiry_date: '2028-06-30',
        serial_number: '',
        storage_location_code: '',
      },
    ]);
  };

  const downloadErrorsReport = () => {
    const rows = invalidRows.map((r) => ({
      Row: r.rowIndex,
      'Item Code': r.item_code,
      'Arabic Name': r.name_ar,
      'English Name': r.name_en,
      Errors: r.errors.join(' | '),
    }));
    exportRowsToExcel(`Import_Errors_${Date.now()}.xlsx`, 'Invalid Rows', rows);
  };

  const handleCommitImport = async () => {
    if (validRows.length === 0 || !selectedWarehouse) {
      onNotify('error', isAr ? 'لا توجد صفوف صالحة للاستيراد' : 'No valid rows to import');
      return;
    }

    setCommitting(true);
    let insertedItems = 0;
    let updatedItems = 0;
    let openingBalancesPosted = 0;
    let skippedDuplicates = 0;
    const commitErrors: Array<{ row: number; message: string }> = invalidRows.map((r) => ({
      row: r.rowIndex,
      message: r.errors.join('; '),
    }));

    try {
      const locationByCode = new Map(
        storageLocations
          .filter((l) => l.warehouse_id === selectedWarehouse.id)
          .map((l) => [l.location_code.toUpperCase(), l.id])
      );

      // First create an import batch header
      const { data: batchHeader, error: batchErr } = await supabase
        .from('import_batches')
        .insert({
          file_name: fileName,
          import_type: includeOpeningBalance ? 'items_and_opening_balances' : 'items',
          total_rows: normalizedRows.length,
          error_rows: invalidRows.length,
          status: 'completed',
          errors_summary: commitErrors,
          imported_by: userProfile.id,
        })
        .select()
        .single();

      if (batchErr) throw batchErr;

      for (const row of validRows) {
        try {
          const itemPayload = {
            item_code: row.item_code.toUpperCase(),
            barcode: row.barcode,
            name_ar: row.name_ar,
            name_en: row.name_en,
            main_category: row.main_category,
            subcategory: row.subcategory,
            unit_of_measure: row.unit_of_measure,
            manufacturer: row.manufacturer,
            model_number: row.model_number,
            min_stock_level: row.min_stock_level,
            max_stock_level: row.max_stock_level,
            reorder_level: row.reorder_level,
            is_batch_tracked: row.is_batch_tracked,
            is_expiry_tracked: row.is_expiry_tracked,
            is_serialized: row.is_serialized,
            storage_requirements: row.storage_requirements,
            status: 'active',
          };

          const existing = items.find(
            (i) => i.item_code.toUpperCase() === itemPayload.item_code
          );

          let itemId: string;
          if (existing) {
            const { error: updErr } = await supabase
              .from('items')
              .update(itemPayload)
              .eq('id', existing.id);
            if (updErr) throw updErr;
            itemId = existing.id;
            updatedItems += 1;
          } else {
            const { data: ins, error: insErr } = await supabase
              .from('items')
              .insert({ ...itemPayload, created_by: userProfile.id })
              .select()
              .single();
            if (insErr) throw insErr;
            itemId = ins.id;
            insertedItems += 1;
          }

          await supabase.from('item_units').upsert(
            {
              item_id: itemId,
              unit_name: row.unit_of_measure,
              conversion_factor: 1,
              barcode: row.barcode,
              is_default: true,
            },
            { onConflict: 'item_id,unit_name' }
          );

          if (includeOpeningBalance && row.opening_quantity > 0) {
            const locId = row.storage_location_code
              ? locationByCode.get(row.storage_location_code.toUpperCase()) ?? null
              : null;

            const { data: obRes, error: obErr } = await supabase.rpc('commit_opening_balance', {
              p_warehouse_id: selectedWarehouse.id,
              p_item_id: itemId,
              p_location_id: locId,
              p_batch_number: row.batch_number,
              p_expiry_date: row.expiry_date,
              p_serial_number: row.serial_number,
              p_quantity: row.opening_quantity,
              p_unit: row.unit_of_measure,
              p_idempotency_key: row.opening_balance_key,
              p_import_batch_id: batchHeader.id,
            });
            if (obErr) throw obErr;
            if (obRes?.skipped) {
              skippedDuplicates += 1;
            } else {
              openingBalancesPosted += 1;
            }
          }
        } catch (rowErr) {
          commitErrors.push({
            row: row.rowIndex,
            message: rowErr instanceof Error ? rowErr.message : 'Row commit failed',
          });
        }
      }

      await supabase
        .from('import_batches')
        .update({
          inserted_items: insertedItems,
          updated_items: updatedItems,
          opening_balances_posted: openingBalancesPosted,
          skipped_duplicates: skippedDuplicates,
          error_rows: commitErrors.length,
          errors_summary: commitErrors,
          status: commitErrors.length > 0 ? 'partial' : 'completed',
        })
        .eq('id', batchHeader.id);

      await recordAuditLog(supabase, userProfile, {
        action: 'EXCEL_IMPORT',
        documentType: 'import_batch',
        documentId: batchHeader.id,
        documentNumber: fileName,
        newValues: {
          insertedItems,
          updatedItems,
          openingBalancesPosted,
          skippedDuplicates,
          errors: commitErrors.length,
        },
        details: `Imported ${fileName}: ${insertedItems} new, ${updatedItems} updated, ${openingBalancesPosted} opening balances posted, ${skippedDuplicates} duplicates skipped`,
      });

      onNotify(
        'success',
        isAr
          ? `تم الاستيراد: ${insertedItems} صنف جديد، ${updatedItems} محدث، ${openingBalancesPosted} رصيد افتتاحي (${skippedDuplicates} مكرر تم تجاهله)`
          : `Import completed: ${insertedItems} inserted, ${updatedItems} updated, ${openingBalancesPosted} opening balances (${skippedDuplicates} duplicate skipped)`
      );
      setConfirmCommitOpen(false);
      setStep('upload');
      setRawRows([]);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Import failed');
    } finally {
      setCommitting(false);
    }
  };

  const steps: Array<{ id: 'upload' | 'map' | 'preview'; num: string; ar: string; en: string }> = [
    { id: 'upload', num: '1', ar: 'رفع الملف والنموذج', en: 'Upload & Template' },
    { id: 'map', num: '2', ar: 'ربط الأعمدة', en: 'Map Columns' },
    { id: 'preview', num: '3', ar: 'التحقق والاعتماد', en: 'Validate & Commit' },
  ];
  const stepOrder: Record<'upload' | 'map' | 'preview', number> = {
    upload: 0,
    map: 1,
    preview: 2,
  };

  const historyColumns: DataTableColumn<ImportBatch>[] = useMemo(
    () => [
      {
        key: 'file_name',
        header: isAr ? 'اسم الملف' : 'File Name',
        sortable: true,
        sortValue: (b) => b.file_name,
        exportValue: (b) => b.file_name,
        render: (b) => <span className="font-semibold text-slate-900">{b.file_name}</span>,
      },
      {
        key: 'created_at',
        header: isAr ? 'التاريخ' : 'Date',
        sortable: true,
        sortValue: (b) => b.created_at,
        exportValue: (b) => b.created_at.slice(0, 16).replace('T', ' '),
        render: (b) => (
          <span className="font-mono-tabular text-xs text-slate-600">
            {b.created_at.slice(0, 16).replace('T', ' ')}
          </span>
        ),
      },
      {
        key: 'inserted',
        header: isAr ? 'جديد' : 'Inserted',
        align: 'end',
        sortable: true,
        sortValue: (b) => b.inserted_items,
        exportValue: (b) => b.inserted_items,
        render: (b) => <span className="font-mono-tabular">{b.inserted_items}</span>,
      },
      {
        key: 'updated',
        header: isAr ? 'محدث' : 'Updated',
        align: 'end',
        sortable: true,
        sortValue: (b) => b.updated_items,
        exportValue: (b) => b.updated_items,
        render: (b) => <span className="font-mono-tabular">{b.updated_items}</span>,
      },
      {
        key: 'opening',
        header: isAr ? 'أرصدة افتتاحية' : 'Opening Bal.',
        align: 'end',
        sortable: true,
        sortValue: (b) => b.opening_balances_posted,
        exportValue: (b) => b.opening_balances_posted,
        render: (b) => (
          <span className="font-mono-tabular font-semibold text-teal-700">
            {b.opening_balances_posted}
          </span>
        ),
      },
      {
        key: 'skipped',
        header: isAr ? 'تكرار متجاهل' : 'Skipped Dup.',
        align: 'end',
        sortable: true,
        sortValue: (b) => b.skipped_duplicates,
        exportValue: (b) => b.skipped_duplicates,
        render: (b) => (
          <span className="font-mono-tabular text-amber-700">{b.skipped_duplicates}</span>
        ),
      },
      {
        key: 'errors',
        header: isAr ? 'أخطاء' : 'Errors',
        align: 'end',
        sortable: true,
        sortValue: (b) => b.error_rows,
        exportValue: (b) => b.error_rows,
        render: (b) => <span className="font-mono-tabular text-red-700">{b.error_rows}</span>,
      },
      {
        key: 'status',
        header: t.status,
        sortable: true,
        sortValue: (b) => b.status,
        exportValue: (b) => b.status,
        render: (b) => (
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-semibold ${
              b.status === 'partial'
                ? 'bg-amber-50 text-amber-800 border-amber-200'
                : 'bg-teal-50 text-teal-800 border-teal-200'
            }`}
          >
            {b.status === 'partial' ? (
              <AlertTriangle className="w-3.5 h-3.5" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            <span>
              {b.status === 'partial'
                ? isAr
                  ? 'مكتمل بأخطاء'
                  : 'Partial'
                : isAr
                ? 'مكتمل'
                : 'Completed'}
            </span>
          </span>
        ),
      },
    ],
    [isAr, t]
  );

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {isAr
                ? 'استيراد الأصناف والأرصدة الافتتاحية من Excel'
                : 'Excel Import for Items & Opening Balances'}
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {isAr
                ? 'يدعم ربط الأعمدة، كشف التكرار والأخطاء، ومنع إضافة الأرصدة الافتتاحية مرتين عند إعادة الاستيراد.'
                : 'Supports column mapping, duplicate & validation checks, and idempotent opening balances.'}
            </p>
          </div>
          <button
            type="button"
            onClick={downloadTemplate}
            className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-[#0F3D5E]" />
            <span>{isAr ? 'تحميل نموذج Excel قياسي' : 'Download Sample Template'}</span>
          </button>
        </div>

        {/* 3-Stage Stepper */}
        <ol className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {steps.map((st, idx) => {
            const currentIdx = stepOrder[step];
            const isDone = idx < currentIdx;
            const isActive = idx === currentIdx;
            return (
              <li
                key={st.id}
                className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border text-xs font-semibold ${
                  isActive
                    ? 'border-[#0F3D5E] bg-[#EFF6FF] text-[#0F3D5E]'
                    : isDone
                    ? 'border-teal-200 bg-teal-50 text-teal-800'
                    : 'border-slate-200 bg-slate-50 text-slate-500'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-mono-tabular font-bold shrink-0 ${
                    isActive
                      ? 'bg-[#0F3D5E] text-white'
                      : isDone
                      ? 'bg-teal-600 text-white'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {st.num}
                </span>
                <span className="truncate">{st[lang]}</span>
              </li>
            );
          })}
        </ol>

        {step === 'upload' && (
          <div className="border-2 border-dashed border-slate-300 rounded-xl p-10 text-center space-y-4 bg-slate-50/40">
            <div className="w-12 h-12 rounded-xl bg-teal-50 border border-teal-200 text-[#0D9488] flex items-center justify-center mx-auto">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900">
                {isAr ? 'اختر ملف Excel (.xlsx / .xls / .csv)' : 'Select an Excel or CSV file'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {isAr
                  ? 'سيتم قراءة الأعمدة تلقائيًا ومطابقتها مع حقول النظام قبل الحفظ'
                  : 'Columns will be parsed and mapped before validation and database commit'}
              </p>
            </div>
            <label className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-sm font-semibold hover:bg-[#0B2D46] cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>{isAr ? 'رفع ملف Excel' : 'Upload Excel File'}</span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFileSelect}
                className="hidden"
              />
            </label>
          </div>
        )}

        {step === 'map' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3.5 rounded-lg border border-slate-200">
              <span className="text-xs font-semibold text-slate-800 font-mono-tabular">
                {isAr
                  ? `الملف: ${fileName} (${rawRows.length} صف)`
                  : `File: ${fileName} (${rawRows.length} rows)`}
              </span>
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeOpeningBalance}
                    onChange={(e) => setIncludeOpeningBalance(e.target.checked)}
                    className="rounded border-slate-300 text-[#0F3D5E]"
                  />
                  <span>{isAr ? 'استيراد الأرصدة الافتتاحية أيضًا' : 'Import Opening Balances'}</span>
                </label>

                <select
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  className="px-3 py-1.5 min-h-[38px] text-xs rounded-lg border border-slate-300 bg-white"
                  aria-label={isAr ? 'المخزن' : 'Warehouse'}
                >
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {isAr ? w.name_ar : w.name_en}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {FIELD_DEFINITIONS.map((fd) => (
                <div key={fd.field} className="p-3 rounded-lg border border-slate-200 bg-white">
                  <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                    {fd[lang]} {fd.required && <span className="text-red-600">*</span>}
                  </label>
                  <select
                    value={mapping[fd.field] ?? ''}
                    onChange={(e) =>
                      setMapping((prev) => ({
                        ...prev,
                        [fd.field]: e.target.value || undefined,
                      }))
                    }
                    className="w-full px-2.5 py-1.5 min-h-[36px] text-xs rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">{isAr ? '-- غير مربوط --' : '-- Not Mapped --'}</option>
                    {headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setStep('upload')}
                className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
              >
                {isAr ? 'تغيير الملف' : 'Change File'}
              </button>
              <button
                type="button"
                onClick={() => setStep('preview')}
                className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg bg-[#0F3D5E] text-white hover:bg-[#0B2D46]"
              >
                {isAr ? 'معاينة وفحص البيانات' : 'Preview & Validate'}
              </button>
            </div>
          </div>
        )}

        {step === 'preview' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                <p className="text-xs text-slate-500">{isAr ? 'إجمالي الصفوف' : 'Total Rows'}</p>
                <p className="text-lg font-bold font-mono-tabular text-slate-900 mt-0.5">
                  {normalizedRows.length}
                </p>
              </div>
              <div className="p-3.5 rounded-lg border border-teal-200 bg-teal-50">
                <p className="text-xs text-teal-800 font-semibold">
                  {isAr ? 'صفوف صالحة للاستيراد' : 'Valid Rows'}
                </p>
                <p className="text-lg font-bold font-mono-tabular text-teal-900 mt-0.5">
                  {validRows.length}
                </p>
              </div>
              <div className="p-3.5 rounded-lg border border-red-200 bg-red-50 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs text-red-700 font-semibold">
                    {isAr ? 'صفوف غير صالحة / أخطاء' : 'Invalid Rows'}
                  </p>
                  <p className="text-lg font-bold font-mono-tabular text-red-900 mt-0.5">
                    {invalidRows.length}
                  </p>
                </div>
                {invalidRows.length > 0 && (
                  <button
                    type="button"
                    onClick={downloadErrorsReport}
                    className="px-3 py-1.5 min-h-[36px] rounded-lg bg-white border border-red-300 text-xs font-semibold text-red-800 hover:bg-red-50"
                  >
                    {isAr ? 'تقرير الأخطاء' : 'Errors Report'}
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-96">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                  <tr>
                    <th className="px-3 py-2.5 text-start font-semibold">#</th>
                    <th className="px-3 py-2.5 text-start font-semibold">{isAr ? 'الكود' : 'Code'}</th>
                    <th className="px-3 py-2.5 text-start font-semibold">{isAr ? 'الاسم' : 'Name'}</th>
                    <th className="px-3 py-2.5 text-start font-semibold">{isAr ? 'التصنيف' : 'Category'}</th>
                    <th className="px-3 py-2.5 text-end font-semibold">{isAr ? 'الرصيد الافتتاحي' : 'Opening Qty'}</th>
                    <th className="px-3 py-2.5 text-start font-semibold">{isAr ? 'الحالة والملاحظات' : 'Validation Status'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {normalizedRows.slice(0, 100).map((r) => (
                    <tr key={r.rowIndex} className={r.errors.length > 0 ? 'bg-red-50/50' : ''}>
                      <td className="px-3 py-2 font-mono-tabular">{r.rowIndex}</td>
                      <td className="px-3 py-2 font-mono-tabular font-semibold">{r.item_code}</td>
                      <td className="px-3 py-2">{isAr ? r.name_ar : r.name_en}</td>
                      <td className="px-3 py-2">{r.main_category}</td>
                      <td className="px-3 py-2 text-end font-mono-tabular">{r.opening_quantity}</td>
                      <td className="px-3 py-2">
                        {r.errors.length > 0 ? (
                          <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>{r.errors.join(' · ')}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-teal-700 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {r.existsInDb
                                ? isAr
                                  ? 'تحديث صنف موجود'
                                  : 'Update Existing Item'
                                : isAr
                                ? 'صنف جديد جاهز'
                                : 'New Item Ready'}
                            </span>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setStep('map')}
                className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
              >
                {isAr ? 'تعديل ربط الأعمدة' : 'Back to Mapping'}
              </button>
              <button
                type="button"
                disabled={committing || validRows.length === 0}
                onClick={() => setConfirmCommitOpen(true)}
                className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg bg-[#0D9488] text-white hover:bg-[#0F766E] disabled:opacity-60"
              >
                {committing
                  ? isAr
                    ? 'جاري اعتماد الاستيراد...'
                    : 'Committing Import...'
                  : isAr
                  ? `اعتماد واستيراد (${validRows.length} صف صالح)`
                  : `Approve & Commit (${validRows.length} valid)`}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Import History */}
      <div className="space-y-2.5">
        <h3 className="text-sm font-bold text-slate-900">
          {isAr ? 'سجل عمليات الاستيراد السابقة' : 'Import History Log'}
        </h3>
        <DataTable
          tableId="import_batches"
          lang={lang}
          rows={importBatches}
          columns={historyColumns}
          getRowId={(b) => b.id}
          defaultSortKey="created_at"
          defaultSortDir="desc"
          initialPageSize={10}
          enablePrint={false}
          emptyTitle={isAr ? 'لا توجد عمليات استيراد سابقة' : 'No previous imports'}
        />
      </div>

      <ConfirmDialog
        open={confirmCommitOpen}
        lang={lang}
        variant="primary"
        title={isAr ? 'تأكيد استيراد البيانات' : 'Confirm Excel Import'}
        message={
          isAr
            ? `سيتم استيراد ${validRows.length} صف صالح من الملف "${fileName}"${
                includeOpeningBalance ? ' مع ترحيل الأرصدة الافتتاحية المحددة' : ''
              }. هل تريد المتابعة؟`
            : `Import ${validRows.length} valid rows from "${fileName}"${
                includeOpeningBalance ? ' and post opening balances' : ''
              }. Proceed?`
        }
        confirmLabel={isAr ? 'تأكيد واستيراد' : 'Confirm Import'}
        busy={committing}
        onCancel={() => setConfirmCommitOpen(false)}
        onConfirm={handleCommitImport}
      />
    </div>
  );
}
