import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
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
import { initSupabaseClient } from './lib/supabaseClient';
import { classifySupabaseError, formatSupabaseError } from './lib/supabaseError';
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

const DashboardView = lazy(() =>
  import('./components/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const ItemsView = lazy(() =>
  import('./components/ItemsView').then((m) => ({ default: m.ItemsView }))
);
const InventoryView = lazy(() =>
  import('./components/InventoryView').then((m) => ({ default: m.InventoryView }))
);
const StockReceivingView = lazy(() =>
  import('./components/StockReceivingView').then((m) => ({ default: m.StockReceivingView }))
);
const IssueRequestsView = lazy(() =>
  import('./components/IssueRequestsView').then((m) => ({ default: m.IssueRequestsView }))
);
const StockIssuingView = lazy(() =>
  import('./components/StockIssuingView').then((m) => ({ default: m.StockIssuingView }))
);
const ReturnsView = lazy(() =>
  import('./components/ReturnsView').then((m) => ({ default: m.ReturnsView }))
);
const StockCountAndAdjustmentsView = lazy(() =>
  import('./components/StockCountAndAdjustmentsView').then((m) => ({
    default: m.StockCountAndAdjustmentsView,
  }))
);
const EquipmentAssetsView = lazy(() =>
  import('./components/EquipmentAssetsView').then((m) => ({ default: m.EquipmentAssetsView }))
);
const DepartmentsView = lazy(() =>
  import('./components/DepartmentsView').then((m) => ({ default: m.DepartmentsView }))
);
const SuppliersView = lazy(() =>
  import('./components/SuppliersView').then((m) => ({ default: m.SuppliersView }))
);
const ReportsView = lazy(() =>
  import('./components/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const NotificationsView = lazy(() =>
  import('./components/NotificationsView').then((m) => ({ default: m.NotificationsView }))
);
const UsersAndAuditView = lazy(() =>
  import('./components/UsersAndAuditView').then((m) => ({ default: m.UsersAndAuditView }))
);
const ExcelImportView = lazy(() =>
  import('./components/ExcelImportView').then((m) => ({ default: m.ExcelImportView }))
);
const PdfImportView = lazy(() =>
  import('./components/PdfImportView').then((m) => ({ default: m.PdfImportView }))
);
const SettingsView = lazy(() =>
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
  const [supabase, setSupabase] = useState<SupabaseClient | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [authError, setAuthError] = useState('');
  const [dataError, setDataError] = useState<DataLoadErrorState | null>(null);
  const [retryingData, setRetryingData] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // ERP Data State (100% from Supabase)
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

  const loadSystemAndClient = useCallback(async () => {
    try {
      const client = await initSupabaseClient();
      setSupabase(client);
      if (client) {
        setAuthError('');
      }
      return client;
    } catch (err) {
      console.error('[AAST ERP] Failed to initialize Supabase client:', err);
      setSupabase(null);
      return null;
    }
  }, []);

  const loadHospitalSettings = useCallback(async (client: SupabaseClient) => {
    try {
      const { data, error } = await client
        .from('hospital_settings')
        .select('*')
        .eq('id', '00000000-0000-0000-0000-000000000001')
        .maybeSingle();

      if (error) {
        console.error('[AAST ERP] Unable to load hospital_settings:', error);
        return;
      }
      if (data) {
        setHospitalSettings(data as HospitalSettings);
      }
    } catch (err) {
      console.error('[AAST ERP] Hospital settings request failed:', err);
    }
  }, []);

  const loadAllErpData = useCallback(async (client: SupabaseClient) => {
    const [
      whRes,
      locRes,
      deptRes,
      supRes,
      itemsRes,
      balRes,
      batchRes,
      recRes,
      movRes,
      auditRes,
      usersRes,
      impRes,
      reqRes,
      resRes,
      issRes,
      retRes,
      cntRes,
      adjRes,
      assetRes,
      assetMovRes,
      maintRes,
      appHistRes,
      catRes,
      pdfImpRes,
    ] = await Promise.all([
      client.from('warehouses').select('*').order('warehouse_code'),
      client.from('storage_locations').select('*').order('location_code'),
      client.from('departments').select('*').order('department_code'),
      client.from('suppliers').select('*').order('supplier_code'),
      client.from('items').select('*, item_units(*)').order('item_code'),
      client.from('inventory_balances').select('*, items(*), warehouses(*)'),
      client.from('inventory_batches').select('*, items(*), storage_locations(*), warehouses(*)'),
      client
        .from('stock_receipts')
        .select(
          '*, suppliers(*), warehouses(*), stock_receipt_items(*, items(*), storage_locations(*)), receiver:user_profiles!stock_receipts_received_by_fkey(*)'
        )
        .order('created_at', { ascending: false }),
      client
        .from('stock_movements')
        .select('*, items(*), storage_locations(*), departments(*)')
        .order('created_at', { ascending: false })
        .limit(500),
      client.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(400),
      client
        .from('user_profiles')
        .select('*, departments(name_ar, name_en)')
        .order('created_at', { ascending: false }),
      client.from('import_batches').select('*').order('created_at', { ascending: false }).limit(50),
      client
        .from('issue_requests')
        .select(
          '*, departments(*), warehouses(*), issue_request_items(*, items(*)), requester:user_profiles!issue_requests_requested_by_fkey(*), approver:user_profiles!issue_requests_approved_by_fkey(*)'
        )
        .order('created_at', { ascending: false }),
      client
        .from('stock_reservations')
        .select('*, items(*), inventory_batches(*)')
        .order('created_at', { ascending: false }),
      client
        .from('stock_issues')
        .select(
          '*, departments(*), warehouses(*), issue_requests(request_number, reason, requested_by, approved_by), stock_issue_items(*, items(*), storage_locations(*)), issuer:user_profiles!stock_issues_issued_by_fkey(*)'
        )
        .order('created_at', { ascending: false }),
      client
        .from('stock_returns')
        .select('*, departments(*), warehouses(*), stock_return_items(*, items(*), storage_locations(*))')
        .order('created_at', { ascending: false }),
      client
        .from('inventory_counts')
        .select('*, warehouses(*), inventory_count_items(*, items(*), storage_locations(*))')
        .order('created_at', { ascending: false }),
      client
        .from('stock_adjustments')
        .select('*, items(*), warehouses(*)')
        .order('created_at', { ascending: false }),
      client.from('assets').select('*, departments(*)').order('asset_code'),
      client
        .from('asset_movements')
        .select(
          '*, assets(*), from_department:departments!asset_movements_from_department_id_fkey(*), to_department:departments!asset_movements_to_department_id_fkey(*)'
        )
        .order('created_at', { ascending: false })
        .limit(500),
      client
        .from('asset_maintenance')
        .select('*, assets(*)')
        .order('created_at', { ascending: false }),
      client
        .from('approval_history')
        .select('*')
        .order('decided_at', { ascending: false })
        .limit(500),
      client
        .from('item_categories')
        .select('*')
        .order('is_system', { ascending: false })
        .order('name'),
      client
        .from('pdf_import_batches')
        .select('*, warehouses(*), suppliers(*)')
        .order('created_at', { ascending: false })
        .limit(50),
      loadHospitalSettings(client),
    ]);

    if (whRes.data) setWarehouses(whRes.data as Warehouse[]);
    if (locRes.data) setStorageLocations(locRes.data as StorageLocation[]);
    if (deptRes.data) setDepartments(deptRes.data as Department[]);
    if (supRes.data) setSuppliers(supRes.data as Supplier[]);
    if (itemsRes.data) setItems(itemsRes.data as Item[]);
    if (balRes.data) setBalances(balRes.data as InventoryBalance[]);
    if (batchRes.data) setBatches(batchRes.data as InventoryBatch[]);
    if (recRes.data) setReceipts(recRes.data as StockReceipt[]);
    if (movRes.data) setMovements(movRes.data as StockMovement[]);
    if (auditRes.data) setAuditLogs(auditRes.data as AuditLog[]);
    if (usersRes.data) setUsers(usersRes.data as UserProfile[]);
    if (impRes.data) setImportBatches(impRes.data as ImportBatch[]);

    if (reqRes.data) setIssueRequests(reqRes.data as IssueRequest[]);
    if (resRes.data) setReservations(resRes.data as StockReservation[]);
    if (issRes.data) setStockIssues(issRes.data as StockIssue[]);
    if (retRes.data) setStockReturns(retRes.data as StockReturn[]);
    if (cntRes.data) setInventoryCounts(cntRes.data as InventoryCount[]);
    if (adjRes.data) setStockAdjustments(adjRes.data as StockAdjustment[]);
    if (assetRes.data) setAssets(assetRes.data as Asset[]);
    if (assetMovRes.data) setAssetMovements(assetMovRes.data as AssetMovement[]);
    if (maintRes.data) setAssetMaintenances(maintRes.data as AssetMaintenance[]);
    if (appHistRes.data) setApprovalHistory(appHistRes.data as ApprovalHistoryRecord[]);
    if (catRes.data) setItemCategories(catRes.data as ItemCategoryRecord[]);
    if (pdfImpRes.data) setPdfImportBatches(pdfImpRes.data as PdfImportBatch[]);

    const queryErrors = [
      whRes.error,
      locRes.error,
      deptRes.error,
      supRes.error,
      itemsRes.error,
      balRes.error,
      batchRes.error,
      recRes.error,
      movRes.error,
      auditRes.error,
      usersRes.error,
      impRes.error,
      reqRes.error,
      resRes.error,
      issRes.error,
      retRes.error,
      cntRes.error,
      adjRes.error,
      assetRes.error,
      assetMovRes.error,
      maintRes.error,
      appHistRes.error,
      catRes.error,
      pdfImpRes.error,
    ].filter((err): err is NonNullable<typeof err> => Boolean(err));

    if (queryErrors.length > 0) {
      const firstErr = queryErrors[0];
      const category = classifySupabaseError(firstErr);
      console.error('[AAST ERP Data Load Error]', {
        count: queryErrors.length,
        category,
        firstErr,
      });

      if (category === 'network') {
        setDataError({
          isNetwork: true,
          message:
            lang === 'ar'
              ? 'تعذر الاتصال بخادم قاعدة البيانات لتحميل أحدث البيانات. تحقق من اتصال الإنترنت وحاول مجددًا.'
              : 'Unable to reach the database server to load latest data. Check your internet connection and retry.',
        });
      } else if (category === 'schema') {
        console.error(
          '[AAST ERP Schema Hint] One or more tables or columns are missing in Supabase. Run supabase/setup.sql once in the Supabase SQL Editor.'
        );
        setDataError({
          isNetwork: false,
          message:
            lang === 'ar'
              ? 'بنية قاعدة البيانات غير مكتملة حاليًا. يرجى التواصل مع مدير النظام لتشغيل ملف التهيئة.'
              : 'Database schema is incomplete. Please contact your system administrator.',
        });
      } else {
        setDataError({
          isNetwork: false,
          message: formatSupabaseError(firstErr, lang),
        });
      }
      return;
    }

    setDataError(null);
    setLastRefreshedAt(new Date().toISOString());
  }, [lang, loadHospitalSettings]);

  const syncUserSession = useCallback(
    async (client: SupabaseClient, recordSignInEvent: boolean = false) => {
      setAuthError('');
      const { data: sessionData, error: sessionErr } = await client.auth.getSession();
      if (sessionErr) {
        const category = classifySupabaseError(sessionErr);
        console.error('[AAST ERP Session Error]', sessionErr);
        setAuthError(
          category === 'network'
            ? lang === 'ar'
              ? 'تعذر التحقق من الجلسة بسبب انقطاع الاتصال بالخادم.'
              : 'Unable to verify session due to a server connection error.'
            : formatSupabaseError(sessionErr, lang)
        );
        setUserProfile(null);
        return;
      }

      const sessionUser = sessionData.session?.user;
      if (!sessionUser) {
        setUserProfile(null);
        return;
      }

      const { data: profile, error } = await client
        .from('user_profiles')
        .select('*, departments(name_ar, name_en)')
        .eq('id', sessionUser.id)
        .single();

      if (error || !profile) {
        const category = classifySupabaseError(error);
        console.error('[AAST ERP User Profile Lookup Error]', { category, error });

        if (category === 'schema') {
          console.error(
            '[AAST ERP Schema Hint] Table public.user_profiles is missing or outdated. Run supabase/setup.sql in Supabase SQL Editor.'
          );
          setAuthError(
            lang === 'ar'
              ? 'خدمة قاعدة البيانات قيد التهيئة أو الصيانة حاليًا. يرجى التواصل مع مسؤول النظام.'
              : 'Database service is not initialized yet. Please contact your system administrator.'
          );
        } else if (category === 'network') {
          setAuthError(
            lang === 'ar'
              ? 'تعذر الاتصال بخادم قاعدة البيانات. تحقق من الشبكة وأعد المحاولة.'
              : 'Unable to reach the database server. Check your connection and try again.'
          );
        } else {
          setAuthError(
            lang === 'ar'
              ? 'تعذر العثور على ملف صلاحيات المستخدم في قاعدة البيانات.'
              : 'User profile not found in database.'
          );
        }
        setUserProfile(null);
        return;
      }

      if (!profile.is_active) {
        setAuthError(
          lang === 'ar'
            ? 'تم إيقاف هذا الحساب. يرجى التواصل مع مدير النظام.'
            : 'This account has been deactivated. Contact your Super Admin.'
        );
        await client.auth.signOut();
        setUserProfile(null);
        return;
      }

      const typedProfile = profile as UserProfile;
      setUserProfile(typedProfile);

      if (recordSignInEvent && loginAuditLoggedRef.current !== sessionUser.id) {
        loginAuditLoggedRef.current = sessionUser.id;
        await recordAuditLog(client, typedProfile, {
          action: 'USER_LOGIN',
          documentType: 'auth_session',
          documentId: typedProfile.id,
          documentNumber: typedProfile.email,
          details: `User signed in (${typedProfile.role})`,
        });
      }

      try {
        await loadAllErpData(client);
      } catch (err) {
        console.error('[AAST ERP Initial Data Load Failed]', err);
        setDataError({
          isNetwork: classifySupabaseError(err) === 'network',
          message: formatSupabaseError(err, lang),
        });
      }
    },
    [lang, loadAllErpData]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      const client = await loadSystemAndClient();
      if (active && client) {
        await syncUserSession(client, false);
      }
      if (active) setBootLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [loadSystemAndClient, syncUserSession]);

  // Listen to Supabase Auth state changes and Realtime inventory updates
  useEffect(() => {
    if (!supabase) return;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        loginAuditLoggedRef.current = null;
        setUserProfile(null);
      }
    });

    const channel = supabase
      .channel('aast-inventory-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_receipts' }, () => {
        loadAllErpData(supabase);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_balances' }, () => {
        loadAllErpData(supabase);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'issue_requests' }, () => {
        loadAllErpData(supabase);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_issues' }, () => {
        loadAllErpData(supabase);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_adjustments' }, () => {
        loadAllErpData(supabase);
      })
      .subscribe();

    return () => {
      subscription.unsubscribe();
      supabase.removeChannel(channel);
    };
  }, [supabase, loadAllErpData]);

  const handleRefresh = useCallback(async () => {
    if (!supabase) return;
    setRetryingData(true);
    try {
      await loadAllErpData(supabase);
    } catch (err) {
      console.error('[AAST ERP Refresh Failed]', err);
      setDataError({
        isNetwork: classifySupabaseError(err) === 'network',
        message: formatSupabaseError(err, lang),
      });
    } finally {
      setRetryingData(false);
    }
  }, [supabase, loadAllErpData, lang]);

  // Monitor browser online/offline state and re-sync on reconnect
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      if (supabase && userProfile) {
        void loadAllErpData(supabase).catch(() => undefined);
      }
    };
    const onOffline = () => setIsOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [supabase, userProfile, loadAllErpData]);

  const handleSignOut = async () => {
    if (supabase) {
      await supabase.auth.signOut();
    }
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
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-[#0F3D5E] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-600">
            {lang === 'ar'
              ? 'جاري تهيئة نظام مخازن مستشفى الأكاديمية...'
              : 'Initializing AAST Hospital Inventory ERP...'}
          </p>
        </div>
      </div>
    );
  }

  if (!supabase || !userProfile) {
    return (
      <>
        <AuthAndSetupView
          lang={lang}
          onToggleLang={toggleLang}
          supabase={supabase}
          authError={authError}
          onRetryInit={async () => {
            const client = await loadSystemAndClient();
            if (client) {
              await syncUserSession(client, false);
            }
          }}
          onSignedIn={async () => {
            const client = supabase ?? (await loadSystemAndClient());
            if (client) await syncUserSession(client, true);
          }}
        />
        <ToastBanner
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </>
    );
  }

  const resolvedSection: NavSectionId = canAccessSection(userProfile.role, activeSection)
    ? activeSection
    : 'dashboard';

  return (
    <>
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
        {resolvedSection === 'dashboard' && (
          <DashboardView
            lang={lang}
            items={items}
            balances={balances}
            batches={batches}
            receipts={receipts}
            movements={movements}
            issueRequests={issueRequests}
            inventoryCounts={inventoryCounts}
            stockAdjustments={stockAdjustments}
            assets={assets}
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
            supabase={supabase}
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
            supabase={supabase}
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
            supabase={supabase}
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
            supabase={supabase}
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
            supabase={supabase}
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
            supabase={supabase}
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
            supabase={supabase}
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
            supabase={supabase}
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
            supabase={supabase}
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
            supabase={supabase}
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
            supabase={supabase}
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
            supabase={supabase}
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
            supabase={supabase}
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
            supabase={supabase}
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
            supabase={supabase}
            userProfile={userProfile}
            warehouses={warehouses}
            hospitalSettings={hospitalSettings}
            onRefresh={handleRefresh}
            onRefreshHospitalSettings={() =>
              supabase ? loadHospitalSettings(supabase) : Promise.resolve()
            }
            onNotify={notify}
          />
        )}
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
    </>
  );
}
