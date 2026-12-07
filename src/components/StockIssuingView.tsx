import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  CheckCircle2,
  Eye,
  Pencil,
  Plus,
  Printer,
  ScanLine,
  Trash2,
  X,
} from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  Department,
  InventoryBalance,
  InventoryBatch,
  IssueRequest,
  Item,
  StockIssue,
  StockIssueItem,
  StockIssueStatus,
  StockMovement,
  UserProfile,
  Warehouse,
} from '../types/erp';
import { STOCK_ISSUE_STATUS_LABELS, UI_TEXT, type Language } from '../lib/i18n';
import { hasPermission } from '../lib/permissions';
import { canPrintOfficialDocument } from '../lib/printDocumentLogic';
import { getExpiryStatus, sortBatchesFEFO } from '../lib/inventoryRules';
import { validateDirectIssueLines, type NavigationIntent } from '../lib/erpUiLogic';
import { extractSupabaseErrorDetails, formatSupabaseError } from '../lib/supabaseError';
import { BarcodeScannerModal } from './BarcodeTools';
import { SignaturePad } from './SignaturePad';
import { StockIssueVoucherModal } from './print/StockIssueVoucherTemplate';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { StatusBadge } from './ui/StatusBadge';
import { DocumentDetailModal } from './ui/DocumentDetailModal';
import type { TimelineStep } from './ui/DocumentTimeline';
import { ConfirmDialog } from './ui/ConfirmDialog';

interface StockIssuingViewProps {
  lang: Language;
  supabase: SupabaseClient;
  userProfile: UserProfile;
  warehouses: Warehouse[];
  departments: Department[];
  items: Item[];
  balances: InventoryBalance[];
  batches: InventoryBatch[];
  issueRequests: IssueRequest[];
  stockIssues: StockIssue[];
  movements: StockMovement[];
  users: UserProfile[];
  hospitalLogoDataUrl?: string | null;
  navigationIntent?: NavigationIntent | null;
  preselectedRequest: IssueRequest | null;
  onClearPreselectedRequest: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
}

function emptyIssueLine(): StockIssueItem {
  return {
    item_id: '',
    request_item_id: null,
    batch_id: null,
    storage_location_id: null,
    unit: '',
    conversion_factor: 1,
    requested_quantity: 0,
    approved_quantity: 0,
    issued_quantity: 1,
    batch_number: '',
    expiry_date: null,
  };
}

export function StockIssuingView({
  lang,
  supabase,
  userProfile,
  warehouses,
  departments,
  items,
  balances,
  batches,
  issueRequests,
  stockIssues,
  movements,
  users,
  hospitalLogoDataUrl,
  navigationIntent,
  preselectedRequest,
  onClearPreselectedRequest,
  onRefresh,
  onNotify,
}: StockIssuingViewProps) {
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];
  const canIssue = hasPermission(userProfile.role, 'issue_stock');

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'request_based' | 'direct'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | StockIssueStatus>('all');

  const [formOpen, setFormOpen] = useState(false);
  const [editingIssue, setEditingIssue] = useState<StockIssue | null>(null);
  const [formDirty, setFormDirty] = useState(false);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const [issueMode, setIssueMode] = useState<'request_based' | 'direct'>('direct');
  const [selectedRequestId, setSelectedRequestId] = useState('');
  const [issueDate, setIssueDate] = useState(new Date().toISOString().slice(0, 10));
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? '');
  const [departmentId, setDepartmentId] = useState('');
  const [deliveredByName, setDeliveredByName] = useState(
    userProfile.full_name_ar || userProfile.full_name_en || userProfile.email
  );
  const [recipientName, setRecipientName] = useState('');
  const [recipientEmployeeId, setRecipientEmployeeId] = useState('');
  const [purpose, setPurpose] = useState('');
  const [recipientSignature, setRecipientSignature] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<StockIssueItem[]>([emptyIssueLine()]);
  const [saving, setSaving] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  const [detailIssue, setDetailIssue] = useState<StockIssue | null>(null);
  const [printVoucherIssue, setPrintVoucherIssue] = useState<StockIssue | null>(null);
  const [extraMovements, setExtraMovements] = useState<StockMovement[]>([]);
  const [postingId, setPostingId] = useState<string | null>(null);
  const [confirmPostIssue, setConfirmPostIssue] = useState<StockIssue | null>(null);
  const [confirmCancelDraft, setConfirmCancelDraft] = useState<StockIssue | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const itemsMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const usersMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const requestsMap = useMemo(() => new Map(issueRequests.map((r) => [r.id, r])), [issueRequests]);
  const activeDepts = useMemo(() => departments.filter((d) => d.status === 'active'), [departments]);
  const activeItems = useMemo(() => items.filter((i) => i.status === 'active'), [items]);

  useEffect(() => {
    if (!navigationIntent || navigationIntent.section !== 'direct_issue') return;
    if (navigationIntent.entityType === 'stock_issue' && navigationIntent.entityId) {
      const target = stockIssues.find((s) => s.id === navigationIntent.entityId);
      if (target) setDetailIssue(target);
    }
  }, [navigationIntent, stockIssues]);

  const combinedMovements = useMemo(() => {
    if (extraMovements.length === 0) return movements;
    const map = new Map(movements.map((m) => [m.id, m]));
    for (const m of extraMovements) map.set(m.id, m);
    return Array.from(map.values());
  }, [movements, extraMovements]);

  const openOfficialVoucher = async (iss: StockIssue) => {
    if (iss.status === 'posted' || iss.status === 'partially_issued') {
      const hasLoadedMoves = combinedMovements.some((m) => m.reference_id === iss.id);
      if (!hasLoadedMoves) {
        const { data } = await supabase
          .from('stock_movements')
          .select('*, items(*), storage_locations(*), departments(*)')
          .eq('reference_id', iss.id)
          .order('created_at', { ascending: true });
        if (data && data.length > 0) {
          setExtraMovements(data as StockMovement[]);
        }
      }
    }
    setPrintVoucherIssue(iss);
  };

  const issuableRequests = useMemo(
    () =>
      issueRequests.filter(
        (r) => r.status === 'open' || r.status === 'approved' || r.status === 'partially_issued'
      ),
    [issueRequests]
  );

  const availByWhItem = useMemo(() => {
    const m = new Map<string, { available: number; reserved: number }>();
    for (const b of balances) {
      m.set(`${b.warehouse_id}:${b.item_id}`, {
        available: Number(b.available_quantity),
        reserved: Number(b.reserved_quantity),
      });
    }
    return m;
  }, [balances]);

  const applyRequestToForm = (req: IssueRequest) => {
    setIssueMode('request_based');
    setSelectedRequestId(req.id);
    setWarehouseId(req.warehouse_id);
    setDepartmentId(req.department_id);
    setReferenceNumber(req.request_number);
    setPurpose(req.reason || '');
    setNotes('');

    const remainingLines: StockIssueItem[] = (req.issue_request_items ?? [])
      .map((li) => {
        const targetQty =
          Number(li.approved_quantity) > 0
            ? Number(li.approved_quantity)
            : Number(li.requested_quantity);
        const remaining = Number((targetQty - Number(li.issued_quantity)).toFixed(3));
        return {
          request_item_id: li.id ?? null,
          item_id: li.item_id,
          batch_id: null,
          storage_location_id: null,
          unit: li.unit,
          conversion_factor: Number(li.conversion_factor) || 1,
          requested_quantity: Number(li.requested_quantity),
          approved_quantity: targetQty,
          issued_quantity: remaining > 0 ? remaining : 0,
          batch_number: '',
          expiry_date: null,
        };
      })
      .filter((l) => l.issued_quantity > 0);

    setLines(remainingLines.length > 0 ? remainingLines : [emptyIssueLine()]);
  };

  useEffect(() => {
    if (preselectedRequest && canIssue) {
      setEditingIssue(null);
      setIssueDate(new Date().toISOString().slice(0, 10));
      setDeliveredByName(userProfile.full_name_ar || userProfile.full_name_en || userProfile.email);
      setRecipientName('');
      setRecipientEmployeeId('');
      setPurpose(preselectedRequest.reason || '');
      setRecipientSignature('');
      applyRequestToForm(preselectedRequest);
      setFormDirty(true);
      setFormOpen(true);
      onClearPreselectedRequest();
    }
  }, [preselectedRequest]);

  const openCreateModal = (mode: 'request_based' | 'direct') => {
    setEditingIssue(null);
    setIssueMode(mode);
    setIssueDate(new Date().toISOString().slice(0, 10));
    setWarehouseId(warehouses[0]?.id ?? '');
    setDepartmentId(activeDepts[0]?.id ?? '');
    setDeliveredByName(userProfile.full_name_ar || userProfile.full_name_en || userProfile.email);
    setRecipientName('');
    setRecipientEmployeeId('');
    setPurpose('');
    setRecipientSignature('');
    setReferenceNumber('');
    setNotes('');
    if (mode === 'request_based' && issuableRequests.length > 0) {
      applyRequestToForm(issuableRequests[0]);
    } else {
      setSelectedRequestId('');
      setLines([emptyIssueLine()]);
    }
    setFormDirty(false);
    setFormOpen(true);
  };

  const openEditDraftModal = (iss: StockIssue) => {
    if (iss.status !== 'draft') return;
    setEditingIssue(iss);
    setIssueMode(iss.issue_type);
    setSelectedRequestId(iss.issue_request_id || '');
    setIssueDate(iss.issue_date);
    setWarehouseId(iss.warehouse_id);
    setDepartmentId(iss.department_id);
    setDeliveredByName(
      iss.delivered_by_name || userProfile.full_name_ar || userProfile.full_name_en || userProfile.email
    );
    setRecipientName(iss.recipient_name || '');
    setRecipientEmployeeId(iss.recipient_employee_id || '');
    setPurpose(iss.purpose || '');
    setRecipientSignature(iss.recipient_signature || '');
    setReferenceNumber(iss.reference_number || '');
    setNotes(iss.notes || '');
    const existingLines = (iss.stock_issue_items ?? []).map((li) => ({
      ...li,
      request_item_id: li.request_item_id ?? null,
      batch_id: li.batch_id ?? null,
      storage_location_id: li.storage_location_id ?? null,
      conversion_factor: Number(li.conversion_factor) || 1,
      requested_quantity: Number(li.requested_quantity) || 0,
      approved_quantity: Number(li.approved_quantity) || 0,
      issued_quantity: Number(li.issued_quantity) || 0,
      batch_number: li.batch_number || '',
      expiry_date: li.expiry_date ?? null,
    }));
    setLines(existingLines.length > 0 ? existingLines : [emptyIssueLine()]);
    setFormDirty(false);
    setFormOpen(true);
  };

  const requestCloseForm = () => {
    if (formDirty) {
      setDiscardDialogOpen(true);
    } else {
      setFormOpen(false);
      setEditingIssue(null);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stockIssues.filter((iss) => {
      if (typeFilter !== 'all' && iss.issue_type !== typeFilter) return false;
      if (statusFilter !== 'all' && iss.status !== statusFilter) return false;
      if (!q) return true;
      return (
        iss.issue_number.toLowerCase().includes(q) ||
        (iss.recipient_name || '').toLowerCase().includes(q) ||
        (iss.reference_number || '').toLowerCase().includes(q) ||
        (iss.departments?.name_ar || '').toLowerCase().includes(q) ||
        (iss.departments?.name_en || '').toLowerCase().includes(q)
      );
    });
  }, [stockIssues, search, typeFilter, statusFilter]);

  const getNonExpiredBatchesForItem = (itemId: string) => {
    return sortBatchesFEFO(
      batches.filter(
        (b) =>
          b.warehouse_id === warehouseId &&
          b.item_id === itemId &&
          (Number(b.available_quantity) > 0 || (issueMode === 'request_based' && Number(b.reserved_quantity) > 0)) &&
          getExpiryStatus(b.expiry_date) !== 'expired'
      )
    );
  };

  const handleBarcodeDetected = (code: string) => {
    if (issueMode === 'request_based') {
      onNotify('warning', isAr ? 'أصناف الطلب محددة مسبقًا في هذا الوضع' : 'Lines are pre-loaded in Request mode');
      return;
    }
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
      const idx = prev.findIndex((r) => r.item_id === matched.id);
      if (idx >= 0) {
        return prev.map((r, i) => (i === idx ? { ...r, issued_quantity: Number(r.issued_quantity) + 1 } : r));
      }
      const emptyIdx = prev.findIndex((r) => !r.item_id);
      const nextRow: StockIssueItem = {
        ...emptyIssueLine(),
        item_id: matched.id,
        unit: matched.unit_of_measure,
        issued_quantity: 1,
      };
      if (emptyIdx >= 0) return prev.map((r, i) => (i === emptyIdx ? nextRow : r));
      return [...prev, nextRow];
    });
  };

  const saveAndPostIssue = async (postImmediately: boolean) => {
    if (!canIssue) return;
    if (!warehouseId || !departmentId) {
      onNotify('error', isAr ? 'يرجى تحديد المخزن والقسم المستلم' : 'Warehouse and department are required');
      return;
    }
    if (postImmediately && !recipientName.trim()) {
      onNotify('error', isAr ? 'يرجى تسجيل اسم المستلم قبل الترحيل' : 'Recipient name is required to post');
      return;
    }
    if (issueMode === 'request_based' && !selectedRequestId) {
      onNotify('error', isAr ? 'يرجى اختيار طلب الصرف' : 'Select an issue request');
      return;
    }

    const validLines = lines.filter((l) => l.item_id && Number(l.issued_quantity) > 0);
    if (validLines.length === 0) {
      onNotify('error', isAr ? 'أدخل كمية منصرفة موجبة لصنف واحد على الأقل' : 'Enter positive issued quantity for at least one line');
      return;
    }

    if (issueMode === 'request_based') {
      for (const l of validLines) {
        const it = itemsMap.get(l.item_id);
        const req = issuableRequests.find((r) => r.id === selectedRequestId);
        const reqItem = req?.issue_request_items?.find((ri) => ri.id === l.request_item_id);
        if (reqItem) {
          const targetQty =
            Number(reqItem.approved_quantity) > 0
              ? Number(reqItem.approved_quantity)
              : Number(reqItem.requested_quantity);
          const remaining = targetQty - Number(reqItem.issued_quantity);
          if (Number(l.issued_quantity) > remaining + 0.0001) {
            onNotify(
              'error',
              isAr
                ? `الكمية المنصرفة (${l.issued_quantity}) تتجاوز المتبقي (${remaining}) للصنف ${it?.item_code}`
                : `Issued qty (${l.issued_quantity}) exceeds remaining (${remaining}) for ${it?.item_code}`
            );
            return;
          }
        }
      }
    } else if (postImmediately) {
      const check = validateDirectIssueLines({
        warehouseId,
        lines: validLines.map((l) => ({
          item_id: l.item_id,
          batch_id: l.batch_id || null,
          issued_quantity: Number(l.issued_quantity),
          conversion_factor: Number(l.conversion_factor) || 1,
        })),
        balances,
        batches,
      });
      if (!check.valid) {
        onNotify('error', check.errors[0]);
        return;
      }
    }

    setSaving(true);
    try {
      const linePayloads = validLines.map((l) => {
        const batchObj = l.batch_id ? batches.find((b) => b.id === l.batch_id) : null;
        return {
          request_item_id: l.request_item_id || null,
          item_id: l.item_id,
          batch_id: l.batch_id || null,
          unit: l.unit,
          conversion_factor: Number(l.conversion_factor) || 1,
          requested_quantity: Number(l.requested_quantity) || 0,
          approved_quantity: Number(l.approved_quantity) || 0,
          issued_quantity: Number(l.issued_quantity),
          batch_number: batchObj?.batch_number ?? l.batch_number ?? '',
          expiry_date: batchObj?.expiry_date ?? l.expiry_date ?? null,
        };
      });

      const { data, error } = await supabase.rpc('save_and_post_stock_issue', {
        p_issue_id: editingIssue?.id ?? null,
        p_issue_type: issueMode,
        p_issue_date: issueDate,
        p_warehouse_id: warehouseId,
        p_department_id: departmentId,
        p_issue_request_id: issueMode === 'request_based' ? selectedRequestId : null,
        p_delivered_by_name: deliveredByName.trim(),
        p_recipient_name: recipientName.trim(),
        p_recipient_employee_id: recipientEmployeeId.trim(),
        p_recipient_signature: recipientSignature,
        p_reference_number: referenceNumber.trim(),
        p_purpose: purpose.trim(),
        p_notes: notes.trim(),
        p_post_now: postImmediately,
        p_lines: linePayloads,
      });

      if (error) {
        console.error('save_and_post_stock_issue failed:', extractSupabaseErrorDetails(error));
        throw error;
      }

      const savedNum =
        data && typeof data === 'object' && 'issue_number' in data
          ? String((data as { issue_number: string }).issue_number)
          : editingIssue?.issue_number || '';

      onNotify(
        'success',
        postImmediately
          ? isAr
            ? `تم حفظ وترحيل إذن الصرف ${savedNum} وتحديث الأرصدة`
            : `Issue voucher ${savedNum} saved & posted successfully`
          : isAr
          ? `تم حفظ مسودة إذن الصرف ${savedNum}`
          : `Draft issue voucher ${savedNum} saved`
      );

      setFormDirty(false);
      setFormOpen(false);
      setEditingIssue(null);
      await onRefresh();
    } catch (err) {
      console.error('Stock issue save/post failed:', extractSupabaseErrorDetails(err));
      onNotify('error', formatSupabaseError(err, lang));
    } finally {
      setSaving(false);
    }
  };

  const handlePostDraft = async (issue: StockIssue) => {
    setPostingId(issue.id);
    try {
      const { error } = await supabase.rpc('post_stock_issue', { p_issue_id: issue.id });
      if (error) {
        console.error('post_stock_issue failed:', extractSupabaseErrorDetails(error));
        throw error;
      }
      onNotify('success', isAr ? `تم ترحيل إذن الصرف ${issue.issue_number}` : `Issue ${issue.issue_number} posted`);
      setConfirmPostIssue(null);
      setDetailIssue(null);
      await onRefresh();
    } catch (err) {
      console.error('Post draft failed:', extractSupabaseErrorDetails(err));
      onNotify('error', formatSupabaseError(err, lang));
    } finally {
      setPostingId(null);
    }
  };

  const handleCancelDraft = async (issue: StockIssue, reason: string) => {
    setCancellingId(issue.id);
    try {
      const { error } = await supabase.rpc('cancel_stock_issue_draft', {
        p_issue_id: issue.id,
        p_reason: reason.trim(),
      });
      if (error) {
        console.error('cancel_stock_issue_draft failed:', extractSupabaseErrorDetails(error));
        throw error;
      }
      onNotify('success', isAr ? `تم إلغاء المسودة ${issue.issue_number}` : `Draft ${issue.issue_number} cancelled`);
      setConfirmCancelDraft(null);
      setDetailIssue(null);
      await onRefresh();
    } catch (err) {
      console.error('Cancel draft failed:', extractSupabaseErrorDetails(err));
      onNotify('error', formatSupabaseError(err, lang));
    } finally {
      setCancellingId(null);
    }
  };

  const columns: DataTableColumn<StockIssue>[] = [
    {
      key: 'issue_number',
      header: isAr ? 'رقم الإذن' : 'Issue #',
      sortable: true,
      sortValue: (iss) => iss.issue_number,
      exportValue: (iss) => iss.issue_number,
      render: (iss) => <span className="font-mono-tabular font-bold text-[#0F3D5E]">{iss.issue_number}</span>,
    },
    {
      key: 'issue_date',
      header: isAr ? 'التاريخ' : 'Date',
      sortable: true,
      sortValue: (iss) => iss.issue_date,
      exportValue: (iss) => iss.issue_date,
      render: (iss) => <span className="font-mono-tabular text-xs text-slate-600">{iss.issue_date}</span>,
    },
    {
      key: 'issue_type',
      header: isAr ? 'النوع' : 'Type',
      sortable: true,
      sortValue: (iss) => iss.issue_type,
      exportValue: (iss) => (iss.issue_type === 'request_based' ? 'Request-Based' : 'Direct Issue'),
      render: (iss) => (
        <span className="text-xs text-slate-700">
          {iss.issue_type === 'request_based'
            ? isAr
              ? `طلب (${iss.issue_requests?.request_number || iss.reference_number})`
              : `Request (${iss.issue_requests?.request_number || iss.reference_number})`
            : isAr
            ? 'صرف مباشر'
            : 'Direct Issue'}
        </span>
      ),
    },
    {
      key: 'department',
      header: isAr ? 'القسم المستلم' : 'Department',
      sortable: true,
      sortValue: (iss) => (iss.departments ? (isAr ? iss.departments.name_ar : iss.departments.name_en) : ''),
      exportValue: (iss) => (iss.departments ? (isAr ? iss.departments.name_ar : iss.departments.name_en) : ''),
      render: (iss) => (
        <span className="font-semibold text-slate-900">
          {iss.departments ? (isAr ? iss.departments.name_ar : iss.departments.name_en) : '-'}
        </span>
      ),
    },
    {
      key: 'recipient_name',
      header: isAr ? 'المستلم' : 'Recipient',
      sortable: true,
      sortValue: (iss) => iss.recipient_name || '',
      exportValue: (iss) => iss.recipient_name || '',
      render: (iss) => <span className="text-slate-700">{iss.recipient_name || '-'}</span>,
    },
    {
      key: 'lines',
      header: isAr ? 'البنود' : 'Lines',
      align: 'end',
      sortable: true,
      sortValue: (iss) => iss.stock_issue_items?.length ?? 0,
      exportValue: (iss) => iss.stock_issue_items?.length ?? 0,
      render: (iss) => <span className="font-mono-tabular font-semibold">{iss.stock_issue_items?.length ?? 0}</span>,
    },
    {
      key: 'status',
      header: t.status,
      sortable: true,
      sortValue: (iss) => iss.status,
      exportValue: (iss) => STOCK_ISSUE_STATUS_LABELS[iss.status]?.[lang] ?? iss.status,
      render: (iss) => <StatusBadge domain="stock_issue" status={iss.status} lang={lang} />,
    },
    {
      key: 'actions',
      header: t.actions,
      align: 'end',
      render: (iss) => (
        <div className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => setDetailIssue(iss)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{isAr ? 'عرض' : 'View'}</span>
          </button>
          {canPrintOfficialDocument({
            role: userProfile.role,
            docType: 'stock_issue',
            status: iss.status,
          }).allowed && (
            <button
              type="button"
              onClick={() => openOfficialVoucher(iss)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#0F3D5E] text-xs font-semibold hover:bg-[#DBEAFE] whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{isAr ? 'إذن رسمي / PDF' : 'Voucher / PDF'}</span>
            </button>
          )}
          {canIssue && iss.status === 'draft' && (
            <>
              <button
                type="button"
                onClick={() => openEditDraftModal(iss)}
                title={isAr ? 'تعديل المسودة' : 'Edit Draft'}
                aria-label={`Edit ${iss.issue_number}`}
                className="p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={postingId === iss.id}
                onClick={() => setConfirmPostIssue(iss)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{isAr ? 'ترحيل' : 'Post'}</span>
              </button>
            </>
          )}
        </div>
      ),
    },
  ];

  // Live Voucher Summary calculations
  const validFormLines = lines.filter((l) => l.item_id && Number(l.issued_quantity) > 0);
  const totalFormQty = validFormLines.reduce((s, l) => s + (Number(l.issued_quantity) || 0), 0);
  const selectedDept = departments.find((d) => d.id === departmentId);
  const selectedWh = warehouses.find((w) => w.id === warehouseId);

  const hasShortageWarning = useMemo(() => {
    return validFormLines.some((l) => {
      if (issueMode === 'direct') {
        const bal = availByWhItem.get(`${warehouseId}:${l.item_id}`)?.available ?? 0;
        const baseNeed = Number(l.issued_quantity) * (Number(l.conversion_factor) || 1);
        return baseNeed > bal + 0.0001;
      }
      const req = issuableRequests.find((r) => r.id === selectedRequestId);
      const reqItem = req?.issue_request_items?.find((ri) => ri.id === l.request_item_id);
      if (!reqItem) return false;
      const targetQty =
        Number(reqItem.approved_quantity) > 0
          ? Number(reqItem.approved_quantity)
          : Number(reqItem.requested_quantity);
      return Number(l.issued_quantity) > targetQty - Number(reqItem.issued_quantity) + 0.0001;
    });
  }, [validFormLines, issueMode, availByWhItem, warehouseId, issuableRequests, selectedRequestId]);

  const detailTimeline: TimelineStep[] = detailIssue
    ? [
        {
          key: 'draft',
          label: isAr ? 'تحرير إذن الصرف' : 'Voucher Drafted',
          state: 'completed',
          actor: detailIssue.delivered_by_name,
          timestamp: detailIssue.created_at,
        },
        {
          key: 'handover',
          label: isAr ? 'التسليم والتوقيع' : 'Recipient Sign-off',
          state: detailIssue.recipient_name ? 'completed' : 'current',
          actor: detailIssue.recipient_name || undefined,
        },
        {
          key: 'posted',
          label:
            detailIssue.status === 'cancelled'
              ? isAr ? 'ملغي' : 'Cancelled'
              : isAr ? 'ترحيل مباشر وخصم FEFO' : 'Posted Directly (FEFO)',
          state:
            detailIssue.status === 'cancelled'
              ? 'rejected'
              : detailIssue.status === 'posted' || detailIssue.status === 'partially_issued'
              ? 'completed'
              : 'current',
          timestamp: detailIssue.posted_at,
        },
      ]
    : [];

  return (
    <div className="space-y-4">
      <DataTable
        tableId="stock_issues"
        lang={lang}
        rows={filtered}
        columns={columns}
        getRowId={(iss) => iss.id}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={isAr ? 'بحث برقم الإذن أو المستلم أو القسم...' : 'Search issue #, recipient, department...'}
        defaultSortKey="issue_date"
        defaultSortDir="desc"
        exportFileName="aast_stock_issues"
        exportSheetName="StockIssues"
        onRowClick={(iss) => setDetailIssue(iss)}
        emptyTitle={isAr ? 'لا توجد أذونات صرف مسجلة' : 'No stock issue vouchers found'}
        emptyDescription={
          isAr
            ? 'يمكنك تنفيذ صرف مخزني مباشر أو من طلبات الصرف المفتوحة وفق أولوية الصلاحية FEFO مع التحديث الفوري للأرصدة.'
            : 'Execute direct FEFO stock issues or fulfill open department requests with immediate stock ledger deduction.'
        }
        emptyActionLabel={canIssue ? (isAr ? 'صرف مباشر جديد' : 'New Direct Issue') : undefined}
        onEmptyAction={canIssue ? () => openCreateModal('direct') : undefined}
        filterSlot={
          <>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'all' | 'request_based' | 'direct')}
              className="px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 bg-white"
            >
              <option value="all">{isAr ? 'كل أنواع الصرف' : 'All Issue Types'}</option>
              <option value="request_based">{isAr ? 'صرف بناءً على طلب' : 'Request-Based'}</option>
              <option value="direct">{isAr ? 'صرف مباشر' : 'Direct Issue'}</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | StockIssueStatus)}
              className="px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 bg-white"
            >
              <option value="all">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
              <option value="draft">{STOCK_ISSUE_STATUS_LABELS.draft[lang]}</option>
              <option value="posted">{STOCK_ISSUE_STATUS_LABELS.posted[lang]}</option>
              <option value="partially_issued">{STOCK_ISSUE_STATUS_LABELS.partially_issued[lang]}</option>
              <option value="cancelled">{STOCK_ISSUE_STATUS_LABELS.cancelled[lang]}</option>
            </select>
          </>
        }
        toolbarExtraSlot={
          canIssue ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openCreateModal('request_based')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-[#0F3D5E] text-[#0F3D5E] bg-white text-xs font-semibold hover:bg-[#EFF6FF] whitespace-nowrap"
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>{isAr ? `صرف من طلب مفتوح (${issuableRequests.length})` : `Issue from Request (${issuableRequests.length})`}</span>
              </button>
              <button
                type="button"
                onClick={() => openCreateModal('direct')}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46] whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'صرف مباشر جديد' : 'New Direct Issue'}</span>
              </button>
            </div>
          ) : null
        }
      />

      {/* Create / Edit Draft Issue Form Modal with Sticky Voucher Summary */}
      {formOpen && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto no-print">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-6xl w-full flex flex-col max-h-[93vh] my-4 overflow-hidden">
            <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 shrink-0 bg-white">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-base sm:text-lg font-bold text-slate-900">
                  {editingIssue
                    ? `${isAr ? 'تعديل مسودة إذن صرف' : 'Edit Draft Issue'} · ${editingIssue.issue_number}`
                    : issueMode === 'request_based'
                    ? isAr ? 'صرف مخزني بناءً على طلب قسم' : 'Issue Stock From Department Request'
                    : isAr ? 'صرف مخزني مباشر (FEFO)' : 'Direct Warehouse Stock Issue (FEFO)'}
                </h3>
                {!editingIssue && (
                  <div className="inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200">
                    <button
                      type="button"
                      onClick={() => openCreateModal('request_based')}
                      className={`px-3 py-1 text-xs font-semibold rounded-md ${
                        issueMode === 'request_based' ? 'bg-white text-[#0F3D5E] shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      {isAr ? 'من طلب' : 'From Request'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openCreateModal('direct')}
                      className={`px-3 py-1 text-xs font-semibold rounded-md ${
                        issueMode === 'direct' ? 'bg-white text-[#0F3D5E] shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      {isAr ? 'صرف مباشر' : 'Direct'}
                    </button>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={requestCloseForm}
                className="p-2 text-slate-500 hover:bg-slate-100 rounded-lg"
                aria-label={t.close}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-8 space-y-5">
                  {issueMode === 'request_based' && (
                    <div className="p-4 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-xs space-y-1.5">
                      <label className="block font-bold text-[#0F3D5E]">
                        {isAr ? 'اختر طلب الصرف المفتوح *' : 'Select Open Issue Request *'}
                      </label>
                      {issuableRequests.length === 0 ? (
                        <p className="text-amber-800 font-medium">
                          {isAr
                            ? 'لا توجد طلبات صرف مفتوحة أو منصرفة جزئياً حالياً.'
                            : 'No open or partially issued requests available.'}
                        </p>
                      ) : (
                        <select
                          value={selectedRequestId}
                          disabled={Boolean(editingIssue)}
                          onChange={(e) => {
                            const req = issuableRequests.find((r) => r.id === e.target.value);
                            if (req) {
                              applyRequestToForm(req);
                              setFormDirty(true);
                            }
                          }}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm disabled:bg-slate-100"
                        >
                          {issuableRequests.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.request_number} · {r.departments ? (isAr ? r.departments.name_ar : r.departments.name_en) : ''} ({r.request_date})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">{isAr ? 'تاريخ الصرف' : 'Issue Date'}</label>
                      <input
                        type="date"
                        value={issueDate}
                        onChange={(e) => {
                          setIssueDate(e.target.value);
                          setFormDirty(true);
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">{isAr ? 'المخزن' : 'Warehouse'}</label>
                      <select
                        value={warehouseId}
                        disabled={issueMode === 'request_based'}
                        onChange={(e) => {
                          setWarehouseId(e.target.value);
                          setFormDirty(true);
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white disabled:bg-slate-100 text-sm"
                      >
                        {warehouses.map((w) => (
                          <option key={w.id} value={w.id}>{isAr ? w.name_ar : w.name_en}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">{isAr ? 'القسم المستلم *' : 'Department *'}</label>
                      <select
                        value={departmentId}
                        disabled={issueMode === 'request_based'}
                        onChange={(e) => {
                          setDepartmentId(e.target.value);
                          setFormDirty(true);
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white disabled:bg-slate-100 text-sm"
                      >
                        <option value="">{isAr ? '-- اختر القسم --' : '-- Select Department --'}</option>
                        {activeDepts.map((d) => (
                          <option key={d.id} value={d.id}>{isAr ? d.name_ar : d.name_en}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">{isAr ? 'رقم المرجع' : 'Reference #'}</label>
                      <input
                        type="text"
                        value={referenceNumber}
                        onChange={(e) => {
                          setReferenceNumber(e.target.value);
                          setFormDirty(true);
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular text-sm"
                      />
                    </div>
                  </div>

                  {/* Lines */}
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-slate-800">
                        {isAr ? 'تفاصيل الأصناف المنصرفة (تطبيق FEFO ومنع الرصيد السالب والمنتهي)' : 'Issued Lines (FEFO, No Negative / Expired / Quarantined)'}
                      </h4>
                      {issueMode === 'direct' && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setScannerOpen(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <ScanLine className="w-3.5 h-3.5 text-teal-700" />
                            <span>{isAr ? 'مسح باركود' : 'Scan Barcode'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setLines((p) => [...p, emptyIssueLine()]);
                              setFormDirty(true);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0F3D5E] text-xs font-semibold text-[#0F3D5E] hover:bg-[#EFF6FF]"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>{isAr ? 'إضافة صنف' : 'Add Line'}</span>
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="overflow-x-auto border border-slate-200 rounded-xl">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="px-2.5 py-2.5 text-start font-bold">{isAr ? 'الصنف' : 'Item'}</th>
                            <th className="px-2.5 py-2.5 text-end font-bold">{isAr ? 'المتاح / المحجوز' : 'Avail / Res'}</th>
                            {issueMode === 'request_based' && (
                              <th className="px-2.5 py-2.5 text-end font-bold">{isAr ? 'المطلوب' : 'Requested'}</th>
                            )}
                            <th className="px-2.5 py-2.5 text-end font-bold">{isAr ? 'الكمية المنصرفة' : 'Issue Qty'}</th>
                            <th className="px-2.5 py-2.5 text-start font-bold">{isAr ? 'التشغيلة (FEFO)' : 'Batch (FEFO)'}</th>
                            <th className="px-2.5 py-2.5"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {lines.map((row, idx) => {
                            const item = itemsMap.get(row.item_id);
                            const bal = availByWhItem.get(`${warehouseId}:${row.item_id}`) ?? { available: 0, reserved: 0 };
                            const eligibleBatches = row.item_id ? getNonExpiredBatchesForItem(row.item_id) : [];
                            const earliestExp = eligibleBatches[0]?.expiry_date ?? null;

                            return (
                              <tr key={idx}>
                                <td className="p-2.5 min-w-[220px]">
                                  {issueMode === 'request_based' ? (
                                    <span className="font-semibold text-slate-900">
                                      {item ? `${item.item_code} · ${isAr ? item.name_ar : item.name_en}` : '-'} ({row.unit})
                                    </span>
                                  ) : (
                                    <select
                                      value={row.item_id}
                                      onChange={(e) => {
                                        const it = itemsMap.get(e.target.value);
                                        setFormDirty(true);
                                        setLines((p) =>
                                          p.map((r, i) =>
                                            i === idx
                                              ? {
                                                  ...r,
                                                  item_id: e.target.value,
                                                  unit: it?.unit_of_measure ?? '',
                                                  batch_id: null,
                                                }
                                              : r
                                          )
                                        );
                                      }}
                                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                                    >
                                      <option value="">{isAr ? '-- اختر صنفاً --' : '-- Select Item --'}</option>
                                      {activeItems.map((it) => (
                                        <option key={it.id} value={it.id}>
                                          {it.item_code} · {isAr ? it.name_ar : it.name_en} ({it.unit_of_measure})
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                  {earliestExp && (
                                    <p className="text-[11px] text-slate-500 font-mono-tabular mt-1">
                                      {isAr ? 'أقرب صلاحية:' : 'FEFO Exp:'} {earliestExp}
                                    </p>
                                  )}
                                </td>
                                <td className="p-2.5 text-end font-mono-tabular text-slate-700">
                                  {bal.available}
                                  {bal.reserved > 0 ? (
                                    <>
                                      {' / '}
                                      <span className="text-[#0F3D5E] font-bold">{bal.reserved}</span>
                                    </>
                                  ) : null}
                                </td>
                                {issueMode === 'request_based' && (
                                  <td className="p-2.5 text-end font-mono-tabular font-bold">
                                    {row.approved_quantity || row.requested_quantity}
                                  </td>
                                )}
                                <td className="p-2.5 w-28">
                                  <input
                                    type="number"
                                    min="0.001"
                                    step="any"
                                    value={row.issued_quantity}
                                    onChange={(e) => {
                                      setFormDirty(true);
                                      setLines((p) =>
                                        p.map((r, i) => (i === idx ? { ...r, issued_quantity: Number(e.target.value) } : r))
                                      );
                                    }}
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-end font-mono-tabular"
                                  />
                                </td>
                                <td className="p-2.5 min-w-[210px]">
                                  <select
                                    value={row.batch_id || ''}
                                    onChange={(e) => {
                                      const bId = e.target.value || null;
                                      const bObj = batches.find((b) => b.id === bId);
                                      setFormDirty(true);
                                      setLines((p) =>
                                        p.map((r, i) =>
                                          i === idx
                                            ? {
                                                ...r,
                                                batch_id: bId,
                                                batch_number: bObj?.batch_number ?? '',
                                                expiry_date: bObj?.expiry_date ?? null,
                                                storage_location_id: bObj?.storage_location_id ?? null,
                                              }
                                            : r
                                        )
                                      );
                                    }}
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                                  >
                                    <option value="">{isAr ? 'تلقائي حسب FEFO' : 'Auto FEFO'}</option>
                                    {eligibleBatches.map((b) => (
                                      <option key={b.id} value={b.id}>
                                        {b.batch_number || 'NO-BATCH'} · {b.expiry_date || 'No Exp'} (Avail:{b.available_quantity})
                                      </option>
                                    ))}
                                  </select>
                                </td>
                                <td className="p-2.5 text-end">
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

                  {/* Handover & Recipient Signature */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-200 text-xs">
                    <div className="space-y-3">
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          {isAr ? 'اسم الموظف المنفذ للصرف' : 'Delivered By (Warehouse Staff)'}
                        </label>
                        <input
                          type="text"
                          value={deliveredByName}
                          onChange={(e) => {
                            setDeliveredByName(e.target.value);
                            setFormDirty(true);
                          }}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          {isAr ? 'اسم المستلم من القسم *' : 'Recipient Name *'}
                        </label>
                        <input
                          type="text"
                          value={recipientName}
                          onChange={(e) => {
                            setRecipientName(e.target.value);
                            setFormDirty(true);
                          }}
                          placeholder={isAr ? 'الاسم الكامل للمستلم' : 'Full name of receiving staff'}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">
                            {isAr ? 'الرقم الوظيفي للمستلم' : 'Recipient Employee ID'}
                          </label>
                          <input
                            type="text"
                            value={recipientEmployeeId}
                            onChange={(e) => {
                              setRecipientEmployeeId(e.target.value);
                              setFormDirty(true);
                            }}
                            placeholder={isAr ? 'اختياري (EMP-104)' : 'Optional (EMP-104)'}
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular text-sm"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">
                            {isAr ? 'الغرض / سبب الصرف' : 'Purpose / Reason'}
                          </label>
                          <input
                            type="text"
                            value={purpose}
                            onChange={(e) => {
                              setPurpose(e.target.value);
                              setFormDirty(true);
                            }}
                            placeholder={isAr ? 'سبب أو غرض الصرف' : 'Issue purpose'}
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">{isAr ? 'ملاحظات' : 'Notes'}</label>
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

                    <SignaturePad
                      lang={lang}
                      value={recipientSignature}
                      onChange={(sig) => {
                        setRecipientSignature(sig);
                        setFormDirty(true);
                      }}
                    />
                  </div>
                </div>

                {/* Sticky Live Summary */}
                <aside className="lg:col-span-4 lg:sticky lg:top-0 rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
                  <div className="border-b border-slate-200 pb-3">
                    <h5 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      {isAr ? 'ملخص إذن الصرف المباشر' : 'Live Issue Summary'}
                    </h5>
                    <p className="text-sm font-bold text-slate-900 mt-1 truncate">
                      {selectedDept ? (isAr ? selectedDept.name_ar : selectedDept.name_en) : isAr ? 'اختر القسم' : 'Select department'}
                    </p>
                    <p className="text-xs text-slate-500 font-mono-tabular mt-0.5">{issueDate}</p>
                  </div>

                  <dl className="space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <dt className="text-slate-600">{isAr ? 'نوع الصرف' : 'Mode'}</dt>
                      <dd className="font-semibold text-[#0F3D5E]">
                        {issueMode === 'request_based' ? (isAr ? 'بناءً على طلب' : 'Request-Based') : (isAr ? 'صرف مباشر' : 'Direct FEFO')}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-slate-600">{isAr ? 'المخزن' : 'Warehouse'}</dt>
                      <dd className="font-semibold text-slate-900">
                        {selectedWh ? (isAr ? selectedWh.name_ar : selectedWh.name_en) : '-'}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-slate-600">{isAr ? 'الأصناف المدرجة' : 'Item Lines'}</dt>
                      <dd className="font-mono-tabular font-bold text-slate-900">{validFormLines.length}</dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-slate-600">{isAr ? 'إجمالي الكمية المنصرفة' : 'Total Issued Qty'}</dt>
                      <dd className="font-mono-tabular font-bold text-teal-700">{totalFormQty}</dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-slate-600">{isAr ? 'التوقيع الإلكتروني' : 'Signature'}</dt>
                      <dd className="font-semibold">
                        {recipientSignature ? (
                          <span className="text-teal-700">{isAr ? 'تم التوقيع' : 'Captured'}</span>
                        ) : (
                          <span className="text-slate-400">{isAr ? 'اختياري' : 'Optional'}</span>
                        )}
                      </dd>
                    </div>
                  </dl>

                  {hasShortageWarning && (
                    <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        {isAr
                          ? 'توجد كمية منصرفة تتجاوز الرصيد المتاح أو المتبقي في الطلب.'
                          : 'One or more line quantities exceed available stock or remaining request balance.'}
                      </span>
                    </div>
                  )}
                </aside>
              </div>
            </div>

            <div className="px-6 py-4 flex flex-wrap justify-between items-center gap-2 border-t border-slate-200 bg-slate-50 shrink-0">
              <button
                type="button"
                onClick={requestCloseForm}
                className="px-4 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                {t.cancel}
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => saveAndPostIssue(false)}
                  className="px-4 py-2 min-h-[40px] rounded-lg border border-[#0F3D5E] bg-white text-xs font-semibold text-[#0F3D5E] hover:bg-[#EFF6FF]"
                >
                  {isAr ? 'حفظ كمسودة' : 'Save Draft'}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => saveAndPostIssue(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isAr ? 'حفظ وترحيل إذن الصرف للمخزون' : 'Save & Post Stock Issue'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Detail Voucher Modal */}
      {detailIssue && (
        <DocumentDetailModal
          open={Boolean(detailIssue)}
          lang={lang}
          supabase={supabase}
          title={isAr ? 'إذن صرف مخزني رسمي' : 'Stock Issue Voucher'}
          documentNumber={detailIssue.issue_number}
          statusDomain="stock_issue"
          status={detailIssue.status}
          timeline={detailTimeline}
          notes={detailIssue.notes}
          onClose={() => setDetailIssue(null)}
          onPrint={
            canPrintOfficialDocument({
              role: userProfile.role,
              docType: 'stock_issue',
              status: detailIssue.status,
            }).allowed
              ? () => openOfficialVoucher(detailIssue)
              : undefined
          }
          printLabel={isAr ? 'معاينة وطباعة إذن الصرف الرسمي / PDF' : 'Official Voucher / PDF'}
          metadata={[
            { label: isAr ? 'التاريخ' : 'Issue Date', value: detailIssue.issue_date, mono: true },
            {
              label: isAr ? 'النوع' : 'Type',
              value:
                detailIssue.issue_type === 'request_based'
                  ? isAr
                    ? `طلب ${detailIssue.issue_requests?.request_number || detailIssue.reference_number}`
                    : `Request ${detailIssue.issue_requests?.request_number || detailIssue.reference_number}`
                  : isAr
                  ? 'صرف مباشر'
                  : 'Direct Issue',
            },
            {
              label: isAr ? 'القسم المستلم' : 'Department',
              value: detailIssue.departments
                ? isAr
                  ? detailIssue.departments.name_ar
                  : detailIssue.departments.name_en
                : '-',
            },
            { label: isAr ? 'منفذ الصرف' : 'Delivered By', value: detailIssue.delivered_by_name || '-' },
            { label: isAr ? 'المستلم' : 'Recipient', value: detailIssue.recipient_name || '-' },
          ]}
          footerActions={
            canIssue && detailIssue.status === 'draft' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const target = detailIssue;
                    setDetailIssue(null);
                    openEditDraftModal(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{isAr ? 'تعديل المسودة' : 'Edit Draft'}</span>
                </button>
                <button
                  type="button"
                  disabled={cancellingId === detailIssue.id}
                  onClick={() => setConfirmCancelDraft(detailIssue)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-amber-300 bg-white text-xs font-semibold text-amber-800 hover:bg-amber-50"
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>{isAr ? 'إلغاء المسودة' : 'Cancel Draft'}</span>
                </button>
                <button
                  type="button"
                  disabled={postingId === detailIssue.id}
                  onClick={() => setConfirmPostIssue(detailIssue)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isAr ? 'ترحيل إذن الصرف للمخزون' : 'Post Stock Issue'}</span>
                </button>
              </>
            ) : undefined
          }
        >
          {(detailIssue.status === 'posted' || detailIssue.status === 'partially_issued') && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
              {isAr
                ? 'إذن صرف مرحّل ومثبت في دفتر المخزون؛ لا يمكن تعديله أو حذفه مباشرة، ويُستخدم المرتجع أو التسوية/العكس لمعالجة أي فروق.'
                : 'Posted stock issue voucher is immutable in the inventory ledger; use Returns or Reversals for adjustments.'}
            </div>
          )}

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 text-start font-bold">{isAr ? 'الكود' : 'Code'}</th>
                  <th className="px-3 py-2.5 text-start font-bold">{isAr ? 'الصنف' : 'Item'}</th>
                  <th className="px-3 py-2.5 text-start font-bold">{isAr ? 'الوحدة' : 'Unit'}</th>
                  <th className="px-3 py-2.5 text-end font-bold">{isAr ? 'المطلوب' : 'Req'}</th>
                  <th className="px-3 py-2.5 text-end font-bold">{isAr ? 'المنصرف' : 'Issued'}</th>
                  <th className="px-3 py-2.5 text-start font-bold">{isAr ? 'التشغيلة' : 'Batch'}</th>
                  <th className="px-3 py-2.5 text-start font-bold">{isAr ? 'الصلاحية' : 'Expiry'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(detailIssue.stock_issue_items ?? []).map((li) => {
                  const it = li.items || itemsMap.get(li.item_id);
                  return (
                    <tr key={li.id || li.item_id}>
                      <td className="px-3 py-2.5 font-mono-tabular font-semibold">{it?.item_code || '-'}</td>
                      <td className="px-3 py-2.5 font-medium text-slate-900">{it ? (isAr ? it.name_ar : it.name_en) : '-'}</td>
                      <td className="px-3 py-2.5">{li.unit}</td>
                      <td className="px-3 py-2.5 text-end font-mono-tabular">{li.requested_quantity || '-'}</td>
                      <td className="px-3 py-2.5 text-end font-mono-tabular font-bold text-[#0F3D5E]">{li.issued_quantity}</td>
                      <td className="px-3 py-2.5 font-mono-tabular">{li.batch_number || 'FEFO'}</td>
                      <td className="px-3 py-2.5 font-mono-tabular">{li.expiry_date || '-'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50">
              <p className="text-slate-500 mb-1">{isAr ? 'أمين المخزن / منفذ الصرف' : 'Warehouse Issuer'}</p>
              <p className="font-bold text-slate-900">{detailIssue.delivered_by_name || '-'}</p>
              <p className="text-slate-600 mt-2">
                {isAr ? 'المستلم:' : 'Recipient:'} <span className="font-semibold">{detailIssue.recipient_name || '-'}</span>
              </p>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50">
              <p className="text-slate-500 mb-1">{isAr ? 'توقيع المستلم' : 'Recipient Signature'}</p>
              {detailIssue.recipient_signature ? (
                <img
                  src={detailIssue.recipient_signature}
                  alt="Recipient Signature"
                  className="h-16 object-contain border border-slate-200 rounded-lg bg-white px-2"
                />
              ) : (
                <p className="text-slate-400 italic py-4">{isAr ? 'لم يدرج توقيع إلكتروني' : 'No digital signature'}</p>
              )}
            </div>
          </div>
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
          setEditingIssue(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmPostIssue)}
        lang={lang}
        busy={Boolean(confirmPostIssue && postingId === confirmPostIssue.id)}
        title={isAr ? 'ترحيل إذن الصرف إلى المخزون' : 'Post Stock Issue'}
        message={
          confirmPostIssue
            ? isAr
              ? `سيتم ترحيل إذن الصرف ${confirmPostIssue.issue_number} وخصم الكميات تلقائياً وفق نظام FEFO.`
              : `Post stock issue ${confirmPostIssue.issue_number} and deduct inventory batches via FEFO?`
            : ''
        }
        confirmLabel={isAr ? 'تأكيد الترحيل' : 'Confirm Post'}
        onCancel={() => setConfirmPostIssue(null)}
        onConfirm={() => {
          if (confirmPostIssue) return handlePostDraft(confirmPostIssue);
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmCancelDraft)}
        lang={lang}
        busy={Boolean(confirmCancelDraft && cancellingId === confirmCancelDraft.id)}
        variant="warning"
        requireReason
        title={isAr ? 'إلغاء مسودة إذن الصرف' : 'Cancel Draft Issue Voucher'}
        message={
          confirmCancelDraft
            ? isAr
              ? `هل تريد إلغاء مسودة إذن الصرف ${confirmCancelDraft.issue_number}؟`
              : `Cancel draft stock issue voucher ${confirmCancelDraft.issue_number}?`
            : ''
        }
        confirmLabel={isAr ? 'تأكيد الإلغاء' : 'Confirm Cancel'}
        onCancel={() => setConfirmCancelDraft(null)}
        onConfirm={(reasonText) => {
          if (confirmCancelDraft) return handleCancelDraft(confirmCancelDraft, reasonText);
        }}
      />

      {printVoucherIssue && (
        <StockIssueVoucherModal
          supabase={supabase}
          userProfile={userProfile}
          issue={printVoucherIssue}
          issueRequest={
            printVoucherIssue.issue_request_id
              ? requestsMap.get(printVoucherIssue.issue_request_id) ?? printVoucherIssue.issue_requests ?? null
              : null
          }
          itemsMap={itemsMap}
          movements={combinedMovements}
          balances={balances}
          usersMap={usersMap}
          hospitalLogoDataUrl={hospitalLogoDataUrl}
          onNotify={onNotify}
          onClose={() => setPrintVoucherIssue(null)}
        />
      )}

      {scannerOpen && (
        <BarcodeScannerModal
          lang={lang}
          onDetected={handleBarcodeDetected}
          onClose={() => setScannerOpen(false)}
        />
      )}
    </div>
  );
}
