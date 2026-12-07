import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebaseClient';
import {
  deterministicDocId,
  nullableTimestampToIso,
  timestampToIso,
  uniquenessLockId,
} from './firestoreIds';
import {
  MAIN_CATEGORIES,
  type ApprovalHistoryRecord,
  type Asset,
  type AssetMaintenance,
  type AssetMovement,
  type AuditLog,
  type Department,
  type HospitalSettings,
  type ImportBatch,
  type InventoryBalance,
  type InventoryBatch,
  type InventoryCount,
  type InventoryCountItem,
  type IssueRequest,
  type IssueRequestItem,
  type Item,
  type ItemCategoryRecord,
  type ItemUnit,
  type PdfImportBatch,
  type PdfImportRowRecord,
  type StockAdjustment,
  type StockIssue,
  type StockIssueItem,
  type StockMovement,
  type StockReceipt,
  type StockReceiptItem,
  type StockReservation,
  type StockReturn,
  type StockReturnItem,
  type StorageLocation,
  type Supplier,
  type UserProfile,
  type Warehouse,
} from '../types/erp';

export const PRIMARY_SUPER_ADMIN_EMAIL = 'amgadshazly1@gmail.com';
export const BOOTSTRAPPED_ADMIN_EMAIL = PRIMARY_SUPER_ADMIN_EMAIL;
export const HOSPITAL_SETTINGS_DOC_ID = '00000000-0000-0000-0000-000000000001';
export const CENTRAL_WAREHOUSE_DOC_ID = 'wh_central';

const DEFAULT_CATEGORIES_META: Array<{
  id: string;
  name: string;
  name_ar: string;
  name_en: string;
}> = [
  { id: 'cat_medical_supplies', name: MAIN_CATEGORIES[0], name_ar: 'المستلزمات الطبية', name_en: 'Medical Supplies' },
  { id: 'cat_medical_consumables', name: MAIN_CATEGORIES[1], name_ar: 'المستهلكات الطبية', name_en: 'Medical Consumables' },
  { id: 'cat_non_medical_consumables', name: MAIN_CATEGORIES[2], name_ar: 'المستهلكات غير الطبية', name_en: 'Non-Medical Consumables' },
  { id: 'cat_medical_equipment', name: MAIN_CATEGORIES[3], name_ar: 'الأجهزة الطبية', name_en: 'Medical Equipment' },
  { id: 'cat_admin_supplies', name: MAIN_CATEGORIES[4], name_ar: 'الأدوات الإدارية والمكتبية', name_en: 'Administrative Supplies' },
  { id: 'cat_maintenance_parts', name: MAIN_CATEGORIES[5], name_ar: 'الصيانة وقطع الغيار', name_en: 'Maintenance & Spare Parts' },
  { id: 'cat_office_furniture', name: MAIN_CATEGORIES[6], name_ar: 'الأثاث المكتبي', name_en: 'Office Furniture' },
];

export interface ErpDatasetSnapshot {
  warehouses: Warehouse[];
  storageLocations: StorageLocation[];
  departments: Department[];
  suppliers: Supplier[];
  items: Item[];
  balances: InventoryBalance[];
  batches: InventoryBatch[];
  receipts: StockReceipt[];
  movements: StockMovement[];
  auditLogs: AuditLog[];
  userProfiles: UserProfile[];
  importBatches: ImportBatch[];
  issueRequests: IssueRequest[];
  reservations: StockReservation[];
  stockIssues: StockIssue[];
  stockReturns: StockReturn[];
  inventoryCounts: InventoryCount[];
  stockAdjustments: StockAdjustment[];
  assets: Asset[];
  assetMovements: AssetMovement[];
  assetMaintenance: AssetMaintenance[];
  approvalHistory: ApprovalHistoryRecord[];
  itemCategories: ItemCategoryRecord[];
  pdfImportBatches: PdfImportBatch[];
}

export function createEmptyHospitalSettings(): HospitalSettings {
  return {
    id: HOSPITAL_SETTINGS_DOC_ID,
    hospital_logo_data_url: '',
    hospital_logo_path: '',
    hospital_logo_mime: '',
    hospital_logo_filename: '',
    updated_by: null,
    updated_at: new Date().toISOString(),
  };
}

function mapDocData<T extends object>(docId: string, raw: Record<string, unknown>): T {
  const out: Record<string, unknown> = { ...raw, id: (raw.id as string) || docId };
  for (const tsKey of [
    'created_at',
    'updated_at',
    'last_movement_at',
    'decided_at',
  ]) {
    if (tsKey in out && out[tsKey] !== undefined && out[tsKey] !== null) {
      out[tsKey] = timestampToIso(out[tsKey]);
    }
  }
  for (const nullableTs of ['approved_at', 'posted_at', 'reviewed_at', 'inspected_at']) {
    if (nullableTs in out) {
      out[nullableTs] = nullableTimestampToIso(out[nullableTs]);
    }
  }
  return out as T;
}

async function fetchCollectionBounded<T extends object>(
  collectionName: string,
  options?: {
    orderField?: string;
    orderDir?: 'asc' | 'desc';
    maxDocs?: number;
  }
): Promise<T[]> {
  try {
    const colRef = collection(db, collectionName);
    const maxDocs = options?.maxDocs ?? 500;
    const q = options?.orderField
      ? query(colRef, orderBy(options.orderField, options.orderDir ?? 'asc'), limit(maxDocs))
      : query(colRef, limit(maxDocs));
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapDocData<T>(d.id, d.data() as Record<string, unknown>));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionName);
  }
}

export async function fetchUserProfileByUid(uid: string): Promise<UserProfile | null> {
  const path = `user_profiles/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'user_profiles', uid));
    if (!snap.exists()) return null;
    return mapDocData<UserProfile>(snap.id, snap.data() as Record<string, unknown>);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

const bootstrapInFlightByUid = new Map<string, Promise<UserProfile | null>>();

export async function ensureBootstrappedAdminProfile(user: User): Promise<UserProfile | null> {
  if (!user.email || user.email.toLowerCase() !== PRIMARY_SUPER_ADMIN_EMAIL) {
    return null;
  }

  const inflight = bootstrapInFlightByUid.get(user.uid);
  if (inflight) {
    return inflight;
  }

  const task = (async (): Promise<UserProfile | null> => {
    const existing = await fetchUserProfileByUid(user.uid);
    if (existing) return existing;

    const path = `user_profiles/${user.uid}`;
    const displayName = user.displayName || 'System Administrator';
    const profileRef = doc(db, 'user_profiles', user.uid);
    try {
      const txExisting = await runTransaction(db, async (tx) => {
        const snap = await tx.get(profileRef);
        if (snap.exists()) {
          return mapDocData<UserProfile>(snap.id, snap.data() as Record<string, unknown>);
        }
        tx.set(profileRef, {
          id: user.uid,
          email: user.email,
          full_name_ar: 'مدير النظام العام',
          full_name_en: displayName,
          role: 'super_admin',
          department_id: null,
          phone: '',
          is_active: true,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
        return null;
      });
      if (txExisting) return txExisting;
      return await fetchUserProfileByUid(user.uid);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  })().finally(() => {
    bootstrapInFlightByUid.delete(user.uid);
  });

  bootstrapInFlightByUid.set(user.uid, task);
  return task;
}

export async function fetchHospitalSettings(): Promise<HospitalSettings> {
  const path = `hospital_settings/${HOSPITAL_SETTINGS_DOC_ID}`;
  try {
    const snap = await getDoc(doc(db, 'hospital_settings', HOSPITAL_SETTINGS_DOC_ID));
    if (!snap.exists()) {
      return createEmptyHospitalSettings();
    }
    return mapDocData<HospitalSettings>(snap.id, snap.data() as Record<string, unknown>);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function ensureBootstrapSeeded(profile: UserProfile): Promise<void> {
  const canManageAdminDocs = profile.role === 'super_admin' || profile.role === 'warehouse_manager';
  const canCreateCategories =
    profile.role === 'super_admin' ||
    profile.role === 'warehouse_manager' ||
    profile.role === 'storekeeper';

  try {
    if (canManageAdminDocs) {
      const [whSnap, settingsSnap] = await Promise.all([
        getDoc(doc(db, 'warehouses', CENTRAL_WAREHOUSE_DOC_ID)),
        getDoc(doc(db, 'hospital_settings', HOSPITAL_SETTINGS_DOC_ID)),
      ]);

      const batch = writeBatch(db);
      let hasWrites = false;

      if (!whSnap.exists()) {
        batch.set(doc(db, 'warehouses', CENTRAL_WAREHOUSE_DOC_ID), {
          id: CENTRAL_WAREHOUSE_DOC_ID,
          warehouse_code: 'WH-CENTRAL',
          name_ar: 'المخزن الرئيسي المركزي - مستشفى الأكاديمية العربية',
          name_en: 'Central Main Warehouse - AAST Hospital',
          location_description: 'المخزن المركزي الرئيسي بمستشفى الأكاديمية العربية للعلوم والتكنولوجيا والنقل البحري',
          is_central: true,
          status: 'active',
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
        batch.set(
          doc(db, 'uniqueness_locks', uniquenessLockId('warehouse_code', 'WH-CENTRAL')),
          {
            kind: 'warehouse_code',
            target_id: CENTRAL_WAREHOUSE_DOC_ID,
            created_at: serverTimestamp(),
          }
        );
        hasWrites = true;
      }

      if (!settingsSnap.exists()) {
        batch.set(doc(db, 'hospital_settings', HOSPITAL_SETTINGS_DOC_ID), {
          id: HOSPITAL_SETTINGS_DOC_ID,
          hospital_logo_data_url: '',
          hospital_logo_path: '',
          hospital_logo_mime: '',
          hospital_logo_filename: '',
          updated_by: profile.id,
          updated_at: serverTimestamp(),
        });
        hasWrites = true;
      }

      if (hasWrites) {
        await batch.commit();
      }
    }

    if (canCreateCategories) {
      const existingCats = await getDocs(query(collection(db, 'item_categories'), limit(50)));
      const existingNames = new Set(
        existingCats.docs.map((d) => String((d.data() as { name?: string }).name || '').trim().toLowerCase())
      );

      const missing = DEFAULT_CATEGORIES_META.filter(
        (cat) => !existingNames.has(cat.name.toLowerCase())
      );
      if (missing.length > 0) {
        const catBatch = writeBatch(db);
        for (const cat of missing) {
          const catId = deterministicDocId('cat', cat.name.toLowerCase());
          catBatch.set(doc(db, 'item_categories', catId), {
            id: catId,
            name: cat.name,
            name_ar: cat.name_ar,
            name_en: cat.name_en,
            is_system: true,
            created_by: profile.id,
            created_at: serverTimestamp(),
          });
        }
        await catBatch.commit();
      }
    }
  } catch (err) {
    console.warn('[ensureBootstrapSeeded] Non-fatal bootstrap skip:', err);
  }
}

export async function loadAllErpData(profile: UserProfile): Promise<ErpDatasetSnapshot> {
  const isPrivileged =
    profile.role === 'super_admin' ||
    profile.role === 'warehouse_manager' ||
    profile.role === 'storekeeper' ||
    profile.role === 'approver' ||
    profile.role === 'auditor';

  const profilesPromise: Promise<UserProfile[]> = isPrivileged
    ? fetchCollectionBounded<UserProfile & Record<string, unknown>>('user_profiles', { maxDocs: 200 })
    : (async () => {
        try {
          const snap = await getDocs(
            query(collection(db, 'user_profiles'), where('id', '==', profile.id), limit(1))
          );
          return snap.docs.map((d) => mapDocData<UserProfile & Record<string, unknown>>(d.id, d.data()));
        } catch (error) {
          handleFirestoreError(error, OperationType.LIST, 'user_profiles');
        }
      })();

  const auditPromise: Promise<AuditLog[]> = isPrivileged
    ? fetchCollectionBounded<AuditLog & Record<string, unknown>>('audit_logs', {
        orderField: 'created_at',
        orderDir: 'desc',
        maxDocs: 400,
      })
    : Promise.resolve([]);

  const [
    rawWarehouses,
    rawLocations,
    rawDepartments,
    rawSuppliers,
    rawItems,
    rawItemUnits,
    rawBalances,
    rawBatches,
    rawReceipts,
    rawReceiptItems,
    rawMovements,
    rawAuditLogs,
    rawProfiles,
    rawImportBatches,
    rawIssueRequests,
    rawIssueRequestItems,
    rawReservations,
    rawStockIssues,
    rawStockIssueItems,
    rawStockReturns,
    rawStockReturnItems,
    rawCounts,
    rawCountItems,
    rawAdjustments,
    rawAssets,
    rawAssetMovements,
    rawAssetMaintenance,
    rawApprovalHistory,
    rawCategories,
    rawPdfBatches,
  ] = await Promise.all([
    fetchCollectionBounded<Warehouse & Record<string, unknown>>('warehouses', { orderField: 'warehouse_code', maxDocs: 100 }),
    fetchCollectionBounded<StorageLocation & Record<string, unknown>>('storage_locations', { orderField: 'location_code', maxDocs: 300 }),
    fetchCollectionBounded<Department & Record<string, unknown>>('departments', { orderField: 'department_code', maxDocs: 250 }),
    fetchCollectionBounded<Supplier & Record<string, unknown>>('suppliers', { orderField: 'supplier_code', maxDocs: 250 }),
    fetchCollectionBounded<Item & Record<string, unknown>>('items', { orderField: 'item_code', maxDocs: 1000 }),
    fetchCollectionBounded<ItemUnit & Record<string, unknown>>('item_units', { maxDocs: 1500 }),
    fetchCollectionBounded<InventoryBalance & Record<string, unknown>>('inventory_balances', { maxDocs: 1000 }),
    fetchCollectionBounded<InventoryBatch & Record<string, unknown>>('inventory_batches', { maxDocs: 1000 }),
    fetchCollectionBounded<StockReceipt & Record<string, unknown>>('stock_receipts', { orderField: 'created_at', orderDir: 'desc', maxDocs: 300 }),
    fetchCollectionBounded<StockReceiptItem & Record<string, unknown>>('stock_receipt_items', { maxDocs: 1000 }),
    fetchCollectionBounded<StockMovement & Record<string, unknown>>('stock_movements', { orderField: 'created_at', orderDir: 'desc', maxDocs: 600 }),
    auditPromise,
    profilesPromise,
    fetchCollectionBounded<ImportBatch & Record<string, unknown>>('import_batches', { orderField: 'created_at', orderDir: 'desc', maxDocs: 60 }),
    fetchCollectionBounded<IssueRequest & Record<string, unknown>>('issue_requests', { orderField: 'created_at', orderDir: 'desc', maxDocs: 300 }),
    fetchCollectionBounded<IssueRequestItem & Record<string, unknown>>('issue_request_items', { maxDocs: 1000 }),
    fetchCollectionBounded<StockReservation & Record<string, unknown>>('stock_reservations', { maxDocs: 500 }),
    fetchCollectionBounded<StockIssue & Record<string, unknown>>('stock_issues', { orderField: 'created_at', orderDir: 'desc', maxDocs: 300 }),
    fetchCollectionBounded<StockIssueItem & Record<string, unknown>>('stock_issue_items', { maxDocs: 1000 }),
    fetchCollectionBounded<StockReturn & Record<string, unknown>>('stock_returns', { orderField: 'created_at', orderDir: 'desc', maxDocs: 300 }),
    fetchCollectionBounded<StockReturnItem & Record<string, unknown>>('stock_return_items', { maxDocs: 1000 }),
    fetchCollectionBounded<InventoryCount & Record<string, unknown>>('inventory_counts', { orderField: 'created_at', orderDir: 'desc', maxDocs: 200 }),
    fetchCollectionBounded<InventoryCountItem & Record<string, unknown>>('inventory_count_items', { maxDocs: 1000 }),
    fetchCollectionBounded<StockAdjustment & Record<string, unknown>>('stock_adjustments', { orderField: 'created_at', orderDir: 'desc', maxDocs: 300 }),
    fetchCollectionBounded<Asset & Record<string, unknown>>('assets', { orderField: 'asset_code', maxDocs: 500 }),
    fetchCollectionBounded<AssetMovement & Record<string, unknown>>('asset_movements', { orderField: 'created_at', orderDir: 'desc', maxDocs: 500 }),
    fetchCollectionBounded<AssetMaintenance & Record<string, unknown>>('asset_maintenance', { orderField: 'created_at', orderDir: 'desc', maxDocs: 300 }),
    fetchCollectionBounded<ApprovalHistoryRecord & Record<string, unknown>>('approval_history', { orderField: 'decided_at', orderDir: 'desc', maxDocs: 500 }),
    fetchCollectionBounded<ItemCategoryRecord & Record<string, unknown>>('item_categories', { orderField: 'name', maxDocs: 150 }),
    fetchCollectionBounded<PdfImportBatch & Record<string, unknown>>('pdf_import_batches', { orderField: 'created_at', orderDir: 'desc', maxDocs: 100 }),
  ]);

  // Build lookup maps
  const whMap = new Map(rawWarehouses.map((w) => [w.id, w]));
  const locMap = new Map(rawLocations.map((l) => [l.id, l]));
  const deptMap = new Map(rawDepartments.map((d) => [d.id, d]));
  const supMap = new Map(rawSuppliers.map((s) => [s.id, s]));

  // Group item_units onto items
  const unitsByItem = new Map<string, ItemUnit[]>();
  for (const unit of rawItemUnits) {
    const arr = unitsByItem.get(unit.item_id) || [];
    arr.push(unit);
    unitsByItem.set(unit.item_id, arr);
  }
  const items: Item[] = rawItems.map((item) => ({
    ...item,
    item_units: unitsByItem.get(item.id) || [],
  }));
  const itemMap = new Map(items.map((it) => [it.id, it]));

  const userProfiles: UserProfile[] = rawProfiles.map((u) => {
    const dept = u.department_id ? deptMap.get(u.department_id) : undefined;
    return {
      ...u,
      departments: dept ? { name_ar: dept.name_ar, name_en: dept.name_en } : null,
    };
  });
  const profileMap = new Map(userProfiles.map((p) => [p.id, p]));

  const balances: InventoryBalance[] = rawBalances.map((b) => ({
    ...b,
    total_quantity: b.total_quantity ?? (Number(b.available_quantity || 0) + Number(b.reserved_quantity || 0)),
    items: itemMap.get(b.item_id),
    warehouses: whMap.get(b.warehouse_id),
  }));

  const batches: InventoryBatch[] = rawBatches.map((bt) => ({
    ...bt,
    items: itemMap.get(bt.item_id),
    storage_locations: bt.storage_location_id ? locMap.get(bt.storage_location_id) ?? null : null,
    warehouses: whMap.get(bt.warehouse_id),
  }));
  const batchMap = new Map(batches.map((b) => [b.id, b]));

  const receiptItemsByReceipt = new Map<string, StockReceiptItem[]>();
  for (const line of rawReceiptItems) {
    const rId = line.receipt_id || '';
    const arr = receiptItemsByReceipt.get(rId) || [];
    arr.push({
      ...line,
      items: itemMap.get(line.item_id),
      storage_locations: line.storage_location_id ? locMap.get(line.storage_location_id) ?? null : null,
    });
    receiptItemsByReceipt.set(rId, arr);
  }
  const receipts: StockReceipt[] = rawReceipts.map((r) => ({
    ...r,
    suppliers: r.supplier_id ? supMap.get(r.supplier_id) : undefined,
    warehouses: whMap.get(r.warehouse_id),
    stock_receipt_items: receiptItemsByReceipt.get(r.id) || [],
    receiver: profileMap.get(r.received_by),
    approver: r.approved_by ? profileMap.get(r.approved_by) : undefined,
    poster: r.posted_by ? profileMap.get(r.posted_by) : undefined,
  }));

  const reqItemsByReq = new Map<string, IssueRequestItem[]>();
  for (const line of rawIssueRequestItems) {
    const reqId = line.request_id || '';
    const arr = reqItemsByReq.get(reqId) || [];
    arr.push({
      ...line,
      items: itemMap.get(line.item_id),
    });
    reqItemsByReq.set(reqId, arr);
  }
  const issueRequests: IssueRequest[] = rawIssueRequests.map((req) => ({
    ...req,
    departments: deptMap.get(req.department_id),
    warehouses: whMap.get(req.warehouse_id),
    issue_request_items: reqItemsByReq.get(req.id) || [],
    requester: profileMap.get(req.requested_by),
    approver: req.approved_by ? profileMap.get(req.approved_by) : undefined,
  }));
  const issueReqMap = new Map(issueRequests.map((r) => [r.id, r]));

  const reservations: StockReservation[] = rawReservations.map((res) => ({
    ...res,
    items: itemMap.get(res.item_id),
    inventory_batches: batchMap.get(res.batch_id),
  }));

  const issueItemsByIssue = new Map<string, StockIssueItem[]>();
  for (const line of rawStockIssueItems) {
    const iId = line.issue_id || '';
    const arr = issueItemsByIssue.get(iId) || [];
    arr.push({
      ...line,
      items: itemMap.get(line.item_id),
      storage_locations: line.storage_location_id ? locMap.get(line.storage_location_id) ?? null : null,
    });
    issueItemsByIssue.set(iId, arr);
  }
  const stockIssues: StockIssue[] = rawStockIssues.map((iss) => ({
    ...iss,
    departments: deptMap.get(iss.department_id),
    warehouses: whMap.get(iss.warehouse_id),
    issue_requests: iss.issue_request_id ? issueReqMap.get(iss.issue_request_id) ?? null : null,
    stock_issue_items: issueItemsByIssue.get(iss.id) || [],
    issuer: profileMap.get(iss.issued_by),
    requester: iss.requested_by ? profileMap.get(iss.requested_by) : undefined,
    approver: iss.approved_by ? profileMap.get(iss.approved_by) : undefined,
  }));

  const returnItemsByReturn = new Map<string, StockReturnItem[]>();
  for (const line of rawStockReturnItems) {
    const rId = line.return_id || '';
    const arr = returnItemsByReturn.get(rId) || [];
    arr.push({
      ...line,
      items: itemMap.get(line.item_id),
      storage_locations: line.storage_location_id ? locMap.get(line.storage_location_id) ?? null : null,
    });
    returnItemsByReturn.set(rId, arr);
  }
  const stockReturns: StockReturn[] = rawStockReturns.map((ret) => ({
    ...ret,
    departments: deptMap.get(ret.department_id),
    warehouses: whMap.get(ret.warehouse_id),
    stock_return_items: returnItemsByReturn.get(ret.id) || [],
    receiver: profileMap.get(ret.received_by),
    inspector: ret.inspected_by ? profileMap.get(ret.inspected_by) : undefined,
  }));

  const countItemsByCount = new Map<string, InventoryCountItem[]>();
  for (const line of rawCountItems) {
    const cId = line.count_id || '';
    const arr = countItemsByCount.get(cId) || [];
    arr.push({
      ...line,
      items: itemMap.get(line.item_id),
      storage_locations: line.storage_location_id ? locMap.get(line.storage_location_id) ?? null : null,
    });
    countItemsByCount.set(cId, arr);
  }
  const inventoryCounts: InventoryCount[] = rawCounts.map((cnt) => ({
    ...cnt,
    warehouses: whMap.get(cnt.warehouse_id),
    inventory_count_items: countItemsByCount.get(cnt.id) || [],
    counter: profileMap.get(cnt.counted_by),
    approver: cnt.approved_by ? profileMap.get(cnt.approved_by) : undefined,
  }));

  const stockAdjustments: StockAdjustment[] = rawAdjustments.map((adj) => ({
    ...adj,
    items: itemMap.get(adj.item_id),
    warehouses: whMap.get(adj.warehouse_id),
    creator: profileMap.get(adj.created_by),
    approver: adj.approved_by ? profileMap.get(adj.approved_by) : undefined,
  }));

  const assets: Asset[] = rawAssets.map((a) => ({
    ...a,
    departments: a.department_id ? deptMap.get(a.department_id) ?? null : null,
  }));
  const assetMap = new Map(assets.map((a) => [a.id, a]));

  const assetMovements: AssetMovement[] = rawAssetMovements.map((am) => ({
    ...am,
    assets: assetMap.get(am.asset_id),
    from_department: am.from_department_id ? deptMap.get(am.from_department_id) ?? null : null,
    to_department: am.to_department_id ? deptMap.get(am.to_department_id) ?? null : null,
  }));

  const assetMaintenance: AssetMaintenance[] = rawAssetMaintenance.map((mnt) => ({
    ...mnt,
    assets: assetMap.get(mnt.asset_id),
  }));

  const movements: StockMovement[] = rawMovements.map((m) => ({
    ...m,
    items: itemMap.get(m.item_id),
    departments: m.department_id ? deptMap.get(m.department_id) ?? null : null,
    user_profiles: m.performed_by ? profileMap.get(m.performed_by) ?? null : null,
    storage_locations: m.storage_location_id ? locMap.get(m.storage_location_id) ?? null : null,
  }));

  const pdfImportBatches: PdfImportBatch[] = rawPdfBatches.map((b) => ({
    ...b,
    warehouses: whMap.get(b.warehouse_id) ?? null,
    suppliers: b.supplier_id ? supMap.get(b.supplier_id) ?? null : null,
  }));

  return {
    warehouses: rawWarehouses,
    storageLocations: rawLocations,
    departments: rawDepartments,
    suppliers: rawSuppliers,
    items,
    balances,
    batches,
    receipts,
    movements,
    auditLogs: rawAuditLogs,
    userProfiles,
    importBatches: rawImportBatches,
    issueRequests,
    reservations,
    stockIssues,
    stockReturns,
    inventoryCounts,
    stockAdjustments,
    assets,
    assetMovements,
    assetMaintenance,
    approvalHistory: rawApprovalHistory,
    itemCategories: rawCategories,
    pdfImportBatches,
  };
}

export async function fetchPdfImportRowsForBatch(
  batchId: string,
  itemsById?: Map<string, Item>
): Promise<PdfImportRowRecord[]> {
  try {
    // Query with single where clause + limit (sort client-side to avoid requiring composite index)
    const snap = await getDocs(
      query(collection(db, 'pdf_import_rows'), where('batch_id', '==', batchId), limit(1000))
    );
    const rows = snap.docs.map((d) =>
      mapDocData<PdfImportRowRecord & Record<string, unknown>>(d.id, d.data() as Record<string, unknown>)
    );
    rows.sort((a, b) => Number(a.row_index) - Number(b.row_index));
    if (itemsById) {
      return rows.map((r) => ({
        ...r,
        items: r.matched_item_id ? itemsById.get(r.matched_item_id) ?? null : null,
      }));
    }
    return rows;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'pdf_import_rows');
  }
}

export async function updateHospitalLogoSetting(params: {
  actor: UserProfile;
  logoDataUrl: string;
  logoPath: string;
  logoMime: string;
  logoFilename: string;
}): Promise<void> {
  if (params.logoDataUrl.length > 900_000) {
    throw new Error('Logo image exceeds maximum Firestore document size (~900 KB after encoding)');
  }
  const path = `hospital_settings/${HOSPITAL_SETTINGS_DOC_ID}`;
  try {
    await setDoc(doc(db, 'hospital_settings', HOSPITAL_SETTINGS_DOC_ID), {
      id: HOSPITAL_SETTINGS_DOC_ID,
      hospital_logo_data_url: params.logoDataUrl,
      hospital_logo_path: params.logoPath,
      hospital_logo_mime: params.logoMime,
      hospital_logo_filename: params.logoFilename,
      updated_by: params.actor.id,
      updated_at: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
