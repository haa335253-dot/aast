import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Eye,
  EyeOff,
  FileUp,
  Paperclip,
  Plus,
  Printer,
  Save,
  ScanLine,
  Send,
  SlidersHorizontal,
  X,
  XCircle,
} from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MAIN_CATEGORIES,
  type AdjustmentStatus,
  type AdjustmentType,
  type InventoryBalance,
  type InventoryBatch,
  type InventoryCount,
  type InventoryCountScope,
  type InventoryCountStatus,
  type Item,
  type MainCategory,
  type ReceiptAttachment,
  type StockAdjustment,
  type StorageLocation,
  type UserProfile,
  type Warehouse,
} from '../types/erp';
import {
  ADJUSTMENT_STATUS_LABELS,
  ADJUSTMENT_TYPE_LABELS,
  CATEGORY_LABELS,
  COUNT_STATUS_LABELS,
  UI_TEXT,
  type Language,
} from '../lib/i18n';
import { canApproveDocument, hasPermission } from '../lib/permissions';
import { canPrintOfficialDocument } from '../lib/printDocumentLogic';
import { computeCountVariance, shouldHideBookQuantities } from '../lib/inventoryRules';
import { uploadPrivateAttachment } from '../lib/attachments';
import { recordAuditLog } from '../lib/auditService';
import type { NavigationIntent } from '../lib/erpUiLogic';
import { BarcodeScannerModal } from './BarcodeTools';
import { UnifiedOfficialDocumentModal } from './print/InventoryDocumentTemplates';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { StatusBadge } from './ui/StatusBadge';
import { DocumentDetailModal } from './ui/DocumentDetailModal';
import { DocumentTimeline, type TimelineStep } from './ui/DocumentTimeline';
import { ConfirmDialog } from './ui/ConfirmDialog';

interface StockCountAndAdjustmentsViewProps {
  lang: Language;
  supabase: SupabaseClient;
  userProfile: UserProfile;
  warehouses: Warehouse[];
  storageLocations: StorageLocation[];
  items: Item[];
  balances: InventoryBalance[];
  batches: InventoryBatch[];
  inventoryCounts: InventoryCount[];
  stockAdjustments: StockAdjustment[];
  users?: UserProfile[];
  hospitalLogoDataUrl?: string | null;
  navigationIntent?: NavigationIntent | null;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
}

export function StockCountAndAdjustmentsView({
  lang,
  supabase,
  userProfile,
  warehouses,
  storageLocations,
  items,
  balances,
  batches,
  inventoryCounts,
  stockAdjustments,
  users = [],
  hospitalLogoDataUrl,
  navigationIntent,
  onRefresh,
  onNotify,
}: StockCountAndAdjustmentsViewProps) {
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];
  const canCreateCount = hasPermission(userProfile.role, 'manage_stock_count');
  const canCreateAdj = hasPermission(userProfile.role, 'create_adjustment');

  const [subTab, setSubTab] = useState<'counts' | 'adjustments'>('counts');
  const [search, setSearch] = useState('');
  const [countStatusFilter, setCountStatusFilter] = useState<'all' | InventoryCountStatus>('all');
  const [adjStatusFilter, setAdjStatusFilter] = useState<'all' | AdjustmentStatus>('all');

  // Create Count Session Modal
  const [countModalOpen, setCountModalOpen] = useState(false);
  const [countModalDirty, setCountModalDirty] = useState(false);
  const [discardCountOpen, setDiscardCountOpen] = useState(false);
  const [countDate, setCountDate] = useState(new Date().toISOString().slice(0, 10));
  const [countWarehouseId, setCountWarehouseId] = useState(warehouses[0]?.id ?? '');
  const [countScope, setCountScope] = useState<InventoryCountScope>('all');
  const [scopeCategory, setScopeCategory] = useState<MainCategory>('Medical Supplies');
  const [scopeLocationId, setScopeLocationId] = useState('');
  const [scopeItemIds, setScopeItemIds] = useState<string[]>([]);
  const [isBlind, setIsBlind] = useState(true);
  const [countNotes, setCountNotes] = useState('');
  const [creatingCount, setCreatingCount] = useState(false);

  // Active Count Detail / Execution Modal
  const [detailCount, setDetailCount] = useState<InventoryCount | null>(null);
  const [countEdits, setCountEdits] = useState<Record<string, { actual: string; notes: string }>>({});
  const [countActionBusy, setCountActionBusy] = useState(false);
  const [countConfirm, setCountConfirm] = useState<'submit' | 'approved' | 'rejected' | null>(null);
  const [countScannerOpen, setCountScannerOpen] = useState(false);

  // Create Adjustment Modal
  const [adjModalOpen, setAdjModalOpen] = useState(false);
  const [adjModalDirty, setAdjModalDirty] = useState(false);
  const [discardAdjOpen, setDiscardAdjOpen] = useState(false);
  const [adjDate, setAdjDate] = useState(new Date().toISOString().slice(0, 10));
  const [adjWarehouseId, setAdjWarehouseId] = useState(warehouses[0]?.id ?? '');
  const [adjItemId, setAdjItemId] = useState('');
  const [adjBatchId, setAdjBatchId] = useState('');
  const [adjType, setAdjType] = useState<AdjustmentType>('decrease');
  const [adjDirection, setAdjDirection] = useState<1 | -1>(-1);
  const [adjQty, setAdjQty] = useState('1');
  const [adjReason, setAdjReason] = useState('');
  const [adjDocRef, setAdjDocRef] = useState('');
  const [adjAttachments, setAdjAttachments] = useState<ReceiptAttachment[]>([]);
  const [adjUploading, setAdjUploading] = useState(false);
  const [savingAdj, setSavingAdj] = useState(false);

  // Adjustment Detail Modal
  const [detailAdj, setDetailAdj] = useState<StockAdjustment | null>(null);
  const [printCount, setPrintCount] = useState<InventoryCount | null>(null);
  const [printAdj, setPrintAdj] = useState<StockAdjustment | null>(null);
  const [adjActionBusy, setAdjActionBusy] = useState(false);
  const [adjConfirm, setAdjConfirm] = useState<'approved' | 'rejected' | null>(null);

  const itemsMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const usersMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const activeItems = useMemo(() => items.filter((i) => i.status === 'active'), [items]);

  const openDetailCount = (cnt: InventoryCount) => {
    setDetailCount(cnt);
    const map: Record<string, { actual: string; notes: string }> = {};
    for (const line of cnt.inventory_count_items ?? []) {
      if (line.id) {
        map[line.id] = {
          actual:
            line.actual_quantity === null || line.actual_quantity === undefined
              ? ''
              : String(line.actual_quantity),
          notes: line.notes || '',
        };
      }
    }
    setCountEdits(map);
    setCountConfirm(null);
  };

  // Sync deep-link navigation intent
  useEffect(() => {
    if (!navigationIntent || navigationIntent.section !== 'stock_count') return;
    if (navigationIntent.subTab === 'adjustments') {
      setSubTab('adjustments');
    } else if (navigationIntent.subTab === 'counts') {
      setSubTab('counts');
    }
    if (navigationIntent.entityType === 'count' && navigationIntent.entityId) {
      setSubTab('counts');
      const target = inventoryCounts.find((c) => c.id === navigationIntent.entityId);
      if (target) openDetailCount(target);
    } else if (navigationIntent.entityType === 'adjustment' && navigationIntent.entityId) {
      setSubTab('adjustments');
      const target = stockAdjustments.find((a) => a.id === navigationIntent.entityId);
      if (target) {
        setDetailAdj(target);
        setAdjConfirm(null);
      }
    }
  }, [navigationIntent, inventoryCounts, stockAdjustments]);

  const filteredCounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inventoryCounts.filter((c) => {
      if (countStatusFilter !== 'all' && c.status !== countStatusFilter) return false;
      if (!q) return true;
      return (
        c.count_number.toLowerCase().includes(q) ||
        (c.notes || '').toLowerCase().includes(q) ||
        (c.warehouses?.name_ar || '').toLowerCase().includes(q) ||
        (c.warehouses?.name_en || '').toLowerCase().includes(q)
      );
    });
  }, [inventoryCounts, search, countStatusFilter]);

  const filteredAdjustments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stockAdjustments.filter((a) => {
      if (adjStatusFilter !== 'all' && a.status !== adjStatusFilter) return false;
      if (!q) return true;
      return (
        a.adjustment_number.toLowerCase().includes(q) ||
        (a.reason || '').toLowerCase().includes(q) ||
        (a.items?.item_code || '').toLowerCase().includes(q) ||
        (a.items?.name_ar || '').toLowerCase().includes(q) ||
        (a.items?.name_en || '').toLowerCase().includes(q)
      );
    });
  }, [stockAdjustments, search, adjStatusFilter]);

  const handleCreateCountSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreateCount || !countWarehouseId) return;
    if (countScope === 'location' && !scopeLocationId) {
      onNotify('error', isAr ? 'يرجى اختيار موقع التخزين للجرد' : 'Select a storage location');
      return;
    }
    if (countScope === 'specific_items' && scopeItemIds.length === 0) {
      onNotify('error', isAr ? 'اختر صنفًا واحدًا على الأقل' : 'Select at least one item');
      return;
    }

    const whBatches = batches.filter((b) => b.warehouse_id === countWarehouseId);
    const whBalances = balances.filter((b) => b.warehouse_id === countWarehouseId);

    const matchingItems = activeItems.filter((it) => {
      if (countScope === 'category') return it.main_category === scopeCategory;
      if (countScope === 'specific_items') return scopeItemIds.includes(it.id);
      return true;
    });
    const matchingIds = new Set(matchingItems.map((i) => i.id));

    const snapshotRows: Array<{
      item_id: string;
      batch_id: string | null;
      storage_location_id: string | null;
      batch_number: string;
      expiry_date: string | null;
      book_quantity: number;
    }> = [];

    for (const b of whBatches) {
      if (!matchingIds.has(b.item_id)) continue;
      if (countScope === 'location' && b.storage_location_id !== scopeLocationId) continue;
      const qty = Number(b.available_quantity) + Number(b.reserved_quantity);
      if (qty <= 0 && countScope !== 'specific_items') continue;
      snapshotRows.push({
        item_id: b.item_id,
        batch_id: b.id,
        storage_location_id: b.storage_location_id,
        batch_number: b.batch_number || '',
        expiry_date: b.expiry_date || null,
        book_quantity: qty,
      });
    }

    const itemsWithBatchSnapshot = new Set(snapshotRows.map((r) => r.item_id));
    if (countScope !== 'location') {
      for (const bal of whBalances) {
        if (!matchingIds.has(bal.item_id) || itemsWithBatchSnapshot.has(bal.item_id)) continue;
        const qty = Number(bal.available_quantity) + Number(bal.reserved_quantity);
        if (qty > 0 || countScope === 'specific_items') {
          snapshotRows.push({
            item_id: bal.item_id,
            batch_id: null,
            storage_location_id: null,
            batch_number: '',
            expiry_date: null,
            book_quantity: qty,
          });
          itemsWithBatchSnapshot.add(bal.item_id);
        }
      }

      if (countScope === 'specific_items') {
        for (const itemId of scopeItemIds) {
          if (!itemsWithBatchSnapshot.has(itemId)) {
            snapshotRows.push({
              item_id: itemId,
              batch_id: null,
              storage_location_id: null,
              batch_number: '',
              expiry_date: null,
              book_quantity: 0,
            });
          }
        }
      }
    }

    if (snapshotRows.length === 0) {
      onNotify(
        'warning',
        isAr
          ? 'لا توجد أرصدة مطابقة لنطاق الجرد المحدد'
          : 'No stock balances found matching the selected count scope'
      );
      return;
    }

    setCreatingCount(true);
    try {
      const { data: genNum, error: numErr } = await supabase.rpc('generate_count_number');
      if (numErr) throw numErr;
      const countNum = String(genNum);

      const scopeFilterPayload: Record<string, unknown> =
        countScope === 'category'
          ? { category: scopeCategory }
          : countScope === 'location'
          ? { location_id: scopeLocationId }
          : countScope === 'specific_items'
          ? { item_ids: scopeItemIds }
          : {};

      const { data: inserted, error: insErr } = await supabase
        .from('inventory_counts')
        .insert({
          count_number: countNum,
          count_date: countDate,
          warehouse_id: countWarehouseId,
          scope: countScope,
          scope_filter: scopeFilterPayload,
          is_blind: isBlind,
          counted_by: userProfile.id,
          notes: countNotes.trim(),
          status: 'in_progress',
          created_by: userProfile.id,
        })
        .select()
        .single();
      if (insErr) throw insErr;

      const linePayloads = snapshotRows.map((r) => ({
        count_id: inserted.id,
        ...r,
        actual_quantity: null,
        notes: '',
      }));
      const { error: lineErr } = await supabase.from('inventory_count_items').insert(linePayloads);
      if (lineErr) throw lineErr;

      await recordAuditLog(supabase, userProfile, {
        action: 'CREATE_INVENTORY_COUNT',
        documentType: 'inventory_count',
        documentId: inserted.id,
        documentNumber: countNum,
        newValues: { scope: countScope, is_blind: isBlind, lines: linePayloads.length },
        details: `Started physical inventory count ${countNum} (${isBlind ? 'blind' : 'standard'})`,
      });

      onNotify(
        'success',
        isAr ? `تم بدء جلسة الجرد ${countNum} (${linePayloads.length} سطر)` : `Count session ${countNum} started`
      );
      setCountModalDirty(false);
      setCountModalOpen(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to create count session');
    } finally {
      setCreatingCount(false);
    }
  };

  const handleSaveCountProgress = async (submitForApproval: boolean) => {
    if (!detailCount) return;
    const countLines = detailCount.inventory_count_items ?? [];
    if (submitForApproval) {
      const missing = countLines.some((li) => !li.id || countEdits[li.id]?.actual === '');
      if (missing) {
        onNotify(
          'error',
          isAr
            ? 'يرجى إدخال الكمية الفعلية لجميع البنود قبل الإرسال للاعتماد'
            : 'Enter actual quantity for all lines before submitting'
        );
        return;
      }
    }

    setCountActionBusy(true);
    try {
      for (const li of countLines) {
        if (!li.id) continue;
        const edit = countEdits[li.id];
        const actualNum = edit?.actual === '' ? null : Number(edit.actual);
        const { error } = await supabase
          .from('inventory_count_items')
          .update({
            actual_quantity: actualNum,
            notes: edit?.notes || '',
          })
          .eq('id', li.id);
        if (error) throw error;
      }

      if (submitForApproval) {
        const { error: stErr } = await supabase
          .from('inventory_counts')
          .update({ status: 'pending_approval' })
          .eq('id', detailCount.id);
        if (stErr) throw stErr;

        await recordAuditLog(supabase, userProfile, {
          action: 'SUBMIT_INVENTORY_COUNT',
          documentType: 'inventory_count',
          documentId: detailCount.id,
          documentNumber: detailCount.count_number,
          newValues: { status: 'pending_approval' },
          details: `Submitted physical count ${detailCount.count_number} for approval`,
        });
      }

      onNotify(
        'success',
        submitForApproval
          ? isAr
            ? `تم إرسال محضر الجرد ${detailCount.count_number} للاعتماد`
            : `Count ${detailCount.count_number} submitted for approval`
          : isAr
          ? 'تم حفظ نتائج الجرد الفعلي'
          : 'Count progress saved'
      );
      setCountConfirm(null);
      setDetailCount(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save count');
    } finally {
      setCountActionBusy(false);
    }
  };

  const handleCountApproval = async (
    cnt: InventoryCount,
    decision: 'approved' | 'rejected',
    reasonText: string
  ) => {
    const check = canApproveDocument({
      currentUserId: userProfile.id,
      currentUserRole: userProfile.role,
      createdBy: cnt.created_by,
      countedBy: cnt.counted_by,
      action: 'approve_stock_count',
    });
    if (!check.allowed) {
      onNotify(
        'error',
        check.reason === 'self_approval_forbidden'
          ? isAr
            ? 'ممنوع اعتماد الجرد الذي قمت به؛ يجب مراجعته واعتماده من مستخدم آخر.'
            : 'Self-approval forbidden for inventory counts'
          : isAr
          ? 'ليست لديك صلاحية الاعتماد'
          : 'Unauthorized'
      );
      return;
    }
    if (decision === 'rejected' && !reasonText.trim()) {
      onNotify('error', isAr ? 'سبب الرفض مطلوب' : 'Rejection reason required');
      return;
    }

    setCountActionBusy(true);
    try {
      const { data, error } = await supabase.rpc('approve_inventory_count', {
        p_count_id: cnt.id,
        p_decision: decision,
        p_reason: reasonText.trim(),
      });
      if (error) throw error;
      const adjCount = (data as { adjustments_created?: number } | null)?.adjustments_created ?? 0;
      onNotify(
        'success',
        decision === 'approved'
          ? isAr
            ? `تم اعتماد الجرد ${cnt.count_number} وتوليد ${adjCount} تسوية مخزنية بانتظار الاعتماد`
            : `Count ${cnt.count_number} approved (${adjCount} adjustments created pending approval)`
          : isAr
          ? `تم رفض الجرد ${cnt.count_number}`
          : `Count ${cnt.count_number} rejected`
      );
      setCountConfirm(null);
      setDetailCount(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Count approval failed');
    } finally {
      setCountActionBusy(false);
    }
  };

  const handleCountBarcodeScan = (code: string) => {
    if (!detailCount) return;
    const clean = code.trim().toLowerCase();
    const matchLine = (detailCount.inventory_count_items ?? []).find((li) => {
      const it = li.items || itemsMap.get(li.item_id);
      if (!it) return false;
      return (
        it.item_code.toLowerCase() === clean ||
        it.barcode.toLowerCase() === clean ||
        it.item_units?.some((u) => (u.barcode || '').toLowerCase() === clean)
      );
    });
    if (!matchLine || !matchLine.id) {
      onNotify(
        'warning',
        isAr
          ? `الصنف (${code}) غير مدرج في جلسة الجرد هذه`
          : `Scanned code ${code} is not in this count session`
      );
      return;
    }
    setCountEdits((prev) => {
      const curr = prev[matchLine.id!]?.actual || '0';
      const nextVal = String(Number(curr || 0) + 1);
      return {
        ...prev,
        [matchLine.id!]: {
          actual: nextVal,
          notes: prev[matchLine.id!]?.notes || '',
        },
      };
    });
    onNotify(
      'success',
      isAr
        ? `تم احتساب +1 للصنف ${matchLine.items?.item_code || code}`
        : `Incremented count for ${matchLine.items?.item_code || code}`
    );
    setCountScannerOpen(false);
  };

  // Stock Adjustment creation
  const adjItemBatches = useMemo(
    () =>
      batches.filter(
        (b) =>
          b.warehouse_id === adjWarehouseId &&
          b.item_id === adjItemId &&
          Number(b.available_quantity) > 0
      ),
    [batches, adjWarehouseId, adjItemId]
  );

  const handleAdjFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAdjUploading(true);
    try {
      const att = await uploadPrivateAttachment(supabase, file, 'adjustments');
      setAdjAttachments((prev) => [...prev, att]);
      setAdjModalDirty(true);
      onNotify('success', isAr ? 'تم رفع المستند المرفق' : 'Document uploaded');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setAdjUploading(false);
      e.target.value = '';
    }
  };

  const handleCreateAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreateAdj) return;
    const rawQty = Number(adjQty) || 0;
    if (!adjItemId || rawQty <= 0 || !adjReason.trim()) {
      onNotify(
        'error',
        isAr
          ? 'الصنف والكمية الموجبة والسبب مطلوبة للتسوية'
          : 'Item, positive quantity, and reason are required'
      );
      return;
    }

    const sign =
      adjType === 'increase' ? 1 : adjType === 'error_correction' ? adjDirection : -1;
    const signedChange = Number((rawQty * sign).toFixed(3));
    const chosenBatch = adjItemBatches.find((b) => b.id === adjBatchId);

    setSavingAdj(true);
    try {
      const { data: genNum, error: numErr } = await supabase.rpc('generate_adjustment_number');
      if (numErr) throw numErr;
      const adjNum = String(genNum);

      const { data: inserted, error: insErr } = await supabase
        .from('stock_adjustments')
        .insert({
          adjustment_number: adjNum,
          adjustment_date: adjDate,
          warehouse_id: adjWarehouseId,
          item_id: adjItemId,
          batch_id: chosenBatch?.id || null,
          storage_location_id: chosenBatch?.storage_location_id || null,
          batch_number: chosenBatch?.batch_number || '',
          expiry_date: chosenBatch?.expiry_date || null,
          adjustment_type: adjType,
          quantity_change: signedChange,
          reason: adjReason.trim(),
          supporting_document: adjDocRef.trim(),
          attachments: adjAttachments,
          status: 'pending_approval',
          created_by: userProfile.id,
        })
        .select()
        .single();
      if (insErr) throw insErr;

      await recordAuditLog(supabase, userProfile, {
        action: 'CREATE_ADJUSTMENT',
        documentType: 'stock_adjustment',
        documentId: inserted.id,
        documentNumber: adjNum,
        newValues: { type: adjType, quantity_change: signedChange, reason: adjReason.trim() },
        details: `Created stock adjustment ${adjNum} pending approval`,
      });

      onNotify(
        'success',
        isAr
          ? `تم إنشاء التسوية ${adjNum} وإرسالها للاعتماد (لن يتعدل الرصيد قبل الاعتماد)`
          : `Adjustment ${adjNum} created pending approval`
      );
      setAdjModalDirty(false);
      setAdjModalOpen(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to create adjustment');
    } finally {
      setSavingAdj(false);
    }
  };

  const handleAdjDecision = async (
    adj: StockAdjustment,
    decision: 'approved' | 'rejected',
    reasonText: string
  ) => {
    const check = canApproveDocument({
      currentUserId: userProfile.id,
      currentUserRole: userProfile.role,
      createdBy: adj.created_by,
      action: 'approve_adjustment',
    });
    if (!check.allowed) {
      onNotify(
        'error',
        check.reason === 'self_approval_forbidden'
          ? isAr
            ? 'ممنوع اعتماد التسوية التي أنشأتها بنفسك'
            : 'Self-approval forbidden for stock adjustments'
          : isAr
          ? 'ليست لديك صلاحية اعتماد التسويات'
          : 'Unauthorized'
      );
      return;
    }
    if (decision === 'rejected' && !reasonText.trim()) {
      onNotify('error', isAr ? 'يرجى إدخال سبب الرفض' : 'Rejection reason is required');
      return;
    }

    setAdjActionBusy(true);
    try {
      const { error } = await supabase.rpc('approve_and_post_stock_adjustment', {
        p_adjustment_id: adj.id,
        p_decision: decision,
        p_reason: reasonText.trim(),
      });
      if (error) throw error;
      onNotify(
        'success',
        decision === 'approved'
          ? isAr
            ? `تم اعتماد وترحيل التسوية ${adj.adjustment_number}`
            : `Adjustment ${adj.adjustment_number} approved & posted`
          : isAr
          ? `تم رفض التسوية ${adj.adjustment_number}`
          : `Adjustment ${adj.adjustment_number} rejected`
      );
      setAdjConfirm(null);
      setDetailAdj(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Adjustment approval failed');
    } finally {
      setAdjActionBusy(false);
    }
  };

  const countIsBlindActive = Boolean(
    detailCount && shouldHideBookQuantities(detailCount.is_blind, detailCount.status)
  );

  const countColumns: DataTableColumn<InventoryCount>[] = [
    {
      key: 'count_number',
      header: isAr ? 'رقم الجرد' : 'Count #',
      sortable: true,
      sortValue: (c) => c.count_number,
      exportValue: (c) => c.count_number,
      render: (c) => (
        <span className="font-mono-tabular font-bold text-[#0F3D5E]">{c.count_number}</span>
      ),
    },
    {
      key: 'count_date',
      header: isAr ? 'التاريخ' : 'Date',
      sortable: true,
      sortValue: (c) => c.count_date,
      exportValue: (c) => c.count_date,
      render: (c) => <span className="font-mono-tabular text-xs text-slate-600">{c.count_date}</span>,
    },
    {
      key: 'scope',
      header: isAr ? 'النطاق' : 'Scope',
      sortable: true,
      sortValue: (c) => c.scope,
      exportValue: (c) => c.scope,
      render: (c) => <span className="text-xs text-slate-700">{c.scope}</span>,
    },
    {
      key: 'mode',
      header: isAr ? 'النمط' : 'Mode',
      exportValue: (c) => (c.is_blind ? (isAr ? 'جرد أعمى' : 'Blind Count') : isAr ? 'جرد عادي' : 'Standard'),
      render: (c) => (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F3D5E]">
          {c.is_blind && <EyeOff className="w-3.5 h-3.5 text-amber-600" />}
          <span>{c.is_blind ? (isAr ? 'جرد أعمى' : 'Blind Count') : isAr ? 'جرد عادي' : 'Standard'}</span>
        </span>
      ),
    },
    {
      key: 'lines',
      header: isAr ? 'عدد البنود' : 'Lines',
      align: 'end',
      sortable: true,
      sortValue: (c) => c.inventory_count_items?.length ?? 0,
      exportValue: (c) => c.inventory_count_items?.length ?? 0,
      render: (c) => (
        <span className="font-mono-tabular font-semibold text-slate-800">
          {c.inventory_count_items?.length ?? 0}
        </span>
      ),
    },
    {
      key: 'status',
      header: t.status,
      sortable: true,
      sortValue: (c) => c.status,
      exportValue: (c) => COUNT_STATUS_LABELS[c.status][lang],
      render: (c) => <StatusBadge domain="count" status={c.status} lang={lang} />,
    },
    {
      key: 'actions',
      header: t.actions,
      align: 'end',
      render: (c) => (
        <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => openDetailCount(c)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5 text-[#1E56A0]" />
            <span>{isAr ? 'فتح / عدّ' : 'Open / Count'}</span>
          </button>
          {canPrintOfficialDocument({
            role: userProfile.role,
            docType: 'inventory_count',
            status: c.status,
          }).allowed && (
            <button
              type="button"
              onClick={() => setPrintCount(c)}
              title={isAr ? 'طباعة / PDF' : 'Print / PDF'}
              aria-label={`Print ${c.count_number}`}
              className="p-2 rounded-lg text-[#0F3D5E] hover:bg-slate-100"
            >
              <Printer className="w-4 h-4" />
            </button>
          )}
        </div>
      ),
    },
  ];

  const adjustmentColumns: DataTableColumn<StockAdjustment>[] = [
    {
      key: 'adjustment_number',
      header: isAr ? 'رقم التسوية' : 'Adjustment #',
      sortable: true,
      sortValue: (a) => a.adjustment_number,
      exportValue: (a) => a.adjustment_number,
      render: (a) => (
        <span className="font-mono-tabular font-bold text-[#0F3D5E]">{a.adjustment_number}</span>
      ),
    },
    {
      key: 'adjustment_date',
      header: isAr ? 'التاريخ' : 'Date',
      sortable: true,
      sortValue: (a) => a.adjustment_date,
      exportValue: (a) => a.adjustment_date,
      render: (a) => (
        <span className="font-mono-tabular text-xs text-slate-600">{a.adjustment_date}</span>
      ),
    },
    {
      key: 'item',
      header: isAr ? 'الصنف' : 'Item',
      sortable: true,
      sortValue: (a) => a.items?.item_code || a.item_id,
      exportValue: (a) =>
        a.items ? `${a.items.item_code} · ${isAr ? a.items.name_ar : a.items.name_en}` : a.item_id,
      render: (a) => (
        <span className="font-medium text-slate-900">
          {a.items
            ? `${a.items.item_code} · ${isAr ? a.items.name_ar : a.items.name_en}`
            : a.item_id}
        </span>
      ),
    },
    {
      key: 'type',
      header: isAr ? 'النوع' : 'Type',
      sortable: true,
      sortValue: (a) => a.adjustment_type,
      exportValue: (a) => ADJUSTMENT_TYPE_LABELS[a.adjustment_type][lang],
      render: (a) => (
        <span className="text-xs text-slate-700">{ADJUSTMENT_TYPE_LABELS[a.adjustment_type][lang]}</span>
      ),
    },
    {
      key: 'change',
      header: isAr ? 'التغير' : 'Change',
      align: 'end',
      sortable: true,
      sortValue: (a) => Number(a.quantity_change),
      exportValue: (a) => Number(a.quantity_change),
      render: (a) => (
        <span
          className={`font-mono-tabular font-bold ${
            Number(a.quantity_change) >= 0 ? 'text-teal-700' : 'text-red-600'
          }`}
        >
          {Number(a.quantity_change) >= 0 ? `+${a.quantity_change}` : a.quantity_change}
        </span>
      ),
    },
    {
      key: 'reason',
      header: isAr ? 'السبب' : 'Reason',
      exportValue: (a) => a.reason,
      render: (a) => (
        <span className="text-xs text-slate-600 max-w-xs truncate block">{a.reason}</span>
      ),
    },
    {
      key: 'status',
      header: t.status,
      sortable: true,
      sortValue: (a) => a.status,
      exportValue: (a) => ADJUSTMENT_STATUS_LABELS[a.status][lang],
      render: (a) => <StatusBadge domain="adjustment" status={a.status} lang={lang} />,
    },
    {
      key: 'actions',
      header: t.actions,
      align: 'end',
      render: (adj) => (
        <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => {
              setDetailAdj(adj);
              setAdjConfirm(null);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5 text-[#1E56A0]" />
            <span>{isAr ? 'مراجعة' : 'Review'}</span>
          </button>
          {canPrintOfficialDocument({
            role: userProfile.role,
            docType: 'stock_adjustment',
            status: adj.status,
          }).allowed && (
            <button
              type="button"
              onClick={() => setPrintAdj(adj)}
              title={isAr ? 'طباعة / PDF' : 'Print / PDF'}
              aria-label={`Print ${adj.adjustment_number}`}
              className="p-2 rounded-lg text-[#0F3D5E] hover:bg-slate-100"
            >
              <Printer className="w-4 h-4" />
            </button>
          )}
        </div>
      ),
    },
  ];

  const countTimeline: TimelineStep[] = useMemo(() => {
    if (!detailCount) return [];
    const s = detailCount.status;
    return [
      {
        key: 'started',
        label: isAr ? 'بدء جلسة الجرد' : 'Count Started',
        state: 'completed',
        timestamp: detailCount.count_date,
      },
      {
        key: 'counting',
        label: isAr ? 'العد الفعلي' : 'Physical Counting',
        state: s === 'draft' || s === 'in_progress' ? 'current' : 'completed',
      },
      {
        key: 'approval',
        label: isAr ? 'المراجعة والاعتماد' : 'Review & Approval',
        state:
          s === 'pending_approval'
            ? 'current'
            : s === 'approved'
            ? 'completed'
            : s === 'rejected'
            ? 'rejected'
            : 'upcoming',
        timestamp: detailCount.approved_at,
      },
    ];
  }, [detailCount, isAr]);

  const adjTimeline: TimelineStep[] = useMemo(() => {
    if (!detailAdj) return [];
    const s = detailAdj.status;
    return [
      {
        key: 'created',
        label: isAr ? 'إنشاء التسوية' : 'Adjustment Logged',
        state: 'completed',
        timestamp: detailAdj.adjustment_date,
      },
      {
        key: 'review',
        label: isAr ? 'اعتماد الرقابة والمخازن' : 'Approval Decision',
        state:
          s === 'pending_approval'
            ? 'current'
            : s === 'posted' || s === 'approved'
            ? 'completed'
            : s === 'rejected'
            ? 'rejected'
            : 'upcoming',
        timestamp: detailAdj.approved_at,
      },
      {
        key: 'posted',
        label: isAr ? 'ترحيل الأثر المخزني' : 'Posted to Ledger',
        state: s === 'posted' ? 'completed' : s === 'rejected' ? 'rejected' : 'upcoming',
      },
    ];
  }, [detailAdj, isAr]);

  return (
    <div className="space-y-4">
      {/* Sub-navigation switch bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
          <button
            type="button"
            onClick={() => setSubTab('counts')}
            className={`inline-flex items-center gap-2 px-4 py-2 min-h-[38px] rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              subTab === 'counts'
                ? 'bg-[#0F3D5E] text-white'
                : 'text-slate-700 hover:bg-white'
            }`}
          >
            <ClipboardCheck className="w-4 h-4" />
            <span>
              {isAr
                ? `الجرد الفعلي (${inventoryCounts.length})`
                : `Physical Counts (${inventoryCounts.length})`}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('adjustments')}
            className={`inline-flex items-center gap-2 px-4 py-2 min-h-[38px] rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              subTab === 'adjustments'
                ? 'bg-[#0F3D5E] text-white'
                : 'text-slate-700 hover:bg-white'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>
              {isAr
                ? `التسويات المخزنية (${stockAdjustments.length})`
                : `Stock Adjustments (${stockAdjustments.length})`}
            </span>
          </button>
        </div>

        <p className="text-xs text-slate-500">
          {subTab === 'counts'
            ? isAr
              ? 'يدعم الجرد الأعمى وإنتاج التسويات تلقائيًا بعد الاعتماد المستقل'
              : 'Supports blind counting with independent approval before posting variances'
            : isAr
            ? 'جميع التسويات تخضع للاعتماد المستقل قبل تعديل أرصدة المخزون'
            : 'All stock adjustments require independent approval before affecting stock'}
        </p>
      </div>

      {/* Physical Inventory Counts DataTable */}
      {subTab === 'counts' && (
        <DataTable
          tableId="inventory_counts"
          lang={lang}
          rows={filteredCounts}
          columns={countColumns}
          getRowId={(c) => c.id}
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder={isAr ? 'بحث برقم الجرد أو المخزن أو الملاحظات...' : 'Search count #, warehouse...'}
          defaultSortKey="count_date"
          defaultSortDir="desc"
          exportFileName="aast_inventory_counts"
          exportSheetName="InventoryCounts"
          onRowClick={openDetailCount}
          emptyTitle={isAr ? 'لا توجد جلسات جرد مسجلة' : 'No inventory count sessions recorded'}
          emptyDescription={
            isAr
              ? 'ابدأ جلسة جرد فعلي جديدة (شاملة أو حسب التصنيف أو الموقع) مع خيار الجرد الأعمى.'
              : 'Start a new physical count session by warehouse, category, location, or specific items.'
          }
          emptyActionLabel={canCreateCount ? (isAr ? 'بدء جلسة جرد جديدة' : 'New Count Session') : undefined}
          onEmptyAction={
            canCreateCount
              ? () => {
                  setCountDate(new Date().toISOString().slice(0, 10));
                  setCountWarehouseId(warehouses[0]?.id ?? '');
                  setCountScope('all');
                  setIsBlind(true);
                  setCountNotes('');
                  setCountModalDirty(false);
                  setCountModalOpen(true);
                }
              : undefined
          }
          filterSlot={
            <select
              value={countStatusFilter}
              onChange={(e) => setCountStatusFilter(e.target.value as 'all' | InventoryCountStatus)}
              className="px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700"
              aria-label={t.status}
            >
              <option value="all">{isAr ? 'جميع الحالات' : 'All Statuses'}</option>
              {(Object.keys(COUNT_STATUS_LABELS) as InventoryCountStatus[]).map((st) => (
                <option key={st} value={st}>
                  {COUNT_STATUS_LABELS[st][lang]}
                </option>
              ))}
            </select>
          }
          toolbarExtraSlot={
            canCreateCount ? (
              <button
                type="button"
                onClick={() => {
                  setCountDate(new Date().toISOString().slice(0, 10));
                  setCountWarehouseId(warehouses[0]?.id ?? '');
                  setCountScope('all');
                  setIsBlind(true);
                  setCountNotes('');
                  setCountModalDirty(false);
                  setCountModalOpen(true);
                }}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46] whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'بدء جلسة جرد جديدة' : 'New Count Session'}</span>
              </button>
            ) : undefined
          }
        />
      )}

      {/* Stock Adjustments DataTable */}
      {subTab === 'adjustments' && (
        <DataTable
          tableId="stock_adjustments"
          lang={lang}
          rows={filteredAdjustments}
          columns={adjustmentColumns}
          getRowId={(a) => a.id}
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder={isAr ? 'بحث برقم التسوية أو الصنف أو السبب...' : 'Search adjustment #, item, reason...'}
          defaultSortKey="adjustment_date"
          defaultSortDir="desc"
          exportFileName="aast_stock_adjustments"
          exportSheetName="StockAdjustments"
          onRowClick={(adj) => {
            setDetailAdj(adj);
            setAdjConfirm(null);
          }}
          emptyTitle={isAr ? 'لا توجد تسويات مخزنية مسجلة' : 'No stock adjustments recorded'}
          emptyDescription={
            isAr
              ? 'يمكن إنشاء تسويات مخزنية يدوية (تالف، فقد، تصحيح خطأ) أو توليدها تلقائيًا من فروق الجرد.'
              : 'Create manual stock adjustments or generate them automatically from approved counts.'
          }
          emptyActionLabel={canCreateAdj ? (isAr ? 'إنشاء تسوية مخزنية' : 'New Stock Adjustment') : undefined}
          onEmptyAction={
            canCreateAdj
              ? () => {
                  setAdjDate(new Date().toISOString().slice(0, 10));
                  setAdjWarehouseId(warehouses[0]?.id ?? '');
                  setAdjItemId('');
                  setAdjBatchId('');
                  setAdjType('decrease');
                  setAdjDirection(-1);
                  setAdjQty('1');
                  setAdjReason('');
                  setAdjDocRef('');
                  setAdjAttachments([]);
                  setAdjModalDirty(false);
                  setAdjModalOpen(true);
                }
              : undefined
          }
          filterSlot={
            <select
              value={adjStatusFilter}
              onChange={(e) => setAdjStatusFilter(e.target.value as 'all' | AdjustmentStatus)}
              className="px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700"
              aria-label={t.status}
            >
              <option value="all">{isAr ? 'جميع الحالات' : 'All Statuses'}</option>
              {(Object.keys(ADJUSTMENT_STATUS_LABELS) as AdjustmentStatus[]).map((st) => (
                <option key={st} value={st}>
                  {ADJUSTMENT_STATUS_LABELS[st][lang]}
                </option>
              ))}
            </select>
          }
          toolbarExtraSlot={
            canCreateAdj ? (
              <button
                type="button"
                onClick={() => {
                  setAdjDate(new Date().toISOString().slice(0, 10));
                  setAdjWarehouseId(warehouses[0]?.id ?? '');
                  setAdjItemId('');
                  setAdjBatchId('');
                  setAdjType('decrease');
                  setAdjDirection(-1);
                  setAdjQty('1');
                  setAdjReason('');
                  setAdjDocRef('');
                  setAdjAttachments([]);
                  setAdjModalDirty(false);
                  setAdjModalOpen(true);
                }}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46] whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'إنشاء تسوية مخزنية' : 'New Stock Adjustment'}</span>
              </button>
            ) : undefined
          }
        />
      )}

      {/* Create Count Modal */}
      {countModalOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-2xl w-full flex flex-col max-h-[90vh] overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {isAr ? 'بدء جلسة جرد فعلي جديدة' : 'Start Physical Inventory Count'}
              </h3>
              <button
                type="button"
                onClick={() =>
                  countModalDirty && !creatingCount
                    ? setDiscardCountOpen(true)
                    : setCountModalOpen(false)
                }
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label={t.close}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateCountSession} className="p-6 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'تاريخ الجرد *' : 'Count Date *'}
                  </label>
                  <input
                    type="date"
                    required
                    value={countDate}
                    onChange={(e) => {
                      setCountDate(e.target.value);
                      setCountModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'المخزن *' : 'Warehouse *'}
                  </label>
                  <select
                    value={countWarehouseId}
                    onChange={(e) => {
                      setCountWarehouseId(e.target.value);
                      setCountModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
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
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isAr ? 'نطاق الجرد *' : 'Count Scope *'}
                </label>
                <select
                  value={countScope}
                  onChange={(e) => {
                    setCountScope(e.target.value as InventoryCountScope);
                    setCountModalDirty(true);
                  }}
                  className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                >
                  <option value="all">{isAr ? 'جرد شامل للمخزن بالكامل' : 'Full Warehouse Count'}</option>
                  <option value="category">{isAr ? 'جرد حسب التصنيف الرئيسي' : 'By Main Category'}</option>
                  <option value="location">{isAr ? 'جرد حسب موقع التخزين' : 'By Storage Location'}</option>
                  <option value="specific_items">{isAr ? 'جرد أصناف محددة' : 'Specific Items'}</option>
                </select>
              </div>

              {countScope === 'category' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'التصنيف المطلوب جرده' : 'Category'}
                  </label>
                  <select
                    value={scopeCategory}
                    onChange={(e) => {
                      setScopeCategory(e.target.value as MainCategory);
                      setCountModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    {MAIN_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {CATEGORY_LABELS[c][lang]}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {countScope === 'location' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'موقع التخزين' : 'Storage Location'}
                  </label>
                  <select
                    value={scopeLocationId}
                    onChange={(e) => {
                      setScopeLocationId(e.target.value);
                      setCountModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">{isAr ? '-- اختر الموقع --' : '-- Select Location --'}</option>
                    {storageLocations
                      .filter((l) => l.warehouse_id === countWarehouseId)
                      .map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.location_code} {l.zone ? `(${l.zone})` : ''}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              {countScope === 'specific_items' && (
                <div className="border border-slate-200 rounded-xl p-3 max-h-48 overflow-y-auto space-y-1.5">
                  <p className="text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'اختر الأصناف للجرد:' : 'Select Items to Count:'}
                  </p>
                  {activeItems.map((it) => (
                    <label key={it.id} className="flex items-center gap-2 text-xs cursor-pointer py-0.5">
                      <input
                        type="checkbox"
                        checked={scopeItemIds.includes(it.id)}
                        onChange={(e) => {
                          setCountModalDirty(true);
                          setScopeItemIds((prev) =>
                            e.target.checked ? [...prev, it.id] : prev.filter((id) => id !== it.id)
                          );
                        }}
                      />
                      <span className="font-mono-tabular font-semibold">{it.item_code}</span>
                      <span>{isAr ? it.name_ar : it.name_en}</span>
                    </label>
                  ))}
                </div>
              )}

              <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isBlind}
                  onChange={(e) => {
                    setIsBlind(e.target.checked);
                    setCountModalDirty(true);
                  }}
                  className="mt-0.5"
                />
                <span className="text-xs">
                  <strong className="text-slate-900 block">
                    {isAr ? 'تفعيل الجرد الأعمى (Blind Count)' : 'Enable Blind Count Mode'}
                  </strong>
                  <span className="text-slate-600">
                    {isAr
                      ? 'إخفاء الرصيد الدفتري وفروق الجرد أثناء العد الفعلي حتى الإرسال للمراجعة.'
                      : 'Hides book quantities and variances from counters during physical counting.'}
                  </span>
                </span>
              </label>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isAr ? 'ملاحظات الجرد' : 'Notes'}
                </label>
                <textarea
                  rows={2}
                  value={countNotes}
                  onChange={(e) => {
                    setCountNotes(e.target.value);
                    setCountModalDirty(true);
                  }}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() =>
                    countModalDirty && !creatingCount
                      ? setDiscardCountOpen(true)
                      : setCountModalOpen(false)
                  }
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg border border-slate-300 text-slate-700"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={creatingCount}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg bg-[#0F3D5E] text-white hover:bg-[#0B2D46] disabled:opacity-60"
                >
                  {creatingCount
                    ? isAr
                      ? 'جاري البدء...'
                      : 'Starting...'
                    : isAr
                    ? 'إنشاء وبدء الجرد'
                    : 'Start Count'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Active Count Execution & Approval Modal */}
      {detailCount && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-5xl w-full flex flex-col max-h-[92vh] overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex flex-wrap items-center gap-3 min-w-0">
                <h3 className="text-base sm:text-lg font-bold text-slate-900">
                  {isAr ? 'محضر الجرد الفعلي للمخزن' : 'Physical Inventory Count'}
                </h3>
                <span className="font-mono-tabular text-sm font-bold text-[#0F3D5E] bg-[#EFF6FF] border border-[#BFDBFE] px-2.5 py-0.5 rounded-md">
                  {detailCount.count_number}
                </span>
                <StatusBadge domain="count" status={detailCount.status} lang={lang} />
                {detailCount.is_blind && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-amber-200 bg-amber-50 text-amber-800 text-xs font-semibold">
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>{isAr ? 'جرد أعمى' : 'Blind Count'}</span>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {(detailCount.status === 'draft' || detailCount.status === 'in_progress') && (
                  <button
                    type="button"
                    onClick={() => setCountScannerOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-[#0F3D5E] hover:bg-slate-50"
                  >
                    <ScanLine className="w-4 h-4" />
                    <span>{isAr ? 'مسح باركود (+1)' : 'Scan Barcode (+1)'}</span>
                  </button>
                )}
                {canPrintOfficialDocument({
                  role: userProfile.role,
                  docType: 'inventory_count',
                  status: detailCount.status,
                }).allowed && (
                  <button
                    type="button"
                    onClick={() => setPrintCount(detailCount)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
                  >
                    <Printer className="w-4 h-4 text-[#0F3D5E]" />
                    <span>{isAr ? 'طباعة / PDF' : 'Print / PDF'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailCount(null)}
                  className="p-2 min-h-[40px] min-w-[40px] rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center"
                  aria-label={t.close}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              <DocumentTimeline steps={countTimeline} />

              {countIsBlindActive && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2.5">
                  <EyeOff className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    {isAr
                      ? 'وضع الجرد الأعمى مفعل: تم إخفاء الأرصدة الدفترية والفروق حتى إنهاء العد وإرساله للمراجعة والاعتماد.'
                      : 'Blind Count Active: Book quantities and variance columns are hidden until submitted for review.'}
                  </span>
                </div>
              )}

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3.5 py-2.5 text-start font-bold">{isAr ? 'الصنف' : 'Item'}</th>
                      <th className="px-3.5 py-2.5 text-start font-bold">{isAr ? 'التشغيلة' : 'Batch'}</th>
                      {!countIsBlindActive && (
                        <th className="px-3.5 py-2.5 text-end font-bold">
                          {isAr ? 'الرصيد الدفتري' : 'Book Qty'}
                        </th>
                      )}
                      <th className="px-3.5 py-2.5 text-end font-bold">
                        {isAr ? 'الجرد الفعلي' : 'Actual Qty'}
                      </th>
                      {!countIsBlindActive && (
                        <th className="px-3.5 py-2.5 text-end font-bold">{isAr ? 'الفرق' : 'Variance'}</th>
                      )}
                      <th className="px-3.5 py-2.5 text-start font-bold">{isAr ? 'ملاحظات' : 'Notes'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {(detailCount.inventory_count_items ?? []).map((li, idx) => {
                      const editable =
                        detailCount.status === 'draft' || detailCount.status === 'in_progress';
                      const edit = li.id ? countEdits[li.id] : undefined;
                      const actualNum =
                        edit?.actual !== undefined
                          ? edit.actual === ''
                            ? null
                            : Number(edit.actual)
                          : li.actual_quantity;
                      const { variance, status: varStatus } = computeCountVariance(
                        Number(li.book_quantity),
                        actualNum
                      );

                      return (
                        <tr key={li.id || idx}>
                          <td className="px-3.5 py-2.5 font-medium text-slate-900">
                            {li.items
                              ? `${li.items.item_code} · ${isAr ? li.items.name_ar : li.items.name_en}`
                              : li.item_id}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono-tabular text-slate-600">
                            {li.batch_number || '-'}
                          </td>
                          {!countIsBlindActive && (
                            <td className="px-3.5 py-2.5 text-end font-mono-tabular text-slate-700">
                              {li.book_quantity}
                            </td>
                          )}
                          <td className="px-3.5 py-2.5 text-end">
                            {editable && canCreateCount && li.id ? (
                              <input
                                type="number"
                                min="0"
                                step="0.001"
                                value={edit?.actual ?? ''}
                                onChange={(e) =>
                                  setCountEdits((prev) => ({
                                    ...prev,
                                    [li.id!]: {
                                      actual: e.target.value,
                                      notes: prev[li.id!]?.notes || '',
                                    },
                                  }))
                                }
                                className="w-24 px-2.5 py-1.5 text-end text-xs rounded-lg border border-slate-300 font-mono-tabular"
                              />
                            ) : (
                              <span className="font-mono-tabular font-bold text-slate-900">
                                {actualNum === null ? '-' : actualNum}
                              </span>
                            )}
                          </td>
                          {!countIsBlindActive && (
                            <td
                              className={`px-3.5 py-2.5 text-end font-mono-tabular font-bold ${
                                varStatus === 'surplus'
                                  ? 'text-teal-700'
                                  : varStatus === 'shortage'
                                  ? 'text-red-600'
                                  : 'text-slate-500'
                              }`}
                            >
                              {varStatus === 'uncounted'
                                ? '-'
                                : variance > 0
                                ? `+${variance}`
                                : variance}
                            </td>
                          )}
                          <td className="px-3.5 py-2.5">
                            {editable && canCreateCount && li.id ? (
                              <input
                                type="text"
                                value={edit?.notes ?? ''}
                                onChange={(e) =>
                                  setCountEdits((prev) => ({
                                    ...prev,
                                    [li.id!]: {
                                      actual: prev[li.id!]?.actual ?? '',
                                      notes: e.target.value,
                                    },
                                  }))
                                }
                                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
                              />
                            ) : (
                              <span className="text-slate-600">{li.notes || '-'}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setDetailCount(null)}
                className="px-4 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                {t.close}
              </button>

              <div className="flex flex-wrap items-center gap-2">
                {(detailCount.status === 'draft' || detailCount.status === 'in_progress') &&
                  canCreateCount && (
                    <>
                      <button
                        type="button"
                        disabled={countActionBusy}
                        onClick={() => handleSaveCountProgress(false)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{isAr ? 'حفظ مؤقت' : 'Save Progress'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={countActionBusy}
                        onClick={() => setCountConfirm('submit')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46]"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{isAr ? 'إنهاء الجرد وإرسال للاعتماد' : 'Submit Count for Approval'}</span>
                      </button>
                    </>
                  )}

                {detailCount.status === 'pending_approval' &&
                  hasPermission(userProfile.role, 'approve_stock_count') && (
                    <>
                      <button
                        type="button"
                        disabled={countActionBusy}
                        onClick={() => setCountConfirm('rejected')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>{isAr ? 'رفض المحضر' : 'Reject'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={countActionBusy}
                        onClick={() => setCountConfirm('approved')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0D9488] text-white text-xs font-semibold hover:bg-[#0F766E]"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{isAr ? 'اعتماد وتوليد تسويات الفروق' : 'Approve & Generate Adjustments'}</span>
                      </button>
                    </>
                  )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Count Action Confirm Dialog */}
      {detailCount && countConfirm && (
        <ConfirmDialog
          open={Boolean(countConfirm)}
          lang={lang}
          busy={countActionBusy}
          variant={countConfirm === 'rejected' ? 'danger' : 'primary'}
          requireReason={countConfirm === 'rejected'}
          reasonLabel={isAr ? 'سبب رفض محضر الجرد' : 'Count Rejection Reason'}
          title={
            countConfirm === 'submit'
              ? isAr
                ? 'إرسال محضر الجرد للاعتماد'
                : 'Submit Inventory Count'
              : countConfirm === 'approved'
              ? isAr
                ? 'اعتماد الجرد وتوليد التسويات'
                : 'Approve Count & Generate Adjustments'
              : isAr
              ? 'رفض محضر الجرد'
              : 'Reject Inventory Count'
          }
          message={
            countConfirm === 'submit'
              ? isAr
                ? `هل أنت متأكد من إرسال محضر الجرد ${detailCount.count_number} للاعتماد المستقل؟ لن يمكن تعديل الكميات بعد الإرسال.`
                : `Submit count ${detailCount.count_number} for independent review? Quantities will be locked.`
              : countConfirm === 'approved'
              ? isAr
                ? `اعتماد محضر الجرد ${detailCount.count_number} وتوليد تسويات مخزنية تلقائية للفروق المكتشفة؟`
                : `Approve count ${detailCount.count_number} and auto-generate variance adjustments?`
              : isAr
              ? `يرجى كتابة سبب رفض محضر الجرد ${detailCount.count_number}.`
              : `Provide a reason for rejecting count ${detailCount.count_number}.`
          }
          confirmLabel={
            countConfirm === 'submit'
              ? isAr
                ? 'إرسال للاعتماد'
                : 'Submit'
              : countConfirm === 'approved'
              ? isAr
                ? 'تأكيد الاعتماد'
                : 'Approve'
              : isAr
              ? 'تأكيد الرفض'
              : 'Reject'
          }
          onCancel={() => setCountConfirm(null)}
          onConfirm={(reason) => {
            if (countConfirm === 'submit') return handleSaveCountProgress(true);
            return handleCountApproval(detailCount, countConfirm, reason);
          }}
        />
      )}

      {/* Create Stock Adjustment Modal */}
      {adjModalOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-2xl w-full flex flex-col max-h-[90vh] overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {isAr ? 'إنشاء تسوية مخزنية (تخضع للاعتماد)' : 'Create Stock Adjustment (Requires Approval)'}
              </h3>
              <button
                type="button"
                onClick={() =>
                  adjModalDirty && !savingAdj ? setDiscardAdjOpen(true) : setAdjModalOpen(false)
                }
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label={t.close}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateAdjustment} className="p-6 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'تاريخ التسوية *' : 'Date *'}
                  </label>
                  <input
                    type="date"
                    required
                    value={adjDate}
                    onChange={(e) => {
                      setAdjDate(e.target.value);
                      setAdjModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'نوع التسوية *' : 'Adjustment Type *'}
                  </label>
                  <select
                    value={adjType}
                    onChange={(e) => {
                      setAdjType(e.target.value as AdjustmentType);
                      setAdjModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    {(
                      ['increase', 'decrease', 'damage', 'loss', 'error_correction', 'expiry'] as AdjustmentType[]
                    ).map((typ) => (
                      <option key={typ} value={typ}>
                        {ADJUSTMENT_TYPE_LABELS[typ][lang]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'المخزن *' : 'Warehouse *'}
                  </label>
                  <select
                    value={adjWarehouseId}
                    onChange={(e) => {
                      setAdjWarehouseId(e.target.value);
                      setAdjModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {isAr ? w.name_ar : w.name_en}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الصنف *' : 'Item *'}
                  </label>
                  <select
                    required
                    value={adjItemId}
                    onChange={(e) => {
                      setAdjItemId(e.target.value);
                      setAdjBatchId('');
                      setAdjModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">{isAr ? '-- اختر الصنف --' : '-- Select Item --'}</option>
                    {activeItems.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.item_code} · {isAr ? it.name_ar : it.name_en}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'التشغيلة (اختياري)' : 'Batch (Optional)'}
                  </label>
                  <select
                    value={adjBatchId}
                    onChange={(e) => {
                      setAdjBatchId(e.target.value);
                      setAdjModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white font-mono-tabular"
                  >
                    <option value="">{isAr ? '-- تلقائي (FEFO) --' : '-- Auto FEFO --'}</option>
                    {adjItemBatches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.batch_number || 'NO-BATCH'} · {b.available_quantity} ({b.expiry_date || '-'})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الكمية *' : 'Quantity *'}
                  </label>
                  <div className="flex items-center gap-2">
                    {adjType === 'error_correction' && (
                      <select
                        value={adjDirection}
                        onChange={(e) => {
                          setAdjDirection(Number(e.target.value) as 1 | -1);
                          setAdjModalDirty(true);
                        }}
                        className="px-2.5 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 bg-white font-semibold"
                      >
                        <option value={1}>+</option>
                        <option value={-1}>-</option>
                      </select>
                    )}
                    <input
                      type="number"
                      min="0.001"
                      step="0.001"
                      required
                      value={adjQty}
                      onChange={(e) => {
                        setAdjQty(e.target.value);
                        setAdjModalDirty(true);
                      }}
                      className="flex-1 px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'سبب التسوية (إلزامي) *' : 'Reason (Required) *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={adjReason}
                    onChange={(e) => {
                      setAdjReason(e.target.value);
                      setAdjModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'المستند المؤيد (رقم محضر/مذكرة)' : 'Supporting Document Ref'}
                  </label>
                  <input
                    type="text"
                    value={adjDocRef}
                    onChange={(e) => {
                      setAdjDocRef(e.target.value);
                      setAdjModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer">
                  <FileUp className="w-4 h-4 text-[#1E56A0]" />
                  <span>
                    {adjUploading
                      ? isAr
                        ? 'جاري الرفع...'
                        : 'Uploading...'
                      : isAr
                      ? 'إرفاق محضر أو مستند'
                      : 'Attach Supporting File'}
                  </span>
                  <input
                    type="file"
                    onChange={handleAdjFileUpload}
                    disabled={adjUploading}
                    className="hidden"
                  />
                </label>
                {adjAttachments.map((att, idx) => (
                  <div key={idx} className="text-xs text-slate-700 flex items-center gap-1.5">
                    <Paperclip className="w-3.5 h-3.5 text-[#1E56A0]" />
                    <span>{att.name}</span>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() =>
                    adjModalDirty && !savingAdj ? setDiscardAdjOpen(true) : setAdjModalOpen(false)
                  }
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg border border-slate-300 text-slate-700"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={savingAdj}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg bg-[#0F3D5E] text-white hover:bg-[#0B2D46] disabled:opacity-60"
                >
                  {savingAdj
                    ? isAr
                      ? 'جاري الحفظ...'
                      : 'Saving...'
                    : isAr
                    ? 'إرسال للاعتماد'
                    : 'Submit for Approval'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Adjustment Detail & Approval Modal */}
      {detailAdj && (
        <DocumentDetailModal
          open={Boolean(detailAdj)}
          lang={lang}
          supabase={supabase}
          title={isAr ? 'مستند تسوية مخزنية' : 'Stock Adjustment Voucher'}
          documentNumber={detailAdj.adjustment_number}
          statusDomain="adjustment"
          status={detailAdj.status}
          metadata={[
            { label: isAr ? 'التاريخ' : 'Date', value: detailAdj.adjustment_date, mono: true },
            {
              label: isAr ? 'الصنف' : 'Item',
              value: detailAdj.items
                ? `${detailAdj.items.item_code} · ${isAr ? detailAdj.items.name_ar : detailAdj.items.name_en}`
                : detailAdj.item_id,
            },
            {
              label: isAr ? 'النوع والتغير' : 'Type & Change',
              value: `${ADJUSTMENT_TYPE_LABELS[detailAdj.adjustment_type][lang]} (${
                Number(detailAdj.quantity_change) > 0
                  ? `+${detailAdj.quantity_change}`
                  : detailAdj.quantity_change
              })`,
              mono: true,
            },
            {
              label: isAr ? 'المستند المؤيد' : 'Supporting Doc',
              value: detailAdj.supporting_document || '-',
              mono: true,
            },
          ]}
          timeline={adjTimeline}
          rejectionReason={detailAdj.rejection_reason}
          attachments={detailAdj.attachments}
          onPrint={
            canPrintOfficialDocument({
              role: userProfile.role,
              docType: 'stock_adjustment',
              status: detailAdj.status,
            }).allowed
              ? () => setPrintAdj(detailAdj)
              : undefined
          }
          onClose={() => {
            setDetailAdj(null);
            setAdjConfirm(null);
          }}
          footerActions={
            detailAdj.status === 'pending_approval' &&
            hasPermission(userProfile.role, 'approve_adjustment') ? (
              <>
                <button
                  type="button"
                  disabled={adjActionBusy}
                  onClick={() => setAdjConfirm('rejected')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 whitespace-nowrap"
                >
                  <XCircle className="w-4 h-4" />
                  <span>{isAr ? 'رفض التسوية' : 'Reject'}</span>
                </button>
                <button
                  type="button"
                  disabled={adjActionBusy}
                  onClick={() => setAdjConfirm('approved')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0D9488] text-white text-xs font-semibold hover:bg-[#0F766E] whitespace-nowrap"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isAr ? 'اعتماد وترحيل التسوية' : 'Approve & Post Adjustment'}</span>
                </button>
              </>
            ) : undefined
          }
        >
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-700">
            <strong className="text-slate-900">{isAr ? 'سبب التسوية: ' : 'Adjustment Reason: '}</strong>
            <span>{detailAdj.reason}</span>
          </div>
        </DocumentDetailModal>
      )}

      {/* Adjustment Confirm Dialog */}
      {detailAdj && adjConfirm && (
        <ConfirmDialog
          open={Boolean(adjConfirm)}
          lang={lang}
          busy={adjActionBusy}
          variant={adjConfirm === 'rejected' ? 'danger' : 'primary'}
          requireReason={adjConfirm === 'rejected'}
          reasonLabel={isAr ? 'سبب رفض التسوية المخزنية' : 'Adjustment Rejection Reason'}
          title={
            adjConfirm === 'approved'
              ? isAr
                ? 'اعتماد وترحيل التسوية المخزنية'
                : 'Approve & Post Stock Adjustment'
              : isAr
              ? 'رفض التسوية المخزنية'
              : 'Reject Stock Adjustment'
          }
          message={
            adjConfirm === 'approved'
              ? isAr
                ? `اعتماد وترحيل التسوية ${detailAdj.adjustment_number}؟ سيتم تعديل الرصيد المخزني فعليًا وتسجيل الحركة.`
                : `Approve and post adjustment ${detailAdj.adjustment_number}? Stock balance will be updated.`
              : isAr
              ? `يرجى كتابة سبب رفض التسوية ${detailAdj.adjustment_number}.`
              : `Enter rejection reason for adjustment ${detailAdj.adjustment_number}.`
          }
          confirmLabel={
            adjConfirm === 'approved'
              ? isAr
                ? 'اعتماد وترحيل'
                : 'Approve & Post'
              : isAr
              ? 'تأكيد الرفض'
              : 'Confirm Rejection'
          }
          onCancel={() => setAdjConfirm(null)}
          onConfirm={(reason) => handleAdjDecision(detailAdj, adjConfirm, reason)}
        />
      )}

      {/* Discard Unsaved Count Modal Guard */}
      <ConfirmDialog
        open={discardCountOpen}
        lang={lang}
        variant="warning"
        title={t.unsavedTitle}
        message={t.unsavedMessage}
        cancelLabel={t.keepEditing}
        confirmLabel={t.discardChanges}
        onCancel={() => setDiscardCountOpen(false)}
        onConfirm={() => {
          setDiscardCountOpen(false);
          setCountModalDirty(false);
          setCountModalOpen(false);
        }}
      />

      {/* Discard Unsaved Adjustment Modal Guard */}
      <ConfirmDialog
        open={discardAdjOpen}
        lang={lang}
        variant="warning"
        title={t.unsavedTitle}
        message={t.unsavedMessage}
        cancelLabel={t.keepEditing}
        confirmLabel={t.discardChanges}
        onCancel={() => setDiscardAdjOpen(false)}
        onConfirm={() => {
          setDiscardAdjOpen(false);
          setAdjModalDirty(false);
          setAdjModalOpen(false);
        }}
      />

      {countScannerOpen && (
        <BarcodeScannerModal
          lang={lang}
          onDetected={handleCountBarcodeScan}
          onClose={() => setCountScannerOpen(false)}
        />
      )}

      {printCount && (
        <UnifiedOfficialDocumentModal
          supabase={supabase}
          userProfile={userProfile}
          hospitalLogoDataUrl={hospitalLogoDataUrl}
          onNotify={onNotify}
          onClose={() => setPrintCount(null)}
          document={{ kind: 'count', data: printCount, itemsMap }}
        />
      )}

      {printAdj && (
        <UnifiedOfficialDocumentModal
          supabase={supabase}
          userProfile={userProfile}
          hospitalLogoDataUrl={hospitalLogoDataUrl}
          onNotify={onNotify}
          onClose={() => setPrintAdj(null)}
          document={{ kind: 'adjustment', data: printAdj, itemsMap, usersMap }}
        />
      )}
    </div>
  );
}
