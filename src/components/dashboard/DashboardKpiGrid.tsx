import type React from 'react';
import {
  AlertTriangle,
  Boxes,
  CalendarClock,
  Package,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import type { DashboardMetrics } from '../../lib/inventoryRules';
import type { Language } from '../../lib/i18n';
import type { NavigationIntent } from '../../lib/erpUiLogic';

interface DashboardKpiGridProps {
  lang: Language;
  metrics: DashboardMetrics;
  openIssueRequestsCount: number;
  delayedIssueRequestsCount: number;
  periodDays: 7 | 30 | 90;
  onNavigateIntent: (intent: Omit<NavigationIntent, 'nonce'>) => void;
}

interface KpiCardSpec {
  id: string;
  label: string;
  value: string;
  deltaText: string;
  deltaTone: 'teal' | 'muted' | 'danger' | 'amber' | 'violet';
  cardTintClass: string;
  iconColorClass: string;
  icon: React.ComponentType<{ className?: string }>;
  onClick: () => void;
}

export function DashboardKpiGrid({
  lang,
  metrics,
  periodDays,
  onNavigateIntent,
}: DashboardKpiGridProps) {
  const isAr = lang === 'ar';

  const cards: KpiCardSpec[] = [
    {
      id: 'items',
      label: isAr ? 'إجمالي الأصناف' : 'Total Items',
      value: metrics.activeItems.toLocaleString(),
      deltaText:
        metrics.totalItems > metrics.activeItems
          ? isAr
            ? `${metrics.totalItems} إجمالي`
            : `${metrics.totalItems} total`
          : isAr
          ? `+${metrics.receiptsInPeriodCount} (${periodDays}ي)`
          : `+${metrics.receiptsInPeriodCount} (${periodDays}d)`,
      deltaTone: 'teal',
      cardTintClass: 'mcc-glass-card hover:border-[#38BDF8]/55',
      iconColorClass: 'text-[#22D3EE]',
      icon: Package,
      onClick: () => onNavigateIntent({ section: 'items' }),
    },
    {
      id: 'warehouses',
      label: isAr ? 'المخازن' : 'Warehouses',
      value: metrics.activeWarehousesCount.toLocaleString(),
      deltaText: isAr
        ? `${metrics.totalWarehousesCount} مسجل`
        : `${metrics.totalWarehousesCount} active`,
      deltaTone: 'muted',
      cardTintClass: 'mcc-glass-card hover:border-[#2DD4BF]/55',
      iconColorClass: 'text-[#2DD4BF]',
      icon: WarehouseIcon,
      onClick: () => onNavigateIntent({ section: 'inventory', subTab: 'balances' }),
    },
    {
      id: 'total_stock',
      label: isAr ? 'إجمالي المخزون' : 'Total Stock',
      value: metrics.totalAvailableQuantity.toLocaleString(),
      deltaText:
        metrics.receivedInPeriodQuantity > 0
          ? isAr
            ? `+${metrics.receivedInPeriodQuantity.toLocaleString()} وارد`
            : `+${metrics.receivedInPeriodQuantity.toLocaleString()} in`
          : isAr
          ? `${metrics.totalReservedQuantity.toLocaleString()} محجوز`
          : `${metrics.totalReservedQuantity.toLocaleString()} res.`,
      deltaTone: 'teal',
      cardTintClass: 'mcc-glass-card hover:border-[#22D3EE]/55',
      iconColorClass: 'text-[#22D3EE]',
      icon: Boxes,
      onClick: () => onNavigateIntent({ section: 'inventory', subTab: 'balances' }),
    },
    {
      id: 'low_stock',
      label: isAr ? 'مخزون منخفض' : 'Low Stock',
      value: metrics.belowMinimumCount.toLocaleString(),
      deltaText:
        metrics.outOfStockCount > 0
          ? isAr
            ? `${metrics.outOfStockCount} نافد`
            : `${metrics.outOfStockCount} out`
          : isAr
          ? `${metrics.nearReorderCount} حد طلب`
          : `${metrics.nearReorderCount} reorder`,
      deltaTone: metrics.belowMinimumCount > 0 || metrics.outOfStockCount > 0 ? 'danger' : 'muted',
      cardTintClass:
        'rounded-[0.875rem] border border-amber-400/28 bg-gradient-to-br from-[#231B11]/90 via-[#0E2034]/92 to-[#08192C]/95 backdrop-blur-md hover:border-amber-400/60',
      iconColorClass: 'text-[#F59E0B]',
      icon: AlertTriangle,
      onClick: () => onNavigateIntent({ section: 'items', filterStatus: 'low_stock' }),
    },
    {
      id: 'expiring_soon',
      label: isAr ? 'قرب الانتهاء' : 'Expiring Soon',
      value: metrics.expiringSoonBatchesCount.toLocaleString(),
      deltaText:
        metrics.expiredBatchesCount > 0
          ? isAr
            ? `${metrics.expiredBatchesCount} منتهي`
            : `${metrics.expiredBatchesCount} expired`
          : isAr
          ? 'خلال 90 يوم'
          : 'Within 90d',
      deltaTone: metrics.expiredBatchesCount > 0 ? 'amber' : 'violet',
      cardTintClass:
        'rounded-[0.875rem] border border-violet-400/25 bg-gradient-to-br from-[#191834]/90 via-[#0C2038]/92 to-[#08192C]/95 backdrop-blur-md hover:border-violet-400/55',
      iconColorClass: 'text-[#A78BFA]',
      icon: CalendarClock,
      onClick: () => onNavigateIntent({ section: 'inventory', subTab: 'balances' }),
    },
  ];

  const deltaToneClass: Record<KpiCardSpec['deltaTone'], string> = {
    teal: 'text-[#34D399]',
    muted: 'text-slate-400',
    danger: 'text-rose-400',
    amber: 'text-amber-300',
    violet: 'text-violet-300',
  };

  return (
    <section aria-label={isAr ? 'مؤشرات الأداء الرئيسية' : 'Key Inventory Indicators'} className="h-full">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 h-full">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.id}
              type="button"
              onClick={card.onClick}
              className={`group p-3.5 text-start transition-all flex items-center gap-3 min-h-[104px] focus-visible:outline-none ${card.cardTintClass}`}
            >
              <div
                className={`w-9 h-9 rounded-lg bg-white/[0.05] border border-white/10 flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${card.iconColorClass}`}
              >
                <Icon className="w-5 h-5" />
              </div>

              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-[11px] font-medium text-slate-300 truncate leading-tight">
                  {card.label}
                </p>
                <p className="text-xl sm:text-[22px] font-bold font-mono-tabular text-white leading-tight tracking-tight truncate">
                  {card.value}
                </p>
                <p className={`text-[11px] font-mono-tabular font-semibold truncate ${deltaToneClass[card.deltaTone]}`}>
                  {card.deltaText}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
