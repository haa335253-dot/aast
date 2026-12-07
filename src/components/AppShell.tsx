import React, { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  Bell,
  Building,
  Building2,
  ChevronDown,
  ClipboardCheck,
  ClipboardList,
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

  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];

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

  const renderSidebarContent = (isCompact: boolean) => (
    <div className="flex flex-col h-full bg-white border-e border-slate-200 select-none">
      {/* Brand Area */}
      <div className="h-16 px-3.5 flex items-center justify-between border-b border-slate-200 shrink-0">
        <div className={`flex items-center gap-2.5 min-w-0 ${isCompact ? 'justify-center w-full' : ''}`}>
          {hospitalLogoDataUrl ? (
            <img
              src={hospitalLogoDataUrl}
              alt={isAr ? 'شعار مستشفى الأكاديمية' : 'AAST Hospital Logo'}
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-lg object-contain border border-slate-200 bg-white p-0.5 shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-lg bg-[#0F3D5E] text-white flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
          )}
          {!isCompact && (
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 truncate">
                {isAr ? 'مخازن مستشفى الأكاديمية' : 'AAST Hospital ERP'}
              </p>
              <p className="text-[11px] text-slate-500 truncate">{t.centralWarehouse}</p>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
          aria-label={t.close}
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Grouped Navigation */}
      <nav className="flex-1 overflow-y-auto p-2.5 space-y-4" aria-label="Main Navigation">
        {visibleGroups.map((group) => (
          <div key={group.groupId} className="space-y-1">
            {!isCompact && (
              <p className="px-2.5 text-[11px] font-bold text-slate-400 truncate">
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
                  onClick={() => {
                    onSelectSection(item.id);
                    setSidebarOpen(false);
                  }}
                  className={`w-full flex items-center ${
                    isCompact ? 'justify-center px-2' : 'justify-between px-3'
                  } gap-2 py-2.5 min-h-[40px] rounded-lg text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-[#0F3D5E] text-white'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-500'}`} />
                    {!isCompact && <span className="truncate">{label}</span>}
                  </span>
                  {!isCompact && item.id === 'notifications' && notificationCount > 0 && (
                    <span
                      className={`text-xs font-mono-tabular px-1.5 py-0.5 rounded font-bold ${
                        isActive ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'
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

      {/* Collapse Toggle + Compact Account Footer */}
      <div className="p-2.5 border-t border-slate-200 bg-slate-50/70 space-y-2 shrink-0">
        <button
          type="button"
          onClick={() => setCollapsed((p) => !p)}
          className="hidden lg:flex w-full items-center justify-center gap-2 px-2.5 py-2 min-h-[38px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors"
          aria-label={collapsed ? t.expandSidebar : t.collapseSidebar}
        >
          {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          {!isCompact && <span>{collapsed ? t.expandSidebar : t.collapseSidebar}</span>}
        </button>

        {!isCompact ? (
          <button
            type="button"
            onClick={onSignOut}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-red-50 hover:text-red-700 hover:border-red-200 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t.signOut}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onSignOut}
            title={t.signOut}
            aria-label={t.signOut}
            className="w-full flex items-center justify-center p-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-red-50 hover:text-red-700"
          >
            <LogOut className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-[width] duration-200 no-print ${
          collapsed ? 'w-[72px]' : 'w-[272px]'
        }`}
      >
        {renderSidebarContent(collapsed)}
      </aside>

      {/* Mobile / Tablet Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex no-print">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setSidebarOpen(false)} />
          <aside className="relative z-50 w-[272px] max-w-[85vw] h-full">
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30 no-print">
          {/* Breadcrumb + Mobile Menu */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 min-h-[40px] min-w-[40px] rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 flex items-center justify-center"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs text-slate-500 truncate">
                <span className="truncate">{t.centralWarehouse}</span>
                <span aria-hidden="true">/</span>
                <span className="truncate font-semibold text-[#1E56A0]">
                  {NAV_LABELS[activeSection][lang]}
                </span>
              </div>
              <h1 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                {NAV_LABELS[activeSection][lang]}
              </h1>
            </div>
          </div>

          {/* Global Search + Utilities + User Menu */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {onOpenSearch && (
              <button
                type="button"
                onClick={onOpenSearch}
                className="inline-flex items-center gap-2 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 hover:bg-white text-xs text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap"
                aria-label={t.globalSearchPlaceholder}
              >
                <Search className="w-4 h-4 text-[#1E56A0] shrink-0" />
                <span className="hidden md:inline max-w-[190px] truncate">
                  {t.globalSearchPlaceholder}
                </span>
                <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono-tabular bg-white border border-slate-200 rounded text-slate-500">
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
              className="relative p-2 min-h-[40px] min-w-[40px] rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors flex items-center justify-center"
              aria-label={NAV_LABELS.notifications[lang]}
            >
              <Bell className="w-4 h-4" />
              {notificationCount > 0 && (
                <span className="absolute -top-1 -end-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-mono-tabular font-bold flex items-center justify-center">
                  {notificationCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onToggleLang}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Globe className="w-4 h-4 text-[#0F3D5E]" />
              <span>{isAr ? 'English' : 'العربية'}</span>
            </button>

            {/* User Profile Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setUserMenuOpen((p) => !p);
                  setNotifOpen(false);
                }}
                className="inline-flex items-center gap-2 px-2.5 py-1.5 min-h-[40px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 transition-colors"
                aria-expanded={userMenuOpen}
              >
                <div className="w-7 h-7 rounded-md bg-[#0F3D5E] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  {initials || 'U'}
                </div>
                <div className="hidden xl:block text-start min-w-0 max-w-[140px]">
                  <p className="text-xs font-bold text-slate-900 truncate">{displayName}</p>
                  <p className="text-[10px] text-slate-500 truncate">
                    {ROLE_LABELS[userProfile.role][lang]}
                  </p>
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>

              {userMenuOpen && (
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setUserMenuOpen(false)}
                >
                  <div
                    className="absolute top-16 end-4 sm:end-6 w-72 bg-white rounded-xl border border-slate-200 shadow-xl p-4 space-y-3"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="space-y-1 pb-3 border-b border-slate-200">
                      <p className="text-sm font-bold text-slate-900">{displayName}</p>
                      <p className="text-xs font-semibold text-[#1E56A0]">
                        {ROLE_LABELS[userProfile.role][lang]}
                      </p>
                      <p className="text-[11px] text-slate-500 leading-relaxed">
                        {ROLE_DESCRIPTIONS[userProfile.role][lang]}
                      </p>
                      <p className="text-[11px] font-mono-tabular text-slate-500 pt-1">
                        {userProfile.email}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        onSignOut();
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[40px] rounded-lg border border-red-200 bg-red-50 text-xs font-bold text-red-700 hover:bg-red-100 transition-colors"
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

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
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
