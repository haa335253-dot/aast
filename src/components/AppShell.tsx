import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  Bell,
  Building,
  Calendar,
  ChevronDown,
  ClipboardCheck,
  ClipboardList,
  Cpu,
  FileSpreadsheet,
  FileUp,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PackageCheck,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Search,
  Settings,
  Stethoscope,
  Truck,
  User as UserIcon,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import type { NavSectionId, UserProfile } from '../types/erp';
import {
  NAV_GROUP_LABELS,
  NAV_LABELS,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  UI_TEXT,
  type Language,
  type NavGroupId,
} from '../lib/i18n';
import { canAccessSection } from '../lib/permissions';
import type { NavigationIntent, UnifiedNotification } from '../lib/erpUiLogic';
import { NotificationPopover } from './ui/NotificationPopover';
import { AastBrandMark } from './ui/AastBrandMark';

interface AppShellProps {
  lang: Language;
  onToggleLang: () => void;
  activeSection: NavSectionId;
  onSelectSection: (section: NavSectionId) => void;
  userProfile: UserProfile;
  notificationCount: number;
  hospitalLogoDataUrl?: string | null;
  lastRefreshedAt?: string | null;
  onOpenSearch?: () => void;
  notifications?: UnifiedNotification[];
  readNotificationIds?: Set<string>;
  onMarkNotificationRead?: (id: string) => void;
  onMarkAllNotificationsRead?: () => void;
  onNavigateWithIntent?: (intent: Omit<NavigationIntent, 'nonce'>) => void;
  onSignOut: () => Promise<void>;
  children: React.ReactNode;
}

const NAV_GROUPS: Array<{
  groupId: NavGroupId;
  items: Array<{
    id: NavSectionId;
    icon: React.ComponentType<{ className?: string }>;
  }>;
}> = [
  {
    groupId: 'home',
    items: [
      { id: 'dashboard', icon: LayoutDashboard },
      { id: 'notifications', icon: Bell },
    ],
  },
  {
    groupId: 'catalog',
    items: [
      { id: 'items', icon: Package },
      { id: 'inventory', icon: Warehouse },
    ],
  },
  {
    groupId: 'operations',
    items: [
      { id: 'receiving', icon: PackageCheck },
      { id: 'issue_requests', icon: ClipboardList },
      { id: 'direct_issue', icon: ArrowUpRight },
      { id: 'returns', icon: RotateCcw },
    ],
  },
  {
    groupId: 'control',
    items: [
      { id: 'stock_count', icon: ClipboardCheck },
      { id: 'equipment', icon: Stethoscope },
      { id: 'departments', icon: Building },
      { id: 'suppliers', icon: Truck },
    ],
  },
  {
    groupId: 'admin',
    items: [
      { id: 'reports', icon: BarChart3 },
      { id: 'users', icon: Users },
      { id: 'excel_import', icon: FileSpreadsheet },
      { id: 'pdf_import', icon: FileUp },
      { id: 'settings', icon: Settings },
    ],
  },
];

function getTimeGreeting(date: Date, isAr: boolean): string {
  const hour = date.getHours();
  if (hour < 12) return isAr ? 'صباح الخير' : 'Good Morning';
  if (hour < 18) return isAr ? 'مساء الخير' : 'Good Afternoon';
  return isAr ? 'مساء الخير' : 'Good Evening';
}

export function AppShell({
  lang,
  onToggleLang,
  activeSection,
  onSelectSection,
  userProfile,
  notificationCount,
  hospitalLogoDataUrl,
  onOpenSearch,
  notifications = [],
  readNotificationIds = new Set(),
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onNavigateWithIntent,
  onSignOut,
  children,
}: AppShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('aast_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [now, setNow] = useState<Date>(() => new Date());

  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('aast_sidebar_collapsed', String(collapsed));
    } catch {
      // ignore local UI preference error
    }
  }, [collapsed]);

  const displayName = isAr
    ? userProfile.full_name_ar || userProfile.full_name_en || userProfile.email
    : userProfile.full_name_en || userProfile.full_name_ar || userProfile.email;

  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase();

  const visibleGroups = NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((item) => canAccessSection(userProfile.role, item.id)),
  })).filter((g) => g.items.length > 0);

  const dateLine = useMemo(
    () =>
      new Intl.DateTimeFormat(isAr ? 'ar-EG' : 'en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(now),
    [now, isAr]
  );

  const weekdayLine = useMemo(
    () =>
      new Intl.DateTimeFormat(isAr ? 'ar-EG' : 'en-US', {
        weekday: 'long',
      }).format(now),
    [now, isAr]
  );

  const clockLine = useMemo(
    () =>
      new Intl.DateTimeFormat(isAr ? 'ar-EG' : 'en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }).format(now),
    [now, isAr]
  );

  const greeting = getTimeGreeting(now, isAr);

  const renderSidebarContent = (isCompact: boolean) => (
    <div className="flex flex-col h-full bg-[#051628]/95 text-slate-200 border-e border-white/10 select-none">
      {/* Centered Architectural Brand Header Matching Reference */}
      <div className="px-3.5 py-4 flex items-center justify-between border-b border-white/10 shrink-0">
        <div
          className={`flex flex-col items-center justify-center min-w-0 ${
            isCompact ? 'w-full' : 'flex-1'
          }`}
        >
          {hospitalLogoDataUrl ? (
            <div className="flex items-center gap-2">
              <img
                src={hospitalLogoDataUrl}
                alt={isAr ? 'شعار مستشفى الأكاديمية' : 'AAST Hospital Logo'}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-lg object-contain border border-white/20 bg-white p-0.5 shrink-0"
              />
              {!isCompact && (
                <div className="text-start min-w-0">
                  <p className="text-sm font-extrabold text-white tracking-tight truncate">
                    AAST
                  </p>
                  <p className="text-[11px] text-slate-300 truncate">
                    {isAr ? 'مخازن المستشفى' : 'Hospital Inventory'}
                  </p>
                </div>
              )}
            </div>
          ) : isCompact ? (
            <span className="text-sm font-extrabold tracking-wider text-[#22D3EE]">
              AAST
            </span>
          ) : (
            <AastBrandMark
              size="sm"
              subtitle={isAr ? 'مخازن المستشفى' : 'Hospital Inventory'}
            />
          )}
        </div>

        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-slate-300 hover:bg-white/10 shrink-0"
          aria-label={t.close}
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Primary Sidebar Navigation with Cyan-Sky Gradient Active Pill */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-3" aria-label="Main Navigation">
        {visibleGroups.map((group) => (
          <div key={group.groupId} className="space-y-1">
            {!isCompact && (
              <p className="px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400/70 truncate">
                {NAV_GROUP_LABELS[group.groupId][lang]}
              </p>
            )}
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              const label = NAV_LABELS[item.id][lang];
              return (
                <button
                  key={item.id}
                  type="button"
                  title={isCompact ? label : undefined}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => {
                    onSelectSection(item.id);
                    setSidebarOpen(false);
                  }}
                  className={`w-full flex items-center ${
                    isCompact ? 'justify-center px-2' : 'justify-between px-3'
                  } gap-2.5 py-2 min-h-[38px] rounded-lg text-[13px] font-medium transition-all ${
                    isActive
                      ? 'mcc-sidebar-active text-white font-semibold'
                      : 'text-slate-300/90 hover:bg-white/8 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-white' : 'text-slate-400'
                      }`}
                    />
                    {!isCompact && <span className="truncate">{label}</span>}
                  </span>
                  {!isCompact && item.id === 'notifications' && notificationCount > 0 && (
                    <span
                      className={`text-[11px] font-mono-tabular px-1.5 py-0.5 rounded-full font-bold ${
                        isActive
                          ? 'bg-white/25 text-white'
                          : 'bg-red-500/20 text-red-300'
                      }`}
                    >
                      {notificationCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Bottom Medical Command Center v1.0.0 Badge + Rail Controls */}
      <div className="p-2.5 border-t border-white/10 bg-[#041220] space-y-2 shrink-0">
        {!isCompact && (
          <div className="rounded-xl bg-[#092038] border border-[#38BDF8]/15 px-3 py-2.5 flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-[#0D2E4E] text-[#22D3EE] flex items-center justify-center shrink-0">
              <Cpu className="w-4 h-4" />
            </div>
            <div className="min-w-0 leading-tight">
              <p className="text-[11px] font-bold text-white truncate">
                {isAr ? 'مركز القيادة الطبية' : 'Medical Command'}
              </p>
              <p className="text-[10px] text-slate-400 font-mono-tabular truncate">
                {isAr ? 'الإصدار v1.0.0' : 'Center v1.0.0'}
              </p>
            </div>
          </div>
        )}

        <div className={`flex items-center gap-1.5 ${isCompact ? 'flex-col' : ''}`}>
          <button
            type="button"
            onClick={() => setCollapsed((p) => !p)}
            className="hidden lg:flex flex-1 items-center justify-center gap-1.5 px-2.5 py-2 min-h-[36px] rounded-lg border border-white/10 bg-white/5 text-[11px] font-semibold text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
            aria-label={collapsed ? t.expandSidebar : t.collapseSidebar}
            title={collapsed ? t.expandSidebar : t.collapseSidebar}
          >
            {collapsed ? (
              <PanelLeftOpen className="w-3.5 h-3.5 rtl:rotate-180" />
            ) : (
              <PanelLeftClose className="w-3.5 h-3.5 rtl:rotate-180" />
            )}
            {!isCompact && <span>{collapsed ? t.expandSidebar : t.collapseSidebar}</span>}
          </button>

          <button
            type="button"
            onClick={onSignOut}
            title={t.signOut}
            aria-label={t.signOut}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 min-h-[36px] rounded-lg border border-white/10 bg-white/5 text-[11px] font-semibold text-slate-300 hover:bg-red-500/20 hover:text-red-200 hover:border-red-400/30 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen mcc-midnight-canvas text-white flex overflow-x-clip">
      {/* Desktop Collapsible Command Rail */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-[width] duration-200 no-print ${
          collapsed ? 'w-[72px]' : 'w-[248px]'
        }`}
      >
        {renderSidebarContent(collapsed)}
      </aside>

      {/* Mobile / Tablet Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-[#030D18]/75 backdrop-blur-xs"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="relative z-50 w-[256px] max-w-[85vw] h-full shadow-2xl">
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Main Content Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Reference Top Command Bar */}
        <header className="h-16 bg-[#06182B]/92 backdrop-blur-md border-b border-white/10 px-4 sm:px-6 flex items-center justify-between gap-3 sticky top-0 z-30 no-print">
          {/* Start: Hamburger + User Greeting + Role */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 min-h-[40px] min-w-[40px] rounded-lg border border-white/15 bg-white/5 text-slate-200 hover:bg-white/10 flex items-center justify-center shrink-0"
              aria-label={isAr ? 'فتح القائمة الجانبية' : 'Open navigation menu'}
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="hidden sm:flex w-9 h-9 rounded-full border border-white/20 bg-white/5 text-slate-200 items-center justify-center shrink-0">
              <UserIcon className="w-4 h-4 text-[#38BDF8]" />
            </div>

            <div className="min-w-0">
              <p className="text-sm sm:text-[15px] font-bold text-white truncate leading-tight">
                {greeting}, {displayName}
              </p>
              <p className="text-[11px] text-slate-300/80 truncate leading-tight mt-0.5">
                {ROLE_LABELS[userProfile.role][lang]}
                {activeSection !== 'dashboard'
                  ? ` · ${NAV_LABELS[activeSection][lang]}`
                  : ''}
              </p>
            </div>
          </div>

          {/* Center: Calendar + Date & Weekday */}
          <div className="hidden md:flex items-center gap-2.5 text-start shrink-0">
            <Calendar className="w-4 h-4 text-[#38BDF8] shrink-0" />
            <div className="leading-tight">
              <p className="text-xs font-semibold text-white font-mono-tabular">
                {dateLine}
              </p>
              <p className="text-[11px] text-slate-400">{weekdayLine}</p>
            </div>
          </div>

          {/* End: System Online + Clock Capsule | Search | Bell | Lang | Avatar */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <div className="hidden xl:inline-flex items-center gap-3 px-3.5 py-1.5 rounded-full bg-[#092138] border border-white/12">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#34D399]">
                <span className="w-2 h-2 rounded-full bg-[#10B981]" />
                <span>{isAr ? 'النظام متصل' : 'System Online'}</span>
              </span>
              <span className="h-3.5 w-px bg-white/15" aria-hidden="true" />
              <span className="text-xs font-mono-tabular font-semibold text-white">
                {clockLine}
              </span>
            </div>

            {onOpenSearch && (
              <button
                type="button"
                onClick={onOpenSearch}
                className="inline-flex items-center gap-2 px-2.5 sm:px-3 py-2 min-h-[38px] rounded-full border border-white/12 bg-white/5 hover:bg-white/12 text-xs text-slate-200 transition-colors whitespace-nowrap"
                aria-label={t.globalSearchPlaceholder}
                title={`${t.globalSearchPlaceholder} (${t.searchShortcut})`}
              >
                <Search className="w-4 h-4 text-[#38BDF8] shrink-0" />
                <kbd className="hidden 2xl:inline-block px-1.5 py-0.5 text-[10px] font-mono-tabular bg-white/10 rounded text-slate-300">
                  {t.searchShortcut}
                </kbd>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (notifications.length > 0 && onNavigateWithIntent) {
                  setNotifOpen((p) => !p);
                  setUserMenuOpen(false);
                } else {
                  onSelectSection('notifications');
                }
              }}
              className="relative w-9 h-9 rounded-full border border-white/12 bg-white/5 hover:bg-white/12 text-slate-200 transition-colors flex items-center justify-center shrink-0"
              aria-label={NAV_LABELS.notifications[lang]}
            >
              <Bell className="w-4 h-4" />
              {notificationCount > 0 && (
                <span className="absolute -top-1 -end-1 min-w-[17px] h-[17px] px-1 rounded-full bg-red-600 text-white text-[10px] font-mono-tabular font-bold flex items-center justify-center shadow-sm">
                  {notificationCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onToggleLang}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-full border border-white/12 bg-white/5 hover:bg-white/12 text-xs font-semibold text-slate-100 transition-colors whitespace-nowrap shrink-0"
              aria-label={isAr ? 'Switch to English' : 'التبديل للعربية'}
            >
              <Globe className="w-3.5 h-3.5 text-[#22D3EE]" />
              <span>{isAr ? 'EN' : 'عربي'}</span>
            </button>

            {/* User Profile Popover Trigger */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setUserMenuOpen((p) => !p);
                  setNotifOpen(false);
                }}
                className="inline-flex items-center gap-1.5 ps-1 pe-2 py-1 min-h-[38px] rounded-full border border-white/15 bg-[#0B233B] hover:bg-[#102E4C] transition-colors"
                aria-expanded={userMenuOpen}
                aria-label={displayName}
              >
                <div className="w-7 h-7 rounded-full bg-gradient-to-br from-[#0EA5E9] to-[#14B8A6] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  {initials || 'A'}
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-slate-300 shrink-0" />
              </button>

              {userMenuOpen && (
                <div className="fixed inset-0 z-40" onClick={() => setUserMenuOpen(false)}>
                  <div
                    className="absolute top-16 end-4 sm:end-6 w-72 bg-[#081C31] text-white rounded-xl border border-[#38BDF8]/25 shadow-2xl p-4 space-y-3"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="space-y-1 pb-3 border-b border-white/10">
                      <p className="text-sm font-bold text-white">{displayName}</p>
                      <p className="text-xs font-semibold text-[#22D3EE]">
                        {ROLE_LABELS[userProfile.role][lang]}
                        {userProfile.departments
                          ? ` · ${
                              isAr
                                ? userProfile.departments.name_ar
                                : userProfile.departments.name_en
                            }`
                          : ''}
                      </p>
                      <p className="text-[11px] text-slate-300 leading-relaxed">
                        {ROLE_DESCRIPTIONS[userProfile.role][lang]}
                      </p>
                      <p className="text-[11px] font-mono-tabular text-slate-400 pt-1">
                        {userProfile.email}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        onSignOut();
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[40px] rounded-lg border border-red-400/30 bg-red-500/15 text-xs font-bold text-red-200 hover:bg-red-500/25 transition-colors"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>{t.signOut}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-3.5 sm:p-5 max-w-[1440px] w-full mx-auto">
          {activeSection === 'dashboard' ? (
            children
          ) : (
            <div className="bg-[#F4F7FB] text-slate-900 rounded-2xl border border-white/15 p-4 sm:p-5 shadow-2xl">
              {children}
            </div>
          )}
        </main>
      </div>

      {onNavigateWithIntent && onMarkNotificationRead && onMarkAllNotificationsRead && (
        <NotificationPopover
          open={notifOpen}
          lang={lang}
          notifications={notifications}
          readIds={readNotificationIds}
          onMarkRead={onMarkNotificationRead}
          onMarkAllRead={onMarkAllNotificationsRead}
          onNavigate={onNavigateWithIntent}
          onViewAll={() => onSelectSection('notifications')}
          onClose={() => setNotifOpen(false)}
        />
      )}
    </div>
  );
}
