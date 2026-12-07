import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpRight,
  BarChart3,
  Building,
  ClipboardList,
  Clock,
  FileCheck2,
  Layers,
  Package,
  RefreshCw,
  Stethoscope,
  TrendingUp,
} from 'lucide-react';
import type {
  Asset,
  Department,
  InventoryBalance,
  InventoryBatch,
  InventoryCount,
  IssueRequest,
  Item,
  NavSectionId,
  StockAdjustment,
  StockIssue,
  StockMovement,
  StockReceipt,
  UserProfile,
  Warehouse,
} from '../types/erp';
import { classifyMaintenanceDue, computeDashboardMetrics } from '../lib/inventoryRules';
import {
  buildDepartmentConsumption,
  buildMovementTimeSeries,
  buildUnifiedNotifications,
  type NavigationIntent,
} from '../lib/erpUiLogic';
import {
  CATEGORY_LABELS,
  MOVEMENT_TYPE_LABELS,
  ROLE_LABELS,
  UI_TEXT,
  type Language,
} from '../lib/i18n';
import { StatusBadge } from './ui/StatusBadge';

interface DashboardViewProps {
  lang: Language;
  items: Item[];
  balances: InventoryBalance[];
  batches: InventoryBatch[];
  receipts: StockReceipt[];
  movements: StockMovement[];
  issueRequests: IssueRequest[];
  inventoryCounts: InventoryCount[];
  stockAdjustments: StockAdjustment[];
  assets: Asset[];
  userProfile?: UserProfile;
  warehouses?: Warehouse[];
  departments?: Department[];
  stockIssues?: StockIssue[];
  lastRefreshedAt?: string | null;
  onRefresh?: () => Promise<void>;
  onNavigate: (section: NavSectionId) => void;
  onNavigateWithIntent?: (intent: Omit<NavigationIntent, 'nonce'>) => void;
}

export function DashboardView({
  lang,
  items,
  balances,
  batches,
  receipts,
  movements,
  issueRequests,
  inventoryCounts,
  stockAdjustments,
  assets,
  userProfile,
  warehouses = [],
  departments = [],
  stockIssues = [],
  lastRefreshedAt,
  onRefresh,
  onNavigate,
  onNavigateWithIntent,
}: DashboardViewProps) {
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];
  const [periodDays, setPeriodDays] = useState<7 | 30 | 90>(30);
  const [refreshing, setRefreshing] = useState(false);

  const navigateIntent = (intent: Omit<NavigationIntent, 'nonce'>) => {
    if (onNavigateWithIntent) {
      onNavigateWithIntent(intent);
    } else {
      onNavigate(intent.section);
    }
  };

  const metrics = useMemo(
    () =>
      computeDashboardMetrics({
        items,
        balances,
        batches,
        receipts,
        movements,
        periodDays,
      }),
    [items, balances, batches, receipts, movements, periodDays]
  );

  const movementSeries = useMemo(
    () => buildMovementTimeSeries(movements, periodDays),
    [movements, periodDays]
  );

  const departmentConsumption = useMemo(
    () => buildDepartmentConsumption(stockIssues, departments, periodDays),
    [stockIssues, departments, periodDays]
  );

  const unifiedAlerts = useMemo(
    () =>
      buildUnifiedNotifications({
        items,
        balances,
        batches,
        receipts,
        issueRequests,
        inventoryCounts,
        stockAdjustments,
        assets,
      }),
    [items, balances, batches, receipts, issueRequests, inventoryCounts, stockAdjustments, assets]
  );

  const pendingReceipts = useMemo(
    () => receipts.filter((r) => r.status === 'pending_approval'),
    [receipts]
  );
  const approvedReceiptsToPost = useMemo(
    () => receipts.filter((r) => r.status === 'approved'),
    [receipts]
  );
  const approvedRequestsToIssue = useMemo(
    () =>
      issueRequests.filter(
        (r) => r.status === 'open' || r.status === 'approved' || r.status === 'partially_issued'
      ),
    [issueRequests]
  );
  const pendingCounts = useMemo(
    () => inventoryCounts.filter((c) => c.status === 'pending_approval'),
    [inventoryCounts]
  );
  const pendingAdjustments = useMemo(
    () => stockAdjustments.filter((a) => a.status === 'pending_approval'),
    [stockAdjustments]
  );
  const maintenanceDue = useMemo(
    () => classifyMaintenanceDue(assets, new Date(), 30),
    [assets]
  );

  const recentMovements = useMemo(() => movements.slice(0, 8), [movements]);

  const maxCategoryQty = useMemo(
    () => Math.max(1, ...metrics.categorySummary.map((c) => c.totalQuantity)),
    [metrics.categorySummary]
  );

  const maxSeriesVal = useMemo(
    () => Math.max(1, ...movementSeries.flatMap((b) => [b.inward, b.outward])),
    [movementSeries]
  );

  const maxDeptQty = useMemo(
    () => Math.max(1, ...departmentConsumption.map((d) => d.totalUnitsIssued)),
    [departmentConsumption]
  );

  const totalPendingAll =
    pendingReceipts.length +
    pendingCounts.length +
    pendingAdjustments.length;

  const criticalAlerts = useMemo(
    () =>
      unifiedAlerts
        .filter((a) => a.category !== 'pending_actions')
        .slice(0, 6),
    [unifiedAlerts]
  );

  const centralWarehouse = warehouses.find((w) => w.is_central) || warehouses[0];
  const displayName = userProfile
    ? isAr
      ? userProfile.full_name_ar || userProfile.full_name_en || userProfile.email
      : userProfile.full_name_en || userProfile.full_name_ar || userProfile.email
    : '';

  const todayFormatted = new Intl.DateTimeFormat(isAr ? 'ar-EG' : 'en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date());

  const roleFocus = useMemo(() => {
    const role = userProfile?.role;
    if (role === 'approver') {
      return {
        title: isAr
          ? `بانتظار اعتمادك: ${totalPendingAll} مستند`
          : `Awaiting Your Approval: ${totalPendingAll} Documents`,
        subtitle: isAr
          ? 'مراجعة أذون الوارد ومحاضر الجرد والتسويات المخزنية.'
          : 'Review submitted receipts, inventory counts, and adjustments.',
        actionLabel: isAr ? 'فتح مركز التنبيهات' : 'Open Action Queue',
        target: 'notifications' as NavSectionId,
      };
    }
    if (role === 'storekeeper') {
      return {
        title: isAr
          ? `جاهز للتنفيذ المخزني: ${approvedReceiptsToPost.length} استلام · ${approvedRequestsToIssue.length} طلب صرف مفتوح`
          : `Ready for Execution: ${approvedReceiptsToPost.length} Receipts · ${approvedRequestsToIssue.length} Open Requests`,
        subtitle: isAr
          ? 'ترحيل أذون الوارد المعتمدة وصرف طلبات الأقسام مباشرة وفق FEFO.'
          : 'Post approved stock receipts and issue department requests directly via FEFO.',
        actionLabel: isAr ? 'الانتقال للصرف' : 'Go to Issuing',
        target: 'direct_issue' as NavSectionId,
      };
    }
    if (role === 'department_user') {
      const myRequests = issueRequests.filter(
        (r) => !userProfile?.department_id || r.department_id === userProfile.department_id
      );
      return {
        title: isAr
          ? `متابعة طلبات القسم (${myRequests.length} طلب مسجل)`
          : `Department Requisitions (${myRequests.length} Requests)`,
        subtitle: isAr
          ? 'يمكنك إنشاء طلب صرف مباشر أو متابعة حالة التنفيذ والصرف للمستلزمات.'
          : 'Create new issue requests or track direct fulfillment progress.',
        actionLabel: isAr ? 'فتح طلبات الصرف' : 'Open Issue Requests',
        target: 'issue_requests' as NavSectionId,
      };
    }
    return {
      title: isAr
        ? `ملخص المتابعة اليومي: ${totalPendingAll} اعتماد معلق · ${criticalAlerts.length} تنبيه مخزون/صلاحية`
        : `Daily Operations Pulse: ${totalPendingAll} Pending Approvals · ${criticalAlerts.length} Stock/Expiry Alerts`,
      subtitle: isAr
        ? 'متابعة حية للأرصدة والحركات والالتزام بتتبع التشغيلات وصيانة الأجهزة الطبية.'
        : 'Real-time overview of balances, movements, FEFO compliance, and biomedical maintenance.',
      actionLabel: isAr ? 'عرض التقارير الرسمية' : 'Open Official Reports',
      target: 'reports' as NavSectionId,
    };
  }, [
    userProfile,
    isAr,
    totalPendingAll,
    approvedReceiptsToPost.length,
    approvedRequestsToIssue.length,
    issueRequests,
    criticalAlerts.length,
  ]);

  const handleManualRefresh = async () => {
    if (!onRefresh) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Operational Welcome Header */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            {userProfile && (
              <>
                <span className="font-semibold text-[#1E56A0]">
                  {ROLE_LABELS[userProfile.role][lang]}
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            {centralWarehouse && (
              <>
                <span>{isAr ? centralWarehouse.name_ar : centralWarehouse.name_en}</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span>{todayFormatted}</span>
          </div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 truncate">
            {displayName
              ? isAr
                ? `مرحبًا، ${displayName}`
                : `Welcome, ${displayName}`
              : isAr
              ? 'نظرة عامة على المخزن المركزي والعمليات'
              : 'Central Warehouse & Operations Overview'}
          </h2>
          {lastRefreshedAt && (
            <p className="text-xs text-slate-500 font-mono-tabular">
              {t.lastRefresh}: {lastRefreshedAt.slice(0, 19).replace('T', ' ')}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {onRefresh && (
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{t.refresh}</span>
            </button>
          )}

          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
            {([7, 30, 90] as const).map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => setPeriodDays(days)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  periodDays === days
                    ? 'bg-white text-[#0F3D5E] shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {isAr ? `آخر ${days} يوم` : `Last ${days}d`}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Role-Contextual Action Strip */}
      <section className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-[#0F3D5E]">{roleFocus.title}</p>
          <p className="text-xs text-slate-600 mt-0.5">{roleFocus.subtitle}</p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate(roleFocus.target)}
          className="px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46] transition-colors whitespace-nowrap shrink-0"
        >
          {roleFocus.actionLabel}
        </button>
      </section>

      {/* Primary KPI Grid (Clickable Cards) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => navigateIntent({ section: 'items' })}
          className="bg-white border border-slate-200 hover:border-[#1E56A0] rounded-xl p-4 text-start transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              {isAr ? 'إجمالي الأصناف النشطة' : 'Active Items'}
            </span>
            <Package className="w-4 h-4 text-[#0F3D5E]" />
          </div>
          <p className="text-2xl font-bold text-slate-900 mt-2 font-mono-tabular">
            {metrics.activeItems}{' '}
            <span className="text-sm font-normal text-slate-400">/ {metrics.totalItems}</span>
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {isAr ? 'الأصناف المسجلة بالدليل' : 'Registered in catalog'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => navigateIntent({ section: 'inventory', subTab: 'balances' })}
          className="bg-white border border-slate-200 hover:border-[#1E56A0] rounded-xl p-4 text-start transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              {isAr ? 'المتاح / المحجوز لطلبات' : 'Available / Reserved'}
            </span>
            <Layers className="w-4 h-4 text-[#0D9488]" />
          </div>
          <p className="text-2xl font-bold text-slate-900 mt-2 font-mono-tabular">
            {metrics.totalAvailableQuantity.toLocaleString()}{' '}
            <span className="text-sm font-normal text-amber-700">
              / {metrics.totalReservedQuantity.toLocaleString()}
            </span>
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {isAr ? 'وحدات متاحة ومخصصة' : 'Unreserved / reserved units'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => navigateIntent({ section: 'items', filterStatus: 'low_stock' })}
          className="bg-white border border-slate-200 hover:border-[#1E56A0] rounded-xl p-4 text-start transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              {isAr ? 'تحت الحد الأدنى / إعادة الطلب' : 'Below Min / Reorder'}
            </span>
            <AlertTriangle
              className={`w-4 h-4 ${
                metrics.belowMinimumCount > 0 ? 'text-red-600' : 'text-amber-600'
              }`}
            />
          </div>
          <p className="text-2xl font-bold text-slate-900 mt-2 font-mono-tabular">
            {metrics.belowMinimumCount}{' '}
            <span className="text-sm font-normal text-slate-400">/ {metrics.nearReorderCount}</span>
          </p>
          <p className="text-xs text-[#1E56A0] font-semibold mt-1">
            {isAr ? 'عرض الأصناف المنخفضة' : 'View low-stock items'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => navigateIntent({ section: 'inventory', subTab: 'balances' })}
          className="bg-white border border-slate-200 hover:border-[#1E56A0] rounded-xl p-4 text-start transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              {isAr ? 'تشغيلات قريبة الانتهاء / منتهية' : 'Expiring Soon / Expired'}
            </span>
            <Clock className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-2xl font-bold text-slate-900 mt-2 font-mono-tabular">
            {metrics.expiringSoonBatchesCount}{' '}
            <span className="text-sm font-normal text-red-600">/ {metrics.expiredBatchesCount}</span>
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {isAr ? 'خلال 90 يومًا / منتهية' : 'Within 90 days / Expired'}
          </p>
        </button>
      </div>

      {/* Operational Velocity Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => navigateIntent({ section: 'receiving' })}
          className="bg-white border border-slate-200 hover:border-[#1E56A0] rounded-xl p-4 flex items-center justify-between gap-3 text-start transition-colors"
        >
          <div>
            <p className="text-xs font-medium text-slate-500">
              {isAr ? `الوارد (${periodDays}ي)` : `Received (${periodDays}d)`}
            </p>
            <p className="text-xl font-bold text-slate-900 mt-1 font-mono-tabular">
              {metrics.receivedInPeriodQuantity.toLocaleString()}
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-teal-50 text-[#0D9488] flex items-center justify-center shrink-0">
            <ArrowDownToLine className="w-4 h-4" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigateIntent({ section: 'direct_issue' })}
          className="bg-white border border-slate-200 hover:border-[#1E56A0] rounded-xl p-4 flex items-center justify-between gap-3 text-start transition-colors"
        >
          <div>
            <p className="text-xs font-medium text-slate-500">
              {isAr ? `المنصرف (${periodDays}ي)` : `Issued (${periodDays}d)`}
            </p>
            <p className="text-xl font-bold text-slate-900 mt-1 font-mono-tabular">
              {metrics.issuedInPeriodQuantity.toLocaleString()}
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] text-[#0F3D5E] flex items-center justify-center shrink-0">
            <ArrowUpRight className="w-4 h-4" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigateIntent({ section: 'issue_requests', filterStatus: 'open' })}
          className="bg-white border border-slate-200 hover:border-[#1E56A0] rounded-xl p-4 flex items-center justify-between gap-3 text-start transition-colors"
        >
          <div>
            <p className="text-xs font-medium text-slate-500">
              {isAr ? 'طلبات صرف مفتوحة للصرف' : 'Open Issue Requests'}
            </p>
            <p className="text-xl font-bold text-slate-900 mt-1 font-mono-tabular">
              {approvedRequestsToIssue.length}
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] text-[#0F3D5E] flex items-center justify-center shrink-0">
            <ClipboardList className="w-4 h-4" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigateIntent({ section: 'equipment' })}
          className="bg-white border border-slate-200 hover:border-[#1E56A0] rounded-xl p-4 flex items-center justify-between gap-3 text-start transition-colors"
        >
          <div>
            <p className="text-xs font-medium text-slate-500">
              {isAr ? 'الأجهزة / مستحقة للصيانة' : 'Assets / Maint. Due'}
            </p>
            <p className="text-xl font-bold text-slate-900 mt-1 font-mono-tabular">
              {assets.length}{' '}
              <span
                className={`text-sm font-normal ${
                  maintenanceDue.length > 0 ? 'text-red-600' : 'text-slate-400'
                }`}
              >
                / {maintenanceDue.length}
              </span>
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-slate-100 text-[#0F3D5E] flex items-center justify-center shrink-0">
            <Stethoscope className="w-4 h-4" />
          </div>
        </button>
      </div>

      {/* Analytics Row: Inward vs Outward Movement Chart + Department Consumption */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#0F3D5E]" />
              <h3 className="text-sm font-bold text-slate-900">
                {isAr
                  ? `حركة الوارد مقابل المنصرف (${periodDays} يوم)`
                  : `Inward vs. Outward Movement (${periodDays}d)`}
              </h3>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#0D9488]" />
                {isAr ? 'وارد / إرجاع' : 'Inward'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#0F3D5E]" />
                {isAr ? 'صرف / تسوية سالبة' : 'Outward'}
              </span>
            </div>
          </div>

          <div className="h-48 pt-4 flex items-end justify-between gap-2 border-b border-slate-200 pb-2">
            {movementSeries.map((bucket) => {
              const inH = bucket.inward > 0 ? Math.max(8, Math.round((bucket.inward / maxSeriesVal) * 140)) : 2;
              const outH = bucket.outward > 0 ? Math.max(8, Math.round((bucket.outward / maxSeriesVal) * 140)) : 2;
              return (
                <div
                  key={bucket.dateKey}
                  className="flex-1 flex flex-col items-center justify-end gap-1.5 h-full group relative"
                  title={`${bucket.dateKey}: +${bucket.inward} / -${bucket.outward}`}
                >
                  <div className="flex items-end justify-center gap-1 w-full h-[148px]">
                    <div
                      className="w-2.5 sm:w-3.5 rounded-t bg-[#0D9488] transition-all"
                      style={{ height: `${inH}px` }}
                    />
                    <div
                      className="w-2.5 sm:w-3.5 rounded-t bg-[#0F3D5E] transition-all"
                      style={{ height: `${outH}px` }}
                    />
                  </div>
                  <span className="text-[10px] font-mono-tabular text-slate-500">{bucket.label}</span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              {isAr ? 'أكثر الأقسام استهلاكًا' : 'Department Consumption'}
            </h3>
            <Building className="w-4 h-4 text-[#1E56A0]" />
          </div>

          {departmentConsumption.length === 0 ? (
            <p className="text-xs text-slate-500 py-10 text-center">
              {isAr
                ? 'لا توجد أذون صرف مرحلة خلال هذه الفترة'
                : 'No posted stock issues in selected period'}
            </p>
          ) : (
            <div className="space-y-3">
              {departmentConsumption.map((dept) => {
                const widthPct = Math.max(
                  6,
                  Math.round((dept.totalUnitsIssued / maxDeptQty) * 100)
                );
                return (
                  <div key={dept.departmentId} className="space-y-1">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-medium text-slate-800 truncate">
                        {isAr ? dept.departmentNameAr : dept.departmentNameEn}
                      </span>
                      <span className="font-mono-tabular text-slate-600 shrink-0">
                        {dept.voucherCount} {isAr ? 'إذن' : 'vouchers'} ·{' '}
                        <strong className="text-slate-900">
                          {dept.totalUnitsIssued.toLocaleString()}
                        </strong>
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#1E56A0] rounded-full"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Category Summary & Top Moving Items */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-bold text-slate-900 mb-4">
            {isAr ? 'ملخص المخزون حسب التصنيف' : 'Inventory Summary by Category'}
          </h3>
          {metrics.categorySummary.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              {isAr ? 'لا توجد أصناف مسجلة بعد' : 'No items registered yet'}
            </p>
          ) : (
            <div className="space-y-3">
              {metrics.categorySummary.map((cat) => {
                const widthPct = Math.max(4, Math.round((cat.totalQuantity / maxCategoryQty) * 100));
                return (
                  <div key={cat.category} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800">
                        {CATEGORY_LABELS[cat.category]?.[lang] ?? cat.category}
                      </span>
                      <span className="font-mono-tabular text-slate-600">
                        {cat.itemCount} {isAr ? 'صنف' : 'items'} ·{' '}
                        <strong className="text-slate-900">
                          {cat.totalQuantity.toLocaleString()}
                        </strong>
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#0F3D5E] rounded-full"
                        style={{ width: `${cat.totalQuantity > 0 ? widthPct : 0}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-900">
              {isAr ? 'أكثر الأصناف حركة' : 'Top Moving Items'}
            </h3>
            <TrendingUp className="w-4 h-4 text-[#0D9488]" />
          </div>
          {metrics.topMovingItems.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              {isAr ? 'لا توجد حركات مخزون مسجلة بعد' : 'No stock movements recorded yet'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 text-start font-semibold">{isAr ? 'الكود' : 'Code'}</th>
                    <th className="py-2 text-start font-semibold">{isAr ? 'الصنف' : 'Item'}</th>
                    <th className="py-2 text-end font-semibold">{isAr ? 'الحركات' : 'Moves'}</th>
                    <th className="py-2 text-end font-semibold">{isAr ? 'الكمية' : 'Qty'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {metrics.topMovingItems.map((row) => (
                    <tr
                      key={row.itemId}
                      onClick={() =>
                        navigateIntent({ section: 'items', entityType: 'item', entityId: row.itemId })
                      }
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="py-2.5 font-mono-tabular font-semibold text-[#1E56A0]">
                        {row.itemCode}
                      </td>
                      <td className="py-2.5 font-medium text-slate-900">
                        {isAr ? row.nameAr : row.nameEn}
                      </td>
                      <td className="py-2.5 text-end font-mono-tabular text-slate-600">
                        {row.movementCount}
                      </td>
                      <td className="py-2.5 text-end font-mono-tabular font-semibold text-slate-900">
                        {row.totalQuantityMoved.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Bottom Section: Recent Movements + Pending Queue + Critical Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-900">
              {isAr ? 'أحدث حركات المخزون' : 'Latest Stock Movements'}
            </h3>
            <button
              type="button"
              onClick={() => navigateIntent({ section: 'inventory', subTab: 'movements' })}
              className="text-xs font-semibold text-[#1E56A0] hover:underline"
            >
              {isAr ? 'عرض سجل الحركات' : 'View Ledger'}
            </button>
          </div>
          {recentMovements.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              {isAr ? 'لا توجد حركات مخزون بعد' : 'No stock movements yet'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 text-start font-semibold">{isAr ? 'رقم الحركة' : 'Movement #'}</th>
                    <th className="py-2 text-start font-semibold">{isAr ? 'الصنف' : 'Item'}</th>
                    <th className="py-2 text-start font-semibold">{isAr ? 'النوع' : 'Type'}</th>
                    <th className="py-2 text-end font-semibold">{isAr ? 'التغير' : 'Change'}</th>
                    <th className="py-2 text-end font-semibold">{isAr ? 'الرصيد بعد' : 'Balance'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentMovements.map((mov) => (
                    <tr key={mov.id} className="hover:bg-slate-50">
                      <td className="py-2.5 font-mono-tabular text-slate-700">
                        {mov.movement_number}
                      </td>
                      <td className="py-2.5 text-slate-900 font-medium">
                        {mov.items ? (isAr ? mov.items.name_ar : mov.items.name_en) : mov.item_id}
                      </td>
                      <td className="py-2.5 text-slate-600">
                        {MOVEMENT_TYPE_LABELS[mov.movement_type]?.[lang] ?? mov.movement_type}
                      </td>
                      <td
                        className={`py-2.5 text-end font-mono-tabular font-semibold ${
                          mov.quantity_change >= 0 ? 'text-teal-700' : 'text-red-700'
                        }`}
                      >
                        {mov.quantity_change >= 0 ? `+${mov.quantity_change}` : mov.quantity_change}
                      </td>
                      <td className="py-2.5 text-end font-mono-tabular text-slate-900">
                        {mov.balance_after}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-slate-900">
                {isAr
                  ? `الاعتمادات المعلقة (${totalPendingAll})`
                  : `Pending Approvals (${totalPendingAll})`}
              </h3>
              <FileCheck2 className="w-4 h-4 text-[#0F3D5E]" />
            </div>
            {totalPendingAll === 0 ? (
              <p className="text-xs text-slate-500 py-5 text-center">
                {isAr ? 'لا توجد مستندات معلقة' : 'No pending documents'}
              </p>
            ) : (
              <div className="space-y-2">
                {pendingReceipts.slice(0, 4).map((r) => (
                  <div
                    key={r.id}
                    className="p-2.5 rounded-lg border border-slate-200 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-mono-tabular font-bold text-slate-900 truncate">
                        {r.receipt_number}
                      </p>
                      <p className="text-[11px] text-amber-700 truncate">
                        {isAr ? 'استلام وارد' : 'Stock Receipt'} · {r.suppliers?.name || ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        navigateIntent({
                          section: 'receiving',
                          entityType: 'receipt',
                          entityId: r.id,
                        })
                      }
                      className="px-2.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-800 shrink-0"
                    >
                      {isAr ? 'مراجعة' : 'Review'}
                    </button>
                  </div>
                ))}
                {pendingCounts.slice(0, 2).map((c) => (
                  <div
                    key={c.id}
                    className="p-2.5 rounded-lg border border-slate-200 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-mono-tabular font-bold text-slate-900 truncate">
                        {c.count_number}
                      </p>
                      <p className="text-[11px] text-amber-700 truncate">
                        {isAr ? 'محضر جرد' : 'Inventory Count'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        navigateIntent({
                          section: 'stock_count',
                          entityType: 'count',
                          entityId: c.id,
                          subTab: 'counts',
                        })
                      }
                      className="px-2.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-800 shrink-0"
                    >
                      {isAr ? 'مراجعة' : 'Review'}
                    </button>
                  </div>
                ))}
                {pendingAdjustments.slice(0, 2).map((a) => (
                  <div
                    key={a.id}
                    className="p-2.5 rounded-lg border border-slate-200 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-mono-tabular font-bold text-slate-900 truncate">
                        {a.adjustment_number}
                      </p>
                      <p className="text-[11px] text-amber-700 truncate">
                        {isAr ? 'تسوية مخزنية' : 'Stock Adjustment'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        navigateIntent({
                          section: 'stock_count',
                          entityType: 'adjustment',
                          entityId: a.id,
                          subTab: 'adjustments',
                        })
                      }
                      className="px-2.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-800 shrink-0"
                    >
                      {isAr ? 'مراجعة' : 'Review'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Critical Stock, Expiry & Maintenance Alerts */}
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-slate-900">
                {isAr ? 'تنبيهات المخزون والصلاحية والصيانة' : 'Critical Stock & Expiry Alerts'}
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('notifications')}
                className="text-xs font-semibold text-[#1E56A0] hover:underline"
              >
                {isAr ? 'الكل' : 'All'}
              </button>
            </div>
            {criticalAlerts.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                {isAr ? 'جميع المستويات والتشغيلات في النطاق الآمن' : 'All stock and expiry levels nominal'}
              </p>
            ) : (
              <div className="space-y-2">
                {criticalAlerts.map((al) => (
                  <button
                    key={al.id}
                    type="button"
                    onClick={() => navigateIntent(al.intent)}
                    className="w-full p-2.5 rounded-lg border border-slate-200 hover:border-[#1E56A0] text-start transition-colors space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {isAr ? al.titleAr : al.titleEn}
                      </p>
                      <StatusBadge
                        domain={
                          al.category === 'expiry_alerts'
                            ? 'expiry'
                            : al.category === 'maintenance_alerts'
                            ? 'maintenance'
                            : 'item_stock'
                        }
                        status={
                          al.category === 'expiry_alerts'
                            ? al.severity === 'critical'
                              ? 'expired'
                              : 'expiring_soon'
                            : al.category === 'maintenance_alerts'
                            ? 'open'
                            : al.severity === 'critical'
                            ? 'out_of_stock'
                            : 'low_stock'
                        }
                        lang={lang}
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">
                      {isAr ? al.subtitleAr : al.subtitleEn}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
