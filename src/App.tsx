import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  onAuthStateChanged,
  signOut,
  type User,
} from 'firebase/auth';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import type {
  ApprovalHistoryRecord,
  Asset,
  AssetMaintenance,
  AssetMovement,
  AuditLog,
  Department,
  HospitalSettings,
  ImportBatch,
  InventoryBalance,
  InventoryBatch,
  InventoryCount,
  IssueRequest,
  Item,
  ItemCategoryRecord,
  NavSectionId,
  PdfImportBatch,
  StockAdjustment,
  StockIssue,
  StockMovement,
  StockReceipt,
  StockReservation,
  StockReturn,
  StorageLocation,
  Supplier,
  UserProfile,
  Warehouse,
} from './types/erp';
import { AlertTriangle, RefreshCw, WifiOff } from 'lucide-react';
import {
  db,
  firebaseAuth,
  firebaseConfigValid,
  handleFirestoreError,
  OperationType,
  testConnection,
} from './lib/firebaseClient';
import { classifyFirebaseError, formatFirebaseError } from './lib/firebaseError';
import {
  ensureBootstrappedAdminProfile,
  ensureBootstrapSeeded,
  fetchHospitalSettings,
  fetchUserProfileByUid,
  loadAllErpData,
} from './lib/erpDataService';
import type { Language } from './lib/i18n';
import { canAccessSection } from './lib/permissions';
import {
  buildUnifiedNotifications,
  type GlobalSearchDataset,
  type NavigationIntent,
} from './lib/erpUiLogic';
import { recordAuditLog } from './lib/auditService';
import { ToastBanner, type ToastMessage } from './components/ToastBanner';
import { AuthAndSetupView } from './components/AuthAndSetupView';
import { AppShell } from './components/AppShell';
import { GlobalSearchModal } from './components/ui/GlobalSearchModal';

import { DashboardView } from './components/DashboardView';

function isDynamicImportError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('Loading chunk') ||
    msg.includes('ChunkLoadError')
  );
}

function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      const mod = await factory();
      try {
        sessionStorage.removeItem('aast_chunk_reload_at');
      } catch {
        // ignore storage errors
      }
      return mod;
    } catch (firstErr) {
      if (!isDynamicImportError(firstErr)) throw firstErr;
      await new Promise((r) => setTimeout(r, 250));
      try {
        const mod = await factory();
        return mod;
      } catch (secondErr) {
        if (typeof window !== 'undefined' && isDynamicImportError(secondErr)) {
          try {
            const lastReload = Number(sessionStorage.getItem('aast_chunk_reload_at') || '0');
            if (Date.now() - lastReload > 15000) {
              sessionStorage.setItem('aast_chunk_reload_at', String(Date.now()));
              window.location.reload();
              return new Promise<{ default: T }>(() => {});
            }
          } catch {
            // fall through to ErrorBoundary
          }
        }
        throw secondErr;
      }
    }
  });
}

const ItemsView = lazyWithRetry(() =>
  import('./components/ItemsView').then((m) => ({ default: m.ItemsView }))
);
const InventoryView = lazyWithRetry(() =>
  import('./components/InventoryView').then((m) => ({ default: m.InventoryView }))
);
const StockReceivingView = lazyWithRetry(() =>
  import('./components/StockReceivingView').then((m) => ({ default: m.StockReceivingView }))
);
const IssueRequestsView = lazyWithRetry(() =>
  import('./components/IssueRequestsView').then((m) => ({ default: m.IssueRequestsView }))
);
const StockIssuingView = lazyWithRetry(() =>
  import('./components/StockIssuingView').then((m) => ({ default: m.StockIssuingView }))
);
const ReturnsView = lazyWithRetry(() =>
  import('./components/ReturnsView').then((m) => ({ default: m.ReturnsView }))
);
const StockCountAndAdjustmentsView = lazyWithRetry(() =>
  import('./components/StockCountAndAdjustmentsView').then((m) => ({
    default: m.StockCountAndAdjustmentsView,
  }))
);
const EquipmentAssetsView = lazyWithRetry(() =>
  import('./components/EquipmentAssetsView').then((m) => ({ default: m.EquipmentAssetsView }))
);
const DepartmentsView = lazyWithRetry(() =>
  import('./components/DepartmentsView').then((m) => ({ default: m.DepartmentsView }))
);
const SuppliersView = lazyWithRetry(() =>
  import('./components/SuppliersView').then((m) => ({ default: m.SuppliersView }))
);
const ReportsView = lazyWithRetry(() =>
  import('./components/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const NotificationsView = lazyWithRetry(() =>
  import('./components/NotificationsView').then((m) => ({ default: m.NotificationsView }))
);
const UsersAndAuditView = lazyWithRetry(() =>
  import('./components/UsersAndAuditView').then((m) => ({ default: m.UsersAndAuditView }))
);
const ExcelImportView = lazyWithRetry(() =>
  import('./components/ExcelImportView').then((m) => ({ default: m.ExcelImportView }))
);
const PdfImportView = lazyWithRetry(() =>
  import('./components/PdfImportView').then((m) => ({ default: m.PdfImportView }))
);
const SettingsView = lazyWithRetry(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);

interface DataLoadErrorState {
  message: string;
  isNetwork: boolean;
}

const READ_NOTIFICATIONS_STORAGE_KEY = 'aast_read_notifications';

export default function App() {
  const [lang, setLang] = useState<Language>('ar');
  const [activeSection, setActiveSection] = useState<NavSectionId>('dashboard');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [navigationIntent, setNavigationIntent] = useState<NavigationIntent | null>(null);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);
  const [readNotificationIds, setReadNotificationIds] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem(READ_NOTIFICATIONS_STORAGE_KEY);
      if (saved) return new Set(JSON.parse(saved) as string[]);
    } catch {
      // ignore UI preference storage errors
    }
    return new Set<string>();
  });

  const [bootLoading, setBootLoading] = useState(true);
  const [authReady, setAuthReady] = useState(false);
  const [firebaseReady, setFirebaseReady] = useState(firebaseConfigValid);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [authError, setAuthError] = useState('');
  const [dataError, setDataError] = useState<DataLoadErrorState | null>(null);
  const [retryingData, setRetryingData] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // ERP Data State (100% from Firebase Cloud Firestore)
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [storageLocations, setStorageLocations] = useState<StorageLocation[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [balances, setBalances] = useState<InventoryBalance[]>([]);
  const [batches, setBatches] = useState<InventoryBatch[]>([]);
  const [receipts, setReceipts] = useState<StockReceipt[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [importBatches, setImportBatches] = useState<ImportBatch[]>([]);
  const [itemCategories, setItemCategories] = useState<ItemCategoryRecord[]>([]);
  const [pdfImportBatches, setPdfImportBatches] = useState<PdfImportBatch[]>([]);

  // Phase 2 ERP Data State
  const [issueRequests, setIssueRequests] = useState<IssueRequest[]>([]);
  const [reservations, setReservations] = useState<StockReservation[]>([]);
  const [stockIssues, setStockIssues] = useState<StockIssue[]>([]);
  const [stockReturns, setStockReturns] = useState<StockReturn[]>([]);
  const [inventoryCounts, setInventoryCounts] = useState<InventoryCount[]>([]);
  const [stockAdjustments, setStockAdjustments] = useState<StockAdjustment[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [assetMovements, setAssetMovements] = useState<AssetMovement[]>([]);
  const [assetMaintenances, setAssetMaintenances] = useState<AssetMaintenance[]>([]);
  const [approvalHistory, setApprovalHistory] = useState<ApprovalHistoryRecord[]>([]);
  const [hospitalSettings, setHospitalSettings] = useState<HospitalSettings | null>(null);

  const [preselectedIssueRequest, setPreselectedIssueRequest] = useState<IssueRequest | null>(null);
  const loginAuditLoggedRef = useRef<string | null>(null);

  const notify = useCallback(
    (type: 'success' | 'error' | 'warning', message: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, type, message }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 5000);
    },
    []
  );

  // Sync HTML direction and language
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  // Global Cmd+K / Ctrl+K shortcut for Global Search
  useEffect(() => {
    if (!userProfile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setGlobalSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [userProfile]);

  const toggleLang = () => setLang((prev) => (prev === 'ar' ? 'en' : 'ar'));

  const loadHospitalSettingsOnly = useCallback(async () => {
    try {
      const settings = await fetchHospitalSettings();
      setHospitalSettings(settings);
    } catch (err) {
      console.error('[AAST ERP] Hospital settings request failed:', err);
    }
  }, []);

  const loadAllErpDataForProfile = useCallback(
    async (profile: UserProfile) => {
      try {
        const [snapshot, settings] = await Promise.all([
          loadAllErpData(profile),
          fetchHospitalSettings(),
        ]);
        setWarehouses(snapshot.warehouses);
        setStorageLocations(snapshot.storageLocations);
        setDepartments(snapshot.departments);
        setSuppliers(snapshot.suppliers);
        setItems(snapshot.items);
        setBalances(snapshot.balances);
        setBatches(snapshot.batches);
        setReceipts(snapshot.receipts);
        setMovements(snapshot.movements);
        setAuditLogs(snapshot.auditLogs);
        setUsers(snapshot.userProfiles);
        setImportBatches(snapshot.importBatches);
        setIssueRequests(snapshot.issueRequests);
        setReservations(snapshot.reservations);
        setStockIssues(snapshot.stockIssues);
        setStockReturns(snapshot.stockReturns);
        setInventoryCounts(snapshot.inventoryCounts);
        setStockAdjustments(snapshot.stockAdjustments);
        setAssets(snapshot.assets);
        setAssetMovements(snapshot.assetMovements);
        setAssetMaintenances(snapshot.assetMaintenance);
        setApprovalHistory(snapshot.approvalHistory);
        setItemCategories(snapshot.itemCategories);
        setPdfImportBatches(snapshot.pdfImportBatches);
        setHospitalSettings(settings);
        setDataError(null);
        setLastRefreshedAt(new Date().toISOString());
      } catch (err) {
        const category = classifyFirebaseError(err);
        console.error('[AAST ERP Data Load Error]', { category, err });
        setDataError({
          isNetwork: category === 'network',
          message: formatFirebaseError(err, lang),
        });
      }
    },
    [lang]
  );

  const syncInFlightRef = useRef<{ uid: string; promise: Promise<UserProfile | null> } | null>(null);

  const syncFirebaseUser = useCallback(
    async (fbUser: User | null, recordSignInEvent: boolean = false) => {
      setAuthError('');

      if (!fbUser) {
        syncInFlightRef.current = null;
        loginAuditLoggedRef.current = null;
        setUserProfile(null);
        return;
      }

      const activeSync = syncInFlightRef.current;
      if (activeSync && activeSync.uid === fbUser.uid) {
        const syncedProfile = await activeSync.promise;
        if (syncedProfile && recordSignInEvent && loginAuditLoggedRef.current !== fbUser.uid) {
          loginAuditLoggedRef.current = fbUser.uid;
          await recordAuditLog(syncedProfile, {
            action: 'USER_LOGIN',
            documentType: 'auth_session',
            documentId: syncedProfile.id,
            documentNumber: syncedProfile.email,
            details: `User signed in via Firebase Auth (${syncedProfile.role})`,
          }).catch(() => undefined);
        }
        return;
      }

      const syncTask = (async (): Promise<UserProfile | null> => {
        try {
          // Ensure fresh ID token & Custom Claims (e.g. superAdmin: true) before reading/bootstrapping Firestore
          await fbUser.getIdTokenResult(true).catch(() => undefined);

          // Ensure primary Super Admin profile exists on first Email/Password sign-in
          let profile = await ensureBootstrappedAdminProfile(fbUser);
          if (!profile) {
            profile = await fetchUserProfileByUid(fbUser.uid);
          }

          if (!profile) {
            setAuthError(
              lang === 'ar'
                ? 'تمت المصادقة عبر Firebase بنجاح، لكن لم يتم إعداد ملف الصلاحيات لهذا الحساب بعد. يرجى مراجعة مدير النظام.'
                : 'Signed in via Firebase Auth, but no ERP role profile has been provisioned for this account yet. Contact your Super Admin.'
            );
            await signOut(firebaseAuth).catch(() => undefined);
            setUserProfile(null);
            return null;
          }

          if (!profile.is_active) {
            setAuthError(
              lang === 'ar'
                ? 'تم إيقاف هذا الحساب. يرجى التواصل مع مدير النظام.'
                : 'This account has been deactivated. Contact your Super Admin.'
            );
            await signOut(firebaseAuth).catch(() => undefined);
            setUserProfile(null);
            return null;
          }

          setUserProfile(profile);

          if (recordSignInEvent && loginAuditLoggedRef.current !== fbUser.uid) {
            loginAuditLoggedRef.current = fbUser.uid;
            await recordAuditLog(profile, {
              action: 'USER_LOGIN',
              documentType: 'auth_session',
              documentId: profile.id,
              documentNumber: profile.email,
              details: `User signed in via Firebase Auth (${profile.role})`,
            }).catch(() => undefined);
          }

          await ensureBootstrapSeeded(profile);
          await loadAllErpDataForProfile(profile);
          return profile;
        } catch (err) {
          const category = classifyFirebaseError(err);
          console.error('[AAST ERP User Profile Sync Error]', { category, err });
          setAuthError(formatFirebaseError(err, lang));
          setUserProfile(null);
          return null;
        } finally {
          if (syncInFlightRef.current?.uid === fbUser.uid) {
            syncInFlightRef.current = null;
          }
        }
      })();

      syncInFlightRef.current = { uid: fbUser.uid, promise: syncTask };
      await syncTask;
    },
    [lang, loadAllErpDataForProfile]
  );

  const retryConnectionAndSync = useCallback(async () => {
    const conn = await testConnection();
    const ok = firebaseConfigValid && conn.reachable;
    setFirebaseReady(ok);
    if (ok && firebaseAuth.currentUser) {
      await syncFirebaseUser(firebaseAuth.currentUser, false);
    }
  }, [syncFirebaseUser]);

  // Listen to Firebase Auth state changes cleanly on mount
  useEffect(() => {
    let active = true;
    void (async () => {
      const conn = await testConnection();
      if (active) {
        setFirebaseReady(firebaseConfigValid && conn.reachable);
      }
    })();

    const unsubscribe = onAuthStateChanged(firebaseAuth, async (fbUser) => {
      if (!active) return;
      await syncFirebaseUser(fbUser, false);
      if (active) {
        setAuthReady(true);
        setBootLoading(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [syncFirebaseUser]);

  // Bounded Firestore real-time listener on issue_requests (only after authReady && userProfile)
  useEffect(() => {
    if (!authReady || !userProfile) return;
    let isFirstSnapshot = true;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const q = query(collection(db, 'issue_requests'), limit(50));
    const unsubscribe = onSnapshot(
      q,
      () => {
        if (isFirstSnapshot) {
          isFirstSnapshot = false;
          return;
        }
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          void loadAllErpDataForProfile(userProfile);
        }, 600);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'issue_requests');
      }
    );

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      unsubscribe();
    };
  }, [authReady, userProfile, loadAllErpDataForProfile]);

  const handleRefresh = useCallback(async () => {
    if (!userProfile) return;
    setRetryingData(true);
    try {
      await loadAllErpDataForProfile(userProfile);
    } finally {
      setRetryingData(false);
    }
  }, [userProfile, loadAllErpDataForProfile]);

  // Monitor browser online/offline state and re-sync on reconnect
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      if (userProfile) {
        void loadAllErpDataForProfile(userProfile).catch(() => undefined);
      }
    };
    const onOffline = () => setIsOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [userProfile, loadAllErpDataForProfile]);

  const handleSignOut = async () => {
    await signOut(firebaseAuth).catch(() => undefined);
    loginAuditLoggedRef.current = null;
    setUserProfile(null);
    setActiveSection('dashboard');
    setNavigationIntent(null);
  };

  const navigateWithIntent = useCallback(
    (intent: Omit<NavigationIntent, 'nonce'>) => {
      if (userProfile && !canAccessSection(userProfile.role, intent.section)) {
        return;
      }
      setActiveSection(intent.section);
      setNavigationIntent({ ...intent, nonce: Date.now() });
    },
    [userProfile]
  );

  const unifiedNotifications = useMemo(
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

  const unreadNotificationCount = useMemo(
    () => unifiedNotifications.filter((n) => !readNotificationIds.has(n.id)).length,
    [unifiedNotifications, readNotificationIds]
  );

  const markNotificationRead = useCallback((id: string) => {
    setReadNotificationIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      try {
        localStorage.setItem(READ_NOTIFICATIONS_STORAGE_KEY, JSON.stringify(Array.from(next)));
      } catch {
        // ignore UI preference storage errors
      }
      return next;
    });
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    const next = new Set(unifiedNotifications.map((n) => n.id));
    setReadNotificationIds(next);
    try {
      localStorage.setItem(READ_NOTIFICATIONS_STORAGE_KEY, JSON.stringify(Array.from(next)));
    } catch {
      // ignore UI preference storage errors
    }
  }, [unifiedNotifications]);

  const globalSearchDataset: GlobalSearchDataset = useMemo(
    () => ({
      items,
      receipts,
      issueRequests,
      stockIssues,
      stockReturns,
      inventoryCounts,
      stockAdjustments,
      departments,
      suppliers,
      assets,
    }),
    [
      items,
      receipts,
      issueRequests,
      stockIssues,
      stockReturns,
      inventoryCounts,
      stockAdjustments,
      departments,
      suppliers,
      assets,
    ]
  );

  if (bootLoading) {
    return (
      <MotionConfig reducedMotion="user">
        <div className="min-h-screen bg-[#061829] flex items-center justify-center p-6">
          <div className="text-center space-y-3">
            <div className="w-9 h-9 border-2 border-[#38BDF8] border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-sm font-medium text-slate-200">
              {lang === 'ar'
                ? 'جاري تهيئة مركز قيادة مخازن مستشفى الأكاديمية...'
                : 'Initializing AAST Hospital Supply Command Center...'}
            </p>
          </div>
        </div>
      </MotionConfig>
    );
  }

  if (!firebaseReady || !userProfile) {
    return (
      <MotionConfig reducedMotion="user">
        <AuthAndSetupView
          lang={lang}
          onToggleLang={toggleLang}
          firebaseReady={firebaseReady}
          authError={authError}
          onRetryInit={retryConnectionAndSync}
          onSignedIn={async () => {
            await syncFirebaseUser(firebaseAuth.currentUser, true);
          }}
        />
        <ToastBanner
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </MotionConfig>
    );
  }

  const resolvedSection: NavSectionId = canAccessSection(userProfile.role, activeSection)
    ? activeSection
    : 'dashboard';

  return (
    <MotionConfig reducedMotion="user">
      <AppShell
        lang={lang}
        onToggleLang={toggleLang}
        activeSection={resolvedSection}
        onSelectSection={setActiveSection}
        userProfile={userProfile}
        notificationCount={unreadNotificationCount}
        hospitalLogoDataUrl={hospitalSettings?.hospital_logo_data_url || null}
        lastRefreshedAt={lastRefreshedAt}
        onOpenSearch={() => setGlobalSearchOpen(true)}
        notifications={unifiedNotifications}
        readNotificationIds={readNotificationIds}
        onMarkNotificationRead={markNotificationRead}
        onMarkAllNotificationsRead={markAllNotificationsRead}
        onNavigateWithIntent={navigateWithIntent}
        onSignOut={handleSignOut}
      >
        {(!isOnline || dataError) && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-amber-900"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              {!isOnline || dataError?.isNetwork ? (
                <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              )}
              <div className="text-xs sm:text-sm font-medium">
                {!isOnline
                  ? lang === 'ar'
                    ? 'انقطع الاتصال بالإنترنت. يرجى استعادة الاتصال قبل حفظ أي معاملات مخزنية.'
                    : 'You are currently offline. Reconnect to the internet before saving inventory transactions.'
                  : dataError?.message}
              </div>
            </div>
            <button
              type="button"
              disabled={retryingData}
              onClick={handleRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60 transition-colors shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retryingData ? 'animate-spin' : ''}`} />
              <span>{lang === 'ar' ? 'إعادة المحاولة' : 'Retry'}</span>
            </button>
          </div>
        )}
        <Suspense
          fallback={
            <div className="min-h-[260px] flex items-center justify-center p-8">
              <div className="flex items-center gap-3 text-sm font-medium text-slate-500">
                <div className="w-5 h-5 border-2 border-[#0F3D5E] border-t-transparent rounded-full animate-spin" />
                <span>{lang === 'ar' ? 'جاري تحميل الشاشة...' : 'Loading module...'}</span>
              </div>
            </div>
          }
        >
        <AnimatePresence mode="wait">
        <motion.div
          key={resolvedSection}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        >
        {resolvedSection === 'dashboard' && (
          <DashboardView
            lang={lang}
            loading={retryingData || (!lastRefreshedAt && !dataError)}
            items={items}
            balances={balances}
            batches={batches}
            receipts={receipts}
            movements={movements}
            issueRequests={issueRequests}
            inventoryCounts={inventoryCounts}
            stockAdjustments={stockAdjustments}
            assets={assets}
            auditLogs={auditLogs}
            userProfiles={users}
            userProfile={userProfile}
            warehouses={warehouses}
            departments={departments}
            stockIssues={stockIssues}
            lastRefreshedAt={lastRefreshedAt}
            onRefresh={handleRefresh}
            onNavigate={setActiveSection}
            onNavigateWithIntent={navigateWithIntent}
          />
        )}

        {resolvedSection === 'items' && (
          <ItemsView
            lang={lang}
            userProfile={userProfile}
            items={items}
            balances={balances}
            batches={batches}
            movements={movements}
            receipts={receipts}
            stockIssues={stockIssues}
            warehouses={warehouses}
            suppliers={suppliers}
            storageLocations={storageLocations}
            users={users}
            itemCategories={itemCategories}
            navigationIntent={navigationIntent}
            onRefresh={handleRefresh}
            onNotify={notify}
          />
        )}

        {resolvedSection === 'inventory' && (
          <InventoryView
            lang={lang}
            userProfile={userProfile}
            warehouses={warehouses}
            storageLocations={storageLocations}
            items={items}
            balances={balances}
            batches={batches}
            movements={movements}
            itemCategories={itemCategories}
            hospitalLogoDataUrl={hospitalSettings?.hospital_logo_data_url || null}
            navigationIntent={navigationIntent}
            onRefresh={handleRefresh}
            onNotify={notify}
          />
        )}

        {resolvedSection === 'receiving' && (
          <StockReceivingView
            lang={lang}
            userProfile={userProfile}
            warehouses={warehouses}
            storageLocations={storageLocations}
            suppliers={suppliers}
            items={items}
            receipts={receipts}
            movements={movements}
            hospitalLogoDataUrl={hospitalSettings?.hospital_logo_data_url || null}
            navigationIntent={navigationIntent}
            onRefresh={handleRefresh}
            onNotify={notify}
          />
        )}

        {resolvedSection === 'issue_requests' && (
          <IssueRequestsView
            lang={lang}
            userProfile={userProfile}
            warehouses={warehouses}
            departments={departments}
            items={items}
            balances={balances}
            issueRequests={issueRequests}
            reservations={reservations}
            hospitalLogoDataUrl={hospitalSettings?.hospital_logo_data_url || null}
            navigationIntent={navigationIntent}
            onRefresh={handleRefresh}
            onNotify={notify}
            onIssueFromRequest={(req) => {
              setPreselectedIssueRequest(req);
              setActiveSection('direct_issue');
            }}
          />
        )}

        {resolvedSection === 'direct_issue' && (
          <StockIssuingView
            lang={lang}
            userProfile={userProfile}
            warehouses={warehouses}
            departments={departments}
            items={items}
            balances={balances}
            batches={batches}
            issueRequests={issueRequests}
            stockIssues={stockIssues}
            movements={movements}
            users={users}
            hospitalLogoDataUrl={hospitalSettings?.hospital_logo_data_url || null}
            navigationIntent={navigationIntent}
            preselectedRequest={preselectedIssueRequest}
            onClearPreselectedRequest={() => setPreselectedIssueRequest(null)}
            onRefresh={handleRefresh}
            onNotify={notify}
          />
        )}

        {resolvedSection === 'returns' && (
          <ReturnsView
            lang={lang}
            userProfile={userProfile}
            warehouses={warehouses}
            storageLocations={storageLocations}
            departments={departments}
            items={items}
            stockIssues={stockIssues}
            stockReturns={stockReturns}
            hospitalLogoDataUrl={hospitalSettings?.hospital_logo_data_url || null}
            navigationIntent={navigationIntent}
            onRefresh={handleRefresh}
            onNotify={notify}
          />
        )}

        {resolvedSection === 'stock_count' && (
          <StockCountAndAdjustmentsView
            lang={lang}
            userProfile={userProfile}
            warehouses={warehouses}
            storageLocations={storageLocations}
            items={items}
            balances={balances}
            batches={batches}
            inventoryCounts={inventoryCounts}
            stockAdjustments={stockAdjustments}
            users={users}
            hospitalLogoDataUrl={hospitalSettings?.hospital_logo_data_url || null}
            navigationIntent={navigationIntent}
            onRefresh={handleRefresh}
            onNotify={notify}
          />
        )}

        {resolvedSection === 'equipment' && (
          <EquipmentAssetsView
            lang={lang}
            userProfile={userProfile}
            departments={departments}
            users={users}
            assets={assets}
            assetMovements={assetMovements}
            assetMaintenances={assetMaintenances}
            hospitalLogoDataUrl={hospitalSettings?.hospital_logo_data_url || null}
            navigationIntent={navigationIntent}
            onRefresh={handleRefresh}
            onNotify={notify}
          />
        )}

        {resolvedSection === 'departments' && (
          <DepartmentsView
            lang={lang}
            userProfile={userProfile}
            departments={departments}
            navigationIntent={navigationIntent}
            onRefresh={handleRefresh}
            onNotify={notify}
          />
        )}

        {resolvedSection === 'suppliers' && (
          <SuppliersView
            lang={lang}
            userProfile={userProfile}
            suppliers={suppliers}
            navigationIntent={navigationIntent}
            onRefresh={handleRefresh}
            onNotify={notify}
          />
        )}

        {resolvedSection === 'reports' && (
          <ReportsView
            lang={lang}
            userProfile={userProfile}
            departments={departments}
            items={items}
            balances={balances}
            batches={batches}
            receipts={receipts}
            movements={movements}
            issueRequests={issueRequests}
            reservations={reservations}
            stockIssues={stockIssues}
            stockReturns={stockReturns}
            inventoryCounts={inventoryCounts}
            stockAdjustments={stockAdjustments}
            assets={assets}
            assetMovements={assetMovements}
            assetMaintenances={assetMaintenances}
            approvalHistory={approvalHistory}
            auditLogs={auditLogs}
            hospitalLogoDataUrl={hospitalSettings?.hospital_logo_data_url || null}
            onNotify={notify}
          />
        )}

        {resolvedSection === 'notifications' && (
          <NotificationsView
            lang={lang}
            items={items}
            balances={balances}
            batches={batches}
            receipts={receipts}
            issueRequests={issueRequests}
            inventoryCounts={inventoryCounts}
            stockAdjustments={stockAdjustments}
            assets={assets}
            readIds={readNotificationIds}
            onMarkRead={markNotificationRead}
            onMarkAllRead={markAllNotificationsRead}
            onNavigate={setActiveSection}
            onNavigateWithIntent={navigateWithIntent}
          />
        )}

        {resolvedSection === 'users' && (
          <UsersAndAuditView
            lang={lang}
            userProfile={userProfile}
            users={users}
            departments={departments}
            auditLogs={auditLogs}
            onRefresh={handleRefresh}
            onNotify={notify}
          />
        )}

        {resolvedSection === 'excel_import' && (
          <ExcelImportView
            lang={lang}
            userProfile={userProfile}
            warehouses={warehouses}
            storageLocations={storageLocations}
            items={items}
            importBatches={importBatches}
            onRefresh={handleRefresh}
            onNotify={notify}
          />
        )}

        {resolvedSection === 'pdf_import' && (
          <PdfImportView
            lang={lang}
            userProfile={userProfile}
            warehouses={warehouses}
            suppliers={suppliers}
            items={items}
            itemCategories={itemCategories}
            pdfImportBatches={pdfImportBatches}
            onRefresh={handleRefresh}
            onNotify={notify}
          />
        )}

        {resolvedSection === 'settings' && (
          <SettingsView
            lang={lang}
            userProfile={userProfile}
            warehouses={warehouses}
            hospitalSettings={hospitalSettings}
            onRefresh={handleRefresh}
            onRefreshHospitalSettings={loadHospitalSettingsOnly}
            onNotify={notify}
          />
        )}
        </motion.div>
        </AnimatePresence>
        </Suspense>
      </AppShell>

      <GlobalSearchModal
        open={globalSearchOpen}
        lang={lang}
        dataset={globalSearchDataset}
        onClose={() => setGlobalSearchOpen(false)}
        onNavigate={navigateWithIntent}
      />

      <ToastBanner
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </MotionConfig>
  );
}
