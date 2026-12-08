import { ArrowLeft, ArrowRight } from 'lucide-react';
import type { Language } from '../../lib/i18n';
import type { NavigationIntent, RecentActivityItem } from '../../lib/erpUiLogic';

interface DashboardRecentActivityProps {
  lang: Language;
  activities: RecentActivityItem[];
  onNavigateIntent: (intent: Omit<NavigationIntent, 'nonce'>) => void;
}

function formatCompactTime(ts: string, isAr: boolean): string {
  if (!ts) return '-';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts.slice(0, 16).replace('T', ' ');
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const timeStr = new Intl.DateTimeFormat(isAr ? 'ar-EG' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
  if (sameDay) {
    return isAr ? `اليوم، ${timeStr}` : `Today, ${timeStr}`;
  }
  const dateStr = new Intl.DateTimeFormat(isAr ? 'ar-EG' : 'en-US', {
    month: 'short',
    day: 'numeric',
  }).format(d);
  return `${dateStr}, ${timeStr}`;
}

export function DashboardRecentActivity({
  lang,
  activities,
  onNavigateIntent,
}: DashboardRecentActivityProps) {
  const isAr = lang === 'ar';
  const rows = activities.slice(0, 4);
  const ViewArrow = isAr ? ArrowLeft : ArrowRight;

  return (
    <section className="mcc-glass-card p-4 flex flex-col justify-between gap-3 h-full">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-white">
          {isAr ? 'الأنشطة الأخيرة' : 'Recent Activity'}
        </h3>
        <button
          type="button"
          onClick={() => onNavigateIntent({ section: 'inventory', subTab: 'movements' })}
          className="inline-flex items-center gap-1 text-xs font-semibold text-[#38BDF8] hover:text-[#22D3EE] transition-colors whitespace-nowrap"
        >
          <span>{isAr ? 'عرض الكل' : 'View All'}</span>
          <ViewArrow className="w-3.5 h-3.5" />
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="py-6 px-3 rounded-xl border border-dashed border-white/10 bg-white/[0.02] text-center flex-1 flex flex-col items-center justify-center">
          <p className="text-xs font-semibold text-slate-300">
            {isAr ? 'لا توجد أنشطة مسجلة حتى الآن' : 'No recent activities recorded yet'}
          </p>
        </div>
      ) : (
        <div className="space-y-2 flex-1 flex flex-col justify-center">
          {rows.map((entry, idx) => {
            const dotTone =
              entry.quantityChange && entry.quantityChange > 0
                ? 'bg-[#2DD4BF]'
                : entry.quantityChange && entry.quantityChange < 0
                ? 'bg-[#38BDF8]'
                : idx % 2 === 0
                ? 'bg-[#38BDF8]'
                : 'bg-[#2DD4BF]';

            const summary = `${isAr ? entry.operationAr : entry.operationEn} · ${
              isAr ? entry.subjectAr : entry.subjectEn
            }`;

            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => onNavigateIntent(entry.intent)}
                className="w-full py-1.5 px-2 -mx-2 rounded-lg hover:bg-white/[0.05] text-start flex items-center justify-between gap-3 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${dotTone}`} />
                  <span className="text-xs font-semibold text-white whitespace-nowrap shrink-0 max-w-[115px] truncate">
                    {entry.actorName}
                  </span>
                  <span className="text-xs text-slate-300/90 truncate">{summary}</span>
                </div>
                <span className="text-[11px] font-mono-tabular text-slate-400 whitespace-nowrap shrink-0">
                  {formatCompactTime(entry.timestamp, isAr)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
