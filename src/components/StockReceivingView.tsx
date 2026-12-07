import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  FileUp,
  Paperclip,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Save,
  ScanLine,
  Send,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  Item,
  ReceiptAttachment,
  ReceiptStatus,
  StockMovement,
  StockReceipt,
  StockReceiptItem,
  StorageLocation,
  Supplier,
  UserProfile,
  Warehouse,
} from '../types/erp';
import { RECEIPT_STATUS_LABELS, UI_TEXT, type Language } from '../lib/i18n';
import { canApproveDocument, hasPermission } from '../lib/permissions';
import { canPrintOfficialDocument } from '../lib/printDocumentLogic';
import { validateStockReceiptForPosting } from '../lib/inventoryRules';
import { openPrivateAttachment, uploadPrivateAttachment } from '../lib/attachments';
import { recordAuditLog } from '../lib/auditService';
import type { NavigationIntent } from '../lib/erpUiLogic';
import { BarcodeScannerModal } from './BarcodeTools';
import { UnifiedOfficialDocumentModal } from './print/InventoryDocumentTemplates';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { StatusBadge } from './ui/StatusBadge';
import { DocumentDetailModal } from './ui/DocumentDetailModal';
import type { TimelineStep } from './ui/DocumentTimeline';
import { ConfirmDialog } from './ui/ConfirmDialog';

interface StockReceivingViewProps {
  lang: Language;
  supabase: SupabaseClient;
  userProfile: UserProfile;
  warehouses: Warehouse[];
  storageLocations: StorageLocation[];
  suppliers: Supplier[];
  items: Item[];
  receipts: StockReceipt[];
  movements?: StockMovement[];
  hospitalLogoDataUrl?: string | null;
  navigationIntent?: NavigationIntent | null;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
}

function emptyLine(): StockReceiptItem {
  return {
    item_id: '',
    quantity: 1,
    unit: '',
    conversion_factor: 1,
    batch_number: '',
    expiry_date: null,
    serial_number: '',
    storage_location_id: null,
    accepted_quantity: 1,
    rejected_quantity: 0,
    rejection_reason: '',
  };
}

type WizardStep = 1 | 2 | 3 | 4 | 5;

export function StockReceivingView({
  lang,
  supabase,
  userProfile,
  warehouses,
  storageLocations,
  suppliers,
  items,
  receipts,
  movements = [],
  hospitalLogoDataUrl,
  navigationIntent,
  onRefresh,
  onNotify,
}: StockReceivingViewProps) {
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];
  const canCreate = hasPermission(userProfile.role, 'create_receipt');
  const canPost = hasPermission(userProfile.role, 'post_receipt');
  const canReverse = hasPermission(userProfile.role, 'reverse_receipt');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ReceiptStatus>('all');

  // Guided 5-Step Form Wizard
  const [formOpen, setFormOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<WizardStep>(1);
  const [editingReceipt, setEditingReceipt] = useState<StockReceipt | null>(null);
  const [saving, setSaving] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);

  const [receiptDate, setReceiptDate] = useState(new Date().toISOString().slice(0, 10));
  const [supplierId, setSupplierId] = useState('');
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? '');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [attachments, setAttachments] = useState<ReceiptAttachment[]>([]);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [lines, setLines] = useState<StockReceiptItem[]>([emptyLine()]);

  // Detail / Print / Confirm Modal
  const [detailReceipt, setDetailReceipt] = useState<StockReceipt | null>(null);
  const [printReceipt, setPrintReceipt] = useState<StockReceipt | null>(null);
  const [printReversalMovement, setPrintReversalMovement] = useState<StockMovement | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [scannerLineIdx, setScannerLineIdx] = useState<number | null>(null);

  const [confirmState, setConfirmState] = useState<{
    mode: 'submit' | 'approve' | 'reject' | 'post' | 'reverse';
    receipt: StockReceipt;
  } | null>(null);

  const itemsMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const activeSuppliers = useMemo(() => suppliers.filter((s) => s.status === 'active'), [suppliers]);
  const activeItems = useMemo(() => items.filter((i) => i.status === 'active'), [items]);

  // Handle deep-link navigation intent
  useEffect(() => {
    if (!navigationIntent || navigationIntent.section !== 'receiving') return;
    if (navigationIntent.filterStatus) {
      setStatusFilter(navigationIntent.filterStatus as ReceiptStatus);
    }
    if (navigationIntent.entityType === 'receipt' && navigationIntent.entityId) {
      const target = receipts.find((r) => r.id === navigationIntent.entityId);
      if (target) setDetailReceipt(target);
    }
  }, [navigationIntent, receipts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return receipts.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.receipt_number.toLowerCase().includes(q) ||
        (r.reference_number || '').toLowerCase().includes(q) ||
        (r.suppliers?.name || '').toLowerCase().includes(q)
      );
    });
  }, [receipts, search, statusFilter]);

  const openCreate = () => {
    setEditingReceipt(null);
    setWizardStep(1);
    setReceiptDate(new Date().toISOString().slice(0, 10));
    setSupplierId(activeSuppliers[0]?.id ?? '');
    setWarehouseId(warehouses[0]?.id ?? '');
    setReferenceNumber('');
    setNotes('');
    setAttachments([]);
    setLines([emptyLine()]);
    setFormDirty(false);
    setFormOpen(true);
  };

  const openEdit = (r: StockReceipt) => {
    setEditingReceipt(r);
    setWizardStep(1);
    setReceiptDate(r.receipt_date);
    setSupplierId(r.supplier_id || '');
    setWarehouseId(r.warehouse_id);
    setReferenceNumber(r.reference_number || '');
    setNotes(r.notes || '');
    setAttachments(r.attachments ?? []);
    setLines(
      (r.stock_receipt_items ?? []).map((li) => ({
        ...li,
        expiry_date: li.expiry_date || null,
        storage_location_id: li.storage_location_id || null,
      }))
    );
    setFormDirty(false);
    setFormOpen(true);
  };

  const requestCloseForm = () => {
    if (formDirty) {
      setDiscardDialogOpen(true);
    } else {
      setFormOpen(false);
    }
  };

  const handleLineItemChange = (index: number, itemId: string) => {
    const item = itemsMap.get(itemId);
    setFormDirty(true);
    setLines((prev) =>
      prev.map((row, idx) =>
        idx === index
          ? {
              ...row,
              item_id: itemId,
              unit: item?.unit_of_measure ?? '',
              conversion_factor: 1,
            }
          : row
      )
    );
  };

  const handleLineUnitChange = (index: number, unitName: string) => {
    setFormDirty(true);
    setLines((prev) =>
      prev.map((row, idx) => {
        if (idx !== index) return row;
        const item = itemsMap.get(row.item_id);
        const unitObj = item?.item_units?.find((u) => u.unit_name === unitName);
        return {
          ...row,
          unit: unitName,
          conversion_factor: unitObj ? Number(unitObj.conversion_factor) : 1,
        };
      })
    );
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFile(true);
    try {
      const att = await uploadPrivateAttachment(supabase, file, 'receipts');
      setAttachments((prev) => [...prev, att]);
      setFormDirty(true);
      onNotify('success', isAr ? 'تم إرفاق الملف بنجاح' : 'Attachment uploaded');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'File upload failed');
    } finally {
      setUploadingFile(false);
      e.target.value = '';
    }
  };

  const handleBarcodeScan = (code: string) => {
    if (scannerLineIdx === null) return;
    const clean = code.trim().toLowerCase();
    const matched = activeItems.find(
      (it) =>
        it.item_code.toLowerCase() === clean ||
        it.barcode.toLowerCase() === clean ||
        it.item_units?.some((u) => (u.barcode || '').toLowerCase() === clean)
    );
    if (!matched) {
      onNotify('warning', isAr ? `لم يتم العثور على صنف بالباركود: ${code}` : `No item matches barcode: ${code}`);
      return;
    }
    handleLineItemChange(scannerLineIdx, matched.id);
    setScannerLineIdx(null);
  };

  const validateWizardStep = (step: WizardStep): boolean => {
    if (step >= 1 && (!supplierId || !warehouseId || !receiptDate)) {
      onNotify('error', isAr ? 'يرجى تحديد التاريخ والمورد والمخزن أولاً' : 'Date, supplier, and warehouse are required');
      return false;
    }
    const validLines = lines.filter((l) => l.item_id);
    if (step >= 2 && validLines.length === 0) {
      onNotify('error', isAr ? 'اختر صنفاً واحداً على الأقل' : 'Select at least one item');
      return false;
    }
    if (step >= 3) {
      for (let i = 0; i < validLines.length; i += 1) {
        const l = validLines[i];
        const item = itemsMap.get(l.item_id);
        if (l.quantity <= 0) {
          onNotify('error', isAr ? `السطر ${i + 1}: الكمية يجب أن تكون أكبر من صفر` : `Line ${i + 1}: Quantity must be > 0`);
          return false;
        }
        if (Math.abs(l.accepted_quantity + l.rejected_quantity - l.quantity) > 0.0001) {
          onNotify(
            'error',
            isAr
              ? `السطر ${i + 1}: المقبول + المرفوض يجب أن يساوي الكمية الكلية`
              : `Line ${i + 1}: Accepted + Rejected must equal Quantity`
          );
          return false;
        }
        if (l.rejected_quantity > 0 && !l.rejection_reason.trim()) {
          onNotify(
            'error',
            isAr ? `السطر ${i + 1}: سبب الرفض مطلوب للكمية المرفوضة` : `Line ${i + 1}: Rejection reason required`
          );
          return false;
        }
        if (item?.is_batch_tracked && !l.batch_number.trim()) {
          onNotify(
            'error',
            isAr ? `السطر ${i + 1}: رقم التشغيلة إلزامي لهذا الصنف` : `Line ${i + 1}: Batch number required`
          );
          return false;
        }
        if (item?.is_expiry_tracked && !l.expiry_date) {
          onNotify(
            'error',
            isAr ? `السطر ${i + 1}: تاريخ الصلاحية إلزامي لهذا الصنف` : `Line ${i + 1}: Expiry date required`
          );
          return false;
        }
        if (item?.is_serialized && l.accepted_quantity > 0 && !l.serial_number.trim()) {
          onNotify(
            'error',
            isAr ? `السطر ${i + 1}: الرقم التسلسلي إلزامي لهذا الصنف` : `Line ${i + 1}: Serial number required`
          );
          return false;
        }
      }
    }
    return true;
  };

  const saveReceipt = async (targetStatus: 'draft' | 'pending_approval') => {
    if (!canCreate) return;
    if (!validateWizardStep(targetStatus === 'pending_approval' ? 3 : 2)) return;
    const validLines = lines.filter((l) => l.item_id);

    setSaving(true);
    try {
      let receiptId = editingReceipt?.id;
      let receiptNum = editingReceipt?.receipt_number;

      if (editingReceipt) {
        const { error } = await supabase
          .from('stock_receipts')
          .update({
            receipt_date: receiptDate,
            supplier_id: supplierId,
            warehouse_id: warehouseId,
            reference_number: referenceNumber.trim(),
            notes: notes.trim(),
            attachments,
            status: targetStatus,
            rejection_reason: '',
          })
          .eq('id', editingReceipt.id);
        if (error) throw error;

        const { error: delErr } = await supabase
          .from('stock_receipt_items')
          .delete()
          .eq('receipt_id', editingReceipt.id);
        if (delErr) throw delErr;
      } else {
        const { data: genNum, error: numErr } = await supabase.rpc('generate_receipt_number');
        if (numErr) throw numErr;
        receiptNum = String(genNum);

        const { data: inserted, error: insErr } = await supabase
          .from('stock_receipts')
          .insert({
            receipt_number: receiptNum,
            receipt_date: receiptDate,
            supplier_id: supplierId,
            warehouse_id: warehouseId,
            reference_number: referenceNumber.trim(),
            received_by: userProfile.id,
            created_by: userProfile.id,
            notes: notes.trim(),
            attachments,
            status: targetStatus,
          })
          .select()
          .single();
        if (insErr) throw insErr;
        receiptId = inserted.id;
      }

      const linePayloads = validLines.map((l) => ({
        receipt_id: receiptId,
        item_id: l.item_id,
        quantity: Number(l.quantity),
        unit: l.unit,
        conversion_factor: Number(l.conversion_factor || 1),
        batch_number: l.batch_number.trim(),
        expiry_date: l.expiry_date || null,
        serial_number: l.serial_number.trim(),
        storage_location_id: l.storage_location_id || null,
        accepted_quantity: Number(l.accepted_quantity),
        rejected_quantity: Number(l.rejected_quantity),
        rejection_reason: l.rejection_reason.trim(),
      }));

      const { error: itemsErr } = await supabase.from('stock_receipt_items').insert(linePayloads);
      if (itemsErr) throw itemsErr;

      await recordAuditLog(supabase, userProfile, {
        action: editingReceipt ? 'UPDATE_RECEIPT' : 'CREATE_RECEIPT',
        documentType: 'stock_receipt',
        documentId: receiptId,
        documentNumber: receiptNum,
        newValues: { status: targetStatus, lines: linePayloads.length },
        details: `Saved stock receipt ${receiptNum} as ${targetStatus}`,
      });

      onNotify(
        'success',
        targetStatus === 'pending_approval'
          ? isAr ? `تم إرسال المستند ${receiptNum} للاعتماد` : `Receipt ${receiptNum} submitted for approval`
          : isAr ? `تم حفظ المسودة ${receiptNum}` : `Draft ${receiptNum} saved`
      );
      setFormDirty(false);
      setFormOpen(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Save receipt failed');
    } finally {
      setSaving(false);
    }
  };

  const executeConfirmAction = async (reason: string) => {
    if (!confirmState) return;
    const { mode, receipt: r } = confirmState;
    setActionBusy(true);
    try {
      if (mode === 'submit') {
        const { error } = await supabase
          .from('stock_receipts')
          .update({ status: 'pending_approval' })
          .eq('id', r.id);
        if (error) throw error;
        await recordAuditLog(supabase, userProfile, {
          action: 'SUBMIT_RECEIPT',
          documentType: 'stock_receipt',
          documentId: r.id,
          documentNumber: r.receipt_number,
          oldValues: { status: r.status },
          newValues: { status: 'pending_approval' },
          details: `Submitted receipt ${r.receipt_number} for approval`,
        });
        onNotify('success', isAr ? 'تم إرسال المستند للاعتماد' : 'Submitted for approval');
      } else if (mode === 'approve' || mode === 'reject') {
        const decision = mode === 'approve' ? 'approved' : 'rejected';
        const { error } = await supabase.rpc('approve_stock_receipt', {
          p_receipt_id: r.id,
          p_decision: decision,
          p_reason: reason.trim(),
        });
        if (error) throw error;
        onNotify(
          'success',
          decision === 'approved'
            ? isAr ? `تم اعتماد المستند ${r.receipt_number}` : `Receipt ${r.receipt_number} approved`
            : isAr ? `تم رفض المستند ${r.receipt_number}` : `Receipt ${r.receipt_number} rejected`
        );
      } else if (mode === 'post') {
        const validation = validateStockReceiptForPosting(r, itemsMap);
        if (!validation.valid) {
          onNotify('error', validation.errors[0]);
          setActionBusy(false);
          return;
        }
        const { error } = await supabase.rpc('post_stock_receipt', { p_receipt_id: r.id });
        if (error) throw error;
        onNotify(
          'success',
          isAr
            ? `تم ترحيل الوارد ${r.receipt_number} وتحديث أرصدة المخزون بنجاح`
            : `Receipt ${r.receipt_number} posted to inventory`
        );
      } else if (mode === 'reverse') {
        const { error } = await supabase.rpc('reverse_stock_receipt', {
          p_receipt_id: r.id,
          p_reason: reason.trim(),
        });
        if (error) throw error;
        onNotify(
          'success',
          isAr
            ? `تم عكس المستند ${r.receipt_number} بمستند عكسي في سجل الحركات`
            : `Receipt ${r.receipt_number} reversed cleanly`
        );
      }
      setConfirmState(null);
      setDetailReceipt(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Operation failed');
    } finally {
      setActionBusy(false);
    }
  };

  const approvalCheckForDetail = detailReceipt
    ? canApproveDocument({
        currentUserId: userProfile.id,
        currentUserRole: userProfile.role,
        createdBy: detailReceipt.created_by,
        receivedBy: detailReceipt.received_by,
      })
    : { allowed: false };

  const columns: DataTableColumn<StockReceipt>[] = [
    {
      key: 'receipt_number',
      header: isAr ? 'رقم المستند' : 'Receipt #',
      sortable: true,
      sortValue: (r) => r.receipt_number,
      exportValue: (r) => r.receipt_number,
      render: (r) => <span className="font-mono-tabular font-bold text-[#0F3D5E]">{r.receipt_number}</span>,
    },
    {
      key: 'receipt_date',
      header: isAr ? 'التاريخ' : 'Date',
      sortable: true,
      sortValue: (r) => r.receipt_date,
      exportValue: (r) => r.receipt_date,
      render: (r) => <span className="font-mono-tabular text-xs text-slate-600">{r.receipt_date}</span>,
    },
    {
      key: 'supplier',
      header: isAr ? 'المورد' : 'Supplier',
      sortable: true,
      sortValue: (r) => r.suppliers?.name || '',
      exportValue: (r) => r.suppliers?.name || '',
      render: (r) => <span className="font-semibold text-slate-900">{r.suppliers?.name || '-'}</span>,
    },
    {
      key: 'reference_number',
      header: isAr ? 'الرقم المرجعي' : 'Reference #',
      sortable: true,
      sortValue: (r) => r.reference_number || '',
      exportValue: (r) => r.reference_number || '',
      render: (r) => <span className="font-mono-tabular text-xs text-slate-600">{r.reference_number || '-'}</span>,
    },
    {
      key: 'lines',
      header: isAr ? 'البنود' : 'Lines',
      align: 'end',
      sortable: true,
      sortValue: (r) => r.stock_receipt_items?.length ?? 0,
      exportValue: (r) => r.stock_receipt_items?.length ?? 0,
      render: (r) => <span className="font-mono-tabular font-semibold text-slate-800">{r.stock_receipt_items?.length ?? 0}</span>,
    },
    {
      key: 'status',
      header: t.status,
      sortable: true,
      sortValue: (r) => r.status,
      exportValue: (r) => RECEIPT_STATUS_LABELS[r.status][lang],
      render: (r) => <StatusBadge domain="receipt" status={r.status} lang={lang} />,
    },
    {
      key: 'actions',
      header: t.actions,
      align: 'end',
      render: (r) => (
        <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => setDetailReceipt(r)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800 whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{isAr ? 'عرض' : 'View'}</span>
          </button>
          {canPrintOfficialDocument({
            role: userProfile.role,
            docType: 'stock_receipt',
            status: r.status,
          }).allowed && (
            <button
              type="button"
              onClick={() => setPrintReceipt(r)}
              title={isAr ? 'طباعة / PDF' : 'Print / PDF'}
              aria-label={`Print ${r.receipt_number}`}
              className="p-2 rounded-lg text-[#0F3D5E] hover:bg-slate-100"
            >
              <Printer className="w-4 h-4" />
            </button>
          )}
          {canCreate && (r.status === 'draft' || r.status === 'rejected') && (
            <button
              type="button"
              onClick={() => openEdit(r)}
              className="p-2 rounded-lg text-slate-600 hover:bg-slate-100"
              aria-label={`Edit ${r.receipt_number}`}
            >
              <Pencil className="w-4 h-4" />
            </button>
          )}
        </div>
      ),
    },
  ];

  // Wizard Summary Calculations
  const validWizardLines = lines.filter((l) => l.item_id);
  const totalWizardQty = validWizardLines.reduce((s, l) => s + (Number(l.quantity) || 0), 0);
  const totalWizardAccepted = validWizardLines.reduce((s, l) => s + (Number(l.accepted_quantity) || 0), 0);
  const totalWizardRejected = validWizardLines.reduce((s, l) => s + (Number(l.rejected_quantity) || 0), 0);
  const selectedSupplier = suppliers.find((s) => s.id === supplierId);
  const selectedWarehouse = warehouses.find((w) => w.id === warehouseId);

  const wizardSteps: Array<{ step: WizardStep; title: string }> = [
    { step: 1, title: isAr ? '1. بيانات المستند' : '1. Document Info' },
    { step: 2, title: isAr ? '2. اختيار الأصناف' : '2. Select Items' },
    { step: 3, title: isAr ? '3. الكميات والتشغيلات' : '3. Quantities & Batches' },
    { step: 4, title: isAr ? '4. مراجعة المستند' : '4. Review Document' },
    { step: 5, title: isAr ? '5. الاعتماد والحفظ' : '5. Submit / Draft' },
  ];

  const detailTimeline: TimelineStep[] = detailReceipt
    ? [
        {
          key: 'draft',
          label: isAr ? 'إنشاء المستند' : 'Created',
          state: 'completed',
          actor: detailReceipt.receiver?.full_name_ar || detailReceipt.receiver?.email,
          timestamp: detailReceipt.created_at,
        },
        {
          key: 'submitted',
          label: isAr ? 'إرسال للاعتماد' : 'Submitted',
          state:
            detailReceipt.status === 'draft'
              ? 'current'
              : 'completed',
        },
        {
          key: 'approved',
          label:
            detailReceipt.status === 'rejected'
              ? isAr ? 'مرفوض' : 'Rejected'
              : isAr ? 'مراجعة واعتماد' : 'Approved',
          state:
            detailReceipt.status === 'rejected'
              ? 'rejected'
              : detailReceipt.status === 'approved' || detailReceipt.status === 'posted' || detailReceipt.status === 'cancelled'
              ? 'completed'
              : detailReceipt.status === 'pending_approval'
              ? 'current'
              : 'upcoming',
          timestamp: detailReceipt.approved_at,
        },
        {
          key: 'posted',
          label:
            detailReceipt.status === 'cancelled'
              ? isAr ? 'معكوس بمستند عكسي' : 'Reversed'
              : isAr ? 'ترحيل للمخزون' : 'Posted',
          state:
            detailReceipt.status === 'cancelled'
              ? 'rejected'
              : detailReceipt.status === 'posted'
              ? 'completed'
              : detailReceipt.status === 'approved'
              ? 'current'
              : 'upcoming',
          timestamp: detailReceipt.posted_at,
        },
      ]
    : [];

  return (
    <div className="space-y-4">
      <DataTable
        tableId="stock_receipts"
        lang={lang}
        rows={filtered}
        columns={columns}
        getRowId={(r) => r.id}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={isAr ? 'بحث برقم المستند أو المورد أو المرجع...' : 'Search receipt #, supplier, ref...'}
        defaultSortKey="receipt_date"
        defaultSortDir="desc"
        exportFileName="aast_stock_receipts"
        exportSheetName="StockReceipts"
        onRowClick={(r) => setDetailReceipt(r)}
        emptyTitle={isAr ? 'لا توجد مستندات وارد مسجلة' : 'No stock receipts recorded yet'}
        emptyDescription={
          isAr
            ? 'ابدأ بتسجيل إذن استلام وارد جديد لتوريد الأصناف من الموردين وتطبيق دورة الاعتماد.'
            : 'Create a new stock receipt voucher to inspect supplier deliveries and post stock.'
        }
        emptyActionLabel={canCreate ? (isAr ? 'إنشاء مستند وارد' : 'New Stock Receipt') : undefined}
        onEmptyAction={canCreate ? openCreate : undefined}
        filterSlot={
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | ReceiptStatus)}
            className="px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-800"
          >
            <option value="all">{isAr ? 'جميع الحالات' : 'All Statuses'}</option>
            {(Object.keys(RECEIPT_STATUS_LABELS) as ReceiptStatus[]).map((st) => (
              <option key={st} value={st}>
                {RECEIPT_STATUS_LABELS[st][lang]}
              </option>
            ))}
          </select>
        }
        toolbarExtraSlot={
          canCreate ? (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46] transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{isAr ? 'إنشاء مستند وارد' : 'New Stock Receipt'}</span>
            </button>
          ) : null
        }
      />

      {/* 5-Step Guided Receiving Wizard Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto no-print">
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-6xl w-full my-6 flex flex-col max-h-[93vh] overflow-hidden">
            {/* Wizard Header */}
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0 bg-white">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900">
                  {editingReceipt
                    ? `${isAr ? 'تعديل مستند الوارد' : 'Edit Stock Receipt'} · ${editingReceipt.receipt_number}`
                    : isAr ? 'معالج إنشاء مستند وارد جديد' : 'New Stock Receipt Wizard'}
                </h3>
                <p className="text-xs text-slate-500">
                  {isAr
                    ? 'سير عمل منظم من 5 خطوات لضمان دقة التشغيلات وتواريخ الصلاحية قبل الاعتماد'
                    : '5-step guided receiving workflow validating batch, expiry, and quality acceptance'}
                </p>
              </div>
              <button
                type="button"
                onClick={requestCloseForm}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label={t.close}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Stepper Header */}
            <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 overflow-x-auto shrink-0">
              <div className="flex items-center gap-2 min-w-max">
                {wizardSteps.map((s) => {
                  const isActive = wizardStep === s.step;
                  const isDone = wizardStep > s.step;
                  return (
                    <button
                      key={s.step}
                      type="button"
                      onClick={() => {
                        if (s.step < wizardStep || validateWizardStep((s.step - 1 || 1) as WizardStep)) {
                          setWizardStep(s.step);
                        }
                      }}
                      className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-[#0F3D5E] text-white border-[#0F3D5E]'
                          : isDone
                          ? 'bg-teal-50 text-teal-800 border-teal-200'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {isDone && <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" />}
                      <span>{s.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Body: 8 cols Wizard Step + 4 cols Sticky Summary */}
            <div className="flex-1 overflow-y-auto p-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-8 space-y-5">
                  {/* Step 1: Document Info */}
                  {wizardStep === 1 && (
                    <div className="space-y-4">
                      <h4 className="text-sm font-bold text-slate-900">
                        {isAr ? 'الخطوة 1: البيانات الأساسية للمستند' : 'Step 1: Document Information'}
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                            {isAr ? 'تاريخ الاستلام *' : 'Receipt Date *'}
                          </label>
                          <input
                            type="date"
                            value={receiptDate}
                            onChange={(e) => {
                              setReceiptDate(e.target.value);
                              setFormDirty(true);
                            }}
                            className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 font-mono-tabular"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                            {isAr ? 'الرقم المرجعي / إذن التوريد' : 'Reference / Delivery Note #'}
                          </label>
                          <input
                            type="text"
                            value={referenceNumber}
                            onChange={(e) => {
                              setReferenceNumber(e.target.value);
                              setFormDirty(true);
                            }}
                            placeholder={isAr ? 'مثال: INV-2026-041' : 'e.g. INV-2026-041'}
                            className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 font-mono-tabular"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                            {isAr ? 'المورد *' : 'Supplier *'}
                          </label>
                          <select
                            value={supplierId}
                            onChange={(e) => {
                              setSupplierId(e.target.value);
                              setFormDirty(true);
                            }}
                            className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 bg-white"
                          >
                            <option value="">{isAr ? '-- اختر المورد --' : '-- Select Supplier --'}</option>
                            {activeSuppliers.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name} ({s.supplier_code})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                            {isAr ? 'المخزن المستلم *' : 'Receiving Warehouse *'}
                          </label>
                          <select
                            value={warehouseId}
                            onChange={(e) => {
                              setWarehouseId(e.target.value);
                              setFormDirty(true);
                            }}
                            className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 bg-white"
                          >
                            {warehouses.map((w) => (
                              <option key={w.id} value={w.id}>
                                {isAr ? w.name_ar : w.name_en}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          {isAr ? 'ملاحظات المستند' : 'Document Notes'}
                        </label>
                        <textarea
                          rows={3}
                          value={notes}
                          onChange={(e) => {
                            setNotes(e.target.value);
                            setFormDirty(true);
                          }}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                        />
                      </div>

                      <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-700">
                            {isAr ? 'المرفقات والفواتير (Supabase Storage)' : 'Attachments & Invoices'}
                          </span>
                          <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                            <Upload className="w-4 h-4 text-[#0F3D5E]" />
                            <span>
                              {uploadingFile
                                ? isAr ? 'جاري الرفع...' : 'Uploading...'
                                : isAr ? 'رفع ملف أو صورة' : 'Upload File'}
                            </span>
                            <input
                              type="file"
                              accept="image/*,.pdf,.doc,.docx,.xlsx"
                              disabled={uploadingFile}
                              onChange={handleFileUpload}
                              className="hidden"
                            />
                          </label>
                        </div>
                        {attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {attachments.map((att, idx) => (
                              <span
                                key={idx}
                                className="inline-flex items-center gap-2 text-xs text-slate-700 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200"
                              >
                                <Paperclip className="w-3.5 h-3.5 text-[#1E56A0]" />
                                <span className="truncate max-w-[200px]">{att.name}</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAttachments((prev) => prev.filter((_, i) => i !== idx));
                                    setFormDirty(true);
                                  }}
                                  className="text-red-600 hover:text-red-800"
                                  aria-label={isAr ? 'حذف المرفق' : 'Remove attachment'}
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Step 2: Select Items */}
                  {wizardStep === 2 && (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-sm font-bold text-slate-900">
                          {isAr ? 'الخطوة 2: اختيار الأصناف ووحدات الاستلام' : 'Step 2: Select Items & Units'}
                        </h4>
                        <button
                          type="button"
                          onClick={() => {
                            setLines((prev) => [...prev, emptyLine()]);
                            setFormDirty(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#0F3D5E] text-xs font-semibold text-[#0F3D5E] hover:bg-[#EFF6FF]"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{isAr ? 'إضافة صنف' : 'Add Line'}</span>
                        </button>
                      </div>

                      <div className="space-y-3">
                        {lines.map((line, idx) => {
                          const selectedItem = itemsMap.get(line.item_id);
                          const availableUnits = selectedItem?.item_units?.length
                            ? selectedItem.item_units
                            : selectedItem
                            ? [{ unit_name: selectedItem.unit_of_measure, conversion_factor: 1 }]
                            : [];
                          return (
                            <div key={idx} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                              <div className="sm:col-span-7 flex items-end gap-1.5">
                                <div className="flex-1">
                                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                                    {isAr ? `الصنف #${idx + 1} *` : `Item #${idx + 1} *`}
                                  </label>
                                  <select
                                    value={line.item_id}
                                    onChange={(e) => handleLineItemChange(idx, e.target.value)}
                                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                                  >
                                    <option value="">{isAr ? '-- اختر الصنف --' : '-- Select Item --'}</option>
                                    {activeItems.map((it) => (
                                      <option key={it.id} value={it.id}>
                                        {it.item_code} · {isAr ? it.name_ar : it.name_en}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setScannerLineIdx(idx)}
                                  title={isAr ? 'مسح باركود الصنف' : 'Scan Barcode'}
                                  className="p-2.5 rounded-lg border border-slate-300 bg-white text-[#0F3D5E] hover:bg-slate-50"
                                >
                                  <ScanLine className="w-4 h-4" />
                                </button>
                              </div>

                              <div className="sm:col-span-4">
                                <label className="block text-xs font-semibold text-slate-700 mb-1">
                                  {isAr ? 'وحدة الاستلام' : 'Receiving Unit'}
                                </label>
                                <select
                                  value={line.unit}
                                  disabled={!selectedItem}
                                  onChange={(e) => handleLineUnitChange(idx, e.target.value)}
                                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white disabled:bg-slate-100"
                                >
                                  {availableUnits.map((u) => (
                                    <option key={u.unit_name} value={u.unit_name}>
                                      {u.unit_name} (×{u.conversion_factor})
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="sm:col-span-1 flex justify-end">
                                {lines.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setLines((prev) => prev.filter((_, i) => i !== idx));
                                      setFormDirty(true);
                                    }}
                                    className="p-2 text-red-600 hover:bg-red-50 rounded-lg"
                                    aria-label="Remove line"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Step 3: Quantities & Batches */}
                  {wizardStep === 3 && (
                    <div className="space-y-4">
                      <h4 className="text-sm font-bold text-slate-900">
                        {isAr ? 'الخطوة 3: الكميات والفحص والتشغيلات وتواريخ الصلاحية' : 'Step 3: Quantities, Acceptance & Batches'}
                      </h4>

                      <div className="space-y-3">
                        {lines.map((line, idx) => {
                          if (!line.item_id) return null;
                          const selectedItem = itemsMap.get(line.item_id);
                          const whLocations = storageLocations.filter((loc) => loc.warehouse_id === warehouseId);

                          return (
                            <div key={idx} className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
                                <span className="text-sm font-bold text-slate-900">
                                  <span className="font-mono-tabular text-[#0F3D5E]">{selectedItem?.item_code}</span> ·{' '}
                                  {selectedItem ? (isAr ? selectedItem.name_ar : selectedItem.name_en) : ''} ({line.unit})
                                </span>
                                <span className="text-xs text-slate-500">
                                  {selectedItem?.is_batch_tracked && (isAr ? 'يتطلب تشغيلة' : 'Batch Required')}
                                  {selectedItem?.is_expiry_tracked && (isAr ? ' · يتطلب صلاحية' : ' · Expiry Required')}
                                  {selectedItem?.is_serialized && (isAr ? ' · يتطلب سيريال' : ' · Serial Required')}
                                </span>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <div>
                                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                                    {isAr ? 'الكمية الواردة *' : 'Total Qty *'}
                                  </label>
                                  <input
                                    type="number"
                                    min="0.001"
                                    step="0.001"
                                    value={line.quantity}
                                    onChange={(e) => {
                                      const qty = Number(e.target.value) || 0;
                                      setFormDirty(true);
                                      setLines((prev) =>
                                        prev.map((r, i) =>
                                          i === idx
                                            ? {
                                                ...r,
                                                quantity: qty,
                                                accepted_quantity: Math.max(0, qty - r.rejected_quantity),
                                              }
                                            : r
                                        )
                                      );
                                    }}
                                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 font-mono-tabular bg-white"
                                  />
                                </div>
                                <div>
                                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                                    {isAr ? 'الكمية المقبولة' : 'Accepted Qty'}
                                  </label>
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.001"
                                    value={line.accepted_quantity}
                                    onChange={(e) => {
                                      const acc = Number(e.target.value) || 0;
                                      setFormDirty(true);
                                      setLines((prev) =>
                                        prev.map((r, i) =>
                                          i === idx
                                            ? {
                                                ...r,
                                                accepted_quantity: acc,
                                                rejected_quantity: Math.max(0, Number((r.quantity - acc).toFixed(3))),
                                              }
                                            : r
                                        )
                                      );
                                    }}
                                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 font-mono-tabular bg-white"
                                  />
                                </div>
                                <div>
                                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                                    {isAr ? 'الكمية المرفوضة' : 'Rejected Qty'}
                                  </label>
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.001"
                                    value={line.rejected_quantity}
                                    onChange={(e) => {
                                      const rej = Number(e.target.value) || 0;
                                      setFormDirty(true);
                                      setLines((prev) =>
                                        prev.map((r, i) =>
                                          i === idx
                                            ? {
                                                ...r,
                                                rejected_quantity: rej,
                                                accepted_quantity: Math.max(0, Number((r.quantity - rej).toFixed(3))),
                                              }
                                            : r
                                        )
                                      );
                                    }}
                                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 font-mono-tabular bg-white"
                                  />
                                </div>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                    {selectedItem?.is_batch_tracked
                                      ? isAr ? 'رقم التشغيلة *' : 'Batch # *'
                                      : isAr ? 'رقم التشغيلة' : 'Batch #'}
                                  </label>
                                  <input
                                    type="text"
                                    value={line.batch_number}
                                    onChange={(e) => {
                                      setFormDirty(true);
                                      setLines((prev) =>
                                        prev.map((r, i) => (i === idx ? { ...r, batch_number: e.target.value } : r))
                                      );
                                    }}
                                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white font-mono-tabular"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                    {selectedItem?.is_expiry_tracked
                                      ? isAr ? 'تاريخ الصلاحية *' : 'Expiry Date *'
                                      : isAr ? 'تاريخ الصلاحية' : 'Expiry Date'}
                                  </label>
                                  <input
                                    type="date"
                                    value={line.expiry_date || ''}
                                    onChange={(e) => {
                                      setFormDirty(true);
                                      setLines((prev) =>
                                        prev.map((r, i) =>
                                          i === idx ? { ...r, expiry_date: e.target.value || null } : r
                                        )
                                      );
                                    }}
                                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white font-mono-tabular"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                    {selectedItem?.is_serialized
                                      ? isAr ? 'الرقم التسلسلي *' : 'Serial # *'
                                      : isAr ? 'الرقم التسلسلي' : 'Serial #'}
                                  </label>
                                  <input
                                    type="text"
                                    value={line.serial_number}
                                    onChange={(e) => {
                                      setFormDirty(true);
                                      setLines((prev) =>
                                        prev.map((r, i) => (i === idx ? { ...r, serial_number: e.target.value } : r))
                                      );
                                    }}
                                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white font-mono-tabular"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                    {isAr ? 'موقع التخزين' : 'Location'}
                                  </label>
                                  <select
                                    value={line.storage_location_id || ''}
                                    onChange={(e) => {
                                      setFormDirty(true);
                                      setLines((prev) =>
                                        prev.map((r, i) =>
                                          i === idx ? { ...r, storage_location_id: e.target.value || null } : r
                                        )
                                      );
                                    }}
                                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                                  >
                                    <option value="">{isAr ? 'تلقائي / عام' : 'Optional'}</option>
                                    {whLocations.map((loc) => (
                                      <option key={loc.id} value={loc.id}>
                                        {loc.location_code} {loc.zone ? `(${loc.zone})` : ''}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </div>

                              {line.rejected_quantity > 0 && (
                                <input
                                  type="text"
                                  placeholder={isAr ? 'سبب رفض الكمية المرفوضة (إلزامي) *' : 'Rejection reason (Required) *'}
                                  value={line.rejection_reason}
                                  onChange={(e) => {
                                    setFormDirty(true);
                                    setLines((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, rejection_reason: e.target.value } : r))
                                    );
                                  }}
                                  className="w-full px-3 py-2 text-xs rounded-lg border border-red-300 bg-red-50/40"
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Step 4: Review Document */}
                  {wizardStep === 4 && (
                    <div className="space-y-4">
                      <h4 className="text-sm font-bold text-slate-900">
                        {isAr ? 'الخطوة 4: مراجعة المستند قبل الإرسال' : 'Step 4: Review Receipt Document'}
                      </h4>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 rounded-xl border border-slate-200 bg-slate-50/70 text-xs">
                        <div>
                          <span className="text-slate-500 block">{isAr ? 'تاريخ الاستلام' : 'Date'}</span>
                          <span className="font-mono-tabular font-bold text-slate-900">{receiptDate}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">{isAr ? 'المورد' : 'Supplier'}</span>
                          <span className="font-bold text-slate-900">{selectedSupplier?.name || '-'}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">{isAr ? 'المخزن' : 'Warehouse'}</span>
                          <span className="font-bold text-slate-900">
                            {selectedWarehouse ? (isAr ? selectedWarehouse.name_ar : selectedWarehouse.name_en) : '-'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">{isAr ? 'الرقم المرجعي' : 'Reference #'}</span>
                          <span className="font-mono-tabular font-bold text-slate-900">{referenceNumber || '-'}</span>
                        </div>
                      </div>

                      <div className="overflow-x-auto border border-slate-200 rounded-xl">
                        <table className="w-full text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                            <tr>
                              <th className="px-3 py-2.5 text-start font-bold">{isAr ? 'الصنف' : 'Item'}</th>
                              <th className="px-3 py-2.5 text-start font-bold">{isAr ? 'التشغيلة / الصلاحية' : 'Batch / Expiry'}</th>
                              <th className="px-3 py-2.5 text-end font-bold">{isAr ? 'الإجمالي' : 'Total'}</th>
                              <th className="px-3 py-2.5 text-end font-bold">{isAr ? 'المقبول' : 'Accepted'}</th>
                              <th className="px-3 py-2.5 text-end font-bold">{isAr ? 'المرفوض' : 'Rejected'}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {validWizardLines.map((l, idx) => {
                              const it = itemsMap.get(l.item_id);
                              return (
                                <tr key={idx}>
                                  <td className="px-3 py-2.5 font-semibold text-slate-900">
                                    {it ? `${it.item_code} · ${isAr ? it.name_ar : it.name_en}` : '-'}
                                  </td>
                                  <td className="px-3 py-2.5 font-mono-tabular text-slate-600">
                                    {l.batch_number || '-'} / {l.expiry_date || '-'}
                                  </td>
                                  <td className="px-3 py-2.5 text-end font-mono-tabular">
                                    {l.quantity} {l.unit}
                                  </td>
                                  <td className="px-3 py-2.5 text-end font-mono-tabular font-bold text-teal-700">
                                    {l.accepted_quantity}
                                  </td>
                                  <td className="px-3 py-2.5 text-end font-mono-tabular text-red-700">
                                    {l.rejected_quantity}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Step 5: Submit for Approval */}
                  {wizardStep === 5 && (
                    <div className="space-y-4">
                      <h4 className="text-sm font-bold text-slate-900">
                        {isAr ? 'الخطوة 5: تأكيد الحفظ والإرسال للاعتماد' : 'Step 5: Final Confirmation & Submission'}
                      </h4>

                      <div className="p-4 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] text-sm text-[#0F3D5E] space-y-1.5">
                        <p className="font-bold">
                          {isAr
                            ? 'سيتم إرسال المستند إلى مسؤول الاعتماد المستقل (Approver / Warehouse Manager).'
                            : 'Submitting routes this receipt to an independent Approver / Warehouse Manager.'}
                        </p>
                        <p className="text-xs text-slate-700">
                          {isAr
                            ? 'لن تزداد أرصدة المخزون إلا بعد الاعتماد والترحيل للمخزون بشكل رسمي.'
                            : 'Inventory balances only increase once approved and officially posted.'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pt-2">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => saveReceipt('draft')}
                          className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] text-sm font-semibold rounded-lg border border-[#0F3D5E] text-[#0F3D5E] hover:bg-[#EFF6FF]"
                        >
                          <Save className="w-4 h-4" />
                          <span>{isAr ? 'حفظ كمسودة' : 'Save as Draft'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => saveReceipt('pending_approval')}
                          className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] text-sm font-semibold rounded-lg bg-[#0F3D5E] text-white hover:bg-[#0B2D46]"
                        >
                          <Send className="w-4 h-4" />
                          <span>
                            {saving
                              ? isAr ? 'جاري الإرسال...' : 'Submitting...'
                              : isAr ? 'حفظ وإرسال للاعتماد' : 'Save & Submit for Approval'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Sticky Live Summary Panel */}
                <aside className="lg:col-span-4 lg:sticky lg:top-0 rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
                  <div className="border-b border-slate-200 pb-3">
                    <h5 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      {isAr ? 'ملخص المستند المباشر' : 'Live Receipt Summary'}
                    </h5>
                    <p className="text-sm font-bold text-slate-900 mt-1 truncate">
                      {selectedSupplier?.name || (isAr ? 'لم يحدد المورد بعد' : 'Supplier pending')}
                    </p>
                    <p className="text-xs text-slate-500 font-mono-tabular mt-0.5">{receiptDate}</p>
                  </div>

                  <dl className="space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <dt className="text-slate-600">{isAr ? 'المخزن' : 'Warehouse'}</dt>
                      <dd className="font-semibold text-slate-900">
                        {selectedWarehouse ? (isAr ? selectedWarehouse.name_ar : selectedWarehouse.name_en) : '-'}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-slate-600">{isAr ? 'عدد البنود المختارة' : 'Selected Lines'}</dt>
                      <dd className="font-mono-tabular font-bold text-slate-900">{validWizardLines.length}</dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-slate-600">{isAr ? 'إجمالي الكمية' : 'Total Quantity'}</dt>
                      <dd className="font-mono-tabular font-bold text-[#0F3D5E]">{totalWizardQty}</dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-slate-600">{isAr ? 'المقبول / المرفوض' : 'Accepted / Rejected'}</dt>
                      <dd className="font-mono-tabular font-bold">
                        <span className="text-teal-700">{totalWizardAccepted}</span>
                        {' / '}
                        <span className="text-red-700">{totalWizardRejected}</span>
                      </dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-slate-600">{isAr ? 'المرفقات' : 'Attachments'}</dt>
                      <dd className="font-mono-tabular font-semibold text-slate-800">{attachments.length}</dd>
                    </div>
                  </dl>

                  {totalWizardRejected > 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        {isAr
                          ? 'توجد كميات مرفوضة؛ تأكد من تسجيل سبب الرفض لكل سطر.'
                          : 'Rejected quantities require a clear rejection reason.'}
                      </span>
                    </div>
                  )}
                </aside>
              </div>
            </div>

            {/* Wizard Navigation Footer */}
            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={requestCloseForm}
                  className="px-4 py-2 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => saveReceipt('draft')}
                  className="px-4 py-2 min-h-[40px] text-xs font-semibold rounded-lg border border-[#0F3D5E] text-[#0F3D5E] bg-white hover:bg-[#EFF6FF]"
                >
                  {isAr ? 'حفظ مسودة' : 'Save Draft'}
                </button>
              </div>

              <div className="flex items-center gap-2">
                {wizardStep > 1 && (
                  <button
                    type="button"
                    onClick={() => setWizardStep((s) => (s - 1) as WizardStep)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                  >
                    {isAr ? <ArrowRight className="w-4 h-4" /> : <ArrowLeft className="w-4 h-4" />}
                    <span>{isAr ? 'السابق' : 'Back'}</span>
                  </button>
                )}
                {wizardStep < 5 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (validateWizardStep(wizardStep)) {
                        setWizardStep((s) => (s + 1) as WizardStep);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold rounded-lg bg-[#0F3D5E] text-white hover:bg-[#0B2D46]"
                  >
                    <span>{isAr ? 'التالي' : 'Next'}</span>
                    {isAr ? <ArrowLeft className="w-4 h-4" /> : <ArrowRight className="w-4 h-4" />}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Unified Document Detail Modal */}
      {detailReceipt && (
        <DocumentDetailModal
          open={Boolean(detailReceipt)}
          lang={lang}
          supabase={supabase}
          title={isAr ? 'إذن استلام وارد مخزني' : 'Stock Receiving Voucher'}
          documentNumber={detailReceipt.receipt_number}
          statusDomain="receipt"
          status={detailReceipt.status}
          timeline={detailTimeline}
          rejectionReason={detailReceipt.rejection_reason}
          notes={detailReceipt.notes}
          attachments={detailReceipt.attachments}
          onClose={() => setDetailReceipt(null)}
          onPrint={
            canPrintOfficialDocument({
              role: userProfile.role,
              docType: 'stock_receipt',
              status: detailReceipt.status,
            }).allowed
              ? () => setPrintReceipt(detailReceipt)
              : undefined
          }
          metadata={[
            { label: isAr ? 'تاريخ الاستلام' : 'Receipt Date', value: detailReceipt.receipt_date, mono: true },
            { label: isAr ? 'المورد' : 'Supplier', value: detailReceipt.suppliers?.name || '-' },
            {
              label: isAr ? 'المخزن' : 'Warehouse',
              value: detailReceipt.warehouses
                ? isAr
                  ? detailReceipt.warehouses.name_ar
                  : detailReceipt.warehouses.name_en
                : '-',
            },
            {
              label: isAr ? 'الرقم المرجعي' : 'Reference #',
              value: detailReceipt.reference_number || '-',
              mono: true,
            },
            {
              label: isAr ? 'المستلم' : 'Received By',
              value: detailReceipt.receiver?.full_name_ar || detailReceipt.receiver?.email || detailReceipt.received_by,
            },
          ]}
          footerActions={
            <>
              {detailReceipt.status === 'cancelled' &&
                canPrintOfficialDocument({
                  role: userProfile.role,
                  docType: 'stock_movement',
                  status: 'posted',
                }).allowed &&
                (() => {
                  const revMov = movements.find(
                    (m) =>
                      m.movement_type === 'reversal' &&
                      (m.reference_id === detailReceipt.id ||
                        m.reference_number === detailReceipt.receipt_number)
                  );
                  if (!revMov) return null;
                  return (
                    <button
                      type="button"
                      onClick={() => setPrintReversalMovement(revMov)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-red-300 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{isAr ? 'مستند عكس الحركة' : 'Reversal Doc'}</span>
                    </button>
                  );
                })()}

              {canCreate && (detailReceipt.status === 'draft' || detailReceipt.status === 'rejected') && (
                <button
                  type="button"
                  onClick={() => {
                    const target = detailReceipt;
                    setDetailReceipt(null);
                    openEdit(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{t.edit}</span>
                </button>
              )}

              {canCreate && detailReceipt.status === 'draft' && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => setConfirmState({ mode: 'submit', receipt: detailReceipt })}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46]"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{isAr ? 'إرسال للاعتماد' : 'Submit for Approval'}</span>
                </button>
              )}

              {detailReceipt.status === 'pending_approval' && approvalCheckForDetail.allowed && (
                <>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => setConfirmState({ mode: 'reject', receipt: detailReceipt })}
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg border border-red-300 bg-white text-red-700 text-xs font-semibold hover:bg-red-50"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>{isAr ? 'رفض المستند' : 'Reject'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => setConfirmState({ mode: 'approve', receipt: detailReceipt })}
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{isAr ? 'اعتماد المستند' : 'Approve Receipt'}</span>
                  </button>
                </>
              )}

              {canPost && detailReceipt.status === 'approved' && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => setConfirmState({ mode: 'post', receipt: detailReceipt })}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46]"
                >
                  <FileUp className="w-3.5 h-3.5" />
                  <span>{isAr ? 'ترحيل الوارد إلى المخزون' : 'Post to Inventory'}</span>
                </button>
              )}

              {canReverse && detailReceipt.status === 'posted' && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => setConfirmState({ mode: 'reverse', receipt: detailReceipt })}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg border border-red-300 bg-white text-red-700 text-xs font-semibold hover:bg-red-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{isAr ? 'عكس المستند بمستند عكسي' : 'Reverse Posted Receipt'}</span>
                </button>
              )}
            </>
          }
        >
          {detailReceipt.status === 'pending_approval' && !approvalCheckForDetail.allowed && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              {approvalCheckForDetail.reason === 'self_approval_forbidden'
                ? isAr
                  ? 'قواعد الرقابة: لا يمكنك اعتماد مستند قمت بإنشائه أو استلامه بنفسك.'
                  : 'Compliance rule: you cannot approve a document you created or received.'
                : isAr
                ? 'بانتظار مراجعة واعتماد المستخدم المخوّل (Approver / Warehouse Manager).'
                : 'Awaiting independent review by an Approver or Warehouse Manager.'}
            </div>
          )}

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 text-start font-bold">{isAr ? 'الكود' : 'Code'}</th>
                  <th className="px-3 py-2.5 text-start font-bold">{isAr ? 'الصنف' : 'Item'}</th>
                  <th className="px-3 py-2.5 text-start font-bold">{isAr ? 'التشغيلة / الصلاحية' : 'Batch / Expiry'}</th>
                  <th className="px-3 py-2.5 text-start font-bold">{isAr ? 'الموقع' : 'Location'}</th>
                  <th className="px-3 py-2.5 text-end font-bold">{isAr ? 'الكمية' : 'Qty'}</th>
                  <th className="px-3 py-2.5 text-end font-bold">{isAr ? 'المقبول' : 'Accepted'}</th>
                  <th className="px-3 py-2.5 text-end font-bold">{isAr ? 'المرفوض' : 'Rejected'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(detailReceipt.stock_receipt_items ?? []).map((li, idx) => (
                  <tr key={li.id ?? idx}>
                    <td className="px-3 py-2.5 font-mono-tabular font-semibold">
                      {li.items?.item_code || itemsMap.get(li.item_id)?.item_code || '-'}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-slate-900">
                      {li.items ? (isAr ? li.items.name_ar : li.items.name_en) : li.item_id}
                    </td>
                    <td className="px-3 py-2.5 font-mono-tabular text-slate-600">
                      {li.batch_number || '-'} / {li.expiry_date || '-'}
                    </td>
                    <td className="px-3 py-2.5 font-mono-tabular text-slate-600">
                      {li.storage_locations?.location_code || '-'}
                    </td>
                    <td className="px-3 py-2.5 text-end font-mono-tabular">
                      {li.quantity} {li.unit}
                    </td>
                    <td className="px-3 py-2.5 text-end font-mono-tabular font-bold text-teal-700">
                      {li.accepted_quantity}
                    </td>
                    <td className="px-3 py-2.5 text-end font-mono-tabular text-red-700">
                      {li.rejected_quantity}
                      {li.rejection_reason ? ` (${li.rejection_reason})` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DocumentDetailModal>
      )}

      {/* Confirmation Dialogs */}
      <ConfirmDialog
        open={discardDialogOpen}
        lang={lang}
        variant="warning"
        title={t.unsavedTitle}
        message={t.unsavedMessage}
        confirmLabel={t.discardChanges}
        cancelLabel={t.keepEditing}
        onCancel={() => setDiscardDialogOpen(false)}
        onConfirm={() => {
          setDiscardDialogOpen(false);
          setFormDirty(false);
          setFormOpen(false);
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmState)}
        lang={lang}
        busy={actionBusy}
        variant={
          confirmState?.mode === 'reject' || confirmState?.mode === 'reverse'
            ? 'danger'
            : 'primary'
        }
        requireReason={confirmState?.mode === 'reject' || confirmState?.mode === 'reverse'}
        title={
          confirmState?.mode === 'submit'
            ? isAr ? 'تأكيد الإرسال للاعتماد' : 'Submit Receipt for Approval'
            : confirmState?.mode === 'approve'
            ? isAr ? 'اعتماد مستند الوارد' : 'Approve Stock Receipt'
            : confirmState?.mode === 'reject'
            ? isAr ? 'رفض مستند الوارد' : 'Reject Stock Receipt'
            : confirmState?.mode === 'post'
            ? isAr ? 'ترحيل الوارد إلى المخزون' : 'Post Receipt to Inventory'
            : isAr ? 'عكس مستند الوارد المرحل' : 'Reverse Posted Receipt'
        }
        message={
          confirmState?.mode === 'submit'
            ? isAr
              ? `سيتم إرسال المستند ${confirmState.receipt.receipt_number} للمراجعة والاعتماد.`
              : `Submit receipt ${confirmState.receipt.receipt_number} for independent approval?`
            : confirmState?.mode === 'approve'
            ? isAr
              ? `هل تؤكد اعتماد المستند ${confirmState.receipt.receipt_number} ليصبح جاهزاً للترحيل؟`
              : `Approve receipt ${confirmState.receipt.receipt_number} for inventory posting?`
            : confirmState?.mode === 'reject'
            ? isAr
              ? `يرجى كتابة سبب رفض المستند ${confirmState.receipt.receipt_number}.`
              : `Provide a reason for rejecting receipt ${confirmState.receipt.receipt_number}.`
            : confirmState?.mode === 'post'
            ? isAr
              ? `سيتم ترحيل الكميات المقبولة من المستند ${confirmState.receipt.receipt_number} إلى أرصدة المخزن والتشغيلات.`
              : `Accepted quantities from ${confirmState.receipt.receipt_number} will be added to live stock balances.`
            : isAr
            ? `سيتم إنشاء حركة عكسية للمستند ${confirmState?.receipt.receipt_number} وخصم الأرصدة المضافة.`
            : `A reversal movement will be created for ${confirmState?.receipt.receipt_number}.`
        }
        confirmLabel={
          confirmState?.mode === 'reject'
            ? isAr ? 'تأكيد الرفض' : 'Confirm Reject'
            : confirmState?.mode === 'reverse'
            ? isAr ? 'تأكيد العكس' : 'Confirm Reversal'
            : confirmState?.mode === 'post'
            ? isAr ? 'تأكيد الترحيل' : 'Confirm Post'
            : isAr ? 'تأكيد' : 'Confirm'
        }
        onCancel={() => setConfirmState(null)}
        onConfirm={executeConfirmAction}
      />

      {scannerLineIdx !== null && (
        <BarcodeScannerModal
          lang={lang}
          onDetected={handleBarcodeScan}
          onClose={() => setScannerLineIdx(null)}
        />
      )}

      {printReceipt && (
        <UnifiedOfficialDocumentModal
          supabase={supabase}
          userProfile={userProfile}
          hospitalLogoDataUrl={hospitalLogoDataUrl}
          onNotify={onNotify}
          onClose={() => setPrintReceipt(null)}
          document={{ kind: 'receipt', data: printReceipt, itemsMap }}
        />
      )}

      {printReversalMovement && (
        <UnifiedOfficialDocumentModal
          supabase={supabase}
          userProfile={userProfile}
          hospitalLogoDataUrl={hospitalLogoDataUrl}
          onNotify={onNotify}
          onClose={() => setPrintReversalMovement(null)}
          document={{ kind: 'stock_movement', data: printReversalMovement, itemsMap }}
        />
      )}
    </div>
  );
}
