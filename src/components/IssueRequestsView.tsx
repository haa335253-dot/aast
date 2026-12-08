import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  ClipboardList,
  Eye,
  FileUp,
  Paperclip,
  Pencil,
  Plus,
  Printer,
  ScanLine,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Department,
  InventoryBalance,
  IssueRequest,
  IssueRequestItem,
  IssueRequestStatus,
  Item,
  ReceiptAttachment,
  StockReservation,
  UserProfile,
  Warehouse,
} from '../types/erp';
import { ISSUE_REQUEST_STATUS_LABELS, UI_TEXT, type Language } from '../lib/i18n';
import { hasPermission } from '../lib/permissions';
import { canPrintOfficialDocument } from '../lib/printDocumentLogic';
import { uploadPrivateAttachment } from '../lib/attachments';
import { cancelIssueRequest, saveIssueRequestAtomic } from '../lib/erpWorkflowTransactions';
import { extractFirebaseErrorDetails, formatFirebaseError } from '../lib/firebaseError';
import type { NavigationIntent } from '../lib/erpUiLogic';
import { BarcodeScannerModal } from './BarcodeTools';
import { UnifiedOfficialDocumentModal } from './print/InventoryDocumentTemplates';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { StatusBadge } from './ui/StatusBadge';
import { DocumentDetailModal } from './ui/DocumentDetailModal';
import type { TimelineStep } from './ui/DocumentTimeline';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { CommandPageHeader } from './ui/CommandPageHeader';

interface IssueRequestsViewProps {
  lang: Language;
  userProfile: UserProfile;
  warehouses: Warehouse[];
  departments: Department[];
  items: Item[];
  balances: InventoryBalance[];
  issueRequests: IssueRequest[];
  reservations: StockReservation[];
  hospitalLogoDataUrl?: string | null;
  navigationIntent?: NavigationIntent | null;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
  onIssueFromRequest: (request: IssueRequest) => void;
}

function emptyReqLine(): IssueRequestItem {
  return {
    item_id: '',
    unit: '',
    conversion_factor: 1,
    requested_quantity: 1,
    approved_quantity: 0,
    issued_quantity: 0,
    notes: '',
  };
}

export function IssueRequestsView({
  lang,
  userProfile,
  warehouses,
  departments,
  items,
  balances,
  issueRequests,
  reservations,
  hospitalLogoDataUrl,
  navigationIntent,
  onRefresh,
  onNotify,
  onIssueFromRequest,
}: IssueRequestsViewProps) {
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];
  const canCreate = hasPermission(userProfile.role, 'create_issue_request');
  const canIssue = hasPermission(userProfile.role, 'issue_stock');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | IssueRequestStatus>('all');
  const [deptFilter, setDeptFilter] = useState<string>('all');

  // Create / Edit Modal
  const [formOpen, setFormOpen] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const [editing, setEditing] = useState<IssueRequest | null>(null);
  const [saving, setSaving] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  const [requestDate, setRequestDate] = useState(new Date().toISOString().slice(0, 10));
  const [departmentId, setDepartmentId] = useState(userProfile.department_id ?? '');
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? '');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [attachments, setAttachments] = useState<ReceiptAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [lines, setLines] = useState<IssueRequestItem[]>([emptyReqLine()]);

  // Detail Modal
  const [detailReq, setDetailReq] = useState<IssueRequest | null>(null);
  const [printRequest, setPrintRequest] = useState<IssueRequest | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [confirmCancelReq, setConfirmCancelReq] = useState<IssueRequest | null>(null);

  const itemsMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const activeDepts = useMemo(() => departments.filter((d) => d.status === 'active'), [departments]);
  const activeItems = useMemo(() => items.filter((i) => i.status === 'active'), [items]);

  useEffect(() => {
    if (!navigationIntent || navigationIntent.section !== 'issue_requests') return;
    if (navigationIntent.filterStatus) {
      setStatusFilter(navigationIntent.filterStatus as IssueRequestStatus);
    }
    if (navigationIntent.entityType === 'issue_request' && navigationIntent.entityId) {
      const target = issueRequests.find((r) => r.id === navigationIntent.entityId);
      if (target) setDetailReq(target);
    }
  }, [navigationIntent, issueRequests]);

  const availByItem = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of balances) {
      m.set(`${b.warehouse_id}:${b.item_id}`, Number(b.available_quantity));
    }
    return m;
  }, [balances]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return issueRequests.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (deptFilter !== 'all' && r.department_id !== deptFilter) return false;
      if (!q) return true;
      return (
        r.request_number.toLowerCase().includes(q) ||
        (r.reason || '').toLowerCase().includes(q) ||
        (r.departments?.name_ar || '').toLowerCase().includes(q) ||
        (r.departments?.name_en || '').toLowerCase().includes(q)
      );
    });
  }, [issueRequests, search, statusFilter, deptFilter]);

  const openCreate = () => {
    setEditing(null);
    setRequestDate(new Date().toISOString().slice(0, 10));
    setDepartmentId(userProfile.department_id || activeDepts[0]?.id || '');
    setWarehouseId(warehouses[0]?.id || '');
    setReason('');
    setNotes('');
    setAttachments([]);
    setLines([emptyReqLine()]);
    setFormDirty(false);
    setFormOpen(true);
  };

  const openEdit = (req: IssueRequest) => {
    setEditing(req);
    setRequestDate(req.request_date);
    setDepartmentId(req.department_id);
    setWarehouseId(req.warehouse_id);
    setReason(req.reason || '');
    setNotes(req.notes || '');
    setAttachments(req.attachments ?? []);
    setLines(
      (req.issue_request_items ?? []).length > 0
        ? (req.issue_request_items ?? []).map((li) => ({ ...li }))
        : [emptyReqLine()]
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

  const handleItemChange = (idx: number, itemId: string) => {
    const it = itemsMap.get(itemId);
    setFormDirty(true);
    setLines((prev) =>
      prev.map((row, i) =>
        i === idx
          ? { ...row, item_id: itemId, unit: it?.unit_of_measure ?? '', conversion_factor: 1 }
          : row
      )
    );
  };

  const handleUnitChange = (idx: number, unitName: string) => {
    setFormDirty(true);
    setLines((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const it = itemsMap.get(row.item_id);
        const u = it?.item_units?.find((x) => x.unit_name === unitName);
        return { ...row, unit: unitName, conversion_factor: u ? Number(u.conversion_factor) : 1 };
      })
    );
  };

  const handleBarcodeDetected = (code: string) => {
    const clean = code.trim().toLowerCase();
    const matched = activeItems.find(
      (i) =>
        i.barcode.toLowerCase() === clean ||
        i.item_code.toLowerCase() === clean ||
        (i.item_units ?? []).some((u) => u.barcode.toLowerCase() === clean)
    );
    if (!matched) {
      onNotify('warning', isAr ? `لم يتم العثور على صنف بالباركود: ${code}` : `No item found for barcode: ${code}`);
      return;
    }
    setFormDirty(true);
    setLines((prev) => {
      const existingIdx = prev.findIndex((r) => r.item_id === matched.id);
      if (existingIdx >= 0) {
        return prev.map((r, idx) =>
          idx === existingIdx ? { ...r, requested_quantity: Number(r.requested_quantity) + 1 } : r
        );
      }
      const emptyIdx = prev.findIndex((r) => !r.item_id);
      const nextRow: IssueRequestItem = {
        item_id: matched.id,
        unit: matched.unit_of_measure,
        conversion_factor: 1,
        requested_quantity: 1,
        approved_quantity: 0,
        issued_quantity: 0,
        notes: '',
      };
      if (emptyIdx >= 0) {
        return prev.map((r, idx) => (idx === emptyIdx ? nextRow : r));
      }
      return [...prev, nextRow];
    });
    onNotify('success', isAr ? `تمت إضافة: ${matched.name_ar}` : `Added: ${matched.name_en}`);
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const att = await uploadPrivateAttachment(file, 'issue-requests');
      setAttachments((prev) => [...prev, att]);
      setFormDirty(true);
      onNotify('success', isAr ? 'تم إرفاق المستند بنجاح' : 'Document attached');
    } catch (err) {
      console.error('Issue request upload error:', extractFirebaseErrorDetails(err));
      onNotify('error', formatFirebaseError(err, lang));
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const saveRequest = async (targetStatus: 'draft' | 'open') => {
    if (!canCreate) return;
    if (!departmentId || !warehouseId) {
      onNotify('error', isAr ? 'يرجى تحديد القسم والمخزن' : 'Department and warehouse are required');
      return;
    }
    if (!reason.trim()) {
      onNotify('error', isAr ? 'يرجى إدخال سبب طلب الصرف' : 'Request reason is required');
      return;
    }
    const validLines = lines.filter((l) => l.item_id && Number(l.requested_quantity) > 0);
    if (validLines.length === 0) {
      onNotify('error', isAr ? 'أضف صنفًا واحدًا على الأقل بكمية صحيحة' : 'Add at least one valid item line');
      return;
    }

    setSaving(true);
    try {
      const data = await saveIssueRequestAtomic(userProfile, {
        request_id: editing?.id ?? null,
        request_date: requestDate,
        department_id: departmentId,
        warehouse_id: warehouseId,
        reason: reason.trim(),
        notes: notes.trim(),
        attachments,
        status: targetStatus,
        lines: validLines.map((l) => ({
          item_id: l.item_id,
          unit: l.unit,
          conversion_factor: Number(l.conversion_factor) || 1,
          requested_quantity: Number(l.requested_quantity),
          notes: l.notes?.trim() || '',
        })),
      });

      const savedNum = data.request_number || editing?.request_number || '';

      onNotify(
        'success',
        targetStatus === 'open'
          ? isAr
            ? `تم حفظ طلب الصرف ${savedNum} وهو جاهز للصرف المباشر`
            : `Issue request ${savedNum} saved and ready for direct issuing`
          : isAr
          ? `تم حفظ مسودة طلب الصرف ${savedNum}`
          : `Draft ${savedNum} saved`
      );
      setFormDirty(false);
      setFormOpen(false);
      await onRefresh();
    } catch (err) {
      console.error('Failed to save issue request:', extractFirebaseErrorDetails(err));
      onNotify('error', formatFirebaseError(err, lang));
    } finally {
      setSaving(false);
    }
  };

  const executeCancelRequest = async (actionReason: string) => {
    if (!confirmCancelReq) return;
    setActionBusy(true);
    try {
      await cancelIssueRequest(
        userProfile,
        confirmCancelReq.id,
        actionReason.trim() || 'Cancelled by user'
      );
      onNotify('success', isAr ? 'تم إلغاء الطلب وفك أي حجوزات مرتبطة' : 'Request cancelled & any reservations released');
      setDetailReq(null);
      setConfirmCancelReq(null);
      await onRefresh();
    } catch (err) {
      console.error('Cancel issue request error:', extractFirebaseErrorDetails(err));
      onNotify('error', formatFirebaseError(err, lang));
    } finally {
      setActionBusy(false);
    }
  };

  const detailReservations = useMemo(() => {
    if (!detailReq) return [];
    return reservations.filter((r) => r.request_id === detailReq.id);
  }, [detailReq, reservations]);

  const canModifyRequest = (req: IssueRequest) =>
    canCreate &&
    (req.status === 'draft' || req.status === 'open' || req.status === 'rejected') &&
    (req.created_by === userProfile.id || userProfile.role !== 'department_user');

  const canCancelRequest = (req: IssueRequest) =>
    (req.status === 'draft' ||
      req.status === 'open' ||
      req.status === 'pending_approval' ||
      req.status === 'approved' ||
      req.status === 'partially_issued') &&
    (req.created_by === userProfile.id ||
      canIssue ||
      userProfile.role === 'super_admin' ||
      userProfile.role === 'warehouse_manager');

  const columns: DataTableColumn<IssueRequest>[] = [
    {
      key: 'request_number',
      header: isAr ? 'رقم الطلب' : 'Request #',
      sortable: true,
      sortValue: (req) => req.request_number,
      exportValue: (req) => req.request_number,
      render: (req) => <span className="font-mono-tabular font-bold text-[#0F3D5E]">{req.request_number}</span>,
    },
    {
      key: 'request_date',
      header: isAr ? 'التاريخ' : 'Date',
      sortable: true,
      sortValue: (req) => req.request_date,
      exportValue: (req) => req.request_date,
      render: (req) => <span className="font-mono-tabular text-xs text-slate-600">{req.request_date}</span>,
    },
    {
      key: 'department',
      header: isAr ? 'القسم' : 'Department',
      sortable: true,
      sortValue: (req) => (req.departments ? (isAr ? req.departments.name_ar : req.departments.name_en) : ''),
      exportValue: (req) => (req.departments ? (isAr ? req.departments.name_ar : req.departments.name_en) : ''),
      render: (req) => (
        <span className="font-semibold text-slate-900">
          {req.departments ? (isAr ? req.departments.name_ar : req.departments.name_en) : '-'}
        </span>
      ),
    },
    {
      key: 'requester',
      header: isAr ? 'منشئ الطلب' : 'Requested By',
      sortable: true,
      sortValue: (req) => req.requester?.full_name_ar || req.requester?.email || '',
      exportValue: (req) => req.requester?.full_name_ar || req.requester?.email || '',
      render: (req) => (
        <span className="text-xs text-slate-600">
          {req.requester
            ? isAr
              ? req.requester.full_name_ar || req.requester.email
              : req.requester.full_name_en || req.requester.email
            : '-'}
        </span>
      ),
    },
    {
      key: 'lines',
      header: isAr ? 'الأصناف' : 'Lines',
      align: 'end',
      sortable: true,
      sortValue: (req) => req.issue_request_items?.length ?? 0,
      exportValue: (req) => req.issue_request_items?.length ?? 0,
      render: (req) => <span className="font-mono-tabular font-semibold">{req.issue_request_items?.length ?? 0}</span>,
    },
    {
      key: 'reason',
      header: isAr ? 'السبب' : 'Reason',
      render: (req) => <span className="text-xs text-slate-600 max-w-[200px] truncate block">{req.reason || '-'}</span>,
    },
    {
      key: 'status',
      header: t.status,
      sortable: true,
      sortValue: (req) => req.status,
      exportValue: (req) => ISSUE_REQUEST_STATUS_LABELS[req.status]?.[lang] ?? req.status,
      render: (req) => <StatusBadge domain="issue_request" status={req.status} lang={lang} />,
    },
    {
      key: 'actions',
      header: t.actions,
      align: 'end',
      render: (req) => (
        <div className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => setDetailReq(req)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{isAr ? 'التفاصيل' : 'View'}</span>
          </button>
          {canPrintOfficialDocument({
            role: userProfile.role,
            docType: 'issue_request',
            status: req.status,
          }).allowed && (
            <button
              type="button"
              onClick={() => setPrintRequest(req)}
              title={isAr ? 'طباعة / PDF' : 'Print / PDF'}
              aria-label={`Print ${req.request_number}`}
              className="p-2 rounded-lg border border-slate-200 text-[#0F3D5E] hover:bg-slate-100"
            >
              <Printer className="w-3.5 h-3.5" />
            </button>
          )}
          {canModifyRequest(req) && (
            <button
              type="button"
              onClick={() => openEdit(req)}
              className="p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100"
              aria-label={`Edit ${req.request_number}`}
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
          )}
          {canIssue &&
            (req.status === 'open' || req.status === 'approved' || req.status === 'partially_issued') && (
              <button
                type="button"
                onClick={() => onIssueFromRequest(req)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700"
              >
                <ArrowUpRight className="w-3.5 h-3.5" />
                <span>{isAr ? 'صرف مباشر' : 'Issue'}</span>
              </button>
            )}
        </div>
      ),
    },
  ];

  const detailTimeline: TimelineStep[] = detailReq
    ? [
        {
          key: 'requested',
          label: isAr ? 'إنشاء طلب القسم' : 'Request Created',
          state: 'completed',
          actor: detailReq.requester?.full_name_ar || detailReq.requester?.email,
          timestamp: detailReq.created_at,
        },
        {
          key: 'open',
          label:
            detailReq.status === 'rejected'
              ? isAr ? 'مرفوض (سجل سابق)' : 'Rejected (Legacy)'
              : detailReq.status === 'cancelled'
              ? isAr ? 'ملغي' : 'Cancelled'
              : isAr ? 'جاهز للصرف المباشر' : 'Open for Direct Issuing',
          state:
            detailReq.status === 'rejected' || detailReq.status === 'cancelled'
              ? 'rejected'
              : detailReq.status === 'open' ||
                detailReq.status === 'approved' ||
                detailReq.status === 'partially_issued' ||
                detailReq.status === 'fully_issued'
              ? 'completed'
              : 'current',
        },
        {
          key: 'issued',
          label: isAr ? 'الصرف الفعلي (FEFO)' : 'Fulfillment (FEFO)',
          state:
            detailReq.status === 'fully_issued'
              ? 'completed'
              : detailReq.status === 'open' ||
                detailReq.status === 'approved' ||
                detailReq.status === 'partially_issued'
              ? 'current'
              : 'upcoming',
        },
      ]
    : [];

  return (
    <div className="space-y-4">
      <CommandPageHeader
        icon={ClipboardList}
        title={isAr ? 'طلبات صرف الأقسام الطبية' : 'Department Issue Requests'}
        subtitle={
          isAr
            ? 'تسجيل ومتابعة احتياجات الأقسام والوحدات العلاجية وتوجيهها للصرف المخزني الفوري'
            : 'Record ward supply requisitions and track immediate FEFO warehouse fulfillment'
        }
        stats={[
          { label: isAr ? 'الإجمالي' : 'Total', value: issueRequests.length.toLocaleString() },
          {
            label: isAr ? 'مفتوح / جزئي' : 'Open',
            value: issueRequests
              .filter((r) => r.status === 'open' || r.status === 'partially_issued')
              .length.toLocaleString(),
            tone: 'blue',
          },
          {
            label: isAr ? 'مكتمل' : 'Fulfilled',
            value: issueRequests.filter((r) => r.status === 'fully_issued').length.toLocaleString(),
            tone: 'teal',
          },
        ]}
      />
      <DataTable
        tableId="issue_requests"
        lang={lang}
        rows={filtered}
        columns={columns}
        getRowId={(r) => r.id}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={isAr ? 'بحث برقم الطلب أو القسم أو السبب...' : 'Search request #, department, reason...'}
        defaultSortKey="request_date"
        defaultSortDir="desc"
        exportFileName="aast_issue_requests"
        exportSheetName="IssueRequests"
        onRowClick={(req) => setDetailReq(req)}
        emptyTitle={isAr ? 'لا توجد طلبات صرف مطابقة' : 'No issue requests found'}
        emptyDescription={
          isAr
            ? 'تستطيع الأقسام والمخزن تسجيل طلبات الصرف وإحالتها للصرف المباشر وفق نظام FEFO دون مرحلة انتظار اعتماد.'
            : 'Departments and storekeepers can record issue requests and issue stock directly via FEFO without approval delays.'
        }
        emptyActionLabel={canCreate ? (isAr ? 'طلب صرف جديد' : 'New Issue Request') : undefined}
        onEmptyAction={canCreate ? openCreate : undefined}
        filterSlot={
          <>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | IssueRequestStatus)}
              className="px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 bg-white"
            >
              <option value="all">{isAr ? 'جميع الحالات' : 'All Statuses'}</option>
              {(['draft', 'open', 'partially_issued', 'fully_issued', 'cancelled'] as IssueRequestStatus[]).map((st) => (
                <option key={st} value={st}>
                  {ISSUE_REQUEST_STATUS_LABELS[st][lang]}
                </option>
              ))}
            </select>
            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 bg-white"
            >
              <option value="all">{isAr ? 'جميع الأقسام' : 'All Departments'}</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {isAr ? d.name_ar : d.name_en}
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
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46] whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{isAr ? 'طلب صرف جديد' : 'New Issue Request'}</span>
            </button>
          ) : null
        }
      />

      {/* Create / Edit Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto no-print">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-4xl w-full p-6 space-y-4 my-6 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {editing
                  ? `${isAr ? 'تعديل طلب صرف' : 'Edit Issue Request'} · ${editing.request_number}`
                  : isAr ? 'إنشاء طلب صرف جديد للأقسام' : 'Create New Department Issue Request'}
              </h3>
              <button
                type="button"
                onClick={requestCloseForm}
                className="p-2 text-slate-500 hover:bg-slate-100 rounded-lg"
                aria-label={t.close}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">{isAr ? 'تاريخ الطلب' : 'Request Date'}</label>
                <input
                  type="date"
                  value={requestDate}
                  onChange={(e) => {
                    setRequestDate(e.target.value);
                    setFormDirty(true);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular text-sm"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{isAr ? 'القسم المستلم *' : 'Department *'}</label>
                <select
                  value={departmentId}
                  onChange={(e) => {
                    setDepartmentId(e.target.value);
                    setFormDirty(true);
                  }}
                  disabled={userProfile.role === 'department_user' && Boolean(userProfile.department_id)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white disabled:bg-slate-100 text-sm"
                >
                  <option value="">{isAr ? '-- اختر القسم --' : '-- Select Department --'}</option>
                  {activeDepts.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.department_code} · {isAr ? d.name_ar : d.name_en}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{isAr ? 'المخزن *' : 'Warehouse *'}</label>
                <select
                  value={warehouseId}
                  onChange={(e) => {
                    setWarehouseId(e.target.value);
                    setFormDirty(true);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                >
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>{isAr ? w.name_ar : w.name_en}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">{isAr ? 'سبب الطلب *' : 'Reason for Request *'}</label>
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setFormDirty(true);
                  }}
                  placeholder={isAr ? 'احتياج تشغيل أسبوعي / حالة طارئة...' : 'Weekly clinical replenishment / urgent care...'}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">{isAr ? 'ملاحظات إضافية' : 'Notes'}</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => {
                    setNotes(e.target.value);
                    setFormDirty(true);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            </div>

            {/* Attachments */}
            <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/50 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">
                  {isAr ? 'مستندات مرفقة' : 'Supporting Documents'}
                </span>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                  <FileUp className="w-3.5 h-3.5 text-[#0F3D5E]" />
                  <span>{uploading ? (isAr ? 'جاري الرفع...' : 'Uploading...') : isAr ? 'إرفاق ملف' : 'Attach File'}</span>
                  <input type="file" className="hidden" onChange={handleUpload} disabled={uploading} />
                </label>
              </div>
              {attachments.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {attachments.map((att, idx) => (
                    <span
                      key={att.path}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs"
                    >
                      <Paperclip className="w-3 h-3 text-[#1E56A0]" />
                      <span>{att.name}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setAttachments((p) => p.filter((_, i) => i !== idx));
                          setFormDirty(true);
                        }}
                        className="text-red-600 hover:text-red-800"
                        aria-label="Remove attachment"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Items Table */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-slate-800">
                  {isAr ? 'الأصناف المطلوبة' : 'Requested Items'}
                </h4>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setScannerOpen(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <ScanLine className="w-3.5 h-3.5 text-teal-700" />
                    <span>{isAr ? 'مسح باركود' : 'Scan Barcode'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLines((p) => [...p, emptyReqLine()]);
                      setFormDirty(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#0F3D5E] text-xs font-semibold text-[#0F3D5E] hover:bg-[#EFF6FF]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isAr ? 'إضافة صنف' : 'Add Line'}</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-2.5 py-2.5 text-start font-bold">{isAr ? 'الصنف' : 'Item'}</th>
                      <th className="px-2.5 py-2.5 text-end font-bold">{isAr ? 'المتاح' : 'Available'}</th>
                      <th className="px-2.5 py-2.5 text-start font-bold">{isAr ? 'الوحدة' : 'Unit'}</th>
                      <th className="px-2.5 py-2.5 text-end font-bold">{isAr ? 'الكمية المطلوبة' : 'Requested Qty'}</th>
                      <th className="px-2.5 py-2.5 text-start font-bold">{isAr ? 'ملاحظة' : 'Line Note'}</th>
                      <th className="px-2.5 py-2.5"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {lines.map((row, idx) => {
                      const item = itemsMap.get(row.item_id);
                      const avail = row.item_id ? availByItem.get(`${warehouseId}:${row.item_id}`) ?? 0 : 0;
                      const unitOptions = item
                        ? [
                            item.unit_of_measure,
                            ...(item.item_units ?? [])
                              .map((u) => u.unit_name)
                              .filter((n) => n !== item.unit_of_measure),
                          ]
                        : [];
                      return (
                        <tr key={idx}>
                          <td className="p-2 min-w-[220px]">
                            <select
                              value={row.item_id}
                              onChange={(e) => handleItemChange(idx, e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                            >
                              <option value="">{isAr ? '-- اختر صنفاً --' : '-- Select Item --'}</option>
                              {activeItems.map((it) => (
                                <option key={it.id} value={it.id}>
                                  {it.item_code} · {isAr ? it.name_ar : it.name_en}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-2 text-end font-mono-tabular font-semibold text-slate-700">
                            {avail}
                          </td>
                          <td className="p-2 min-w-[110px]">
                            <select
                              value={row.unit}
                              onChange={(e) => handleUnitChange(idx, e.target.value)}
                              disabled={!item}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                            >
                              {unitOptions.map((u) => (
                                <option key={u} value={u}>{u}</option>
                              ))}
                            </select>
                          </td>
                          <td className="p-2 w-28">
                            <input
                              type="number"
                              min="0.001"
                              step="any"
                              value={row.requested_quantity}
                              onChange={(e) => {
                                setFormDirty(true);
                                setLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, requested_quantity: Number(e.target.value) } : r
                                  )
                                );
                              }}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-end font-mono-tabular"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              value={row.notes}
                              onChange={(e) => {
                                setFormDirty(true);
                                setLines((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, notes: e.target.value } : r))
                                );
                              }}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                            />
                          </td>
                          <td className="p-2 text-end">
                            {lines.length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setLines((p) => p.filter((_, i) => i !== idx));
                                  setFormDirty(true);
                                }}
                                className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg"
                                aria-label="Remove line"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={requestCloseForm}
                className="px-4 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {t.cancel}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => saveRequest('draft')}
                className="px-4 py-2 min-h-[40px] rounded-lg border border-[#0F3D5E] text-xs font-semibold text-[#0F3D5E] hover:bg-[#EFF6FF]"
              >
                {isAr ? 'حفظ كمسودة' : 'Save as Draft'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => saveRequest('open')}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46]"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{isAr ? 'حفظ وتجهيز للصرف المباشر' : 'Save & Open for Direct Issue'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unified Detail Modal */}
      {detailReq && (
        <DocumentDetailModal
          open={Boolean(detailReq)}
          lang={lang}
          title={isAr ? 'مستند طلب صرف مخزني' : 'Hospital Issue Request Voucher'}
          documentNumber={detailReq.request_number}
          statusDomain="issue_request"
          status={detailReq.status}
          timeline={detailTimeline}
          rejectionReason={detailReq.rejection_reason}
          notes={detailReq.notes}
          attachments={detailReq.attachments}
          onClose={() => setDetailReq(null)}
          onPrint={
            canPrintOfficialDocument({
              role: userProfile.role,
              docType: 'issue_request',
              status: detailReq.status,
            }).allowed
              ? () => setPrintRequest(detailReq)
              : undefined
          }
          metadata={[
            { label: isAr ? 'تاريخ الطلب' : 'Request Date', value: detailReq.request_date, mono: true },
            {
              label: isAr ? 'القسم' : 'Department',
              value: detailReq.departments
                ? isAr
                  ? detailReq.departments.name_ar
                  : detailReq.departments.name_en
                : '-',
            },
            {
              label: isAr ? 'مقدم الطلب' : 'Requested By',
              value: detailReq.requester
                ? isAr
                  ? detailReq.requester.full_name_ar || detailReq.requester.email
                  : detailReq.requester.full_name_en || detailReq.requester.email
                : '-',
            },
            { label: isAr ? 'سبب الطلب' : 'Reason', value: detailReq.reason || '-' },
          ]}
          footerActions={
            <>
              {canModifyRequest(detailReq) && (
                <button
                  type="button"
                  onClick={() => {
                    const target = detailReq;
                    setDetailReq(null);
                    openEdit(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{isAr ? 'تعديل الطلب' : 'Edit Request'}</span>
                </button>
              )}

              {canCancelRequest(detailReq) && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => setConfirmCancelReq(detailReq)}
                  className="px-3.5 py-2 min-h-[40px] rounded-lg border border-amber-300 bg-white text-xs font-semibold text-amber-800 hover:bg-amber-50"
                >
                  {isAr ? 'إلغاء الطلب' : 'Cancel Request'}
                </button>
              )}

              {canIssue &&
                (detailReq.status === 'open' ||
                  detailReq.status === 'approved' ||
                  detailReq.status === 'partially_issued') && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailReq;
                      setDetailReq(null);
                      onIssueFromRequest(target);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46]"
                  >
                    <ArrowUpRight className="w-4 h-4" />
                    <span>{isAr ? 'تنفيذ صرف مباشر من الطلب' : 'Issue Stock Now'}</span>
                  </button>
                )}
            </>
          }
        >
          <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-200 text-xs text-teal-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
            <span>
              {isAr
                ? 'صرف مباشر: لا يتطلب طلب الصرف موافقة أو اعتماد مسبق؛ يتحقق النظام من الرصيد المتاح عند ترحيل إذن الصرف.'
                : 'Direct Issuing: Issue requests do not require an approval gate; stock availability is verified directly upon posting.'}
            </span>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 text-start font-bold">{isAr ? 'الكود' : 'Code'}</th>
                  <th className="px-3 py-2.5 text-start font-bold">{isAr ? 'الصنف' : 'Item'}</th>
                  <th className="px-3 py-2.5 text-start font-bold">{isAr ? 'الوحدة' : 'Unit'}</th>
                  <th className="px-3 py-2.5 text-end font-bold">{isAr ? 'المطلوب' : 'Requested'}</th>
                  <th className="px-3 py-2.5 text-end font-bold">{isAr ? 'المنصرف' : 'Issued'}</th>
                  <th className="px-3 py-2.5 text-end font-bold">{isAr ? 'المتبقي' : 'Remaining'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(detailReq.issue_request_items ?? []).map((li) => {
                  const it = li.items || itemsMap.get(li.item_id);
                  const targetQty =
                    Number(li.approved_quantity) > 0
                      ? Number(li.approved_quantity)
                      : Number(li.requested_quantity);
                  const remaining = Math.max(0, Number((targetQty - Number(li.issued_quantity)).toFixed(3)));
                  return (
                    <tr key={li.id || li.item_id}>
                      <td className="px-3 py-2.5 font-mono-tabular font-semibold">{it?.item_code || '-'}</td>
                      <td className="px-3 py-2.5 font-medium text-slate-900">{it ? (isAr ? it.name_ar : it.name_en) : '-'}</td>
                      <td className="px-3 py-2.5">{li.unit}</td>
                      <td className="px-3 py-2.5 text-end font-mono-tabular">{li.requested_quantity}</td>
                      <td className="px-3 py-2.5 text-end font-mono-tabular text-teal-700 font-semibold">
                        {li.issued_quantity}
                      </td>
                      <td className="px-3 py-2.5 text-end font-mono-tabular font-bold">
                        {detailReq.status === 'open' ||
                        detailReq.status === 'approved' ||
                        detailReq.status === 'partially_issued' ||
                        detailReq.status === 'fully_issued'
                          ? remaining
                          : '-'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {detailReservations.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-800">
                {isAr ? 'سجل حجوزات التشغيلات المرتبطة (تاريخي)' : 'Linked Legacy Batch Reservations'}
              </h4>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-start font-bold">{isAr ? 'الصنف' : 'Item'}</th>
                      <th className="px-3 py-2 text-start font-bold">{isAr ? 'التشغيلة' : 'Batch'}</th>
                      <th className="px-3 py-2 text-start font-bold">{isAr ? 'الصلاحية' : 'Expiry'}</th>
                      <th className="px-3 py-2 text-end font-bold">{isAr ? 'المحجوز' : 'Reserved'}</th>
                      <th className="px-3 py-2 text-end font-bold">{isAr ? 'المنصرف' : 'Issued'}</th>
                      <th className="px-3 py-2 text-end font-bold">{isAr ? 'المفكوك' : 'Released'}</th>
                      <th className="px-3 py-2 text-start font-bold">{t.status}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {detailReservations.map((res) => (
                      <tr key={res.id}>
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {res.items ? `${res.items.item_code} · ${isAr ? res.items.name_ar : res.items.name_en}` : '-'}
                        </td>
                        <td className="px-3 py-2 font-mono-tabular">{res.inventory_batches?.batch_number || '-'}</td>
                        <td className="px-3 py-2 font-mono-tabular">{res.inventory_batches?.expiry_date || '-'}</td>
                        <td className="px-3 py-2 text-end font-mono-tabular font-semibold">{res.reserved_quantity}</td>
                        <td className="px-3 py-2 text-end font-mono-tabular">{res.issued_quantity}</td>
                        <td className="px-3 py-2 text-end font-mono-tabular">{res.released_quantity}</td>
                        <td className="px-3 py-2 font-semibold text-[#0F3D5E]">{res.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </DocumentDetailModal>
      )}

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
        open={Boolean(confirmCancelReq)}
        lang={lang}
        busy={actionBusy}
        variant="warning"
        requireReason
        title={isAr ? 'إلغاء طلب الصرف' : 'Cancel Issue Request'}
        message={
          confirmCancelReq
            ? isAr
              ? `سيتم إلغاء طلب الصرف ${confirmCancelReq.request_number} وإغلاق حالة الصرف الخاصة به.`
              : `Cancel issue request ${confirmCancelReq.request_number}?`
            : ''
        }
        confirmLabel={isAr ? 'تأكيد الإلغاء' : 'Confirm Cancel'}
        onCancel={() => setConfirmCancelReq(null)}
        onConfirm={executeCancelRequest}
      />

      {scannerOpen && (
        <BarcodeScannerModal
          lang={lang}
          onDetected={handleBarcodeDetected}
          onClose={() => setScannerOpen(false)}
        />
      )}

      {printRequest && (
        <UnifiedOfficialDocumentModal
          userProfile={userProfile}
          hospitalLogoDataUrl={hospitalLogoDataUrl}
          onNotify={onNotify}
          onClose={() => setPrintRequest(null)}
          document={{ kind: 'issue_request', data: printRequest, itemsMap }}
        />
      )}
    </div>
  );
}
