import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building,
  CheckCircle2,
  FileCheck2,
  Info,
  PackageCheck,
  TrendingUp,
} from 'lucide-react';
import type {
  Asset,
  AuditLog,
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
  buildConsumptionTrendSeries,
  buildDepartmentConsumption,
  buildMovementTimeSeries,
  buildRecentActivityFeed,
  buildUnifiedNotifications,
  buildWarehouseDistribution,
  computeStockHealthBreakdown,
  detectDelayedIssueRequests,
  type NavigationIntent,
} from '../lib/erpUiLogic';
import type { Language } from '../lib/i18n';
import { DashboardSkeleton } from './dashboard/DashboardSkeleton';
import { DashboardCommandHero } from './dashboard/DashboardCommandHero';
import { DashboardKpiGrid } from './dashboard/DashboardKpiGrid';
import {
  ConsumptionTrendChart,
  InventoryHealthCard,
  InwardOutwardChart,
  WarehouseDistributionCard,
} from './dashboard/DashboardCharts';
import { DashboardQuickActions } from './dashboard/DashboardQuickActions';
import { DashboardRecentActivity } from './dashboard/DashboardRecentActivity';

interface DashboardViewProps {
  lang: Language;
  loading?: boolean;
  items: Item[];
  balances: InventoryBalance[];
  batches: InventoryBatch[];
  receipts: StockReceipt[];
  movements: StockMovement[];
  issueRequests: IssueRequest[];
  inventoryCounts: InventoryCount[];
  stockAdjustments: StockAdjustment[];
  assets: Asset[];
  auditLogs?: AuditLog[];
  userProfiles?: UserProfile[];
  userProfile?: UserProfile;
  warehouses?: Warehouse[];
  departments?: Department[];
  stockIssues?: StockIssue[];
  lastRefreshedAt?: string | null;
  onRefresh?: () => Promise<void>;
  onNavigate: (section: NavSectionId) => void;
  onNavigateWithIntent?: (intent: Omit<NavigationIntent, 'nonce'>) => void;
}

function formatRelativeAge(ts: string, isAr: boolean): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts.slice(0, 10);
  const diffMin = Math.max(1, Math.round((Date.now() - d.getTime()) / 60000));
  if (diffMin < 60) return isAr ? `منذ ${diffMin} د` : `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return isAr ? `منذ ${diffHr} س` : `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  return isAr ? `منذ ${diffDay} ي` : `${diffDay}d ago`;
}

export function DashboardView({
  lang,
  loading = false,
  items,
  balances,
  batches,
  receipts,
  movements,
  issueRequests,
  inventoryCounts,
  stockAdjustments,
  assets,
  auditLogs = [],
  userProfiles = [],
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
  const [periodDays, setPeriodDays] = useState<7 | 30 | 90>(7);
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
        warehouses,
        stockIssues,
        periodDays,
      }),
    [items, balances, batches, receipts, movements, warehouses, stockIssues, periodDays]
  );

  const stockHealth = useMemo(
    () => computeStockHealthBreakdown(items, balances),
    [items, balances]
  );

  const movementSeries = useMemo(
    () => buildMovementTimeSeries(movements, periodDays),
    [movements, periodDays]
  );

  const consumptionTrend = useMemo(
    () => buildConsumptionTrendSeries(movements, periodDays),
    [movements, periodDays]
  );

  const warehouseDistribution = useMemo(
    () => buildWarehouseDistribution(warehouses, balances, items),
    [warehouses, balances, items]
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

  const delayedIssueRequests = useMemo(
    () => detectDelayedIssueRequests(issueRequests, new Date(), 3),
    [issueRequests]
  );

  const recentActivities = useMemo(
    () =>
      buildRecentActivityFeed({
        auditLogs,
        movements,
        userProfiles,
        warehouses,
        items,
        limitCount: 48,
      }),
    [auditLogs, movements, userProfiles, warehouses, items]
  );

  const pendingReceipts = useMemo(
    () => receipts.filter((r) => r.status === 'pending_approval'),
    [receipts]
  );
  const approvedReceiptsToPost = useMemo(
    () => receipts.filter((r) => r.status === 'approved'),
    [receipts]
  );
  const openIssueRequests = useMemo(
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

  const totalPendingApprovals =
    pendingReceipts.length + pendingCounts.length + pendingAdjustments.length;

  const maxDeptQty = useMemo(
    () => Math.max(1, ...departmentConsumption.map((d) => d.totalUnitsIssued)),
    [departmentConsumption]
  );

  const smartAlertRows = useMemo(() => {
    const delayedMapped = delayedIssueRequests.map(({ request, daysOpen }) => ({
      id: `delayed_req:${request.id}`,
      severity: daysOpen >= 7 ? ('critical' as const) : ('warning' as const),
      titleAr: `طلب صرف متأخر: ${request.request_number}`,
      titleEn: `Overdue request: ${request.request_number}`,
      timestamp: request.request_date || request.created_at || '',
      intent: {
        section: 'issue_requests' as const,
        entityType: 'issue_request' as const,
        entityId: request.id,
      },
    }));

    const unifiedMapped = unifiedAlerts.map((al) => ({
      id: al.id,
      severity: al.severity,
      titleAr: al.titleAr,
      titleEn: al.titleEn,
      timestamp: al.timestamp,
      intent: al.intent,
    }));

    return [...delayedMapped, ...unifiedMapped]
      .sort((a, b) => {
        const rank = { critical: 0, warning: 1, info: 2 };
        return rank[a.severity] - rank[b.severity];
      })
      .slice(0, 4);
  }, [delayedIssueRequests, unifiedAlerts]);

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
          ? `بانتظار اعتمادك: ${totalPendingApprovals} مستند`
          : `Awaiting Your Approval: ${totalPendingApprovals} Documents`,
        subtitle: isAr
          ? 'مراجعة أذون الوارد ومحاضر الجرد والتسويات المخزنية.'
          : 'Review submitted receipts, inventory counts, and stock adjustments.',
        actionLabel: isAr ? 'فتح مركز التنبيهات' : 'Open Action Queue',
        target: 'notifications' as NavSectionId,
      };
    }
    if (role === 'storekeeper') {
      return {
        title: isAr
          ? `جاهز للتنفيذ المخزني: ${approvedReceiptsToPost.length} استلام معتمد`
          : `Ready for Execution: ${approvedReceiptsToPost.length} Approved Receipts`,
        subtitle: isAr
          ? 'ترحيل أذون الوارد المعتمدة وصرف طلبات الأقسام وفق FEFO.'
          : 'Post approved receipts and fulfill ward requests via FEFO.',
        actionLabel: isAr ? 'الانتقال للصرف' : 'Go to Issuing',
        target: 'direct_issue' as NavSectionId,
      };
    }
    return {
      title: isAr ? 'مركز القيادة الطبية' : 'Medical Command Center',
      subtitle: isAr
        ? 'ذكاء مخزني لحظي لرعاية صحية أفضل'
        : 'Real-time inventory intelligence for better healthcare',
      actionLabel: isAr ? 'التقارير الرسمية' : 'Official Reports',
      target: 'reports' as NavSectionId,
    };
  }, [userProfile?.role, isAr, totalPendingApprovals, approvedReceiptsToPost.length]);

  const handleManualRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  if (loading && items.length === 0 && movements.length === 0) {
    return (
      <DashboardSkeleton
        label={isAr ? 'جاري تحميل لوحة التحكم...' : 'Loading hospital inventory dashboard...'}
      />
    );
  }

  const ViewArrow = isAr ? ArrowLeft : ArrowRight;

  return (
    <div className="space-y-3.5">
      {/* ROW 1: Medical Command Banner + 5 Compact KPI Tiles Matching Reference */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22 }}
        className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-stretch"
      >
        <div className="xl:col-span-5">
          <DashboardCommandHero
            lang={lang}
            userProfile={userProfile}
            centralWarehouse={centralWarehouse}
            displayName={displayName}
            todayFormatted={todayFormatted}
            lastRefreshedAt={lastRefreshedAt}
            periodDays={periodDays}
            refreshing={refreshing}
            onPeriodChange={setPeriodDays}
            onRefresh={onRefresh ? handleManualRefresh : undefined}
            metrics={metrics}
            health={stockHealth}
            assetsCount={assets.length}
            maintenanceDueCount={maintenanceDue.length}
            roleFocus={roleFocus}
            onNavigate={onNavigate}
            onNavigateIntent={navigateIntent}
          />
        </div>

        <div className="xl:col-span-7">
          <DashboardKpiGrid
            lang={lang}
            metrics={metrics}
            openIssueRequestsCount={openIssueRequests.length}
            delayedIssueRequestsCount={delayedIssueRequests.length}
            periodDays={periodDays}
            onNavigateIntent={navigateIntent}
          />
        </div>
      </motion.div>

      {/* ROW 2: Inventory Health + Inventory Movement + Warehouse Distribution + Smart Alerts */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, delay: 0.04 }}
        className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[1.06fr_1.48fr_1.1fr_1.16fr] gap-3.5 items-stretch"
      >
        <InventoryHealthCard
          lang={lang}
          health={stockHealth}
          onNavigateIntent={navigateIntent}
        />

        <InwardOutwardChart lang={lang} series={movementSeries} periodDays={periodDays} />

        <WarehouseDistributionCard
          lang={lang}
          warehouses={warehouseDistribution}
          onNavigateIntent={navigateIntent}
        />

        {/* Smart Alerts Card Matching Reference Row 2 Col 4 */}
        <section className="mcc-glass-card p-4 flex flex-col justify-between gap-3 h-full">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white">
              {isAr ? 'التنبيهات الذكية' : 'Smart Alerts'}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#38BDF8] hover:text-[#22D3EE] transition-colors whitespace-nowrap"
            >
              <span>{isAr ? 'عرض الكل' : 'View All'}</span>
              <ViewArrow className="w-3.5 h-3.5" />
            </button>
          </div>

          {smartAlertRows.length === 0 ? (
            <div className="flex-1 rounded-xl border border-dashed border-white/10 bg-white/[0.02] flex flex-col items-center justify-center text-center p-4">
              <CheckCircle2 className="w-5 h-5 text-[#2DD4BF] mb-1.5" />
              <p className="text-xs font-semibold text-slate-300">
                {isAr ? 'لا توجد تنبيهات نشطة حاليًا' : 'All stock indicators nominal'}
              </p>
            </div>
          ) : (
            <div className="space-y-2 flex-1 flex flex-col justify-center">
              {smartAlertRows.map((al) => {
                const isCritical = al.severity === 'critical';
                const isWarning = al.severity === 'warning';
                const badgeClass = isCritical
                  ? 'bg-red-500/20 text-red-400 border-red-400/30'
                  : isWarning
                  ? 'bg-amber-500/20 text-amber-300 border-amber-400/30'
                  : 'bg-sky-500/20 text-sky-300 border-sky-400/30';
                const Icon = isCritical ? AlertCircle : isWarning ? AlertTriangle : Info;

                return (
                  <button
                    key={al.id}
                    type="button"
                    onClick={() => navigateIntent(al.intent)}
                    className="w-full py-1.5 px-2 -mx-2 rounded-lg hover:bg-white/[0.05] text-start flex items-center justify-between gap-2.5 transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <span
                        className={`w-6 h-6 rounded-full border flex items-center justify-center shrink-0 ${badgeClass}`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </span>
                      <span className="text-xs font-medium text-slate-200 line-clamp-2 leading-snug">
                        {isAr ? al.titleAr : al.titleEn}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono-tabular text-slate-400 whitespace-nowrap shrink-0">
                      {formatRelativeAge(al.timestamp, isAr)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </motion.div>

      {/* ROW 3: Recent Activity + Quick Actions + Healthy Inventory Card Matching Reference */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, delay: 0.08 }}
        className="grid grid-cols-1 lg:grid-cols-[1.32fr_1.72fr_0.96fr] gap-3.5 items-stretch"
      >
        <DashboardRecentActivity
          lang={lang}
          activities={recentActivities}
          onNavigateIntent={navigateIntent}
        />

        <DashboardQuickActions
          lang={lang}
          role={userProfile?.role}
          onNavigateIntent={navigateIntent}
        />

        {/* Clinical Care Card: "Healthy Inventory... Healthier Community" */}
        <button
          type="button"
          onClick={() => navigateIntent({ section: 'equipment' })}
          className="group relative overflow-hidden rounded-[0.875rem] border border-[#38BDF8]/25 bg-gradient-to-br from-[#0A2B48] via-[#0B3356] to-[#081F36] hover:border-[#22D3EE]/55 p-4 text-start flex flex-col justify-between min-h-[148px] transition-all"
        >
          {/* Decorative Stethoscope & EKG Heart SVG Artwork */}
          <div
            dir="ltr"
            className="pointer-events-none absolute inset-0 opacity-75"
            aria-hidden="true"
          >
            <svg viewBox="0 0 280 150" className="w-full h-full">
              <defs>
                <radialGradient id="clinicalCardGlow" cx="78%" cy="72%" r="55%">
                  <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#081F36" stopOpacity="0" />
                </radialGradient>
              </defs>
              <rect width="280" height="150" fill="url(#clinicalCardGlow)" />
              {/* Stylized stethoscope silhouette on right */}
              <path
                d="M 195 25 C 185 65, 205 102, 238 92 C 266 84, 268 44, 245 28"
                fill="none"
                stroke="#7DD3FC"
                strokeOpacity="0.32"
                strokeWidth="5"
                strokeLinecap="round"
              />
              <circle
                cx="210"
                cy="108"
                r="16"
                fill="#0D3456"
                stroke="#38BDF8"
                strokeOpacity="0.45"
                strokeWidth="3"
              />
              <circle cx="210" cy="108" r="6" fill="#22D3EE" fillOpacity="0.55" />
            </svg>
          </div>

          {/* Top Left Glowing Cyan Heart + EKG Trace */}
          <div dir="ltr" className="relative z-10 flex items-center justify-between gap-2 w-full">
            <svg viewBox="0 0 54 36" className="w-11 h-8 shrink-0" aria-hidden="true">
              <path
                d="M 18 8 C 12 2, 4 7, 5 15 C 6 22, 18 30, 18 30 C 18 30, 30 22, 31 15 C 32 7, 24 2, 18 8 Z"
                fill="none"
                stroke="#22D3EE"
                strokeWidth="1.8"
              />
              <path
                d="M 0 17 L 12 17 L 15 11 L 19 23 L 23 9 L 26 17 L 50 17"
                fill="none"
                stroke="#38BDF8"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>

            {assets.length > 0 && (
              <span className="text-[10px] font-mono-tabular font-semibold text-[#7DD3FC] bg-white/[0.06] border border-white/10 rounded-full px-2 py-0.5">
                {assets.length} {isAr ? 'جهاز' : 'assets'}
                {maintenanceDue.length > 0 ? ` · ${maintenanceDue.length}` : ''}
              </span>
            )}
          </div>

          <div className="relative z-10 mt-auto pt-3">
            <p className="text-sm sm:text-[15px] font-bold text-white leading-snug">
              {isAr ? 'مخزون صحي...' : 'Healthy Inventory...'}
              <br />
              <span className="text-[#7DD3FC]">
                {isAr ? 'لمجتمع أكثر صحة' : 'Healthier Community'}
              </span>
            </p>
          </div>
        </button>
      </motion.div>

      {/* BELOW THE FOLD: Approvals Queue, Department Consumption, Top Moving Items & Consumption Curve */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5 pt-1">
        {/* Pending Approvals Queue */}
        <section className="mcc-glass-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-[#38BDF8]" />
              <h3 className="text-sm font-bold text-white">
                {isAr
                  ? `الاعتمادات المعلقة (${totalPendingApprovals})`
                  : `Pending Approvals (${totalPendingApprovals})`}
              </h3>
            </div>
          </div>

          {totalPendingApprovals === 0 ? (
            <div className="py-6 px-3 rounded-xl border border-dashed border-white/10 bg-white/[0.02] text-center">
              <PackageCheck className="w-5 h-5 text-[#2DD4BF] mx-auto mb-1.5" />
              <p className="text-xs text-slate-300">
                {isAr ? 'لا توجد مستندات بانتظار الاعتماد' : 'No documents awaiting approval'}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {pendingReceipts.slice(0, 3).map((r) => (
                <div
                  key={r.id}
                  className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-mono-tabular font-bold text-white truncate">
                      {r.receipt_number}
                    </p>
                    <p className="text-[11px] text-amber-300 truncate">
                      {isAr ? 'استلام وارد' : 'Receipt'} · {r.suppliers?.name || '-'}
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
                    className="px-2.5 py-1 min-h-[30px] rounded-lg bg-[#0EA5E9] hover:bg-[#0284C7] text-white text-xs font-semibold shrink-0 transition-colors"
                  >
                    {isAr ? 'مراجعة' : 'Review'}
                  </button>
                </div>
              ))}
              {pendingCounts.slice(0, 2).map((c) => (
                <div
                  key={c.id}
                  className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-mono-tabular font-bold text-white truncate">
                      {c.count_number}
                    </p>
                    <p className="text-[11px] text-amber-300 truncate">
                      {isAr ? 'محضر جرد' : 'Stock Count'}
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
                    className="px-2.5 py-1 min-h-[30px] rounded-lg bg-[#0EA5E9] hover:bg-[#0284C7] text-white text-xs font-semibold shrink-0 transition-colors"
                  >
                    {isAr ? 'مراجعة' : 'Review'}
                  </button>
                </div>
              ))}
              {pendingAdjustments.slice(0, 2).map((a) => (
                <div
                  key={a.id}
                  className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-mono-tabular font-bold text-white truncate">
                      {a.adjustment_number}
                    </p>
                    <p className="text-[11px] text-amber-300 truncate">
                      {isAr ? 'تسوية مخزنية' : 'Adjustment'}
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
                    className="px-2.5 py-1 min-h-[30px] rounded-lg bg-[#0EA5E9] hover:bg-[#0284C7] text-white text-xs font-semibold shrink-0 transition-colors"
                  >
                    {isAr ? 'مراجعة' : 'Review'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Top Consuming Departments */}
        <section className="mcc-glass-card p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Building className="w-4 h-4 text-[#2DD4BF]" />
            <h3 className="text-sm font-bold text-white">
              {isAr ? 'أكثر الأقسام استهلاكًا' : 'Top Consuming Departments'}
            </h3>
          </div>
          {departmentConsumption.length === 0 ? (
            <div className="py-6 px-3 rounded-xl border border-dashed border-white/10 bg-white/[0.02] text-center">
              <p className="text-xs text-slate-400">
                {isAr
                  ? 'لا توجد أذون صرف مرحلة خلال هذه الفترة'
                  : 'No posted stock issues in selected period'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {departmentConsumption.slice(0, 4).map((dept) => {
                const widthPct = Math.max(
                  6,
                  Math.round((dept.totalUnitsIssued / maxDeptQty) * 100)
                );
                return (
                  <div key={dept.departmentId} className="space-y-1">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="text-slate-200 truncate">
                        {isAr ? dept.departmentNameAr : dept.departmentNameEn}
                      </span>
                      <span className="font-mono-tabular text-slate-300 shrink-0">
                        <strong className="text-white">
                          {dept.totalUnitsIssued.toLocaleString()}
                        </strong>{' '}
                        ({dept.voucherCount})
                      </span>
                    </div>
                    <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-[#0EA5E9] to-[#2DD4BF] rounded-full"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Top Moving Items */}
        <section className="mcc-glass-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white">
              {isAr ? 'أكثر الأصناف حركة' : 'Top Moving Items'}
            </h3>
            <TrendingUp className="w-4 h-4 text-[#2DD4BF]" />
          </div>
          {metrics.topMovingItems.length === 0 ? (
            <div className="py-6 px-3 rounded-xl border border-dashed border-white/10 bg-white/[0.02] text-center">
              <p className="text-xs text-slate-400">
                {isAr ? 'لا توجد حركات مسجلة بعد' : 'No stock movements recorded yet'}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {metrics.topMovingItems.slice(0, 4).map((row) => (
                <button
                  key={row.itemId}
                  type="button"
                  onClick={() =>
                    navigateIntent({ section: 'items', entityType: 'item', entityId: row.itemId })
                  }
                  className="w-full p-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 flex items-center justify-between gap-2 text-xs transition-colors"
                >
                  <div className="min-w-0 text-start">
                    <p className="font-semibold text-white truncate">
                      {isAr ? row.nameAr : row.nameEn}
                    </p>
                    <p className="text-[10px] font-mono-tabular text-[#38BDF8]">
                      {row.itemCode}
                    </p>
                  </div>
                  <div className="text-end font-mono-tabular shrink-0">
                    <p className="font-bold text-[#2DD4BF]">
                      {row.totalQuantityMoved.toLocaleString()}
                    </p>
                    <p className="text-[10px] text-slate-400">
                      {row.movementCount} {isAr ? 'حركة' : 'moves'}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Optional Trend Detail Strip */}
      <ConsumptionTrendChart lang={lang} series={consumptionTrend} periodDays={periodDays} />
    </div>
  );
}
