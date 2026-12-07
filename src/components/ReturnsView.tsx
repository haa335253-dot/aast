import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Plus,
  Printer,
  RotateCcw,
  ScanLine,
  ShieldAlert,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  Department,
  Item,
  ReturnCondition,
  ReturnStatus,
  StockIssue,
  StockReturn,
  StockReturnItem,
  StorageLocation,
  UserProfile,
  Warehouse,
} from '../types/erp';
import {
  RETURN_CONDITION_LABELS,
  RETURN_STATUS_LABELS,
  UI_TEXT,
  type Language,
} from '../lib/i18n';
import { hasPermission } from '../lib/permissions';
import { canPrintOfficialDocument } from '../lib/printDocumentLogic';
import { validateReturnInspection } from '../lib/inventoryRules';
import { recordAuditLog } from '../lib/auditService';
import type { NavigationIntent } from '../lib/erpUiLogic';
import { BarcodeScannerModal } from './BarcodeTools';
import { UnifiedOfficialDocumentModal } from './print/InventoryDocumentTemplates';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { StatusBadge } from './ui/StatusBadge';
import { DocumentDetailModal } from './ui/DocumentDetailModal';
import type { TimelineStep } from './ui/DocumentTimeline';
import { ConfirmDialog } from './ui/ConfirmDialog';

interface ReturnsViewProps {
  lang: Language;
  supabase: SupabaseClient;
  userProfile: UserProfile;
  warehouses: Warehouse[];
  storageLocations: StorageLocation[];
  departments: Department[];
  items: Item[];
  stockIssues: StockIssue[];
  stockReturns: StockReturn[];
  hospitalLogoDataUrl?: string | null;
  navigationIntent?: NavigationIntent | null;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
}

function emptyReturnLine(): StockReturnItem {
  return {
    item_id: '',
    storage_location_id: null,
    unit: '',
    conversion_factor: 1,
    quantity: 1,
    batch_number: '',
    expiry_date: null,
    condition: 'good',
    inspection_result: 'pending',
    rejection_reason: '',
  };
}

export function ReturnsView({
  lang,
  supabase,
  userProfile,
  warehouses,
  storageLocations,
  departments,
  items,
  stockIssues,
  stockReturns,
  hospitalLogoDataUrl,
  navigationIntent,
  onRefresh,
  onNotify,
}: ReturnsViewProps) {
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];
  const canCreate = hasPermission(userProfile.role, 'create_return');
  const canInspect = hasPermission(userProfile.role, 'inspect_return');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ReturnStatus>('all');
  const [deptFilter, setDeptFilter] = useState('all');

  const [formOpen, setFormOpen] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [returnDate, setReturnDate] = useState(new Date().toISOString().slice(0, 10));
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? '');
  const [departmentId, setDepartmentId] = useState(
    userProfile.department_id ?? departments[0]?.id ?? ''
  );
  const [originalIssueId, setOriginalIssueId] = useState('');
  const [returnedByName, setReturnedByName] = useState(
    userProfile.full_name_ar || userProfile.full_name_en || userProfile.email
  );
  const [returnReason, setReturnReason] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<StockReturnItem[]>([emptyReturnLine()]);
  const [scannerLineIdx, setScannerLineIdx] = useState<number | null>(null);

  const [detailReturn, setDetailReturn] = useState<StockReturn | null>(null);
  const [printReturn, setPrintReturn] = useState<StockReturn | null>(null);
  const [inspectBusy, setInspectBusy] = useState(false);
  const [confirmInspectDecision, setConfirmInspectDecision] = useState<Exclude<
    ReturnStatus,
    'pending_inspection'
  > | null>(null);

  const itemsMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const activeItems = useMemo(() => items.filter((i) => i.status === 'active'), [items]);
  const activeDepts = useMemo(() => departments.filter((d) => d.status === 'active'), [departments]);
  const postedIssues = useMemo(
    () => stockIssues.filter((s) => s.status === 'posted'),
    [stockIssues]
  );

  // Sync navigation intent (e.g. from Global Search)
  useEffect(() => {
    if (!navigationIntent || navigationIntent.section !== 'returns') return;
    if (navigationIntent.entityType === 'return' && navigationIntent.entityId) {
      const target = stockReturns.find((r) => r.id === navigationIntent.entityId);
      if (target) {
        setDetailReturn(target);
      }
    }
  }, [navigationIntent, stockReturns]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stockReturns.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (deptFilter !== 'all' && r.department_id !== deptFilter) return false;
      if (!q) return true;
      return (
        r.return_number.toLowerCase().includes(q) ||
        (r.original_issue_number || '').toLowerCase().includes(q) ||
        (r.returned_by_name || '').toLowerCase().includes(q) ||
        (r.return_reason || '').toLowerCase().includes(q) ||
        (r.departments?.name_ar || '').toLowerCase().includes(q) ||
        (r.departments?.name_en || '').toLowerCase().includes(q)
      );
    });
  }, [stockReturns, search, statusFilter, deptFilter]);

  const openCreate = () => {
    setReturnDate(new Date().toISOString().slice(0, 10));
    setWarehouseId(warehouses[0]?.id ?? '');
    setDepartmentId(userProfile.department_id ?? activeDepts[0]?.id ?? '');
    setOriginalIssueId('');
    setReturnedByName(
      isAr
        ? userProfile.full_name_ar || userProfile.full_name_en || userProfile.email
        : userProfile.full_name_en || userProfile.full_name_ar || userProfile.email
    );
    setReturnReason('');
    setNotes('');
    setLines([emptyReturnLine()]);
    setFormDirty(false);
    setFormOpen(true);
  };

  const requestCloseForm = () => {
    if (formDirty && !saving) {
      setDiscardOpen(true);
    } else {
      setFormOpen(false);
    }
  };

  const handleSelectOriginalIssue = (issueId: string) => {
    setOriginalIssueId(issueId);
    setFormDirty(true);
    const issue = postedIssues.find((i) => i.id === issueId);
    if (!issue) return;
    setWarehouseId(issue.warehouse_id);
    setDepartmentId(issue.department_id);
    const issueLines = issue.stock_issue_items ?? [];
    if (issueLines.length > 0) {
      setLines(
        issueLines.map((li) => ({
          item_id: li.item_id,
          storage_location_id: li.storage_location_id ?? null,
          unit: li.unit,
          conversion_factor: Number(li.conversion_factor || 1),
          quantity: Number(li.issued_quantity),
          batch_number: li.batch_number || '',
          expiry_date: li.expiry_date || null,
          condition: 'good',
          inspection_result: 'pending',
          rejection_reason: '',
        }))
      );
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
      onNotify(
        'warning',
        isAr ? `لم يتم العثور على صنف بالباركود: ${code}` : `No item matches barcode: ${code}`
      );
      return;
    }
    handleLineItemChange(scannerLineIdx, matched.id);
    setScannerLineIdx(null);
  };

  const handleSaveReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate) return;
    if (!warehouseId || !departmentId || !returnReason.trim()) {
      onNotify(
        'error',
        isAr
          ? 'يرجى تحديد المخزن والقسم وسبب الإرجاع الإلزامي'
          : 'Warehouse, department, and return reason are required'
      );
      return;
    }

    const validLines = lines.filter((l) => l.item_id && l.quantity > 0);
    if (validLines.length === 0) {
      onNotify(
        'error',
        isAr ? 'أضف صنفًا واحدًا على الأقل بكمية موجبة' : 'Add at least one item line with quantity > 0'
      );
      return;
    }

    setSaving(true);
    try {
      const { data: genNum, error: numErr } = await supabase.rpc('generate_return_number');
      if (numErr) throw numErr;
      const retNum = String(genNum);
      const linkedIssue = postedIssues.find((i) => i.id === originalIssueId);

      const { data: inserted, error: insErr } = await supabase
        .from('stock_returns')
        .insert({
          return_number: retNum,
          return_date: returnDate,
          warehouse_id: warehouseId,
          department_id: departmentId,
          original_issue_id: originalIssueId || null,
          original_issue_number: linkedIssue?.issue_number || '',
          returned_by_name: returnedByName.trim(),
          received_by: userProfile.id,
          return_reason: returnReason.trim(),
          notes: notes.trim(),
          status: 'pending_inspection',
          created_by: userProfile.id,
        })
        .select()
        .single();
      if (insErr) throw insErr;

      const payload = validLines.map((l) => ({
        return_id: inserted.id,
        item_id: l.item_id,
        storage_location_id: l.storage_location_id || null,
        unit: l.unit,
        conversion_factor: Number(l.conversion_factor || 1),
        quantity: Number(l.quantity),
        batch_number: l.batch_number.trim(),
        expiry_date: l.expiry_date || null,
        condition: l.condition,
        inspection_result: 'pending',
      }));
      const { error: lineErr } = await supabase.from('stock_return_items').insert(payload);
      if (lineErr) throw lineErr;

      await recordAuditLog(supabase, userProfile, {
        action: 'CREATE_RETURN',
        documentType: 'stock_return',
        documentId: inserted.id,
        documentNumber: retNum,
        newValues: { department_id: departmentId, lines: payload.length, reason: returnReason.trim() },
        details: `Created department return ${retNum} pending inspection`,
      });

      onNotify(
        'success',
        isAr
          ? `تم تسجيل المرتجع ${retNum} بحالة "بانتظار الفحص" دون التأثير على الرصيد المتاح بعد`
          : `Return ${retNum} registered pending inspection`
      );
      setFormDirty(false);
      setFormOpen(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Save return failed');
    } finally {
      setSaving(false);
    }
  };

  const handleInspect = async (
    ret: StockReturn,
    decision: Exclude<ReturnStatus, 'pending_inspection'>,
    reasonText: string
  ) => {
    if (!canInspect) return;
    const retLines = ret.stock_return_items ?? [];
    for (const line of retLines) {
      const check = validateReturnInspection({
        decision,
        expiryDate: line.expiry_date,
        reason: reasonText,
      });
      if (!check.allowed) {
        onNotify(
          'error',
          decision === 'accepted'
            ? isAr
              ? 'ممنوع قبول صنف منتهي الصلاحية في المخزون المتاح؛ اختر عزل في الحجر أو إعدام.'
              : check.error || 'Expired item cannot be accepted'
            : isAr
            ? 'يرجى إدخال سبب الفحص / العزل / الرفض / الإعدام'
            : check.error || 'Reason is required'
        );
        return;
      }
    }

    setInspectBusy(true);
    try {
      const { error } = await supabase.rpc('inspect_stock_return', {
        p_return_id: ret.id,
        p_decision: decision,
        p_reason: reasonText.trim(),
      });
      if (error) throw error;

      onNotify(
        'success',
        isAr
          ? `تم اعتماد نتيجة فحص المرتجع ${ret.return_number}: ${RETURN_STATUS_LABELS[decision].ar}`
          : `Return ${ret.return_number} inspected: ${RETURN_STATUS_LABELS[decision].en}`
      );
      setConfirmInspectDecision(null);
      setDetailReturn(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Inspection failed');
    } finally {
      setInspectBusy(false);
    }
  };

  const columns: DataTableColumn<StockReturn>[] = [
    {
      key: 'return_number',
      header: isAr ? 'رقم المرتجع' : 'Return #',
      sortable: true,
      sortValue: (r) => r.return_number,
      exportValue: (r) => r.return_number,
      render: (r) => <span className="font-mono-tabular font-bold text-[#0F3D5E]">{r.return_number}</span>,
    },
    {
      key: 'return_date',
      header: isAr ? 'التاريخ' : 'Date',
      sortable: true,
      sortValue: (r) => r.return_date,
      exportValue: (r) => r.return_date,
      render: (r) => <span className="font-mono-tabular text-xs text-slate-600">{r.return_date}</span>,
    },
    {
      key: 'department',
      header: isAr ? 'القسم المُرجِع' : 'Department',
      sortable: true,
      sortValue: (r) => (r.departments ? (isAr ? r.departments.name_ar : r.departments.name_en) : ''),
      exportValue: (r) => (r.departments ? (isAr ? r.departments.name_ar : r.departments.name_en) : '-'),
      render: (r) => (
        <span className="font-medium text-slate-900">
          {r.departments ? (isAr ? r.departments.name_ar : r.departments.name_en) : '-'}
        </span>
      ),
    },
    {
      key: 'original_issue',
      header: isAr ? 'مرجع الصرف' : 'Original Issue',
      sortable: true,
      sortValue: (r) => r.original_issue_number || '',
      exportValue: (r) => r.original_issue_number || '-',
      render: (r) => (
        <span className="font-mono-tabular text-xs text-slate-600">{r.original_issue_number || '-'}</span>
      ),
    },
    {
      key: 'reason',
      header: isAr ? 'سبب الإرجاع' : 'Reason',
      exportValue: (r) => r.return_reason,
      render: (r) => (
        <span className="text-xs text-slate-700 max-w-xs truncate block">{r.return_reason}</span>
      ),
    },
    {
      key: 'lines',
      header: isAr ? 'البنود' : 'Lines',
      align: 'end',
      sortable: true,
      sortValue: (r) => r.stock_return_items?.length ?? 0,
      exportValue: (r) => r.stock_return_items?.length ?? 0,
      render: (r) => (
        <span className="font-mono-tabular font-semibold text-slate-800">
          {r.stock_return_items?.length ?? 0}
        </span>
      ),
    },
    {
      key: 'status',
      header: t.status,
      sortable: true,
      sortValue: (r) => r.status,
      exportValue: (r) => RETURN_STATUS_LABELS[r.status][lang],
      render: (r) => <StatusBadge domain="return" status={r.status} lang={lang} />,
    },
    {
      key: 'actions',
      header: t.actions,
      align: 'end',
      render: (ret) => (
        <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => {
              setDetailReturn(ret);
              setConfirmInspectDecision(null);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5 text-[#1E56A0]" />
            <span>{isAr ? 'عرض / فحص' : 'View / Inspect'}</span>
          </button>
          {canPrintOfficialDocument({
            role: userProfile.role,
            docType: 'stock_return',
            status: ret.status,
          }).allowed && (
            <button
              type="button"
              onClick={() => setPrintReturn(ret)}
              title={isAr ? 'طباعة / PDF' : 'Print / PDF'}
              aria-label={`Print ${ret.return_number}`}
              className="p-2 rounded-lg text-[#0F3D5E] hover:bg-slate-100"
            >
              <Printer className="w-4 h-4" />
            </button>
          )}
        </div>
      ),
    },
  ];

  const detailTimeline: TimelineStep[] = useMemo(() => {
    if (!detailReturn) return [];
    const inspected = detailReturn.status !== 'pending_inspection';
    const isRejectedOrScrapped =
      detailReturn.status === 'rejected' || detailReturn.status === 'scrapped';
    return [
      {
        key: 'registered',
        label: isAr ? 'تسجيل المرتجع من القسم' : 'Return Registered',
        state: 'completed',
        actor: detailReturn.returned_by_name || null,
        timestamp: detailReturn.return_date,
      },
      {
        key: 'inspection',
        label: isAr ? 'فحص الجودة والصلاحية المخزنية' : 'Warehouse Inspection',
        state: !inspected
          ? 'current'
          : isRejectedOrScrapped
          ? 'rejected'
          : 'completed',
        actor: detailReturn.inspected_at ? RETURN_STATUS_LABELS[detailReturn.status][lang] : null,
        timestamp: detailReturn.inspected_at,
      },
      {
        key: 'settlement',
        label:
          detailReturn.status === 'accepted'
            ? isAr
              ? 'إضافة للمخزون المتاح'
              : 'Restocked to Available'
            : detailReturn.status === 'quarantined'
            ? isAr
              ? 'عزل في الحجر المخزني'
              : 'Isolated in Quarantine'
            : isAr
            ? 'تسوية المرتجع'
            : 'Disposition Complete',
        state: !inspected ? 'upcoming' : isRejectedOrScrapped ? 'rejected' : 'completed',
      },
    ];
  }, [detailReturn, isAr, lang]);

  return (
    <div className="space-y-4">
      <DataTable
        tableId="stock_returns"
        lang={lang}
        rows={filtered}
        columns={columns}
        getRowId={(r) => r.id}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={
          isAr ? 'بحث برقم المرتجع أو إذن الصرف أو القسم...' : 'Search return #, issue #, dept...'
        }
        defaultSortKey="return_date"
        defaultSortDir="desc"
        exportFileName="aast_stock_returns"
        exportSheetName="Returns"
        onRowClick={(r) => {
          setDetailReturn(r);
          setConfirmInspectDecision(null);
        }}
        emptyTitle={isAr ? 'لا توجد مستندات مرتجعات مسجلة' : 'No stock returns recorded'}
        emptyDescription={
          isAr
            ? 'يتم تسجيل مرتجعات الأقسام هنا وفحصها مخزنيًا قبل إعادة إضافتها للرصيد المتاح أو عزلها.'
            : 'Department returns are logged here and inspected before restocking or quarantine.'
        }
        emptyActionLabel={canCreate ? (isAr ? 'تسجيل مرتجع من قسم' : 'New Department Return') : undefined}
        onEmptyAction={canCreate ? openCreate : undefined}
        filterSlot={
          <>
            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700"
              aria-label={isAr ? 'تصفية بالقسم' : 'Filter by department'}
            >
              <option value="all">{isAr ? 'جميع الأقسام' : 'All Departments'}</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {isAr ? d.name_ar : d.name_en}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | ReturnStatus)}
              className="px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700"
              aria-label={t.status}
            >
              <option value="all">{isAr ? 'جميع الحالات' : 'All Statuses'}</option>
              {(Object.keys(RETURN_STATUS_LABELS) as ReturnStatus[]).map((st) => (
                <option key={st} value={st}>
                  {RETURN_STATUS_LABELS[st][lang]}
                </option>
              ))}
            </select>
          </>
        }
        toolbarExtraSlot={
          canCreate ? (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46] whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>{isAr ? 'تسجيل مرتجع من قسم' : 'New Department Return'}</span>
            </button>
          ) : undefined
        }
      />

      {/* Create Return Modal */}
      {formOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-5xl w-full flex flex-col max-h-[92vh] overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[#1E56A0] flex items-center justify-center">
                  <RotateCcw className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {isAr ? 'تسجيل مرتجع أصناف من قسم' : 'Register Department Stock Return'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {isAr
                      ? 'يُسجل المرتجع بانتظار الفحص المخزني ولا يُضاف للمخزون المتاح إلا بعد اعتماده.'
                      : 'Returns are logged as Pending Inspection before affecting available inventory.'}
                  </p>
                </div>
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

            <form onSubmit={handleSaveReturn} className="flex-1 overflow-y-auto p-6 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'تاريخ الإرجاع *' : 'Return Date *'}
                  </label>
                  <input
                    type="date"
                    required
                    value={returnDate}
                    onChange={(e) => {
                      setReturnDate(e.target.value);
                      setFormDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'القسم المُرجِع *' : 'Returning Department *'}
                  </label>
                  <select
                    required
                    value={departmentId}
                    onChange={(e) => {
                      setDepartmentId(e.target.value);
                      setFormDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">{isAr ? '-- اختر القسم --' : '-- Select Dept --'}</option>
                    {activeDepts.map((d) => (
                      <option key={d.id} value={d.id}>
                        {isAr ? d.name_ar : d.name_en}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'ربط بإذن صرف أصلي (اختياري)' : 'Link Original Issue (Optional)'}
                  </label>
                  <select
                    value={originalIssueId}
                    onChange={(e) => handleSelectOriginalIssue(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white font-mono-tabular"
                  >
                    <option value="">{isAr ? '-- بدون ربط --' : '-- Standalone --'}</option>
                    {postedIssues.map((iss) => (
                      <option key={iss.id} value={iss.id}>
                        {iss.issue_number} · {iss.issue_date}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'اسم القائم بالإرجاع *' : 'Returned By *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={returnedByName}
                    onChange={(e) => {
                      setReturnedByName(e.target.value);
                      setFormDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'سبب الإرجاع (إلزامي) *' : 'Return Reason (Required) *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={returnReason}
                    onChange={(e) => {
                      setReturnReason(e.target.value);
                      setFormDirty(true);
                    }}
                    placeholder={
                      isAr
                        ? 'فائض عن حاجة القسم / تلف تعبئة / قرب انتهاء صلاحية...'
                        : 'Department surplus / packaging issue / near expiry...'
                    }
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'المخزن المستلم' : 'Warehouse'}
                  </label>
                  <select
                    value={warehouseId}
                    onChange={(e) => {
                      setWarehouseId(e.target.value);
                      setFormDirty(true);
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

              {/* Lines */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">
                    {isAr ? 'الأصناف المرتجعة وحالتها' : 'Returned Line Items & Condition'} ({lines.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setLines((prev) => [...prev, emptyReturnLine()]);
                      setFormDirty(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-[#0F3D5E] hover:bg-slate-100"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isAr ? 'إضافة صنف' : 'Add Line'}</span>
                  </button>
                </div>

                <div className="p-3 space-y-3 bg-slate-50/40">
                  {lines.map((line, idx) => {
                    const selectedItem = itemsMap.get(line.item_id);
                    const availUnits = selectedItem?.item_units?.length
                      ? selectedItem.item_units
                      : selectedItem
                      ? [{ unit_name: selectedItem.unit_of_measure, conversion_factor: 1 }]
                      : [];
                    const whLocations = storageLocations.filter((loc) => loc.warehouse_id === warehouseId);

                    return (
                      <div key={idx} className="p-3 rounded-lg border border-slate-200 bg-white space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                          <div className="sm:col-span-4 flex items-end gap-1.5">
                            <div className="flex-1">
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                {isAr ? 'الصنف *' : 'Item *'}
                              </label>
                              <select
                                value={line.item_id}
                                onChange={(e) => handleLineItemChange(idx, e.target.value)}
                                className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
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
                              title={isAr ? 'مسح باركود' : 'Scan Barcode'}
                              className="p-2 rounded-lg border border-slate-300 bg-white text-[#0F3D5E] hover:bg-slate-50"
                            >
                              <ScanLine className="w-4 h-4" />
                            </button>
                          </div>

                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              {isAr ? 'الكمية المرتجعة *' : 'Qty *'}
                            </label>
                            <input
                              type="number"
                              min="0.001"
                              step="0.001"
                              value={line.quantity}
                              onChange={(e) => {
                                setFormDirty(true);
                                setLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, quantity: Number(e.target.value) || 0 } : r
                                  )
                                );
                              }}
                              className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 font-mono-tabular bg-white"
                            />
                          </div>

                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              {isAr ? 'الوحدة' : 'Unit'}
                            </label>
                            <select
                              value={line.unit}
                              disabled={!selectedItem}
                              onChange={(e) => {
                                const unitName = e.target.value;
                                const u = selectedItem?.item_units?.find((x) => x.unit_name === unitName);
                                setFormDirty(true);
                                setLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx
                                      ? {
                                          ...r,
                                          unit: unitName,
                                          conversion_factor: u ? Number(u.conversion_factor) : 1,
                                        }
                                      : r
                                  )
                                );
                              }}
                              className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                            >
                              {availUnits.map((u) => (
                                <option key={u.unit_name} value={u.unit_name}>
                                  {u.unit_name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="sm:col-span-3">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              {isAr ? 'حالة المرتجع الظاهرية' : 'Condition'}
                            </label>
                            <select
                              value={line.condition}
                              onChange={(e) => {
                                setFormDirty(true);
                                setLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx
                                      ? { ...r, condition: e.target.value as ReturnCondition }
                                      : r
                                  )
                                );
                              }}
                              className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                            >
                              {(Object.keys(RETURN_CONDITION_LABELS) as ReturnCondition[]).map((c) => (
                                <option key={c} value={c}>
                                  {RETURN_CONDITION_LABELS[c][lang]}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="sm:col-span-1 flex justify-end">
                            {lines.length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setFormDirty(true);
                                  setLines((prev) => prev.filter((_, i) => i !== idx));
                                }}
                                className="p-2 text-red-600 hover:bg-red-50 rounded-lg"
                                aria-label={isAr ? 'حذف السطر' : 'Remove line'}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            placeholder={isAr ? 'رقم التشغيلة' : 'Batch #'}
                            value={line.batch_number}
                            onChange={(e) => {
                              setFormDirty(true);
                              setLines((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, batch_number: e.target.value } : r))
                              );
                            }}
                            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white font-mono-tabular"
                          />
                          <input
                            type="date"
                            title={isAr ? 'تاريخ الصلاحية' : 'Expiry Date'}
                            value={line.expiry_date || ''}
                            onChange={(e) => {
                              setFormDirty(true);
                              setLines((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, expiry_date: e.target.value || null } : r
                                )
                              );
                            }}
                            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white font-mono-tabular"
                          />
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
                            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                          >
                            <option value="">{isAr ? 'موقع التخزين (اختياري)' : 'Storage Location'}</option>
                            {whLocations.map((loc) => (
                              <option key={loc.id} value={loc.id}>
                                {loc.location_code} {loc.zone ? `(${loc.zone})` : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isAr ? 'ملاحظات إضافية' : 'Notes'}
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => {
                    setNotes(e.target.value);
                    setFormDirty(true);
                  }}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={requestCloseForm}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg bg-[#0F3D5E] text-white hover:bg-[#0B2D46] disabled:opacity-60"
                >
                  {saving
                    ? isAr
                      ? 'جاري التسجيل...'
                      : 'Saving...'
                    : isAr
                    ? 'حفظ للفحص المخزني'
                    : 'Submit for Inspection'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Detail & Inspection Modal */}
      {detailReturn && (
        <DocumentDetailModal
          open={Boolean(detailReturn)}
          lang={lang}
          supabase={supabase}
          title={isAr ? 'مستند مرتجع مخزني من قسم' : 'Department Stock Return'}
          documentNumber={detailReturn.return_number}
          statusDomain="return"
          status={detailReturn.status}
          metadata={[
            { label: isAr ? 'التاريخ' : 'Return Date', value: detailReturn.return_date, mono: true },
            {
              label: isAr ? 'القسم المُرجِع' : 'Department',
              value: detailReturn.departments
                ? isAr
                  ? detailReturn.departments.name_ar
                  : detailReturn.departments.name_en
                : '-',
            },
            {
              label: isAr ? 'مرجع إذن الصرف' : 'Original Issue',
              value: detailReturn.original_issue_number || '-',
              mono: true,
            },
            {
              label: isAr ? 'القائم بالإرجاع' : 'Returned By',
              value: detailReturn.returned_by_name || '-',
            },
          ]}
          timeline={detailTimeline}
          rejectionReason={detailReturn.rejection_reason}
          notes={detailReturn.notes}
          onPrint={
            canPrintOfficialDocument({
              role: userProfile.role,
              docType: 'stock_return',
              status: detailReturn.status,
            }).allowed
              ? () => setPrintReturn(detailReturn)
              : undefined
          }
          onClose={() => {
            setDetailReturn(null);
            setConfirmInspectDecision(null);
          }}
          footerActions={
            canInspect && detailReturn.status === 'pending_inspection' ? (
              <>
                <button
                  type="button"
                  disabled={inspectBusy}
                  onClick={() => setConfirmInspectDecision('scrapped')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 whitespace-nowrap"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{isAr ? 'إعدام / تالف' : 'Scrap'}</span>
                </button>
                <button
                  type="button"
                  disabled={inspectBusy}
                  onClick={() => setConfirmInspectDecision('rejected')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 whitespace-nowrap"
                >
                  <XCircle className="w-4 h-4" />
                  <span>{isAr ? 'رفض الاستلام' : 'Reject'}</span>
                </button>
                <button
                  type="button"
                  disabled={inspectBusy}
                  onClick={() => setConfirmInspectDecision('quarantined')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 whitespace-nowrap"
                >
                  <ShieldAlert className="w-4 h-4" />
                  <span>{isAr ? 'عزل بالحجر المخزني' : 'Quarantine'}</span>
                </button>
                <button
                  type="button"
                  disabled={inspectBusy}
                  onClick={() => setConfirmInspectDecision('accepted')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-[#0D9488] text-white text-xs font-semibold hover:bg-[#0F766E] whitespace-nowrap"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isAr ? 'قبول وإضافة للمتاح' : 'Accept to Available'}</span>
                </button>
              </>
            ) : undefined
          }
        >
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-700">
            <strong className="text-slate-900">{isAr ? 'سبب الإرجاع: ' : 'Return Reason: '}</strong>
            <span>{detailReturn.return_reason}</span>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3.5 py-2.5 text-start font-bold">{isAr ? 'الصنف' : 'Item'}</th>
                  <th className="px-3.5 py-2.5 text-end font-bold">{isAr ? 'الكمية' : 'Qty'}</th>
                  <th className="px-3.5 py-2.5 text-start font-bold">{isAr ? 'التشغيلة' : 'Batch'}</th>
                  <th className="px-3.5 py-2.5 text-start font-bold">{isAr ? 'الصلاحية' : 'Expiry'}</th>
                  <th className="px-3.5 py-2.5 text-start font-bold">{isAr ? 'الحالة' : 'Condition'}</th>
                  <th className="px-3.5 py-2.5 text-start font-bold">{isAr ? 'نتيجة الفحص' : 'Inspection'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(detailReturn.stock_return_items ?? []).map((li, idx) => (
                  <tr key={idx}>
                    <td className="px-3.5 py-2.5 font-medium text-slate-900">
                      {li.items
                        ? `${li.items.item_code} · ${isAr ? li.items.name_ar : li.items.name_en}`
                        : li.item_id}
                    </td>
                    <td className="px-3.5 py-2.5 text-end font-mono-tabular font-bold text-slate-900">
                      {li.quantity} {li.unit}
                    </td>
                    <td className="px-3.5 py-2.5 font-mono-tabular text-slate-600">
                      {li.batch_number || '-'}
                    </td>
                    <td className="px-3.5 py-2.5 font-mono-tabular text-slate-600">
                      {li.expiry_date || '-'}
                    </td>
                    <td className="px-3.5 py-2.5">{RETURN_CONDITION_LABELS[li.condition][lang]}</td>
                    <td className="px-3.5 py-2.5 font-semibold text-slate-800">{li.inspection_result}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DocumentDetailModal>
      )}

      {/* Inspection Decision Confirm Dialog */}
      {detailReturn && confirmInspectDecision && (
        <ConfirmDialog
          open={Boolean(confirmInspectDecision)}
          lang={lang}
          busy={inspectBusy}
          variant={
            confirmInspectDecision === 'accepted'
              ? 'primary'
              : confirmInspectDecision === 'quarantined'
              ? 'warning'
              : 'danger'
          }
          requireReason={confirmInspectDecision !== 'accepted'}
          reasonLabel={
            isAr
              ? `سبب / تقرير الفحص (${RETURN_STATUS_LABELS[confirmInspectDecision].ar})`
              : `Inspection finding (${RETURN_STATUS_LABELS[confirmInspectDecision].en})`
          }
          title={
            isAr
              ? `تأكيد قرار الفحص: ${RETURN_STATUS_LABELS[confirmInspectDecision].ar}`
              : `Confirm Inspection: ${RETURN_STATUS_LABELS[confirmInspectDecision].en}`
          }
          message={
            confirmInspectDecision === 'accepted'
              ? isAr
                ? `سيتم قبول المرتجع ${detailReturn.return_number} وإضافة الكميات السليمة غير المنتهية الصلاحية إلى المخزون المتاح فورًا.`
                : `Accept return ${detailReturn.return_number} and restore non-expired quantities to available stock?`
              : isAr
              ? `يرجى توضيح نتيجة الفحص المخزني للمستند ${detailReturn.return_number} قبل التثبيت النهائي.`
              : `Please document the inspection finding for ${detailReturn.return_number} before confirming.`
          }
          confirmLabel={isAr ? 'تأكيد واعتماد الفحص' : 'Confirm Inspection'}
          onCancel={() => setConfirmInspectDecision(null)}
          onConfirm={(reason) => handleInspect(detailReturn, confirmInspectDecision, reason)}
        />
      )}

      {/* Unsaved Discard Guard */}
      <ConfirmDialog
        open={discardOpen}
        lang={lang}
        variant="warning"
        title={t.unsavedTitle}
        message={t.unsavedMessage}
        cancelLabel={t.keepEditing}
        confirmLabel={t.discardChanges}
        onCancel={() => setDiscardOpen(false)}
        onConfirm={() => {
          setDiscardOpen(false);
          setFormDirty(false);
          setFormOpen(false);
        }}
      />

      {scannerLineIdx !== null && (
        <BarcodeScannerModal
          lang={lang}
          onDetected={handleBarcodeScan}
          onClose={() => setScannerLineIdx(null)}
        />
      )}

      {printReturn && (
        <UnifiedOfficialDocumentModal
          supabase={supabase}
          userProfile={userProfile}
          hospitalLogoDataUrl={hospitalLogoDataUrl}
          onNotify={onNotify}
          onClose={() => setPrintReturn(null)}
          document={{ kind: 'return', data: printReturn, itemsMap }}
        />
      )}
    </div>
  );
}
