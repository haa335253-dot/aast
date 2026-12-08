import { AlertTriangle, Bell, CheckCheck, Clock, Wrench, XCircle } from 'lucide-react';
import type { NavigationIntent, UnifiedNotification } from '../../lib/erpUiLogic';
import { UI_TEXT, type Language } from '../../lib/i18n';

interface NotificationPopoverProps {
  open: boolean;
  lang: Language;
  notifications: UnifiedNotification[];
  readIds: Set<string>;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onNavigate: (intent: Omit<NavigationIntent, 'nonce'>) => void;
  onViewAll: () => void;
  onClose: () => void;
}

export function NotificationPopover({
  open,
  lang,
  notifications,
  readIds,
  onMarkRead,
  onMarkAllRead,
  onNavigate,
  onViewAll,
  onClose,
}: NotificationPopoverProps) {
  if (!open) return null;

  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];
  const unreadCount = notifications.filter((n) => !readIds.has(n.id)).length;
  const preview = notifications.slice(0, 8);

  return (
    <div
      className="fixed inset-0 z-40 no-print"
      onClick={onClose}
    >
      <div
        className="absolute top-16 end-4 sm:end-6 w-[360px] max-w-[calc(100vw-2rem)] bg-white rounded-2xl border border-[#DCE4EE] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[#DCE4EE] flex items-center justify-between gap-2 bg-[#F8FAFD]">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#0B243B]" />
            <span className="text-sm font-bold text-slate-900">
              {isAr ? 'الإشعارات والتنبيهات' : 'Alerts & Notifications'}
            </span>
            <span className="font-mono-tabular text-xs font-bold text-[#1E56A0]">
              ({unreadCount})
            </span>
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E56A0] hover:underline whitespace-nowrap"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>{t.markAllRead}</span>
            </button>
          )}
        </div>

        <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-100">
          {preview.length === 0 ? (
            <div className="py-10 px-4 text-center text-xs text-slate-500">
              {isAr ? 'لا توجد تنبيهات نشطة حاليًا.' : 'No active notifications right now.'}
            </div>
          ) : (
            preview.map((n) => {
              const isRead = readIds.has(n.id);
              const Icon =
                n.category === 'pending_actions'
                  ? Clock
                  : n.category === 'maintenance_alerts'
                  ? Wrench
                  : n.severity === 'critical'
                  ? XCircle
                  : AlertTriangle;
              const iconColor =
                n.severity === 'critical'
                  ? 'text-red-600'
                  : n.severity === 'warning'
                  ? 'text-amber-600'
                  : 'text-[#1E56A0]';

              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    onMarkRead(n.id);
                    onNavigate(n.intent);
                    onClose();
                  }}
                  className={`w-full px-4 py-3 text-start flex items-start gap-3 hover:bg-slate-50 transition-colors ${
                    isRead ? 'opacity-70 bg-white' : 'bg-[#EFF6FF]/30'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconColor}`} />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className={`text-xs ${isRead ? 'font-medium text-slate-700' : 'font-bold text-slate-900'} truncate`}>
                      {isAr ? n.titleAr : n.titleEn}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {isAr ? n.subtitleAr : n.subtitleEn}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-[#DCE4EE] bg-[#F4F7FB]">
          <button
            type="button"
            onClick={() => {
              onViewAll();
              onClose();
            }}
            className="w-full py-2 rounded-lg bg-[#0B243B] text-white text-xs font-semibold hover:bg-[#0F3D5E] transition-colors"
          >
            {t.viewAllNotifications}
          </button>
        </div>
      </div>
    </div>
  );
}
