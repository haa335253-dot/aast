import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Info,
  Wrench,
} from 'lucide-react';
import type {
  Asset,
  InventoryBalance,
  InventoryBatch,
  InventoryCount,
  IssueRequest,
  Item,
  NavSectionId,
  StockAdjustment,
  StockReceipt,
} from '../types/erp';
import { UI_TEXT, type Language } from '../lib/i18n';
import {
  buildUnifiedNotifications,
  type NavigationIntent,
  type UnifiedNotification,
  type UnifiedNotificationCategory,
} from '../lib/erpUiLogic';

interface NotificationsViewProps {
  lang: Language;
  items: Item[];
  balances: InventoryBalance[];
  batches: InventoryBatch[];
  receipts: StockReceipt[];
  issueRequests: IssueRequest[];
  inventoryCounts: InventoryCount[];
  stockAdjustments: StockAdjustment[];
  assets: Asset[];
  readIds?: Set<string>;
  onMarkRead?: (id: string) => void;
  onMarkAllRead?: () => void;
  onNavigate: (section: NavSectionId) => void;
  onNavigateWithIntent?: (intent: Omit<NavigationIntent, 'nonce'>) => void;
}

type CategoryFilter = 'all' | UnifiedNotificationCategory;

export function NotificationsView({
  lang,
  items,
  balances,
  batches,
  receipts,
  issueRequests,
  inventoryCounts,
  stockAdjustments,
  assets,
  readIds = new Set<string>(),
  onMarkRead,
  onMarkAllRead,
  onNavigate,
  onNavigateWithIntent,
}: NotificationsViewProps) {
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];

  const [category, setCategory] = useState<CategoryFilter>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);

  const notifications = useMemo(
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

  const countsByCategory = useMemo(() => {
    const map: Record<CategoryFilter, number> = {
      all: notifications.length,
      pending_actions: 0,
      inventory_alerts: 0,
      expiry_alerts: 0,
      maintenance_alerts: 0,
    };
    for (const n of notifications) {
      map[n.category] += 1;
    }
    return map;
  }, [notifications]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !readIds.has(n.id)).length,
    [notifications, readIds]
  );

  const visibleNotifications = useMemo(
    () =>
      notifications.filter((n) => {
        if (category !== 'all' && n.category !== category) return false;
        if (unreadOnly && readIds.has(n.id)) return false;
        return true;
      }),
    [notifications, category, unreadOnly, readIds]
  );

  const tabs: Array<{ id: CategoryFilter; ar: string; en: string }> = [
    { id: 'all', ar: 'جميع التنبيهات', en: 'All Alerts' },
    { id: 'pending_actions', ar: 'اعتمادات معلقة', en: 'Pending Actions' },
    { id: 'inventory_alerts', ar: 'انخفاض ونفاد المخزون', en: 'Low / Out of Stock' },
    { id: 'expiry_alerts', ar: 'انتهاء الصلاحية', en: 'Expiry Alerts' },
    { id: 'maintenance_alerts', ar: 'صيانة الأجهزة', en: 'Maintenance Due' },
  ];

  const handleOpenNotification = (item: UnifiedNotification) => {
    onMarkRead?.(item.id);
    if (onNavigateWithIntent) {
      onNavigateWithIntent(item.intent);
    } else {
      onNavigate(item.intent.section);
    }
  };

  const renderCategoryIcon = (item: UnifiedNotification) => {
    const baseColor =
      item.severity === 'critical'
        ? 'bg-red-50 text-red-700 border-red-200'
        : item.severity === 'warning'
        ? 'bg-amber-50 text-amber-700 border-amber-200'
        : 'bg-[#EFF6FF] text-[#1E56A0] border-[#BFDBFE]';
    const Icon =
      item.category === 'pending_actions'
        ? ClipboardCheck
        : item.category === 'expiry_alerts'
        ? Clock
        : item.category === 'maintenance_alerts'
        ? Wrench
        : item.severity === 'critical' || item.severity === 'warning'
        ? AlertTriangle
        : Info;

    return (
      <div
        className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${baseColor}`}
      >
        <Icon className="w-4 h-4" />
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[#0F3D5E] flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {isAr ? 'مركز الإشعارات والتنبيهات التشغيلية' : 'Operational Alerts & Notifications Center'}
              </h2>
              <p className="text-xs text-slate-500">
                {isAr
                  ? `إجمالي التنبيهات النشطة: ${notifications.length} · غير مقروء: ${unreadCount}`
                  : `Active alerts: ${notifications.length} · Unread: ${unreadCount}`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 px-3 py-2 min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => setUnreadOnly(e.target.checked)}
                className="rounded border-slate-300 text-[#0F3D5E]"
              />
              <span>{isAr ? 'غير المقروء فقط' : 'Unread only'}</span>
            </label>

            {onMarkAllRead && unreadCount > 0 && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-[#0F3D5E] hover:bg-slate-50"
              >
                <CheckCheck className="w-4 h-4" />
                <span>{t.markAllRead}</span>
              </button>
            )}
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
          {tabs.map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`inline-flex items-center gap-2 px-3 py-2 min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#0F3D5E] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <span>{tab[lang]}</span>
                <span
                  className={`font-mono-tabular px-1.5 py-0.5 rounded text-[11px] font-bold ${
                    active ? 'bg-white/20 text-white' : 'bg-white text-slate-700'
                  }`}
                >
                  {countsByCategory[tab.id]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Unified Alerts Feed */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {visibleNotifications.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-2">
            <div className="w-11 h-11 rounded-xl bg-teal-50 border border-teal-200 text-teal-700 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <p className="text-sm font-bold text-slate-900">
              {isAr ? 'لا توجد إشعارات أو تنبيهات مطابقة' : 'No matching alerts or notifications'}
            </p>
            <p className="text-xs text-slate-500">
              {isAr
                ? 'كافة المستندات والأرصدة والصلاحية ضمن الحدود الطبيعية أو تمت مراجعتها.'
                : 'All workflows, stock thresholds, and schedules are clear or reviewed.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {visibleNotifications.map((item) => {
              const isRead = readIds.has(item.id);
              return (
                <div
                  key={item.id}
                  className={`p-4 flex flex-wrap items-center justify-between gap-3 transition-colors ${
                    isRead ? 'bg-white hover:bg-slate-50/70' : 'bg-[#EFF6FF]/45 hover:bg-[#EFF6FF]/75'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleOpenNotification(item)}
                    className="flex items-start gap-3 flex-1 min-w-[240px] text-start group"
                  >
                    {renderCategoryIcon(item)}
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        {!isRead && (
                          <span
                            className="w-2 h-2 rounded-full bg-[#1E56A0] shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <p className="text-sm font-bold text-slate-900 group-hover:text-[#1E56A0] transition-colors">
                          {isAr ? item.titleAr : item.titleEn}
                        </p>
                      </div>
                      <p className="text-xs text-slate-600">
                        {isAr ? item.subtitleAr : item.subtitleEn}
                      </p>
                      {item.timestamp && (
                        <p className="text-[11px] font-mono-tabular text-slate-400">
                          {item.timestamp.slice(0, 16).replace('T', ' ')}
                        </p>
                      )}
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    {onMarkRead && !isRead && (
                      <button
                        type="button"
                        onClick={() => onMarkRead(item.id)}
                        className="px-3 py-1.5 min-h-[36px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        {t.markRead}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleOpenNotification(item)}
                      className="px-3.5 py-1.5 min-h-[36px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46]"
                    >
                      {isAr ? 'فتح' : 'Open'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
