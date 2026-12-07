import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Transaction,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebaseClient';
import {
  balanceDocId,
  batchDocId,
  deterministicDocId,
  formatCounterNumber,
  newRandomDocId,
  normalizeKeySegment,
  roundQty,
  timestampToIso,
  uniquenessLockId,
} from './firestoreIds';
import { isDateExpired } from './inventoryLedgerLogic';
import type {
  Asset,
  AssetCondition,
  AssetMaintenance,
  AssetMovementType,
  AssetStatus,
  Department,
  EntityStatus,
  ImportBatch,
  Item,
  ItemCategoryRecord,
  MaintenancePartUsed,
  MaintenanceStatus,
  MaintenanceType,
  ReceiptAttachment,
  StorageLocation,
  Supplier,
  UserProfile,
  UserRole,
  Warehouse,
} from '../types/erp';

export async function allocateCountersInTx(
  tx: Transaction,
  counterId: string,
  count = 1
): Promise<{ startSeq: number; writeUpdate: () => void }> {
  const ref = doc(db, 'system_counters', counterId);
  const snap = await tx.get(ref);
  const currentSeq = snap.exists() ? Number((snap.data() as { seq?: number }).seq || 0) : 0;
  const nextSeq = currentSeq + Math.max(1, count);
  return {
    startSeq: currentSeq + 1,
    writeUpdate: () => {
      tx.set(ref, {
        id: counterId,
        seq: nextSeq,
        updated_at: serverTimestamp(),
      });
    },
  };
}

export function buildAuditLogPayload(
  actor: UserProfile,
  params: {
    action: string;
    documentType: string;
    documentId?: string | null;
    documentNumber?: string;
    oldValues?: Record<string, unknown> | null;
    newValues?: Record<string, unknown> | null;
    details: string;
  }
) {
  const id = newRandomDocId('aud');
  return {
    id,
    data: {
      id,
      user_id: actor.id,
      user_email: actor.email || '',
      user_name: actor.full_name_en || actor.full_name_ar || actor.email || '',
      action: params.action.slice(0, 120),
      document_type: params.documentType.slice(0, 80),
      document_id: params.documentId ?? null,
      document_number: (params.documentNumber ?? '').slice(0, 120),
      old_values: params.oldValues ?? null,
      new_values: params.newValues ?? null,
      details: (params.details ?? '').slice(0, 2000),
      created_at: serverTimestamp(),
    },
  };
}

export function buildStockMovementPayload(params: {
  id?: string;
  movementNumber: string;
  warehouseId: string;
  itemId: string;
  batchId: string | null;
  storageLocationId: string | null;
  departmentId?: string | null;
  movementType: string;
  quantityChange: number;
  balanceBefore: number;
  balanceAfter: number;
  unit: string;
  batchNumber: string;
  productionDate?: string | null;
  expiryDate?: string | null;
  serialNumber?: string;
  referenceType: string;
  referenceId: string | null;
  referenceNumber: string;
  idempotencyKey?: string | null;
  notes: string;
  actorId: string;
}) {
  const id = params.id || newRandomDocId('mov');
  return {
    id,
    data: {
      id,
      movement_number: params.movementNumber,
      warehouse_id: params.warehouseId,
      item_id: params.itemId,
      batch_id: params.batchId ?? null,
      storage_location_id: params.storageLocationId ?? null,
      department_id: params.departmentId ?? null,
      movement_type: params.movementType,
      quantity_change: roundQty(params.quantityChange),
      balance_before: roundQty(params.balanceBefore),
      balance_after: roundQty(params.balanceAfter),
      unit: (params.unit || 'Unit').slice(0, 64),
      batch_number: (params.batchNumber || '').slice(0, 120),
      production_date: params.productionDate || null,
      expiry_date: params.expiryDate || null,
      serial_number: (params.serialNumber || '').slice(0, 120),
      reference_type: params.referenceType.slice(0, 64),
      reference_id: params.referenceId ?? null,
      reference_number: (params.referenceNumber || '').slice(0, 120),
      idempotency_key: params.idempotencyKey ?? null,
      notes: (params.notes || '').slice(0, 1000),
      performed_by: params.actorId,
      created_at: serverTimestamp(),
    },
  };
}

// -----------------------------------------------------------------------------
// Warehouses & Storage Locations
// -----------------------------------------------------------------------------
export async function saveWarehouse(
  actor: UserProfile,
  input: {
    id?: string;
    warehouse_code: string;
    name_ar: string;
    name_en: string;
    location_description: string;
    is_central: boolean;
    status: EntityStatus;
  }
): Promise<Warehouse> {
  const code = input.warehouse_code.trim();
  if (!code) throw new Error('Warehouse code is required');

  try {
    return await runTransaction(db, async (tx) => {
      const id = input.id || newRandomDocId('wh');
      const whRef = doc(db, 'warehouses', id);
      const lockId = uniquenessLockId('warehouse_code', code);
      const lockRef = doc(db, 'uniqueness_locks', lockId);

      const [existingSnap, lockSnap] = await Promise.all([
        input.id ? tx.get(whRef) : Promise.resolve(null),
        tx.get(lockRef),
      ]);

      let oldLockRef: ReturnType<typeof doc> | null = null;
      if (existingSnap?.exists()) {
        const oldData = existingSnap.data() as Warehouse;
        const oldCodeNorm = normalizeKeySegment(oldData.warehouse_code);
        const newCodeNorm = normalizeKeySegment(code);
        if (oldCodeNorm !== newCodeNorm) {
          if (lockSnap.exists()) {
            throw new Error(`DUPLICATE_CODE: Warehouse code ${code} already exists`);
          }
          oldLockRef = doc(db, 'uniqueness_locks', uniquenessLockId('warehouse_code', oldData.warehouse_code));
        }
      } else if (lockSnap.exists()) {
        throw new Error(`DUPLICATE_CODE: Warehouse code ${code} already exists`);
      }

      if (existingSnap?.exists()) {
        tx.update(whRef, {
          warehouse_code: code,
          name_ar: input.name_ar.trim(),
          name_en: input.name_en.trim(),
          location_description: input.location_description.trim(),
          is_central: Boolean(input.is_central),
          status: input.status,
          updated_at: serverTimestamp(),
        });
        if (oldLockRef) {
          tx.delete(oldLockRef);
          tx.set(lockRef, { kind: 'warehouse_code', target_id: id, created_at: serverTimestamp() });
        }
      } else {
        tx.set(whRef, {
          id,
          warehouse_code: code,
          name_ar: input.name_ar.trim(),
          name_en: input.name_en.trim(),
          location_description: input.location_description.trim(),
          is_central: Boolean(input.is_central),
          status: input.status,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
        tx.set(lockRef, { kind: 'warehouse_code', target_id: id, created_at: serverTimestamp() });
      }

      const aud = buildAuditLogPayload(actor, {
        action: existingSnap?.exists() ? 'UPDATE_WAREHOUSE' : 'CREATE_WAREHOUSE',
        documentType: 'warehouse',
        documentId: id,
        documentNumber: code,
        newValues: { warehouse_code: code, name_en: input.name_en },
        details: `${existingSnap?.exists() ? 'Updated' : 'Created'} warehouse ${code}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);

      return {
        id,
        warehouse_code: code,
        name_ar: input.name_ar.trim(),
        name_en: input.name_en.trim(),
        location_description: input.location_description.trim(),
        is_central: Boolean(input.is_central),
        status: input.status,
        created_at: new Date().toISOString(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'warehouses');
  }
}

export async function saveStorageLocation(
  actor: UserProfile,
  input: {
    id?: string;
    warehouse_id: string;
    location_code: string;
    zone: string;
    rack: string;
    shelf: string;
    bin: string;
    storage_condition: string;
    description: string;
    status: EntityStatus;
  }
): Promise<void> {
  const code = input.location_code.trim();
  if (!code) throw new Error('Location code is required');

  try {
    await runTransaction(db, async (tx) => {
      const id = input.id || newRandomDocId('loc');
      const locRef = doc(db, 'storage_locations', id);
      const lockKey = `${input.warehouse_id}::${normalizeKeySegment(code)}`;
      const lockRef = doc(db, 'uniqueness_locks', uniquenessLockId('storage_location', lockKey));

      const [existingSnap, lockSnap] = await Promise.all([
        input.id ? tx.get(locRef) : Promise.resolve(null),
        tx.get(lockRef),
      ]);

      let oldLockRef: ReturnType<typeof doc> | null = null;
      if (existingSnap?.exists()) {
        const prev = existingSnap.data() as StorageLocation;
        const prevKey = `${prev.warehouse_id}::${normalizeKeySegment(prev.location_code)}`;
        if (prevKey !== lockKey) {
          if (lockSnap.exists()) {
            throw new Error(`DUPLICATE_CODE: Storage location ${code} already exists in warehouse`);
          }
          oldLockRef = doc(db, 'uniqueness_locks', uniquenessLockId('storage_location', prevKey));
        }
        tx.update(locRef, {
          location_code: code,
          zone: input.zone.trim(),
          rack: input.rack.trim(),
          shelf: input.shelf.trim(),
          bin: input.bin.trim(),
          storage_condition: input.storage_condition.trim() || 'Room Temp',
          description: input.description.trim(),
          status: input.status,
          updated_at: serverTimestamp(),
        });
        if (oldLockRef) {
          tx.delete(oldLockRef);
          tx.set(lockRef, { kind: 'storage_location', target_id: id, created_at: serverTimestamp() });
        }
      } else {
        if (lockSnap.exists()) {
          throw new Error(`DUPLICATE_CODE: Storage location ${code} already exists in warehouse`);
        }
        tx.set(locRef, {
          id,
          warehouse_id: input.warehouse_id,
          location_code: code,
          zone: input.zone.trim(),
          rack: input.rack.trim(),
          shelf: input.shelf.trim(),
          bin: input.bin.trim(),
          storage_condition: input.storage_condition.trim() || 'Room Temp',
          description: input.description.trim(),
          status: input.status,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
        tx.set(lockRef, { kind: 'storage_location', target_id: id, created_at: serverTimestamp() });
      }

      const aud = buildAuditLogPayload(actor, {
        action: existingSnap?.exists() ? 'UPDATE_STORAGE_LOCATION' : 'CREATE_STORAGE_LOCATION',
        documentType: 'storage_location',
        documentId: id,
        documentNumber: code,
        details: `Saved storage location ${code}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'storage_locations');
  }
}

// -----------------------------------------------------------------------------
// Departments & Suppliers
// -----------------------------------------------------------------------------
export async function saveDepartment(
  actor: UserProfile,
  input: {
    id?: string;
    department_code: string;
    name_ar: string;
    name_en: string;
    department_type: string;
    manager_name: string;
    contact_info: string;
    status: EntityStatus;
  }
): Promise<Department> {
  const code = input.department_code.trim();
  if (!code) throw new Error('Department code is required');

  try {
    return await runTransaction(db, async (tx) => {
      const id = input.id || newRandomDocId('dept');
      const ref = doc(db, 'departments', id);
      const lockRef = doc(db, 'uniqueness_locks', uniquenessLockId('department_code', code));

      const [existingSnap, lockSnap] = await Promise.all([
        input.id ? tx.get(ref) : Promise.resolve(null),
        tx.get(lockRef),
      ]);

      let oldLockRef: ReturnType<typeof doc> | null = null;
      if (existingSnap?.exists()) {
        const prev = existingSnap.data() as Department;
        if (normalizeKeySegment(prev.department_code) !== normalizeKeySegment(code)) {
          if (lockSnap.exists()) {
            throw new Error(`DUPLICATE_CODE: Department code ${code} already exists`);
          }
          oldLockRef = doc(db, 'uniqueness_locks', uniquenessLockId('department_code', prev.department_code));
        }
        tx.update(ref, {
          department_code: code,
          name_ar: input.name_ar.trim(),
          name_en: input.name_en.trim(),
          department_type: input.department_type.trim() || 'Clinical',
          manager_name: input.manager_name.trim(),
          contact_info: input.contact_info.trim(),
          status: input.status,
          updated_at: serverTimestamp(),
        });
        if (oldLockRef) {
          tx.delete(oldLockRef);
          tx.set(lockRef, { kind: 'department_code', target_id: id, created_at: serverTimestamp() });
        }
      } else {
        if (lockSnap.exists()) {
          throw new Error(`DUPLICATE_CODE: Department code ${code} already exists`);
        }
        tx.set(ref, {
          id,
          department_code: code,
          name_ar: input.name_ar.trim(),
          name_en: input.name_en.trim(),
          department_type: input.department_type.trim() || 'Clinical',
          manager_name: input.manager_name.trim(),
          contact_info: input.contact_info.trim(),
          status: input.status,
          created_by: actor.id,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
        tx.set(lockRef, { kind: 'department_code', target_id: id, created_at: serverTimestamp() });
      }

      const aud = buildAuditLogPayload(actor, {
        action: existingSnap?.exists() ? 'UPDATE_DEPARTMENT' : 'CREATE_DEPARTMENT',
        documentType: 'department',
        documentId: id,
        documentNumber: code,
        newValues: { department_code: code, name_en: input.name_en },
        details: `${existingSnap?.exists() ? 'Updated' : 'Created'} department ${code}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);

      return {
        id,
        department_code: code,
        name_ar: input.name_ar.trim(),
        name_en: input.name_en.trim(),
        department_type: input.department_type.trim() || 'Clinical',
        manager_name: input.manager_name.trim(),
        contact_info: input.contact_info.trim(),
        status: input.status,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'departments');
  }
}

export async function toggleDepartmentStatus(
  actor: UserProfile,
  dept: Department
): Promise<EntityStatus> {
  const nextStatus: EntityStatus = dept.status === 'active' ? 'inactive' : 'active';
  try {
    await runTransaction(db, async (tx) => {
      tx.update(doc(db, 'departments', dept.id), {
        status: nextStatus,
        updated_at: serverTimestamp(),
      });
      const aud = buildAuditLogPayload(actor, {
        action: 'TOGGLE_DEPARTMENT_STATUS',
        documentType: 'department',
        documentId: dept.id,
        documentNumber: dept.department_code,
        oldValues: { status: dept.status },
        newValues: { status: nextStatus },
        details: `Changed department ${dept.department_code} status to ${nextStatus}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
    return nextStatus;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `departments/${dept.id}`);
  }
}

export async function saveSupplier(
  actor: UserProfile,
  input: {
    id?: string;
    supplier_code: string;
    name: string;
    contact_person: string;
    phone: string;
    email: string;
    address: string;
    notes: string;
    status: EntityStatus;
  }
): Promise<Supplier> {
  const code = input.supplier_code.trim();
  if (!code) throw new Error('Supplier code is required');

  try {
    return await runTransaction(db, async (tx) => {
      const id = input.id || newRandomDocId('sup');
      const ref = doc(db, 'suppliers', id);
      const lockRef = doc(db, 'uniqueness_locks', uniquenessLockId('supplier_code', code));

      const [existingSnap, lockSnap] = await Promise.all([
        input.id ? tx.get(ref) : Promise.resolve(null),
        tx.get(lockRef),
      ]);

      let oldLockRef: ReturnType<typeof doc> | null = null;
      if (existingSnap?.exists()) {
        const prev = existingSnap.data() as Supplier;
        if (normalizeKeySegment(prev.supplier_code) !== normalizeKeySegment(code)) {
          if (lockSnap.exists()) {
            throw new Error(`DUPLICATE_CODE: Supplier code ${code} already exists`);
          }
          oldLockRef = doc(db, 'uniqueness_locks', uniquenessLockId('supplier_code', prev.supplier_code));
        }
        tx.update(ref, {
          supplier_code: code,
          name: input.name.trim(),
          contact_person: input.contact_person.trim(),
          phone: input.phone.trim(),
          email: input.email.trim(),
          address: input.address.trim(),
          notes: input.notes.trim(),
          status: input.status,
          updated_at: serverTimestamp(),
        });
        if (oldLockRef) {
          tx.delete(oldLockRef);
          tx.set(lockRef, { kind: 'supplier_code', target_id: id, created_at: serverTimestamp() });
        }
      } else {
        if (lockSnap.exists()) {
          throw new Error(`DUPLICATE_CODE: Supplier code ${code} already exists`);
        }
        tx.set(ref, {
          id,
          supplier_code: code,
          name: input.name.trim(),
          contact_person: input.contact_person.trim(),
          phone: input.phone.trim(),
          email: input.email.trim(),
          address: input.address.trim(),
          notes: input.notes.trim(),
          status: input.status,
          created_by: actor.id,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
        tx.set(lockRef, { kind: 'supplier_code', target_id: id, created_at: serverTimestamp() });
      }

      const aud = buildAuditLogPayload(actor, {
        action: existingSnap?.exists() ? 'UPDATE_SUPPLIER' : 'CREATE_SUPPLIER',
        documentType: 'supplier',
        documentId: id,
        documentNumber: code,
        newValues: { supplier_code: code, name: input.name },
        details: `${existingSnap?.exists() ? 'Updated' : 'Created'} supplier ${code}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);

      return {
        id,
        supplier_code: code,
        name: input.name.trim(),
        contact_person: input.contact_person.trim(),
        phone: input.phone.trim(),
        email: input.email.trim(),
        address: input.address.trim(),
        notes: input.notes.trim(),
        status: input.status,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'suppliers');
  }
}

export async function toggleSupplierStatus(
  actor: UserProfile,
  sup: Supplier
): Promise<EntityStatus> {
  const nextStatus: EntityStatus = sup.status === 'active' ? 'inactive' : 'active';
  try {
    await runTransaction(db, async (tx) => {
      tx.update(doc(db, 'suppliers', sup.id), {
        status: nextStatus,
        updated_at: serverTimestamp(),
      });
      const aud = buildAuditLogPayload(actor, {
        action: 'TOGGLE_SUPPLIER_STATUS',
        documentType: 'supplier',
        documentId: sup.id,
        documentNumber: sup.supplier_code,
        oldValues: { status: sup.status },
        newValues: { status: nextStatus },
        details: `Changed supplier ${sup.supplier_code} status to ${nextStatus}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
    return nextStatus;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `suppliers/${sup.id}`);
  }
}

// -----------------------------------------------------------------------------
// Item Categories, Item Master, Item Units, & Opening Balance
// -----------------------------------------------------------------------------
export async function createConfirmedItemCategory(
  actor: UserProfile,
  input: { name: string; nameAr?: string; nameEn?: string }
): Promise<ItemCategoryRecord> {
  const cleanName = input.name.trim();
  if (!cleanName) throw new Error('Category name is required');
  const catId = deterministicDocId('cat', cleanName.toLowerCase());
  const nameAr = (input.nameAr || '').trim() || cleanName;
  const nameEn = (input.nameEn || '').trim() || cleanName;

  try {
    await runTransaction(db, async (tx) => {
      const catRef = doc(db, 'item_categories', catId);
      const snap = await tx.get(catRef);
      if (snap.exists()) {
        tx.update(catRef, {
          name_ar: nameAr,
          name_en: nameEn,
        });
      } else {
        tx.set(catRef, {
          id: catId,
          name: cleanName,
          name_ar: nameAr,
          name_en: nameEn,
          is_system: false,
          created_by: actor.id,
          created_at: serverTimestamp(),
        });
      }
    });
    return {
      id: catId,
      name: cleanName,
      name_ar: nameAr,
      name_en: nameEn,
      is_system: false,
      created_by: actor.id,
      created_at: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `item_categories/${catId}`);
  }
}

export async function createItemWithOpeningBalance(
  actor: UserProfile,
  params: {
    item: {
      item_code: string;
      barcode?: string;
      name_ar?: string;
      name_en?: string;
      main_category: string;
      subcategory?: string;
      description?: string;
      unit_of_measure: string;
      manufacturer?: string;
      model_number?: string;
      min_stock_level?: number;
      max_stock_level?: number;
      reorder_level?: number;
      is_batch_tracked?: boolean;
      is_expiry_tracked?: boolean;
      is_serialized?: boolean;
      storage_requirements?: string;
      status?: EntityStatus;
    };
    units?: Array<{
      unit_name: string;
      conversion_factor: number;
      barcode?: string;
      is_default?: boolean;
    }>;
    opening?: {
      quantity?: number;
      warehouse_id?: string | null;
      conversion_factor?: number;
      storage_location_id?: string | null;
      batch_number?: string;
      production_date?: string | null;
      expiry_date?: string | null;
      document_reference?: string;
      notes?: string;
    } | null;
  }
): Promise<{ item_id: string; item_code: string; opening_quantity_posted: number }> {
  const itemCode = params.item.item_code.trim();
  const barcode = (params.item.barcode || '').trim();
  const uom = (params.item.unit_of_measure || '').trim() || 'Piece';
  if (!itemCode) throw new Error('Item code is required');

  const openQty = roundQty(Number(params.opening?.quantity || 0));
  const openCf = Math.max(0.0001, Number(params.opening?.conversion_factor || 1));
  const baseQty = openQty > 0 ? roundQty(openQty * openCf) : 0;

  let warehouseId = (params.opening?.warehouse_id || '').trim();
  if (baseQty > 0 && !warehouseId) {
    const whSnap = await getDocs(
      query(collection(db, 'warehouses'), where('is_central', '==', true), limit(5))
    );
    const activeWh = whSnap.docs.find((d) => (d.data() as Warehouse).status === 'active');
    warehouseId = activeWh?.id || '';
  }
  if (baseQty > 0 && !warehouseId) {
    throw new Error('Warehouse is required to record an opening balance');
  }

  const batchNum = (params.opening?.batch_number || '').trim();
  const prodDate = params.opening?.production_date || null;
  const expDate = params.opening?.expiry_date || null;
  const locId = params.opening?.storage_location_id || null;

  if (baseQty > 0) {
    if (params.item.is_batch_tracked && !batchNum) {
      throw new Error(`Batch number is required for opening balance of batch-tracked item ${itemCode}`);
    }
    if (params.item.is_expiry_tracked && !expDate) {
      throw new Error(`Expiry date is required for opening balance of expiry-tracked item ${itemCode}`);
    }
    if (isDateExpired(expDate)) {
      throw new Error(`Cannot record expired opening balance (${expDate}) for item ${itemCode}`);
    }
  }

  try {
    return await runTransaction(db, async (tx) => {
      const itemId = newRandomDocId('itm');
      const itemRef = doc(db, 'items', itemId);
      const codeLockRef = doc(db, 'uniqueness_locks', uniquenessLockId('item_code', itemCode));
      const barcodeLockRef = barcode
        ? doc(db, 'uniqueness_locks', uniquenessLockId('barcode', barcode))
        : null;

      const codeLockSnap = await tx.get(codeLockRef);
      if (codeLockSnap.exists()) {
        throw new Error(`DUPLICATE_ITEM_CODE: Item code ${itemCode} already exists`);
      }
      if (barcodeLockRef) {
        const barcodeSnap = await tx.get(barcodeLockRef);
        if (barcodeSnap.exists()) {
          throw new Error(`DUPLICATE_BARCODE: Barcode ${barcode} already exists`);
        }
      }

      const counterHandle = baseQty > 0 ? await allocateCountersInTx(tx, 'stock_movement_seq', 1) : null;
      const balRef = baseQty > 0 ? doc(db, 'inventory_balances', balanceDocId(warehouseId, itemId)) : null;
      const bId = baseQty > 0 ? batchDocId({ warehouseId, itemId, storageLocationId: locId, batchNumber: batchNum, serialNumber: '' }) : '';
      const batchRef = baseQty > 0 ? doc(db, 'inventory_batches', bId) : null;
      if (balRef) await tx.get(balRef);
      if (batchRef) await tx.get(batchRef);

      tx.set(itemRef, {
        id: itemId,
        item_code: itemCode,
        barcode,
        name_ar: (params.item.name_ar || '').trim(),
        name_en: (params.item.name_en || '').trim(),
        main_category: params.item.main_category,
        subcategory: (params.item.subcategory || '').trim(),
        description: (params.item.description || '').trim(),
        unit_of_measure: uom,
        manufacturer: (params.item.manufacturer || '').trim(),
        model_number: (params.item.model_number || '').trim(),
        min_stock_level: Number(params.item.min_stock_level || 0),
        max_stock_level: Number(params.item.max_stock_level || 0),
        reorder_level: Number(params.item.reorder_level || 0),
        is_batch_tracked: Boolean(params.item.is_batch_tracked),
        is_expiry_tracked: Boolean(params.item.is_expiry_tracked),
        is_serialized: Boolean(params.item.is_serialized),
        storage_requirements: (params.item.storage_requirements || '').trim(),
        status: params.item.status || 'active',
        created_by: actor.id,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });

      tx.set(codeLockRef, { kind: 'item_code', target_id: itemId, created_at: serverTimestamp() });
      if (barcodeLockRef) {
        tx.set(barcodeLockRef, { kind: 'barcode', target_id: itemId, created_at: serverTimestamp() });
      }

      // Base unit + additional units deduplicated by name
      const seenUnits = new Set<string>([uom.toLowerCase()]);
      const baseUnitId = deterministicDocId('unit', itemId, uom.toLowerCase());
      tx.set(doc(db, 'item_units', baseUnitId), {
        id: baseUnitId,
        item_id: itemId,
        unit_name: uom,
        conversion_factor: 1,
        barcode,
        is_default: true,
        created_at: serverTimestamp(),
      });

      for (const extra of params.units || []) {
        const cleanU = (extra.unit_name || '').trim();
        if (!cleanU || seenUnits.has(cleanU.toLowerCase())) continue;
        seenUnits.add(cleanU.toLowerCase());
        const unitId = deterministicDocId('unit', itemId, cleanU.toLowerCase());
        tx.set(doc(db, 'item_units', unitId), {
          id: unitId,
          item_id: itemId,
          unit_name: cleanU,
          conversion_factor: Math.max(0.0001, Number(extra.conversion_factor || 1)),
          barcode: (extra.barcode || '').trim(),
          is_default: Boolean(extra.is_default),
          created_at: serverTimestamp(),
        });
      }

      if (baseQty > 0 && balRef && batchRef && counterHandle) {
        counterHandle.writeUpdate();
        const movNum = formatCounterNumber('MOV', counterHandle.startSeq, 6);
        const idemKey = `OPEN-${itemId}-${warehouseId}`;

        tx.set(batchRef, {
          id: bId,
          warehouse_id: warehouseId,
          item_id: itemId,
          storage_location_id: locId,
          batch_number: batchNum,
          production_date: prodDate,
          expiry_date: expDate,
          serial_number: '',
          available_quantity: baseQty,
          reserved_quantity: 0,
          quarantined_quantity: 0,
          last_movement_at: serverTimestamp(),
          created_at: serverTimestamp(),
        });

        tx.set(balRef, {
          id: balanceDocId(warehouseId, itemId),
          warehouse_id: warehouseId,
          item_id: itemId,
          available_quantity: baseQty,
          reserved_quantity: 0,
          total_quantity: baseQty,
          updated_at: serverTimestamp(),
        });

        const mov = buildStockMovementPayload({
          movementNumber: movNum,
          warehouseId,
          itemId,
          batchId: bId,
          storageLocationId: locId,
          movementType: 'opening_balance',
          quantityChange: baseQty,
          balanceBefore: 0,
          balanceAfter: baseQty,
          unit: uom,
          batchNumber: batchNum,
          productionDate: prodDate,
          expiryDate: expDate,
          referenceType: 'opening_balance',
          referenceId: itemId,
          referenceNumber: params.opening?.document_reference?.trim() || `OPEN-${itemCode}`,
          idempotencyKey: idemKey,
          notes: params.opening?.notes || 'Opening balance recorded on item creation',
          actorId: actor.id,
        });
        tx.set(doc(db, 'stock_movements', mov.id), mov.data);
      }

      const aud = buildAuditLogPayload(actor, {
        action: baseQty > 0 ? 'CREATE_ITEM_WITH_OPENING_BALANCE' : 'CREATE_ITEM',
        documentType: 'item',
        documentId: itemId,
        documentNumber: itemCode,
        newValues: { item_code: itemCode, barcode, opening_quantity: baseQty },
        details:
          baseQty > 0
            ? `Item master created with opening balance (${baseQty} ${uom})`
            : 'Item master created without initial stock movement',
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);

      return {
        item_id: itemId,
        item_code: itemCode,
        opening_quantity_posted: baseQty,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'items');
  }
}

export async function updateItemAndUnits(
  actor: UserProfile,
  existingItem: Item,
  payload: {
    item_code: string;
    barcode: string;
    name_ar: string;
    name_en: string;
    main_category: string;
    subcategory: string;
    description: string;
    unit_of_measure: string;
    manufacturer: string;
    model_number: string;
    min_stock_level: number;
    max_stock_level: number;
    reorder_level: number;
    is_batch_tracked: boolean;
    is_expiry_tracked: boolean;
    is_serialized: boolean;
    storage_requirements: string;
    status: EntityStatus;
  },
  units: Array<{
    unit_name: string;
    conversion_factor: number;
    barcode: string;
    is_default: boolean;
  }>
): Promise<void> {
  const newCode = payload.item_code.trim();
  const newBarcode = payload.barcode.trim();
  const newUom = payload.unit_of_measure.trim() || 'Piece';
  if (!newCode) throw new Error('Item code is required');

  // Pre-query existing unit documents for this item
  const existingUnitsSnap = await getDocs(
    query(collection(db, 'item_units'), where('item_id', '==', existingItem.id), limit(50))
  );

  try {
    await runTransaction(db, async (tx) => {
      const itemRef = doc(db, 'items', existingItem.id);
      const oldCodeNorm = normalizeKeySegment(existingItem.item_code);
      const newCodeNorm = normalizeKeySegment(newCode);
      const oldBarNorm = normalizeKeySegment(existingItem.barcode);
      const newBarNorm = normalizeKeySegment(newBarcode);

      const newCodeLockRef = doc(db, 'uniqueness_locks', uniquenessLockId('item_code', newCode));
      const newBarLockRef = newBarcode
        ? doc(db, 'uniqueness_locks', uniquenessLockId('barcode', newBarcode))
        : null;

      if (oldCodeNorm !== newCodeNorm) {
        const s = await tx.get(newCodeLockRef);
        if (s.exists()) {
          throw new Error(`DUPLICATE_ITEM_CODE: Item code ${newCode} already exists`);
        }
      }
      if (newBarLockRef && oldBarNorm !== newBarNorm) {
        const s = await tx.get(newBarLockRef);
        if (s.exists()) {
          throw new Error(`DUPLICATE_BARCODE: Barcode ${newBarcode} already exists`);
        }
      }

      tx.update(itemRef, {
        item_code: newCode,
        barcode: newBarcode,
        name_ar: payload.name_ar.trim(),
        name_en: payload.name_en.trim(),
        main_category: payload.main_category,
        subcategory: payload.subcategory.trim(),
        description: payload.description.trim(),
        unit_of_measure: newUom,
        manufacturer: payload.manufacturer.trim(),
        model_number: payload.model_number.trim(),
        min_stock_level: Number(payload.min_stock_level || 0),
        max_stock_level: Number(payload.max_stock_level || 0),
        reorder_level: Number(payload.reorder_level || 0),
        is_batch_tracked: Boolean(payload.is_batch_tracked),
        is_expiry_tracked: Boolean(payload.is_expiry_tracked),
        is_serialized: Boolean(payload.is_serialized),
        storage_requirements: payload.storage_requirements.trim(),
        status: payload.status,
        updated_at: serverTimestamp(),
      });

      if (oldCodeNorm !== newCodeNorm) {
        tx.delete(doc(db, 'uniqueness_locks', uniquenessLockId('item_code', existingItem.item_code)));
        tx.set(newCodeLockRef, { kind: 'item_code', target_id: existingItem.id, created_at: serverTimestamp() });
      }
      if (oldBarNorm !== newBarNorm) {
        if (existingItem.barcode.trim()) {
          tx.delete(doc(db, 'uniqueness_locks', uniquenessLockId('barcode', existingItem.barcode)));
        }
        if (newBarLockRef) {
          tx.set(newBarLockRef, { kind: 'barcode', target_id: existingItem.id, created_at: serverTimestamp() });
        }
      }

      // Replace item_units cleanly
      for (const uDoc of existingUnitsSnap.docs) {
        tx.delete(uDoc.ref);
      }

      const seen = new Set<string>([newUom.toLowerCase()]);
      const baseUid = deterministicDocId('unit', existingItem.id, newUom.toLowerCase());
      tx.set(doc(db, 'item_units', baseUid), {
        id: baseUid,
        item_id: existingItem.id,
        unit_name: newUom,
        conversion_factor: 1,
        barcode: newBarcode,
        is_default: true,
        created_at: serverTimestamp(),
      });
      for (const u of units) {
        const cleanU = u.unit_name.trim();
        if (!cleanU || seen.has(cleanU.toLowerCase())) continue;
        seen.add(cleanU.toLowerCase());
        const uid = deterministicDocId('unit', existingItem.id, cleanU.toLowerCase());
        tx.set(doc(db, 'item_units', uid), {
          id: uid,
          item_id: existingItem.id,
          unit_name: cleanU,
          conversion_factor: Math.max(0.0001, Number(u.conversion_factor || 1)),
          barcode: (u.barcode || '').trim(),
          is_default: Boolean(u.is_default),
          created_at: serverTimestamp(),
        });
      }

      const aud = buildAuditLogPayload(actor, {
        action: 'UPDATE_ITEM',
        documentType: 'item',
        documentId: existingItem.id,
        documentNumber: newCode,
        oldValues: { item_code: existingItem.item_code, status: existingItem.status },
        newValues: { item_code: newCode, status: payload.status },
        details: `Updated item ${newCode}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `items/${existingItem.id}`);
  }
}

export async function toggleItemStatus(
  actor: UserProfile,
  item: Item
): Promise<EntityStatus> {
  const nextStatus: EntityStatus = item.status === 'active' ? 'inactive' : 'active';
  try {
    await runTransaction(db, async (tx) => {
      tx.update(doc(db, 'items', item.id), {
        status: nextStatus,
        updated_at: serverTimestamp(),
      });
      const aud = buildAuditLogPayload(actor, {
        action: nextStatus === 'active' ? 'ACTIVATE_ITEM' : 'DEACTIVATE_ITEM',
        documentType: 'item',
        documentId: item.id,
        documentNumber: item.item_code,
        oldValues: { status: item.status },
        newValues: { status: nextStatus },
        details: `Changed item ${item.item_code} status to ${nextStatus}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
    return nextStatus;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `items/${item.id}`);
  }
}

export async function quickAddItemStock(
  actor: UserProfile,
  params: {
    warehouse_id: string;
    item_id: string;
    quantity: number;
    unit?: string | null;
    conversion_factor?: number;
    supplier_id?: string | null;
    source_label?: string;
    reference_number?: string;
    batch_number?: string;
    production_date?: string | null;
    expiry_date?: string | null;
    storage_location_id?: string | null;
    receipt_date?: string;
    notes?: string;
    attachments?: ReceiptAttachment[];
  }
): Promise<{
  receipt_id: string;
  receipt_number: string;
  movement_number: string;
  balance_before: number;
  balance_after: number;
}> {
  if (!params.quantity || params.quantity <= 0) {
    throw new Error('Added quantity must be greater than zero');
  }
  if (!params.warehouse_id) {
    throw new Error('Warehouse is required');
  }
  const cf = Math.max(0.0001, Number(params.conversion_factor || 1));
  const baseQty = roundQty(params.quantity * cf);
  const batchNum = (params.batch_number || '').trim();
  const prodDate = params.production_date || null;
  const expDate = params.expiry_date || null;
  const locId = params.storage_location_id || null;

  try {
    return await runTransaction(db, async (tx) => {
      const itemRef = doc(db, 'items', params.item_id);
      const balId = balanceDocId(params.warehouse_id, params.item_id);
      const balRef = doc(db, 'inventory_balances', balId);
      const batId = batchDocId({
        warehouseId: params.warehouse_id,
        itemId: params.item_id,
        storageLocationId: locId,
        batchNumber: batchNum,
        serialNumber: '',
      });
      const batRef = doc(db, 'inventory_batches', batId);

      const [itemSnap, balSnap, batSnap, rcvCounter, movCounter] = await Promise.all([
        tx.get(itemRef),
        tx.get(balRef),
        tx.get(batRef),
        allocateCountersInTx(tx, 'stock_receipt_seq', 1),
        allocateCountersInTx(tx, 'stock_movement_seq', 1),
      ]);

      if (!itemSnap.exists()) {
        throw new Error('Target item not found');
      }
      const item = itemSnap.data() as Item;
      if (item.is_batch_tracked && !batchNum) {
        throw new Error(`Batch number is required for batch-tracked item ${item.name_en} (${item.item_code})`);
      }
      if (item.is_expiry_tracked && !expDate) {
        throw new Error(`Expiry date is required for expiry-tracked item ${item.name_en} (${item.item_code})`);
      }
      if (isDateExpired(expDate)) {
        throw new Error(`Expired batch cannot be added to active stock for item ${item.item_code} (expiry: ${expDate})`);
      }

      const prevAvail = balSnap.exists() ? Number((balSnap.data() as { available_quantity: number }).available_quantity || 0) : 0;
      const prevRes = balSnap.exists() ? Number((balSnap.data() as { reserved_quantity: number }).reserved_quantity || 0) : 0;
      const physBefore = roundQty(prevAvail + prevRes);
      const physAfter = roundQty(physBefore + baseQty);

      const receiptId = newRandomDocId('rcp');
      const receiptLineId = newRandomDocId('rcpl');
      const receiptNum = formatCounterNumber('RCV', rcvCounter.startSeq, 5);
      const movNum = formatCounterNumber('MOV', movCounter.startSeq, 6);
      const nowIso = new Date().toISOString();

      rcvCounter.writeUpdate();
      movCounter.writeUpdate();

      tx.set(doc(db, 'stock_receipts', receiptId), {
        id: receiptId,
        receipt_number: receiptNum,
        receipt_date: params.receipt_date || nowIso.slice(0, 10),
        supplier_id: params.supplier_id || null,
        source_label: (params.source_label || '').trim(),
        warehouse_id: params.warehouse_id,
        reference_number: (params.reference_number || '').trim(),
        received_by: actor.id,
        approved_by: null,
        posted_by: actor.id,
        approved_at: null,
        posted_at: nowIso,
        notes: (params.notes || '').trim(),
        rejection_reason: '',
        attachments: params.attachments || [],
        status: 'posted',
        created_by: actor.id,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });

      tx.set(doc(db, 'stock_receipt_items', receiptLineId), {
        id: receiptLineId,
        receipt_id: receiptId,
        item_id: params.item_id,
        quantity: roundQty(params.quantity),
        unit: (params.unit || '').trim() || item.unit_of_measure,
        conversion_factor: cf,
        batch_number: batchNum,
        production_date: prodDate,
        expiry_date: expDate,
        serial_number: '',
        storage_location_id: locId,
        accepted_quantity: roundQty(params.quantity),
        rejected_quantity: 0,
        rejection_reason: '',
        created_at: serverTimestamp(),
      });

      if (batSnap.exists()) {
        const bPrev = Number((batSnap.data() as { available_quantity: number }).available_quantity || 0);
        tx.update(batRef, {
          available_quantity: roundQty(bPrev + baseQty),
          production_date: prodDate ?? (batSnap.data() as { production_date?: string | null }).production_date ?? null,
          expiry_date: expDate ?? (batSnap.data() as { expiry_date?: string | null }).expiry_date ?? null,
          last_movement_at: serverTimestamp(),
        });
      } else {
        tx.set(batRef, {
          id: batId,
          warehouse_id: params.warehouse_id,
          item_id: params.item_id,
          storage_location_id: locId,
          batch_number: batchNum,
          production_date: prodDate,
          expiry_date: expDate,
          serial_number: '',
          available_quantity: baseQty,
          reserved_quantity: 0,
          quarantined_quantity: 0,
          last_movement_at: serverTimestamp(),
          created_at: serverTimestamp(),
        });
      }

      if (balSnap.exists()) {
        tx.update(balRef, {
          available_quantity: roundQty(prevAvail + baseQty),
          total_quantity: physAfter,
          updated_at: serverTimestamp(),
        });
      } else {
        tx.set(balRef, {
          id: balId,
          warehouse_id: params.warehouse_id,
          item_id: params.item_id,
          available_quantity: baseQty,
          reserved_quantity: 0,
          total_quantity: baseQty,
          updated_at: serverTimestamp(),
        });
      }

      const mov = buildStockMovementPayload({
        movementNumber: movNum,
        warehouseId: params.warehouse_id,
        itemId: params.item_id,
        batchId: batId,
        storageLocationId: locId,
        movementType: 'receiving',
        quantityChange: baseQty,
        balanceBefore: physBefore,
        balanceAfter: physAfter,
        unit: item.unit_of_measure,
        batchNumber: batchNum,
        productionDate: prodDate,
        expiryDate: expDate,
        referenceType: 'stock_receipt',
        referenceId: receiptId,
        referenceNumber: receiptNum,
        idempotencyKey: `QUICK-RCV-${receiptId}-${receiptLineId}`,
        notes: (params.notes || '').trim() || (params.source_label || '').trim() || 'Quick stock addition',
        actorId: actor.id,
      });
      tx.set(doc(db, 'stock_movements', mov.id), mov.data);

      const aud = buildAuditLogPayload(actor, {
        action: 'QUICK_ADD_STOCK',
        documentType: 'stock_receipt',
        documentId: receiptId,
        documentNumber: receiptNum,
        oldValues: { item_code: item.item_code, balance_before: physBefore },
        newValues: { item_code: item.item_code, added_quantity: baseQty, balance_after: physAfter },
        details: `Quick stock receipt posted directly on existing item ${item.item_code}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);

      return {
        receipt_id: receiptId,
        receipt_number: receiptNum,
        movement_number: movNum,
        balance_before: physBefore,
        balance_after: physAfter,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'stock_receipts');
  }
}

export async function commitOpeningBalanceFromImport(
  actor: UserProfile,
  params: {
    warehouse_id: string;
    item_id: string;
    storage_location_id: string | null;
    batch_number: string;
    expiry_date: string | null;
    serial_number: string;
    quantity: number;
    unit: string;
    idempotency_key: string;
    import_batch_id: string | null;
  }
): Promise<{ skipped: boolean; reason?: string; balance_after?: number }> {
  if (params.quantity <= 0) {
    throw new Error('Opening balance quantity must be positive');
  }
  if (isDateExpired(params.expiry_date)) {
    throw new Error(`Cannot import expired opening balance (expiry: ${params.expiry_date})`);
  }

  try {
    return await runTransaction(db, async (tx) => {
      const idemLockRef = doc(db, 'uniqueness_locks', uniquenessLockId('idem', params.idempotency_key));
      const idemSnap = await tx.get(idemLockRef);
      if (idemSnap.exists()) {
        return { skipped: true, reason: 'duplicate_opening_balance' };
      }

      const qty = roundQty(params.quantity);
      const balId = balanceDocId(params.warehouse_id, params.item_id);
      const balRef = doc(db, 'inventory_balances', balId);
      const batId = batchDocId({
        warehouseId: params.warehouse_id,
        itemId: params.item_id,
        storageLocationId: params.storage_location_id,
        batchNumber: params.batch_number,
        serialNumber: params.serial_number,
      });
      const batRef = doc(db, 'inventory_batches', batId);

      const [balSnap, batSnap, movCounter] = await Promise.all([
        tx.get(balRef),
        tx.get(batRef),
        allocateCountersInTx(tx, 'stock_movement_seq', 1),
      ]);

      const prevAvail = balSnap.exists() ? Number((balSnap.data() as { available_quantity: number }).available_quantity || 0) : 0;
      const prevRes = balSnap.exists() ? Number((balSnap.data() as { reserved_quantity: number }).reserved_quantity || 0) : 0;
      const physBefore = roundQty(prevAvail + prevRes);
      const physAfter = roundQty(physBefore + qty);

      movCounter.writeUpdate();
      const movNum = formatCounterNumber('MOV', movCounter.startSeq, 6);
      const movId = newRandomDocId('mov');

      if (batSnap.exists()) {
        const bPrev = Number((batSnap.data() as { available_quantity: number }).available_quantity || 0);
        tx.update(batRef, {
          available_quantity: roundQty(bPrev + qty),
          expiry_date: params.expiry_date ?? (batSnap.data() as { expiry_date?: string | null }).expiry_date ?? null,
          last_movement_at: serverTimestamp(),
        });
      } else {
        tx.set(batRef, {
          id: batId,
          warehouse_id: params.warehouse_id,
          item_id: params.item_id,
          storage_location_id: params.storage_location_id ?? null,
          batch_number: params.batch_number.trim(),
          production_date: null,
          expiry_date: params.expiry_date ?? null,
          serial_number: params.serial_number.trim(),
          available_quantity: qty,
          reserved_quantity: 0,
          quarantined_quantity: 0,
          last_movement_at: serverTimestamp(),
          created_at: serverTimestamp(),
        });
      }

      if (balSnap.exists()) {
        tx.update(balRef, {
          available_quantity: roundQty(prevAvail + qty),
          total_quantity: physAfter,
          updated_at: serverTimestamp(),
        });
      } else {
        tx.set(balRef, {
          id: balId,
          warehouse_id: params.warehouse_id,
          item_id: params.item_id,
          available_quantity: qty,
          reserved_quantity: 0,
          total_quantity: qty,
          updated_at: serverTimestamp(),
        });
      }

      const mov = buildStockMovementPayload({
        id: movId,
        movementNumber: movNum,
        warehouseId: params.warehouse_id,
        itemId: params.item_id,
        batchId: batId,
        storageLocationId: params.storage_location_id,
        movementType: 'opening_balance',
        quantityChange: qty,
        balanceBefore: physBefore,
        balanceAfter: physAfter,
        unit: params.unit,
        batchNumber: params.batch_number.trim(),
        expiryDate: params.expiry_date,
        serialNumber: params.serial_number.trim(),
        referenceType: 'excel_import',
        referenceId: params.import_batch_id,
        referenceNumber: params.idempotency_key,
        idempotencyKey: params.idempotency_key,
        notes: 'Opening balance imported from Excel',
        actorId: actor.id,
      });
      tx.set(doc(db, 'stock_movements', mov.id), mov.data);
      tx.set(idemLockRef, { kind: 'idempotency', target_id: movId, created_at: serverTimestamp() });

      return { skipped: false, balance_after: physAfter };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'stock_movements');
  }
}

export async function createImportBatchRecord(
  actor: UserProfile,
  input: {
    file_name: string;
    import_type: ImportBatch['import_type'];
    total_rows: number;
  }
): Promise<string> {
  const id = newRandomDocId('imp');
  try {
    await setDoc(doc(db, 'import_batches', id), {
      id,
      file_name: input.file_name.slice(0, 300),
      import_type: input.import_type,
      total_rows: input.total_rows,
      inserted_items: 0,
      updated_items: 0,
      opening_balances_posted: 0,
      skipped_duplicates: 0,
      error_rows: 0,
      status: 'completed',
      errors_summary: [],
      imported_by: actor.id,
      created_at: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `import_batches/${id}`);
  }
}

export async function updateImportBatchRecord(
  batchId: string,
  stats: {
    inserted_items: number;
    updated_items: number;
    opening_balances_posted: number;
    skipped_duplicates: number;
    error_rows: number;
    status: ImportBatch['status'];
    errors_summary: Array<{ row: number; message: string }>;
  }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'import_batches', batchId), {
      inserted_items: stats.inserted_items,
      updated_items: stats.updated_items,
      opening_balances_posted: stats.opening_balances_posted,
      skipped_duplicates: stats.skipped_duplicates,
      error_rows: stats.error_rows,
      status: stats.status,
      errors_summary: stats.errors_summary.slice(0, 100),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `import_batches/${batchId}`);
  }
}

// -----------------------------------------------------------------------------
// User Profiles (Admin Actions)
// -----------------------------------------------------------------------------
export async function createUserProfileDoc(
  actor: UserProfile,
  input: {
    uid: string;
    email: string;
    full_name_ar: string;
    full_name_en: string;
    role: UserRole;
    department_id: string | null;
    phone: string;
    is_active: boolean;
  }
): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'user_profiles', input.uid), {
        id: input.uid,
        email: input.email.trim(),
        full_name_ar: input.full_name_ar.trim(),
        full_name_en: input.full_name_en.trim(),
        role: input.role,
        department_id: input.department_id || null,
        phone: input.phone.trim(),
        is_active: input.is_active,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });

      const aud = buildAuditLogPayload(actor, {
        action: 'CREATE_USER',
        documentType: 'user_profile',
        documentId: input.uid,
        documentNumber: input.email.trim(),
        newValues: { role: input.role, is_active: input.is_active, department_id: input.department_id },
        details: `Created user account ${input.email.trim()} (${input.role})`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `user_profiles/${input.uid}`);
  }
}

export async function updateUserProfileDoc(
  actor: UserProfile,
  targetUser: UserProfile,
  updates: {
    full_name_ar: string;
    full_name_en: string;
    role: UserRole;
    department_id: string | null;
    phone: string;
    is_active: boolean;
  }
): Promise<void> {
  if (targetUser.id === actor.id && !updates.is_active) {
    throw new Error('You cannot deactivate your own account');
  }
  if (
    targetUser.email.trim().toLowerCase() === 'amgadshazly1@gmail.com' &&
    (updates.role !== 'super_admin' || !updates.is_active)
  ) {
    throw new Error('Primary Super Admin account cannot be demoted or deactivated');
  }
  try {
    await runTransaction(db, async (tx) => {
      tx.update(doc(db, 'user_profiles', targetUser.id), {
        full_name_ar: updates.full_name_ar.trim(),
        full_name_en: updates.full_name_en.trim(),
        role: updates.role,
        department_id: updates.department_id || null,
        phone: updates.phone.trim(),
        is_active: updates.is_active,
        updated_at: serverTimestamp(),
      });

      const aud = buildAuditLogPayload(actor, {
        action: 'UPDATE_USER',
        documentType: 'user_profile',
        documentId: targetUser.id,
        documentNumber: targetUser.email,
        oldValues: {
          role: targetUser.role,
          is_active: targetUser.is_active,
          department_id: targetUser.department_id,
        },
        newValues: {
          role: updates.role,
          is_active: updates.is_active,
          department_id: updates.department_id,
        },
        details: `Updated user profile ${targetUser.email}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `user_profiles/${targetUser.id}`);
  }
}

export async function toggleUserProfileActive(
  actor: UserProfile,
  targetUser: UserProfile
): Promise<boolean> {
  if (targetUser.id === actor.id && targetUser.is_active) {
    throw new Error('You cannot deactivate your own account');
  }
  if (targetUser.email.trim().toLowerCase() === 'amgadshazly1@gmail.com' && targetUser.is_active) {
    throw new Error('Primary Super Admin account cannot be deactivated');
  }
  const nextActive = !targetUser.is_active;
  try {
    await runTransaction(db, async (tx) => {
      tx.update(doc(db, 'user_profiles', targetUser.id), {
        is_active: nextActive,
        updated_at: serverTimestamp(),
      });
      const aud = buildAuditLogPayload(actor, {
        action: nextActive ? 'ACTIVATE_USER' : 'DEACTIVATE_USER',
        documentType: 'user_profile',
        documentId: targetUser.id,
        documentNumber: targetUser.email,
        oldValues: { is_active: targetUser.is_active },
        newValues: { is_active: nextActive },
        details: `${nextActive ? 'Activated' : 'Deactivated'} user ${targetUser.email}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
    return nextActive;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `user_profiles/${targetUser.id}`);
  }
}

// -----------------------------------------------------------------------------
// Assets, Movements & Maintenance
// -----------------------------------------------------------------------------
export async function saveAsset(
  actor: UserProfile,
  input: {
    id?: string;
    asset_code?: string;
    name_ar: string;
    name_en: string;
    category: string;
    manufacturer: string;
    model: string;
    serial_number: string;
    barcode: string;
    purchase_receiving_ref: string;
    receiving_date: string | null;
    department_id: string | null;
    current_location: string;
    custodian_name: string;
    custodian_user_id: string | null;
    condition: AssetCondition;
    status: AssetStatus;
    warranty_expiry: string | null;
    next_maintenance_date: string | null;
    attachments: ReceiptAttachment[];
    notes: string;
  }
): Promise<{ asset_id: string; asset_code: string }> {
  try {
    return await runTransaction(db, async (tx) => {
      const isEdit = Boolean(input.id);
      const assetId = input.id || newRandomDocId('ast');
      const assetRef = doc(db, 'assets', assetId);

      const existingSnap = isEdit ? await tx.get(assetRef) : null;
      const assetCounter = !isEdit && !input.asset_code?.trim()
        ? await allocateCountersInTx(tx, 'asset_code_seq', 1)
        : null;
      const movCounter = !isEdit ? await allocateCountersInTx(tx, 'asset_movement_seq', 1) : null;

      let code = (input.asset_code || '').trim();
      if (!code && assetCounter) {
        code = formatCounterNumber('AST', assetCounter.startSeq, 5);
        assetCounter.writeUpdate();
      }
      if (!code) throw new Error('Asset code is required');

      const lockRef = doc(db, 'uniqueness_locks', uniquenessLockId('asset_code', code));
      if (!isEdit) {
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists()) {
          throw new Error(`DUPLICATE_CODE: Asset code ${code} already exists`);
        }
      }

      if (existingSnap?.exists()) {
        tx.update(assetRef, {
          name_ar: input.name_ar.trim(),
          name_en: input.name_en.trim(),
          category: input.category.trim(),
          manufacturer: input.manufacturer.trim(),
          model: input.model.trim(),
          serial_number: input.serial_number.trim(),
          barcode: input.barcode.trim(),
          purchase_receiving_ref: input.purchase_receiving_ref.trim(),
          receiving_date: input.receiving_date || null,
          department_id: input.department_id || null,
          current_location: input.current_location.trim(),
          custodian_name: input.custodian_name.trim(),
          custodian_user_id: input.custodian_user_id || null,
          condition: input.condition,
          status: input.status,
          warranty_expiry: input.warranty_expiry || null,
          next_maintenance_date: input.next_maintenance_date || null,
          attachments: input.attachments || [],
          notes: input.notes.trim(),
          updated_at: serverTimestamp(),
        });
      } else {
        tx.set(assetRef, {
          id: assetId,
          asset_code: code,
          name_ar: input.name_ar.trim(),
          name_en: input.name_en.trim(),
          category: input.category.trim(),
          manufacturer: input.manufacturer.trim(),
          model: input.model.trim(),
          serial_number: input.serial_number.trim(),
          barcode: input.barcode.trim(),
          purchase_receiving_ref: input.purchase_receiving_ref.trim(),
          receiving_date: input.receiving_date || null,
          department_id: input.department_id || null,
          current_location: input.current_location.trim(),
          custodian_name: input.custodian_name.trim(),
          custodian_user_id: input.custodian_user_id || null,
          condition: input.condition,
          status: input.status,
          warranty_expiry: input.warranty_expiry || null,
          next_maintenance_date: input.next_maintenance_date || null,
          attachments: input.attachments || [],
          notes: input.notes.trim(),
          created_by: actor.id,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
        tx.set(lockRef, { kind: 'asset_code', target_id: assetId, created_at: serverTimestamp() });

        if (movCounter) {
          movCounter.writeUpdate();
          const movNum = formatCounterNumber('AMOV', movCounter.startSeq, 5);
          const movId = newRandomDocId('amov');
          tx.set(doc(db, 'asset_movements', movId), {
            id: movId,
            movement_number: movNum,
            asset_id: assetId,
            movement_type: 'register',
            from_department_id: null,
            to_department_id: input.department_id || null,
            from_custodian: '',
            to_custodian: input.custodian_name.trim(),
            from_location: '',
            to_location: input.current_location.trim(),
            condition_at_transfer: input.condition,
            notes: 'Initial asset registration',
            performed_by: actor.id,
            created_at: serverTimestamp(),
          });
        }
      }

      const aud = buildAuditLogPayload(actor, {
        action: existingSnap?.exists() ? 'UPDATE_ASSET' : 'REGISTER_ASSET',
        documentType: 'asset',
        documentId: assetId,
        documentNumber: code,
        newValues: { asset_code: code, status: input.status, department_id: input.department_id },
        details: `${existingSnap?.exists() ? 'Updated' : 'Registered'} asset ${code}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);

      return { asset_id: assetId, asset_code: code };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'assets');
  }
}

export async function recordAssetMovement(
  actor: UserProfile,
  asset: Asset,
  input: {
    movement_type: AssetMovementType;
    to_department_id: string | null;
    to_custodian: string;
    to_location: string;
    condition_at_transfer: AssetCondition;
    new_status: AssetStatus;
    notes: string;
  }
): Promise<string> {
  try {
    return await runTransaction(db, async (tx) => {
      const assetRef = doc(db, 'assets', asset.id);
      const [assetSnap, movCounter] = await Promise.all([
        tx.get(assetRef),
        allocateCountersInTx(tx, 'asset_movement_seq', 1),
      ]);
      if (!assetSnap.exists()) throw new Error('Asset not found');
      const liveAsset = assetSnap.data() as Asset;

      movCounter.writeUpdate();
      const movNum = formatCounterNumber('AMOV', movCounter.startSeq, 5);
      const movId = newRandomDocId('amov');

      tx.set(doc(db, 'asset_movements', movId), {
        id: movId,
        movement_number: movNum,
        asset_id: asset.id,
        movement_type: input.movement_type,
        from_department_id: liveAsset.department_id || null,
        to_department_id: input.to_department_id || null,
        from_custodian: liveAsset.custodian_name || '',
        to_custodian: input.to_custodian.trim(),
        from_location: liveAsset.current_location || '',
        to_location: input.to_location.trim(),
        condition_at_transfer: input.condition_at_transfer,
        notes: input.notes.trim(),
        performed_by: actor.id,
        created_at: serverTimestamp(),
      });

      tx.update(assetRef, {
        department_id: input.to_department_id || null,
        custodian_name: input.to_custodian.trim(),
        current_location: input.to_location.trim(),
        condition: input.condition_at_transfer,
        status: input.new_status,
        updated_at: serverTimestamp(),
      });

      const aud = buildAuditLogPayload(actor, {
        action: 'ASSET_MOVEMENT',
        documentType: 'asset',
        documentId: asset.id,
        documentNumber: liveAsset.asset_code,
        oldValues: { status: liveAsset.status, department_id: liveAsset.department_id },
        newValues: { status: input.new_status, department_id: input.to_department_id, movement_type: input.movement_type },
        details: `Recorded asset movement ${movNum} (${input.movement_type})`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);

      return movNum;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'asset_movements');
  }
}

export async function saveAssetMaintenance(
  actor: UserProfile,
  input: {
    id?: string;
    asset_id: string;
    asset_code: string;
    maintenance_type: MaintenanceType;
    request_date: string;
    reported_by_name: string;
    problem_description: string;
    assigned_technician: string;
    start_date: string | null;
    completion_date: string | null;
    next_due_date: string | null;
    maintenance_result: string;
    parts_used: MaintenancePartUsed[];
    status: MaintenanceStatus;
    notes: string;
    attachments: ReceiptAttachment[];
    sync_asset_status?: AssetStatus | null;
  }
): Promise<{ maintenance_id: string; maintenance_number: string }> {
  try {
    return await runTransaction(db, async (tx) => {
      const isEdit = Boolean(input.id);
      const mntId = input.id || newRandomDocId('mnt');
      const mntRef = doc(db, 'asset_maintenance', mntId);
      const assetRef = doc(db, 'assets', input.asset_id);

      const [existingSnap, assetSnap, counter] = await Promise.all([
        isEdit ? tx.get(mntRef) : Promise.resolve(null),
        tx.get(assetRef),
        !isEdit ? allocateCountersInTx(tx, 'asset_maintenance_seq', 1) : Promise.resolve(null),
      ]);

      if (!assetSnap.exists()) throw new Error('Referenced asset not found');

      let mntNum = '';
      if (existingSnap?.exists()) {
        mntNum = (existingSnap.data() as AssetMaintenance).maintenance_number;
        tx.update(mntRef, {
          assigned_technician: input.assigned_technician.trim(),
          start_date: input.start_date || null,
          completion_date: input.completion_date || null,
          next_due_date: input.next_due_date || null,
          maintenance_result: input.maintenance_result.trim(),
          parts_used: input.parts_used || [],
          status: input.status,
          notes: input.notes.trim(),
          attachments: input.attachments || [],
          updated_at: serverTimestamp(),
        });
      } else {
        if (!counter) throw new Error('Counter allocation failed');
        counter.writeUpdate();
        mntNum = formatCounterNumber('MNT', counter.startSeq, 5);
        tx.set(mntRef, {
          id: mntId,
          maintenance_number: mntNum,
          asset_id: input.asset_id,
          maintenance_type: input.maintenance_type,
          request_date: input.request_date || new Date().toISOString().slice(0, 10),
          reported_by: actor.id,
          reported_by_name: input.reported_by_name.trim() || actor.full_name_en || actor.full_name_ar || actor.email,
          problem_description: input.problem_description.trim(),
          assigned_technician: input.assigned_technician.trim(),
          start_date: input.start_date || null,
          completion_date: input.completion_date || null,
          next_due_date: input.next_due_date || null,
          maintenance_result: input.maintenance_result.trim(),
          parts_used: input.parts_used || [],
          status: input.status,
          notes: input.notes.trim(),
          attachments: input.attachments || [],
          created_by: actor.id,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      }

      if (input.sync_asset_status) {
        tx.update(assetRef, {
          status: input.sync_asset_status,
          next_maintenance_date: input.next_due_date || (assetSnap.data() as Asset).next_maintenance_date || null,
          updated_at: serverTimestamp(),
        });
      }

      const aud = buildAuditLogPayload(actor, {
        action: existingSnap?.exists() ? 'UPDATE_MAINTENANCE' : 'CREATE_MAINTENANCE',
        documentType: 'asset_maintenance',
        documentId: mntId,
        documentNumber: mntNum,
        newValues: { status: input.status, asset_code: input.asset_code },
        details: `${existingSnap?.exists() ? 'Updated' : 'Created'} maintenance ${mntNum} for asset ${input.asset_code}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);

      return { maintenance_id: mntId, maintenance_number: mntNum };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'asset_maintenance');
  }
}

export async function getSystemCounterExists(docId: string, collectionName = 'warehouses'): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, collectionName, docId));
    return snap.exists();
  } catch {
    return false;
  }
}

export { timestampToIso };
