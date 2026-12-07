import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Barcode,
  Eye,
  FileText,
  History,
  Layers,
  Package,
  PackagePlus,
  Paperclip,
  Pencil,
  Plus,
  Power,
  ScanLine,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MAIN_CATEGORIES,
  type EntityStatus,
  type InventoryBalance,
  type InventoryBatch,
  type Item,
  type ItemCategoryRecord,
  type MainCategory,
  type ReceiptAttachment,
  type StockIssue,
  type StockMovement,
  type StockReceipt,
  type StorageLocation,
  type Supplier,
  type UserProfile,
  type Warehouse,
} from '../types/erp';
import {
  CATEGORY_LABELS,
  getCategoryLabel,
  MOVEMENT_TYPE_LABELS,
  STOCK_STATUS_LABELS,
  type Language,
} from '../lib/i18n';
import { hasPermission } from '../lib/permissions';
import { recordAuditLog } from '../lib/auditService';
import { buildItemCardLedger, getExpiryStatus } from '../lib/inventoryRules';
import {
  computeItemStockSummary,
  findDuplicateItem,
  type ItemStockStatus,
  type NavigationIntent,
} from '../lib/erpUiLogic';
import { formatSupabaseError } from '../lib/supabaseError';
import { openPrivateAttachment, uploadPrivateAttachment } from '../lib/attachments';
import { BarcodeLabelModal, BarcodeScannerModal, type PrintableBarcodeEntry } from './BarcodeTools';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { StatusBadge } from './ui/StatusBadge';
import { ConfirmDialog } from './ui/ConfirmDialog';

interface ItemsViewProps {
  lang: Language;
  supabase: SupabaseClient;
  userProfile: UserProfile;
  items: Item[];
  balances?: InventoryBalance[];
  batches?: InventoryBatch[];
  movements?: StockMovement[];
  receipts?: StockReceipt[];
  stockIssues?: StockIssue[];
  warehouses?: Warehouse[];
  suppliers?: Supplier[];
  storageLocations?: StorageLocation[];
  users?: UserProfile[];
  itemCategories?: ItemCategoryRecord[];
  navigationIntent?: NavigationIntent | null;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
}

interface DraftUnitRow {
  unit_name: string;
  conversion_factor: number;
  barcode: string;
}

type DetailTabId =
  | 'master'
  | 'balance'
  | 'receiving'
  | 'issuing'
  | 'stock_card'
  | 'batches';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function ItemsView({
  lang,
  supabase,
  userProfile,
  items,
  balances = [],
  batches = [],
  movements = [],
  receipts = [],
  stockIssues = [],
  warehouses = [],
  suppliers = [],
  storageLocations = [],
  users = [],
  itemCategories = [],
  navigationIntent,
  onRefresh,
  onNotify,
}: ItemsViewProps) {
  const isAr = lang === 'ar';
  const canManage = hasPermission(userProfile.role, 'manage_items');
  const canAddStock = canManage || hasPermission(userProfile.role, 'post_receipt');

  const allCategoryOptions = useMemo(() => {
    const set = new Set<string>(MAIN_CATEGORIES);
    for (const c of itemCategories) {
      if (c.name?.trim()) set.add(c.name.trim());
    }
    for (const it of items) {
      if (it.main_category?.trim()) set.add(it.main_category.trim());
    }
    return Array.from(set);
  }, [itemCategories, items]);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MainCategory>('all');
  const [stockFilter, setStockFilter] = useState<'all' | ItemStockStatus>('all');

  // Create / Edit Item Master Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Item | null>(null);
  const [saving, setSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const [saveErrorBanner, setSaveErrorBanner] = useState('');

  // Quick Add Stock Modal (for existing item)
  const [quickAddItem, setQuickAddItem] = useState<Item | null>(null);
  const [qaWarehouseId, setQaWarehouseId] = useState('');
  const [qaQty, setQaQty] = useState('');
  const [qaUnit, setQaUnit] = useState('');
  const [qaSourceType, setQaSourceType] = useState<'supplier' | 'custom'>('supplier');
  const [qaSupplierId, setQaSupplierId] = useState('');
  const [qaSourceLabel, setQaSourceLabel] = useState('');
  const [qaRefNum, setQaRefNum] = useState('');
  const [qaDate, setQaDate] = useState(todayIso());
  const [qaBatch, setQaBatch] = useState('');
  const [qaProdDate, setQaProdDate] = useState('');
  const [qaExpiry, setQaExpiry] = useState('');
  const [qaLocationId, setQaLocationId] = useState('');
  const [qaNotes, setQaNotes] = useState('');
  const [qaAttachments, setQaAttachments] = useState<ReceiptAttachment[]>([]);
  const [qaUploading, setQaUploading] = useState(false);
  const [qaSaving, setQaSaving] = useState(false);
  const [qaErrorBanner, setQaErrorBanner] = useState('');

  // Item Details Modal
  const [detailItem, setDetailItem] = useState<Item | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTabId>('master');

  const [statusToggleTarget, setStatusToggleTarget] = useState<Item | null>(null);
  const [togglingStatus, setTogglingStatus] = useState(false);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [barcodeLabels, setBarcodeLabels] = useState<PrintableBarcodeEntry[] | null>(null);

  // Master Form Fields
  const [itemCode, setItemCode] = useState('');
  const [barcode, setBarcode] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [mainCategory, setMainCategory] = useState<MainCategory>('Medical Supplies');
  const [subcategory, setSubcategory] = useState('');
  const [description, setDescription] = useState('');
  const [unitOfMeasure, setUnitOfMeasure] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [modelNumber, setModelNumber] = useState('');
  const [minStock, setMinStock] = useState('0');
  const [maxStock, setMaxStock] = useState('0');
  const [reorderLevel, setReorderLevel] = useState('0');
  const [isBatchTracked, setIsBatchTracked] = useState(false);
  const [isExpiryTracked, setIsExpiryTracked] = useState(false);
  const [isSerialized, setIsSerialized] = useState(false);
  const [storageReq, setStorageReq] = useState('');
  const [status, setStatus] = useState<EntityStatus>('active');
  const [extraUnits, setExtraUnits] = useState<DraftUnitRow[]>([]);

  // Optional Opening Balance Fields (Create Mode Only)
  const [openWarehouseId, setOpenWarehouseId] = useState('');
  const [openQuantity, setOpenQuantity] = useState('');
  const [openUnit, setOpenUnit] = useState('');
  const [openBatch, setOpenBatch] = useState('');
  const [openProdDate, setOpenProdDate] = useState('');
  const [openExpiry, setOpenExpiry] = useState('');
  const [openLocationId, setOpenLocationId] = useState('');
  const [openDocRef, setOpenDocRef] = useState('');
  const [openNotes, setOpenNotes] = useState('');

  const defaultWarehouseId = useMemo(
    () => (warehouses.find((w) => w.is_central) || warehouses[0])?.id ?? '',
    [warehouses]
  );

  useEffect(() => {
    if (!navigationIntent || navigationIntent.section !== 'items') return;
    if (navigationIntent.filterStatus) {
      setStockFilter(navigationIntent.filterStatus as ItemStockStatus);
    }
    if (navigationIntent.entityId) {
      const target = items.find((it) => it.id === navigationIntent.entityId);
      if (target) {
        setDetailItem(target);
        setDetailTab(
          navigationIntent.subTab === 'stock_card' ||
            navigationIntent.subTab === 'balance' ||
            navigationIntent.subTab === 'batches' ||
            navigationIntent.subTab === 'receiving' ||
            navigationIntent.subTab === 'issuing'
            ? navigationIntent.subTab
            : 'master'
        );
      }
    }
  }, [navigationIntent, items]);

  const itemSummaryMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeItemStockSummary>>();
    for (const item of items) {
      map.set(
        item.id,
        computeItemStockSummary({
          item,
          balances,
          batches,
          movements,
          receipts,
          stockIssues,
        })
      );
    }
    return map;
  }, [items, balances, batches, movements, receipts, stockIssues]);

  const warehouseMap = useMemo(() => new Map(warehouses.map((w) => [w.id, w])), [warehouses]);
  const usersMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  const duplicateMatch = useMemo(() => {
    if (!modalOpen) return null;
    if (!itemCode.trim() && !barcode.trim()) return null;
    return findDuplicateItem({
      items,
      itemCode: itemCode.trim(),
      barcode: barcode.trim(),
      excludeItemId: editing?.id ?? null,
    });
  }, [modalOpen, items, itemCode, barcode, editing?.id]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryFilter !== 'all' && item.main_category !== categoryFilter) return false;
      const summary = itemSummaryMap.get(item.id);
      if (stockFilter !== 'all' && summary?.stockStatus !== stockFilter) return false;
      if (!q) return true;
      return (
        item.item_code.toLowerCase().includes(q) ||
        item.barcode.toLowerCase().includes(q) ||
        item.name_ar.toLowerCase().includes(q) ||
        item.name_en.toLowerCase().includes(q) ||
        item.manufacturer.toLowerCase().includes(q)
      );
    });
  }, [items, search, categoryFilter, stockFilter, itemSummaryMap]);

  const openCreate = () => {
    setEditing(null);
    setSaveErrorBanner('');
    setItemCode('');
    setBarcode('');
    setNameAr('');
    setNameEn('');
    setMainCategory('Medical Supplies');
    setSubcategory('');
    setDescription('');
    setUnitOfMeasure('');
    setManufacturer('');
    setModelNumber('');
    setMinStock('0');
    setMaxStock('0');
    setReorderLevel('0');
    setIsBatchTracked(false);
    setIsExpiryTracked(false);
    setIsSerialized(false);
    setStorageReq('');
    setStatus('active');
    setExtraUnits([]);
    setOpenWarehouseId(defaultWarehouseId);
    setOpenQuantity('');
    setOpenUnit('');
    setOpenBatch('');
    setOpenProdDate('');
    setOpenExpiry('');
    setOpenLocationId('');
    setOpenDocRef('');
    setOpenNotes('');
    setIsDirty(false);
    setModalOpen(true);
  };

  const openEdit = (item: Item) => {
    setEditing(item);
    setSaveErrorBanner('');
    setItemCode(item.item_code);
    setBarcode(item.barcode);
    setNameAr(item.name_ar);
    setNameEn(item.name_en);
    setMainCategory(item.main_category);
    setSubcategory(item.subcategory);
    setDescription(item.description);
    setUnitOfMeasure(item.unit_of_measure);
    setManufacturer(item.manufacturer);
    setModelNumber(item.model_number);
    setMinStock(String(item.min_stock_level));
    setMaxStock(String(item.max_stock_level));
    setReorderLevel(String(item.reorder_level));
    setIsBatchTracked(item.is_batch_tracked);
    setIsExpiryTracked(item.is_expiry_tracked);
    setIsSerialized(item.is_serialized);
    setStorageReq(item.storage_requirements);
    setStatus(item.status);
    setExtraUnits(
      (item.item_units ?? [])
        .filter((u) => !u.is_default)
        .map((u) => ({
          unit_name: u.unit_name,
          conversion_factor: Number(u.conversion_factor),
          barcode: u.barcode || '',
        }))
    );
    setIsDirty(false);
    setModalOpen(true);
  };

  const openQuickAddModal = (item: Item) => {
    setQuickAddItem(item);
    setQaWarehouseId(defaultWarehouseId);
    setQaQty('');
    setQaUnit(item.unit_of_measure);
    setQaSourceType(suppliers.length > 0 ? 'supplier' : 'custom');
    setQaSupplierId('');
    setQaSourceLabel('');
    setQaRefNum('');
    setQaDate(todayIso());
    setQaBatch('');
    setQaProdDate('');
    setQaExpiry('');
    setQaLocationId('');
    setQaNotes('');
    setQaAttachments([]);
    setQaErrorBanner('');
  };

  const requestCloseModal = () => {
    if (isDirty && !saving) {
      setDiscardDialogOpen(true);
    } else {
      setModalOpen(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setSaveErrorBanner('');

    const cleanCode = itemCode.trim().toUpperCase();
    if (!cleanCode || !nameAr.trim() || !nameEn.trim() || !unitOfMeasure.trim()) {
      const msg = isAr
        ? 'يرجى استيفاء كود الصنف والاسمين ووحدة القياس'
        : 'Code, names, and unit are required';
      setSaveErrorBanner(msg);
      onNotify('error', msg);
      return;
    }

    if (duplicateMatch) {
      const msg =
        duplicateMatch.reason === 'barcode'
          ? isAr
            ? `ممنوع التكرار: الباركود مسجل بالفعل للصنف ${duplicateMatch.item.item_code}`
            : `Duplicate prevented: barcode already belongs to ${duplicateMatch.item.item_code}`
          : isAr
            ? `ممنوع التكرار: كود الصنف ${duplicateMatch.item.item_code} مسجل بالفعل`
            : `Duplicate prevented: Item code ${duplicateMatch.item.item_code} already exists`;
      setSaveErrorBanner(msg);
      onNotify('error', msg);
      return;
    }

    const openQtyNum = !editing ? Math.max(0, Number(openQuantity) || 0) : 0;
    if (!editing && openQtyNum > 0) {
      const targetWh = openWarehouseId || defaultWarehouseId;
      if (!targetWh) {
        const msg = isAr ? 'يرجى تحديد المخزن لتسجيل الرصيد الافتتاحي' : 'Warehouse is required for opening balance';
        setSaveErrorBanner(msg);
        onNotify('error', msg);
        return;
      }
      if (isBatchTracked && !openBatch.trim()) {
        const msg = isAr ? 'رقم التشغيلة مطلوب للرصيد الافتتاحي لهذا الصنف' : 'Batch number is required for opening balance';
        setSaveErrorBanner(msg);
        onNotify('error', msg);
        return;
      }
      if (isExpiryTracked && !openExpiry) {
        const msg = isAr ? 'تاريخ الصلاحية مطلوب للرصيد الافتتاحي لهذا الصنف' : 'Expiry date is required for opening balance';
        setSaveErrorBanner(msg);
        onNotify('error', msg);
        return;
      }
      if (openExpiry && openExpiry <= todayIso()) {
        const msg = isAr ? 'لا يمكن تسجيل رصيد افتتاحي منتهي الصلاحية' : 'Cannot record an expired opening balance';
        setSaveErrorBanner(msg);
        onNotify('error', msg);
        return;
      }
    }

    const minVal = Math.max(0, Number(minStock) || 0);
    const maxVal = Math.max(0, Number(maxStock) || 0);
    const reorderVal = Math.max(0, Number(reorderLevel) || 0);

    setSaving(true);
    try {
      const payload = {
        item_code: cleanCode,
        barcode: barcode.trim(),
        name_ar: nameAr.trim(),
        name_en: nameEn.trim(),
        main_category: mainCategory,
        subcategory: subcategory.trim(),
        description: description.trim(),
        unit_of_measure: unitOfMeasure.trim(),
        manufacturer: manufacturer.trim(),
        model_number: modelNumber.trim(),
        min_stock_level: minVal,
        max_stock_level: maxVal,
        reorder_level: reorderVal,
        is_batch_tracked: isBatchTracked,
        is_expiry_tracked: isExpiryTracked,
        is_serialized: isSerialized,
        storage_requirements: storageReq.trim(),
        status,
      };

      const preparedExtraUnits = extraUnits
        .filter((u) => u.unit_name.trim() && u.conversion_factor > 0)
        .map((u) => ({
          unit_name: u.unit_name.trim(),
          conversion_factor: u.conversion_factor,
          barcode: u.barcode.trim(),
          is_default: false,
        }));

      if (editing) {
        const { error } = await supabase.from('items').update(payload).eq('id', editing.id);
        if (error) throw error;

        await supabase.from('item_units').delete().eq('item_id', editing.id);
        const unitRows = [
          {
            item_id: editing.id,
            unit_name: unitOfMeasure.trim(),
            conversion_factor: 1,
            barcode: barcode.trim(),
            is_default: true,
          },
          ...preparedExtraUnits.map((u) => ({
            item_id: editing.id,
            unit_name: u.unit_name,
            conversion_factor: u.conversion_factor,
            barcode: u.barcode,
            is_default: false,
          })),
        ];
        const { error: uErr } = await supabase.from('item_units').insert(unitRows);
        if (uErr) throw uErr;

        await recordAuditLog(supabase, userProfile, {
          action: 'UPDATE_ITEM',
          documentType: 'item',
          documentId: editing.id,
          documentNumber: cleanCode,
          oldValues: editing as unknown as Record<string, unknown>,
          newValues: payload,
          details: `Updated item master ${cleanCode}`,
        });

        onNotify('success', isAr ? 'تم تحديث بيانات الصنف بنجاح' : 'Item updated successfully');
      } else {
        const selectedExtraUnit = preparedExtraUnits.find((u) => u.unit_name === openUnit);
        const openCf = selectedExtraUnit ? selectedExtraUnit.conversion_factor : 1;

        const { data: rpcRes, error: rpcErr } = await supabase.rpc(
          'create_item_with_opening_balance',
          {
            p_item: payload,
            p_units: preparedExtraUnits,
            p_opening:
              openQtyNum > 0
                ? {
                    quantity: openQtyNum,
                    conversion_factor: openCf,
                    warehouse_id: openWarehouseId || defaultWarehouseId || null,
                    storage_location_id: openLocationId || null,
                    batch_number: openBatch.trim(),
                    production_date: openProdDate || null,
                    expiry_date: openExpiry || null,
                    document_reference: openDocRef.trim() || `OPEN-${cleanCode}`,
                    notes: openNotes.trim(),
                  }
                : null,
          }
        );
        if (rpcErr) throw rpcErr;

        const postedQty = Number((rpcRes as { opening_quantity_posted?: number } | null)?.opening_quantity_posted ?? 0);
        onNotify(
          'success',
          postedQty > 0
            ? isAr
              ? `تم إنشاء الصنف وتسجيل رصيد افتتاحي (${postedQty} ${unitOfMeasure.trim()}) بحركة موثقة`
              : `Item created with opening balance (${postedQty} ${unitOfMeasure.trim()})`
            : isAr
              ? 'تمت إضافة بيانات الصنف بنجاح (بدون رصيد افتتاحي)'
              : 'Item master created successfully (no opening stock movement)'
        );
      }

      setIsDirty(false);
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      const msg = formatSupabaseError(err, lang, {
        ar: 'فشل حفظ بيانات الصنف.',
        en: 'Failed to save item.',
      });
      setSaveErrorBanner(msg);
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleQaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setQaUploading(true);
    try {
      const att = await uploadPrivateAttachment(supabase, file, 'receipts');
      setQaAttachments((prev) => [...prev, att]);
      onNotify('success', isAr ? 'تم رفع المرفق بنجاح' : 'Attachment uploaded');
    } catch (err) {
      const msg = formatSupabaseError(err, lang, {
        ar: 'فشل رفع المرفق.',
        en: 'Attachment upload failed.',
      });
      onNotify('error', msg);
    } finally {
      setQaUploading(false);
      e.target.value = '';
    }
  };

  const handleQuickAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickAddItem || !canAddStock) return;
    setQaErrorBanner('');

    const qtyNum = Number(qaQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      const msg = isAr ? 'يرجى إدخال كمية أكبر من الصفر' : 'Quantity must be greater than zero';
      setQaErrorBanner(msg);
      onNotify('error', msg);
      return;
    }
    const targetWh = qaWarehouseId || defaultWarehouseId;
    if (!targetWh) {
      const msg = isAr ? 'يرجى تحديد المخزن المستلم' : 'Warehouse is required';
      setQaErrorBanner(msg);
      onNotify('error', msg);
      return;
    }
    if (quickAddItem.is_batch_tracked && !qaBatch.trim()) {
      const msg = isAr ? 'رقم التشغيلة مطلوب لهذا الصنف' : 'Batch number is required for this item';
      setQaErrorBanner(msg);
      onNotify('error', msg);
      return;
    }
    if (quickAddItem.is_expiry_tracked && !qaExpiry) {
      const msg = isAr ? 'تاريخ الصلاحية مطلوب لهذا الصنف' : 'Expiry date is required for this item';
      setQaErrorBanner(msg);
      onNotify('error', msg);
      return;
    }
    if (qaExpiry && qaExpiry <= todayIso()) {
      const msg = isAr ? 'لا يمكن إضافة تشغيلة منتهية الصلاحية للمخزون' : 'Cannot add an expired batch to stock';
      setQaErrorBanner(msg);
      onNotify('error', msg);
      return;
    }

    const availableUnits = [
      { unit_name: quickAddItem.unit_of_measure, conversion_factor: 1 },
      ...(quickAddItem.item_units ?? [])
        .filter((u) => !u.is_default)
        .map((u) => ({ unit_name: u.unit_name, conversion_factor: Number(u.conversion_factor) || 1 })),
    ];
    const chosenUnit = availableUnits.find((u) => u.unit_name === qaUnit) ?? availableUnits[0];

    setQaSaving(true);
    try {
      const { data: rpcData, error } = await supabase.rpc('quick_add_item_stock', {
        p_warehouse_id: targetWh,
        p_item_id: quickAddItem.id,
        p_quantity: qtyNum,
        p_unit: chosenUnit.unit_name,
        p_conversion_factor: chosenUnit.conversion_factor,
        p_supplier_id: qaSourceType === 'supplier' && qaSupplierId ? qaSupplierId : null,
        p_source_label:
          qaSourceType === 'custom'
            ? qaSourceLabel.trim()
            : qaSupplierId
              ? suppliers.find((s) => s.id === qaSupplierId)?.name || ''
              : qaSourceLabel.trim(),
        p_reference_number: qaRefNum.trim(),
        p_batch_number: qaBatch.trim(),
        p_production_date: qaProdDate || null,
        p_expiry_date: qaExpiry || null,
        p_storage_location_id: qaLocationId || null,
        p_receipt_date: qaDate || todayIso(),
        p_notes: qaNotes.trim(),
        p_attachments: qaAttachments,
      });
      if (error) throw error;

      const receiptNum = (rpcData as { receipt_number?: string } | null)?.receipt_number || '';
      onNotify(
        'success',
        isAr
          ? `تمت إضافة الكمية وتحديث المخزون بإذن استلام موثق (${receiptNum})`
          : `Stock quantity added via documented receipt (${receiptNum})`
      );
      setQuickAddItem(null);
      await onRefresh();
    } catch (err) {
      const msg = formatSupabaseError(err, lang, {
        ar: 'فشل إضافة الكمية إلى المخزون.',
        en: 'Failed to add stock quantity.',
      });
      setQaErrorBanner(msg);
      onNotify('error', msg);
    } finally {
      setQaSaving(false);
    }
  };

  const handleConfirmToggleStatus = async () => {
    if (!canManage || !statusToggleTarget) return;
    const nextStatus: EntityStatus =
      statusToggleTarget.status === 'active' ? 'inactive' : 'active';
    setTogglingStatus(true);
    try {
      const { error } = await supabase
        .from('items')
        .update({ status: nextStatus })
        .eq('id', statusToggleTarget.id);
      if (error) throw error;
      await recordAuditLog(supabase, userProfile, {
        action: nextStatus === 'active' ? 'ACTIVATE_ITEM' : 'DEACTIVATE_ITEM',
        documentType: 'item',
        documentId: statusToggleTarget.id,
        documentNumber: statusToggleTarget.item_code,
        oldValues: { status: statusToggleTarget.status },
        newValues: { status: nextStatus },
        details: `Changed item ${statusToggleTarget.item_code} status to ${nextStatus}`,
      });
      onNotify('success', isAr ? 'تم تحديث حالة الصنف' : 'Item status updated');
      setStatusToggleTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify(
        'error',
        formatSupabaseError(err, lang, {
          ar: 'فشل تحديث حالة الصنف',
          en: 'Status update failed',
        })
      );
    } finally {
      setTogglingStatus(false);
    }
  };

  const columns: DataTableColumn<Item>[] = [
    {
      key: 'code',
      header: isAr ? 'الكود والباركود' : 'Code & Barcode',
      sortable: true,
      sortValue: (it) => it.item_code,
      exportValue: (it) => it.item_code,
      render: (it) => (
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[#1E56A0] flex items-center justify-center shrink-0">
            <Package className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="font-mono-tabular font-bold text-slate-900 text-xs">{it.item_code}</p>
            <p className="font-mono-tabular text-[11px] text-slate-500">{it.barcode || '-'}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'name',
      header: isAr ? 'اسم الصنف' : 'Item Name',
      sortable: true,
      sortValue: (it) => (isAr ? it.name_ar : it.name_en),
      exportValue: (it) => `${it.name_ar} / ${it.name_en}`,
      render: (it) => (
        <div className="min-w-0 max-w-xs">
          <p className="font-semibold text-slate-900 truncate">{isAr ? it.name_ar : it.name_en}</p>
          <p className="text-xs text-slate-500 truncate">{isAr ? it.name_en : it.name_ar}</p>
        </div>
      ),
    },
    {
      key: 'category',
      header: isAr ? 'التصنيف والوحدة' : 'Category & Unit',
      sortable: true,
      sortValue: (it) => it.main_category,
      exportValue: (it) => `${CATEGORY_LABELS[it.main_category]?.[lang] ?? it.main_category} (${it.unit_of_measure})`,
      render: (it) => (
        <div className="text-xs">
          <p className="font-medium text-slate-800">{CATEGORY_LABELS[it.main_category]?.[lang] ?? it.main_category}</p>
          <p className="text-slate-500">
            {it.unit_of_measure}
            {(it.item_units?.length ?? 0) > 1 ? ` (+${(it.item_units?.length ?? 1) - 1})` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'available',
      header: isAr ? 'الرصيد المتاح' : 'Available',
      align: 'end',
      sortable: true,
      sortValue: (it) => itemSummaryMap.get(it.id)?.available ?? 0,
      exportValue: (it) => itemSummaryMap.get(it.id)?.available ?? 0,
      render: (it) => {
        const s = itemSummaryMap.get(it.id);
        return (
          <div className="text-end font-mono-tabular">
            <p className="font-bold text-slate-900">{(s?.available ?? 0).toLocaleString()}</p>
            {(s?.reserved ?? 0) > 0 && (
              <p className="text-[11px] text-amber-700">
                {isAr ? 'محجوز:' : 'Res:'} {s?.reserved}
              </p>
            )}
          </div>
        );
      },
    },
    {
      key: 'min',
      header: isAr ? 'الحد الأدنى' : 'Min Level',
      align: 'end',
      sortable: true,
      sortValue: (it) => Number(it.min_stock_level),
      exportValue: (it) => Number(it.min_stock_level),
      render: (it) => <span className="font-mono-tabular text-slate-700">{it.min_stock_level}</span>,
    },
    {
      key: 'tracking',
      header: isAr ? 'التتبع' : 'Tracking',
      defaultHidden: true,
      exportValue: (it) =>
        [
          it.is_batch_tracked ? 'Batch' : '',
          it.is_expiry_tracked ? 'Expiry' : '',
          it.is_serialized ? 'Serial' : '',
        ]
          .filter(Boolean)
          .join(', '),
      render: (it) => {
        const labels = [
          it.is_batch_tracked ? (isAr ? 'تشغيلة' : 'Batch') : null,
          it.is_expiry_tracked ? (isAr ? 'صلاحية' : 'Expiry') : null,
          it.is_serialized ? (isAr ? 'سيريال' : 'Serial') : null,
        ].filter(Boolean);
        return <span className="text-xs text-slate-600">{labels.length ? labels.join(' · ') : '-'}</span>;
      },
    },
    {
      key: 'stockStatus',
      header: isAr ? 'حالة الرصيد' : 'Stock Status',
      sortable: true,
      sortValue: (it) => itemSummaryMap.get(it.id)?.stockStatus ?? 'in_stock',
      exportValue: (it) =>
        STOCK_STATUS_LABELS[itemSummaryMap.get(it.id)?.stockStatus ?? 'in_stock'][lang],
      render: (it) => (
        <StatusBadge
          domain="item_stock"
          status={itemSummaryMap.get(it.id)?.stockStatus ?? 'in_stock'}
          lang={lang}
        />
      ),
    },
    {
      key: 'actions',
      header: isAr ? 'الإجراءات' : 'Actions',
      align: 'end',
      render: (it) => (
        <div
          className="inline-flex items-center gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          {canAddStock && it.status === 'active' && (
            <button
              type="button"
              onClick={() => openQuickAddModal(it)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-50 border border-teal-200 text-teal-800 hover:bg-teal-100 text-[11px] font-bold whitespace-nowrap"
              title={isAr ? 'إضافة كمية للمخزون لهذا الصنف' : 'Add Stock Quantity'}
            >
              <PackagePlus className="w-3.5 h-3.5" />
              <span>{isAr ? '+ إضافة كمية' : '+ Add Stock'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setDetailItem(it);
              setDetailTab('master');
            }}
            className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-[#1E56A0]"
            title={isAr ? 'عرض التفاصيل' : 'View Details'}
            aria-label={`${isAr ? 'عرض' : 'View'} ${it.item_code}`}
          >
            <Eye className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setDetailItem(it);
              setDetailTab('stock_card');
            }}
            className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-[#0F3D5E]"
            title={isAr ? 'كارت الصنف وسجل الحركات' : 'Stock Card'}
            aria-label={`${isAr ? 'كارت الصنف' : 'Stock Card'} ${it.item_code}`}
          >
            <History className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() =>
              setBarcodeLabels([
                {
                  code: it.item_code,
                  barcode: it.barcode || it.item_code,
                  titleAr: it.name_ar,
                  titleEn: it.name_en,
                  subtitle: it.unit_of_measure,
                },
              ])
            }
            className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-[#0F3D5E]"
            title={isAr ? 'طباعة باركود الصنف' : 'Print Item Barcode'}
          >
            <Barcode className="w-4 h-4" />
          </button>
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => openEdit(it)}
                className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-[#0F3D5E]"
                title={isAr ? 'تعديل بيانات الصنف' : 'Edit Item'}
                aria-label={`${isAr ? 'تعديل' : 'Edit'} ${it.item_code}`}
              >
                <Pencil className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setStatusToggleTarget(it)}
                className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-amber-700"
                title={it.status === 'active' ? (isAr ? 'إيقاف' : 'Deactivate') : isAr ? 'تفعيل' : 'Activate'}
                aria-label={`${it.status === 'active' ? (isAr ? 'إيقاف' : 'Deactivate') : isAr ? 'تفعيل' : 'Activate'} ${it.item_code}`}
              >
                <Power className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      ),
    },
  ];

  const liveDetailItem = detailItem ? items.find((i) => i.id === detailItem.id) ?? detailItem : null;
  const detailSummary = liveDetailItem ? itemSummaryMap.get(liveDetailItem.id) : null;
  const detailLedger = useMemo(() => {
    if (!liveDetailItem) return [];
    const itemMovements = movements.filter((m) => m.item_id === liveDetailItem.id);
    return buildItemCardLedger(itemMovements);
  }, [liveDetailItem, movements]);

  const detailOpeningMovements = useMemo(() => {
    if (!liveDetailItem) return [];
    return movements.filter(
      (m) => m.item_id === liveDetailItem.id && m.movement_type === 'opening_balance'
    );
  }, [liveDetailItem, movements]);

  const detailAttachments = useMemo(() => {
    if (!liveDetailItem) return [];
    const list: Array<{ receiptNumber: string; att: ReceiptAttachment }> = [];
    for (const r of receipts) {
      if ((r.stock_receipt_items ?? []).some((li) => li.item_id === liveDetailItem.id)) {
        for (const att of r.attachments ?? []) {
          list.push({ receiptNumber: r.receipt_number, att });
        }
      }
    }
    return list;
  }, [liveDetailItem, receipts]);

  const openModalLocations = useMemo(
    () =>
      storageLocations.filter(
        (loc) =>
          loc.status === 'active' &&
          (!openWarehouseId || loc.warehouse_id === openWarehouseId)
      ),
    [storageLocations, openWarehouseId]
  );

  const qaLocations = useMemo(
    () =>
      storageLocations.filter(
        (loc) =>
          loc.status === 'active' &&
          (!qaWarehouseId || loc.warehouse_id === qaWarehouseId)
      ),
    [storageLocations, qaWarehouseId]
  );

  return (
    <div className="space-y-4">
      <DataTable
        tableId="items_catalog"
        lang={lang}
        rows={filtered}
        columns={columns}
        getRowId={(it) => it.id}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={isAr ? 'بحث بالاسم أو الكود أو الباركود...' : 'Search name, code, barcode...'}
        defaultSortKey="code"
        exportFileName="AAST_Hospital_Items"
        exportSheetName="Items"
        onRowClick={(it) => {
          setDetailItem(it);
          setDetailTab('master');
        }}
        filterSlot={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              title={isAr ? 'مسح باركود للبحث' : 'Scan Barcode to Search'}
              className="p-2 min-h-[40px] min-w-[40px] rounded-lg border border-slate-200 bg-white text-[#0F3D5E] hover:bg-slate-50 flex items-center justify-center"
            >
              <ScanLine className="w-4 h-4" />
            </button>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | MainCategory)}
              className="px-3 py-2 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 bg-white"
              aria-label={isAr ? 'تصفية بالتصنيف' : 'Filter by category'}
            >
              <option value="all">{isAr ? 'جميع التصنيفات' : 'All Categories'}</option>
              {allCategoryOptions.map((cat) => (
                <option key={cat} value={cat}>
                  {getCategoryLabel(cat, lang, itemCategories)}
                </option>
              ))}
            </select>
            <select
              value={stockFilter}
              onChange={(e) => setStockFilter(e.target.value as 'all' | ItemStockStatus)}
              className="px-3 py-2 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 bg-white"
              aria-label={isAr ? 'حالة الرصيد' : 'Stock status filter'}
            >
              <option value="all">{isAr ? 'كل حالات الرصيد' : 'All Stock States'}</option>
              <option value="in_stock">{STOCK_STATUS_LABELS.in_stock[lang]}</option>
              <option value="low_stock">{STOCK_STATUS_LABELS.low_stock[lang]}</option>
              <option value="out_of_stock">{STOCK_STATUS_LABELS.out_of_stock[lang]}</option>
              <option value="inactive">{STOCK_STATUS_LABELS.inactive[lang]}</option>
            </select>
          </div>
        }
        toolbarExtraSlot={
          <div className="flex items-center gap-2">
            {filtered.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setBarcodeLabels(
                    filtered.slice(0, 40).map((it) => ({
                      code: it.item_code,
                      barcode: it.barcode || it.item_code,
                      titleAr: it.name_ar,
                      titleEn: it.name_en,
                      subtitle: it.unit_of_measure,
                    }))
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 whitespace-nowrap"
              >
                <Barcode className="w-4 h-4 text-[#0F3D5E]" />
                <span>{isAr ? 'ملصقات باركود' : 'Barcodes'}</span>
              </button>
            )}
            {canManage && (
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46] transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'إضافة صنف' : 'Add Item'}</span>
              </button>
            )}
          </div>
        }
        emptyTitle={isAr ? 'لا توجد أصناف مطابقة' : 'No matching items'}
        emptyDescription={
          isAr ? 'عدّل معايير البحث أو أضف صنفًا جديدًا إلى الدليل.' : 'Adjust filters or add a new item to the catalog.'
        }
        emptyActionLabel={canManage ? (isAr ? 'إضافة صنف جديد' : 'Add First Item') : undefined}
        onEmptyAction={canManage ? openCreate : undefined}
      />

      {/* Enhanced 6-Tab Item Detail View Modal */}
      {liveDetailItem && detailSummary && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex flex-wrap items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[#1E56A0] flex items-center justify-center shrink-0">
                  <Package className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tabular text-xs font-bold text-[#0F3D5E]">
                      {liveDetailItem.item_code}
                    </span>
                    {liveDetailItem.barcode && (
                      <span className="font-mono-tabular text-[11px] text-slate-500">
                        · {liveDetailItem.barcode}
                      </span>
                    )}
                    <StatusBadge domain="item_stock" status={detailSummary.stockStatus} lang={lang} />
                  </div>
                  <h3 className="text-base font-bold text-slate-900 truncate">
                    {isAr ? liveDetailItem.name_ar : liveDetailItem.name_en}
                  </h3>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canAddStock && liveDetailItem.status === 'active' && (
                  <button
                    type="button"
                    onClick={() => openQuickAddModal(liveDetailItem)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-[#0D9488] text-white text-xs font-semibold hover:bg-[#0F766E] whitespace-nowrap"
                  >
                    <PackagePlus className="w-4 h-4" />
                    <span>{isAr ? '+ إضافة كمية للمخزون' : '+ Add Stock'}</span>
                  </button>
                )}
                {canManage && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = liveDetailItem;
                      setDetailItem(null);
                      openEdit(target);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>{isAr ? 'تعديل' : 'Edit'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailItem(null)}
                  className="p-2 min-h-[40px] min-w-[40px] rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center"
                  aria-label={isAr ? 'إغلاق' : 'Close'}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Persistent Stock Summary KPI Strip */}
            <div className="px-6 py-3 border-b border-slate-200 bg-slate-50/50 grid grid-cols-2 sm:grid-cols-6 gap-2.5 shrink-0">
              <div className="p-2.5 rounded-lg border border-slate-200 bg-white">
                <p className="text-[11px] text-slate-500">{isAr ? 'المتاح الآن' : 'Available'}</p>
                <p className="text-base font-bold font-mono-tabular text-[#0F3D5E]">
                  {detailSummary.available.toLocaleString()} {liveDetailItem.unit_of_measure}
                </p>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 bg-white">
                <p className="text-[11px] text-slate-500">{isAr ? 'إجمالي الوارد' : 'Total Received'}</p>
                <p className="text-base font-bold font-mono-tabular text-teal-700">
                  {detailSummary.totalReceived.toLocaleString()}
                </p>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 bg-white">
                <p className="text-[11px] text-slate-500">{isAr ? 'إجمالي المنصرف' : 'Total Issued'}</p>
                <p className="text-base font-bold font-mono-tabular text-slate-900">
                  {detailSummary.totalIssued.toLocaleString()}
                </p>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 bg-white">
                <p className="text-[11px] text-slate-500">{isAr ? 'المحجوز' : 'Reserved'}</p>
                <p className="text-base font-bold font-mono-tabular text-amber-700">
                  {detailSummary.reserved.toLocaleString()}
                </p>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 bg-white">
                <p className="text-[11px] text-slate-500">{isAr ? 'الحجر' : 'Quarantined'}</p>
                <p className="text-base font-bold font-mono-tabular text-red-700">
                  {detailSummary.quarantined.toLocaleString()}
                </p>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 bg-white">
                <p className="text-[11px] text-slate-500">{isAr ? 'أدنى / أقصى' : 'Min / Max'}</p>
                <p className="text-base font-bold font-mono-tabular text-slate-900">
                  {liveDetailItem.min_stock_level} / {liveDetailItem.max_stock_level}
                </p>
              </div>
            </div>

            {/* 6 Detail Tabs */}
            <div className="px-6 border-b border-slate-200 bg-slate-50/70 flex items-center gap-1 overflow-x-auto shrink-0">
              {(
                [
                  { id: 'master', label: isAr ? 'بيانات الصنف' : 'Item Master' },
                  { id: 'balance', label: isAr ? 'رصيد المخزون' : 'Stock Balance' },
                  { id: 'receiving', label: isAr ? 'سجل الوارد' : 'Receiving History' },
                  { id: 'issuing', label: isAr ? 'سجل الصرف' : 'Issuing History' },
                  { id: 'stock_card', label: isAr ? 'سجل حركات الصنف' : 'Stock Card' },
                  { id: 'batches', label: isAr ? 'التشغيلات وتواريخ الصلاحية' : 'Batches & Expiry' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDetailTab(tab.id)}
                  className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 whitespace-nowrap shrink-0 transition-colors ${
                    detailTab === tab.id
                      ? 'border-[#0F3D5E] text-[#0F3D5E]'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {detailTab === 'master' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 p-4 rounded-xl border border-slate-200 text-sm">
                    <div>
                      <p className="text-xs text-slate-500">{isAr ? 'الاسم بالعربية' : 'Arabic Name'}</p>
                      <p className="font-semibold text-slate-900">{liveDetailItem.name_ar}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">{isAr ? 'الاسم بالإنجليزية' : 'English Name'}</p>
                      <p className="font-semibold text-slate-900">{liveDetailItem.name_en}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">{isAr ? 'التصنيف' : 'Category'}</p>
                      <p className="font-medium text-slate-800">
                        {CATEGORY_LABELS[liveDetailItem.main_category]?.[lang] ?? liveDetailItem.main_category}
                        {liveDetailItem.subcategory ? ` / ${liveDetailItem.subcategory}` : ''}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">{isAr ? 'الشركة المصنعة والموديل' : 'Manufacturer & Model'}</p>
                      <p className="font-medium text-slate-800">
                        {[liveDetailItem.manufacturer, liveDetailItem.model_number].filter(Boolean).join(' · ') || '-'}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">{isAr ? 'حد إعادة الطلب' : 'Reorder Level'}</p>
                      <p className="font-mono-tabular font-semibold text-slate-800">
                        {liveDetailItem.reorder_level} {liveDetailItem.unit_of_measure}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">{isAr ? 'أقرب تاريخ صلاحية' : 'Earliest Expiry'}</p>
                      <p className="font-mono-tabular font-semibold text-slate-800">
                        {detailSummary.earliestExpiry || '-'}
                      </p>
                    </div>
                  </div>

                  <div className="p-4 rounded-xl border border-slate-200 space-y-2">
                    <h4 className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-[#1E56A0]" />
                      <span>{isAr ? 'المواصفات واشتراطات التخزين والتتبع' : 'Specifications, Storage & Traceability'}</span>
                    </h4>
                    <p className="text-sm text-slate-700">
                      <strong className="text-xs text-slate-500">{isAr ? 'اشتراطات التخزين: ' : 'Storage: '}</strong>
                      {liveDetailItem.storage_requirements || (isAr ? 'تخزين قياسي' : 'Standard storage')}
                    </p>
                    {liveDetailItem.description && (
                      <p className="text-sm text-slate-600">{liveDetailItem.description}</p>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1 text-xs">
                      <span className={`px-2.5 py-1 rounded border ${liveDetailItem.is_batch_tracked ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#0F3D5E] font-semibold' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
                        {isAr ? 'تتبع التشغيلة:' : 'Batch:'} {liveDetailItem.is_batch_tracked ? (isAr ? 'مفعل' : 'Yes') : (isAr ? 'غير مفعل' : 'No')}
                      </span>
                      <span className={`px-2.5 py-1 rounded border ${liveDetailItem.is_expiry_tracked ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#0F3D5E] font-semibold' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
                        {isAr ? 'تتبع الصلاحية:' : 'Expiry:'} {liveDetailItem.is_expiry_tracked ? (isAr ? 'مفعل' : 'Yes') : (isAr ? 'غير مفعل' : 'No')}
                      </span>
                      <span className={`px-2.5 py-1 rounded border ${liveDetailItem.is_serialized ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#0F3D5E] font-semibold' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
                        {isAr ? 'تتبع السيريال:' : 'Serial:'} {liveDetailItem.is_serialized ? (isAr ? 'مفعل' : 'Yes') : (isAr ? 'غير مفعل' : 'No')}
                      </span>
                    </div>
                  </div>

                  <div className="p-4 rounded-xl border border-slate-200 space-y-2.5">
                    <h4 className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-[#1E56A0]" />
                      <span>{isAr ? 'وحدات القياس ومعاملات التحويل' : 'Configured Units of Measure'}</span>
                    </h4>
                    <div className="flex flex-wrap gap-2">
                      {(liveDetailItem.item_units?.length
                        ? liveDetailItem.item_units
                        : [
                            {
                              id: 'base',
                              unit_name: liveDetailItem.unit_of_measure,
                              conversion_factor: 1,
                              barcode: liveDetailItem.barcode,
                              is_default: true,
                            },
                          ]
                      ).map((u) => (
                        <div key={u.id} className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs">
                          <span className="font-bold text-slate-900">{u.unit_name}</span>
                          <span className="font-mono-tabular text-slate-500 ms-2">×{u.conversion_factor}</span>
                          {u.barcode && (
                            <span className="font-mono-tabular text-[11px] text-slate-500 ms-2">
                              ({u.barcode})
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="p-4 rounded-xl border border-slate-200 space-y-2.5">
                    <h4 className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                      <Paperclip className="w-3.5 h-3.5 text-[#1E56A0]" />
                      <span>
                        {isAr ? 'المرفقات المرتبطة بأذون الاستلام' : 'Attachments from Linked Receipts'}
                      </span>
                    </h4>
                    {detailAttachments.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        {isAr ? 'لا توجد مرفقات مرتبطة بهذا الصنف' : 'No linked receipt attachments found'}
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {detailAttachments.map((entry, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => openPrivateAttachment(supabase, entry.att)}
                            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-[#EFF6FF] text-xs font-medium text-slate-700"
                          >
                            <Paperclip className="w-3.5 h-3.5 text-[#1E56A0]" />
                            <span className="font-mono-tabular text-slate-500">{entry.receiptNumber}</span>
                            <span>{entry.att.name}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {detailTab === 'balance' && (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                      <tr>
                        <th className="px-4 py-3 text-start">{isAr ? 'المخزن' : 'Warehouse'}</th>
                        <th className="px-4 py-3 text-end">{isAr ? 'المتاح' : 'Available'}</th>
                        <th className="px-4 py-3 text-end">{isAr ? 'المحجوز' : 'Reserved'}</th>
                        <th className="px-4 py-3 text-end">{isAr ? 'الإجمالي' : 'Total'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {balances.filter((b) => b.item_id === liveDetailItem.id).length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-4 py-8 text-center text-slate-500 text-xs">
                            {isAr ? 'لا توجد أرصدة مسجلة لهذا الصنف' : 'No warehouse balances found'}
                          </td>
                        </tr>
                      ) : (
                        balances
                          .filter((b) => b.item_id === liveDetailItem.id)
                          .map((b) => {
                            const wh = b.warehouses || warehouseMap.get(b.warehouse_id);
                            return (
                              <tr key={b.id}>
                                <td className="px-4 py-3 font-medium text-slate-900">
                                  {wh ? (isAr ? wh.name_ar : wh.name_en) : b.warehouse_id}
                                </td>
                                <td className="px-4 py-3 text-end font-mono-tabular font-bold text-slate-900">
                                  {b.available_quantity}
                                </td>
                                <td className="px-4 py-3 text-end font-mono-tabular text-amber-700">
                                  {b.reserved_quantity}
                                </td>
                                <td className="px-4 py-3 text-end font-mono-tabular font-semibold text-slate-900">
                                  {b.total_quantity}
                                </td>
                              </tr>
                            );
                          })
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {detailTab === 'receiving' && (
                <div className="space-y-4">
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="px-3.5 py-2.5 text-start">{isAr ? 'إذن الاستلام' : 'Receipt #'}</th>
                          <th className="px-3.5 py-2.5 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                          <th className="px-3.5 py-2.5 text-start">{isAr ? 'المورد / المصدر' : 'Supplier / Source'}</th>
                          <th className="px-3.5 py-2.5 text-start">{isAr ? 'التشغيلة' : 'Batch'}</th>
                          <th className="px-3.5 py-2.5 text-start">{isAr ? 'الصلاحية' : 'Expiry'}</th>
                          <th className="px-3.5 py-2.5 text-end">{isAr ? 'المقبول' : 'Accepted'}</th>
                          <th className="px-3.5 py-2.5 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {detailSummary.receiptLines.length === 0 && detailOpeningMovements.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                              {isAr ? 'لا توجد أذون استلام لهذا الصنف' : 'No receiving history for this item'}
                            </td>
                          </tr>
                        ) : (
                          <>
                            {detailOpeningMovements.map((om) => (
                              <tr key={om.id} className="bg-[#EFF6FF]/40">
                                <td className="px-3.5 py-2.5 font-mono-tabular font-semibold text-[#0F3D5E]">
                                  {om.reference_number || om.movement_number}
                                </td>
                                <td className="px-3.5 py-2.5 font-mono-tabular">{om.created_at.slice(0, 10)}</td>
                                <td className="px-3.5 py-2.5 font-medium text-[#0F3D5E]">
                                  {isAr ? 'رصيد افتتاحي عند إنشاء الصنف' : 'Opening Balance'}
                                </td>
                                <td className="px-3.5 py-2.5 font-mono-tabular">{om.batch_number || '-'}</td>
                                <td className="px-3.5 py-2.5 font-mono-tabular">{om.expiry_date || '-'}</td>
                                <td className="px-3.5 py-2.5 text-end font-mono-tabular font-bold text-teal-700">
                                  +{om.quantity_change}
                                </td>
                                <td className="px-3.5 py-2.5">
                                  <span className="text-[11px] font-semibold text-[#0F3D5E]">
                                    {MOVEMENT_TYPE_LABELS.opening_balance[lang]}
                                  </span>
                                </td>
                              </tr>
                            ))}
                            {detailSummary.receiptLines.map((rl, idx) => (
                              <tr key={`${rl.receipt.id}-${idx}`}>
                                <td className="px-3.5 py-2.5 font-mono-tabular font-semibold">
                                  {rl.receipt.receipt_number}
                                </td>
                                <td className="px-3.5 py-2.5 font-mono-tabular">{rl.receipt.receipt_date}</td>
                                <td className="px-3.5 py-2.5">
                                  {rl.receipt.suppliers?.name || rl.receipt.source_label || '-'}
                                </td>
                                <td className="px-3.5 py-2.5 font-mono-tabular">{rl.batch || '-'}</td>
                                <td className="px-3.5 py-2.5 font-mono-tabular">{rl.expiry || '-'}</td>
                                <td className="px-3.5 py-2.5 text-end font-mono-tabular font-bold">
                                  {rl.accepted}
                                </td>
                                <td className="px-3.5 py-2.5">
                                  <StatusBadge domain="receipt" status={rl.receipt.status} lang={lang} />
                                </td>
                              </tr>
                            ))}
                          </>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {detailTab === 'issuing' && (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-3.5 py-2.5 text-start">{isAr ? 'إذن الصرف' : 'Issue #'}</th>
                        <th className="px-3.5 py-2.5 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                        <th className="px-3.5 py-2.5 text-start">{isAr ? 'القسم' : 'Department'}</th>
                        <th className="px-3.5 py-2.5 text-start">{isAr ? 'المستلم' : 'Recipient'}</th>
                        <th className="px-3.5 py-2.5 text-start">{isAr ? 'التشغيلة' : 'Batch'}</th>
                        <th className="px-3.5 py-2.5 text-end">{isAr ? 'المنصرف' : 'Issued'}</th>
                        <th className="px-3.5 py-2.5 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detailSummary.issueLines.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                            {isAr ? 'لا توجد أذون صرف لهذا الصنف' : 'No issuing history for this item'}
                          </td>
                        </tr>
                      ) : (
                        detailSummary.issueLines.map((il, idx) => (
                          <tr key={`${il.issue.id}-${idx}`}>
                            <td className="px-3.5 py-2.5 font-mono-tabular font-semibold">
                              {il.issue.issue_number}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono-tabular">{il.issue.issue_date}</td>
                            <td className="px-3.5 py-2.5">
                              {il.issue.departments
                                ? isAr
                                  ? il.issue.departments.name_ar
                                  : il.issue.departments.name_en
                                : '-'}
                            </td>
                            <td className="px-3.5 py-2.5">{il.issue.recipient_name || '-'}</td>
                            <td className="px-3.5 py-2.5 font-mono-tabular">{il.batch || '-'}</td>
                            <td className="px-3.5 py-2.5 text-end font-mono-tabular font-bold">
                              {il.quantity}
                            </td>
                            <td className="px-3.5 py-2.5">
                              <StatusBadge domain="stock_issue" status={il.issue.status} lang={lang} />
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {detailTab === 'stock_card' && (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-3 py-2.5 text-start">{isAr ? 'التاريخ والوقت' : 'Timestamp'}</th>
                        <th className="px-3 py-2.5 text-start">{isAr ? 'رقم الحركة' : 'Movement #'}</th>
                        <th className="px-3 py-2.5 text-start">{isAr ? 'نوع الحركة' : 'Type'}</th>
                        <th className="px-3 py-2.5 text-start">{isAr ? 'المستند' : 'Doc Ref'}</th>
                        <th className="px-3 py-2.5 text-start">{isAr ? 'التشغيلة' : 'Batch'}</th>
                        <th className="px-3 py-2.5 text-end">{isAr ? 'قبل' : 'Before'}</th>
                        <th className="px-3 py-2.5 text-end">{isAr ? 'وارد (+)' : 'In (+)'}</th>
                        <th className="px-3 py-2.5 text-end">{isAr ? 'منصرف (-)' : 'Out (-)'}</th>
                        <th className="px-3 py-2.5 text-end">{isAr ? 'بعد' : 'After'}</th>
                        <th className="px-3 py-2.5 text-start">{isAr ? 'المنفذ' : 'User'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detailLedger.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                            {isAr ? 'لا توجد حركات مسجلة في كارت الصنف' : 'No ledger entries recorded'}
                          </td>
                        </tr>
                      ) : (
                        detailLedger.map((entry) => {
                          const delta = Number(entry.quantity_change) || 0;
                          const actor = entry.performed_by ? usersMap.get(entry.performed_by) : undefined;
                          const actorName = actor
                            ? isAr
                              ? actor.full_name_ar || actor.full_name_en || actor.email
                              : actor.full_name_en || actor.full_name_ar || actor.email
                            : '-';
                          return (
                            <tr key={entry.id}>
                              <td className="px-3 py-2.5 font-mono-tabular text-slate-600 whitespace-nowrap">
                                {entry.created_at.slice(0, 16).replace('T', ' ')}
                              </td>
                              <td className="px-3 py-2.5 font-mono-tabular font-semibold text-slate-900">
                                {entry.movement_number}
                              </td>
                              <td className="px-3 py-2.5">
                                <span className="font-semibold text-[#0F3D5E]">
                                  {MOVEMENT_TYPE_LABELS[entry.movement_type]?.[lang] ?? entry.movement_type}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 font-mono-tabular text-slate-600">
                                {entry.reference_number || '-'}
                              </td>
                              <td className="px-3 py-2.5 font-mono-tabular text-slate-600">
                                {entry.batch_number || '-'}
                              </td>
                              <td className="px-3 py-2.5 text-end font-mono-tabular">
                                {entry.balance_before}
                              </td>
                              <td className="px-3 py-2.5 text-end font-mono-tabular font-bold text-teal-700">
                                {delta > 0 ? `+${delta}` : '-'}
                              </td>
                              <td className="px-3 py-2.5 text-end font-mono-tabular font-bold text-red-700">
                                {delta < 0 ? Math.abs(delta) : '-'}
                              </td>
                              <td className="px-3 py-2.5 text-end font-mono-tabular font-bold text-slate-900">
                                {entry.running_balance}
                              </td>
                              <td className="px-3 py-2.5 text-slate-600 truncate max-w-[140px]">
                                {actorName}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {detailTab === 'batches' && (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-3.5 py-2.5 text-start">{isAr ? 'رقم التشغيلة' : 'Batch #'}</th>
                        <th className="px-3.5 py-2.5 text-start">{isAr ? 'تاريخ الإنتاج' : 'Prod Date'}</th>
                        <th className="px-3.5 py-2.5 text-start">{isAr ? 'تاريخ الصلاحية' : 'Expiry'}</th>
                        <th className="px-3.5 py-2.5 text-start">{isAr ? 'الموقع' : 'Location'}</th>
                        <th className="px-3.5 py-2.5 text-end">{isAr ? 'المتاح' : 'Available'}</th>
                        <th className="px-3.5 py-2.5 text-end">{isAr ? 'المحجوز' : 'Reserved'}</th>
                        <th className="px-3.5 py-2.5 text-end">{isAr ? 'الحجر' : 'Quarantined'}</th>
                        <th className="px-3.5 py-2.5 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detailSummary.batches.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                            {isAr ? 'لا توجد تشغيلات مسجلة' : 'No batches recorded'}
                          </td>
                        </tr>
                      ) : (
                        detailSummary.batches.map((b) => (
                          <tr key={b.id}>
                            <td className="px-3.5 py-2.5 font-mono-tabular font-semibold">
                              {b.batch_number || '-'}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono-tabular">
                              {b.production_date || '-'}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono-tabular">{b.expiry_date || '-'}</td>
                            <td className="px-3.5 py-2.5 font-mono-tabular">
                              {b.storage_locations?.location_code || '-'}
                            </td>
                            <td className="px-3.5 py-2.5 text-end font-mono-tabular font-bold">
                              {b.available_quantity}
                            </td>
                            <td className="px-3.5 py-2.5 text-end font-mono-tabular text-amber-700">
                              {b.reserved_quantity}
                            </td>
                            <td className="px-3.5 py-2.5 text-end font-mono-tabular text-red-700">
                              {b.quarantined_quantity}
                            </td>
                            <td className="px-3.5 py-2.5">
                              <StatusBadge
                                domain="expiry"
                                status={getExpiryStatus(b.expiry_date)}
                                lang={lang}
                              />
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Item Master Create / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full p-6 my-8 space-y-5 max-h-[92vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {editing
                    ? isAr ? 'تعديل البيانات الأساسية للصنف' : 'Edit Item Master Data'
                    : isAr ? 'إضافة صنف جديد' : 'Add New Item'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {editing
                    ? isAr
                      ? 'يتم تعديل البيانات التعريفية وحدود الطلب فقط — حركات الرصيد تتم عبر أذون الاستلام أو إضافة الكمية.'
                      : 'Master attributes & thresholds only — stock balances update strictly via documented transactions.'
                    : isAr
                      ? 'فصل تام بين بيانات الصنف والرصيد الافتتاحي الاختياري.'
                      : 'Strict separation between Item Master and optional Opening Balance.'}
                </p>
              </div>
              <button
                type="button"
                onClick={requestCloseModal}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {saveErrorBanner && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-900">
                {saveErrorBanner}
              </div>
            )}

            {/* Duplicate Item Guard Banner */}
            {duplicateMatch && (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs font-bold text-amber-950">
                      {duplicateMatch.reason === 'barcode'
                        ? isAr
                          ? 'تنبيه تكرار: هذا الباركود مسجل بالفعل لصنف موجود!'
                          : 'Duplicate Detected: Barcode already registered to an existing item!'
                        : isAr
                          ? 'تنبيه تكرار: كود الصنف مسجل بالفعل في الدليل!'
                          : 'Duplicate Detected: Item code already exists in the catalog!'}
                    </p>
                    <p className="text-xs text-amber-900">
                      <span className="font-mono-tabular font-bold">{duplicateMatch.item.item_code}</span>
                      {' · '}
                      {isAr ? duplicateMatch.item.name_ar : duplicateMatch.item.name_en}
                      {duplicateMatch.item.barcode ? ` · [${duplicateMatch.item.barcode}]` : ''}
                      {' · '}
                      {isAr ? 'المتاح الحالي:' : 'Current Available:'}{' '}
                      <strong className="font-mono-tabular">
                        {itemSummaryMap.get(duplicateMatch.item.id)?.available ?? 0}{' '}
                        {duplicateMatch.item.unit_of_measure}
                      </strong>
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const existing = duplicateMatch.item;
                      setModalOpen(false);
                      setIsDirty(false);
                      setDetailItem(existing);
                      setDetailTab('master');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-400 bg-white text-xs font-bold text-amber-950 hover:bg-amber-100"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{isAr ? 'فتح الصنف الموجود' : 'Open Existing Item'}</span>
                  </button>
                  {canAddStock && duplicateMatch.item.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => {
                        const existing = duplicateMatch.item;
                        setModalOpen(false);
                        setIsDirty(false);
                        openQuickAddModal(existing);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0D9488] text-white text-xs font-bold hover:bg-[#0F766E]"
                    >
                      <PackagePlus className="w-3.5 h-3.5" />
                      <span>{isAr ? 'إضافة كمية للصنف الموجود (+)' : 'Add Stock to Existing Item'}</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            <form
              onSubmit={handleSubmit}
              onChange={() => setIsDirty(true)}
              className="space-y-5"
            >
              {/* Section 1: Basic Identification */}
              <div className="space-y-3">
                <p className="text-xs font-bold text-[#0F3D5E]">
                  {isAr ? '1. التعريف الأساسي والباركود' : '1. Identification & Barcode'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'كود الصنف *' : 'Item Code *'}
                    </label>
                    <input
                      type="text"
                      required
                      value={itemCode}
                      onChange={(e) => setItemCode(e.target.value)}
                      placeholder="MED-001"
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'الباركود' : 'Barcode'}
                    </label>
                    <input
                      type="text"
                      value={barcode}
                      onChange={(e) => setBarcode(e.target.value)}
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'الحالة' : 'Status'}
                    </label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as EntityStatus)}
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="active">{isAr ? 'نشط' : 'Active'}</option>
                      <option value="inactive">{isAr ? 'موقوف' : 'Inactive'}</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'الاسم بالعربية *' : 'Arabic Name *'}
                    </label>
                    <input
                      type="text"
                      required
                      value={nameAr}
                      onChange={(e) => setNameAr(e.target.value)}
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'الاسم بالإنجليزية *' : 'English Name *'}
                    </label>
                    <input
                      type="text"
                      required
                      value={nameEn}
                      onChange={(e) => setNameEn(e.target.value)}
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                    />
                  </div>
                </div>
              </div>

              {/* Section 2: Classification */}
              <div className="space-y-3 pt-3 border-t border-slate-200">
                <p className="text-xs font-bold text-[#0F3D5E]">
                  {isAr ? '2. التصنيف ووحدة القياس الأساسية' : '2. Classification & Base Unit'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'التصنيف الرئيسي *' : 'Main Category *'}
                    </label>
                    <select
                      value={mainCategory}
                      onChange={(e) => setMainCategory(e.target.value as MainCategory)}
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                    >
                      {allCategoryOptions.map((cat) => (
                        <option key={cat} value={cat}>
                          {getCategoryLabel(cat, lang, itemCategories)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'التصنيف الفرعي' : 'Subcategory'}
                    </label>
                    <input
                      type="text"
                      value={subcategory}
                      onChange={(e) => setSubcategory(e.target.value)}
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'وحدة القياس الأساسية *' : 'Base Unit of Measure *'}
                    </label>
                    <input
                      type="text"
                      required
                      value={unitOfMeasure}
                      onChange={(e) => setUnitOfMeasure(e.target.value)}
                      placeholder={isAr ? 'قطعة / علبة / عبوة' : 'Piece / Box / Bottle'}
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                    />
                  </div>
                </div>
              </div>

              {/* Section 3: Specs & Storage */}
              <div className="space-y-3 pt-3 border-t border-slate-200">
                <p className="text-xs font-bold text-[#0F3D5E]">
                  {isAr ? '3. الشركة المصنعة واشتراطات التخزين' : '3. Specifications & Storage'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'الشركة المصنعة' : 'Manufacturer'}
                    </label>
                    <input
                      type="text"
                      value={manufacturer}
                      onChange={(e) => setManufacturer(e.target.value)}
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'رقم الموديل' : 'Model Number'}
                    </label>
                    <input
                      type="text"
                      value={modelNumber}
                      onChange={(e) => setModelNumber(e.target.value)}
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'متطلبات التخزين' : 'Storage Requirements'}
                    </label>
                    <input
                      type="text"
                      value={storageReq}
                      onChange={(e) => setStorageReq(e.target.value)}
                      placeholder={isAr ? '2-8°C / جاف' : '2-8°C / Dry'}
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                    />
                  </div>
                </div>
              </div>

              {/* Section 4: Thresholds */}
              <div className="space-y-3 pt-3 border-t border-slate-200">
                <p className="text-xs font-bold text-[#0F3D5E]">
                  {isAr ? '4. حدود المخزون وإعادة الطلب' : '4. Stock Thresholds'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'الحد الأدنى للمخزون' : 'Minimum Stock Level'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.001"
                      value={minStock}
                      onChange={(e) => setMinStock(e.target.value)}
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'حد إعادة الطلب' : 'Reorder Level'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.001"
                      value={reorderLevel}
                      onChange={(e) => setReorderLevel(e.target.value)}
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'الحد الأقصى للمخزون' : 'Maximum Stock Level'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.001"
                      value={maxStock}
                      onChange={(e) => setMaxStock(e.target.value)}
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                    />
                  </div>
                </div>
              </div>

              {/* Section 5: Traceability Rules */}
              <div className="space-y-2 pt-3 border-t border-slate-200">
                <p className="text-xs font-bold text-[#0F3D5E]">
                  {isAr ? '5. قواعد التتبع والرقابة' : '5. Traceability Controls'}
                </p>
                <div className="flex flex-wrap gap-6 p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isBatchTracked}
                      onChange={(e) => setIsBatchTracked(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>{isAr ? 'تتبع رقم التشغيلة (Batch)' : 'Batch Tracked'}</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isExpiryTracked}
                      onChange={(e) => setIsExpiryTracked(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>{isAr ? 'تتبع تاريخ الصلاحية (Expiry)' : 'Expiry Tracked'}</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isSerialized}
                      onChange={(e) => setIsSerialized(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>{isAr ? 'تتبع الرقم التسلسلي (Serial)' : 'Serialized'}</span>
                  </label>
                </div>
              </div>

              {/* Section 6: Additional Units */}
              <div className="space-y-2 border border-slate-200 rounded-lg p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#0F3D5E]">
                    {isAr
                      ? '6. وحدات قياس إضافية (اختياري)'
                      : '6. Additional Units of Measure (Optional)'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setIsDirty(true);
                      setExtraUnits((prev) => [
                        ...prev,
                        { unit_name: '', conversion_factor: 10, barcode: '' },
                      ]);
                    }}
                    className="text-xs font-semibold text-[#1E56A0] hover:underline"
                  >
                    + {isAr ? 'إضافة وحدة' : 'Add Unit'}
                  </button>
                </div>
                {extraUnits.map((u, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      placeholder={isAr ? 'اسم الوحدة (مثال: كرتونة)' : 'Unit Name (e.g. Carton)'}
                      value={u.unit_name}
                      onChange={(e) =>
                        setExtraUnits((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, unit_name: e.target.value } : row
                          )
                        )
                      }
                      className="col-span-5 px-2.5 py-2 text-xs rounded border border-slate-300"
                    />
                    <input
                      type="number"
                      min="0.0001"
                      step="0.0001"
                      placeholder={isAr ? 'معامل التحويل' : 'Factor'}
                      value={u.conversion_factor}
                      onChange={(e) =>
                        setExtraUnits((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? { ...row, conversion_factor: Number(e.target.value) || 1 }
                              : row
                          )
                        )
                      }
                      className="col-span-3 px-2.5 py-2 text-xs rounded border border-slate-300 font-mono-tabular"
                    />
                    <input
                      type="text"
                      placeholder={isAr ? 'باركود الوحدة' : 'Unit Barcode'}
                      value={u.barcode}
                      onChange={(e) =>
                        setExtraUnits((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, barcode: e.target.value } : row
                          )
                        )
                      }
                      className="col-span-3 px-2.5 py-2 text-xs rounded border border-slate-300 font-mono-tabular"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setIsDirty(true);
                        setExtraUnits((prev) => prev.filter((_, i) => i !== idx));
                      }}
                      className="col-span-1 p-2 text-red-600 hover:bg-red-50 rounded"
                      aria-label="Remove unit"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Section 7: Notes & Description */}
              <div>
                <label className="block text-xs font-bold text-[#0F3D5E] mb-1">
                  {isAr ? '7. الوصف والملاحظات' : '7. Description & Notes'}
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>

              {/* Section 8 (Create Only): Optional Opening Balance */}
              {!editing && (
                <div className="space-y-3 p-4 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/40">
                  <div>
                    <p className="text-xs font-bold text-[#0F3D5E]">
                      {isAr
                        ? '8. الرصيد الافتتاحي (اختياري — Opening Balance)'
                        : '8. Optional Opening Balance'}
                    </p>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      {isAr
                        ? 'اترك الكمية 0 أو فارغة لإنشاء بيانات الصنف فقط دون تسجيل أي حركة مخزنية. إذا أدخلت كمية > 0 سيتم تسجيل حركة رصيد افتتاحي موثقة.'
                        : 'Leave quantity 0 or blank to create the item master without stock movements. Values > 0 create a documented opening balance movement.'}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {isAr ? 'الكمية الافتتاحية' : 'Opening Quantity'}
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.001"
                        value={openQuantity}
                        onChange={(e) => setOpenQuantity(e.target.value)}
                        placeholder="0"
                        className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {isAr ? 'المخزن' : 'Warehouse'}
                      </label>
                      <select
                        value={openWarehouseId}
                        onChange={(e) => {
                          setOpenWarehouseId(e.target.value);
                          setOpenLocationId('');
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
                        {isAr ? 'وحدة الإدخال' : 'Entry Unit'}
                      </label>
                      <select
                        value={openUnit || unitOfMeasure}
                        onChange={(e) => setOpenUnit(e.target.value)}
                        className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                      >
                        {unitOfMeasure.trim() && (
                          <option value={unitOfMeasure.trim()}>
                            {unitOfMeasure.trim()} (×1)
                          </option>
                        )}
                        {extraUnits
                          .filter((u) => u.unit_name.trim())
                          .map((u, i) => (
                            <option key={i} value={u.unit_name.trim()}>
                              {u.unit_name.trim()} (×{u.conversion_factor})
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>

                  {Number(openQuantity) > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          {isAr
                            ? `رقم التشغيلة ${isBatchTracked ? '*' : ''}`
                            : `Batch # ${isBatchTracked ? '*' : ''}`}
                        </label>
                        <input
                          type="text"
                          required={isBatchTracked}
                          value={openBatch}
                          onChange={(e) => setOpenBatch(e.target.value)}
                          placeholder="BATCH-01"
                          className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 bg-white font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          {isAr ? 'تاريخ الإنتاج' : 'Production Date'}
                        </label>
                        <input
                          type="date"
                          value={openProdDate}
                          onChange={(e) => setOpenProdDate(e.target.value)}
                          className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 bg-white font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          {isAr
                            ? `تاريخ الصلاحية ${isExpiryTracked ? '*' : ''}`
                            : `Expiry Date ${isExpiryTracked ? '*' : ''}`}
                        </label>
                        <input
                          type="date"
                          required={isExpiryTracked}
                          value={openExpiry}
                          onChange={(e) => setOpenExpiry(e.target.value)}
                          className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 bg-white font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          {isAr ? 'موقع التخزين' : 'Storage Location'}
                        </label>
                        <select
                          value={openLocationId}
                          onChange={(e) => setOpenLocationId(e.target.value)}
                          className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 bg-white"
                        >
                          <option value="">{isAr ? '-- اختياري --' : '-- Optional --'}</option>
                          {openModalLocations.map((loc) => (
                            <option key={loc.id} value={loc.id}>
                              {loc.location_code} {loc.zone ? `(${loc.zone})` : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          {isAr ? 'مرجع المستند' : 'Doc Reference'}
                        </label>
                        <input
                          type="text"
                          value={openDocRef}
                          onChange={(e) => setOpenDocRef(e.target.value)}
                          placeholder={itemCode ? `OPEN-${itemCode.trim().toUpperCase()}` : 'OPEN-001'}
                          className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 bg-white font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          {isAr ? 'ملاحظات الافتتاحي' : 'Opening Notes'}
                        </label>
                        <input
                          type="text"
                          value={openNotes}
                          onChange={(e) => setOpenNotes(e.target.value)}
                          className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 bg-white"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={requestCloseModal}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={saving || Boolean(duplicateMatch)}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg bg-[#0F3D5E] text-white hover:bg-[#0B2D46] disabled:opacity-60"
                >
                  {saving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : isAr ? 'حفظ الصنف' : 'Save Item'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Add Stock Modal (Documented Receipt on Same Item ID) */}
      {quickAddItem && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full p-6 my-8 space-y-4 max-h-[92vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-teal-50 border border-teal-200 text-teal-800 flex items-center justify-center shrink-0">
                  <PackagePlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {isAr ? 'إضافة كمية إلى صنف موجود' : 'Add Stock Quantity to Existing Item'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {isAr
                      ? 'يُسجّل كإذن استلام موثق وحركة وارد مرتبطة بنفس الصنف دون إنشاء صنف جديد.'
                      : 'Recorded as a documented stock receipt & receiving ledger movement on the same item.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQuickAddItem(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Locked Target Item Summary Card */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-mono-tabular font-bold text-[#0F3D5E]">
                  {quickAddItem.item_code}
                  {quickAddItem.barcode ? ` · ${quickAddItem.barcode}` : ''}
                </p>
                <p className="text-sm font-bold text-slate-900">
                  {isAr ? quickAddItem.name_ar : quickAddItem.name_en}
                </p>
              </div>
              <div className="text-end">
                <p className="text-[11px] text-slate-500">{isAr ? 'الرصيد المتاح حاليًا' : 'Current Available'}</p>
                <p className="text-sm font-bold font-mono-tabular text-slate-900">
                  {(itemSummaryMap.get(quickAddItem.id)?.available ?? 0).toLocaleString()}{' '}
                  {quickAddItem.unit_of_measure}
                </p>
              </div>
            </div>

            {qaErrorBanner && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-900">
                {qaErrorBanner}
              </div>
            )}

            <form onSubmit={handleQuickAddSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'المخزن *' : 'Warehouse *'}
                  </label>
                  <select
                    required
                    value={qaWarehouseId}
                    onChange={(e) => {
                      setQaWarehouseId(e.target.value);
                      setQaLocationId('');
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
                    {isAr ? 'الكمية المضافة *' : 'Quantity to Add *'}
                  </label>
                  <input
                    type="number"
                    required
                    min="0.001"
                    step="0.001"
                    value={qaQty}
                    onChange={(e) => setQaQty(e.target.value)}
                    placeholder="1"
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الوحدة *' : 'Unit *'}
                  </label>
                  <select
                    value={qaUnit}
                    onChange={(e) => setQaUnit(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    <option value={quickAddItem.unit_of_measure}>
                      {quickAddItem.unit_of_measure} (×1)
                    </option>
                    {(quickAddItem.item_units ?? [])
                      .filter((u) => !u.is_default)
                      .map((u) => (
                        <option key={u.id} value={u.unit_name}>
                          {u.unit_name} (×{u.conversion_factor})
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'المصدر / المورد' : 'Source / Supplier'}
                  </label>
                  <select
                    value={qaSourceType}
                    onChange={(e) => setQaSourceType(e.target.value as 'supplier' | 'custom')}
                    className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="supplier">{isAr ? 'مورد مسجل' : 'Registered Supplier'}</option>
                    <option value="custom">{isAr ? 'مصدر مخصص / توريد مباشر' : 'Custom Source'}</option>
                  </select>
                </div>
                {qaSourceType === 'supplier' ? (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'اختر المورد' : 'Select Supplier'}
                    </label>
                    <select
                      value={qaSupplierId}
                      onChange={(e) => setQaSupplierId(e.target.value)}
                      className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="">{isAr ? '-- اختياري --' : '-- Optional --'}</option>
                      {suppliers
                        .filter((s) => s.status === 'active')
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.supplier_code} · {s.name}
                          </option>
                        ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'اسم المصدر' : 'Source Name'}
                    </label>
                    <input
                      type="text"
                      value={qaSourceLabel}
                      onChange={(e) => setQaSourceLabel(e.target.value)}
                      placeholder={isAr ? 'إمداد طبي / منحة / نقل...' : 'Central Supply / Grant...'}
                      className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'رقم مستند الاستلام / الفاتورة' : 'Receipt / Invoice Ref #'}
                  </label>
                  <input
                    type="text"
                    value={qaRefNum}
                    onChange={(e) => setQaRefNum(e.target.value)}
                    placeholder="PO- / INV-"
                    className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr
                      ? `رقم التشغيلة ${quickAddItem.is_batch_tracked ? '*' : ''}`
                      : `Batch # ${quickAddItem.is_batch_tracked ? '*' : ''}`}
                  </label>
                  <input
                    type="text"
                    required={quickAddItem.is_batch_tracked}
                    value={qaBatch}
                    onChange={(e) => setQaBatch(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'تاريخ الإنتاج' : 'Prod Date'}
                  </label>
                  <input
                    type="date"
                    value={qaProdDate}
                    onChange={(e) => setQaProdDate(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr
                      ? `تاريخ الصلاحية ${quickAddItem.is_expiry_tracked ? '*' : ''}`
                      : `Expiry Date ${quickAddItem.is_expiry_tracked ? '*' : ''}`}
                  </label>
                  <input
                    type="date"
                    required={quickAddItem.is_expiry_tracked}
                    value={qaExpiry}
                    onChange={(e) => setQaExpiry(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'تاريخ الإضافة' : 'Receipt Date'}
                  </label>
                  <input
                    type="date"
                    value={qaDate}
                    onChange={(e) => setQaDate(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'موقع التخزين' : 'Storage Location'}
                  </label>
                  <select
                    value={qaLocationId}
                    onChange={(e) => setQaLocationId(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">{isAr ? '-- اختياري --' : '-- Optional --'}</option>
                    {qaLocations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.location_code} {loc.zone ? `(${loc.zone})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'مرفق المستند (اختياري)' : 'Document Attachment (Optional)'}
                  </label>
                  <label className="inline-flex items-center gap-2 px-3 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer w-full">
                    <Upload className="w-3.5 h-3.5 text-[#0F3D5E]" />
                    <span>
                      {qaUploading
                        ? isAr ? 'جاري الرفع...' : 'Uploading...'
                        : isAr ? 'رفع فاتورة / إذن استلام' : 'Upload Invoice / Slip'}
                    </span>
                    <input
                      type="file"
                      accept=".pdf,image/*"
                      onChange={handleQaUpload}
                      disabled={qaUploading}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {qaAttachments.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {qaAttachments.map((att, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-100 text-xs text-slate-700"
                    >
                      <Paperclip className="w-3 h-3" />
                      <span>{att.name}</span>
                    </span>
                  ))}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isAr ? 'ملاحظات' : 'Notes'}
                </label>
                <input
                  type="text"
                  value={qaNotes}
                  onChange={(e) => setQaNotes(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setQuickAddItem(null)}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={qaSaving || qaUploading}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg bg-[#0D9488] text-white hover:bg-[#0F766E] disabled:opacity-60"
                >
                  {qaSaving
                    ? isAr ? 'جاري الترحيل...' : 'Posting...'
                    : isAr ? 'اعتماد وإضافة للمخزون' : 'Post Stock Addition'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(statusToggleTarget)}
        lang={lang}
        variant={statusToggleTarget?.status === 'active' ? 'warning' : 'primary'}
        title={
          statusToggleTarget?.status === 'active'
            ? isAr ? 'إيقاف صنف' : 'Deactivate Item'
            : isAr ? 'تفعيل صنف' : 'Activate Item'
        }
        message={
          statusToggleTarget
            ? isAr
              ? `هل تريد تغيير حالة الصنف ${statusToggleTarget.item_code} (${statusToggleTarget.name_ar})؟`
              : `Confirm changing status for item ${statusToggleTarget.item_code} (${statusToggleTarget.name_en})?`
            : ''
        }
        confirmLabel={
          statusToggleTarget?.status === 'active'
            ? isAr ? 'تأكيد الإيقاف' : 'Deactivate'
            : isAr ? 'تأكيد التفعيل' : 'Activate'
        }
        busy={togglingStatus}
        onCancel={() => setStatusToggleTarget(null)}
        onConfirm={handleConfirmToggleStatus}
      />

      <ConfirmDialog
        open={discardDialogOpen}
        lang={lang}
        variant="warning"
        title={isAr ? 'تغييرات غير محفوظة' : 'Unsaved Changes'}
        message={
          isAr
            ? 'لديك بيانات غير محفوظة في بطاقة الصنف. هل تريد تجاهلها وإغلاق النافذة؟'
            : 'You have unsaved changes in this item form. Discard changes and close?'
        }
        confirmLabel={isAr ? 'تجاهل التغييرات' : 'Discard Changes'}
        cancelLabel={isAr ? 'الاستمرار في التعديل' : 'Keep Editing'}
        onCancel={() => setDiscardDialogOpen(false)}
        onConfirm={() => {
          setDiscardDialogOpen(false);
          setIsDirty(false);
          setModalOpen(false);
        }}
      />

      {barcodeLabels && (
        <BarcodeLabelModal
          lang={lang}
          entries={barcodeLabels}
          onClose={() => setBarcodeLabels(null)}
        />
      )}

      {scannerOpen && (
        <BarcodeScannerModal
          lang={lang}
          onDetected={(code: string) => {
            setSearch(code);
            setScannerOpen(false);
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}
    </div>
  );
}
