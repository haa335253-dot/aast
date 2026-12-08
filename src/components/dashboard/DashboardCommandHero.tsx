import { RefreshCw } from 'lucide-react';
import type { NavSectionId, UserProfile, Warehouse } from '../../types/erp';
import type { DashboardMetrics } from '../../lib/inventoryRules';
import type { NavigationIntent, StockHealthBreakdown } from '../../lib/erpUiLogic';
import { UI_TEXT, type Language } from '../../lib/i18n';

interface RoleFocusSpec {
  title: string;
  subtitle: string;
  actionLabel: string;
  target: NavSectionId;
}

interface DashboardCommandHeroProps {
  lang: Language;
  userProfile?: UserProfile;
  centralWarehouse?: Warehouse;
  displayName: string;
  todayFormatted: string;
  lastRefreshedAt?: string | null;
  periodDays: 7 | 30 | 90;
  refreshing: boolean;
  onPeriodChange: (days: 7 | 30 | 90) => void;
  onRefresh?: () => Promise<void>;
  metrics: DashboardMetrics;
  health: StockHealthBreakdown;
  assetsCount: number;
  maintenanceDueCount: number;
  roleFocus: RoleFocusSpec;
  onNavigate: (section: NavSectionId) => void;
  onNavigateIntent: (intent: Omit<NavigationIntent, 'nonce'>) => void;
}

export function DashboardCommandHero({
  lang,
  periodDays,
  refreshing,
  onPeriodChange,
  onRefresh,
}: DashboardCommandHeroProps) {
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];

  return (
    <section className="mcc-glass-card relative overflow-hidden p-4 sm:p-5 flex flex-col justify-between min-h-[126px] h-full">
      {/* Operating Room Monitors + EKG Trace Vector Background Matching Reference */}
      <div
        dir="ltr"
        className="pointer-events-none absolute inset-y-0 end-0 w-[58%] opacity-55 overflow-hidden"
        aria-hidden="true"
      >
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 80% 85% at 75% 45%, rgba(56, 189, 248, 0.22) 0%, rgba(14, 165, 233, 0.06) 55%, transparent 80%)',
          }}
        />
        <svg viewBox="0 0 360 140" preserveAspectRatio="xMidYMid slice" className="w-full h-full">
          <defs>
            <linearGradient id="heroMonitorGlow" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#081E34" stopOpacity="0" />
              <stop offset="45%" stopColor="#38BDF8" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#22D3EE" stopOpacity="0.22" />
            </linearGradient>
          </defs>
          {/* Surgical overhead lights */}
          <ellipse cx="220" cy="18" rx="46" ry="12" fill="#BAE6FD" fillOpacity="0.22" />
          <ellipse cx="298" cy="24" rx="34" ry="10" fill="#7DD3FC" fillOpacity="0.18" />
          {/* Telemetry monitors silhouette */}
          <rect x="180" y="42" width="54" height="36" rx="4" fill="#0D2D4C" stroke="#38BDF8" strokeOpacity="0.4" />
          <rect x="242" y="34" width="66" height="44" rx="4" fill="#0D2D4C" stroke="#22D3EE" strokeOpacity="0.45" />
          <rect x="315" y="46" width="38" height="32" rx="4" fill="#0D2D4C" stroke="#38BDF8" strokeOpacity="0.35" />
          {/* Glowing EKG wave across the center */}
          <path
            d="M 10 88 L 112 88 L 126 88 L 136 68 L 146 112 L 158 50 L 170 104 L 180 78 L 190 88 L 360 88"
            fill="none"
            stroke="#22D3EE"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect x="0" y="0" width="360" height="140" fill="url(#heroMonitorGlow)" opacity="0.25" />
        </svg>
      </div>

      {/* Left / Start Fade Overlay for High Text Contrast */}
      <div
        className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#081A2E]/95 via-[#081A2E]/70 to-transparent rtl:bg-gradient-to-l"
        aria-hidden="true"
      />

      <div className="relative z-10 flex flex-col justify-between gap-3 h-full">
        <div className="space-y-1 max-w-[330px]">
          <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight leading-snug">
            {isAr ? 'مركز القيادة الطبية' : 'Medical Command Center'}
          </h2>
          <p className="text-xs text-slate-300/90 leading-relaxed">
            {isAr
              ? 'ذكاء مخزني لحظي لإمداد المستشفى ورعاية صحية أفضل'
              : 'Real-time inventory intelligence for better healthcare'}
          </p>
        </div>

        {/* Compact Period Switcher + Refresh Controls */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <div
            className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#051424]/80 border border-white/10"
            role="group"
            aria-label={isAr ? 'الفترة الزمنية' : 'Analytics time period'}
          >
            {([7, 30, 90] as const).map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => onPeriodChange(days)}
                className={`px-2.5 py-1 min-h-[28px] text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  periodDays === days
                    ? 'bg-[#0EA5E9] text-white shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {isAr ? `${days}ي` : `${days}d`}
              </button>
            ))}
          </div>

          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              title={t.refresh}
              aria-label={t.refresh}
              className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[28px] rounded-lg border border-white/10 bg-[#051424]/75 hover:bg-white/10 text-[11px] font-medium text-slate-200 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3 h-3 text-[#22D3EE] ${refreshing ? 'animate-spin' : ''}`} />
              <span>{t.refresh}</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
