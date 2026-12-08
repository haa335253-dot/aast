import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Layers, MapPin, Plus, Printer, Warehouse as WarehouseIcon, X } from 'lucide-react';
import {
  MAIN_CATEGORIES,
  type InventoryBalance,
  type InventoryBatch,
  type Item,
  type ItemCategoryRecord,
  type MainCategory,
  type MovementType,
  type StockMovement,
  type StorageLocation,
  type UserProfile,
  type Warehouse,
} from '../types/erp';
import {
  CATEGORY_LABELS,
  getCategoryLabel,
  MOVEMENT_TYPE_LABELS,
  type Language,
} from '../lib/i18n';
import { getExpiryStatus, sortBatchesFEFO } from '../lib/inventoryRules';
import { hasPermission } from '../lib/permissions';
import { canPrintOfficialDocument } from '../lib/printDocumentLogic';
import { saveStorageLocation } from '../lib/erpMasterTransactions';
import { formatFirebaseError } from '../lib/firebaseError';
import type { NavigationIntent } from '../lib/erpUiLogic';
import { UnifiedOfficialDocumentModal } from './print/InventoryDocumentTemplates';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { StatusBadge } from './ui/StatusBadge';
import { CommandPageHeader } from './ui/CommandPageHeader';

interface InventoryViewProps {
  lang: Language;
  userProfile: UserProfile;
  warehouses: Warehouse[];
  storageLocations: StorageLocation[];
  items: Item[];
  balances: InventoryBalance[];
  batches: InventoryBatch[];
  movements?: StockMovement[];
  itemCategories?: ItemCategoryRecord[];
  hospitalLogoDataUrl?: string | null;
  navigationIntent?: NavigationIntent | null;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
}

interface InventoryBalanceRow {
  item: Item;
  available: number;
  reserved: number;
  total: number;
  expiryState: 'expired' | 'expiring_soon' | 'normal' | 'no_expiry';
  batchCount: number;
}

export function InventoryView({
  lang,
  userProfile,
  warehouses,
  storageLocations,
  items,
  balances,
  batches,
  movements = [],
  itemCategories = [],
  hospitalLogoDataUrl,
  navigationIntent,
  onRefresh,
  onNotify,
}: InventoryViewProps) {
  const isAr = lang === 'ar';
  const canManageLoc = hasPermission(userProfile.role, 'manage_inventory_locations');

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

  const [activeTab, setActiveTab] = useState<'balances' | 'locations' | 'movements'>('balances');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MainCategory>('all');
  const [movementTypeFilter, setMovementTypeFilter] = useState<'all' | MovementType>('all');
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>(
    warehouses[0]?.id ?? 'all'
  );
  const [batchModalItem, setBatchModalItem] = useState<Item | null>(null);
  const [printMovement, setPrintMovement] = useState<StockMovement | null>(null);

  useEffect(() => {
    if (!navigationIntent || navigationIntent.section !== 'inventory') return;
    if (
      navigationIntent.subTab === 'balances' ||
      navigationIntent.subTab === 'locations' ||
      navigationIntent.subTab === 'movements'
    ) {
      setActiveTab(navigationIntent.subTab);
    }
  }, [navigationIntent]);

  const itemsMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const filteredMovements = useMemo(() => {
    const q = search.trim().toLowerCase();
    return movements.filter((m) => {
      if (selectedWarehouseId !== 'all' && m.warehouse_id !== selectedWarehouseId) return false;
      if (movementTypeFilter !== 'all' && m.movement_type !== movementTypeFilter) return false;
      if (!q) return true;
      const it = m.items || itemsMap.get(m.item_id);
      return (
        m.movement_number.toLowerCase().includes(q) ||
        (m.reference_number || '').toLowerCase().includes(q) ||
        (m.batch_number || '').toLowerCase().includes(q) ||
        (it?.item_code || '').toLowerCase().includes(q) ||
        (it?.name_ar || '').toLowerCase().includes(q) ||
        (it?.name_en || '').toLowerCase().includes(q)
      );
    });
  }, [movements, search, selectedWarehouseId, movementTypeFilter, itemsMap]);

  // Storage Location Modal State
  const [locModalOpen, setLocModalOpen] = useState(false);
  const [locWarehouseId, setLocWarehouseId] = useState(warehouses[0]?.id ?? '');
  const [locCode, setLocCode] = useState('');
  const [zone, setZone] = useState('');
  const [rack, setRack] = useState('');
  const [shelf, setShelf] = useState('');
  const [bin, setBin] = useState('');
  const [condition, setCondition] = useState('ambient');
  const [locDesc, setLocDesc] = useState('');
  const [savingLoc, setSavingLoc] = useState(false);

  const inventoryRows = useMemo<InventoryBalanceRow[]>(() => {
    const q = search.trim().toLowerCase();
    return items
      .filter((item) => {
        if (categoryFilter !== 'all' && item.main_category !== categoryFilter) return false;
        if (!q) return true;
        return (
          item.item_code.toLowerCase().includes(q) ||
          item.barcode.toLowerCase().includes(q) ||
          item.name_ar.toLowerCase().includes(q) ||
          item.name_en.toLowerCase().includes(q)
        );
      })
      .map((item) => {
        const itemBalances = balances.filter(
          (b) =>
            b.item_id === item.id &&
            (selectedWarehouseId === 'all' || b.warehouse_id === selectedWarehouseId)
        );
        const available = itemBalances.reduce((s, b) => s + Number(b.available_quantity), 0);
        const reserved = itemBalances.reduce((s, b) => s + Number(b.reserved_quantity), 0);
        const total = available + reserved;

        const itemBatches = sortBatchesFEFO(
          batches.filter(
            (bt) =>
              bt.item_id === item.id &&
              Number(bt.available_quantity) > 0 &&
              (selectedWarehouseId === 'all' || bt.warehouse_id === selectedWarehouseId)
          )
        );

        let expiryState: InventoryBalanceRow['expiryState'] = 'no_expiry';
        if (itemBatches.some((bt) => getExpiryStatus(bt.expiry_date) === 'expired')) {
          expiryState = 'expired';
        } else if (itemBatches.some((bt) => getExpiryStatus(bt.expiry_date) === 'expiring_soon')) {
          expiryState = 'expiring_soon';
        } else if (itemBatches.some((bt) => bt.expiry_date !== null)) {
          expiryState = 'normal';
        }

        return {
          item,
          available,
          reserved,
          total,
          expiryState,
          batchCount: itemBatches.length,
        };
      });
  }, [items, balances, batches, search, categoryFilter, selectedWarehouseId]);

  const filteredLocations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return storageLocations.filter((loc) => {
      if (selectedWarehouseId !== 'all' && loc.warehouse_id !== selectedWarehouseId) return false;
      if (!q) return true;
      return (
        loc.location_code.toLowerCase().includes(q) ||
        loc.zone.toLowerCase().includes(q) ||
        loc.rack.toLowerCase().includes(q) ||
        loc.description.toLowerCase().includes(q)
      );
    });
  }, [storageLocations, selectedWarehouseId, search]);

  const modalBatches = useMemo(() => {
    if (!batchModalItem) return [];
    return sortBatchesFEFO(
      batches.filter(
        (b) =>
          b.item_id === batchModalItem.id &&
          (selectedWarehouseId === 'all' || b.warehouse_id === selectedWarehouseId)
      )
    );
  }, [batchModalItem, batches, selectedWarehouseId]);

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageLoc) return;
    const whId = locWarehouseId || warehouses[0]?.id;
    if (!whId || !locCode.trim()) {
      onNotify('error', isAr ? 'المخزن وكود الموقع مطلوبان' : 'Warehouse and location code required');
      return;
    }
    setSavingLoc(true);
    try {
      await saveStorageLocation(userProfile, {
        warehouse_id: whId,
        location_code: locCode.trim().toUpperCase(),
        zone: zone.trim(),
        rack: rack.trim(),
        shelf: shelf.trim(),
        bin: bin.trim(),
        storage_condition: condition,
        description: locDesc.trim(),
        status: 'active',
      });
      onNotify('success', isAr ? 'تمت إضافة موقع التخزين بنجاح' : 'Storage location added');
      setLocModalOpen(false);
      setLocCode('');
      setZone('');
      setRack('');
      setShelf('');
      setBin('');
      setLocDesc('');
      await onRefresh();
    } catch (err) {
      onNotify(
        'error',
        formatFirebaseError(err, lang, {
          ar: 'فشل إضافة موقع التخزين',
          en: 'Failed to create location',
        })
      );
    } finally {
      setSavingLoc(false);
    }
  };

  const balanceColumns: DataTableColumn<InventoryBalanceRow>[] = [
    {
      key: 'code',
      header: isAr ? 'كود الصنف' : 'Item Code',
      sortable: true,
      sortValue: (r) => r.item.item_code,
      exportValue: (r) => r.item.item_code,
      render: (r) => (
        <span className="font-mono-tabular font-bold text-slate-900">{r.item.item_code}</span>
      ),
    },
    {
      key: 'name',
      header: isAr ? 'اسم الصنف' : 'Item Name',
      sortable: true,
      sortValue: (r) => (isAr ? r.item.name_ar : r.item.name_en),
      exportValue: (r) => (isAr ? r.item.name_ar : r.item.name_en),
      render: (r) => (
        <div>
          <p className="font-semibold text-slate-900">{isAr ? r.item.name_ar : r.item.name_en}</p>
          <p className="text-xs text-slate-500">
            {CATEGORY_LABELS[r.item.main_category]?.[lang] ?? r.item.main_category}
          </p>
        </div>
      ),
    },
    {
      key: 'available',
      header: isAr ? 'المتاح' : 'Available',
      align: 'end',
      sortable: true,
      sortValue: (r) => r.available,
      exportValue: (r) => r.available,
      render: (r) => {
        const belowMin = r.available < Number(r.item.min_stock_level);
        return (
          <span
            className={`font-mono-tabular font-bold ${
              belowMin ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {r.available.toLocaleString()}
          </span>
        );
      },
    },
    {
      key: 'reserved',
      header: isAr ? 'المحجوز' : 'Reserved',
      align: 'end',
      sortable: true,
      sortValue: (r) => r.reserved,
      exportValue: (r) => r.reserved,
      render: (r) => <span className="font-mono-tabular text-amber-700">{r.reserved.toLocaleString()}</span>,
    },
    {
      key: 'total',
      header: isAr ? 'الإجمالي' : 'Total',
      align: 'end',
      sortable: true,
      sortValue: (r) => r.total,
      exportValue: (r) => r.total,
      render: (r) => (
        <span className="font-mono-tabular font-semibold text-slate-900">
          {r.total.toLocaleString()} {r.item.unit_of_measure}
        </span>
      ),
    },
    {
      key: 'minLevel',
      header: isAr ? 'الحد الأدنى' : 'Min Level',
      align: 'end',
      sortable: true,
      sortValue: (r) => Number(r.item.min_stock_level),
      exportValue: (r) => Number(r.item.min_stock_level),
      render: (r) => <span className="font-mono-tabular text-slate-600">{r.item.min_stock_level}</span>,
    },
    {
      key: 'expiry',
      header: isAr ? 'حالة الصلاحية' : 'Expiry Status',
      sortable: true,
      sortValue: (r) => r.expiryState,
      exportValue: (r) => r.expiryState,
      render: (r) => <StatusBadge domain="expiry" status={r.expiryState} lang={lang} />,
    },
    {
      key: 'batches',
      header: isAr ? 'التشغيلات' : 'Batches',
      align: 'end',
      render: (r) => (
        <button
          type="button"
          onClick={() => setBatchModalItem(r.item)}
          className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-[#EFF6FF] hover:border-[#BFDBFE] text-xs font-semibold text-[#0F3D5E] whitespace-nowrap"
        >
          {isAr ? `عرض (${r.batchCount})` : `View (${r.batchCount})`}
        </button>
      ),
    },
  ];

  const locationColumns: DataTableColumn<StorageLocation>[] = [
    {
      key: 'code',
      header: isAr ? 'كود الموقع' : 'Location Code',
      sortable: true,
      sortValue: (l) => l.location_code,
      exportValue: (l) => l.location_code,
      render: (l) => <span className="font-mono-tabular font-bold text-slate-900">{l.location_code}</span>,
    },
    {
      key: 'zone',
      header: isAr ? 'المنطقة' : 'Zone',
      sortable: true,
      sortValue: (l) => l.zone,
      exportValue: (l) => l.zone,
      render: (l) => <span>{l.zone || '-'}</span>,
    },
    {
      key: 'rack',
      header: isAr ? 'الرف / الحامل' : 'Rack',
      exportValue: (l) => l.rack,
      render: (l) => <span>{l.rack || '-'}</span>,
    },
    {
      key: 'shelf',
      header: isAr ? 'الصف / الصندوق' : 'Shelf / Bin',
      exportValue: (l) => `${l.shelf} / ${l.bin}`,
      render: (l) => (
        <span className="text-slate-600">
          {l.shelf || '-'} / {l.bin || '-'}
        </span>
      ),
    },
    {
      key: 'condition',
      header: isAr ? 'شرط التخزين' : 'Condition',
      exportValue: (l) => l.storage_condition,
      render: (l) => <span className="text-xs font-medium text-[#1E56A0]">{l.storage_condition}</span>,
    },
    {
      key: 'description',
      header: isAr ? 'الوصف' : 'Description',
      exportValue: (l) => l.description,
      render: (l) => <span className="text-slate-600">{l.description || '-'}</span>,
    },
  ];

  const movementColumns: DataTableColumn<StockMovement>[] = [
    {
      key: 'number',
      header: isAr ? 'رقم الحركة' : 'Move #',
      sortable: true,
      sortValue: (m) => m.movement_number,
      exportValue: (m) => m.movement_number,
      render: (m) => <span className="font-mono-tabular font-bold text-slate-900">{m.movement_number}</span>,
    },
    {
      key: 'date',
      header: isAr ? 'التاريخ' : 'Date',
      sortable: true,
      sortValue: (m) => m.created_at,
      exportValue: (m) => m.created_at.slice(0, 10),
      render: (m) => <span className="font-mono-tabular text-xs text-slate-600">{m.created_at.slice(0, 10)}</span>,
    },
    {
      key: 'type',
      header: isAr ? 'النوع' : 'Type',
      sortable: true,
      sortValue: (m) => m.movement_type,
      exportValue: (m) => MOVEMENT_TYPE_LABELS[m.movement_type]?.[lang] ?? m.movement_type,
      render: (m) => (
        <span className="text-xs font-semibold text-[#0F3D5E]">
          {MOVEMENT_TYPE_LABELS[m.movement_type]?.[lang] ?? m.movement_type}
        </span>
      ),
    },
    {
      key: 'item',
      header: isAr ? 'الصنف' : 'Item',
      exportValue: (m) => {
        const it = m.items || itemsMap.get(m.item_id);
        return it ? `${it.item_code} · ${isAr ? it.name_ar : it.name_en}` : m.item_id;
      },
      render: (m) => {
        const it = m.items || itemsMap.get(m.item_id);
        return (
          <span className="text-slate-900 font-medium">
            {it ? `${it.item_code} · ${isAr ? it.name_ar : it.name_en}` : m.item_id}
          </span>
        );
      },
    },
    {
      key: 'ref',
      header: isAr ? 'المرجع' : 'Reference',
      exportValue: (m) => m.reference_number || '-',
      render: (m) => <span className="font-mono-tabular text-xs text-slate-600">{m.reference_number || '-'}</span>,
    },
    {
      key: 'before',
      header: isAr ? 'قبل' : 'Before',
      align: 'end',
      exportValue: (m) => m.balance_before,
      render: (m) => <span className="font-mono-tabular text-slate-600">{m.balance_before}</span>,
    },
    {
      key: 'delta',
      header: isAr ? 'التغير' : 'Change',
      align: 'end',
      sortable: true,
      sortValue: (m) => Number(m.quantity_change),
      exportValue: (m) => Number(m.quantity_change),
      render: (m) => (
        <span
          className={`font-mono-tabular font-bold ${
            Number(m.quantity_change) >= 0 ? 'text-teal-700' : 'text-red-700'
          }`}
        >
          {Number(m.quantity_change) > 0 ? `+${m.quantity_change}` : m.quantity_change}
        </span>
      ),
    },
    {
      key: 'after',
      header: isAr ? 'بعد' : 'After',
      align: 'end',
      exportValue: (m) => m.balance_after,
      render: (m) => <span className="font-mono-tabular font-bold text-slate-900">{m.balance_after}</span>,
    },
    {
      key: 'print',
      header: isAr ? 'طباعة' : 'Print',
      align: 'end',
      render: (mv) => {
        const canPrintMov = canPrintOfficialDocument({
          role: userProfile.role,
          docType: 'stock_movement',
          status: 'posted',
        }).allowed;
        return canPrintMov ? (
          <button
            type="button"
            onClick={() => setPrintMovement(mv)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-[#0F3D5E] hover:bg-slate-100 whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{isAr ? 'طباعة / PDF' : 'Print / PDF'}</span>
          </button>
        ) : null;
      },
    },
  ];

  return (
    <div className="space-y-4">
      <CommandPageHeader
        icon={WarehouseIcon}
        title={isAr ? 'المخازن والأرصدة والتشغيلات' : 'Warehouses, Balances & Lots'}
        subtitle={
          isAr
            ? 'مراقبة الأرصدة المتاحة والمحجوزة وتواريخ الصلاحية FEFO ومواقع التخزين وسجل الحركات'
            : 'Monitor warehouse balances, FEFO expiry windows, storage racks, and movement ledgers'
        }
        stats={[
          { label: isAr ? 'المخازن' : 'Warehouses', value: warehouses.length.toLocaleString() },
          { label: isAr ? 'مواقع التخزين' : 'Locations', value: storageLocations.length.toLocaleString(), tone: 'blue' },
          { label: isAr ? 'الحركات' : 'Movements', value: movements.length.toLocaleString(), tone: 'teal' },
        ]}
      />
      {/* Sub-navigation Tabs */}
      <div className="mcc-card p-3 flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#F4F7FB] rounded-lg border border-[#DCE4EE]">
          <button
            type="button"
            onClick={() => setActiveTab('balances')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'balances'
                ? 'bg-[#0B243B] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>{isAr ? 'أرصدة المخزون' : 'Inventory Balances'}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('locations')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'locations'
                ? 'bg-[#0B243B] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <MapPin className="w-4 h-4" />
            <span>{isAr ? 'المناطق والأرفف ومواقع التخزين' : 'Zones, Racks & Locations'}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('movements')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'movements'
                ? 'bg-[#0B243B] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ArrowLeftRight className="w-4 h-4" />
            <span>{isAr ? 'سجل الحركات والعكس' : 'Movements & Reversals'}</span>
          </button>
        </div>

        <select
          value={selectedWarehouseId}
          onChange={(e) => setSelectedWarehouseId(e.target.value)}
          className="px-3 py-2 min-h-[40px] text-xs font-semibold rounded-lg border border-[#DCE4EE] bg-[#F4F7FB] text-slate-800"
          aria-label={isAr ? 'المخزن' : 'Warehouse'}
        >
          {warehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {isAr ? w.name_ar : w.name_en} ({w.warehouse_code})
            </option>
          ))}
          {warehouses.length > 1 && <option value="all">{isAr ? 'كل المخازن' : 'All Warehouses'}</option>}
        </select>
      </div>

      {activeTab === 'balances' && (
        <DataTable
          tableId="inventory_balances"
          lang={lang}
          rows={inventoryRows}
          columns={balanceColumns}
          getRowId={(r) => r.item.id}
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder={
            isAr ? 'بحث بالكود أو الاسم أو الباركود...' : 'Search item code, name, barcode...'
          }
          defaultSortKey="code"
          exportFileName="AAST_Inventory_Balances"
          exportSheetName="Balances"
          filterSlot={
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | MainCategory)}
              className="px-3 py-2 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 bg-white"
            >
              <option value="all">{isAr ? 'كل التصنيفات' : 'All Categories'}</option>
              {allCategoryOptions.map((c) => (
                <option key={c} value={c}>
                  {getCategoryLabel(c, lang, itemCategories)}
                </option>
              ))}
            </select>
          }
        />
      )}

      {activeTab === 'locations' && (
        <DataTable
          tableId="storage_locations"
          lang={lang}
          rows={filteredLocations}
          columns={locationColumns}
          getRowId={(l) => l.id}
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder={isAr ? 'بحث بكود الموقع أو المنطقة...' : 'Search location code or zone...'}
          defaultSortKey="code"
          exportFileName="AAST_Storage_Locations"
          exportSheetName="Locations"
          toolbarExtraSlot={
            canManageLoc ? (
              <button
                type="button"
                onClick={() => {
                  setLocWarehouseId(warehouses[0]?.id ?? '');
                  setLocModalOpen(true);
                }}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46] whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'إضافة موقع تخزين' : 'Add Storage Location'}</span>
              </button>
            ) : undefined
          }
        />
      )}

      {activeTab === 'movements' && (
        <DataTable
          tableId="stock_movements"
          lang={lang}
          rows={filteredMovements}
          columns={movementColumns}
          getRowId={(m) => m.id}
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder={
            isAr ? 'بحث برقم الحركة أو المرجع أو الصنف...' : 'Search movement #, ref, item...'
          }
          defaultSortKey="date"
          defaultSortDir="desc"
          exportFileName="AAST_Stock_Movements"
          exportSheetName="Movements"
          filterSlot={
            <select
              value={movementTypeFilter}
              onChange={(e) => setMovementTypeFilter(e.target.value as 'all' | MovementType)}
              className="px-3 py-2 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 bg-white"
              aria-label={isAr ? 'نوع الحركة' : 'Movement Type'}
            >
              <option value="all">{isAr ? 'جميع أنواع الحركات' : 'All Movement Types'}</option>
              {(Object.keys(MOVEMENT_TYPE_LABELS) as MovementType[]).map((mt) => (
                <option key={mt} value={mt}>
                  {MOVEMENT_TYPE_LABELS[mt][lang]}
                </option>
              ))}
            </select>
          }
        />
      )}

      {/* FEFO Batch & Quarantine Modal */}
      {batchModalItem && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full p-6 space-y-4 max-h-[85vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {isAr ? 'تفاصيل التشغيلات (مرتبة حسب FEFO)' : 'Batch Breakdown (FEFO Ordered)'}
                </h3>
                <p className="text-xs text-slate-500">
                  {batchModalItem.item_code} · {isAr ? batchModalItem.name_ar : batchModalItem.name_en}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBatchModalItem(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 text-start font-semibold">{isAr ? 'رقم التشغيلة' : 'Batch #'}</th>
                    <th className="px-3 py-2.5 text-start font-semibold">{isAr ? 'تاريخ الصلاحية' : 'Expiry Date'}</th>
                    <th className="px-3 py-2.5 text-start font-semibold">{isAr ? 'السيريال' : 'Serial #'}</th>
                    <th className="px-3 py-2.5 text-start font-semibold">{isAr ? 'موقع التخزين' : 'Location'}</th>
                    <th className="px-3 py-2.5 text-end font-semibold">{isAr ? 'المتاح' : 'Available'}</th>
                    <th className="px-3.5 py-2.5 text-end font-semibold">{isAr ? 'المعزول' : 'Quarantined'}</th>
                    <th className="px-3 py-2.5 text-start font-semibold">{isAr ? 'الحالة' : 'Status'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {modalBatches.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                        {isAr ? 'لا توجد تشغيلات مسجلة لهذا الصنف' : 'No batches recorded for this item'}
                      </td>
                    </tr>
                  ) : (
                    modalBatches.map((bt) => (
                      <tr key={bt.id}>
                        <td className="px-3 py-2.5 font-mono-tabular font-semibold">
                          {bt.batch_number || '-'}
                        </td>
                        <td className="px-3 py-2.5 font-mono-tabular">{bt.expiry_date || '-'}</td>
                        <td className="px-3 py-2.5 font-mono-tabular">{bt.serial_number || '-'}</td>
                        <td className="px-3 py-2.5 font-mono-tabular">
                          {bt.storage_locations?.location_code || '-'}
                        </td>
                        <td className="px-3 py-2.5 text-end font-mono-tabular font-bold text-slate-900">
                          {bt.available_quantity}
                        </td>
                        <td className="px-3 py-2.5 text-end font-mono-tabular text-red-700">
                          {bt.quarantined_quantity}
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusBadge domain="expiry" status={getExpiryStatus(bt.expiry_date)} lang={lang} />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Add Storage Location Modal */}
      {locModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {isAr ? 'إضافة موقع تخزين داخلي' : 'Add Internal Storage Location'}
              </h3>
              <button
                type="button"
                onClick={() => setLocModalOpen(false)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveLocation} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'كود الموقع *' : 'Location Code *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={locCode}
                    onChange={(e) => setLocCode(e.target.value)}
                    placeholder="Z1-R01-S02"
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'شرط التخزين' : 'Storage Condition'}
                  </label>
                  <select
                    value={condition}
                    onChange={(e) => setCondition(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="ambient">{isAr ? 'درجة حرارة الغرفة' : 'Ambient'}</option>
                    <option value="cold_2_8">{isAr ? 'تبريد (2-8°C)' : 'Cold Chain (2-8°C)'}</option>
                    <option value="frozen">{isAr ? 'تجميد' : 'Frozen'}</option>
                    <option value="sterile">{isAr ? 'معقم' : 'Sterile'}</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <input
                  type="text"
                  placeholder={isAr ? 'المنطقة' : 'Zone'}
                  value={zone}
                  onChange={(e) => setZone(e.target.value)}
                  className="px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                />
                <input
                  type="text"
                  placeholder={isAr ? 'الرف' : 'Rack'}
                  value={rack}
                  onChange={(e) => setRack(e.target.value)}
                  className="px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                />
                <input
                  type="text"
                  placeholder={isAr ? 'الصف' : 'Shelf'}
                  value={shelf}
                  onChange={(e) => setShelf(e.target.value)}
                  className="px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                />
                <input
                  type="text"
                  placeholder={isAr ? 'الصندوق' : 'Bin'}
                  value={bin}
                  onChange={(e) => setBin(e.target.value)}
                  className="px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                />
              </div>
              <input
                type="text"
                placeholder={isAr ? 'وصف الموقع' : 'Description'}
                value={locDesc}
                onChange={(e) => setLocDesc(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
              />
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setLocModalOpen(false)}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg border border-slate-200 text-slate-700"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={savingLoc}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg bg-[#0F3D5E] text-white"
                >
                  {savingLoc ? (isAr ? 'جاري الحفظ...' : 'Saving...') : isAr ? 'حفظ' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {printMovement && (
        <UnifiedOfficialDocumentModal
          userProfile={userProfile}
          hospitalLogoDataUrl={hospitalLogoDataUrl}
          onNotify={onNotify}
          onClose={() => setPrintMovement(null)}
          document={{ kind: 'stock_movement', data: printMovement, itemsMap }}
        />
      )}
    </div>
  );
}
