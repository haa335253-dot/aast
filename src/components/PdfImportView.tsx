import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  FileUp,
  History,
  Layers,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  Item,
  ItemCategoryRecord,
  PdfImportBatch,
  PdfImportRowRecord,
  Supplier,
  UserProfile,
  Warehouse,
} from '../types/erp';
import { CATEGORY_LABELS, getCategoryLabel, type Language } from '../lib/i18n';
import { MAIN_CATEGORIES } from '../types/erp';
import { exportRowsToExcel } from '../lib/excelImport';
import { extractSupabaseErrorDetails, formatSupabaseError } from '../lib/supabaseError';
import { reshapeArabicForPdf } from '../lib/printDocumentLogic';
import {
  analyzePdfDocument,
  inspectPdfFile,
  type PdfAnalysisProgress,
  type PdfInspectionResult,
  type PdfOcrMode,
  type PdfPagePreview,
} from '../lib/pdfExtractor';
import {
  chunkArray,
  detectDuplicatePdfImport,
  evaluatePdfImportSummary,
  extractRowsFromPdfPages,
  matchPdfRowsAgainstCatalog,
  normalizePdfDate,
  parsePdfQuantity,
  type PdfReviewRow,
} from '../lib/pdfImportLogic';
import { Modal } from './ui/Modal';

interface PdfImportViewProps {
  lang: Language;
  supabase: SupabaseClient;
  userProfile: UserProfile;
  warehouses: Warehouse[];
  suppliers: Supplier[];
  items: Item[];
  itemCategories: ItemCategoryRecord[];
  pdfImportBatches: PdfImportBatch[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
}

type ReviewFilter =
  | 'all'
  | 'new_item'
  | 'matched_existing'
  | 'ambiguous'
  | 'needs_review'
  | 'errors'
  | 'duplicates'
  | 'excluded';

interface ExecutionResultReport {
  importNumber: string;
  fileName: string;
  importMode: 'opening_balance' | 'receiving';
  status: 'completed' | 'failed';
  linkedReceiptNumber?: string;
  errorMessage?: string;
  rows: Array<{
    rowIndex: number;
    pdfPage: number;
    itemCode: string;
    name: string;
    category: string;
    unit: string;
    quantity: number;
    outcome: 'created_and_stocked' | 'linked_and_stocked' | 'excluded' | 'failed';
    movementNumber: string;
    errorReason: string;
  }>;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + CHUNK)));
  }
  return btoa(parts.join(''));
}

export function PdfImportView({
  lang,
  supabase,
  userProfile,
  warehouses,
  suppliers,
  items,
  itemCategories,
  pdfImportBatches,
  onRefresh,
  onNotify,
}: PdfImportViewProps) {
  const isAr = lang === 'ar';
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortCtrlRef = useRef<AbortController | null>(null);

  const [activeTab, setActiveTab] = useState<'wizard' | 'history'>('wizard');
  const [stage, setStage] = useState<'upload' | 'review' | 'final_confirm' | 'results'>('upload');

  // Upload & Analysis State
  const [dragOver, setDragOver] = useState(false);
  const [pdfMeta, setPdfMeta] = useState<PdfInspectionResult | null>(null);
  const [ocrMode, setOcrMode] = useState<PdfOcrMode>('auto');
  const [importMode, setImportMode] = useState<'opening_balance' | 'receiving'>('opening_balance');
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? '');
  const [supplierId, setSupplierId] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const [documentDate, setDocumentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [importNotes, setImportNotes] = useState('');

  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState<PdfAnalysisProgress | null>(null);
  const [pages, setPages] = useState<PdfPagePreview[]>([]);
  const [extractionMethod, setExtractionMethod] = useState<'text' | 'ocr' | 'mixed'>('text');
  const [previewPageNum, setPreviewPageNum] = useState<number>(1);
  const [pagePreviewModalOpen, setPagePreviewModalOpen] = useState(false);

  // Extracted & Reviewed Rows
  const [rows, setRows] = useState<PdfReviewRow[]>([]);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<number>>(new Set());
  const [reviewSearch, setReviewSearch] = useState('');
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('all');
  const [pageFilter, setPageFilter] = useState<number | 'all'>('all');
  const [bulkCategory, setBulkCategory] = useState('');
  const [bulkUnit, setBulkUnit] = useState('');

  // Custom Category Mapping State
  const [customCategoryDrafts, setCustomCategoryDrafts] = useState<
    Record<string, { action: 'map' | 'new'; targetCategory: string; nameAr: string; nameEn: string }>
  >({});
  const [creatingCategory, setCreatingCategory] = useState<string | null>(null);

  // Duplicate Warning Acknowledgement & Commit State
  const [ackDuplicateWarning, setAckDuplicateWarning] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitProgressText, setCommitProgressText] = useState('');
  const [executionResult, setExecutionResult] = useState<ExecutionResultReport | null>(null);

  // Import History Details State
  const [historySearch, setHistorySearch] = useState('');
  const [historyDetailBatch, setHistoryDetailBatch] = useState<PdfImportBatch | null>(null);
  const [historyDetailRows, setHistoryDetailRows] = useState<PdfImportRowRecord[]>([]);
  const [historyRowsLoading, setHistoryRowsLoading] = useState(false);

  // All available categories (system + confirmed custom categories from DB)
  const allCategories = useMemo(() => {
    const map = new Map<string, { name: string; label: string; isSystem: boolean }>();
    for (const c of MAIN_CATEGORIES) {
      map.set(c, { name: c, label: CATEGORY_LABELS[c]?.[lang] ?? c, isSystem: true });
    }
    for (const c of itemCategories) {
      if (!map.has(c.name)) {
        map.set(c.name, {
          name: c.name,
          label: (isAr ? c.name_ar : c.name_en) || c.name,
          isSystem: c.is_system,
        });
      }
    }
    return Array.from(map.values());
  }, [itemCategories, isAr, lang]);

  const itemsById = useMemo(() => {
    const m = new Map<string, Item>();
    for (const it of items) m.set(it.id, it);
    return m;
  }, [items]);

  // Duplicate file check (based on SHA-256 hash of selected PDF)
  const duplicateWarning = useMemo(() => {
    if (!pdfMeta?.fileHash) return { isDuplicateFile: false, matchingBatches: [] as PdfImportBatch[] };
    return detectDuplicatePdfImport({
      fileHash: pdfMeta.fileHash,
      previousBatches: pdfImportBatches,
    });
  }, [pdfMeta?.fileHash, pdfImportBatches]);

  // Re-run matching cleanly whenever catalog items, custom categories, or importMode change
  const evaluatedRows = useMemo(() => {
    if (rows.length === 0) return [];
    return matchPdfRowsAgainstCatalog({
      rows,
      catalogItems: items,
      customCategories: itemCategories,
      importMode,
    });
  }, [rows, items, itemCategories, importMode]);

  const summary = useMemo(() => evaluatePdfImportSummary(evaluatedRows), [evaluatedRows]);

  const filteredRows = useMemo(() => {
    const q = reviewSearch.trim().toLowerCase();
    return evaluatedRows.filter((r) => {
      if (pageFilter !== 'all' && r.pdfPage !== pageFilter) return false;
      switch (reviewFilter) {
        case 'new_item':
          if (r.excluded || r.match_status !== 'new_item') return false;
          break;
        case 'matched_existing':
          if (r.excluded || r.match_status !== 'matched_existing') return false;
          break;
        case 'ambiguous':
          if (r.excluded || r.match_status !== 'ambiguous') return false;
          break;
        case 'needs_review':
          if (r.excluded || !r.needs_review) return false;
          break;
        case 'errors':
          if (r.excluded || r.errors.length === 0) return false;
          break;
        case 'duplicates':
          if (r.excluded || !r.isDuplicateInFile) return false;
          break;
        case 'excluded':
          if (!r.excluded && r.match_status !== 'excluded') return false;
          break;
      }
      if (!q) return true;
      return (
        r.item_code.toLowerCase().includes(q) ||
        r.barcode.toLowerCase().includes(q) ||
        r.name_ar.toLowerCase().includes(q) ||
        r.name_en.toLowerCase().includes(q) ||
        r.mapped_category.toLowerCase().includes(q) ||
        r.raw_category.toLowerCase().includes(q) ||
        r.batch_number.toLowerCase().includes(q)
      );
    });
  }, [evaluatedRows, pageFilter, reviewFilter, reviewSearch]);

  const selectedPageObj = useMemo(
    () => pages.find((p) => p.pageNumber === previewPageNum) ?? pages[0] ?? null,
    [pages, previewPageNum]
  );

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return pdfImportBatches;
    return pdfImportBatches.filter(
      (b) =>
        b.import_number.toLowerCase().includes(q) ||
        b.file_name.toLowerCase().includes(q) ||
        (b.imported_by_name || '').toLowerCase().includes(q)
    );
  }, [pdfImportBatches, historySearch]);

  const handleSelectedFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      onNotify('error', isAr ? 'يرجى اختيار ملف PDF صالح' : 'Please select a valid PDF file');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      onNotify('error', isAr ? 'الحد الأقصى لحجم ملف PDF هو 25 ميجابايت' : 'Maximum PDF size is 25 MB');
      return;
    }

    try {
      const meta = await inspectPdfFile(file);
      setPdfMeta(meta);
      setPages([]);
      setRows([]);
      setSelectedRowIds(new Set());
      setAckDuplicateWarning(false);
      setExecutionResult(null);
      setStage('upload');
      setPreviewPageNum(1);
    } catch (err) {
      onNotify(
        'error',
        isAr
          ? `تعذر قراءة ملف PDF: ${err instanceof Error ? err.message : 'ملف تالف'}`
          : `Failed to inspect PDF: ${err instanceof Error ? err.message : 'Invalid file'}`
      );
    }
  };

  const handleStartAnalysis = async () => {
    if (!pdfMeta) return;
    const ctrl = new AbortController();
    abortCtrlRef.current = ctrl;
    setAnalyzing(true);
    setProgress({
      phase: 'loading',
      currentPage: 0,
      totalPages: pdfMeta.pageCount,
      percent: 3,
      messageAr: 'جاري بدء تحليل ملف PDF...',
      messageEn: 'Starting PDF analysis...',
    });

    try {
      const output = await analyzePdfDocument({
        buffer: pdfMeta.buffer,
        ocrMode,
        signal: ctrl.signal,
        onProgress: setProgress,
      });

      setPages(output.pages);
      setExtractionMethod(output.extractionMethod);
      setPreviewPageNum(1);

      if (output.ocrWarnings.length > 0) {
        onNotify('warning', output.ocrWarnings[0]);
      }

      const parsedRows = extractRowsFromPdfPages(output.pages, itemCategories);
      const matched = matchPdfRowsAgainstCatalog({
        rows: parsedRows,
        catalogItems: items,
        customCategories: itemCategories,
        importMode,
      });
      setRows(matched);
      setSelectedRowIds(new Set());
      setStage('review');

      if (matched.length === 0) {
        onNotify(
          'warning',
          isAr
            ? 'تم تحليل جميع الصفحات لكن لم يتم التعرف على جداول أصناف واضحة. يمكنك المعاينة أو إضافة الصفوف يدويًا أو تجربة وضع OCR.'
            : 'All pages analyzed, but no structured item rows were detected. You can preview pages, try OCR mode, or add rows manually.'
        );
      } else {
        onNotify(
          'success',
          isAr
            ? `تم استخراج ${matched.length} صف من ${output.pages.length} صفحة للمراجعة`
            : `Extracted ${matched.length} rows from ${output.pages.length} pages for review`
        );
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        onNotify('warning', isAr ? 'تم إلغاء تحليل ملف PDF' : 'PDF analysis cancelled');
      } else {
        onNotify(
          'error',
          isAr
            ? `فشل تحليل PDF: ${err instanceof Error ? err.message : 'خطأ غير متوقع'}`
            : `PDF analysis failed: ${err instanceof Error ? err.message : 'Unexpected error'}`
        );
      }
    } finally {
      abortCtrlRef.current = null;
      setAnalyzing(false);
    }
  };

  const handleCancelAnalysis = () => {
    abortCtrlRef.current?.abort();
  };

  const updateRowField = (rowIndex: number, updater: (prev: PdfReviewRow) => PdfReviewRow) => {
    setRows((prev) => prev.map((r) => (r.rowIndex === rowIndex ? updater(r) : r)));
  };

  const handleDeleteRow = (rowIndex: number) => {
    setRows((prev) => prev.filter((r) => r.rowIndex !== rowIndex));
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      next.delete(rowIndex);
      return next;
    });
  };

  const handleAddManualRow = () => {
    const nextIdx = rows.reduce((max, r) => Math.max(max, r.rowIndex), 0) + 1;
    const newRow: PdfReviewRow = {
      rowIndex: nextIdx,
      pdfPage: previewPageNum || 1,
      rawText: 'Manual Entry',
      item_code: '',
      barcode: '',
      name_ar: '',
      name_en: '',
      raw_category: '',
      mapped_category: '',
      categoryStatus: 'missing',
      subcategory: '',
      unit_of_measure: '',
      quantity: 0,
      quantityInput: '0',
      batch_number: '',
      expiry_date: null,
      extra_data: {},
      ocr_confidence: null,
      extractionMethod: 'text',
      match_status: 'new_item',
      matched_item_id: null,
      matched_by: 'none',
      suggestedItemIds: [],
      excluded: false,
      isDuplicateInFile: false,
      needs_review: true,
      reviewReasons: ['إدخال يدوي / Manual entry'],
      errors: [],
    };
    setRows((prev) => [newRow, ...prev]);
  };

  const handleToggleSelectRow = (rowIndex: number) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowIndex)) next.delete(rowIndex);
      else next.add(rowIndex);
      return next;
    });
  };

  const handleToggleSelectAllVisible = () => {
    const visibleIndices = filteredRows.map((r) => r.rowIndex);
    const allSelected = visibleIndices.length > 0 && visibleIndices.every((id) => selectedRowIds.has(id));
    if (allSelected) {
      setSelectedRowIds((prev) => {
        const next = new Set(prev);
        visibleIndices.forEach((id) => next.delete(id));
        return next;
      });
    } else {
      setSelectedRowIds((prev) => {
        const next = new Set(prev);
        visibleIndices.forEach((id) => next.add(id));
        return next;
      });
    }
  };

  const handleBulkExclude = (exclude: boolean) => {
    if (selectedRowIds.size === 0) return;
    setRows((prev) =>
      prev.map((r) => (selectedRowIds.has(r.rowIndex) ? { ...r, excluded: exclude } : r))
    );
    setSelectedRowIds(new Set());
  };

  const handleBulkApplyCategory = () => {
    if (!bulkCategory || selectedRowIds.size === 0) return;
    setRows((prev) =>
      prev.map((r) =>
        selectedRowIds.has(r.rowIndex)
          ? { ...r, mapped_category: bulkCategory, categoryStatus: 'matched' }
          : r
      )
    );
    setBulkCategory('');
  };

  const handleBulkApplyUnit = () => {
    if (!bulkUnit.trim() || selectedRowIds.size === 0) return;
    const clean = bulkUnit.trim();
    setRows((prev) =>
      prev.map((r) => (selectedRowIds.has(r.rowIndex) ? { ...r, unit_of_measure: clean } : r))
    );
    setBulkUnit('');
  };

  const handleMapRawCategoryToExisting = (rawCat: string, targetCat: string) => {
    if (!targetCat) return;
    setRows((prev) =>
      prev.map((r) =>
        r.raw_category.trim() === rawCat
          ? { ...r, mapped_category: targetCat, categoryStatus: 'matched' }
          : r
      )
    );
  };

  const handleConfirmCreateCustomCategory = async (rawCat: string) => {
    const draft = customCategoryDrafts[rawCat];
    const cleanName = (draft?.nameEn || rawCat).trim();
    const cleanAr = (draft?.nameAr || rawCat).trim();
    if (!cleanName) return;

    setCreatingCategory(rawCat);
    try {
      const { error } = await supabase.rpc('create_confirmed_item_category', {
        p_name: cleanName,
        p_name_ar: cleanAr,
        p_name_en: cleanName,
      });
      if (error) throw error;

      setRows((prev) =>
        prev.map((r) =>
          r.raw_category.trim() === rawCat
            ? { ...r, mapped_category: cleanName, categoryStatus: 'matched' }
            : r
        )
      );
      await onRefresh();
      onNotify(
        'success',
        isAr ? `تم تأكيد وإنشاء التصنيف "${cleanAr}"` : `Confirmed new category "${cleanName}"`
      );
    } catch (err) {
      console.error('create_confirmed_item_category failed:', extractSupabaseErrorDetails(err));
      onNotify('error', formatSupabaseError(err, lang));
    } finally {
      setCreatingCategory(null);
    }
  };

  const handleDownloadSamplePdf = async () => {
    try {
      const [regRes, boldRes] = await Promise.all([
        fetch('/fonts/Cairo-Regular.ttf'),
        fetch('/fonts/Cairo-Bold.ttf'),
      ]);
      if (!regRes.ok || !boldRes.ok) {
        throw new Error('Unable to load Cairo fonts');
      }
      const [regBuf, boldBuf] = await Promise.all([regRes.arrayBuffer(), boldRes.arrayBuffer()]);

      const pdfDoc = await PDFDocument.create();
      pdfDoc.registerFontkit(fontkit);
      const regFont = await pdfDoc.embedFont(new Uint8Array(regBuf));
      const boldFont = await pdfDoc.embedFont(new Uint8Array(boldBuf));

      const cols = [35, 105, 250, 360, 415, 465, 525];
      const drawTableRow = (
        page: ReturnType<PDFDocument['addPage']>,
        y: number,
        vals: string[],
        isHeader = false
      ) => {
        const f = isHeader ? boldFont : regFont;
        const size = isHeader ? 9 : 8.2;
        vals.forEach((v, idx) => {
          const text = /[\u0600-\u06FF]/.test(v) ? reshapeArabicForPdf(v) : v;
          page.drawText(text, { x: cols[idx], y, size, font: f, color: rgb(0.08, 0.14, 0.22) });
        });
      };

      const p1 = pdfDoc.addPage([595, 842]);
      p1.drawText(reshapeArabicForPdf('قائمة جرد مخزن مستشفى الأكاديمية (نموذج استيراد)'), {
        x: 165,
        y: 805,
        size: 12,
        font: boldFont,
        color: rgb(0.06, 0.24, 0.37),
      });
      drawTableRow(p1, 770, ['Code', 'الاسم العربي', 'Category', 'Unit', 'Qty', 'Batch', 'Expiry'], true);
      drawTableRow(p1, 745, ['MED-1001', 'سرنجات طبية معقمة 5 مل', 'Medical Consumables', 'Box', '250', 'LOT-26-A1', '2028-09-30']);
      drawTableRow(p1, 720, ['MED-1002', 'شاش طبي معقم 10x10', 'المستهلكات الطبية', 'Pack', '400', 'GAZ-26-04', '2029-03-15']);

      const p2 = pdfDoc.addPage([595, 842]);
      drawTableRow(p2, 780, ['SUP-2001', 'قفازات فحص نيتريل مقاس وسط', 'Medical Supplies', 'Box', '180', 'GLV-08', '2028-12-31']);
      drawTableRow(p2, 755, ['ADM-3001', 'ورق طباعة A4 أبيض', 'Administrative Supplies', 'Ream', '60', '', '']);

      const bytes = await pdfDoc.save();
      const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'AAST_Sample_Inventory_Import.pdf';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to create sample PDF');
    }
  };

  const handleCommitImport = async () => {
    if (!pdfMeta || !warehouseId || !summary.canCommit) return;
    if (duplicateWarning.isDuplicateFile && !ackDuplicateWarning) {
      onNotify(
        'warning',
        isAr
          ? 'يرجى تأكيد الموافقة على تحذير تكرار الملف قبل الترحيل'
          : 'Please acknowledge the duplicate file warning before committing'
      );
      return;
    }

    setCommitting(true);
    setCommitProgressText(isAr ? 'جاري رفع ملف PDF إلى وحدة التخزين الآمنة...' : 'Uploading PDF to secure storage...');

    let createdBatchId: string | null = null;
    let createdImportNumber = '';
    const includedRows = evaluatedRows.filter((r) => !r.excluded && r.match_status !== 'excluded');

    try {
      // 1. Upload original PDF directly to Supabase Storage (protected by Storage RLS)
      let storagePath = '';
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData.session?.user?.id;
      if (userId) {
        const safeName = pdfMeta.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
        const targetPath = `pdf-imports/${userId}/${Date.now()}_${safeName}`;
        const pdfBlob = new Blob([pdfMeta.buffer.slice()], { type: 'application/pdf' });
        const { error: uploadErr } = await supabase.storage
          .from('receipt-attachments')
          .upload(targetPath, pdfBlob, {
            contentType: 'application/pdf',
            upsert: false,
          });
        if (!uploadErr) {
          storagePath = targetPath;
        } else {
          console.warn('[PDF Import Storage Upload]', uploadErr.message);
        }
      }

      // 2. Insert documented pdf_import_batches record
      setCommitProgressText(isAr ? 'جاري إنشاء مستند استيراد PDF الموثق...' : 'Creating documented PDF import batch...');
      const actorName = isAr
        ? userProfile.full_name_ar || userProfile.full_name_en || userProfile.email
        : userProfile.full_name_en || userProfile.full_name_ar || userProfile.email;

      const { data: batchData, error: batchErr } = await supabase
        .from('pdf_import_batches')
        .insert({
          file_name: pdfMeta.fileName,
          file_size: pdfMeta.fileSize,
          file_hash: pdfMeta.fileHash,
          page_count: pdfMeta.pageCount,
          storage_path: storagePath,
          warehouse_id: warehouseId,
          import_mode: importMode,
          supplier_id: importMode === 'receiving' && supplierId ? supplierId : null,
          source_label: importMode === 'receiving' ? sourceLabel.trim() : '',
          document_date: documentDate || new Date().toISOString().slice(0, 10),
          extraction_method: extractionMethod,
          total_rows: evaluatedRows.length,
          new_items_count: summary.newItemsCount,
          existing_matched_count: summary.existingMatchedCount,
          excluded_count: summary.excludedCount,
          total_quantity: summary.totalImportedQuantity,
          status: 'pending_review',
          notes: importNotes.trim(),
          imported_by: userProfile.id,
          imported_by_name: actorName,
        })
        .select('*')
        .single();

      if (batchErr || !batchData) {
        console.error('Insert pdf_import_batches failed:', extractSupabaseErrorDetails(batchErr));
        throw batchErr || new Error('Failed to create PDF import batch');
      }

      createdBatchId = (batchData as PdfImportBatch).id;
      createdImportNumber = (batchData as PdfImportBatch).import_number;

      // 3. Persist rows in batches (chunks of 100) to support large multi-page PDFs cleanly
      const rowPayloads = evaluatedRows.map((r) => ({
        batch_id: createdBatchId,
        row_index: r.rowIndex,
        pdf_page: r.pdfPage,
        raw_text: r.rawText,
        item_code: r.item_code.trim(),
        barcode: r.barcode.trim(),
        name_ar: r.name_ar.trim(),
        name_en: r.name_en.trim(),
        raw_category: r.raw_category.trim(),
        mapped_category: r.mapped_category.trim(),
        subcategory: r.subcategory.trim(),
        unit_of_measure: r.unit_of_measure.trim(),
        quantity: Number(r.quantity) || 0,
        batch_number: r.batch_number.trim(),
        expiry_date: r.expiry_date || null,
        extra_data: r.extra_data,
        ocr_confidence: r.ocr_confidence,
        needs_review: r.needs_review,
        match_status: r.excluded ? 'excluded' : r.match_status,
        matched_item_id: r.excluded ? null : r.matched_item_id,
        matched_by: r.excluded ? 'none' : r.matched_by,
        row_status: r.excluded ? 'excluded' : 'pending',
      }));

      const chunks = chunkArray(rowPayloads, 100);
      for (let i = 0; i < chunks.length; i++) {
        setCommitProgressText(
          isAr
            ? `جاري حفظ دفعة الصفوف ${i + 1} من ${chunks.length}...`
            : `Persisting row chunk ${i + 1} of ${chunks.length}...`
        );
        const { error: rowInsErr } = await supabase.from('pdf_import_rows').insert(chunks[i]);
        if (rowInsErr) {
          console.error('Insert pdf_import_rows chunk failed:', extractSupabaseErrorDetails(rowInsErr));
          throw rowInsErr;
        }
      }

      // 4. Execute atomic PostgreSQL transaction RPC (all-or-nothing)
      setCommitProgressText(
        isAr
          ? 'جاري إنشاء الأصناف الجديدة وترحيل الحركات المخزنية ذريًا...'
          : 'Executing atomic database commit & stock ledger movements...'
      );
      const { data: commitData, error: commitErr } = await supabase.rpc('commit_pdf_import_batch', {
        p_batch_id: createdBatchId,
      });

      if (commitErr) {
        console.error('commit_pdf_import_batch failed:', extractSupabaseErrorDetails(commitErr));
        throw commitErr;
      }

      // Fetch persisted rows with exact generated movement_number & outcome
      const { data: savedRowsData } = await supabase
        .from('pdf_import_rows')
        .select('*')
        .eq('batch_id', createdBatchId)
        .order('row_index', { ascending: true });

      const savedRows = (savedRowsData as PdfImportRowRecord[] | null) ?? [];
      const commitObj = (commitData ?? {}) as {
        import_number?: string;
        linked_receipt_number?: string;
      };

      setExecutionResult({
        importNumber: commitObj.import_number || createdImportNumber,
        fileName: pdfMeta.fileName,
        importMode,
        status: 'completed',
        linkedReceiptNumber: commitObj.linked_receipt_number || '',
        rows: savedRows.map((sr) => ({
          rowIndex: sr.row_index,
          pdfPage: sr.pdf_page,
          itemCode: sr.item_code || itemsById.get(sr.matched_item_id || '')?.item_code || '-',
          name: sr.name_ar || sr.name_en || '-',
          category: sr.mapped_category || sr.raw_category || '-',
          unit: sr.unit_of_measure || itemsById.get(sr.matched_item_id || '')?.unit_of_measure || '-',
          quantity: Number(sr.quantity) || 0,
          outcome:
            sr.row_status === 'linked_and_stocked'
              ? 'linked_and_stocked'
              : sr.row_status === 'excluded'
                ? 'excluded'
                : 'created_and_stocked',
          movementNumber: sr.movement_number || '-',
          errorReason: sr.error_message || '',
        })),
      });

      await onRefresh();
      setStage('results');
      onNotify(
        'success',
        isAr
          ? `تم ترحيل الاستيراد ${createdImportNumber} بنجاح (${includedRows.length} صنف)`
          : `PDF Import ${createdImportNumber} committed successfully (${includedRows.length} items)`
      );
    } catch (err) {
      const readableErr = formatSupabaseError(err, lang);
      // Mark batch failed cleanly (transaction rolled back all stock mutations!)
      if (createdBatchId) {
        await supabase
          .from('pdf_import_batches')
          .update({
            status: 'failed',
            failed_count: includedRows.length,
            errors_summary: [{ rowIndex: 0, pdfPage: 1, itemCode: '-', message: readableErr }],
          })
          .eq('id', createdBatchId);
      }

      setExecutionResult({
        importNumber: createdImportNumber || 'FAILED',
        fileName: pdfMeta.fileName,
        importMode,
        status: 'failed',
        errorMessage: readableErr,
        rows: evaluatedRows.map((r) => ({
          rowIndex: r.rowIndex,
          pdfPage: r.pdfPage,
          itemCode: r.item_code || '-',
          name: r.name_ar || r.name_en || '-',
          category: r.mapped_category || r.raw_category || '-',
          unit: r.unit_of_measure || '-',
          quantity: Number(r.quantity) || 0,
          outcome: r.excluded ? 'excluded' : 'failed',
          movementNumber: '-',
          errorReason: r.excluded
            ? ''
            : r.errors.length > 0
              ? r.errors.join(' | ')
              : readableErr,
        })),
      });
      await onRefresh();
      setStage('results');
      onNotify('error', readableErr);
    } finally {
      setCommitting(false);
      setCommitProgressText('');
    }
  };

  const exportExecutionReportExcel = (report: ExecutionResultReport) => {
    const excelRows = report.rows.map((r) => ({
      'Import Number': report.importNumber,
      'PDF Page': r.pdfPage,
      'Row #': r.rowIndex,
      'Item Code': r.itemCode,
      'Item Name': r.name,
      Category: r.category,
      Unit: r.unit,
      Quantity: r.quantity,
      Outcome: r.outcome,
      'Movement Number': r.movementNumber,
      'Failure Reason': r.errorReason,
    }));
    exportRowsToExcel(`PDF_Import_Report_${report.importNumber}.xlsx`, 'Import Report', excelRows);
  };

  const openHistoryBatchDetails = async (batch: PdfImportBatch) => {
    setHistoryDetailBatch(batch);
    setHistoryRowsLoading(true);
    setHistoryDetailRows([]);
    try {
      const { data, error } = await supabase
        .from('pdf_import_rows')
        .select('*, items(*)')
        .eq('batch_id', batch.id)
        .order('row_index', { ascending: true });
      if (error) throw error;
      setHistoryDetailRows((data as PdfImportRowRecord[] | null) ?? []);
    } catch (err) {
      onNotify('error', formatSupabaseError(err, lang));
    } finally {
      setHistoryRowsLoading(false);
    }
  };

  const openStoredPdfAttachment = async (storagePath: string) => {
    if (!storagePath || storagePath.includes('..')) return;
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData.session?.user?.id) {
        throw new Error(isAr ? 'مطلوب تسجيل الدخول أولاً' : 'Authentication required');
      }
      const { data, error } = await supabase.storage
        .from('receipt-attachments')
        .createSignedUrl(storagePath, 3600);
      if (error || !data?.signedUrl) {
        throw new Error(error?.message || 'Unable to generate download link');
      }
      const a = document.createElement('a');
      a.href = data.signedUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to open PDF');
    }
  };

  const resetWizard = () => {
    setPdfMeta(null);
    setPages([]);
    setRows([]);
    setSelectedRowIds(new Set());
    setAckDuplicateWarning(false);
    setExecutionResult(null);
    setStage('upload');
    setProgress(null);
  };

  return (
    <div className="space-y-6">
      {/* Top Bar: Title + Workspace Mode Switcher + Sample Template */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white rounded-xl border border-slate-200 p-5">
        <div className="space-y-1">
          <h2 className="text-lg font-bold text-slate-900">
            {isAr ? 'استيراد الأصناف والأرصدة من ملفات PDF' : 'PDF Inventory Import'}
          </h2>
          <p className="text-xs text-slate-500">
            {isAr
              ? 'قراءة الجداول متعددة الصفحات، التحقق من الكود والباركود لمنع التكرار، والترحيل الموثق للأرصدة الافتتاحية أو الوارد.'
              : 'Extract multi-page Arabic/English PDF tables, verify catalog matches without duplicates, and post documented ledger movements.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('wizard')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'wizard'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileUp className="w-3.5 h-3.5" />
              <span>{isAr ? 'استيراد جديد من PDF' : 'New PDF Import'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'history'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>
                {isAr ? 'سجل عمليات الاستيراد' : 'Import History'} ({pdfImportBatches.length})
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleDownloadSamplePdf}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-[#1E56A0]" />
            <span>{isAr ? 'تنزيل نموذج PDF' : 'Sample PDF'}</span>
          </button>
        </div>
      </div>

      {/* TAB 1: WIZARD */}
      {activeTab === 'wizard' && (
        <div className="space-y-6">
          {/* Step Progress Breadcrumb */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-white rounded-xl border border-slate-200 p-3">
            {[
              { id: 'upload', num: '01', ar: 'رفع وتحليل PDF', en: 'Upload & Analyze' },
              { id: 'review', num: '02', ar: 'مراجعة ومطابقة الأصناف', en: 'Review & Match Items' },
              { id: 'final_confirm', num: '03', ar: 'المراجعة النهائية والترحيل', en: 'Final Summary & Post' },
              { id: 'results', num: '04', ar: 'تقرير النتائج والأخطاء', en: 'Results & Error Report' },
            ].map((s) => {
              const active = stage === s.id;
              return (
                <div
                  key={s.id}
                  className={`px-3 py-2 rounded-lg border text-xs font-semibold flex items-center gap-2 ${
                    active
                      ? 'bg-[#0F3D5E] text-white border-[#0F3D5E]'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  <span className="font-mono-tabular opacity-80">{s.num}.</span>
                  <span className="truncate">{isAr ? s.ar : s.en}</span>
                </div>
              );
            })}
          </div>

          {/* STAGE 1: UPLOAD & ANALYZE */}
          {stage === 'upload' && (
            <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-6">
              {/* Drag & Drop + File Picker */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleSelectedFile(f);
                }}
                className={`border-2 border-dashed rounded-xl p-8 text-center transition-colors ${
                  dragOver
                    ? 'border-[#1E56A0] bg-blue-50/50'
                    : 'border-slate-300 bg-slate-50/60 hover:border-slate-400'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  aria-label={isAr ? 'اختيار ملف PDF' : 'Choose PDF file'}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleSelectedFile(f);
                    e.target.value = '';
                  }}
                />
                <Upload className="w-10 h-10 text-[#0F3D5E] mx-auto mb-3" />
                <p className="text-sm font-bold text-slate-900">
                  {isAr
                    ? 'اسحب وأفلت ملف PDF هنا، أو انقر لرفع الملف'
                    : 'Drag & drop a PDF file here, or click to browse'}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  {isAr
                    ? 'يدعم ملفات PDF النصية والممسوحة ضوئيًا (OCR عربي وإنجليزي) والجداول متعددة الصفحات حتى 25 ميجابايت'
                    : 'Supports text-based and scanned PDFs (Arabic & English OCR) and multi-page tables up to 25 MB'}
                </p>
                <div className="mt-4">
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-bold hover:bg-[#0B2D45] disabled:opacity-50"
                  >
                    <FileText className="w-4 h-4" />
                    <span>{isAr ? 'رفع ملف PDF' : 'Upload PDF File'}</span>
                  </button>
                </div>
              </div>

              {/* Selected PDF File Metadata & Options */}
              {pdfMeta && (
                <div className="space-y-5 pt-2 border-t border-slate-200">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50 rounded-lg border border-slate-200 p-4">
                    <div>
                      <p className="text-[11px] text-slate-500">{isAr ? 'اسم الملف' : 'File Name'}</p>
                      <p className="text-xs font-bold text-slate-900 truncate" title={pdfMeta.fileName}>
                        {pdfMeta.fileName}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">{isAr ? 'حجم الملف' : 'File Size'}</p>
                      <p className="text-xs font-mono-tabular font-bold text-slate-900">
                        {formatFileSize(pdfMeta.fileSize)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">{isAr ? 'عدد الصفحات' : 'Page Count'}</p>
                      <p className="text-xs font-mono-tabular font-bold text-slate-900">
                        {pdfMeta.pageCount} {isAr ? 'صفحة' : 'pages'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">{isAr ? 'بصمة الملف (SHA-256)' : 'File Fingerprint'}</p>
                      <p className="text-[11px] font-mono-tabular text-slate-700 truncate" title={pdfMeta.fileHash}>
                        {pdfMeta.fileHash.slice(0, 18)}...
                      </p>
                    </div>
                  </div>

                  {/* Duplicate File Warning */}
                  {duplicateWarning.isDuplicateFile && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 flex items-start gap-3">
                      <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                      <div className="text-xs text-amber-900 space-y-1">
                        <p className="font-bold">
                          {isAr
                            ? 'تنبيه تكرار: تم استيراد نفس ملف PDF هذا مسبقًا!'
                            : 'Duplicate File Alert: This exact PDF file was already imported!'}
                        </p>
                        <p>
                          {isAr ? 'عمليات الاستيراد السابقة المطابقة:' : 'Matching prior imports:'}{' '}
                          {duplicateWarning.matchingBatches
                            .map(
                              (b) =>
                                `${b.import_number} (${new Date(b.created_at).toLocaleDateString()} · ${b.imported_by_name})`
                            )
                            .join(' | ')}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Import Mode & Extraction Configuration */}
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {isAr ? 'نوع معالجة الكميات' : 'Import Mode'}
                      </label>
                      <select
                        value={importMode}
                        onChange={(e) => setImportMode(e.target.value as 'opening_balance' | 'receiving')}
                        disabled={analyzing}
                        className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-900"
                      >
                        <option value="opening_balance">
                          {isAr ? 'استيراد كأرصدة افتتاحية (Opening Balances)' : 'Opening Balances'}
                        </option>
                        <option value="receiving">
                          {isAr ? 'استيراد كوارد جديد (Receiving)' : 'Stock Receiving'}
                        </option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {isAr ? 'المخزن المستهدف' : 'Target Warehouse'}
                      </label>
                      <select
                        value={warehouseId}
                        onChange={(e) => setWarehouseId(e.target.value)}
                        disabled={analyzing}
                        className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-900"
                      >
                        {warehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            {isAr ? w.name_ar : w.name_en} ({w.warehouse_code})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {isAr ? 'طريقة استخراج PDF' : 'Extraction Engine'}
                      </label>
                      <select
                        value={ocrMode}
                        onChange={(e) => setOcrMode(e.target.value as PdfOcrMode)}
                        disabled={analyzing}
                        className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-900"
                      >
                        <option value="auto">
                          {isAr ? 'تلقائي (نصي ثم OCR للمصور)' : 'Auto (Text + Scanned OCR)'}
                        </option>
                        <option value="text_only">
                          {isAr ? 'استخراج نصي مباشر فقط' : 'PDF Text Layer Only'}
                        </option>
                        <option value="force_ocr">
                          {isAr ? 'تشغيل OCR عربي/إنجليزي لكل الصفحات' : 'Force Arabic+English OCR'}
                        </option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {isAr ? 'تاريخ المستند' : 'Document Date'}
                      </label>
                      <input
                        type="date"
                        value={documentDate}
                        onChange={(e) => setDocumentDate(e.target.value)}
                        disabled={analyzing}
                        className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-mono-tabular text-slate-900"
                      />
                    </div>
                  </div>

                  {importMode === 'receiving' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          {isAr ? 'المورد (اختياري)' : 'Supplier (Optional)'}
                        </label>
                        <select
                          value={supplierId}
                          onChange={(e) => setSupplierId(e.target.value)}
                          disabled={analyzing}
                          className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs text-slate-900"
                        >
                          <option value="">{isAr ? '— بدون مورد محدد / جهة خارجية —' : '— No specific supplier —'}</option>
                          {suppliers.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} ({s.supplier_code})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          {isAr ? 'وصف جهة التوريد / المرجع' : 'Source Label / Reference'}
                        </label>
                        <input
                          type="text"
                          value={sourceLabel}
                          onChange={(e) => setSourceLabel(e.target.value)}
                          disabled={analyzing}
                          placeholder={isAr ? 'مثال: فاتورة توريد مستلزمات 2026' : 'e.g. Medical Supply Invoice'}
                          className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs text-slate-900"
                        />
                      </div>
                    </div>
                  )}

                  {/* Analysis Progress Bar */}
                  {analyzing && progress && (
                    <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-4 space-y-2">
                      <div className="flex items-center justify-between text-xs font-semibold text-[#0F3D5E]">
                        <span className="flex items-center gap-2">
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>{isAr ? progress.messageAr : progress.messageEn}</span>
                        </span>
                        <span className="font-mono-tabular">{progress.percent}%</span>
                      </div>
                      <div className="w-full h-2 bg-white rounded-full overflow-hidden border border-blue-100">
                        <div
                          className="h-full bg-[#0F3D5E] transition-all duration-200"
                          style={{ width: `${progress.percent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <button
                      type="button"
                      onClick={analyzing ? handleCancelAnalysis : resetWizard}
                      className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <X className="w-4 h-4" />
                      <span>{analyzing ? (isAr ? 'إلغاء التحليل' : 'Cancel Analysis') : (isAr ? 'إلغاء وتفريغ' : 'Clear')}</span>
                    </button>

                    <button
                      type="button"
                      disabled={analyzing || !warehouseId}
                      onClick={handleStartAnalysis}
                      className="inline-flex items-center gap-2 px-5 py-2 min-h-[42px] rounded-lg bg-[#0F3D5E] text-white text-xs font-bold hover:bg-[#0B2D45] disabled:opacity-50"
                    >
                      {analyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                      <span>{isAr ? 'بدء تحليل الملف' : 'Start File Analysis'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STAGE 2: REVIEW & MATCHING */}
          {stage === 'review' && (
            <div className="space-y-5">
              {/* Summary Strip Above Table */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  {
                    label: isAr ? 'إجمالي الصفوف المستخرجة' : 'Extracted Rows',
                    val: summary.totalRows,
                    cls: 'text-slate-900',
                  },
                  {
                    label: isAr ? 'الأصناف الجديدة' : 'New Items',
                    val: summary.newItemsCount,
                    cls: 'text-[#1E56A0]',
                  },
                  {
                    label: isAr ? 'الأصناف الموجودة بالفعل' : 'Existing Matched',
                    val: summary.existingMatchedCount,
                    cls: 'text-emerald-700',
                  },
                  {
                    label: isAr ? 'مكررة داخل الملف' : 'In-File Duplicates',
                    val: summary.duplicatesInFileCount,
                    cls: summary.duplicatesInFileCount > 0 ? 'text-amber-700' : 'text-slate-600',
                  },
                  {
                    label: isAr ? 'صفوف بها أخطاء' : 'Rows with Errors',
                    val: summary.errorRowsCount,
                    cls: summary.errorRowsCount > 0 ? 'text-red-700' : 'text-slate-600',
                  },
                  {
                    label: isAr ? 'صفوف تحتاج مراجعة' : 'Needs Review',
                    val: summary.reviewRowsCount,
                    cls: summary.reviewRowsCount > 0 ? 'text-amber-700' : 'text-slate-600',
                  },
                ].map((stat, idx) => (
                  <div key={idx} className="bg-white rounded-xl border border-slate-200 p-3.5">
                    <p className="text-[11px] font-medium text-slate-500">{stat.label}</p>
                    <p className={`text-xl font-bold font-mono-tabular mt-1 ${stat.cls}`}>{stat.val}</p>
                  </div>
                ))}
              </div>

              {/* Extracted Pages Preview Bar */}
              {pages.length > 0 && (
                <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <Layers className="w-4 h-4 text-[#0F3D5E]" />
                    <span className="font-semibold text-slate-900">
                      {isAr ? `معاينة الصفحات (${pages.length})` : `Extracted Pages (${pages.length})`}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {extractionMethod === 'text'
                        ? isAr ? 'استخراج نصي مباشر' : 'Native Text Extraction'
                        : extractionMethod === 'ocr'
                          ? isAr ? 'قراءة ضوئية OCR (عربي/إنجليزي)' : 'Scanned OCR'
                          : isAr ? 'نصي + OCR مختلط' : 'Mixed Text + OCR'}
                    </span>
                    <div className="flex flex-wrap items-center gap-1 ms-2">
                      {pages.map((pg) => (
                        <button
                          key={pg.pageNumber}
                          type="button"
                          onClick={() => {
                            setPreviewPageNum(pg.pageNumber);
                            setPagePreviewModalOpen(true);
                          }}
                          className="px-2.5 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-mono-tabular text-slate-700"
                        >
                          {isAr ? `ص ${pg.pageNumber}` : `P${pg.pageNumber}`}
                          {pg.method === 'ocr' && pg.ocrConfidence !== null ? ` (${Math.round(pg.ocrConfidence)}%)` : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPagePreviewModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{isAr ? 'معاينة الصفحات المستخرجة' : 'Preview Extracted Pages'}</span>
                  </button>
                </div>
              )}

              {/* Duplicate File Alert */}
              {duplicateWarning.isDuplicateFile && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  <div className="text-xs text-amber-900 space-y-1">
                    <p className="font-bold">
                      {isAr
                        ? 'تحذير: سبق استيراد نفس ملف PDF هذا من قبل!'
                        : 'Warning: This exact PDF file has already been imported previously!'}
                    </p>
                    <p>
                      {duplicateWarning.matchingBatches
                        .map((b) => `${b.import_number} (${new Date(b.created_at).toLocaleDateString()})`)
                        .join(' · ')}
                    </p>
                  </div>
                </div>
              )}

              {/* New / Unmapped Categories Confirmation Panel */}
              {summary.unmappedCategories.length > 0 && (
                <div className="bg-amber-50/70 rounded-xl border border-amber-300 p-4 space-y-3">
                  <div className="flex items-center gap-2 text-amber-900">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <h3 className="text-xs font-bold">
                      {isAr
                        ? 'تصنيفات جديدة في الملف تحتاج ربطًا بتصنيف موجود أو تأكيد إنشائها:'
                        : 'New categories detected in PDF — map to an existing category or confirm creation:'}
                    </h3>
                  </div>
                  <div className="space-y-2.5">
                    {summary.unmappedCategories.map((rawCat) => {
                      const draft = customCategoryDrafts[rawCat] ?? {
                        action: 'map',
                        targetCategory: '',
                        nameAr: rawCat,
                        nameEn: rawCat,
                      };
                      return (
                        <div
                          key={rawCat}
                          className="bg-white rounded-lg border border-amber-200 p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                        >
                          <div className="text-xs">
                            <span className="text-slate-500">{isAr ? 'التصنيف بالملف:' : 'PDF Category:'}</span>{' '}
                            <strong className="text-slate-900">{rawCat}</strong>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={draft.targetCategory}
                              onChange={(e) => {
                                const val = e.target.value;
                                setCustomCategoryDrafts((prev) => ({
                                  ...prev,
                                  [rawCat]: { ...draft, targetCategory: val },
                                }));
                                if (val) handleMapRawCategoryToExisting(rawCat, val);
                              }}
                              className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-slate-200 text-xs bg-white"
                            >
                              <option value="">
                                {isAr ? '— ربط بتصنيف حالي —' : '— Map to existing category —'}
                              </option>
                              {allCategories.map((c) => (
                                <option key={c.name} value={c.name}>
                                  {c.label}
                                </option>
                              ))}
                            </select>

                            <span className="text-xs text-slate-400">{isAr ? 'أو' : 'OR'}</span>

                            <input
                              type="text"
                              value={draft.nameAr}
                              onChange={(e) =>
                                setCustomCategoryDrafts((prev) => ({
                                  ...prev,
                                  [rawCat]: { ...draft, nameAr: e.target.value },
                                }))
                              }
                              placeholder={isAr ? 'الاسم بالعربية' : 'Arabic Name'}
                              className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-slate-200 text-xs w-36"
                            />
                            <input
                              type="text"
                              value={draft.nameEn}
                              onChange={(e) =>
                                setCustomCategoryDrafts((prev) => ({
                                  ...prev,
                                  [rawCat]: { ...draft, nameEn: e.target.value },
                                }))
                              }
                              placeholder={isAr ? 'الاسم بالإنجليزية' : 'English Name'}
                              className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-slate-200 text-xs w-36"
                            />
                            <button
                              type="button"
                              disabled={creatingCategory === rawCat}
                              onClick={() => handleConfirmCreateCustomCategory(rawCat)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg bg-[#0F3D5E] text-white text-xs font-bold hover:bg-[#0B2D45] disabled:opacity-50"
                            >
                              {creatingCategory === rawCat ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Plus className="w-3.5 h-3.5" />
                              )}
                              <span>{isAr ? 'تأكيد إنشاء تصنيف جديد' : 'Confirm New Category'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Search, Filter Bar & Bulk Tools */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 flex-1">
                    <div className="relative flex-1 min-w-[220px] max-w-sm">
                      <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                      <input
                        type="text"
                        value={reviewSearch}
                        onChange={(e) => setReviewSearch(e.target.value)}
                        placeholder={isAr ? 'بحث بالكود، الباركود، الاسم، التشغيلة...' : 'Search code, barcode, name, batch...'}
                        className="w-full ps-9 pe-3 py-2 min-h-[40px] rounded-lg border border-slate-200 text-xs"
                      />
                    </div>

                    <select
                      value={pageFilter === 'all' ? 'all' : String(pageFilter)}
                      onChange={(e) =>
                        setPageFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
                      }
                      className="px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 text-xs bg-white"
                    >
                      <option value="all">{isAr ? 'كل الصفحات' : 'All Pages'}</option>
                      {pages.map((p) => (
                        <option key={p.pageNumber} value={p.pageNumber}>
                          {isAr ? `صفحة ${p.pageNumber}` : `Page ${p.pageNumber}`}
                        </option>
                      ))}
                    </select>

                    <select
                      value={importMode}
                      onChange={(e) =>
                        setImportMode(e.target.value as 'opening_balance' | 'receiving')
                      }
                      className="px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 text-xs font-semibold bg-slate-50"
                    >
                      <option value="opening_balance">
                        {isAr ? 'نوع الاستيراد: أرصدة افتتاحية' : 'Mode: Opening Balances'}
                      </option>
                      <option value="receiving">
                        {isAr ? 'نوع الاستيراد: وارد جديد' : 'Mode: Stock Receiving'}
                      </option>
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={handleAddManualRow}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4 text-[#0F3D5E]" />
                    <span>{isAr ? 'إضافة صف يدوي' : 'Add Manual Row'}</span>
                  </button>
                </div>

                {/* Filter Tabs */}
                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  {(
                    [
                      ['all', isAr ? `الكل (${evaluatedRows.length})` : `All (${evaluatedRows.length})`],
                      ['new_item', isAr ? `جديدة (${summary.newItemsCount})` : `New (${summary.newItemsCount})`],
                      ['matched_existing', isAr ? `موجودة (${summary.existingMatchedCount})` : `Existing (${summary.existingMatchedCount})`],
                      ['ambiguous', isAr ? `تطابق غير مؤكد (${summary.ambiguousCount})` : `Ambiguous (${summary.ambiguousCount})`],
                      ['needs_review', isAr ? `تحتاج مراجعة (${summary.reviewRowsCount})` : `Review (${summary.reviewRowsCount})`],
                      ['errors', isAr ? `أخطاء (${summary.errorRowsCount})` : `Errors (${summary.errorRowsCount})`],
                      ['duplicates', isAr ? `مكررة (${summary.duplicatesInFileCount})` : `Duplicates (${summary.duplicatesInFileCount})`],
                      ['excluded', isAr ? `مستبعدة (${summary.excludedCount})` : `Excluded (${summary.excludedCount})`],
                    ] as Array<[ReviewFilter, string]>
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setReviewFilter(key)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                        reviewFilter === key
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Multi-row Bulk Action Toolbar */}
                {selectedRowIds.size > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 text-xs">
                    <span className="font-bold text-[#0F3D5E]">
                      {selectedRowIds.size} {isAr ? 'صف محدد' : 'selected'}:
                    </span>
                    <button
                      type="button"
                      onClick={() => handleBulkExclude(true)}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                    >
                      {isAr ? 'استبعاد المحدد' : 'Exclude Selected'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBulkExclude(false)}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                    >
                      {isAr ? 'تضمين المحدد' : 'Include Selected'}
                    </button>
                    <div className="flex items-center gap-1">
                      <select
                        value={bulkCategory}
                        onChange={(e) => setBulkCategory(e.target.value)}
                        className="px-2 py-1.5 rounded border border-slate-200 bg-white text-xs"
                      >
                        <option value="">{isAr ? 'تعيين تصنيف...' : 'Assign category...'}</option>
                        {allCategories.map((c) => (
                          <option key={c.name} value={c.name}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!bulkCategory}
                        onClick={handleBulkApplyCategory}
                        className="px-2.5 py-1.5 rounded bg-[#0F3D5E] text-white font-semibold disabled:opacity-40"
                      >
                        {isAr ? 'تطبيق' : 'Apply'}
                      </button>
                    </div>
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={bulkUnit}
                        onChange={(e) => setBulkUnit(e.target.value)}
                        placeholder={isAr ? 'وحدة القياس...' : 'Unit...'}
                        className="px-2 py-1.5 rounded border border-slate-200 text-xs w-28"
                      />
                      <button
                        type="button"
                        disabled={!bulkUnit.trim()}
                        onClick={handleBulkApplyUnit}
                        className="px-2.5 py-1.5 rounded bg-[#0F3D5E] text-white font-semibold disabled:opacity-40"
                      >
                        {isAr ? 'تطبيق' : 'Apply'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Interactive Review Table */}
              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse min-w-[1250px]">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="p-2.5 text-center w-10">
                          <input
                            type="checkbox"
                            checked={
                              filteredRows.length > 0 &&
                              filteredRows.every((r) => selectedRowIds.has(r.rowIndex))
                            }
                            onChange={handleToggleSelectAllVisible}
                            aria-label={isAr ? 'تحديد الكل' : 'Select all'}
                          />
                        </th>
                        <th className="p-2.5 text-start w-24">{isAr ? 'الصف / الصفحة' : 'Row / Page'}</th>
                        <th className="p-2.5 text-start w-56">{isAr ? 'حالة المطابقة مع النظام' : 'Catalog Match'}</th>
                        <th className="p-2.5 text-start w-32">{isAr ? 'كود الصنف' : 'Item Code'}</th>
                        <th className="p-2.5 text-start w-32">{isAr ? 'الباركود' : 'Barcode'}</th>
                        <th className="p-2.5 text-start w-44">{isAr ? 'الاسم العربي' : 'Arabic Name'}</th>
                        <th className="p-2.5 text-start w-44">{isAr ? 'الاسم الإنجليزي' : 'English Name'}</th>
                        <th className="p-2.5 text-start w-44">{isAr ? 'التصنيف والفرعي' : 'Category & Sub'}</th>
                        <th className="p-2.5 text-start w-24">{isAr ? 'الوحدة' : 'Unit'}</th>
                        <th className="p-2.5 text-end w-24">{isAr ? 'الكمية' : 'Quantity'}</th>
                        <th className="p-2.5 text-start w-32">{isAr ? 'التشغيلة / الصلاحية' : 'Batch / Expiry'}</th>
                        <th className="p-2.5 text-center w-24">{isAr ? 'إجراء' : 'Action'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredRows.length === 0 ? (
                        <tr>
                          <td colSpan={12} className="p-8 text-center text-slate-500">
                            {isAr
                              ? 'لا توجد صفوف مطابقة للفلتر الحالي. يمكنك إضافة صف يدوي أو تغيير الفلتر.'
                              : 'No rows match the current filter.'}
                          </td>
                        </tr>
                      ) : (
                        filteredRows.map((row) => {
                          const existingItem = row.matched_item_id
                            ? itemsById.get(row.matched_item_id)
                            : undefined;
                          const hasError = row.errors.length > 0 && !row.excluded;
                          const isAmbiguous = row.match_status === 'ambiguous' && !row.excluded;
                          const rowBg = row.excluded
                            ? 'bg-slate-50 opacity-60'
                            : hasError
                              ? 'bg-red-50/40'
                              : isAmbiguous || row.needs_review
                                ? 'bg-amber-50/40'
                                : 'bg-white hover:bg-slate-50/70';

                          return (
                            <tr key={row.rowIndex} className={rowBg}>
                              <td className="p-2.5 text-center align-top">
                                <input
                                  type="checkbox"
                                  checked={selectedRowIds.has(row.rowIndex)}
                                  onChange={() => handleToggleSelectRow(row.rowIndex)}
                                  aria-label={`Select row ${row.rowIndex}`}
                                />
                              </td>

                              {/* Row #, Page #, OCR confidence */}
                              <td className="p-2.5 align-top space-y-1">
                                <div className="font-mono-tabular font-bold text-slate-800">
                                  #{row.rowIndex}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPreviewPageNum(row.pdfPage);
                                    setPagePreviewModalOpen(true);
                                  }}
                                  className="text-[11px] font-mono-tabular text-[#1E56A0] hover:underline block"
                                >
                                  {isAr ? `ص ${row.pdfPage}` : `Page ${row.pdfPage}`}
                                </button>
                                {row.ocr_confidence !== null && (
                                  <div
                                    className={`text-[10px] font-mono-tabular ${
                                      row.ocr_confidence < 75 ? 'text-amber-700 font-bold' : 'text-slate-500'
                                    }`}
                                  >
                                    OCR {Math.round(row.ocr_confidence)}%
                                  </div>
                                )}
                              </td>

                              {/* Catalog Match Status + Existing Item Comparison */}
                              <td className="p-2.5 align-top space-y-1.5">
                                {row.excluded ? (
                                  <span className="text-slate-500 font-semibold">
                                    {isAr ? 'مستبعد من الاستيراد' : 'Excluded'}
                                  </span>
                                ) : row.match_status === 'matched_existing' && existingItem ? (
                                  <div className="space-y-1">
                                    <div className="flex items-center gap-1 text-emerald-700 font-bold">
                                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                      <span>
                                        {isAr ? 'صنف موجود (إضافة كمية فقط)' : 'Existing Item (Add Stock)'}
                                      </span>
                                    </div>
                                    <div className="p-1.5 rounded border border-emerald-200 bg-emerald-50/70 text-[11px] space-y-0.5">
                                      <div className="font-mono-tabular font-bold text-slate-800">
                                        {existingItem.item_code}
                                      </div>
                                      <div className="text-slate-700 truncate max-w-[190px]">
                                        {isAr ? existingItem.name_ar : existingItem.name_en}
                                      </div>
                                      <div className="text-slate-500">
                                        {getCategoryLabel(existingItem.main_category, lang, itemCategories)} ·{' '}
                                        {existingItem.unit_of_measure}
                                      </div>
                                    </div>
                                    {row.matched_by === 'manual' && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateRowField(row.rowIndex, (r) => ({
                                            ...r,
                                            matched_item_id: null,
                                            matched_by: 'none',
                                            match_status: 'new_item',
                                          }))
                                        }
                                        className="text-[11px] text-slate-600 hover:text-slate-900 underline"
                                      >
                                        {isAr ? 'تغيير الربط' : 'Change match'}
                                      </button>
                                    )}
                                  </div>
                                ) : row.match_status === 'ambiguous' ? (
                                  <div className="space-y-1.5">
                                    <div className="flex items-center gap-1 text-amber-800 font-bold">
                                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                      <span>{isAr ? 'تطابق غير مؤكد — حدد القرار' : 'Uncertain Match'}</span>
                                    </div>
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        if (!val) return;
                                        updateRowField(row.rowIndex, (r) => ({
                                          ...r,
                                          matched_item_id: val,
                                          matched_by: 'manual',
                                          match_status: 'matched_existing',
                                        }));
                                      }}
                                      className="w-full px-2 py-1 rounded border border-amber-300 bg-white text-[11px]"
                                    >
                                      <option value="">
                                        {isAr ? 'اختر صنفًا موجودًا...' : 'Select existing item...'}
                                      </option>
                                      {row.suggestedItemIds.map((sid) => {
                                        const cand = itemsById.get(sid);
                                        if (!cand) return null;
                                        return (
                                          <option key={sid} value={sid}>
                                            {cand.item_code} - {isAr ? cand.name_ar : cand.name_en}
                                          </option>
                                        );
                                      })}
                                      {items.map((it) => (
                                        <option key={`all-${it.id}`} value={it.id}>
                                          [{it.item_code}] {isAr ? it.name_ar : it.name_en}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateRowField(row.rowIndex, (r) => ({
                                          ...r,
                                          matched_item_id: null,
                                          matched_by: 'manual',
                                          match_status: 'new_item',
                                        }))
                                      }
                                      className="w-full px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-800"
                                    >
                                      {isAr ? 'تأكيد كصنف جديد' : 'Confirm as New Item'}
                                    </button>
                                  </div>
                                ) : (
                                  <div className="space-y-1">
                                    <div className="flex items-center gap-1 text-[#1E56A0] font-bold">
                                      <Plus className="w-3.5 h-3.5 shrink-0" />
                                      <span>{isAr ? 'صنف جديد' : 'New Item'}</span>
                                    </div>
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        if (!val) return;
                                        updateRowField(row.rowIndex, (r) => ({
                                          ...r,
                                          matched_item_id: val,
                                          matched_by: 'manual',
                                          match_status: 'matched_existing',
                                        }));
                                      }}
                                      className="w-full px-1.5 py-1 rounded border border-slate-200 bg-white text-[11px] text-slate-600"
                                    >
                                      <option value="">
                                        {isAr ? 'ربط بصنف موجود؟' : 'Link to existing?'}
                                      </option>
                                      {items.map((it) => (
                                        <option key={it.id} value={it.id}>
                                          {it.item_code} · {isAr ? it.name_ar : it.name_en}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                )}

                                {/* Errors / Review Notes */}
                                {!row.excluded && (row.errors.length > 0 || row.reviewReasons.length > 0) && (
                                  <div className="space-y-0.5 pt-1">
                                    {row.errors.map((err, ei) => (
                                      <p key={ei} className="text-[10px] font-semibold text-red-700">
                                        • {err}
                                      </p>
                                    ))}
                                    {row.reviewReasons.map((rr, ri) => (
                                      <p key={ri} className="text-[10px] text-amber-800">
                                        • {rr}
                                      </p>
                                    ))}
                                  </div>
                                )}
                              </td>

                              {/* Item Code */}
                              <td className="p-2 align-top">
                                <input
                                  type="text"
                                  value={row.item_code}
                                  disabled={row.excluded}
                                  onChange={(e) =>
                                    updateRowField(row.rowIndex, (r) => ({
                                      ...r,
                                      item_code: e.target.value,
                                      matched_by: r.matched_by === 'manual' ? 'manual' : 'none',
                                    }))
                                  }
                                  placeholder={isAr ? 'مطلوب' : 'Code'}
                                  className={`w-full px-2 py-1.5 rounded border font-mono-tabular text-xs ${
                                    !row.excluded && row.match_status === 'new_item' && !row.item_code.trim()
                                      ? 'border-red-400 bg-red-50/50'
                                      : 'border-slate-200 bg-white'
                                  }`}
                                />
                              </td>

                              {/* Barcode */}
                              <td className="p-2 align-top">
                                <input
                                  type="text"
                                  value={row.barcode}
                                  disabled={row.excluded}
                                  onChange={(e) =>
                                    updateRowField(row.rowIndex, (r) => ({
                                      ...r,
                                      barcode: e.target.value,
                                      matched_by: r.matched_by === 'manual' ? 'manual' : 'none',
                                    }))
                                  }
                                  placeholder="—"
                                  className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white font-mono-tabular text-xs"
                                />
                              </td>

                              {/* Arabic Name */}
                              <td className="p-2 align-top">
                                <input
                                  type="text"
                                  value={row.name_ar}
                                  disabled={row.excluded}
                                  onChange={(e) =>
                                    updateRowField(row.rowIndex, (r) => ({
                                      ...r,
                                      name_ar: e.target.value,
                                    }))
                                  }
                                  placeholder={isAr ? 'الاسم بالعربية' : 'Arabic name'}
                                  className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white text-xs"
                                />
                              </td>

                              {/* English Name */}
                              <td className="p-2 align-top">
                                <input
                                  type="text"
                                  value={row.name_en}
                                  disabled={row.excluded}
                                  onChange={(e) =>
                                    updateRowField(row.rowIndex, (r) => ({
                                      ...r,
                                      name_en: e.target.value,
                                    }))
                                  }
                                  placeholder="English name"
                                  className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white text-xs"
                                />
                              </td>

                              {/* Category & Subcategory */}
                              <td className="p-2 align-top space-y-1">
                                <select
                                  value={row.mapped_category}
                                  disabled={row.excluded}
                                  onChange={(e) =>
                                    updateRowField(row.rowIndex, (r) => ({
                                      ...r,
                                      mapped_category: e.target.value,
                                      categoryStatus: e.target.value ? 'matched' : 'missing',
                                    }))
                                  }
                                  className={`w-full px-2 py-1.5 rounded border text-xs ${
                                    !row.excluded && row.match_status === 'new_item' && !row.mapped_category
                                      ? 'border-red-400 bg-red-50/50'
                                      : 'border-slate-200 bg-white'
                                  }`}
                                >
                                  <option value="">
                                    {row.raw_category
                                      ? `${isAr ? 'غير مطابق:' : 'Unmapped:'} ${row.raw_category}`
                                      : isAr
                                        ? '— اختر التصنيف —'
                                        : '— Select category —'}
                                  </option>
                                  {allCategories.map((c) => (
                                    <option key={c.name} value={c.name}>
                                      {c.label}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="text"
                                  value={row.subcategory}
                                  disabled={row.excluded}
                                  onChange={(e) =>
                                    updateRowField(row.rowIndex, (r) => ({
                                      ...r,
                                      subcategory: e.target.value,
                                    }))
                                  }
                                  placeholder={isAr ? 'تصنيف فرعي' : 'Subcategory'}
                                  className="w-full px-2 py-1 rounded border border-slate-200 bg-white text-[11px]"
                                />
                              </td>

                              {/* Unit of Measure */}
                              <td className="p-2 align-top">
                                <input
                                  type="text"
                                  value={row.unit_of_measure}
                                  disabled={row.excluded}
                                  onChange={(e) =>
                                    updateRowField(row.rowIndex, (r) => ({
                                      ...r,
                                      unit_of_measure: e.target.value,
                                    }))
                                  }
                                  placeholder={isAr ? 'الوحدة' : 'Unit'}
                                  className={`w-full px-2 py-1.5 rounded border text-xs ${
                                    !row.excluded && row.match_status === 'new_item' && !row.unit_of_measure.trim()
                                      ? 'border-red-400 bg-red-50/50'
                                      : 'border-slate-200 bg-white'
                                  }`}
                                />
                              </td>

                              {/* Quantity */}
                              <td className="p-2 align-top">
                                <input
                                  type="text"
                                  value={row.quantityInput}
                                  disabled={row.excluded}
                                  onChange={(e) => {
                                    const rawVal = e.target.value;
                                    const parsed = parsePdfQuantity(rawVal);
                                    updateRowField(row.rowIndex, (r) => ({
                                      ...r,
                                      quantityInput: rawVal,
                                      quantity: parsed.valid ? parsed.qty : -1,
                                    }));
                                  }}
                                  className={`w-full px-2 py-1.5 rounded border text-end font-mono-tabular text-xs font-bold ${
                                    !row.excluded &&
                                    (row.quantity < 0 || (importMode === 'receiving' && row.quantity <= 0))
                                      ? 'border-red-400 bg-red-50/50 text-red-700'
                                      : 'border-slate-200 bg-white text-slate-900'
                                  }`}
                                />
                              </td>

                              {/* Batch & Expiry */}
                              <td className="p-2 align-top space-y-1">
                                <input
                                  type="text"
                                  value={row.batch_number}
                                  disabled={row.excluded}
                                  onChange={(e) =>
                                    updateRowField(row.rowIndex, (r) => ({
                                      ...r,
                                      batch_number: e.target.value,
                                    }))
                                  }
                                  placeholder={isAr ? 'رقم التشغيلة' : 'Batch #'}
                                  className="w-full px-2 py-1 rounded border border-slate-200 bg-white font-mono-tabular text-[11px]"
                                />
                                <input
                                  type="date"
                                  value={row.expiry_date || ''}
                                  disabled={row.excluded}
                                  onChange={(e) => {
                                    const res = normalizePdfDate(e.target.value);
                                    updateRowField(row.rowIndex, (r) => ({
                                      ...r,
                                      expiry_date: res.valid ? res.iso : null,
                                    }));
                                  }}
                                  className="w-full px-2 py-1 rounded border border-slate-200 bg-white font-mono-tabular text-[11px]"
                                />
                              </td>

                              {/* Row Actions */}
                              <td className="p-2 align-top text-center space-y-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateRowField(row.rowIndex, (r) => ({
                                      ...r,
                                      excluded: !r.excluded,
                                    }))
                                  }
                                  className="w-full px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700"
                                >
                                  {row.excluded ? (isAr ? 'تضمين' : 'Include') : (isAr ? 'استبعاد' : 'Exclude')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteRow(row.rowIndex)}
                                  title={isAr ? 'حذف الصف' : 'Delete row'}
                                  aria-label={`Delete row ${row.rowIndex}`}
                                  className="w-full inline-flex items-center justify-center gap-1 px-2 py-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-[11px] font-semibold text-red-700"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>{isAr ? 'حذف' : 'Del'}</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Footer Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-xl border border-slate-200 p-4">
                <button
                  type="button"
                  onClick={() => setStage('upload')}
                  className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <span>{isAr ? 'العودة لإعدادات الملف' : 'Back to File Setup'}</span>
                </button>

                <div className="flex items-center gap-3">
                  {!summary.canCommit && (
                    <span className="text-xs font-semibold text-red-700">
                      {isAr
                        ? 'يرجى حل الأخطاء أو المطابقات غير المؤكدة أو التصنيفات قبل المتابعة'
                        : 'Resolve errors, uncertain matches, or unmapped categories to proceed'}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={!summary.canCommit}
                    onClick={() => setStage('final_confirm')}
                    className="inline-flex items-center gap-2 px-5 py-2 min-h-[42px] rounded-lg bg-[#0F3D5E] text-white text-xs font-bold hover:bg-[#0B2D45] disabled:opacity-50"
                  >
                    <span>{isAr ? 'مراجعة ملخص الترحيل النهائي' : 'Proceed to Final Review'}</span>
                    <ArrowRight className="w-4 h-4 rtl:rotate-180" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STAGE 3: FINAL PRE-COMMIT CONFIRMATION */}
          {stage === 'final_confirm' && (
            <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-6">
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900">
                  {isAr ? 'المراجعة النهائية قبل الترحيل للمخزون' : 'Final Pre-Commit Inventory Summary'}
                </h3>
                <p className="text-xs text-slate-500">
                  {isAr
                    ? 'يتم تنفيذ العملية كمعاملة ذرية واحدة: إنشاء الأصناف الجديدة، ربط الأصناف الموجودة، وتوثيق حركات المخزون دون تعديل السجلات القديمة.'
                    : 'Executed in a single atomic transaction: creates new items, links existing catalog records, and posts documented stock movements.'}
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
                {[
                  { label: isAr ? 'أصناف جديدة' : 'New Items', val: summary.newItemsCount },
                  { label: isAr ? 'أصناف موجودة' : 'Existing Items', val: summary.existingMatchedCount },
                  { label: isAr ? 'ستضاف لها كميات' : 'Qty Added Items', val: summary.itemsWithQtyAddedCount },
                  { label: isAr ? 'إجمالي الكميات' : 'Total Quantity', val: summary.totalImportedQuantity },
                  { label: isAr ? 'صفوف مستبعدة' : 'Excluded Rows', val: summary.excludedCount },
                  { label: isAr ? 'الأخطاء الحرجة' : 'Critical Errors', val: summary.errorRowsCount },
                  { label: isAr ? 'تحتاج مراجعة' : 'Needs Review', val: summary.reviewRowsCount },
                ].map((kpi, idx) => (
                  <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="text-[11px] text-slate-500">{kpi.label}</p>
                    <p className="text-lg font-bold font-mono-tabular text-slate-900 mt-1">{kpi.val}</p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 rounded-lg border border-slate-200 p-4 text-xs">
                <div>
                  <span className="text-slate-500">{isAr ? 'الملف:' : 'File:'}</span>{' '}
                  <strong className="text-slate-900">{pdfMeta?.fileName}</strong>
                </div>
                <div>
                  <span className="text-slate-500">{isAr ? 'نوع الترحيل:' : 'Import Mode:'}</span>{' '}
                  <strong className="text-slate-900">
                    {importMode === 'opening_balance'
                      ? isAr ? 'أرصدة افتتاحية (Opening Balances)' : 'Opening Balances'
                      : isAr ? 'وارد جديد (Stock Receipt)' : 'Stock Receiving'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">{isAr ? 'المخزن:' : 'Warehouse:'}</span>{' '}
                  <strong className="text-slate-900">
                    {(() => {
                      const wh = warehouses.find((w) => w.id === warehouseId);
                      return wh ? (isAr ? wh.name_ar : wh.name_en) : '-';
                    })()}
                  </strong>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isAr ? 'ملاحظات على عملية الاستيراد (اختياري)' : 'Import Batch Notes (Optional)'}
                </label>
                <input
                  type="text"
                  value={importNotes}
                  onChange={(e) => setImportNotes(e.target.value)}
                  placeholder={isAr ? 'مثال: جرد مخزن المستلزمات الرئيسي الربع الرابع' : 'Optional audit note'}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 text-xs"
                />
              </div>

              {duplicateWarning.isDuplicateFile && (
                <label className="flex items-center gap-2.5 p-3 rounded-lg border border-amber-300 bg-amber-50 text-xs text-amber-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ackDuplicateWarning}
                    onChange={(e) => setAckDuplicateWarning(e.target.checked)}
                  />
                  <span className="font-semibold">
                    {isAr
                      ? 'أقرّ بأنني راجعت تحذير تكرار الملف وأرغب في ترحيل هذه الكميات كعملية جديدة موثقة.'
                      : 'I acknowledge the duplicate file warning and confirm posting these quantities as a new documented import.'}
                  </span>
                </label>
              )}

              {committing && (
                <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 flex items-center gap-3 text-xs font-semibold text-[#0F3D5E]">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>{commitProgressText || (isAr ? 'جاري التنفيذ...' : 'Committing...')}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={committing}
                  onClick={() => setStage('review')}
                  className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <span>{isAr ? 'العودة لجدول المراجعة' : 'Back to Review Table'}</span>
                </button>

                <button
                  type="button"
                  disabled={
                    committing ||
                    !summary.canCommit ||
                    (duplicateWarning.isDuplicateFile && !ackDuplicateWarning)
                  }
                  onClick={handleCommitImport}
                  className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] rounded-lg bg-[#0F3D5E] text-white text-xs font-bold hover:bg-[#0B2D45] disabled:opacity-50"
                >
                  {committing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <FileCheck2 className="w-4 h-4" />
                  )}
                  <span>
                    {isAr ? 'تأكيد الاستيراد وترحيل الكميات' : 'Confirm Import & Post Quantities'}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* STAGE 4: POST-IMPORT RESULTS & ERROR REPORT */}
          {stage === 'results' && executionResult && (
            <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
                <div className="flex items-start gap-3">
                  {executionResult.status === 'completed' ? (
                    <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      {executionResult.status === 'completed'
                        ? isAr
                          ? `تم تنفيذ وترحيل الاستيراد ${executionResult.importNumber} بنجاح`
                          : `Import ${executionResult.importNumber} Committed Successfully`
                        : isAr
                          ? 'فشل ترحيل الاستيراد (لم يتم تسجيل أي حركات جزئية)'
                          : 'Import Commit Rolled Back (Zero Partial Changes)'}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {executionResult.fileName}
                      {executionResult.linkedReceiptNumber
                        ? ` · ${isAr ? 'إذن الوارد:' : 'Receipt:'} ${executionResult.linkedReceiptNumber}`
                        : ''}
                    </p>
                    {executionResult.errorMessage && (
                      <p className="text-xs font-semibold text-red-700 mt-1">
                        {executionResult.errorMessage}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => exportExecutionReportExcel(executionResult)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 hover:bg-slate-50"
                  >
                    <Download className="w-4 h-4 text-[#1E56A0]" />
                    <span>{isAr ? 'تنزيل تقرير Excel بالأخطاء والنتائج' : 'Download Excel Error & Results Report'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={resetWizard}
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-bold hover:bg-[#0B2D45]"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{isAr ? 'استيراد ملف PDF جديد' : 'Import Another PDF'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] text-slate-500">{isAr ? 'أصناف أضيفت بنجاح' : 'Created & Stocked'}</p>
                  <p className="text-lg font-bold font-mono-tabular text-[#1E56A0]">
                    {executionResult.rows.filter((r) => r.outcome === 'created_and_stocked').length}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] text-slate-500">{isAr ? 'مرتبطة بأصناف موجودة' : 'Linked Existing'}</p>
                  <p className="text-lg font-bold font-mono-tabular text-emerald-700">
                    {executionResult.rows.filter((r) => r.outcome === 'linked_and_stocked').length}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] text-slate-500">{isAr ? 'صفوف مستبعدة' : 'Excluded'}</p>
                  <p className="text-lg font-bold font-mono-tabular text-slate-600">
                    {executionResult.rows.filter((r) => r.outcome === 'excluded').length}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] text-slate-500">{isAr ? 'صفوف فشل استيرادها' : 'Failed'}</p>
                  <p className="text-lg font-bold font-mono-tabular text-red-700">
                    {executionResult.rows.filter((r) => r.outcome === 'failed').length}
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="p-2.5 text-start">{isAr ? 'صف / صفحة' : 'Row / Page'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'الكود' : 'Code'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'الصنف' : 'Item'}</th>
                      <th className="p-2.5 text-end">{isAr ? 'الكمية' : 'Qty'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'النتيجة' : 'Outcome'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'رقم الحركة' : 'Movement #'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'سبب الفشل' : 'Failure Reason'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {executionResult.rows.map((r) => (
                      <tr key={r.rowIndex}>
                        <td className="p-2.5 font-mono-tabular">
                          #{r.rowIndex} · {isAr ? `ص ${r.pdfPage}` : `P${r.pdfPage}`}
                        </td>
                        <td className="p-2.5 font-mono-tabular font-bold">{r.itemCode}</td>
                        <td className="p-2.5">{r.name}</td>
                        <td className="p-2.5 text-end font-mono-tabular">{r.quantity}</td>
                        <td className="p-2.5 font-semibold">
                          {r.outcome === 'created_and_stocked'
                            ? isAr ? 'صنف جديد + حركة' : 'Created & Stocked'
                            : r.outcome === 'linked_and_stocked'
                              ? isAr ? 'مرتبط بموجود + حركة' : 'Linked & Stocked'
                              : r.outcome === 'excluded'
                                ? isAr ? 'مستبعد' : 'Excluded'
                                : isAr ? 'فشل' : 'Failed'}
                        </td>
                        <td className="p-2.5 font-mono-tabular text-slate-600">{r.movementNumber}</td>
                        <td className="p-2.5 text-red-700">{r.errorReason || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: IMPORT HISTORY */}
      {activeTab === 'history' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="text-base font-bold text-slate-900">
              {isAr ? 'سجل عمليات استيراد PDF' : 'PDF Import History'}
            </h3>
            <div className="relative min-w-[240px]">
              <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder={isAr ? 'بحث برقم الاستيراد أو اسم الملف...' : 'Search import # or file name...'}
                className="w-full ps-9 pe-3 py-2 min-h-[40px] rounded-lg border border-slate-200 text-xs"
              />
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-xs border-collapse min-w-[920px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="p-3 text-start">{isAr ? 'رقم الاستيراد' : 'Import Number'}</th>
                  <th className="p-3 text-start">{isAr ? 'اسم الملف' : 'File Name'}</th>
                  <th className="p-3 text-start">{isAr ? 'تاريخ الاستيراد' : 'Import Date'}</th>
                  <th className="p-3 text-start">{isAr ? 'بواسطة' : 'Imported By'}</th>
                  <th className="p-3 text-start">{isAr ? 'نوع الاستيراد' : 'Import Type'}</th>
                  <th className="p-3 text-end">{isAr ? 'عدد الأصناف' : 'Items'}</th>
                  <th className="p-3 text-end">{isAr ? 'إجمالي الكمية' : 'Total Qty'}</th>
                  <th className="p-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                  <th className="p-3 text-center">{isAr ? 'التفاصيل' : 'Details'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredHistory.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-8 text-center text-slate-500">
                      {isAr ? 'لا توجد عمليات استيراد PDF مسجلة حتى الآن' : 'No PDF import history yet'}
                    </td>
                  </tr>
                ) : (
                  filteredHistory.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50/70">
                      <td className="p-3 font-mono-tabular font-bold text-[#0F3D5E]">
                        {b.import_number}
                      </td>
                      <td className="p-3 max-w-[200px] truncate" title={b.file_name}>
                        {b.file_name}
                      </td>
                      <td className="p-3 font-mono-tabular text-slate-600">
                        {new Date(b.created_at).toLocaleString(isAr ? 'ar-EG' : 'en-GB')}
                      </td>
                      <td className="p-3">{b.imported_by_name || '—'}</td>
                      <td className="p-3 font-semibold">
                        {b.import_mode === 'opening_balance'
                          ? isAr ? 'أرصدة افتتاحية' : 'Opening Balance'
                          : isAr ? 'وارد جديد' : 'Receiving'}
                      </td>
                      <td className="p-3 text-end font-mono-tabular font-bold">
                        {b.imported_count || b.total_rows}
                      </td>
                      <td className="p-3 text-end font-mono-tabular font-bold">
                        {Number(b.total_quantity || 0).toLocaleString()}
                      </td>
                      <td className="p-3 font-semibold">
                        <span
                          className={
                            b.status === 'completed'
                              ? 'text-emerald-700'
                              : b.status === 'failed'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }
                        >
                          {b.status === 'completed'
                            ? isAr ? 'مكتمل ومرحّل' : 'Completed'
                            : b.status === 'failed'
                              ? isAr ? 'فشل' : 'Failed'
                              : b.status === 'partial'
                                ? isAr ? 'جزئي' : 'Partial'
                                : isAr ? 'قيد المراجعة' : 'Pending Review'}
                        </span>
                      </td>
                      <td className="p-3 text-center">
                        <button
                          type="button"
                          onClick={() => openHistoryBatchDetails(b)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>{isAr ? 'عرض التفاصيل' : 'Details'}</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: PDF PAGE PREVIEW */}
      <Modal
        open={pagePreviewModalOpen}
        onClose={() => setPagePreviewModalOpen(false)}
        title={
          isAr
            ? `معاينة صفحات ملف PDF (${previewPageNum} / ${pages.length})`
            : `PDF Page Preview (${previewPageNum} / ${pages.length})`
        }
        size="xl"
      >
        {selectedPageObj && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {pages.map((pg) => (
                  <button
                    key={pg.pageNumber}
                    type="button"
                    onClick={() => setPreviewPageNum(pg.pageNumber)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono-tabular font-semibold border ${
                      pg.pageNumber === previewPageNum
                        ? 'bg-[#0F3D5E] text-white border-[#0F3D5E]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {isAr ? `صفحة ${pg.pageNumber}` : `Page ${pg.pageNumber}`}
                  </button>
                ))}
              </div>
              <span className="text-xs text-slate-500">
                {selectedPageObj.method === 'ocr'
                  ? `OCR (${selectedPageObj.ocrConfidence ?? 0}%)`
                  : isAr ? 'استخراج نصي' : 'Text Layer'}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="border border-slate-200 rounded-lg bg-slate-100 p-2 max-h-[65vh] overflow-auto">
                <img
                  src={selectedPageObj.previewDataUrl}
                  alt={`PDF Page ${selectedPageObj.pageNumber}`}
                  className="w-full h-auto rounded border border-slate-200 bg-white"
                />
              </div>
              <div className="border border-slate-200 rounded-lg bg-slate-50 p-3 max-h-[65vh] overflow-auto">
                <p className="text-xs font-bold text-slate-800 mb-2">
                  {isAr ? 'النص المستخرج من الصفحة:' : 'Extracted Page Text:'}
                </p>
                <pre className="text-xs text-slate-700 whitespace-pre-wrap font-sans leading-relaxed">
                  {selectedPageObj.plainText || (isAr ? 'لا يوجد نص مستخرج' : 'No extracted text')}
                </pre>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* MODAL: IMPORT HISTORY DETAILS */}
      <Modal
        open={Boolean(historyDetailBatch)}
        onClose={() => setHistoryDetailBatch(null)}
        title={
          historyDetailBatch
            ? `${isAr ? 'تفاصيل الاستيراد' : 'Import Details'} · ${historyDetailBatch.import_number}`
            : ''
        }
        size="xl"
      >
        {historyDetailBatch && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 rounded-lg border border-slate-200 p-3 text-xs">
              <div>
                <p className="text-[11px] text-slate-500">{isAr ? 'اسم الملف' : 'File Name'}</p>
                <p className="font-bold text-slate-900 truncate">{historyDetailBatch.file_name}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">{isAr ? 'النوع' : 'Mode'}</p>
                <p className="font-semibold text-slate-900">
                  {historyDetailBatch.import_mode === 'opening_balance'
                    ? isAr ? 'أرصدة افتتاحية' : 'Opening Balance'
                    : isAr ? 'وارد جديد' : 'Receiving'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">{isAr ? 'الأصناف / الكمية' : 'Items / Qty'}</p>
                <p className="font-mono-tabular font-bold text-slate-900">
                  {historyDetailBatch.imported_count} / {Number(historyDetailBatch.total_quantity).toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">{isAr ? 'إذن الوارد المرتبط' : 'Linked Receipt'}</p>
                <p className="font-mono-tabular font-bold text-[#0F3D5E]">
                  {historyDetailBatch.linked_receipt_number || '—'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              {historyDetailBatch.storage_path ? (
                <button
                  type="button"
                  onClick={() => openStoredPdfAttachment(historyDetailBatch.storage_path)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{isAr ? 'فتح ملف PDF الأصلي' : 'Open Original PDF'}</span>
                </button>
              ) : (
                <span />
              )}

              <button
                type="button"
                disabled={historyDetailRows.length === 0}
                onClick={() =>
                  exportExecutionReportExcel({
                    importNumber: historyDetailBatch.import_number,
                    fileName: historyDetailBatch.file_name,
                    importMode: historyDetailBatch.import_mode,
                    status: historyDetailBatch.status === 'completed' ? 'completed' : 'failed',
                    linkedReceiptNumber: historyDetailBatch.linked_receipt_number,
                    rows: historyDetailRows.map((hr) => ({
                      rowIndex: hr.row_index,
                      pdfPage: hr.pdf_page,
                      itemCode: hr.item_code || hr.items?.item_code || '-',
                      name: hr.name_ar || hr.name_en || hr.items?.name_ar || '-',
                      category: hr.mapped_category || hr.raw_category || '-',
                      unit: hr.unit_of_measure || hr.items?.unit_of_measure || '-',
                      quantity: Number(hr.quantity),
                      outcome:
                        hr.row_status === 'linked_and_stocked'
                          ? 'linked_and_stocked'
                          : hr.row_status === 'excluded'
                            ? 'excluded'
                            : hr.row_status === 'failed'
                              ? 'failed'
                              : 'created_and_stocked',
                      movementNumber: hr.movement_number || '-',
                      errorReason: hr.error_message || '',
                    })),
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5 text-[#1E56A0]" />
                <span>{isAr ? 'تنزيل تقرير Excel' : 'Export Excel Report'}</span>
              </button>
            </div>

            {historyRowsLoading ? (
              <div className="py-10 text-center text-xs text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2" />
                {isAr ? 'جاري تحميل صفوف العملية...' : 'Loading import rows...'}
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[55vh] rounded-lg border border-slate-200">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                    <tr>
                      <th className="p-2.5 text-start">{isAr ? 'صف / ص' : 'Row / Pg'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'الكود' : 'Code'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'الصنف' : 'Item'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'التصنيف' : 'Category'}</th>
                      <th className="p-2.5 text-end">{isAr ? 'الكمية' : 'Qty'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'رقم الحركة' : 'Movement #'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {historyDetailRows.map((hr) => (
                      <tr key={hr.id}>
                        <td className="p-2.5 font-mono-tabular">
                          #{hr.row_index} · P{hr.pdf_page}
                        </td>
                        <td className="p-2.5 font-mono-tabular font-bold">
                          {hr.item_code || hr.items?.item_code || '-'}
                        </td>
                        <td className="p-2.5">
                          {hr.name_ar || hr.name_en || hr.items?.name_ar || '-'}
                        </td>
                        <td className="p-2.5">{hr.mapped_category || hr.raw_category || '-'}</td>
                        <td className="p-2.5 text-end font-mono-tabular font-bold">
                          {Number(hr.quantity)}
                        </td>
                        <td className="p-2.5 font-semibold">
                          {hr.row_status === 'linked_and_stocked'
                            ? isAr ? 'ربط بصنف موجود' : 'Linked Existing'
                            : hr.row_status === 'created_and_stocked'
                              ? isAr ? 'صنف جديد + رصيد' : 'Created & Stocked'
                              : hr.row_status === 'excluded'
                                ? isAr ? 'مستبعد' : 'Excluded'
                                : hr.row_status === 'failed'
                                  ? isAr ? 'فشل' : 'Failed'
                                  : isAr ? 'معلق' : 'Pending'}
                        </td>
                        <td className="p-2.5 font-mono-tabular text-slate-600">
                          {hr.movement_number || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
