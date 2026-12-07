import { useMemo, useState } from 'react';
import { BarChart3, FileDown, FileSpreadsheet, Printer, Search } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MAIN_CATEGORIES,
  type ApprovalHistoryRecord,
  type Asset,
  type AssetMaintenance,
  type AssetMovement,
  type AuditLog,
  type Department,
  type InventoryBalance,
  type InventoryBatch,
  type InventoryCount,
  type IssueRequest,
  type Item,
  type MainCategory,
  type StockAdjustment,
  type StockIssue,
  type StockMovement,
  type StockReceipt,
  type StockReservation,
  type StockReturn,
  type UserProfile,
} from '../types/erp';
import {
  ADJUSTMENT_STATUS_LABELS,
  ADJUSTMENT_TYPE_LABELS,
  ASSET_STATUS_LABELS,
  CATEGORY_LABELS,
  COUNT_STATUS_LABELS,
  ISSUE_REQUEST_STATUS_LABELS,
  MAINTENANCE_STATUS_LABELS,
  MAINTENANCE_TYPE_LABELS,
  MOVEMENT_TYPE_LABELS,
  RECEIPT_STATUS_LABELS,
  RETURN_STATUS_LABELS,
  STOCK_ISSUE_STATUS_LABELS,
  type Language,
} from '../lib/i18n';
import {
  buildItemCardLedger,
  classifyMaintenanceDue,
  findSlowMovingItems,
  getExpiryStatus,
  sortBatchesFEFO,
} from '../lib/inventoryRules';
import { exportRowsToExcel } from '../lib/excelImport';
import { hasPermission } from '../lib/permissions';
import { exportOfficialPdf, recordPrintAuditEvent } from '../lib/pdfExportService';
import {
  buildReportPdfSpec,
  ReportPrintModal,
  type OfficialReportPrintInput,
} from './print/ReportPrintTemplate';
import { DataTable, type DataTableColumn } from './ui/DataTable';

type ReportGroup = 'inventory' | 'counts' | 'requests' | 'assets' | 'governance';

type ReportId =
  | 'balances'
  | 'item_card'
  | 'receiving'
  | 'issuing'
  | 'dept_consumption'
  | 'returns'
  | 'low_stock'
  | 'expiring'
  | 'expired'
  | 'batches'
  | 'movements'
  | 'slow_moving'
  | 'reserved'
  | 'counts'
  | 'count_variances'
  | 'adjustments'
  | 'requests_all'
  | 'requests_pending'
  | 'requests_rejected'
  | 'assets_all'
  | 'assets_by_dept'
  | 'asset_movements'
  | 'maint_history'
  | 'maint_due'
  | 'maint_parts'
  | 'approvals_history'
  | 'audit_logs'
  | 'reversals'
  | 'quarantine';

interface ReportDef {
  id: ReportId;
  group: ReportGroup;
  ar: string;
  en: string;
}

const REPORT_DEFS: ReportDef[] = [
  { id: 'balances', group: 'inventory', ar: '1. أرصدة المخزون الحالية', en: '1. Stock Balances' },
  { id: 'item_card', group: 'inventory', ar: '2. كارت الصنف التفصيلي', en: '2. Item Card Ledger' },
  { id: 'receiving', group: 'inventory', ar: '3. تقرير الوارد والاستلام', en: '3. Receiving Report' },
  { id: 'issuing', group: 'inventory', ar: '4. تقرير الصرف المنفذ', en: '4. Stock Issuing Report' },
  { id: 'dept_consumption', group: 'inventory', ar: '5. استهلاك الأقسام', en: '5. Dept Consumption' },
  { id: 'returns', group: 'inventory', ar: '6. تقرير المرتجعات', en: '6. Returns Report' },
  { id: 'low_stock', group: 'inventory', ar: '7. تحت الحد الأدنى وإعادة الطلب', en: '7. Low Stock Alerts' },
  { id: 'expiring', group: 'inventory', ar: '8. قريبة انتهاء الصلاحية', en: '8. Expiring Soon' },
  { id: 'expired', group: 'inventory', ar: '9. التشغيلات المنتهية الصلاحية', en: '9. Expired Stock' },
  { id: 'batches', group: 'inventory', ar: '10. تقرير التشغيلات FEFO', en: '10. Batches (FEFO)' },
  { id: 'movements', group: 'inventory', ar: '11. دفتر حركة المخزون', en: '11. Stock Movements' },
  { id: 'slow_moving', group: 'inventory', ar: '12. الأصناف الراكدة / بطيئة الحركة', en: '12. Slow Moving Items' },
  { id: 'reserved', group: 'inventory', ar: '13. الكميات المحجوزة لطلبات', en: '13. Active Reservations' },
  { id: 'counts', group: 'counts', ar: '14. محاضر الجرد الفعلي', en: '14. Physical Counts' },
  { id: 'count_variances', group: 'counts', ar: '15. فروق الجرد (الزيادة/العجز)', en: '15. Count Variances' },
  { id: 'adjustments', group: 'counts', ar: '16. التسويات المخزنية', en: '16. Stock Adjustments' },
  { id: 'requests_all', group: 'requests', ar: '17. جميع طلبات الصرف', en: '17. All Issue Requests' },
  { id: 'requests_pending', group: 'requests', ar: '18. طلبات الصرف المفتوحة والجزئية', en: '18. Open / Partial Requests' },
  { id: 'requests_rejected', group: 'requests', ar: '19. الطلبات الملغاة والمؤرشفة', en: '19. Cancelled / Historical Rejected' },
  { id: 'assets_all', group: 'assets', ar: '20. سجل الأجهزة والأصول', en: '20. Assets Registry' },
  { id: 'assets_by_dept', group: 'assets', ar: '21. العهد حسب الأقسام والمستلمين', en: '21. Custody by Dept' },
  { id: 'asset_movements', group: 'assets', ar: '22. تنقلات عهد الأجهزة', en: '22. Asset Custody Log' },
  { id: 'maint_history', group: 'assets', ar: '23. سجل الصيانة الشامل', en: '23. Maintenance History' },
  { id: 'maint_due', group: 'assets', ar: '24. الصيانة المستحقة والمتأخرة', en: '24. Maintenance Due' },
  { id: 'maint_parts', group: 'assets', ar: '25. قطع الغيار المستهلكة بالصيانة', en: '25. Maint. Spare Parts' },
  { id: 'quarantine', group: 'governance', ar: '26. الحجر المخزني والمرفوضات', en: '26. Quarantined Stock' },
  { id: 'approvals_history', group: 'governance', ar: '27. سجل الاعتمادات الموحد', en: '27. Approval History' },
  { id: 'reversals', group: 'governance', ar: '28. حركات العكس والإلغاء', en: '28. Reversals Log' },
  { id: 'audit_logs', group: 'governance', ar: '29. سجل المراقبة والتدقيق', en: '29. Audit Trail' },
];

const GROUP_LABELS: Record<ReportGroup, { ar: string; en: string }> = {
  inventory: { ar: 'المخزون والحركة', en: 'Inventory & Ledger' },
  counts: { ar: 'الجرد والتسويات', en: 'Counts & Adjustments' },
  requests: { ar: 'طلبات الصرف', en: 'Issue Requests' },
  assets: { ar: 'الأجهزة والصيانة', en: 'Assets & Maint.' },
  governance: { ar: 'الرقابة والاعتمادات', en: 'Governance & Audit' },
};

interface ReportsViewProps {
  lang: Language;
  supabase: SupabaseClient;
  userProfile: UserProfile;
  departments: Department[];
  items: Item[];
  balances: InventoryBalance[];
  batches: InventoryBatch[];
  receipts: StockReceipt[];
  movements: StockMovement[];
  issueRequests: IssueRequest[];
  reservations: StockReservation[];
  stockIssues: StockIssue[];
  stockReturns: StockReturn[];
  inventoryCounts: InventoryCount[];
  stockAdjustments: StockAdjustment[];
  assets: Asset[];
  assetMovements: AssetMovement[];
  assetMaintenances: AssetMaintenance[];
  approvalHistory: ApprovalHistoryRecord[];
  auditLogs: AuditLog[];
  hospitalLogoDataUrl?: string | null;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
}

interface ReportPreviewRow {
  id: string;
  cells: Array<string | number>;
}

export function ReportsView({
  lang,
  supabase,
  userProfile,
  departments,
  items,
  balances,
  batches,
  receipts,
  movements,
  issueRequests,
  reservations,
  stockIssues,
  stockReturns,
  inventoryCounts,
  stockAdjustments,
  assets,
  assetMovements,
  assetMaintenances,
  approvalHistory,
  auditLogs,
  hospitalLogoDataUrl,
  onNotify,
}: ReportsViewProps) {
  const isAr = lang === 'ar';
  const canExport = hasPermission(userProfile.role, 'export_reports');
  const canPrintReport = hasPermission(userProfile.role, 'print_documents');
  const canExportPdf = hasPermission(userProfile.role, 'export_pdf');

  const [activeGroup, setActiveGroup] = useState<ReportGroup>('inventory');
  const [activeReport, setActiveReport] = useState<ReportId>('balances');
  const [selectedItemId, setSelectedItemId] = useState<string>(items[0]?.id ?? '');
  const [deptFilter, setDeptFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MainCategory>('all');
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [expiryDays, setExpiryDays] = useState<number>(90);
  const [printReportModalOpen, setPrintReportModalOpen] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);

  const itemsMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const balanceMap = useMemo(() => {
    const m = new Map<string, { available: number; reserved: number; total: number }>();
    for (const b of balances) {
      const prev = m.get(b.item_id) ?? { available: 0, reserved: 0, total: 0 };
      const av = prev.available + Number(b.available_quantity);
      const res = prev.reserved + Number(b.reserved_quantity);
      m.set(b.item_id, { available: av, reserved: res, total: av + res });
    }
    return m;
  }, [balances]);

  const filterByDate = (isoDate: string | null | undefined) => {
    if (!isoDate) return true;
    const d = isoDate.slice(0, 10);
    if (dateFrom && d < dateFrom) return false;
    if (dateTo && d > dateTo) return false;
    return true;
  };

  const matchSearch = (parts: Array<string | null | undefined>) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return parts.some((p) => (p || '').toLowerCase().includes(q));
  };

  const reportData = useMemo((): {
    headers: string[];
    rows: Array<Array<string | number>>;
    exportObjects: Array<Record<string, string | number>>;
  } => {
    const filterItem = (it?: Item | null) => {
      if (!it) return true;
      if (categoryFilter !== 'all' && it.main_category !== categoryFilter) return false;
      return matchSearch([it.item_code, it.name_ar, it.name_en, it.barcode]);
    };

    switch (activeReport) {
      case 'balances': {
        const list = items.filter((it) => filterItem(it));
        const headers = [
          isAr ? 'الكود' : 'Code',
          isAr ? 'الصنف' : 'Item',
          isAr ? 'التصنيف' : 'Category',
          isAr ? 'المتاح' : 'Available',
          isAr ? 'المحجوز' : 'Reserved',
          isAr ? 'الإجمالي' : 'Total',
          isAr ? 'الوحدة' : 'Unit',
        ];
        const rows = list.map((it) => {
          const b = balanceMap.get(it.id) ?? { available: 0, reserved: 0, total: 0 };
          return [
            it.item_code,
            isAr ? it.name_ar : it.name_en,
            CATEGORY_LABELS[it.main_category]?.[lang] ?? it.main_category,
            b.available,
            b.reserved,
            b.total,
            it.unit_of_measure,
          ];
        });
        return {
          headers,
          rows,
          exportObjects: list.map((it) => {
            const b = balanceMap.get(it.id) ?? { available: 0, reserved: 0, total: 0 };
            return {
              Code: it.item_code,
              Name: isAr ? it.name_ar : it.name_en,
              Category: it.main_category,
              Available: b.available,
              Reserved: b.reserved,
              Total: b.total,
              Unit: it.unit_of_measure,
            };
          }),
        };
      }

      case 'item_card': {
        const ledger = selectedItemId
          ? buildItemCardLedger(
              movements.filter((m) => m.item_id === selectedItemId && filterByDate(m.created_at)),
              0
            )
          : [];
        const headers = [
          isAr ? 'رقم الحركة' : 'Move #',
          isAr ? 'التاريخ' : 'Date',
          isAr ? 'النوع' : 'Type',
          isAr ? 'المرجع' : 'Reference',
          isAr ? 'التشغيلة' : 'Batch',
          isAr ? 'الحركة' : 'Change',
          isAr ? 'الرصيد التراكمي' : 'Running Bal',
        ];
        const rows = ledger.map((m) => [
          m.movement_number,
          m.created_at.slice(0, 10),
          MOVEMENT_TYPE_LABELS[m.movement_type]?.[lang] ?? m.movement_type,
          m.reference_number,
          m.batch_number || '-',
          m.quantity_change > 0 ? `+${m.quantity_change}` : m.quantity_change,
          m.running_balance,
        ]);
        return {
          headers,
          rows,
          exportObjects: ledger.map((m) => ({
            MovementNo: m.movement_number,
            Date: m.created_at.slice(0, 19),
            Type: m.movement_type,
            Reference: m.reference_number,
            Batch: m.batch_number,
            Change: m.quantity_change,
            RunningBalance: m.running_balance,
          })),
        };
      }

      case 'receiving': {
        const list = receipts.filter(
          (r) =>
            filterByDate(r.receipt_date) &&
            matchSearch([r.receipt_number, r.reference_number, r.suppliers?.name])
        );
        const headers = [
          isAr ? 'رقم المستند' : 'Receipt #',
          isAr ? 'التاريخ' : 'Date',
          isAr ? 'المورد' : 'Supplier',
          isAr ? 'المرجع' : 'Ref #',
          isAr ? 'البنود' : 'Lines',
          isAr ? 'الحالة' : 'Status',
        ];
        const rows = list.map((r) => [
          r.receipt_number,
          r.receipt_date,
          r.suppliers?.name || '-',
          r.reference_number || '-',
          r.stock_receipt_items?.length ?? 0,
          RECEIPT_STATUS_LABELS[r.status][lang],
        ]);
        return {
          headers,
          rows,
          exportObjects: list.map((r) => ({
            ReceiptNo: r.receipt_number,
            Date: r.receipt_date,
            Supplier: r.suppliers?.name || '',
            RefNo: r.reference_number,
            Lines: r.stock_receipt_items?.length ?? 0,
            Status: r.status,
          })),
        };
      }

      case 'issuing': {
        const list = stockIssues.filter(
          (s) =>
            filterByDate(s.issue_date) &&
            (deptFilter === 'all' || s.department_id === deptFilter) &&
            matchSearch([s.issue_number, s.recipient_name, s.departments?.name_ar, s.departments?.name_en])
        );
        const headers = [
          isAr ? 'إذن الصرف' : 'Issue #',
          isAr ? 'التاريخ' : 'Date',
          isAr ? 'النوع' : 'Type',
          isAr ? 'القسم' : 'Department',
          isAr ? 'المستلم' : 'Recipient',
          isAr ? 'البنود' : 'Lines',
          isAr ? 'الحالة' : 'Status',
        ];
        const rows = list.map((s) => [
          s.issue_number,
          s.issue_date,
          s.issue_type === 'direct' ? (isAr ? 'مباشر' : 'Direct') : isAr ? 'بطلب' : 'Request',
          s.departments ? (isAr ? s.departments.name_ar : s.departments.name_en) : '-',
          s.recipient_name || '-',
          s.stock_issue_items?.length ?? 0,
          STOCK_ISSUE_STATUS_LABELS[s.status][lang],
        ]);
        return {
          headers,
          rows,
          exportObjects: list.map((s) => ({
            IssueNo: s.issue_number,
            Date: s.issue_date,
            Type: s.issue_type,
            Department: s.departments ? (isAr ? s.departments.name_ar : s.departments.name_en) : '',
            Recipient: s.recipient_name,
            Lines: s.stock_issue_items?.length ?? 0,
            Status: s.status,
          })),
        };
      }

      case 'dept_consumption': {
        const agg = new Map<string, { dept: string; item: Item; qty: number; docs: Set<string> }>();
        for (const iss of stockIssues) {
          if ((iss.status !== 'posted' && iss.status !== 'partially_issued') || !filterByDate(iss.issue_date)) continue;
          if (deptFilter !== 'all' && iss.department_id !== deptFilter) continue;
          const deptName = iss.departments ? (isAr ? iss.departments.name_ar : iss.departments.name_en) : '-';
          for (const li of iss.stock_issue_items ?? []) {
            const it = li.items || itemsMap.get(li.item_id);
            if (!it || !filterItem(it)) continue;
            const key = `${iss.department_id}::${it.id}`;
            const base = Number(li.issued_quantity) * Number(li.conversion_factor || 1);
            const cur = agg.get(key) ?? { dept: deptName, item: it, qty: 0, docs: new Set<string>() };
            cur.qty += base;
            cur.docs.add(iss.issue_number);
            agg.set(key, cur);
          }
        }
        const list = Array.from(agg.values());
        const headers = [
          isAr ? 'القسم' : 'Department',
          isAr ? 'كود الصنف' : 'Item Code',
          isAr ? 'الصنف' : 'Item Name',
          isAr ? 'إجمالي المنصرف (وحدة أساسية)' : 'Total Consumed',
          isAr ? 'الوحدة' : 'Unit',
          isAr ? 'عدد الأذون' : 'Vouchers',
        ];
        const rows = list.map((r) => [
          r.dept,
          r.item.item_code,
          isAr ? r.item.name_ar : r.item.name_en,
          Number(r.qty.toFixed(3)),
          r.item.unit_of_measure,
          r.docs.size,
        ]);
        return {
          headers,
          rows,
          exportObjects: list.map((r) => ({
            Department: r.dept,
            ItemCode: r.item.item_code,
            ItemName: isAr ? r.item.name_ar : r.item.name_en,
            ConsumedQty: Number(r.qty.toFixed(3)),
            Unit: r.item.unit_of_measure,
            VoucherCount: r.docs.size,
          })),
        };
      }

      case 'returns': {
        const list = stockReturns.filter(
          (r) =>
            filterByDate(r.return_date) &&
            (deptFilter === 'all' || r.department_id === deptFilter) &&
            matchSearch([r.return_number, r.return_reason, r.original_issue_number])
        );
        const headers = [
          isAr ? 'رقم المرتجع' : 'Return #',
          isAr ? 'التاريخ' : 'Date',
          isAr ? 'القسم' : 'Department',
          isAr ? 'السبب' : 'Reason',
          isAr ? 'البنود' : 'Lines',
          isAr ? 'قرار الفحص' : 'Inspection',
        ];
        const rows = list.map((r) => [
          r.return_number,
          r.return_date,
          r.departments ? (isAr ? r.departments.name_ar : r.departments.name_en) : '-',
          r.return_reason,
          r.stock_return_items?.length ?? 0,
          RETURN_STATUS_LABELS[r.status][lang],
        ]);
        return {
          headers,
          rows,
          exportObjects: list.map((r) => ({
            ReturnNo: r.return_number,
            Date: r.return_date,
            Department: r.departments ? (isAr ? r.departments.name_ar : r.departments.name_en) : '',
            Reason: r.return_reason,
            Lines: r.stock_return_items?.length ?? 0,
            Status: r.status,
          })),
        };
      }

      case 'low_stock': {
        const list = items
          .filter((it) => it.status === 'active' && filterItem(it))
          .map((it) => ({ item: it, available: balanceMap.get(it.id)?.available ?? 0 }))
          .filter(
            ({ item, available }) =>
              available < Number(item.min_stock_level) ||
              (item.reorder_level > 0 && available <= Number(item.reorder_level))
          );
        const headers = [
          isAr ? 'الكود' : 'Code',
          isAr ? 'الصنف' : 'Item',
          isAr ? 'المتاح' : 'Available',
          isAr ? 'الحد الأدنى' : 'Min Level',
          isAr ? 'حد الطلب' : 'Reorder',
          isAr ? 'الوحدة' : 'Unit',
        ];
        const rows = list.map(({ item, available }) => [
          item.item_code,
          isAr ? item.name_ar : item.name_en,
          available,
          item.min_stock_level,
          item.reorder_level,
          item.unit_of_measure,
        ]);
        return {
          headers,
          rows,
          exportObjects: list.map(({ item, available }) => ({
            Code: item.item_code,
            Name: isAr ? item.name_ar : item.name_en,
            Available: available,
            MinLevel: item.min_stock_level,
            ReorderLevel: item.reorder_level,
            Unit: item.unit_of_measure,
          })),
        };
      }

      case 'expiring':
      case 'expired': {
        const list = sortBatchesFEFO(
          batches.filter((b) => {
            if (Number(b.available_quantity) <= 0 || !b.expiry_date) return false;
            const it = b.items || itemsMap.get(b.item_id);
            if (!filterItem(it)) return false;
            const st = getExpiryStatus(b.expiry_date, new Date(), expiryDays);
            return activeReport === 'expired' ? st === 'expired' : st === 'expiring_soon';
          })
        );
        const headers = [
          isAr ? 'الكود' : 'Code',
          isAr ? 'الصنف' : 'Item',
          isAr ? 'التشغيلة' : 'Batch',
          isAr ? 'الصلاحية' : 'Expiry',
          isAr ? 'المتاح' : 'Available',
          isAr ? 'الحالة' : 'Status',
        ];
        const rows = list.map((b) => {
          const it = b.items || itemsMap.get(b.item_id);
          const st = getExpiryStatus(b.expiry_date, new Date(), expiryDays);
          return [
            it?.item_code || '-',
            it ? (isAr ? it.name_ar : it.name_en) : '-',
            b.batch_number || '-',
            b.expiry_date || '-',
            b.available_quantity,
            st === 'expired' ? (isAr ? 'منتهي' : 'Expired') : isAr ? 'قريب الانتهاء' : 'Expiring Soon',
          ];
        });
        return {
          headers,
          rows,
          exportObjects: rows.map((r) => ({
            Code: r[0],
            Item: r[1],
            Batch: r[2],
            Expiry: r[3],
            Available: r[4],
            Status: r[5],
          })),
        };
      }

      case 'batches': {
        const list = sortBatchesFEFO(
          batches.filter((b) => filterItem(b.items || itemsMap.get(b.item_id)))
        );
        const headers = [
          isAr ? 'الكود' : 'Code',
          isAr ? 'الصنف' : 'Item',
          isAr ? 'التشغيلة' : 'Batch',
          isAr ? 'الصلاحية' : 'Expiry',
          isAr ? 'المتاح' : 'Available',
          isAr ? 'المحجوز' : 'Reserved',
          isAr ? 'الحجر' : 'Quarantined',
        ];
        const rows = list.map((b) => {
          const it = b.items || itemsMap.get(b.item_id);
          return [
            it?.item_code || '-',
            it ? (isAr ? it.name_ar : it.name_en) : '-',
            b.batch_number || '-',
            b.expiry_date || '-',
            b.available_quantity,
            b.reserved_quantity,
            b.quarantined_quantity,
          ];
        });
        return {
          headers,
          rows,
          exportObjects: rows.map((r) => ({
            Code: r[0],
            Item: r[1],
            Batch: r[2],
            Expiry: r[3],
            Available: r[4],
            Reserved: r[5],
            Quarantined: r[6],
          })),
        };
      }

      case 'movements': {
        const list = movements.filter(
          (m) =>
            filterByDate(m.created_at) &&
            filterItem(m.items || itemsMap.get(m.item_id)) &&
            matchSearch([m.movement_number, m.reference_number, m.items?.item_code, m.items?.name_ar, m.items?.name_en])
        );
        const headers = [
          isAr ? 'رقم الحركة' : 'Move #',
          isAr ? 'التاريخ' : 'Date',
          isAr ? 'الصنف' : 'Item',
          isAr ? 'النوع' : 'Type',
          isAr ? 'قبل' : 'Before',
          isAr ? 'التغير' : 'Change',
          isAr ? 'بعد' : 'After',
          isAr ? 'المرجع' : 'Ref',
        ];
        const rows = list.map((m) => {
          const it = m.items || itemsMap.get(m.item_id);
          return [
            m.movement_number,
            m.created_at.slice(0, 10),
            it ? `${it.item_code} · ${isAr ? it.name_ar : it.name_en}` : '-',
            MOVEMENT_TYPE_LABELS[m.movement_type]?.[lang] ?? m.movement_type,
            m.balance_before,
            m.quantity_change > 0 ? `+${m.quantity_change}` : m.quantity_change,
            m.balance_after,
            m.reference_number,
          ];
        });
        return {
          headers,
          rows,
          exportObjects: list.map((m) => ({
            MovementNo: m.movement_number,
            Date: m.created_at.slice(0, 19),
            ItemCode: m.items?.item_code || '',
            Type: m.movement_type,
            Before: m.balance_before,
            Change: m.quantity_change,
            After: m.balance_after,
            Reference: m.reference_number,
          })),
        };
      }

      case 'slow_moving': {
        const slow = findSlowMovingItems({ items, balances, movements, inactiveDays: 60 }).filter((r) =>
          filterItem(r.item)
        );
        const headers = [
          isAr ? 'الكود' : 'Code',
          isAr ? 'الصنف' : 'Item',
          isAr ? 'المتاح الحالي' : 'Available',
          isAr ? 'آخر حركة صرف' : 'Last Issue Movement',
        ];
        const rows = slow.map((r) => [
          r.item.item_code,
          isAr ? r.item.name_ar : r.item.name_en,
          r.available,
          r.lastMovementAt ? r.lastMovementAt.slice(0, 10) : isAr ? 'لا توجد حركات صرف' : 'Never issued',
        ]);
        return {
          headers,
          rows,
          exportObjects: rows.map((r) => ({ Code: r[0], Item: r[1], Available: r[2], LastIssued: r[3] })),
        };
      }

      case 'reserved': {
        const activeRes = reservations.filter(
          (r) =>
            (r.status === 'active' || r.status === 'partially_fulfilled') &&
            filterItem(r.items || itemsMap.get(r.item_id))
        );
        const headers = [
          isAr ? 'الصنف' : 'Item',
          isAr ? 'التشغيلة' : 'Batch',
          isAr ? 'المحجوز' : 'Reserved',
          isAr ? 'المنصرف' : 'Issued',
          isAr ? 'المتبقي محجوز' : 'Remaining',
          isAr ? 'الحالة' : 'Status',
        ];
        const rows = activeRes.map((r) => {
          const it = r.items || itemsMap.get(r.item_id);
          const rem = Number((Number(r.reserved_quantity) - Number(r.issued_quantity) - Number(r.released_quantity)).toFixed(3));
          return [
            it ? `${it.item_code} · ${isAr ? it.name_ar : it.name_en}` : r.item_id,
            r.inventory_batches?.batch_number || '-',
            r.reserved_quantity,
            r.issued_quantity,
            rem,
            r.status,
          ];
        });
        return {
          headers,
          rows,
          exportObjects: rows.map((r) => ({
            Item: r[0],
            Batch: r[1],
            Reserved: r[2],
            Issued: r[3],
            Remaining: r[4],
            Status: r[5],
          })),
        };
      }

      case 'counts': {
        const list = inventoryCounts.filter(
          (c) => filterByDate(c.count_date) && matchSearch([c.count_number, c.notes])
        );
        const headers = [
          isAr ? 'رقم الجرد' : 'Count #',
          isAr ? 'التاريخ' : 'Date',
          isAr ? 'النطاق' : 'Scope',
          isAr ? 'أعمى؟' : 'Blind',
          isAr ? 'البنود' : 'Lines',
          isAr ? 'الحالة' : 'Status',
        ];
        const rows = list.map((c) => [
          c.count_number,
          c.count_date,
          c.scope,
          c.is_blind ? (isAr ? 'نعم' : 'Yes') : isAr ? 'لا' : 'No',
          c.inventory_count_items?.length ?? 0,
          COUNT_STATUS_LABELS[c.status][lang],
        ]);
        return {
          headers,
          rows,
          exportObjects: list.map((c) => ({
            CountNo: c.count_number,
            Date: c.count_date,
            Scope: c.scope,
            Blind: c.is_blind ? 'Yes' : 'No',
            Lines: c.inventory_count_items?.length ?? 0,
            Status: c.status,
          })),
        };
      }

      case 'count_variances': {
        const varRows: Array<{ cnt: InventoryCount; itemCode: string; name: string; book: number; actual: number; diff: number }> = [];
        for (const c of inventoryCounts) {
          if (!filterByDate(c.count_date)) continue;
          if (c.is_blind && (c.status === 'draft' || c.status === 'in_progress')) continue;
          for (const li of c.inventory_count_items ?? []) {
            if (li.actual_quantity === null || li.actual_quantity === undefined) continue;
            const diff = Number((Number(li.actual_quantity) - Number(li.book_quantity)).toFixed(3));
            if (Math.abs(diff) < 0.0001) continue;
            const it = li.items || itemsMap.get(li.item_id);
            if (!filterItem(it)) continue;
            varRows.push({
              cnt: c,
              itemCode: it?.item_code || '-',
              name: it ? (isAr ? it.name_ar : it.name_en) : '-',
              book: Number(li.book_quantity),
              actual: Number(li.actual_quantity),
              diff,
            });
          }
        }
        const headers = [
          isAr ? 'محضر الجرد' : 'Count #',
          isAr ? 'الكود' : 'Code',
          isAr ? 'الصنف' : 'Item',
          isAr ? 'الرصيد الدفتري' : 'Book Qty',
          isAr ? 'الفعلي' : 'Actual Qty',
          isAr ? 'الفرق' : 'Variance',
        ];
        const rows = varRows.map((v) => [
          v.cnt.count_number,
          v.itemCode,
          v.name,
          v.book,
          v.actual,
          v.diff > 0 ? `+${v.diff}` : v.diff,
        ]);
        return {
          headers,
          rows,
          exportObjects: varRows.map((v) => ({
            CountNo: v.cnt.count_number,
            Code: v.itemCode,
            Item: v.name,
            Book: v.book,
            Actual: v.actual,
            Variance: v.diff,
          })),
        };
      }

      case 'adjustments': {
        const list = stockAdjustments.filter(
          (a) =>
            filterByDate(a.adjustment_date) &&
            filterItem(a.items || itemsMap.get(a.item_id)) &&
            matchSearch([a.adjustment_number, a.reason, a.supporting_document])
        );
        const headers = [
          isAr ? 'رقم التسوية' : 'Adj #',
          isAr ? 'التاريخ' : 'Date',
          isAr ? 'الصنف' : 'Item',
          isAr ? 'النوع' : 'Type',
          isAr ? 'التغير' : 'Change',
          isAr ? 'السبب' : 'Reason',
          isAr ? 'الحالة' : 'Status',
        ];
        const rows = list.map((a) => [
          a.adjustment_number,
          a.adjustment_date,
          a.items ? `${a.items.item_code} · ${isAr ? a.items.name_ar : a.items.name_en}` : a.item_id,
          ADJUSTMENT_TYPE_LABELS[a.adjustment_type][lang],
          Number(a.quantity_change) > 0 ? `+${a.quantity_change}` : a.quantity_change,
          a.reason,
          ADJUSTMENT_STATUS_LABELS[a.status][lang],
        ]);
        return {
          headers,
          rows,
          exportObjects: list.map((a) => ({
            AdjNo: a.adjustment_number,
            Date: a.adjustment_date,
            ItemCode: a.items?.item_code || '',
            Type: a.adjustment_type,
            Change: a.quantity_change,
            Reason: a.reason,
            Status: a.status,
          })),
        };
      }

      case 'requests_all':
      case 'requests_pending':
      case 'requests_rejected': {
        const list = issueRequests.filter((r) => {
          if (!filterByDate(r.request_date)) return false;
          if (deptFilter !== 'all' && r.department_id !== deptFilter) return false;
          if (!matchSearch([r.request_number, r.reason, r.departments?.name_ar, r.departments?.name_en])) return false;
          if (activeReport === 'requests_pending') {
            return r.status === 'open' || r.status === 'approved' || r.status === 'partially_issued';
          }
          if (activeReport === 'requests_rejected') {
            return r.status === 'cancelled' || r.status === 'rejected';
          }
          return true;
        });
        const headers = [
          isAr ? 'رقم الطلب' : 'Request #',
          isAr ? 'التاريخ' : 'Date',
          isAr ? 'القسم' : 'Department',
          isAr ? 'السبب' : 'Reason',
          isAr ? 'البنود' : 'Lines',
          isAr ? 'الحالة' : 'Status',
        ];
        const rows = list.map((r) => [
          r.request_number,
          r.request_date,
          r.departments ? (isAr ? r.departments.name_ar : r.departments.name_en) : '-',
          r.reason || '-',
          r.issue_request_items?.length ?? 0,
          ISSUE_REQUEST_STATUS_LABELS[r.status][lang],
        ]);
        return {
          headers,
          rows,
          exportObjects: list.map((r) => ({
            RequestNo: r.request_number,
            Date: r.request_date,
            Department: r.departments ? (isAr ? r.departments.name_ar : r.departments.name_en) : '',
            Reason: r.reason,
            Lines: r.issue_request_items?.length ?? 0,
            Status: r.status,
          })),
        };
      }

      case 'assets_all':
      case 'assets_by_dept': {
        const list = assets.filter(
          (a) =>
            (deptFilter === 'all' || a.department_id === deptFilter) &&
            (activeReport !== 'assets_by_dept' || Boolean(a.department_id)) &&
            matchSearch([a.asset_code, a.name_ar, a.name_en, a.serial_number, a.custodian_name])
        );
        const headers = [
          isAr ? 'كود الأصل' : 'Asset Code',
          isAr ? 'الاسم' : 'Asset Name',
          isAr ? 'السيريال' : 'Serial #',
          isAr ? 'القسم' : 'Department',
          isAr ? 'أمين العهدة' : 'Custodian',
          isAr ? 'الحالة' : 'Status',
        ];
        const rows = list.map((a) => [
          a.asset_code,
          isAr ? a.name_ar : a.name_en,
          a.serial_number || '-',
          a.departments ? (isAr ? a.departments.name_ar : a.departments.name_en) : isAr ? 'المخزن' : 'In Stock',
          a.custodian_name || '-',
          ASSET_STATUS_LABELS[a.status][lang],
        ]);
        return {
          headers,
          rows,
          exportObjects: list.map((a) => ({
            AssetCode: a.asset_code,
            Name: isAr ? a.name_ar : a.name_en,
            Serial: a.serial_number,
            Department: a.departments ? (isAr ? a.departments.name_ar : a.departments.name_en) : 'In Stock',
            Custodian: a.custodian_name,
            Status: a.status,
          })),
        };
      }

      case 'asset_movements': {
        const list = assetMovements.filter(
          (m) =>
            filterByDate(m.created_at) &&
            matchSearch([m.movement_number, m.from_custodian, m.to_custodian, m.assets?.asset_code])
        );
        const headers = [
          isAr ? 'رقم الحركة' : 'Move #',
          isAr ? 'التاريخ' : 'Date',
          isAr ? 'الأصل' : 'Asset',
          isAr ? 'النوع' : 'Type',
          isAr ? 'من' : 'From',
          isAr ? 'إلى' : 'To',
        ];
        const rows = list.map((m) => [
          m.movement_number,
          m.created_at.slice(0, 10),
          m.assets ? `${m.assets.asset_code} · ${isAr ? m.assets.name_ar : m.assets.name_en}` : m.asset_id,
          m.movement_type,
          m.from_custodian || m.from_location || '-',
          m.to_custodian || m.to_location || '-',
        ]);
        return {
          headers,
          rows,
          exportObjects: rows.map((r) => ({ MoveNo: r[0], Date: r[1], Asset: r[2], Type: r[3], From: r[4], To: r[5] })),
        };
      }

      case 'maint_history': {
        const list = assetMaintenances.filter(
          (m) =>
            filterByDate(m.request_date) &&
            matchSearch([m.maintenance_number, m.assigned_technician, m.problem_description, m.assets?.asset_code])
        );
        const headers = [
          isAr ? 'رقم الصيانة' : 'Maint #',
          isAr ? 'التاريخ' : 'Date',
          isAr ? 'الجهاز' : 'Asset',
          isAr ? 'النوع' : 'Type',
          isAr ? 'الفني' : 'Technician',
          isAr ? 'الحالة' : 'Status',
        ];
        const rows = list.map((m) => [
          m.maintenance_number,
          m.request_date,
          m.assets ? `${m.assets.asset_code} · ${isAr ? m.assets.name_ar : m.assets.name_en}` : m.asset_id,
          MAINTENANCE_TYPE_LABELS[m.maintenance_type][lang],
          m.assigned_technician || '-',
          MAINTENANCE_STATUS_LABELS[m.status][lang],
        ]);
        return {
          headers,
          rows,
          exportObjects: list.map((m) => ({
            MaintNo: m.maintenance_number,
            Date: m.request_date,
            Asset: m.assets?.asset_code || '',
            Type: m.maintenance_type,
            Technician: m.assigned_technician,
            Status: m.status,
          })),
        };
      }

      case 'maint_due': {
        const alerts = classifyMaintenanceDue(assets, new Date(), 60);
        const headers = [
          isAr ? 'كود الجهاز' : 'Asset Code',
          isAr ? 'الاسم' : 'Asset Name',
          isAr ? 'القسم' : 'Department',
          isAr ? 'موعد الصيانة' : 'Due Date',
          isAr ? 'الحالة' : 'Urgency',
        ];
        const rows = alerts.map(({ asset, status, daysDelta }) => [
          asset.asset_code,
          isAr ? asset.name_ar : asset.name_en,
          asset.departments ? (isAr ? asset.departments.name_ar : asset.departments.name_en) : '-',
          asset.next_maintenance_date || '-',
          status === 'overdue'
            ? isAr
              ? `متأخر (${Math.abs(daysDelta)} يوم)`
              : `Overdue (${Math.abs(daysDelta)}d)`
            : isAr
            ? `خلال ${daysDelta} يوم`
            : `In ${daysDelta}d`,
        ]);
        return {
          headers,
          rows,
          exportObjects: rows.map((r) => ({ AssetCode: r[0], Asset: r[1], Dept: r[2], DueDate: r[3], Status: r[4] })),
        };
      }

      case 'maint_parts': {
        const partRows: Array<Array<string | number>> = [];
        for (const m of assetMaintenances) {
          if (!filterByDate(m.request_date)) continue;
          for (const p of m.parts_used ?? []) {
            if (!matchSearch([m.maintenance_number, p.item_name, p.part_number, m.assets?.asset_code])) continue;
            partRows.push([
              m.maintenance_number,
              m.request_date,
              m.assets ? `${m.assets.asset_code} · ${isAr ? m.assets.name_ar : m.assets.name_en}` : '-',
              p.item_name,
              p.part_number || '-',
              p.quantity,
            ]);
          }
        }
        return {
          headers: [
            isAr ? 'رقم الصيانة' : 'Maint #',
            isAr ? 'التاريخ' : 'Date',
            isAr ? 'الجهاز' : 'Asset',
            isAr ? 'قطعة الغيار' : 'Spare Part',
            isAr ? 'رقم القطعة' : 'Part #',
            isAr ? 'الكمية' : 'Qty',
          ],
          rows: partRows,
          exportObjects: partRows.map((r) => ({
            MaintNo: r[0],
            Date: r[1],
            Asset: r[2],
            PartName: r[3],
            PartNo: r[4],
            Quantity: r[5],
          })),
        };
      }

      case 'quarantine': {
        const list = batches.filter(
          (b) => Number(b.quarantined_quantity) > 0 && filterItem(b.items || itemsMap.get(b.item_id))
        );
        const headers = [
          isAr ? 'الكود' : 'Code',
          isAr ? 'الصنف' : 'Item',
          isAr ? 'التشغيلة' : 'Batch',
          isAr ? 'الصلاحية' : 'Expiry',
          isAr ? 'الكمية المعزولة/المرفوضة' : 'Quarantined Qty',
        ];
        const rows = list.map((b) => {
          const it = b.items || itemsMap.get(b.item_id);
          return [
            it?.item_code || '-',
            it ? (isAr ? it.name_ar : it.name_en) : '-',
            b.batch_number || '-',
            b.expiry_date || '-',
            b.quarantined_quantity,
          ];
        });
        return {
          headers,
          rows,
          exportObjects: rows.map((r) => ({ Code: r[0], Item: r[1], Batch: r[2], Expiry: r[3], Quarantined: r[4] })),
        };
      }

      case 'approvals_history': {
        const list = approvalHistory.filter(
          (h) =>
            filterByDate(h.decided_at) &&
            matchSearch([h.document_number, h.document_type, h.decided_by_name, h.reason])
        );
        const headers = [
          isAr ? 'التاريخ' : 'Date',
          isAr ? 'نوع المستند' : 'Doc Type',
          isAr ? 'رقم المستند' : 'Doc #',
          isAr ? 'القرار' : 'Decision',
          isAr ? 'المسؤول' : 'Decided By',
          isAr ? 'السبب / الملاحظة' : 'Reason',
        ];
        const rows = list.map((h) => [
          h.decided_at.slice(0, 16).replace('T', ' '),
          h.document_type,
          h.document_number,
          h.decision,
          h.decided_by_name,
          h.reason || '-',
        ]);
        return {
          headers,
          rows,
          exportObjects: list.map((h) => ({
            Date: h.decided_at,
            DocType: h.document_type,
            DocNo: h.document_number,
            Decision: h.decision,
            DecidedBy: h.decided_by_name,
            Reason: h.reason,
          })),
        };
      }

      case 'reversals': {
        const revMovs = movements.filter(
          (m) => m.movement_type === 'reversal' && filterByDate(m.created_at)
        );
        const headers = [
          isAr ? 'رقم الحركة' : 'Move #',
          isAr ? 'التاريخ' : 'Date',
          isAr ? 'الصنف' : 'Item',
          isAr ? 'المستند المعكوس' : 'Reference',
          isAr ? 'الكمية' : 'Change',
          isAr ? 'السبب' : 'Notes',
        ];
        const rows = revMovs.map((m) => [
          m.movement_number,
          m.created_at.slice(0, 10),
          m.items ? `${m.items.item_code} · ${isAr ? m.items.name_ar : m.items.name_en}` : '-',
          m.reference_number,
          m.quantity_change,
          m.notes || '-',
        ]);
        return {
          headers,
          rows,
          exportObjects: rows.map((r) => ({
            MoveNo: r[0],
            Date: r[1],
            Item: r[2],
            Reference: r[3],
            Change: r[4],
            Notes: r[5],
          })),
        };
      }

      case 'audit_logs': {
        const list = auditLogs.filter(
          (l) =>
            filterByDate(l.created_at) &&
            matchSearch([l.action, l.document_number, l.user_email, l.user_name, l.details])
        );
        const headers = [
          isAr ? 'الوقت' : 'Timestamp',
          isAr ? 'المستخدم' : 'User',
          isAr ? 'الإجراء' : 'Action',
          isAr ? 'المرجع' : 'Ref',
          isAr ? 'التفاصيل' : 'Details',
        ];
        const rows = list.map((l) => [
          l.created_at.slice(0, 19).replace('T', ' '),
          l.user_name || l.user_email,
          l.action,
          l.document_number || '-',
          l.details || '-',
        ]);
        return {
          headers,
          rows,
          exportObjects: list.map((l) => ({
            Timestamp: l.created_at,
            User: l.user_email,
            Action: l.action,
            DocNo: l.document_number,
            Details: l.details,
          })),
        };
      }
    }
  }, [
    activeReport,
    items,
    balances,
    batches,
    receipts,
    movements,
    stockIssues,
    stockReturns,
    inventoryCounts,
    stockAdjustments,
    issueRequests,
    reservations,
    assets,
    assetMovements,
    assetMaintenances,
    approvalHistory,
    auditLogs,
    selectedItemId,
    deptFilter,
    categoryFilter,
    search,
    dateFrom,
    dateTo,
    expiryDays,
    lang,
    isAr,
    itemsMap,
    balanceMap,
  ]);

  const groupReports = useMemo(
    () => REPORT_DEFS.filter((r) => r.group === activeGroup),
    [activeGroup]
  );

  const activeReportDef = useMemo(
    () => REPORT_DEFS.find((r) => r.id === activeReport),
    [activeReport]
  );

  const activeReportPrintInput = useMemo((): OfficialReportPrintInput => {
    const deptObj = departments.find((d) => d.id === deptFilter);
    const deptLabel =
      deptFilter === 'all'
        ? 'جميع الأقسام'
        : deptObj?.name_ar || deptObj?.name_en || deptFilter;
    const catLabel =
      categoryFilter === 'all' ? 'كل التصنيفات' : CATEGORY_LABELS[categoryFilter]?.ar ?? categoryFilter;
    const rangeLabel =
      dateFrom || dateTo
        ? `${dateFrom || 'البداية'} ← ${dateTo || 'حتى تاريخه'}`
        : 'كافة الفترات';
    return {
      reportId: activeReport,
      reportTitleAr: activeReportDef?.ar || 'تقرير مخزني رسمي',
      headers: reportData.headers,
      rows: reportData.rows,
      dateRangeLabel: rangeLabel,
      departmentLabel: deptLabel,
      categoryLabel: catLabel,
      searchLabel: search.trim() || undefined,
    };
  }, [
    activeReport,
    activeReportDef,
    reportData.headers,
    reportData.rows,
    departments,
    deptFilter,
    categoryFilter,
    dateFrom,
    dateTo,
    search,
  ]);

  const previewRows: ReportPreviewRow[] = useMemo(
    () => reportData.rows.map((cells, idx) => ({ id: `${activeReport}-${idx}`, cells })),
    [activeReport, reportData.rows]
  );

  const previewColumns: DataTableColumn<ReportPreviewRow>[] = useMemo(
    () =>
      reportData.headers.map((header, idx) => ({
        key: `col_${idx}`,
        header,
        sortable: true,
        sortValue: (row) => row.cells[idx] ?? '',
        exportValue: (row) => row.cells[idx] ?? '',
        render: (row) => {
          const val = row.cells[idx];
          const isNumeric = typeof val === 'number';
          return (
            <span className={isNumeric ? 'font-mono-tabular font-semibold text-slate-900' : 'text-xs text-slate-800'}>
              {val}
            </span>
          );
        },
      })),
    [reportData.headers]
  );

  const handleExportExcel = () => {
    if (!canExport) return;
    const fileBase = `AAST_${activeReport}_${new Date().toISOString().slice(0, 10)}`;
    exportRowsToExcel(fileBase, activeReport, reportData.exportObjects);
    onNotify('success', isAr ? 'تم تصدير التقرير إلى ملف Excel بنجاح' : 'Excel report exported');
  };

  const handleDirectExportPdf = async () => {
    if (!canExportPdf) return;
    setPdfBusy(true);
    try {
      const spec = buildReportPdfSpec(activeReportPrintInput, hospitalLogoDataUrl);
      const filename = await exportOfficialPdf(spec);
      await recordPrintAuditEvent(supabase, userProfile, {
        mode: 'pdf',
        docCategory: 'report',
        documentNumber: spec.docNumberValue,
        isDraft: false,
        details: `Exported Report PDF: ${activeReportPrintInput.reportTitleAr} (${filename})`,
      });
      onNotify(
        'success',
        isAr ? `تم تصدير التقرير PDF بنجاح: ${filename}` : `Report PDF exported: ${filename}`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'PDF export failed');
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Report Suite Header & Group Selector */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4 no-print">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[#0F3D5E] flex items-center justify-center shrink-0">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {activeReportDef?.[lang]}
              </h2>
              <p className="text-xs text-slate-500">
                {isAr
                  ? `منظومة التقارير الرسمية (29 تقريرًا تشغيليًا) · ${reportData.rows.length} سجل مطابق`
                  : `Enterprise Reporting Suite (29 operational reports) · ${reportData.rows.length} matching records`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canPrintReport && (
              <button
                type="button"
                onClick={() => setPrintReportModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46]"
              >
                <Printer className="w-4 h-4" />
                <span>{isAr ? 'طباعة التقرير' : 'Print Report'}</span>
              </button>
            )}
            {canExportPdf && (
              <button
                type="button"
                disabled={pdfBusy}
                onClick={handleDirectExportPdf}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-[#0F3D5E] bg-white text-xs font-semibold text-[#0F3D5E] hover:bg-slate-50 disabled:opacity-60"
              >
                <FileDown className="w-4 h-4" />
                <span>
                  {pdfBusy ? (isAr ? 'جاري التصدير...' : 'Exporting...') : isAr ? 'تصدير PDF' : 'Export PDF'}
                </span>
              </button>
            )}
            {canExport && (
              <button
                type="button"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-[#0D9488] text-white text-xs font-semibold hover:bg-[#0F766E]"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>{isAr ? 'تصدير Excel' : 'Export Excel'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Report Groups */}
        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
          {(Object.keys(GROUP_LABELS) as ReportGroup[]).map((grp) => (
            <button
              key={grp}
              type="button"
              onClick={() => {
                setActiveGroup(grp);
                const first = REPORT_DEFS.find((r) => r.group === grp);
                if (first) setActiveReport(first.id);
              }}
              className={`px-3.5 py-2 min-h-[38px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                activeGroup === grp
                  ? 'bg-[#0F3D5E] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {GROUP_LABELS[grp][lang]}
            </button>
          ))}
        </div>

        {/* Reports inside Active Group */}
        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
          {groupReports.map((rep) => (
            <button
              key={rep.id}
              type="button"
              onClick={() => setActiveReport(rep.id)}
              className={`px-3 py-1.5 min-h-[34px] text-xs rounded-lg border transition-colors ${
                activeReport === rep.id
                  ? 'border-[#1E56A0] bg-[#EFF6FF] text-[#0F3D5E] font-bold'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 font-medium'
              }`}
            >
              {rep[lang]}
            </button>
          ))}
        </div>

        {/* Universal Filters */}
        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100 text-xs">
          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isAr ? 'تصفية نصية...' : 'Filter text...'}
              className="w-full ps-8 pe-3 py-2 min-h-[38px] rounded-lg border border-slate-300"
            />
          </div>

          {activeReport === 'item_card' && (
            <select
              value={selectedItemId}
              onChange={(e) => setSelectedItemId(e.target.value)}
              className="px-2.5 py-2 min-h-[38px] rounded-lg border border-slate-300 bg-white min-w-[220px]"
            >
              <option value="">{isAr ? '-- اختر الصنف --' : '-- Select Item --'}</option>
              {items.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.item_code} · {isAr ? it.name_ar : it.name_en}
                </option>
              ))}
            </select>
          )}

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | MainCategory)}
            className="px-2.5 py-2 min-h-[38px] rounded-lg border border-slate-300 bg-white"
          >
            <option value="all">{isAr ? 'كل التصنيفات' : 'All Categories'}</option>
            {MAIN_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c][lang]}
              </option>
            ))}
          </select>

          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="px-2.5 py-2 min-h-[38px] rounded-lg border border-slate-300 bg-white"
          >
            <option value="all">{isAr ? 'كل الأقسام' : 'All Departments'}</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {isAr ? d.name_ar : d.name_en}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">{isAr ? 'من:' : 'From:'}</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="px-2.5 py-2 min-h-[38px] rounded-lg border border-slate-300 font-mono-tabular"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">{isAr ? 'إلى:' : 'To:'}</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="px-2.5 py-2 min-h-[38px] rounded-lg border border-slate-300 font-mono-tabular"
            />
          </div>

          {activeReport === 'expiring' && (
            <select
              value={expiryDays}
              onChange={(e) => setExpiryDays(Number(e.target.value))}
              className="px-2.5 py-2 min-h-[38px] rounded-lg border border-slate-300 bg-white"
            >
              <option value={30}>{isAr ? 'خلال 30 يومًا' : 'Within 30d'}</option>
              <option value={60}>{isAr ? 'خلال 60 يومًا' : 'Within 60d'}</option>
              <option value={90}>{isAr ? 'خلال 90 يومًا' : 'Within 90d'}</option>
              <option value={180}>{isAr ? 'خلال 180 يومًا' : 'Within 180d'}</option>
            </select>
          )}
        </div>
      </div>

      {/* Sortable & Paginated Report Preview */}
      <div className="no-print">
        <DataTable
          key={activeReport}
          tableId={`report_${activeReport}`}
          lang={lang}
          rows={previewRows}
          columns={previewColumns}
          getRowId={(r) => r.id}
          initialPageSize={25}
          enablePrint={false}
          emptyTitle={isAr ? 'لا توجد بيانات مطابقة لهذا التقرير' : 'No matching records for this report'}
        />
      </div>

      {printReportModalOpen && (
        <ReportPrintModal
          supabase={supabase}
          userProfile={userProfile}
          reportInput={activeReportPrintInput}
          hospitalLogoDataUrl={hospitalLogoDataUrl}
          onNotify={onNotify}
          onClose={() => setPrintReportModalOpen(false)}
        />
      )}
    </div>
  );
}
