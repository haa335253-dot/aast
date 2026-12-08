import type React from 'react';
import {
  ArrowRight,
  BarChart3,
  ClipboardCheck,
  ClipboardPlus,
  PackageCheck,
  Plus,
  Truck,
  Warehouse,
} from 'lucide-react';
import type { UserRole } from '../../types/erp';
import type { Language } from '../../lib/i18n';
import {
  getDashboardQuickActions,
  type DashboardQuickActionId,
  type NavigationIntent,
} from '../../lib/erpUiLogic';

interface DashboardQuickActionsProps {
  lang: Language;
  role: UserRole | undefined | null;
  onNavigateIntent: (intent: Omit<NavigationIntent, 'nonce'>) => void;
}

const ACTION_ICONS: Record<DashboardQuickActionId, React.ComponentType<{ className?: string }>> = {
  add_item: Plus,
  create_receipt: PackageCheck,
  direct_issue: ArrowRight,
  create_issue_request: ClipboardPlus,
  add_supplier: Truck,
  view_inventory: Warehouse,
  stock_count: ClipboardCheck,
  view_reports: BarChart3,
};

const REFERENCE_PRIORITY: DashboardQuickActionId[] = [
  'create_receipt',
  'direct_issue',
  'add_item',
  'view_inventory',
  'create_issue_request',
  'stock_count',
  'view_reports',
  'add_supplier',
];

export function DashboardQuickActions({
  lang,
  role,
  onNavigateIntent,
}: DashboardQuickActionsProps) {
  const isAr = lang === 'ar';
  const authorized = getDashboardQuickActions(role);
  if (authorized.length === 0) return null;

  const sorted = [...authorized].sort(
    (a, b) => REFERENCE_PRIORITY.indexOf(a.id) - REFERENCE_PRIORITY.indexOf(b.id)
  );
  const topFour = sorted.slice(0, 4);

  const shortTitles: Partial<Record<DashboardQuickActionId, { ar: string; en: string }>> = {
    create_receipt: { ar: 'استلام مخزون', en: 'Receive Stock' },
    direct_issue: { ar: 'صرف مخزون', en: 'Issue Stock' },
    add_item: { ar: 'إضافة صنف', en: 'Add Item' },
    view_inventory: { ar: 'المخازن', en: 'Warehouses' },
    create_issue_request: { ar: 'طلب صرف', en: 'Issue Request' },
    stock_count: { ar: 'جرد فعلي', en: 'Stock Count' },
    view_reports: { ar: 'التقارير', en: 'Reports' },
    add_supplier: { ar: 'الموردون', en: 'Suppliers' },
  };

  return (
    <section className="mcc-glass-card p-4 flex flex-col justify-between gap-3 h-full">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-white">
          {isAr ? 'إجراءات سريعة' : 'Quick Actions'}
        </h3>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 flex-1">
        {topFour.map((action) => {
          const Icon = ACTION_ICONS[action.id];
          const label = shortTitles[action.id]?.[lang] ?? (isAr ? action.labelAr : action.labelEn);
          return (
            <button
              key={action.id}
              type="button"
              onClick={() => onNavigateIntent(action.intent)}
              className="group mcc-glass-tile hover:border-[#22D3EE]/55 hover:bg-[#133252]/90 p-3 flex flex-col items-center justify-center text-center gap-2 min-h-[96px] transition-all"
            >
              <div className="w-8 h-8 rounded-lg bg-[#092038] border border-white/10 text-[#38BDF8] group-hover:text-[#22D3EE] group-hover:scale-105 flex items-center justify-center transition-all shrink-0">
                <Icon
                  className={`w-4 h-4 ${
                    action.id === 'direct_issue' && isAr ? 'rotate-180' : ''
                  }`}
                />
              </div>
              <span className="text-xs font-semibold text-slate-100 leading-tight">
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
