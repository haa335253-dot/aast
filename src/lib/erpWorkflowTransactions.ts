import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentReference,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebaseClient';
import {
  allocateCountersInTx,
  buildAuditLogPayload,
  buildStockMovementPayload,
} from './erpMasterTransactions';
import {
  balanceDocId,
  batchDocId,
  deterministicDocId,
  formatCounterNumber,
  newRandomDocId,
  roundQty,
  uniquenessLockId,
} from './firestoreIds';
import {
  isDateExpired,
  planAdjustmentDecrease,
  planFefoDeductions,
  type BatchCandidate,
} from './inventoryLedgerLogic';
import type {
  AdjustmentType,
  InventoryCountScope,
  InventoryCountStatus,
  IssueRequest,
  IssueRequestItem,
  Item,
  PdfImportBatch,
  PdfImportRowRecord,
  ReceiptAttachment,
  ReturnCondition,
  StockAdjustment,
  StockIssue,
  StockIssueItem,
  StockMovement,
  StockReceipt,
  StockReceiptItem,
  StockReservation,
  StockReturn,
  StockReturnItem,
  UserProfile,
} from '../types/erp';

function getActorDisplayName(actor: UserProfile): string {
  return actor.full_name_en || actor.full_name_ar || actor.email || '';
}

function buildApprovalHistoryPayload(params: {
  documentType: string;
  documentId: string;
  documentNumber: string;
  decision: 'approved' | 'rejected' | 'cancelled';
  reason: string;
  actor: UserProfile;
}) {
  const id = newRandomDocId('apr');
  return {
    id,
    data: {
      id,
      document_type: params.documentType,
      document_id: params.documentId,
      document_number: params.documentNumber,
      decision: params.decision,
      reason: (params.reason || '').slice(0, 1000),
      decided_by: params.actor.id,
      decided_by_name: getActorDisplayName(params.actor).slice(0, 200),
      decided_at: serverTimestamp(),
    },
  };
}

// =============================================================================
// 1. STOCK RECEIVING WORKFLOW (Draft -> Pending -> Approved -> Posted + Reversal)
// =============================================================================
export async function saveStockReceipt(
  actor: UserProfile,
  params: {
    receiptId?: string | null;
    receipt_date: string;
    supplier_id: string | null;
    source_label?: string;
    warehouse_id: string;
    reference_number: string;
    notes: string;
    attachments: ReceiptAttachment[];
    targetStatus: 'draft' | 'pending_approval';
    lines: Array<{
      item_id: string;
      quantity: number;
      unit: string;
      conversion_factor: number;
      batch_number: string;
      production_date?: string | null;
      expiry_date: string | null;
      serial_number: string;
      storage_location_id: string | null;
      accepted_quantity: number;
      rejected_quantity: number;
      rejection_reason: string;
    }>;
  }
): Promise<{ receipt_id: string; receipt_number: string }> {
  if (!params.lines.length) throw new Error('At least one receipt line item is required');

  const existingLinesSnap = params.receiptId
    ? await getDocs(query(collection(db, 'stock_receipt_items'), where('receipt_id', '==', params.receiptId), limit(200)))
    : null;

  try {
    return await runTransaction(db, async (tx) => {
      const isEdit = Boolean(params.receiptId);
      const receiptId = params.receiptId || newRandomDocId('rcp');
      const receiptRef = doc(db, 'stock_receipts', receiptId);

      const existingSnap = isEdit ? await tx.get(receiptRef) : null;
      const counter = !isEdit ? await allocateCountersInTx(tx, 'stock_receipt_seq', 1) : null;

      let receiptNum = '';
      if (existingSnap?.exists()) {
        const prev = existingSnap.data() as StockReceipt;
        if (prev.status !== 'draft' && prev.status !== 'rejected') {
          throw new Error(`Receipt ${prev.receipt_number} cannot be edited from status ${prev.status}`);
        }
        receiptNum = prev.receipt_number;
        tx.update(receiptRef, {
          receipt_date: params.receipt_date,
          supplier_id: params.supplier_id || null,
          source_label: (params.source_label || '').trim(),
          warehouse_id: params.warehouse_id,
          reference_number: params.reference_number.trim(),
          notes: params.notes.trim(),
          attachments: params.attachments || [],
          status: params.targetStatus,
          rejection_reason: '',
          updated_at: serverTimestamp(),
        });
        for (const oldLine of existingLinesSnap?.docs || []) {
          tx.delete(oldLine.ref);
        }
      } else {
        if (!counter) throw new Error('Failed to allocate receipt number');
        counter.writeUpdate();
        receiptNum = formatCounterNumber('RCV', counter.startSeq, 5);
        tx.set(receiptRef, {
          id: receiptId,
          receipt_number: receiptNum,
          receipt_date: params.receipt_date,
          supplier_id: params.supplier_id || null,
          source_label: (params.source_label || '').trim(),
          warehouse_id: params.warehouse_id,
          reference_number: params.reference_number.trim(),
          received_by: actor.id,
          approved_by: null,
          posted_by: null,
          approved_at: null,
          posted_at: null,
          notes: params.notes.trim(),
          rejection_reason: '',
          attachments: params.attachments || [],
          status: params.targetStatus,
          created_by: actor.id,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      }

      for (const line of params.lines) {
        const lineId = newRandomDocId('rcpl');
        tx.set(doc(db, 'stock_receipt_items', lineId), {
          id: lineId,
          receipt_id: receiptId,
          item_id: line.item_id,
          quantity: roundQty(line.quantity),
          unit: line.unit.trim() || 'Unit',
          conversion_factor: Math.max(0.0001, Number(line.conversion_factor || 1)),
          batch_number: line.batch_number.trim(),
          production_date: line.production_date || null,
          expiry_date: line.expiry_date || null,
          serial_number: (line.serial_number || '').trim(),
          storage_location_id: line.storage_location_id || null,
          accepted_quantity: roundQty(line.accepted_quantity),
          rejected_quantity: roundQty(line.rejected_quantity),
          rejection_reason: (line.rejection_reason || '').trim(),
          created_at: serverTimestamp(),
        });
      }

      const aud = buildAuditLogPayload(actor, {
        action:
          params.targetStatus === 'pending_approval'
            ? 'SUBMIT_RECEIPT'
            : isEdit
              ? 'UPDATE_RECEIPT_DRAFT'
              : 'CREATE_RECEIPT_DRAFT',
        documentType: 'stock_receipt',
        documentId: receiptId,
        documentNumber: receiptNum,
        newValues: { status: params.targetStatus, lines_count: params.lines.length },
        details: `Saved stock receipt ${receiptNum} as ${params.targetStatus}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);

      return { receipt_id: receiptId, receipt_number: receiptNum };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'stock_receipts');
  }
}

export async function submitStockReceiptForApproval(
  actor: UserProfile,
  receipt: StockReceipt
): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'stock_receipts', receipt.id);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Receipt not found');
      const prev = snap.data() as StockReceipt;
      if (prev.status !== 'draft' && prev.status !== 'rejected') {
        throw new Error(`Receipt ${prev.receipt_number} cannot be submitted from status ${prev.status}`);
      }
      tx.update(ref, {
        status: 'pending_approval',
        rejection_reason: '',
        updated_at: serverTimestamp(),
      });
      const aud = buildAuditLogPayload(actor, {
        action: 'SUBMIT_RECEIPT',
        documentType: 'stock_receipt',
        documentId: receipt.id,
        documentNumber: prev.receipt_number,
        oldValues: { status: prev.status },
        newValues: { status: 'pending_approval' },
        details: `Submitted receipt ${prev.receipt_number} for approval`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stock_receipts/${receipt.id}`);
  }
}

export async function approveStockReceipt(
  actor: UserProfile,
  receiptId: string,
  decision: 'approved' | 'rejected',
  reason = ''
): Promise<void> {
  if (decision === 'rejected' && !reason.trim()) {
    throw new Error('Rejection reason is required');
  }
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'stock_receipts', receiptId);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Receipt not found');
      const rcp = snap.data() as StockReceipt;

      if (rcp.status !== 'pending_approval') {
        throw new Error(`Receipt ${rcp.receipt_number} must be pending_approval (current: ${rcp.status})`);
      }
      if (rcp.created_by === actor.id || rcp.received_by === actor.id) {
        throw new Error(`Self-approval forbidden: you cannot approve receipt ${rcp.receipt_number}`);
      }

      const nowIso = new Date().toISOString();
      if (decision === 'rejected') {
        tx.update(ref, {
          status: 'rejected',
          approved_by: actor.id,
          approved_at: nowIso,
          rejection_reason: reason.trim(),
          updated_at: serverTimestamp(),
        });
      } else {
        tx.update(ref, {
          status: 'approved',
          approved_by: actor.id,
          approved_at: nowIso,
          rejection_reason: '',
          updated_at: serverTimestamp(),
        });
      }

      const apr = buildApprovalHistoryPayload({
        documentType: 'stock_receipt',
        documentId: rcp.id,
        documentNumber: rcp.receipt_number,
        decision,
        reason: reason.trim(),
        actor,
      });
      tx.set(doc(db, 'approval_history', apr.id), apr.data);

      const aud = buildAuditLogPayload(actor, {
        action: decision === 'approved' ? 'APPROVE_RECEIPT' : 'REJECT_RECEIPT',
        documentType: 'stock_receipt',
        documentId: rcp.id,
        documentNumber: rcp.receipt_number,
        oldValues: { status: rcp.status },
        newValues: { status: decision, reason: reason.trim() },
        details: `Receipt ${rcp.receipt_number} ${decision}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stock_receipts/${receiptId}`);
  }
}

export async function postStockReceipt(actor: UserProfile, receiptId: string): Promise<void> {
  const linesSnap = await getDocs(
    query(collection(db, 'stock_receipt_items'), where('receipt_id', '==', receiptId), limit(200))
  );
  if (linesSnap.empty) throw new Error('Receipt has no item lines to post');

  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'stock_receipts', receiptId);
      const rcpSnap = await tx.get(ref);
      if (!rcpSnap.exists()) throw new Error('Receipt not found');
      const rcp = rcpSnap.data() as StockReceipt;

      if (rcp.status === 'posted') {
        throw new Error(`Duplicate posting blocked: receipt ${rcp.receipt_number} is already posted`);
      }
      if (rcp.status !== 'approved') {
        throw new Error(`Receipt ${rcp.receipt_number} must be approved before posting (status: ${rcp.status})`);
      }

      const lines = linesSnap.docs.map((d) => d.data() as StockReceiptItem & { id: string });
      const acceptedLines = lines.filter((l) => Number(l.accepted_quantity || 0) > 0);
      if (!acceptedLines.length) {
        throw new Error('Receipt has zero accepted quantity across all lines');
      }

      // Read all items, balances, batches, and counter BEFORE writes
      const uniqueItemIds = Array.from(new Set(acceptedLines.map((l) => l.item_id)));
      const uniqueBatchKeys = new Map<string, StockReceiptItem>();
      for (const l of acceptedLines) {
        const bId = batchDocId({
          warehouseId: rcp.warehouse_id,
          itemId: l.item_id,
          storageLocationId: l.storage_location_id,
          batchNumber: l.batch_number,
          serialNumber: l.serial_number,
        });
        uniqueBatchKeys.set(bId, l);
      }

      const [itemSnaps, balSnaps, batSnaps, movCounter] = await Promise.all([
        Promise.all(uniqueItemIds.map((id) => tx.get(doc(db, 'items', id)))),
        Promise.all(uniqueItemIds.map((id) => tx.get(doc(db, 'inventory_balances', balanceDocId(rcp.warehouse_id, id))))),
        Promise.all(Array.from(uniqueBatchKeys.keys()).map((bId) => tx.get(doc(db, 'inventory_batches', bId)))),
        allocateCountersInTx(tx, 'stock_movement_seq', acceptedLines.length),
      ]);

      const itemMap = new Map<string, Item>();
      for (const snap of itemSnaps) {
        if (snap.exists()) itemMap.set(snap.id, snap.data() as Item);
      }

      const balState = new Map<string, { exists: boolean; avail: number; res: number }>();
      uniqueItemIds.forEach((itemId, idx) => {
        const s = balSnaps[idx];
        if (s.exists()) {
          const d = s.data() as { available_quantity: number; reserved_quantity: number };
          balState.set(itemId, {
            exists: true,
            avail: Number(d.available_quantity || 0),
            res: Number(d.reserved_quantity || 0),
          });
        } else {
          balState.set(itemId, { exists: false, avail: 0, res: 0 });
        }
      });

      const batState = new Map<
        string,
        {
          exists: boolean;
          avail: number;
          production_date: string | null;
          expiry_date: string | null;
        }
      >();
      Array.from(uniqueBatchKeys.keys()).forEach((bId, idx) => {
        const s = batSnaps[idx];
        if (s.exists()) {
          const d = s.data() as {
            available_quantity: number;
            production_date?: string | null;
            expiry_date?: string | null;
          };
          batState.set(bId, {
            exists: true,
            avail: Number(d.available_quantity || 0),
            production_date: d.production_date ?? null,
            expiry_date: d.expiry_date ?? null,
          });
        } else {
          batState.set(bId, { exists: false, avail: 0, production_date: null, expiry_date: null });
        }
      });

      movCounter.writeUpdate();
      let movSeq = movCounter.startSeq;

      for (const line of acceptedLines) {
        const item = itemMap.get(line.item_id);
        if (!item) throw new Error(`Referenced item ${line.item_id} does not exist`);
        if (item.is_batch_tracked && !line.batch_number.trim()) {
          throw new Error(`Batch number required for batch-tracked item ${item.item_code}`);
        }
        if (item.is_expiry_tracked && !line.expiry_date) {
          throw new Error(`Expiry date required for expiry-tracked item ${item.item_code}`);
        }
        if (isDateExpired(line.expiry_date)) {
          throw new Error(`Cannot post expired batch (${line.expiry_date}) for item ${item.item_code}`);
        }

        const baseQty = roundQty(Number(line.accepted_quantity) * Number(line.conversion_factor || 1));
        const bId = batchDocId({
          warehouseId: rcp.warehouse_id,
          itemId: line.item_id,
          storageLocationId: line.storage_location_id,
          batchNumber: line.batch_number,
          serialNumber: line.serial_number,
        });
        const bEntry = batState.get(bId)!;
        const nextBatchAvail = roundQty(bEntry.avail + baseQty);

        if (bEntry.exists) {
          tx.update(doc(db, 'inventory_batches', bId), {
            available_quantity: nextBatchAvail,
            production_date: line.production_date ?? bEntry.production_date,
            expiry_date: line.expiry_date ?? bEntry.expiry_date,
            last_movement_at: serverTimestamp(),
          });
        } else {
          tx.set(doc(db, 'inventory_batches', bId), {
            id: bId,
            warehouse_id: rcp.warehouse_id,
            item_id: line.item_id,
            storage_location_id: line.storage_location_id || null,
            batch_number: line.batch_number.trim(),
            production_date: line.production_date || null,
            expiry_date: line.expiry_date || null,
            serial_number: (line.serial_number || '').trim(),
            available_quantity: baseQty,
            reserved_quantity: 0,
            quarantined_quantity: 0,
            last_movement_at: serverTimestamp(),
            created_at: serverTimestamp(),
          });
          bEntry.exists = true;
        }
        bEntry.avail = nextBatchAvail;

        const balEntry = balState.get(line.item_id)!;
        const physBefore = roundQty(balEntry.avail + balEntry.res);
        const nextAvail = roundQty(balEntry.avail + baseQty);
        const physAfter = roundQty(nextAvail + balEntry.res);
        balEntry.avail = nextAvail;

        const balId = balanceDocId(rcp.warehouse_id, line.item_id);
        if (balEntry.exists) {
          tx.update(doc(db, 'inventory_balances', balId), {
            available_quantity: nextAvail,
            total_quantity: physAfter,
            updated_at: serverTimestamp(),
          });
        } else {
          tx.set(doc(db, 'inventory_balances', balId), {
            id: balId,
            warehouse_id: rcp.warehouse_id,
            item_id: line.item_id,
            available_quantity: nextAvail,
            reserved_quantity: balEntry.res,
            total_quantity: physAfter,
            updated_at: serverTimestamp(),
          });
          balEntry.exists = true;
        }

        const movNum = formatCounterNumber('MOV', movSeq++, 6);
        const mov = buildStockMovementPayload({
          movementNumber: movNum,
          warehouseId: rcp.warehouse_id,
          itemId: line.item_id,
          batchId: bId,
          storageLocationId: line.storage_location_id || null,
          movementType: 'receiving',
          quantityChange: baseQty,
          balanceBefore: physBefore,
          balanceAfter: physAfter,
          unit: item.unit_of_measure,
          batchNumber: line.batch_number.trim(),
          productionDate: line.production_date || null,
          expiryDate: line.expiry_date || null,
          serialNumber: (line.serial_number || '').trim(),
          referenceType: 'stock_receipt',
          referenceId: rcp.id,
          referenceNumber: rcp.receipt_number,
          idempotencyKey: `RCV-${rcp.id}-${line.id}`,
          notes: rcp.notes || '',
          actorId: actor.id,
        });
        tx.set(doc(db, 'stock_movements', mov.id), mov.data);
      }

      tx.update(ref, {
        status: 'posted',
        posted_by: actor.id,
        posted_at: new Date().toISOString(),
        updated_at: serverTimestamp(),
      });

      const aud = buildAuditLogPayload(actor, {
        action: 'POST_RECEIPT',
        documentType: 'stock_receipt',
        documentId: rcp.id,
        documentNumber: rcp.receipt_number,
        oldValues: { status: 'approved' },
        newValues: { status: 'posted', lines_posted: acceptedLines.length },
        details: `Posted stock receipt ${rcp.receipt_number} to inventory`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stock_receipts/${receiptId}`);
  }
}

export async function reverseStockReceipt(
  actor: UserProfile,
  receiptId: string,
  reason: string
): Promise<void> {
  if (!reason.trim()) throw new Error('Reversal reason is required');

  const movSnap = await getDocs(
    query(collection(db, 'stock_movements'), where('reference_id', '==', receiptId), limit(200))
  );
  const receivingMovs = movSnap.docs
    .map((d) => d.data() as StockMovement)
    .filter((m) => m.reference_type === 'stock_receipt' && m.movement_type === 'receiving');

  if (!receivingMovs.length) {
    throw new Error('No posted receiving movements found for reversal');
  }

  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'stock_receipts', receiptId);
      const rcpSnap = await tx.get(ref);
      if (!rcpSnap.exists()) throw new Error('Receipt not found');
      const rcp = rcpSnap.data() as StockReceipt;
      if (rcp.status !== 'posted') {
        throw new Error('Only posted receipts can be reversed');
      }

      const uniqueItemIds = Array.from(new Set(receivingMovs.map((m) => m.item_id)));
      const uniqueBatchIds = Array.from(new Set(receivingMovs.map((m) => m.batch_id).filter(Boolean) as string[]));

      const [balSnaps, batSnaps, revLocks, movCounter] = await Promise.all([
        Promise.all(uniqueItemIds.map((id) => tx.get(doc(db, 'inventory_balances', balanceDocId(rcp.warehouse_id, id))))),
        Promise.all(uniqueBatchIds.map((id) => tx.get(doc(db, 'inventory_batches', id)))),
        Promise.all(receivingMovs.map((m) => tx.get(doc(db, 'uniqueness_locks', uniquenessLockId('idem', `REV-${m.id}`))))),
        allocateCountersInTx(tx, 'stock_movement_seq', receivingMovs.length),
      ]);

      if (revLocks.some((s) => s.exists())) {
        throw new Error(`Receipt ${rcp.receipt_number} has already been reversed`);
      }

      const balState = new Map<string, { avail: number; res: number }>();
      uniqueItemIds.forEach((itemId, idx) => {
        const s = balSnaps[idx];
        const d = s.exists() ? (s.data() as { available_quantity: number; reserved_quantity: number }) : { available_quantity: 0, reserved_quantity: 0 };
        balState.set(itemId, { avail: Number(d.available_quantity || 0), res: Number(d.reserved_quantity || 0) });
      });

      const batState = new Map<string, number>();
      uniqueBatchIds.forEach((bId, idx) => {
        const s = batSnaps[idx];
        const d = s.exists() ? (s.data() as { available_quantity: number }) : { available_quantity: 0 };
        batState.set(bId, Number(d.available_quantity || 0));
      });

      movCounter.writeUpdate();
      let movSeq = movCounter.startSeq;

      for (const m of receivingMovs) {
        const qty = roundQty(Math.abs(m.quantity_change));
        const bal = balState.get(m.item_id)!;
        if (bal.avail + 0.0001 < qty) {
          throw new Error(
            `Negative balance prevented: cannot reverse ${qty} units when unreserved available balance is ${bal.avail}`
          );
        }
        if (m.batch_id) {
          const bAvail = batState.get(m.batch_id) ?? 0;
          if (bAvail + 0.0001 < qty) {
            throw new Error('Negative batch balance prevented during reversal');
          }
          const nextBat = roundQty(bAvail - qty);
          batState.set(m.batch_id, nextBat);
          tx.update(doc(db, 'inventory_batches', m.batch_id), {
            available_quantity: nextBat,
            last_movement_at: serverTimestamp(),
          });
        }

        const physBefore = roundQty(bal.avail + bal.res);
        const nextBalAvail = roundQty(bal.avail - qty);
        const physAfter = roundQty(nextBalAvail + bal.res);
        bal.avail = nextBalAvail;

        tx.update(doc(db, 'inventory_balances', balanceDocId(m.warehouse_id, m.item_id)), {
          available_quantity: nextBalAvail,
          total_quantity: physAfter,
          updated_at: serverTimestamp(),
        });

        const movNum = formatCounterNumber('MOV', movSeq++, 6);
        const revMov = buildStockMovementPayload({
          movementNumber: movNum,
          warehouseId: m.warehouse_id,
          itemId: m.item_id,
          batchId: m.batch_id,
          storageLocationId: m.storage_location_id,
          movementType: 'reversal',
          quantityChange: -qty,
          balanceBefore: physBefore,
          balanceAfter: physAfter,
          unit: m.unit,
          batchNumber: m.batch_number,
          expiryDate: m.expiry_date,
          serialNumber: m.serial_number,
          referenceType: 'stock_receipt_reversal',
          referenceId: rcp.id,
          referenceNumber: rcp.receipt_number,
          idempotencyKey: `REV-${m.id}`,
          notes: `Reversal: ${reason.trim()}`,
          actorId: actor.id,
        });
        tx.set(doc(db, 'stock_movements', revMov.id), revMov.data);
        tx.set(doc(db, 'uniqueness_locks', uniquenessLockId('idem', `REV-${m.id}`)), {
          kind: 'idempotency',
          target_id: revMov.id,
          created_at: serverTimestamp(),
        });
      }

      tx.update(ref, {
        status: 'cancelled',
        rejection_reason: `Reversed: ${reason.trim()}`,
        updated_at: serverTimestamp(),
      });

      const aud = buildAuditLogPayload(actor, {
        action: 'REVERSE_RECEIPT',
        documentType: 'stock_receipt',
        documentId: rcp.id,
        documentNumber: rcp.receipt_number,
        oldValues: { status: 'posted' },
        newValues: { status: 'cancelled', reason: reason.trim() },
        details: 'Posted receipt reversed via compensating stock movements',
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stock_receipts/${receiptId}`);
  }
}

// =============================================================================
// 2. ISSUE REQUESTS & APPROVAL-FREE STOCK ISSUING (FEFO + RESERVATIONS)
// =============================================================================
export async function saveIssueRequestAtomic(
  actor: UserProfile,
  params: {
    request_id?: string | null;
    request_date: string;
    department_id: string;
    warehouse_id: string;
    reason: string;
    notes: string;
    attachments: ReceiptAttachment[];
    status: 'draft' | 'open';
    lines: Array<{
      item_id: string;
      unit: string;
      conversion_factor: number;
      requested_quantity: number;
      notes?: string;
    }>;
  }
): Promise<{ request_id: string; request_number: string; status: 'draft' | 'open'; lines_count: number }> {
  if (!params.department_id || !params.warehouse_id) {
    throw new Error('Department and warehouse are required');
  }
  if (!params.lines.length) {
    throw new Error('At least one item line is required');
  }

  const existingLinesSnap = params.request_id
    ? await getDocs(query(collection(db, 'issue_request_items'), where('request_id', '==', params.request_id), limit(200)))
    : null;

  try {
    return await runTransaction(db, async (tx) => {
      const isEdit = Boolean(params.request_id);
      const reqId = params.request_id || newRandomDocId('req');
      const reqRef = doc(db, 'issue_requests', reqId);

      const [existingSnap, counter] = await Promise.all([
        isEdit ? tx.get(reqRef) : Promise.resolve(null),
        !isEdit ? allocateCountersInTx(tx, 'issue_request_seq', 1) : Promise.resolve(null),
      ]);

      let reqNum = '';
      if (existingSnap?.exists()) {
        const prev = existingSnap.data() as IssueRequest;
        if (!['draft', 'open', 'rejected'].includes(prev.status)) {
          throw new Error(`Issue request ${prev.request_number} cannot be edited from status ${prev.status}`);
        }
        if (actor.role === 'department_user' && prev.created_by !== actor.id) {
          throw new Error('Unauthorized: you can only edit your own department draft requests');
        }
        reqNum = prev.request_number;
        tx.update(reqRef, {
          request_date: params.request_date,
          department_id: params.department_id,
          warehouse_id: params.warehouse_id,
          reason: params.reason.trim(),
          notes: params.notes.trim(),
          attachments: params.attachments || [],
          status: params.status,
          rejection_reason: '',
          updated_at: serverTimestamp(),
        });
        for (const oldLine of existingLinesSnap?.docs || []) {
          tx.delete(oldLine.ref);
        }
      } else {
        if (!counter) throw new Error('Failed to allocate request number');
        counter.writeUpdate();
        reqNum = formatCounterNumber('REQ', counter.startSeq, 5);
        tx.set(reqRef, {
          id: reqId,
          request_number: reqNum,
          request_date: params.request_date,
          department_id: params.department_id,
          warehouse_id: params.warehouse_id,
          requested_by: actor.id,
          reviewed_by: null,
          reviewed_at: null,
          approved_by: null,
          approved_at: null,
          reason: params.reason.trim(),
          notes: params.notes.trim(),
          rejection_reason: '',
          attachments: params.attachments || [],
          status: params.status,
          created_by: actor.id,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      }

      for (const line of params.lines) {
        const qty = roundQty(line.requested_quantity);
        if (qty <= 0) throw new Error('Requested quantity must be greater than zero');
        const lineId = newRandomDocId('reql');
        tx.set(doc(db, 'issue_request_items', lineId), {
          id: lineId,
          request_id: reqId,
          item_id: line.item_id,
          unit: line.unit.trim() || 'Unit',
          conversion_factor: Math.max(0.0001, Number(line.conversion_factor || 1)),
          requested_quantity: qty,
          approved_quantity: qty,
          issued_quantity: 0,
          notes: (line.notes || '').trim(),
          created_at: serverTimestamp(),
        });
      }

      const aud = buildAuditLogPayload(actor, {
        action: params.status === 'open' ? 'OPEN_ISSUE_REQUEST' : 'SAVE_ISSUE_REQUEST_DRAFT',
        documentType: 'issue_request',
        documentId: reqId,
        documentNumber: reqNum,
        newValues: { status: params.status, lines_count: params.lines.length },
        details: `Issue request ${reqNum} saved with status ${params.status} (approval-free)`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);

      return {
        request_id: reqId,
        request_number: reqNum,
        status: params.status,
        lines_count: params.lines.length,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'issue_requests');
  }
}

export async function cancelIssueRequest(
  actor: UserProfile,
  requestId: string,
  reason = ''
): Promise<void> {
  const resSnap = await getDocs(
    query(collection(db, 'stock_reservations'), where('request_id', '==', requestId), limit(200))
  );
  const activeRes = resSnap.docs
    .map((d) => d.data() as StockReservation)
    .filter((r) => r.status === 'active' || r.status === 'partially_fulfilled');

  try {
    await runTransaction(db, async (tx) => {
      const reqRef = doc(db, 'issue_requests', requestId);
      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists()) throw new Error('Issue request not found');
      const req = reqSnap.data() as IssueRequest;

      if (['fully_issued', 'cancelled'].includes(req.status)) {
        throw new Error(`Issue request ${req.request_number} cannot be cancelled from status ${req.status}`);
      }

      // Pre-read all affected batches and balances
      const uniqueBatches = Array.from(new Set(activeRes.map((r) => r.batch_id)));
      const uniqueBalances = Array.from(new Set(activeRes.map((r) => `${r.warehouse_id}::${r.item_id}`)));

      const [batSnaps, balSnaps] = await Promise.all([
        Promise.all(uniqueBatches.map((id) => tx.get(doc(db, 'inventory_batches', id)))),
        Promise.all(
          uniqueBalances.map((k) => {
            const [wh, it] = k.split('::');
            return tx.get(doc(db, 'inventory_balances', balanceDocId(wh, it)));
          })
        ),
      ]);

      const batMap = new Map<string, { avail: number; res: number }>();
      uniqueBatches.forEach((bId, i) => {
        const d = batSnaps[i].exists() ? (batSnaps[i].data() as { available_quantity: number; reserved_quantity: number }) : { available_quantity: 0, reserved_quantity: 0 };
        batMap.set(bId, { avail: Number(d.available_quantity || 0), res: Number(d.reserved_quantity || 0) });
      });

      const balMap = new Map<string, { avail: number; res: number }>();
      uniqueBalances.forEach((k, i) => {
        const d = balSnaps[i].exists() ? (balSnaps[i].data() as { available_quantity: number; reserved_quantity: number }) : { available_quantity: 0, reserved_quantity: 0 };
        balMap.set(k, { avail: Number(d.available_quantity || 0), res: Number(d.reserved_quantity || 0) });
      });

      for (const r of activeRes) {
        const rem = roundQty(r.reserved_quantity - r.issued_quantity - r.released_quantity);
        if (rem > 0) {
          const b = batMap.get(r.batch_id)!;
          b.avail = roundQty(b.avail + rem);
          b.res = Math.max(0, roundQty(b.res - rem));
          tx.update(doc(db, 'inventory_batches', r.batch_id), {
            available_quantity: b.avail,
            reserved_quantity: b.res,
            last_movement_at: serverTimestamp(),
          });

          const bk = `${r.warehouse_id}::${r.item_id}`;
          const bal = balMap.get(bk)!;
          bal.avail = roundQty(bal.avail + rem);
          bal.res = Math.max(0, roundQty(bal.res - rem));
          tx.update(doc(db, 'inventory_balances', balanceDocId(r.warehouse_id, r.item_id)), {
            available_quantity: bal.avail,
            reserved_quantity: bal.res,
            total_quantity: roundQty(bal.avail + bal.res),
            updated_at: serverTimestamp(),
          });

          tx.update(doc(db, 'stock_reservations', r.id), {
            released_quantity: roundQty(r.released_quantity + rem),
            status: 'released',
            updated_at: serverTimestamp(),
          });
        }
      }

      tx.update(reqRef, {
        status: 'cancelled',
        rejection_reason: reason.trim() || req.rejection_reason || 'Cancelled',
        updated_at: serverTimestamp(),
      });

      const aud = buildAuditLogPayload(actor, {
        action: 'CANCEL_ISSUE_REQUEST',
        documentType: 'issue_request',
        documentId: req.id,
        documentNumber: req.request_number,
        oldValues: { status: req.status },
        newValues: { status: 'cancelled', reason: reason.trim() },
        details: 'Issue request cancelled and active reservations released',
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `issue_requests/${requestId}`);
  }
}

async function executePostStockIssueInTx(params: {
  tx: Parameters<Parameters<typeof runTransaction>[1]>[0];
  actor: UserProfile;
  issueId: string;
  issueData: {
    issue_number: string;
    issue_type: 'request_based' | 'direct';
    issue_date: string;
    warehouse_id: string;
    department_id: string;
    issue_request_id: string | null;
    recipient_name: string;
    notes: string;
  };
  lines: Array<StockIssueItem & { id: string }>;
  reqData: IssueRequest | null;
  reqItems: Array<IssueRequestItem & { id: string }>;
  reservations: StockReservation[];
  itemsMap: Map<string, Item>;
  batchesByItem: Map<string, BatchCandidate[]>;
  balSnapMap: Map<string, { exists: boolean; avail: number; res: number }>;
  movCounter: { startSeq: number; writeUpdate: () => void };
}) {
  const { tx, actor, issueId, issueData, lines, reqData, reqItems, reservations, itemsMap, batchesByItem, balSnapMap, movCounter } = params;
  if (!lines.length) {
    throw new Error(`Cannot post empty stock issue ${issueData.issue_number}`);
  }

  const reqItemMap = new Map(reqItems.map((ri) => [ri.id, { ...ri }]));
  const resByReqItem = new Map<string, StockReservation[]>();
  for (const r of reservations) {
    const arr = resByReqItem.get(r.request_item_id) || [];
    arr.push({ ...r });
    resByReqItem.set(r.request_item_id, arr);
  }

  let movSeq = movCounter.startSeq;
  let totalMovementsWritten = 0;

  // Mutable copies of balances and batches across multiple lines in the same transaction
  const batchMutable = new Map<string, BatchCandidate>();
  for (const list of batchesByItem.values()) {
    for (const b of list) {
      batchMutable.set(b.id, { ...b });
    }
  }
  const balMutable = new Map<string, { exists: boolean; avail: number; res: number }>();
  for (const [k, v] of balSnapMap.entries()) {
    balMutable.set(k, { ...v });
  }

  const batchRefToUpdate = new Set<string>();
  const balRefToUpdate = new Set<string>();
  const resToUpdate = new Map<string, StockReservation>();
  const reqItemsToUpdate = new Set<string>();
  const pendingMovements: Array<ReturnType<typeof buildStockMovementPayload>> = [];

  for (const line of lines) {
    const item = itemsMap.get(line.item_id);
    if (!item) throw new Error('Referenced item not found');
    const baseQty = roundQty(Number(line.issued_quantity) * Number(line.conversion_factor || 1));
    if (baseQty <= 0) throw new Error(`Invalid issued quantity on item ${item.item_code}`);

    const bal = balMutable.get(line.item_id);
    if (!bal || !bal.exists) {
      throw new Error(`No inventory balance exists for item ${item.item_code} in selected warehouse`);
    }

    if (issueData.issue_type === 'request_based') {
      if (!line.request_item_id || !reqItemMap.has(line.request_item_id)) {
        throw new Error(`Issue line for ${item.item_code} is missing linked request item`);
      }
      const reqItem = reqItemMap.get(line.request_item_id)!;
      const maxAllowed =
        reqData?.status === 'approved' && Number(reqItem.approved_quantity) > 0
          ? Number(reqItem.approved_quantity)
          : Math.max(Number(reqItem.approved_quantity || 0), Number(reqItem.requested_quantity || 0));

      if (roundQty(Number(reqItem.issued_quantity) + Number(line.issued_quantity)) > maxAllowed + 0.0001) {
        throw new Error(
          `Issued quantity exceeds remaining request quantity for item ${item.item_code}`
        );
      }

      const lineReservations = (resByReqItem.get(reqItem.id) || []).filter(
        (r) => r.status === 'active' || r.status === 'partially_fulfilled'
      );
      const totalReservedRem = roundQty(
        lineReservations.reduce(
          (s, r) => s + Math.max(0, roundQty(r.reserved_quantity - r.issued_quantity - r.released_quantity)),
          0
        )
      );

      if (totalReservedRem >= baseQty - 0.0001) {
        // Deduct from reserved stock (or swap if explicit batch differs)
        let physBefore = roundQty(bal.avail + bal.res);
        if (bal.res + 0.0001 < baseQty) {
          throw new Error(`Reserved balance mismatch for item ${item.item_code}`);
        }

        if (line.batch_id) {
          const explicitBat = batchMutable.get(line.batch_id);
          if (!explicitBat) throw new Error(`Invalid batch selected for ${item.item_code}`);
          if (isDateExpired(explicitBat.expiry_date)) {
            throw new Error(`Cannot issue expired batch ${explicitBat.batch_number} (${explicitBat.expiry_date})`);
          }
          let remFromExplicit = baseQty;
          const takeRes = Math.min(remFromExplicit, explicitBat.reserved_quantity);
          if (takeRes > 0) {
            explicitBat.reserved_quantity = roundQty(explicitBat.reserved_quantity - takeRes);
            batchRefToUpdate.add(explicitBat.id);
            remFromExplicit = roundQty(remFromExplicit - takeRes);
          }
          if (remFromExplicit > 0) {
            if (explicitBat.available_quantity + 0.0001 < remFromExplicit) {
              throw new Error(`Insufficient stock in selected batch ${explicitBat.batch_number}`);
            }
            let swapNeeded = remFromExplicit;
            for (const resRec of lineReservations) {
              if (swapNeeded <= 0.0001) break;
              const remRes = roundQty(resRec.reserved_quantity - resRec.issued_quantity - resRec.released_quantity);
              const takeSwap = roundQty(Math.min(swapNeeded, remRes));
              if (takeSwap > 0) {
                const rb = batchMutable.get(resRec.batch_id)!;
                rb.reserved_quantity = roundQty(rb.reserved_quantity - takeSwap);
                rb.available_quantity = roundQty(rb.available_quantity + takeSwap);
                batchRefToUpdate.add(rb.id);

                resRec.issued_quantity = roundQty(resRec.issued_quantity + takeSwap);
                resRec.status =
                  resRec.issued_quantity + resRec.released_quantity >= resRec.reserved_quantity - 0.0001
                    ? 'fulfilled'
                    : 'partially_fulfilled';
                resToUpdate.set(resRec.id, resRec);
                swapNeeded = roundQty(swapNeeded - takeSwap);
              }
            }
            explicitBat.available_quantity = roundQty(explicitBat.available_quantity - remFromExplicit);
            batchRefToUpdate.add(explicitBat.id);
          }

          bal.res = roundQty(bal.res - baseQty);
          balRefToUpdate.add(line.item_id);
          const physAfter = roundQty(bal.avail + bal.res);
          const movNum = formatCounterNumber('MOV', movSeq++, 6);
          pendingMovements.push(
            buildStockMovementPayload({
              movementNumber: movNum,
              warehouseId: issueData.warehouse_id,
              itemId: line.item_id,
              batchId: explicitBat.id,
              storageLocationId: explicitBat.storage_location_id,
              departmentId: issueData.department_id,
              movementType: 'issue',
              quantityChange: -baseQty,
              balanceBefore: physBefore,
              balanceAfter: physAfter,
              unit: item.unit_of_measure,
              batchNumber: explicitBat.batch_number,
              productionDate: explicitBat.production_date,
              expiryDate: explicitBat.expiry_date,
              serialNumber: explicitBat.serial_number,
              referenceType: 'stock_issue',
              referenceId: issueId,
              referenceNumber: issueData.issue_number,
              idempotencyKey: `ISS-${issueId}-${line.id}-${explicitBat.id}`,
              notes: issueData.notes || '',
              actorId: actor.id,
            })
          );
          totalMovementsWritten++;
        } else {
          let remaining = baseQty;
          for (const resRec of lineReservations) {
            if (remaining <= 0.0001) break;
            const rb = batchMutable.get(resRec.batch_id)!;
            if (isDateExpired(rb.expiry_date)) {
              throw new Error(`Reserved batch ${rb.batch_number} has expired (${rb.expiry_date}) and cannot be issued`);
            }
            const remRes = roundQty(resRec.reserved_quantity - resRec.issued_quantity - resRec.released_quantity);
            const take = roundQty(Math.min(remaining, remRes));
            if (take > 0) {
              rb.reserved_quantity = roundQty(rb.reserved_quantity - take);
              batchRefToUpdate.add(rb.id);

              resRec.issued_quantity = roundQty(resRec.issued_quantity + take);
              resRec.status =
                resRec.issued_quantity + resRec.released_quantity >= resRec.reserved_quantity - 0.0001
                  ? 'fulfilled'
                  : 'partially_fulfilled';
              resToUpdate.set(resRec.id, resRec);

              const physAfter = roundQty(physBefore - take);
              const movNum = formatCounterNumber('MOV', movSeq++, 6);
              pendingMovements.push(
                buildStockMovementPayload({
                  movementNumber: movNum,
                  warehouseId: issueData.warehouse_id,
                  itemId: line.item_id,
                  batchId: rb.id,
                  storageLocationId: rb.storage_location_id,
                  departmentId: issueData.department_id,
                  movementType: 'issue',
                  quantityChange: -take,
                  balanceBefore: physBefore,
                  balanceAfter: physAfter,
                  unit: item.unit_of_measure,
                  batchNumber: rb.batch_number,
                  productionDate: rb.production_date,
                  expiryDate: rb.expiry_date,
                  serialNumber: rb.serial_number,
                  referenceType: 'stock_issue',
                  referenceId: issueId,
                  referenceNumber: issueData.issue_number,
                  idempotencyKey: `ISS-${issueId}-${line.id}-${resRec.id}`,
                  notes: issueData.notes || '',
                  actorId: actor.id,
                })
              );
              physBefore = physAfter;
              remaining = roundQty(remaining - take);
              totalMovementsWritten++;
            }
          }
          bal.res = roundQty(bal.res - baseQty);
          balRefToUpdate.add(line.item_id);
        }
      } else {
        // Approval-free open request: deduct from unreserved available stock via FEFO
        if (bal.avail + 0.0001 < baseQty) {
          throw new Error(
            `Insufficient available stock for item ${item.item_code}: available ${bal.avail}, requested ${baseQty}`
          );
        }
        const candidates = (batchesByItem.get(line.item_id) || []).map((b) => batchMutable.get(b.id)!);
        const plan = planFefoDeductions({
          batches: candidates,
          neededBaseQty: baseQty,
          explicitBatchId: line.batch_id,
          itemLabel: item.item_code,
        });

        let physBefore = roundQty(bal.avail + bal.res);
        for (const alloc of plan) {
          const mutB = batchMutable.get(alloc.batch.id)!;
          mutB.available_quantity = roundQty(mutB.available_quantity - alloc.quantity);
          batchRefToUpdate.add(mutB.id);

          const physAfter = roundQty(physBefore - alloc.quantity);
          const movNum = formatCounterNumber('MOV', movSeq++, 6);
          pendingMovements.push(
            buildStockMovementPayload({
              movementNumber: movNum,
              warehouseId: issueData.warehouse_id,
              itemId: line.item_id,
              batchId: mutB.id,
              storageLocationId: mutB.storage_location_id,
              departmentId: issueData.department_id,
              movementType: 'issue',
              quantityChange: -alloc.quantity,
              balanceBefore: physBefore,
              balanceAfter: physAfter,
              unit: item.unit_of_measure,
              batchNumber: mutB.batch_number,
              productionDate: mutB.production_date,
              expiryDate: mutB.expiry_date,
              serialNumber: mutB.serial_number,
              referenceType: 'stock_issue',
              referenceId: issueId,
              referenceNumber: issueData.issue_number,
              idempotencyKey: `ISS-${issueId}-${line.id}-${mutB.id}`,
              notes: issueData.notes || '',
              actorId: actor.id,
            })
          );
          physBefore = physAfter;
          totalMovementsWritten++;
        }

        bal.avail = roundQty(bal.avail - baseQty);
        balRefToUpdate.add(line.item_id);
      }

      reqItem.issued_quantity = roundQty(Number(reqItem.issued_quantity) + Number(line.issued_quantity));
      reqItemMap.set(reqItem.id, reqItem);
      reqItemsToUpdate.add(reqItem.id);
    } else {
      // DIRECT ISSUE: Must NOT touch reserved_quantity, expired batches, or quarantined_quantity
      if (bal.avail + 0.0001 < baseQty) {
        throw new Error(
          `Insufficient unreserved available stock for item ${item.item_code}: available ${bal.avail}, requested ${baseQty} (reserved: ${bal.res})`
        );
      }

      const candidates = (batchesByItem.get(line.item_id) || []).map((b) => batchMutable.get(b.id)!);
      const plan = planFefoDeductions({
        batches: candidates,
        neededBaseQty: baseQty,
        explicitBatchId: line.batch_id,
        itemLabel: item.item_code,
      });

      let physBefore = roundQty(bal.avail + bal.res);
      for (const alloc of plan) {
        const mutB = batchMutable.get(alloc.batch.id)!;
        mutB.available_quantity = roundQty(mutB.available_quantity - alloc.quantity);
        batchRefToUpdate.add(mutB.id);

        const physAfter = roundQty(physBefore - alloc.quantity);
        const movNum = formatCounterNumber('MOV', movSeq++, 6);
        pendingMovements.push(
          buildStockMovementPayload({
            movementNumber: movNum,
            warehouseId: issueData.warehouse_id,
            itemId: line.item_id,
            batchId: mutB.id,
            storageLocationId: mutB.storage_location_id,
            departmentId: issueData.department_id,
            movementType: 'direct_issue',
            quantityChange: -alloc.quantity,
            balanceBefore: physBefore,
            balanceAfter: physAfter,
            unit: item.unit_of_measure,
            batchNumber: mutB.batch_number,
            productionDate: mutB.production_date,
            expiryDate: mutB.expiry_date,
            serialNumber: mutB.serial_number,
            referenceType: 'stock_issue',
            referenceId: issueId,
            referenceNumber: issueData.issue_number,
            idempotencyKey: `DISS-${issueId}-${line.id}-${mutB.id}`,
            notes: issueData.notes || '',
            actorId: actor.id,
          })
        );
        physBefore = physAfter;
        totalMovementsWritten++;
      }

      bal.avail = roundQty(bal.avail - baseQty);
      balRefToUpdate.add(line.item_id);
    }
  }

  // Commit counter + batch + balance + reservation + req_item + stock_movement writes
  if (totalMovementsWritten > 0) {
    tx.set(doc(db, 'system_counters', 'stock_movement_seq'), {
      id: 'stock_movement_seq',
      seq: movCounter.startSeq + totalMovementsWritten - 1,
      updated_at: serverTimestamp(),
    });
  }

  for (const bId of batchRefToUpdate) {
    const b = batchMutable.get(bId)!;
    tx.update(doc(db, 'inventory_batches', bId), {
      available_quantity: b.available_quantity,
      reserved_quantity: b.reserved_quantity,
      last_movement_at: serverTimestamp(),
    });
  }

  for (const itemId of balRefToUpdate) {
    const bal = balMutable.get(itemId)!;
    tx.update(doc(db, 'inventory_balances', balanceDocId(issueData.warehouse_id, itemId)), {
      available_quantity: bal.avail,
      reserved_quantity: bal.res,
      total_quantity: roundQty(bal.avail + bal.res),
      updated_at: serverTimestamp(),
    });
  }

  for (const resRec of resToUpdate.values()) {
    tx.update(doc(db, 'stock_reservations', resRec.id), {
      issued_quantity: resRec.issued_quantity,
      released_quantity: resRec.released_quantity,
      status: resRec.status,
      updated_at: serverTimestamp(),
    });
  }

  for (const rItemId of reqItemsToUpdate) {
    const updatedRi = reqItemMap.get(rItemId)!;
    tx.update(doc(db, 'issue_request_items', rItemId), {
      issued_quantity: updatedRi.issued_quantity,
    });
  }

  if (issueData.issue_type === 'request_based' && issueData.issue_request_id && reqData) {
    const allIssued = Array.from(reqItemMap.values()).every(
      (ri) => Number(ri.issued_quantity) >= Math.max(Number(ri.approved_quantity || 0), Number(ri.requested_quantity || 0)) - 0.0001
    );
    tx.update(doc(db, 'issue_requests', issueData.issue_request_id), {
      status: allIssued ? 'fully_issued' : 'partially_issued',
      updated_at: serverTimestamp(),
    });
  }

  for (const m of pendingMovements) {
    tx.set(doc(db, 'stock_movements', m.id), m.data);
  }
}

export async function saveAndPostStockIssue(
  actor: UserProfile,
  params: {
    issue_id?: string | null;
    issue_type: 'request_based' | 'direct';
    issue_date: string;
    warehouse_id: string;
    department_id: string;
    issue_request_id: string | null;
    delivered_by_name: string;
    recipient_name: string;
    recipient_employee_id: string;
    recipient_signature: string;
    reference_number: string;
    purpose: string;
    notes: string;
    post_now: boolean;
    lines: Array<{
      request_item_id?: string | null;
      item_id: string;
      batch_id?: string | null;
      unit: string;
      conversion_factor: number;
      requested_quantity: number;
      approved_quantity: number;
      issued_quantity: number;
      batch_number: string;
      expiry_date: string | null;
    }>;
  }
): Promise<{ issue_id: string; issue_number: string; status: 'draft' | 'posted'; lines_count: number }> {
  if (!params.warehouse_id || !params.department_id) {
    throw new Error('Warehouse and receiving department are required');
  }
  if (!params.lines.length) {
    throw new Error('At least one item line is required');
  }
  if (params.post_now && !params.recipient_name.trim()) {
    throw new Error('Recipient name is required to post a stock issue');
  }
  if (params.issue_type === 'request_based' && !params.issue_request_id) {
    throw new Error('Issue request reference is required for request-based issue');
  }

  // Pre-query candidate docs outside runTransaction
  const uniqueItemIds = Array.from(new Set(params.lines.map((l) => l.item_id)));
  const [existingLinesSnap, reqItemsSnap, reservationsSnap, batchSnapsByItem] = await Promise.all([
    params.issue_id
      ? getDocs(query(collection(db, 'stock_issue_items'), where('issue_id', '==', params.issue_id), limit(200)))
      : Promise.resolve(null),
    params.issue_type === 'request_based' && params.issue_request_id
      ? getDocs(query(collection(db, 'issue_request_items'), where('request_id', '==', params.issue_request_id), limit(200)))
      : Promise.resolve(null),
    params.issue_type === 'request_based' && params.issue_request_id
      ? getDocs(query(collection(db, 'stock_reservations'), where('request_id', '==', params.issue_request_id), limit(200)))
      : Promise.resolve(null),
    Promise.all(
      uniqueItemIds.map((itId) =>
        getDocs(query(collection(db, 'inventory_batches'), where('item_id', '==', itId), limit(150)))
      )
    ),
  ]);

  const candidateBatchIds = new Set<string>();
  batchSnapsByItem.forEach((snap) => {
    snap.docs.forEach((d) => {
      const data = d.data() as BatchCandidate;
      if (data.warehouse_id === params.warehouse_id) {
        candidateBatchIds.add(d.id);
      }
    });
  });
  for (const r of reservationsSnap?.docs || []) {
    candidateBatchIds.add((r.data() as StockReservation).batch_id);
  }

  try {
    return await runTransaction(db, async (tx) => {
      const isEdit = Boolean(params.issue_id);
      const issueId = params.issue_id || newRandomDocId('iss');
      const issueRef = doc(db, 'stock_issues', issueId);
      const reqRef =
        params.issue_type === 'request_based' && params.issue_request_id
          ? doc(db, 'issue_requests', params.issue_request_id)
          : null;

      const batchIdList = Array.from(candidateBatchIds);
      const [
        existingSnap,
        reqSnap,
        issueCounter,
        movSeqSnap,
        itemSnaps,
        balSnaps,
        batSnaps,
      ] = await Promise.all([
        isEdit ? tx.get(issueRef) : Promise.resolve(null),
        reqRef ? tx.get(reqRef) : Promise.resolve(null),
        !isEdit ? allocateCountersInTx(tx, 'stock_issue_seq', 1) : Promise.resolve(null),
        params.post_now ? tx.get(doc(db, 'system_counters', 'stock_movement_seq')) : Promise.resolve(null),
        Promise.all(uniqueItemIds.map((id) => tx.get(doc(db, 'items', id)))),
        Promise.all(uniqueItemIds.map((id) => tx.get(doc(db, 'inventory_balances', balanceDocId(params.warehouse_id, id))))),
        Promise.all(batchIdList.map((bId) => tx.get(doc(db, 'inventory_batches', bId)))),
      ]);

      let reqData: IssueRequest | null = null;
      if (params.issue_type === 'request_based') {
        if (!reqSnap?.exists()) {
          throw new Error('Linked issue request not found');
        }
        reqData = reqSnap.data() as IssueRequest;
        if (!['open', 'approved', 'partially_issued'].includes(reqData.status)) {
          throw new Error(`Linked issue request ${reqData.request_number} is not available for issuing`);
        }
      }

      let issueNum = '';
      if (existingSnap?.exists()) {
        const prev = existingSnap.data() as StockIssue;
        if (prev.status !== 'draft') {
          throw new Error(`Posted or cancelled voucher ${prev.issue_number} cannot be edited directly`);
        }
        issueNum = prev.issue_number;
      } else {
        if (!issueCounter) throw new Error('Failed to allocate stock issue number');
        issueCounter.writeUpdate();
        issueNum = formatCounterNumber('ISS', issueCounter.startSeq, 5);
      }

      const itemsMap = new Map<string, Item>();
      for (const s of itemSnaps) {
        if (s.exists()) itemsMap.set(s.id, s.data() as Item);
      }

      const balSnapMap = new Map<string, { exists: boolean; avail: number; res: number }>();
      uniqueItemIds.forEach((id, idx) => {
        const s = balSnaps[idx];
        if (s.exists()) {
          const d = s.data() as { available_quantity: number; reserved_quantity: number };
          balSnapMap.set(id, {
            exists: true,
            avail: Number(d.available_quantity || 0),
            res: Number(d.reserved_quantity || 0),
          });
        } else {
          balSnapMap.set(id, { exists: false, avail: 0, res: 0 });
        }
      });

      const batchesByItem = new Map<string, BatchCandidate[]>();
      for (const s of batSnaps) {
        if (!s.exists()) continue;
        const b = { ...(s.data() as BatchCandidate), id: s.id };
        const arr = batchesByItem.get(b.item_id) || [];
        arr.push(b);
        batchesByItem.set(b.item_id, arr);
      }

      // Build line docs
      const builtLines: Array<StockIssueItem & { id: string }> = params.lines.map((l) => {
        const qty = roundQty(l.issued_quantity);
        if (qty <= 0) throw new Error('Issued quantity must be greater than zero');
        return {
          id: newRandomDocId('issl'),
          issue_id: issueId,
          request_item_id: l.request_item_id || null,
          item_id: l.item_id,
          batch_id: l.batch_id || null,
          storage_location_id: null,
          unit: l.unit.trim() || 'Unit',
          conversion_factor: Math.max(0.0001, Number(l.conversion_factor || 1)),
          requested_quantity: roundQty(l.requested_quantity || 0),
          approved_quantity: roundQty(l.approved_quantity || 0),
          issued_quantity: qty,
          batch_number: (l.batch_number || '').trim(),
          expiry_date: l.expiry_date || null,
        };
      });

      const nowIso = new Date().toISOString();
      const targetStatus: 'draft' | 'posted' = params.post_now ? 'posted' : 'draft';

      if (existingSnap?.exists()) {
        for (const oldDoc of existingLinesSnap?.docs || []) {
          tx.delete(oldDoc.ref);
        }
        tx.update(issueRef, {
          issue_type: params.issue_type,
          issue_date: params.issue_date,
          warehouse_id: params.warehouse_id,
          department_id: params.department_id,
          issue_request_id: params.issue_type === 'request_based' ? params.issue_request_id : null,
          requested_by: params.issue_type === 'request_based' && reqData ? reqData.requested_by : null,
          delivered_by_name: params.delivered_by_name.trim() || getActorDisplayName(actor),
          recipient_name: params.recipient_name.trim(),
          recipient_employee_id: params.recipient_employee_id.trim(),
          recipient_signature: params.recipient_signature || '',
          reference_number: params.reference_number.trim(),
          purpose: params.purpose.trim(),
          notes: params.notes.trim(),
          status: targetStatus,
          ...(params.post_now ? { posted_by: actor.id, posted_at: nowIso } : {}),
          updated_at: serverTimestamp(),
        });
      } else {
        tx.set(issueRef, {
          id: issueId,
          issue_number: issueNum,
          issue_type: params.issue_type,
          issue_date: params.issue_date,
          warehouse_id: params.warehouse_id,
          department_id: params.department_id,
          issue_request_id: params.issue_type === 'request_based' ? params.issue_request_id : null,
          requested_by: params.issue_type === 'request_based' && reqData ? reqData.requested_by : null,
          issued_by: actor.id,
          approved_by: null,
          delivered_by_name: params.delivered_by_name.trim() || getActorDisplayName(actor),
          recipient_name: params.recipient_name.trim(),
          recipient_employee_id: params.recipient_employee_id.trim(),
          recipient_signature: params.recipient_signature || '',
          reference_number: params.reference_number.trim(),
          purpose: params.purpose.trim(),
          notes: params.notes.trim(),
          status: targetStatus,
          posted_by: params.post_now ? actor.id : null,
          posted_at: params.post_now ? nowIso : null,
          created_by: actor.id,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      }

      for (const line of builtLines) {
        tx.set(doc(db, 'stock_issue_items', line.id), {
          id: line.id,
          issue_id: issueId,
          request_item_id: line.request_item_id ?? null,
          item_id: line.item_id,
          batch_id: line.batch_id ?? null,
          storage_location_id: line.storage_location_id ?? null,
          unit: line.unit,
          conversion_factor: line.conversion_factor,
          requested_quantity: line.requested_quantity,
          approved_quantity: line.approved_quantity,
          issued_quantity: line.issued_quantity,
          batch_number: line.batch_number,
          expiry_date: line.expiry_date,
          created_at: serverTimestamp(),
        });
      }

      if (params.post_now) {
        const startMovSeq =
          (movSeqSnap?.exists() ? Number((movSeqSnap.data() as { seq?: number }).seq || 0) : 0) + 1;
        await executePostStockIssueInTx({
          tx,
          actor,
          issueId,
          issueData: {
            issue_number: issueNum,
            issue_type: params.issue_type,
            issue_date: params.issue_date,
            warehouse_id: params.warehouse_id,
            department_id: params.department_id,
            issue_request_id: params.issue_request_id,
            recipient_name: params.recipient_name.trim(),
            notes: params.notes.trim(),
          },
          lines: builtLines,
          reqData,
          reqItems: (reqItemsSnap?.docs || []).map((d) => ({ ...(d.data() as IssueRequestItem), id: d.id })),
          reservations: (reservationsSnap?.docs || []).map((d) => d.data() as StockReservation),
          itemsMap,
          batchesByItem,
          balSnapMap,
          movCounter: { startSeq: startMovSeq, writeUpdate: () => undefined },
        });
      }

      const aud = buildAuditLogPayload(actor, {
        action: params.post_now
          ? params.issue_type === 'direct'
            ? 'POST_DIRECT_ISSUE'
            : 'POST_REQUEST_ISSUE'
          : 'SAVE_ISSUE_DRAFT',
        documentType: 'stock_issue',
        documentId: issueId,
        documentNumber: issueNum,
        newValues: {
          status: targetStatus,
          lines_count: builtLines.length,
          issue_type: params.issue_type,
          recipient: params.recipient_name.trim(),
        },
        details: params.post_now
          ? 'Stock issue posted directly and inventory deducted via FEFO'
          : 'Stock issue draft saved without inventory deduction',
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);

      return {
        issue_id: issueId,
        issue_number: issueNum,
        status: targetStatus,
        lines_count: builtLines.length,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'stock_issues');
  }
}

export async function postStockIssue(actor: UserProfile, issue: StockIssue): Promise<void> {
  if (issue.status !== 'draft') {
    throw new Error(`Stock issue ${issue.issue_number} has already been processed (status: ${issue.status})`);
  }
  const linesSnap = await getDocs(
    query(collection(db, 'stock_issue_items'), where('issue_id', '==', issue.id), limit(200))
  );
  if (linesSnap.empty) {
    throw new Error(`Cannot post empty stock issue ${issue.issue_number}`);
  }
  const lines = linesSnap.docs.map((d) => ({ ...(d.data() as StockIssueItem), id: d.id }));
  const uniqueItemIds = Array.from(new Set(lines.map((l) => l.item_id)));

  const [reqItemsSnap, reservationsSnap, batchSnapsByItem] = await Promise.all([
    issue.issue_type === 'request_based' && issue.issue_request_id
      ? getDocs(query(collection(db, 'issue_request_items'), where('request_id', '==', issue.issue_request_id), limit(200)))
      : Promise.resolve(null),
    issue.issue_type === 'request_based' && issue.issue_request_id
      ? getDocs(query(collection(db, 'stock_reservations'), where('request_id', '==', issue.issue_request_id), limit(200)))
      : Promise.resolve(null),
    Promise.all(
      uniqueItemIds.map((itId) =>
        getDocs(query(collection(db, 'inventory_batches'), where('item_id', '==', itId), limit(150)))
      )
    ),
  ]);

  const candidateBatchIds = new Set<string>();
  batchSnapsByItem.forEach((snap) => {
    snap.docs.forEach((d) => {
      if ((d.data() as BatchCandidate).warehouse_id === issue.warehouse_id) {
        candidateBatchIds.add(d.id);
      }
    });
  });
  for (const r of reservationsSnap?.docs || []) {
    candidateBatchIds.add((r.data() as StockReservation).batch_id);
  }

  try {
    await runTransaction(db, async (tx) => {
      const issueRef = doc(db, 'stock_issues', issue.id);
      const reqRef =
        issue.issue_type === 'request_based' && issue.issue_request_id
          ? doc(db, 'issue_requests', issue.issue_request_id)
          : null;
      const batchIdList = Array.from(candidateBatchIds);

      const [issueSnap, reqSnap, movSeqSnap, itemSnaps, balSnaps, batSnaps] = await Promise.all([
        tx.get(issueRef),
        reqRef ? tx.get(reqRef) : Promise.resolve(null),
        tx.get(doc(db, 'system_counters', 'stock_movement_seq')),
        Promise.all(uniqueItemIds.map((id) => tx.get(doc(db, 'items', id)))),
        Promise.all(uniqueItemIds.map((id) => tx.get(doc(db, 'inventory_balances', balanceDocId(issue.warehouse_id, id))))),
        Promise.all(batchIdList.map((bId) => tx.get(doc(db, 'inventory_batches', bId)))),
      ]);

      if (!issueSnap.exists()) throw new Error('Stock issue voucher not found');
      const liveIssue = issueSnap.data() as StockIssue;
      if (liveIssue.status !== 'draft') {
        throw new Error(`Stock issue ${liveIssue.issue_number} already processed`);
      }

      const itemsMap = new Map<string, Item>();
      for (const s of itemSnaps) {
        if (s.exists()) itemsMap.set(s.id, s.data() as Item);
      }
      const balSnapMap = new Map<string, { exists: boolean; avail: number; res: number }>();
      uniqueItemIds.forEach((id, idx) => {
        const s = balSnaps[idx];
        balSnapMap.set(
          id,
          s.exists()
            ? {
                exists: true,
                avail: Number((s.data() as { available_quantity: number }).available_quantity || 0),
                res: Number((s.data() as { reserved_quantity: number }).reserved_quantity || 0),
              }
            : { exists: false, avail: 0, res: 0 }
        );
      });
      const batchesByItem = new Map<string, BatchCandidate[]>();
      for (const s of batSnaps) {
        if (!s.exists()) continue;
        const b = { ...(s.data() as BatchCandidate), id: s.id };
        const arr = batchesByItem.get(b.item_id) || [];
        arr.push(b);
        batchesByItem.set(b.item_id, arr);
      }

      const startMovSeq =
        (movSeqSnap.exists() ? Number((movSeqSnap.data() as { seq?: number }).seq || 0) : 0) + 1;

      await executePostStockIssueInTx({
        tx,
        actor,
        issueId: liveIssue.id,
        issueData: {
          issue_number: liveIssue.issue_number,
          issue_type: liveIssue.issue_type,
          issue_date: liveIssue.issue_date,
          warehouse_id: liveIssue.warehouse_id,
          department_id: liveIssue.department_id,
          issue_request_id: liveIssue.issue_request_id,
          recipient_name: liveIssue.recipient_name,
          notes: liveIssue.notes,
        },
        lines,
        reqData: reqSnap?.exists() ? (reqSnap.data() as IssueRequest) : null,
        reqItems: (reqItemsSnap?.docs || []).map((d) => ({ ...(d.data() as IssueRequestItem), id: d.id })),
        reservations: (reservationsSnap?.docs || []).map((d) => d.data() as StockReservation),
        itemsMap,
        batchesByItem,
        balSnapMap,
        movCounter: { startSeq: startMovSeq, writeUpdate: () => undefined },
      });

      tx.update(issueRef, {
        status: 'posted',
        posted_by: actor.id,
        posted_at: new Date().toISOString(),
        updated_at: serverTimestamp(),
      });

      const aud = buildAuditLogPayload(actor, {
        action: liveIssue.issue_type === 'direct' ? 'POST_DIRECT_ISSUE' : 'POST_REQUEST_ISSUE',
        documentType: 'stock_issue',
        documentId: liveIssue.id,
        documentNumber: liveIssue.issue_number,
        oldValues: { status: 'draft' },
        newValues: { status: 'posted', lines_posted: lines.length },
        details: 'Stock issue posted and inventory deducted via FEFO',
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stock_issues/${issue.id}`);
  }
}

export async function cancelStockIssueDraft(
  actor: UserProfile,
  issueId: string,
  reason = ''
): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'stock_issues', issueId);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Stock issue voucher not found');
      const live = snap.data() as StockIssue;
      if (live.status !== 'draft') {
        throw new Error(`Only draft stock issue vouchers can be cancelled (current status: ${live.status})`);
      }
      const nextNotes = reason.trim()
        ? `${live.notes || ''} | Cancelled: ${reason.trim()}`.trim()
        : live.notes || '';
      tx.update(ref, {
        status: 'cancelled',
        notes: nextNotes,
        updated_at: serverTimestamp(),
      });
      const aud = buildAuditLogPayload(actor, {
        action: 'CANCEL_ISSUE_DRAFT',
        documentType: 'stock_issue',
        documentId: live.id,
        documentNumber: live.issue_number,
        oldValues: { status: 'draft' },
        newValues: { status: 'cancelled', reason: reason.trim() },
        details: 'Draft stock issue voucher cancelled',
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stock_issues/${issueId}`);
  }
}

// =============================================================================
// 3. STOCK RETURNS & QUARANTINE INSPECTION
// =============================================================================
export async function createStockReturn(
  actor: UserProfile,
  params: {
    return_date: string;
    warehouse_id: string;
    department_id: string;
    original_issue_id: string | null;
    original_issue_number: string;
    returned_by_name: string;
    return_reason: string;
    notes: string;
    lines: Array<{
      item_id: string;
      storage_location_id: string | null;
      unit: string;
      conversion_factor: number;
      quantity: number;
      batch_number: string;
      expiry_date: string | null;
      condition: ReturnCondition;
    }>;
  }
): Promise<{ return_id: string; return_number: string }> {
  if (!params.lines.length) throw new Error('At least one return item line is required');

  try {
    return await runTransaction(db, async (tx) => {
      const counter = await allocateCountersInTx(tx, 'stock_return_seq', 1);
      counter.writeUpdate();
      const returnId = newRandomDocId('ret');
      const returnNum = formatCounterNumber('RET', counter.startSeq, 5);

      tx.set(doc(db, 'stock_returns', returnId), {
        id: returnId,
        return_number: returnNum,
        return_date: params.return_date,
        warehouse_id: params.warehouse_id,
        department_id: params.department_id,
        original_issue_id: params.original_issue_id || null,
        original_issue_number: params.original_issue_number.trim(),
        returned_by_name: params.returned_by_name.trim(),
        received_by: actor.id,
        inspected_by: null,
        inspected_at: null,
        return_reason: params.return_reason.trim(),
        rejection_reason: '',
        notes: params.notes.trim(),
        status: 'pending_inspection',
        created_by: actor.id,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });

      for (const l of params.lines) {
        const lineId = newRandomDocId('retl');
        tx.set(doc(db, 'stock_return_items', lineId), {
          id: lineId,
          return_id: returnId,
          item_id: l.item_id,
          storage_location_id: l.storage_location_id || null,
          unit: l.unit.trim() || 'Unit',
          conversion_factor: Math.max(0.0001, Number(l.conversion_factor || 1)),
          quantity: roundQty(l.quantity),
          batch_number: l.batch_number.trim(),
          expiry_date: l.expiry_date || null,
          condition: l.condition,
          inspection_result: 'pending',
          rejection_reason: '',
          created_at: serverTimestamp(),
        });
      }

      const aud = buildAuditLogPayload(actor, {
        action: 'CREATE_STOCK_RETURN',
        documentType: 'stock_return',
        documentId: returnId,
        documentNumber: returnNum,
        newValues: { status: 'pending_inspection', lines: params.lines.length },
        details: `Logged department stock return ${returnNum} awaiting inspection`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);

      return { return_id: returnId, return_number: returnNum };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'stock_returns');
  }
}

export async function inspectStockReturn(
  actor: UserProfile,
  returnId: string,
  decision: 'accepted' | 'quarantined' | 'rejected' | 'scrapped',
  reason = ''
): Promise<void> {
  if (decision !== 'accepted' && !reason.trim()) {
    throw new Error('Reason is required for quarantined, rejected, or scrapped returns');
  }

  const linesSnap = await getDocs(
    query(collection(db, 'stock_return_items'), where('return_id', '==', returnId), limit(200))
  );
  if (linesSnap.empty) throw new Error('Return document has no lines');

  try {
    await runTransaction(db, async (tx) => {
      const retRef = doc(db, 'stock_returns', returnId);
      const retSnap = await tx.get(retRef);
      if (!retSnap.exists()) throw new Error('Return document not found');
      const ret = retSnap.data() as StockReturn;
      if (ret.status !== 'pending_inspection') {
        throw new Error(`Return ${ret.return_number} already inspected (status: ${ret.status})`);
      }

      const lines = linesSnap.docs.map((d) => ({ ...(d.data() as StockReturnItem), id: d.id }));
      const uniqueItemIds = Array.from(new Set(lines.map((l) => l.item_id)));
      const uniqueBatKeys = Array.from(
        new Set(
          lines.map((l) =>
            batchDocId({
              warehouseId: ret.warehouse_id,
              itemId: l.item_id,
              storageLocationId: l.storage_location_id,
              batchNumber: l.batch_number,
              serialNumber: '',
            })
          )
        )
      );

      const [itemSnaps, balSnaps, batSnaps, movCounter] = await Promise.all([
        Promise.all(uniqueItemIds.map((id) => tx.get(doc(db, 'items', id)))),
        Promise.all(uniqueItemIds.map((id) => tx.get(doc(db, 'inventory_balances', balanceDocId(ret.warehouse_id, id))))),
        Promise.all(uniqueBatKeys.map((id) => tx.get(doc(db, 'inventory_batches', id)))),
        decision === 'accepted' ? allocateCountersInTx(tx, 'stock_movement_seq', lines.length) : Promise.resolve(null),
      ]);

      const itemMap = new Map<string, Item>();
      for (const s of itemSnaps) {
        if (s.exists()) itemMap.set(s.id, s.data() as Item);
      }

      const balState = new Map<string, { exists: boolean; avail: number; res: number }>();
      uniqueItemIds.forEach((id, i) => {
        const s = balSnaps[i];
        balState.set(
          id,
          s.exists()
            ? {
                exists: true,
                avail: Number((s.data() as { available_quantity: number }).available_quantity || 0),
                res: Number((s.data() as { reserved_quantity: number }).reserved_quantity || 0),
              }
            : { exists: false, avail: 0, res: 0 }
        );
      });

      const batState = new Map<
        string,
        { exists: boolean; avail: number; quar: number; expiry_date: string | null }
      >();
      uniqueBatKeys.forEach((bId, i) => {
        const s = batSnaps[i];
        batState.set(
          bId,
          s.exists()
            ? {
                exists: true,
                avail: Number((s.data() as { available_quantity: number }).available_quantity || 0),
                quar: Number((s.data() as { quarantined_quantity: number }).quarantined_quantity || 0),
                expiry_date: (s.data() as { expiry_date?: string | null }).expiry_date ?? null,
              }
            : { exists: false, avail: 0, quar: 0, expiry_date: null }
        );
      });

      let movSeq = 0;
      if (movCounter) {
        movCounter.writeUpdate();
        movSeq = movCounter.startSeq;
      }

      for (const line of lines) {
        const item = itemMap.get(line.item_id);
        if (!item) throw new Error('Referenced item not found');
        const baseQty = roundQty(Number(line.quantity) * Number(line.conversion_factor || 1));
        const bId = batchDocId({
          warehouseId: ret.warehouse_id,
          itemId: line.item_id,
          storageLocationId: line.storage_location_id,
          batchNumber: line.batch_number,
          serialNumber: '',
        });
        const bState = batState.get(bId)!;

        if (decision === 'accepted') {
          if (isDateExpired(line.expiry_date)) {
            throw new Error(
              `Expired returned item ${item.item_code} (expiry: ${line.expiry_date}) cannot be accepted into available stock`
            );
          }
          bState.avail = roundQty(bState.avail + baseQty);
          if (bState.exists) {
            tx.update(doc(db, 'inventory_batches', bId), {
              available_quantity: bState.avail,
              expiry_date: line.expiry_date ?? bState.expiry_date,
              last_movement_at: serverTimestamp(),
            });
          } else {
            tx.set(doc(db, 'inventory_batches', bId), {
              id: bId,
              warehouse_id: ret.warehouse_id,
              item_id: line.item_id,
              storage_location_id: line.storage_location_id || null,
              batch_number: line.batch_number.trim(),
              production_date: null,
              expiry_date: line.expiry_date || null,
              serial_number: '',
              available_quantity: baseQty,
              reserved_quantity: 0,
              quarantined_quantity: 0,
              last_movement_at: serverTimestamp(),
              created_at: serverTimestamp(),
            });
            bState.exists = true;
          }

          const bal = balState.get(line.item_id)!;
          const physBefore = roundQty(bal.avail + bal.res);
          bal.avail = roundQty(bal.avail + baseQty);
          const physAfter = roundQty(bal.avail + bal.res);
          const balId = balanceDocId(ret.warehouse_id, line.item_id);
          if (bal.exists) {
            tx.update(doc(db, 'inventory_balances', balId), {
              available_quantity: bal.avail,
              total_quantity: physAfter,
              updated_at: serverTimestamp(),
            });
          } else {
            tx.set(doc(db, 'inventory_balances', balId), {
              id: balId,
              warehouse_id: ret.warehouse_id,
              item_id: line.item_id,
              available_quantity: bal.avail,
              reserved_quantity: bal.res,
              total_quantity: physAfter,
              updated_at: serverTimestamp(),
            });
            bal.exists = true;
          }

          const mov = buildStockMovementPayload({
            movementNumber: formatCounterNumber('MOV', movSeq++, 6),
            warehouseId: ret.warehouse_id,
            itemId: line.item_id,
            batchId: bId,
            storageLocationId: line.storage_location_id || null,
            departmentId: ret.department_id,
            movementType: 'return_in',
            quantityChange: baseQty,
            balanceBefore: physBefore,
            balanceAfter: physAfter,
            unit: item.unit_of_measure,
            batchNumber: line.batch_number.trim(),
            expiryDate: line.expiry_date || null,
            referenceType: 'stock_return',
            referenceId: ret.id,
            referenceNumber: ret.return_number,
            idempotencyKey: `RET-${ret.id}-${line.id}`,
            notes: ret.return_reason || '',
            actorId: actor.id,
          });
          tx.set(doc(db, 'stock_movements', mov.id), mov.data);
        } else if (decision === 'quarantined') {
          bState.quar = roundQty(bState.quar + baseQty);
          if (bState.exists) {
            tx.update(doc(db, 'inventory_batches', bId), {
              quarantined_quantity: bState.quar,
              last_movement_at: serverTimestamp(),
            });
          } else {
            tx.set(doc(db, 'inventory_batches', bId), {
              id: bId,
              warehouse_id: ret.warehouse_id,
              item_id: line.item_id,
              storage_location_id: line.storage_location_id || null,
              batch_number: line.batch_number.trim(),
              production_date: null,
              expiry_date: line.expiry_date || null,
              serial_number: '',
              available_quantity: 0,
              reserved_quantity: 0,
              quarantined_quantity: baseQty,
              last_movement_at: serverTimestamp(),
              created_at: serverTimestamp(),
            });
            bState.exists = true;
          }
        }

        tx.update(doc(db, 'stock_return_items', line.id), {
          inspection_result: decision,
          rejection_reason: decision === 'accepted' ? '' : reason.trim(),
        });
      }

      tx.update(retRef, {
        status: decision,
        inspected_by: actor.id,
        inspected_at: new Date().toISOString(),
        rejection_reason: decision === 'accepted' ? '' : reason.trim(),
        updated_at: serverTimestamp(),
      });

      const aud = buildAuditLogPayload(actor, {
        action: 'INSPECT_RETURN',
        documentType: 'stock_return',
        documentId: ret.id,
        documentNumber: ret.return_number,
        oldValues: { status: 'pending_inspection' },
        newValues: { status: decision, reason: reason.trim() },
        details: `Department stock return inspected: ${decision}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stock_returns/${returnId}`);
  }
}

// =============================================================================
// 4. PHYSICAL INVENTORY COUNTS & STOCK ADJUSTMENTS
// =============================================================================
export async function createInventoryCount(
  actor: UserProfile,
  params: {
    count_date: string;
    warehouse_id: string;
    scope: InventoryCountScope;
    scope_filter: Record<string, unknown>;
    is_blind: boolean;
    notes: string;
    lines: Array<{
      item_id: string;
      batch_id: string | null;
      storage_location_id: string | null;
      batch_number: string;
      expiry_date: string | null;
      book_quantity: number;
    }>;
  }
): Promise<{ count_id: string; count_number: string }> {
  if (!params.lines.length) throw new Error('Count session must contain at least one line');

  try {
    return await runTransaction(db, async (tx) => {
      const counter = await allocateCountersInTx(tx, 'inventory_count_seq', 1);
      counter.writeUpdate();
      const countId = newRandomDocId('cnt');
      const countNum = formatCounterNumber('CNT', counter.startSeq, 5);

      tx.set(doc(db, 'inventory_counts', countId), {
        id: countId,
        count_number: countNum,
        count_date: params.count_date,
        warehouse_id: params.warehouse_id,
        scope: params.scope,
        scope_filter: params.scope_filter || {},
        is_blind: params.is_blind,
        counted_by: actor.id,
        reviewed_by: null,
        approved_by: null,
        approved_at: null,
        rejection_reason: '',
        notes: params.notes.trim(),
        status: 'in_progress',
        created_by: actor.id,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });

      for (const l of params.lines) {
        const lineId = newRandomDocId('cntl');
        tx.set(doc(db, 'inventory_count_items', lineId), {
          id: lineId,
          count_id: countId,
          item_id: l.item_id,
          batch_id: l.batch_id || null,
          storage_location_id: l.storage_location_id || null,
          batch_number: l.batch_number.trim(),
          expiry_date: l.expiry_date || null,
          book_quantity: roundQty(l.book_quantity),
          actual_quantity: null,
          variance_quantity: null,
          notes: '',
          created_at: serverTimestamp(),
        });
      }

      const aud = buildAuditLogPayload(actor, {
        action: 'START_INVENTORY_COUNT',
        documentType: 'inventory_count',
        documentId: countId,
        documentNumber: countNum,
        newValues: { scope: params.scope, is_blind: params.is_blind, lines: params.lines.length },
        details: `Started inventory count ${countNum}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);

      return { count_id: countId, count_number: countNum };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'inventory_counts');
  }
}

export async function saveInventoryCountProgress(
  actor: UserProfile,
  params: {
    count_id: string;
    count_number: string;
    targetStatus: InventoryCountStatus;
    lines: Array<{
      id: string;
      actual_quantity: number | null;
      variance_quantity: number | null;
      notes: string;
    }>;
  }
): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'inventory_counts', params.count_id);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Inventory count not found');

      for (const l of params.lines) {
        tx.update(doc(db, 'inventory_count_items', l.id), {
          actual_quantity: l.actual_quantity === null ? null : roundQty(l.actual_quantity),
          variance_quantity: l.variance_quantity === null ? null : roundQty(l.variance_quantity),
          notes: (l.notes || '').trim(),
        });
      }

      tx.update(ref, {
        status: params.targetStatus,
        updated_at: serverTimestamp(),
      });

      const aud = buildAuditLogPayload(actor, {
        action: params.targetStatus === 'pending_approval' ? 'SUBMIT_INVENTORY_COUNT' : 'SAVE_INVENTORY_COUNT',
        documentType: 'inventory_count',
        documentId: params.count_id,
        documentNumber: params.count_number,
        newValues: { status: params.targetStatus },
        details:
          params.targetStatus === 'pending_approval'
            ? `Submitted inventory count ${params.count_number} for approval`
            : `Saved physical count progress for ${params.count_number}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `inventory_counts/${params.count_id}`);
  }
}

export async function approveInventoryCount(
  actor: UserProfile,
  countId: string,
  decision: 'approved' | 'rejected',
  reason = ''
): Promise<{ status: 'approved' | 'rejected'; adjustments_created: number }> {
  if (decision === 'rejected' && !reason.trim()) {
    throw new Error('Rejection reason is required');
  }

  const linesSnap = await getDocs(
    query(collection(db, 'inventory_count_items'), where('count_id', '==', countId), limit(400))
  );

  try {
    return await runTransaction(db, async (tx) => {
      const ref = doc(db, 'inventory_counts', countId);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Inventory count session not found');
      const cnt = snap.data() as {
        id: string;
        count_number: string;
        warehouse_id: string;
        counted_by: string;
        created_by: string;
        status: InventoryCountStatus;
      };

      if (cnt.status !== 'pending_approval') {
        throw new Error(`Inventory count ${cnt.count_number} must be pending_approval (current: ${cnt.status})`);
      }
      if (cnt.created_by === actor.id || cnt.counted_by === actor.id) {
        throw new Error(`Self-approval forbidden: you cannot approve your own inventory count (${cnt.count_number})`);
      }

      if (decision === 'rejected') {
        tx.update(ref, {
          status: 'rejected',
          reviewed_by: actor.id,
          approved_by: actor.id,
          rejection_reason: reason.trim(),
          updated_at: serverTimestamp(),
        });
        const apr = buildApprovalHistoryPayload({
          documentType: 'inventory_count',
          documentId: cnt.id,
          documentNumber: cnt.count_number,
          decision: 'rejected',
          reason: reason.trim(),
          actor,
        });
        tx.set(doc(db, 'approval_history', apr.id), apr.data);
        const aud = buildAuditLogPayload(actor, {
          action: 'REJECT_INVENTORY_COUNT',
          documentType: 'inventory_count',
          documentId: cnt.id,
          documentNumber: cnt.count_number,
          oldValues: { status: cnt.status },
          newValues: { status: 'rejected', rejection_reason: reason.trim() },
          details: `Inventory count rejected: ${reason.trim()}`,
        });
        tx.set(doc(db, 'audit_logs', aud.id), aud.data);
        return { status: 'rejected', adjustments_created: 0 };
      }

      const varianceLines = linesSnap.docs
        .map((d) => d.data() as {
          item_id: string;
          batch_id: string | null;
          storage_location_id: string | null;
          batch_number: string;
          expiry_date: string | null;
          actual_quantity: number | null;
          variance_quantity?: number | null;
        })
        .filter((l) => l.actual_quantity !== null && Number(l.variance_quantity || 0) !== 0);

      const adjCounter =
        varianceLines.length > 0
          ? await allocateCountersInTx(tx, 'stock_adjustment_seq', varianceLines.length)
          : null;

      let adjSeq = 0;
      if (adjCounter) {
        adjCounter.writeUpdate();
        adjSeq = adjCounter.startSeq;
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      for (const l of varianceLines) {
        const adjId = newRandomDocId('adj');
        const adjNum = formatCounterNumber('ADJ', adjSeq++, 5);
        tx.set(doc(db, 'stock_adjustments', adjId), {
          id: adjId,
          adjustment_number: adjNum,
          adjustment_date: todayIso,
          warehouse_id: cnt.warehouse_id,
          item_id: l.item_id,
          batch_id: l.batch_id || null,
          storage_location_id: l.storage_location_id || null,
          batch_number: (l.batch_number || '').trim(),
          expiry_date: l.expiry_date || null,
          adjustment_type: 'count_variance',
          quantity_change: roundQty(Number(l.variance_quantity)),
          reason: `Variance from physical count ${cnt.count_number}`,
          supporting_document: cnt.count_number,
          attachments: [],
          inventory_count_id: cnt.id,
          status: 'pending_approval',
          rejection_reason: '',
          created_by: cnt.counted_by,
          approved_by: null,
          approved_at: null,
          posted_at: null,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      }

      tx.update(ref, {
        status: 'approved',
        reviewed_by: actor.id,
        approved_by: actor.id,
        approved_at: new Date().toISOString(),
        updated_at: serverTimestamp(),
      });

      const apr = buildApprovalHistoryPayload({
        documentType: 'inventory_count',
        documentId: cnt.id,
        documentNumber: cnt.count_number,
        decision: 'approved',
        reason: reason.trim(),
        actor,
      });
      tx.set(doc(db, 'approval_history', apr.id), apr.data);

      const aud = buildAuditLogPayload(actor, {
        action: 'APPROVE_INVENTORY_COUNT',
        documentType: 'inventory_count',
        documentId: cnt.id,
        documentNumber: cnt.count_number,
        oldValues: { status: 'pending_approval' },
        newValues: { status: 'approved', adjustments_created: varianceLines.length },
        details: 'Inventory count approved and variance adjustments generated',
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);

      return { status: 'approved', adjustments_created: varianceLines.length };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `inventory_counts/${countId}`);
  }
}

export async function createStockAdjustment(
  actor: UserProfile,
  params: {
    adjustment_date: string;
    warehouse_id: string;
    item_id: string;
    batch_id: string | null;
    storage_location_id: string | null;
    batch_number: string;
    expiry_date: string | null;
    adjustment_type: AdjustmentType;
    quantity_change: number;
    reason: string;
    supporting_document: string;
    attachments: ReceiptAttachment[];
  }
): Promise<{ adjustment_id: string; adjustment_number: string }> {
  if (!params.quantity_change || params.quantity_change === 0) {
    throw new Error('Adjustment quantity change cannot be zero');
  }
  if (!params.reason.trim()) throw new Error('Adjustment reason is required');

  try {
    return await runTransaction(db, async (tx) => {
      const counter = await allocateCountersInTx(tx, 'stock_adjustment_seq', 1);
      counter.writeUpdate();
      const adjId = newRandomDocId('adj');
      const adjNum = formatCounterNumber('ADJ', counter.startSeq, 5);

      tx.set(doc(db, 'stock_adjustments', adjId), {
        id: adjId,
        adjustment_number: adjNum,
        adjustment_date: params.adjustment_date,
        warehouse_id: params.warehouse_id,
        item_id: params.item_id,
        batch_id: params.batch_id || null,
        storage_location_id: params.storage_location_id || null,
        batch_number: params.batch_number.trim(),
        expiry_date: params.expiry_date || null,
        adjustment_type: params.adjustment_type,
        quantity_change: roundQty(params.quantity_change),
        reason: params.reason.trim(),
        supporting_document: params.supporting_document.trim(),
        attachments: params.attachments || [],
        inventory_count_id: null,
        status: 'pending_approval',
        rejection_reason: '',
        created_by: actor.id,
        approved_by: null,
        approved_at: null,
        posted_at: null,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });

      const aud = buildAuditLogPayload(actor, {
        action: 'CREATE_ADJUSTMENT',
        documentType: 'stock_adjustment',
        documentId: adjId,
        documentNumber: adjNum,
        newValues: {
          status: 'pending_approval',
          adjustment_type: params.adjustment_type,
          quantity_change: roundQty(params.quantity_change),
        },
        details: `Submitted adjustment ${adjNum} (${params.adjustment_type}) for approval`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);

      return { adjustment_id: adjId, adjustment_number: adjNum };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'stock_adjustments');
  }
}

export async function approveAndPostStockAdjustment(
  actor: UserProfile,
  adj: StockAdjustment,
  decision: 'approved' | 'rejected',
  reason = ''
): Promise<void> {
  if (decision === 'rejected' && !reason.trim()) {
    throw new Error('Rejection reason is required');
  }

  // Pre-query warehouse+item batches for decrease path
  const batQuerySnap =
    decision === 'approved' && adj.quantity_change < 0
      ? await getDocs(query(collection(db, 'inventory_batches'), where('item_id', '==', adj.item_id), limit(150)))
      : null;

  const candidateBatIds = (batQuerySnap?.docs || [])
    .filter((d) => (d.data() as BatchCandidate).warehouse_id === adj.warehouse_id)
    .map((d) => d.id);
  if (adj.batch_id && !candidateBatIds.includes(adj.batch_id)) {
    candidateBatIds.push(adj.batch_id);
  }

  try {
    await runTransaction(db, async (tx) => {
      const adjRef = doc(db, 'stock_adjustments', adj.id);
      const adjSnap = await tx.get(adjRef);
      if (!adjSnap.exists()) throw new Error('Stock adjustment not found');
      const liveAdj = adjSnap.data() as StockAdjustment;

      if (liveAdj.status !== 'pending_approval') {
        throw new Error(`Adjustment ${liveAdj.adjustment_number} cannot be reviewed from status ${liveAdj.status}`);
      }
      if (liveAdj.created_by === actor.id) {
        throw new Error(`Self-approval forbidden: you cannot approve your own adjustment (${liveAdj.adjustment_number})`);
      }

      if (decision === 'rejected') {
        tx.update(adjRef, {
          status: 'rejected',
          approved_by: actor.id,
          approved_at: new Date().toISOString(),
          rejection_reason: reason.trim(),
          updated_at: serverTimestamp(),
        });
        const apr = buildApprovalHistoryPayload({
          documentType: 'stock_adjustment',
          documentId: liveAdj.id,
          documentNumber: liveAdj.adjustment_number,
          decision: 'rejected',
          reason: reason.trim(),
          actor,
        });
        tx.set(doc(db, 'approval_history', apr.id), apr.data);
        const aud = buildAuditLogPayload(actor, {
          action: 'REJECT_ADJUSTMENT',
          documentType: 'stock_adjustment',
          documentId: liveAdj.id,
          documentNumber: liveAdj.adjustment_number,
          oldValues: { status: liveAdj.status },
          newValues: { status: 'rejected', rejection_reason: reason.trim() },
          details: `Stock adjustment rejected: ${reason.trim()}`,
        });
        tx.set(doc(db, 'audit_logs', aud.id), aud.data);
        return;
      }

      const balId = balanceDocId(liveAdj.warehouse_id, liveAdj.item_id);
      const balRef = doc(db, 'inventory_balances', balId);
      const incBatId =
        liveAdj.batch_id ||
        batchDocId({
          warehouseId: liveAdj.warehouse_id,
          itemId: liveAdj.item_id,
          storageLocationId: liveAdj.storage_location_id,
          batchNumber: liveAdj.batch_number,
          serialNumber: '',
        });

      const [itemSnap, balSnap, incBatSnap, batSnaps, movCounter] = await Promise.all([
        tx.get(doc(db, 'items', liveAdj.item_id)),
        tx.get(balRef),
        liveAdj.quantity_change > 0 ? tx.get(doc(db, 'inventory_batches', incBatId)) : Promise.resolve(null),
        liveAdj.quantity_change < 0
          ? Promise.all(candidateBatIds.map((id) => tx.get(doc(db, 'inventory_batches', id))))
          : Promise.resolve([]),
        tx.get(doc(db, 'system_counters', 'stock_movement_seq')),
      ]);

      if (!itemSnap.exists()) throw new Error('Referenced item not found');
      const item = itemSnap.data() as Item;
      const prevAvail = balSnap.exists() ? Number((balSnap.data() as { available_quantity: number }).available_quantity || 0) : 0;
      const prevRes = balSnap.exists() ? Number((balSnap.data() as { reserved_quantity: number }).reserved_quantity || 0) : 0;
      const physBefore = roundQty(prevAvail + prevRes);
      let movSeq = (movCounter.exists() ? Number((movCounter.data() as { seq?: number }).seq || 0) : 0) + 1;
      let movCount = 0;

      if (liveAdj.quantity_change > 0) {
        const qty = roundQty(liveAdj.quantity_change);
        const movType = liveAdj.inventory_count_id ? 'count_adjustment_in' : 'adjustment_in';
        if (incBatSnap?.exists()) {
          const prevBatAvail = Number((incBatSnap.data() as { available_quantity: number }).available_quantity || 0);
          tx.update(doc(db, 'inventory_batches', incBatId), {
            available_quantity: roundQty(prevBatAvail + qty),
            last_movement_at: serverTimestamp(),
          });
        } else {
          tx.set(doc(db, 'inventory_batches', incBatId), {
            id: incBatId,
            warehouse_id: liveAdj.warehouse_id,
            item_id: liveAdj.item_id,
            storage_location_id: liveAdj.storage_location_id || null,
            batch_number: (liveAdj.batch_number || '').trim(),
            production_date: null,
            expiry_date: liveAdj.expiry_date || null,
            serial_number: '',
            available_quantity: qty,
            reserved_quantity: 0,
            quarantined_quantity: 0,
            last_movement_at: serverTimestamp(),
            created_at: serverTimestamp(),
          });
        }

        const nextAvail = roundQty(prevAvail + qty);
        const physAfter = roundQty(nextAvail + prevRes);
        if (balSnap.exists()) {
          tx.update(balRef, {
            available_quantity: nextAvail,
            total_quantity: physAfter,
            updated_at: serverTimestamp(),
          });
        } else {
          tx.set(balRef, {
            id: balId,
            warehouse_id: liveAdj.warehouse_id,
            item_id: liveAdj.item_id,
            available_quantity: nextAvail,
            reserved_quantity: prevRes,
            total_quantity: physAfter,
            updated_at: serverTimestamp(),
          });
        }

        const mov = buildStockMovementPayload({
          movementNumber: formatCounterNumber('MOV', movSeq++, 6),
          warehouseId: liveAdj.warehouse_id,
          itemId: liveAdj.item_id,
          batchId: incBatId,
          storageLocationId: liveAdj.storage_location_id || null,
          movementType: movType,
          quantityChange: qty,
          balanceBefore: physBefore,
          balanceAfter: physAfter,
          unit: item.unit_of_measure,
          batchNumber: (liveAdj.batch_number || '').trim(),
          expiryDate: liveAdj.expiry_date || null,
          referenceType: 'stock_adjustment',
          referenceId: liveAdj.id,
          referenceNumber: liveAdj.adjustment_number,
          idempotencyKey: `ADJ-${liveAdj.id}`,
          notes: liveAdj.reason,
          actorId: actor.id,
        });
        tx.set(doc(db, 'stock_movements', mov.id), mov.data);
        movCount = 1;
      } else {
        const remainingNeeded = roundQty(Math.abs(liveAdj.quantity_change));
        const movType = liveAdj.inventory_count_id ? 'count_adjustment_out' : 'adjustment_out';
        if (prevAvail + 0.0001 < remainingNeeded) {
          throw new Error(
            `Negative stock prevented: available unreserved balance (${prevAvail}) is less than adjustment decrease (${remainingNeeded})`
          );
        }

        const liveBatches = (batSnaps || [])
          .filter((s) => s.exists())
          .map((s) => ({ ...(s.data() as BatchCandidate), id: s.id }));

        const plan = planAdjustmentDecrease({
          batches: liveBatches,
          decreaseQty: remainingNeeded,
          explicitBatchId: liveAdj.batch_id,
          label: liveAdj.adjustment_number,
        });

        let runningPhys = physBefore;
        for (const alloc of plan) {
          tx.update(doc(db, 'inventory_batches', alloc.batch.id), {
            available_quantity: roundQty(alloc.batch.available_quantity - alloc.quantity),
            last_movement_at: serverTimestamp(),
          });
          const nextPhys = roundQty(runningPhys - alloc.quantity);
          const mov = buildStockMovementPayload({
            movementNumber: formatCounterNumber('MOV', movSeq++, 6),
            warehouseId: liveAdj.warehouse_id,
            itemId: liveAdj.item_id,
            batchId: alloc.batch.id,
            storageLocationId: alloc.batch.storage_location_id,
            movementType: movType,
            quantityChange: -alloc.quantity,
            balanceBefore: runningPhys,
            balanceAfter: nextPhys,
            unit: item.unit_of_measure,
            batchNumber: alloc.batch.batch_number,
            expiryDate: alloc.batch.expiry_date,
            serialNumber: alloc.batch.serial_number,
            referenceType: 'stock_adjustment',
            referenceId: liveAdj.id,
            referenceNumber: liveAdj.adjustment_number,
            idempotencyKey: `ADJ-${liveAdj.id}-${alloc.batch.id}`,
            notes: liveAdj.reason,
            actorId: actor.id,
          });
          tx.set(doc(db, 'stock_movements', mov.id), mov.data);
          runningPhys = nextPhys;
          movCount++;
        }

        const nextAvail = roundQty(prevAvail - remainingNeeded);
        tx.update(balRef, {
          available_quantity: nextAvail,
          total_quantity: roundQty(nextAvail + prevRes),
          updated_at: serverTimestamp(),
        });
      }

      if (movCount > 0) {
        tx.set(doc(db, 'system_counters', 'stock_movement_seq'), {
          id: 'stock_movement_seq',
          seq: movSeq - 1,
          updated_at: serverTimestamp(),
        });
      }

      const nowIso = new Date().toISOString();
      tx.update(adjRef, {
        status: 'posted',
        approved_by: actor.id,
        approved_at: nowIso,
        posted_at: nowIso,
        updated_at: serverTimestamp(),
      });

      const apr = buildApprovalHistoryPayload({
        documentType: 'stock_adjustment',
        documentId: liveAdj.id,
        documentNumber: liveAdj.adjustment_number,
        decision: 'approved',
        reason: reason.trim() || liveAdj.reason,
        actor,
      });
      tx.set(doc(db, 'approval_history', apr.id), apr.data);

      const aud = buildAuditLogPayload(actor, {
        action: 'APPROVE_AND_POST_ADJUSTMENT',
        documentType: 'stock_adjustment',
        documentId: liveAdj.id,
        documentNumber: liveAdj.adjustment_number,
        oldValues: { status: 'pending_approval' },
        newValues: { status: 'posted', quantity_change: liveAdj.quantity_change },
        details: 'Stock adjustment approved and posted to inventory ledger',
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stock_adjustments/${adj.id}`);
  }
}

// =============================================================================
// 5. PDF INVENTORY IMPORT (Persist Batches, Rows & Atomic Commit)
// =============================================================================
export async function createPdfImportBatchWithRows(
  actor: UserProfile,
  params: {
    batch: {
      file_name: string;
      file_size: number;
      file_hash: string;
      page_count: number;
      storage_path: string;
      warehouse_id: string;
      import_mode: 'opening_balance' | 'receiving';
      supplier_id: string | null;
      source_label: string;
      document_date: string;
      extraction_method: 'text' | 'ocr' | 'mixed';
      total_rows: number;
      new_items_count: number;
      existing_matched_count: number;
      excluded_count: number;
      total_quantity: number;
      notes: string;
    };
    rows: Array<{
      row_index: number;
      pdf_page: number;
      raw_text: string;
      item_code: string;
      barcode: string;
      name_ar: string;
      name_en: string;
      raw_category: string;
      mapped_category: string;
      subcategory: string;
      unit_of_measure: string;
      quantity: number;
      batch_number: string;
      expiry_date: string | null;
      extra_data: Record<string, string>;
      ocr_confidence: number | null;
      needs_review: boolean;
      match_status: 'matched_existing' | 'new_item' | 'ambiguous' | 'excluded';
      matched_item_id: string | null;
      matched_by: string;
      row_status: 'pending' | 'excluded';
    }>;
  },
  onProgress?: (written: number, total: number) => void
): Promise<{ batch_id: string; import_number: string }> {
  const actorName = getActorDisplayName(actor);
  let batchId = '';
  let importNumber = '';

  try {
    const res = await runTransaction(db, async (tx) => {
      const counter = await allocateCountersInTx(tx, 'pdf_import_seq', 1);
      counter.writeUpdate();
      const bId = newRandomDocId('pdfb');
      const impNum = formatCounterNumber('PDF-IMP', counter.startSeq, 6);

      tx.set(doc(db, 'pdf_import_batches', bId), {
        id: bId,
        import_number: impNum,
        file_name: params.batch.file_name.slice(0, 300),
        file_size: params.batch.file_size,
        file_hash: params.batch.file_hash,
        page_count: params.batch.page_count,
        storage_path: params.batch.storage_path,
        warehouse_id: params.batch.warehouse_id,
        import_mode: params.batch.import_mode,
        supplier_id: params.batch.supplier_id || null,
        source_label: params.batch.source_label.trim(),
        document_date: params.batch.document_date,
        extraction_method: params.batch.extraction_method,
        total_rows: params.batch.total_rows,
        new_items_count: params.batch.new_items_count,
        existing_matched_count: params.batch.existing_matched_count,
        excluded_count: params.batch.excluded_count,
        imported_count: 0,
        failed_count: 0,
        total_quantity: roundQty(params.batch.total_quantity),
        linked_receipt_id: null,
        linked_receipt_number: '',
        status: 'pending_review',
        notes: params.batch.notes.trim(),
        errors_summary: [],
        imported_by: actor.id,
        imported_by_name: actorName,
        created_at: serverTimestamp(),
        posted_at: null,
      });

      return { batch_id: bId, import_number: impNum };
    });

    batchId = res.batch_id;
    importNumber = res.import_number;

    // Persist rows in Firestore writeBatch chunks of 200
    for (let i = 0; i < params.rows.length; i += 200) {
      const slice = params.rows.slice(i, i + 200);
      const wb = writeBatch(db);
      for (const r of slice) {
        const rowId = deterministicDocId('pdfr', batchId, String(r.row_index));
        wb.set(doc(db, 'pdf_import_rows', rowId), {
          id: rowId,
          batch_id: batchId,
          row_index: r.row_index,
          pdf_page: r.pdf_page,
          raw_text: (r.raw_text || '').slice(0, 4000),
          item_code: r.item_code.trim(),
          barcode: r.barcode.trim(),
          name_ar: r.name_ar.trim(),
          name_en: r.name_en.trim(),
          raw_category: r.raw_category.trim(),
          mapped_category: r.mapped_category.trim(),
          subcategory: r.subcategory.trim(),
          unit_of_measure: r.unit_of_measure.trim(),
          quantity: roundQty(r.quantity),
          batch_number: r.batch_number.trim(),
          expiry_date: r.expiry_date || null,
          extra_data: r.extra_data || {},
          ocr_confidence: r.ocr_confidence ?? null,
          needs_review: Boolean(r.needs_review),
          match_status: r.match_status,
          matched_item_id: r.matched_item_id || null,
          matched_by: r.matched_by || 'none',
          row_status: r.row_status,
          error_message: '',
          movement_id: null,
          movement_number: '',
          created_at: serverTimestamp(),
        });
      }
      await wb.commit();
      if (onProgress) onProgress(Math.min(i + slice.length, params.rows.length), params.rows.length);
    }

    return { batch_id: batchId, import_number: importNumber };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'pdf_import_batches');
  }
}

export async function markPdfImportBatchFailed(
  batchId: string,
  failedCount: number,
  message: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'pdf_import_batches', batchId), {
      status: 'failed',
      failed_count: failedCount,
      errors_summary: [{ rowIndex: 0, pdfPage: 1, itemCode: '-', message: message.slice(0, 400) }],
    });
  } catch (error) {
    console.warn('[markPdfImportBatchFailed]', error);
  }
}

export async function commitPdfImportBatch(
  actor: UserProfile,
  batchId: string
): Promise<{
  import_number: string;
  linked_receipt_id: string | null;
  linked_receipt_number: string;
  rows: PdfImportRowRecord[];
}> {
  const actorName = getActorDisplayName(actor);
  const rowsSnap = await getDocs(
    query(collection(db, 'pdf_import_rows'), where('batch_id', '==', batchId), limit(1000))
  );
  const allRows = rowsSnap.docs
    .map((d) => ({ ...(d.data() as PdfImportRowRecord), id: d.id }))
    .sort((a, b) => Number(a.row_index) - Number(b.row_index));

  if (!allRows.length) throw new Error('PDF import batch has no rows');

  const includedRows = allRows.filter((r) => r.match_status !== 'excluded');
  if (!includedRows.length) throw new Error('No included rows to import');
  if (includedRows.some((r) => r.match_status === 'ambiguous')) {
    throw new Error('Unresolved ambiguous item matches remain. Resolve every ambiguous row before committing.');
  }

  try {
    // Process in safe atomic transaction slices (max 35 included rows per transaction so writes stay < 350)
    const headerSetup = await runTransaction(db, async (tx) => {
      const batchRef = doc(db, 'pdf_import_batches', batchId);
      const batchSnap = await tx.get(batchRef);
      if (!batchSnap.exists()) throw new Error('PDF import batch not found');
      const batch = batchSnap.data() as PdfImportBatch;

      if (batch.status === 'completed' || batch.status === 'processing') {
        throw new Error(`DUPLICATE_IMPORT_COMMIT: PDF import ${batch.import_number} has already been posted (status: ${batch.status})`);
      }
      if (batch.status === 'cancelled') {
        throw new Error(`Cancelled PDF import ${batch.import_number} cannot be committed`);
      }

      const whSnap = await tx.get(doc(db, 'warehouses', batch.warehouse_id));
      if (!whSnap.exists()) throw new Error('Selected warehouse does not exist');

      // Validate all new items before any stock mutation
      const seenNewCodes = new Set<string>();
      const seenNewBarcodes = new Set<string>();
      for (const r of includedRows) {
        if (r.quantity < 0) {
          throw new Error(`Row ${r.row_index} (PDF page ${r.pdf_page}): Quantity cannot be negative`);
        }
        if (batch.import_mode === 'receiving' && r.quantity <= 0) {
          throw new Error(`Row ${r.row_index} (PDF page ${r.pdf_page}): Receiving import requires quantity > 0`);
        }
        if (r.expiry_date && r.quantity > 0 && isDateExpired(r.expiry_date)) {
          throw new Error(`Row ${r.row_index} (PDF page ${r.pdf_page}): Cannot import expired batch (${r.expiry_date})`);
        }
        if (r.match_status === 'new_item') {
          const code = r.item_code.trim();
          const bar = r.barcode.trim();
          if (!code) throw new Error(`Row ${r.row_index}: Item Code is required for new item`);
          if (!r.name_ar.trim() && !r.name_en.trim()) {
            throw new Error(`Row ${r.row_index}: Arabic or English Item Name is required for ${code}`);
          }
          if (!r.mapped_category.trim()) throw new Error(`Row ${r.row_index}: Category is required for ${code}`);
          if (!r.unit_of_measure.trim()) throw new Error(`Row ${r.row_index}: Unit of Measure is required for ${code}`);
          if (seenNewCodes.has(code.toLowerCase())) {
            throw new Error(`Duplicate Item Code ${code} within the same import batch`);
          }
          seenNewCodes.add(code.toLowerCase());
          if (bar) {
            if (seenNewBarcodes.has(bar.toLowerCase())) {
              throw new Error(`Duplicate Barcode ${bar} within the same import batch`);
            }
            seenNewBarcodes.add(bar.toLowerCase());
          }
        } else if (!r.matched_item_id) {
          throw new Error(`Row ${r.row_index}: Matched item reference is missing`);
        }
      }

      let receiptId: string | null = null;
      let receiptNum = '';
      if (batch.import_mode === 'receiving') {
        const rcvCounter = await allocateCountersInTx(tx, 'stock_receipt_seq', 1);
        rcvCounter.writeUpdate();
        receiptId = newRandomDocId('rcp');
        receiptNum = formatCounterNumber('RCV', rcvCounter.startSeq, 5);
        const attachments: ReceiptAttachment[] = batch.storage_path
          ? [
              {
                name: batch.file_name,
                path: batch.storage_path,
                size: batch.file_size,
                contentType: 'application/pdf',
                uploadedAt: batch.created_at || new Date().toISOString(),
              },
            ]
          : [];

        tx.set(doc(db, 'stock_receipts', receiptId), {
          id: receiptId,
          receipt_number: receiptNum,
          receipt_date: batch.document_date || new Date().toISOString().slice(0, 10),
          supplier_id: batch.supplier_id || null,
          source_label: batch.source_label.trim() || `PDF Import ${batch.import_number}`,
          warehouse_id: batch.warehouse_id,
          reference_number: batch.import_number,
          received_by: actor.id,
          approved_by: null,
          posted_by: actor.id,
          approved_at: null,
          posted_at: new Date().toISOString(),
          notes: batch.notes.trim() || `Imported from PDF: ${batch.file_name}`,
          rejection_reason: '',
          attachments,
          status: 'posted',
          created_by: actor.id,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      }

      // Mark excluded rows cleanly
      for (const r of allRows) {
        if (r.match_status === 'excluded') {
          tx.update(doc(db, 'pdf_import_rows', r.id), {
            row_status: 'excluded',
            error_message: '',
          });
        }
      }

      tx.update(batchRef, {
        status: 'processing',
        linked_receipt_id: receiptId,
        linked_receipt_number: receiptNum,
      });

      return { batch, receiptId, receiptNum };
    });

    const { batch, receiptId, receiptNum } = headerSetup;
    let newItemsCount = 0;
    let linkedItemsCount = 0;
    const excludedCount = allRows.filter((r) => r.match_status === 'excluded').length;
    let importedCount = 0;
    let totalQuantity = 0;

    // Process included rows in chunks of 35 inside transactions
    for (let i = 0; i < includedRows.length; i += 35) {
      const chunk = includedRows.slice(i, i + 35);
      await runTransaction(db, async (tx) => {
        const stockChunksNeeded = chunk.filter((r) => r.quantity > 0).length;
        const movCounter =
          stockChunksNeeded > 0 ? await allocateCountersInTx(tx, 'stock_movement_seq', stockChunksNeeded) : null;

        // Pre-read uniqueness locks & existing items/balances/batches/categories for this chunk
        const codeLocks = await Promise.all(
          chunk
            .filter((r) => r.match_status === 'new_item')
            .map((r) => ({
              row: r,
              ref: doc(db, 'uniqueness_locks', uniquenessLockId('item_code', r.item_code.trim())),
            }))
            .map(async (x) => ({ row: x.row, ref: x.ref, snap: await tx.get(x.ref) }))
        );
        for (const cl of codeLocks) {
          if (cl.snap.exists()) {
            throw new Error(
              `Row ${cl.row.row_index}: Item code ${cl.row.item_code} already exists in catalog. Link it to the existing item instead.`
            );
          }
        }

        const barcodeLocks = await Promise.all(
          chunk
            .filter((r) => r.match_status === 'new_item' && r.barcode.trim())
            .map((r) => ({
              row: r,
              ref: doc(db, 'uniqueness_locks', uniquenessLockId('barcode', r.barcode.trim())),
            }))
            .map(async (x) => ({ row: x.row, ref: x.ref, snap: await tx.get(x.ref) }))
        );
        for (const bl of barcodeLocks) {
          if (bl.snap.exists()) {
            throw new Error(
              `Row ${bl.row.row_index}: Barcode ${bl.row.barcode} already exists in catalog.`
            );
          }
        }

        const uniqueCatNames = Array.from(
          new Set(chunk.filter((r) => r.match_status === 'new_item').map((r) => r.mapped_category.trim()))
        );
        const catSnaps = await Promise.all(
          uniqueCatNames.map((name) => tx.get(doc(db, 'item_categories', deterministicDocId('cat', name.toLowerCase()))))
        );
        const existingCatIds = new Set<string>();
        catSnaps.forEach((s) => {
          if (s.exists()) existingCatIds.add(s.id);
        });

        const matchedIds = Array.from(
          new Set(chunk.filter((r) => r.match_status === 'matched_existing' && r.matched_item_id).map((r) => r.matched_item_id!))
        );
        const matchedItemSnaps = await Promise.all(matchedIds.map((id) => tx.get(doc(db, 'items', id))));
        const itemMap = new Map<string, Item>();
        for (const s of matchedItemSnaps) {
          if (s.exists()) itemMap.set(s.id, s.data() as Item);
        }

        const matchedBalSnaps = await Promise.all(
          matchedIds.map((id) => tx.get(doc(db, 'inventory_balances', balanceDocId(batch.warehouse_id, id))))
        );
        const balState = new Map<string, { exists: boolean; avail: number; res: number }>();
        matchedIds.forEach((id, idx) => {
          const s = matchedBalSnaps[idx];
          balState.set(
            id,
            s.exists()
              ? {
                  exists: true,
                  avail: Number((s.data() as { available_quantity: number }).available_quantity || 0),
                  res: Number((s.data() as { reserved_quantity: number }).reserved_quantity || 0),
                }
              : { exists: false, avail: 0, res: 0 }
          );
        });

        const matchedBatchRefs = new Map<string, DocumentReference>();
        for (const r of chunk) {
          if (r.match_status === 'matched_existing' && r.matched_item_id && r.quantity > 0) {
            const bId = batchDocId({
              warehouseId: batch.warehouse_id,
              itemId: r.matched_item_id,
              storageLocationId: null,
              batchNumber: r.batch_number,
              serialNumber: '',
            });
            matchedBatchRefs.set(bId, doc(db, 'inventory_batches', bId));
          }
        }
        const matchedBatchKeys = Array.from(matchedBatchRefs.keys());
        const matchedBatSnaps = await Promise.all(
          matchedBatchKeys.map((bId) => tx.get(matchedBatchRefs.get(bId)!))
        );
        const batState = new Map<string, { exists: boolean; avail: number; expiry_date: string | null }>();
        matchedBatchKeys.forEach((bId, idx) => {
          const s = matchedBatSnaps[idx];
          batState.set(
            bId,
            s.exists()
              ? {
                  exists: true,
                  avail: Number((s.data() as { available_quantity: number }).available_quantity || 0),
                  expiry_date: (s.data() as { expiry_date?: string | null }).expiry_date ?? null,
                }
              : { exists: false, avail: 0, expiry_date: null }
          );
        });

        let movSeq = 0;
        if (movCounter) {
          movCounter.writeUpdate();
          movSeq = movCounter.startSeq;
        }

        // Write new categories first (deduped)
        for (const name of uniqueCatNames) {
          const catId = deterministicDocId('cat', name.toLowerCase());
          if (!existingCatIds.has(catId)) {
            tx.set(doc(db, 'item_categories', catId), {
              id: catId,
              name,
              name_ar: name,
              name_en: name,
              is_system: false,
              created_by: actor.id,
              created_at: serverTimestamp(),
            });
            existingCatIds.add(catId);
          }
        }

        for (const r of chunk) {
          let targetItemId = r.matched_item_id || '';
          let targetUom = r.unit_of_measure.trim();

          if (r.match_status === 'new_item') {
            const code = r.item_code.trim();
            const bar = r.barcode.trim();
            targetItemId = newRandomDocId('itm');
            const nameAr = r.name_ar.trim() || r.name_en.trim();
            const nameEn = r.name_en.trim() || r.name_ar.trim();
            const hasBatch = Boolean(r.batch_number.trim());
            const hasExpiry = Boolean(r.expiry_date);

            tx.set(doc(db, 'items', targetItemId), {
              id: targetItemId,
              item_code: code,
              barcode: bar,
              name_ar: nameAr,
              name_en: nameEn,
              main_category: r.mapped_category.trim(),
              subcategory: r.subcategory.trim(),
              description: '',
              unit_of_measure: targetUom,
              manufacturer: '',
              model_number: '',
              min_stock_level: 0,
              max_stock_level: 0,
              reorder_level: 0,
              is_batch_tracked: hasBatch,
              is_expiry_tracked: hasExpiry,
              is_serialized: false,
              storage_requirements: '',
              status: 'active',
              created_by: actor.id,
              created_at: serverTimestamp(),
              updated_at: serverTimestamp(),
            });

            tx.set(doc(db, 'uniqueness_locks', uniquenessLockId('item_code', code)), {
              kind: 'item_code',
              target_id: targetItemId,
              created_at: serverTimestamp(),
            });
            if (bar) {
              tx.set(doc(db, 'uniqueness_locks', uniquenessLockId('barcode', bar)), {
                kind: 'barcode',
                target_id: targetItemId,
                created_at: serverTimestamp(),
              });
            }

            const unitId = deterministicDocId('unit', targetItemId, targetUom.toLowerCase());
            tx.set(doc(db, 'item_units', unitId), {
              id: unitId,
              item_id: targetItemId,
              unit_name: targetUom,
              conversion_factor: 1,
              barcode: bar,
              is_default: true,
              created_at: serverTimestamp(),
            });
            balState.set(targetItemId, { exists: false, avail: 0, res: 0 });
            newItemsCount++;
          } else {
            const matched = itemMap.get(targetItemId);
            if (!matched) {
              throw new Error(`Row ${r.row_index}: Matched item no longer exists`);
            }
            targetUom = targetUom || matched.unit_of_measure;
            linkedItemsCount++;
          }

          let movId: string | null = null;
          let movNum = '';

          if (r.quantity > 0) {
            const qty = roundQty(r.quantity);
            if (batch.import_mode === 'receiving' && receiptId) {
              const rLineId = newRandomDocId('rcpl');
              tx.set(doc(db, 'stock_receipt_items', rLineId), {
                id: rLineId,
                receipt_id: receiptId,
                item_id: targetItemId,
                quantity: qty,
                unit: targetUom,
                conversion_factor: 1,
                batch_number: r.batch_number.trim(),
                production_date: null,
                expiry_date: r.expiry_date || null,
                serial_number: '',
                storage_location_id: null,
                accepted_quantity: qty,
                rejected_quantity: 0,
                rejection_reason: '',
                created_at: serverTimestamp(),
              });
            }

            const bId = batchDocId({
              warehouseId: batch.warehouse_id,
              itemId: targetItemId,
              storageLocationId: null,
              batchNumber: r.batch_number,
              serialNumber: '',
            });
            const bState = batState.get(bId) || { exists: false, avail: 0, expiry_date: null };
            bState.avail = roundQty(bState.avail + qty);
            if (bState.exists) {
              tx.update(doc(db, 'inventory_batches', bId), {
                available_quantity: bState.avail,
                expiry_date: r.expiry_date ?? bState.expiry_date,
                last_movement_at: serverTimestamp(),
              });
            } else {
              tx.set(doc(db, 'inventory_batches', bId), {
                id: bId,
                warehouse_id: batch.warehouse_id,
                item_id: targetItemId,
                storage_location_id: null,
                batch_number: r.batch_number.trim(),
                production_date: null,
                expiry_date: r.expiry_date || null,
                serial_number: '',
                available_quantity: qty,
                reserved_quantity: 0,
                quarantined_quantity: 0,
                last_movement_at: serverTimestamp(),
                created_at: serverTimestamp(),
              });
              bState.exists = true;
            }
            batState.set(bId, bState);

            const bal = balState.get(targetItemId) || { exists: false, avail: 0, res: 0 };
            const physBefore = roundQty(bal.avail + bal.res);
            bal.avail = roundQty(bal.avail + qty);
            const physAfter = roundQty(bal.avail + bal.res);
            const balId = balanceDocId(batch.warehouse_id, targetItemId);
            if (bal.exists) {
              tx.update(doc(db, 'inventory_balances', balId), {
                available_quantity: bal.avail,
                total_quantity: physAfter,
                updated_at: serverTimestamp(),
              });
            } else {
              tx.set(doc(db, 'inventory_balances', balId), {
                id: balId,
                warehouse_id: batch.warehouse_id,
                item_id: targetItemId,
                available_quantity: bal.avail,
                reserved_quantity: bal.res,
                total_quantity: physAfter,
                updated_at: serverTimestamp(),
              });
              bal.exists = true;
            }
            balState.set(targetItemId, bal);

            movNum = formatCounterNumber('MOV', movSeq++, 6);
            const mov = buildStockMovementPayload({
              movementNumber: movNum,
              warehouseId: batch.warehouse_id,
              itemId: targetItemId,
              batchId: bId,
              storageLocationId: null,
              movementType: batch.import_mode,
              quantityChange: qty,
              balanceBefore: physBefore,
              balanceAfter: physAfter,
              unit: targetUom,
              batchNumber: r.batch_number.trim(),
              expiryDate: r.expiry_date || null,
              referenceType: batch.import_mode === 'receiving' ? 'stock_receipt' : 'pdf_import',
              referenceId: batch.import_mode === 'receiving' ? receiptId : batchId,
              referenceNumber: batch.import_mode === 'receiving' ? receiptNum : batch.import_number,
              idempotencyKey: `PDF-${batch.import_mode.toUpperCase()}-${batchId}-ROW-${r.row_index}`,
              notes: `PDF Import ${batch.import_number} (Page ${r.pdf_page}): ${batch.file_name}`,
              actorId: actor.id,
            });
            movId = mov.id;
            tx.set(doc(db, 'stock_movements', mov.id), mov.data);
            totalQuantity = roundQty(totalQuantity + qty);
          }

          tx.update(doc(db, 'pdf_import_rows', r.id), {
            matched_item_id: targetItemId,
            row_status: r.match_status === 'matched_existing' ? 'linked_and_stocked' : 'created_and_stocked',
            error_message: '',
            movement_id: movId,
            movement_number: movNum,
          });
          importedCount++;
        }
      });
    }

    // Finalize batch status & audit log
    await runTransaction(db, async (tx) => {
      tx.update(doc(db, 'pdf_import_batches', batchId), {
        new_items_count: newItemsCount,
        existing_matched_count: linkedItemsCount,
        excluded_count: excludedCount,
        imported_count: importedCount,
        failed_count: 0,
        total_quantity: totalQuantity,
        linked_receipt_id: receiptId,
        linked_receipt_number: receiptNum,
        status: 'completed',
        imported_by_name: actorName,
        posted_at: new Date().toISOString(),
      });

      const aud = buildAuditLogPayload(actor, {
        action: 'COMMIT_PDF_IMPORT',
        documentType: 'pdf_import_batch',
        documentId: batchId,
        documentNumber: batch.import_number,
        newValues: {
          file_name: batch.file_name,
          import_mode: batch.import_mode,
          new_items: newItemsCount,
          linked_items: linkedItemsCount,
          excluded: excludedCount,
          total_quantity: totalQuantity,
          linked_receipt_number: receiptNum,
        },
        details: `PDF inventory import committed (${batch.import_mode}) from ${batch.file_name}`,
      });
      tx.set(doc(db, 'audit_logs', aud.id), aud.data);
    });

    const refreshedRowsSnap = await getDocs(
      query(collection(db, 'pdf_import_rows'), where('batch_id', '==', batchId), limit(1000))
    );
    const savedRows = refreshedRowsSnap.docs
      .map((d) => ({ ...(d.data() as PdfImportRowRecord), id: d.id }))
      .sort((a, b) => Number(a.row_index) - Number(b.row_index));

    return {
      import_number: batch.import_number,
      linked_receipt_id: receiptId,
      linked_receipt_number: receiptNum,
      rows: savedRows,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `pdf_import_batches/${batchId}`);
  }
}
