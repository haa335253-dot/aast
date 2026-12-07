import test from 'node:test';
import assert from 'node:assert/strict';
import {
  balanceDocId,
  batchDocId,
  formatCounterNumber,
  isValidFirestoreId,
  roundQty,
  uniquenessLockId,
} from './firestoreIds';

test('deterministic balance, batch, and uniqueness lock IDs satisfy Firestore ID constraints', () => {
  const bal1 = balanceDocId('wh_central', 'item_001');
  const bal2 = balanceDocId('wh_central', 'item_001');
  assert.equal(bal1, bal2);
  assert.equal(isValidFirestoreId(bal1), true);

  const bat1 = batchDocId({
    warehouseId: 'wh_central',
    itemId: 'item_001',
    storageLocationId: null,
    batchNumber: 'LOT-2026/A',
    serialNumber: '',
  });
  const bat2 = batchDocId({
    warehouseId: 'wh_central',
    itemId: 'item_001',
    storageLocationId: '',
    batchNumber: 'LOT-2026/A ',
    serialNumber: '',
  });
  assert.equal(bat1, bat2);
  assert.equal(isValidFirestoreId(bat1), true);

  const lk1 = uniquenessLockId('item_code', 'itm-100');
  const lk2 = uniquenessLockId('item_code', ' ITM-100 ');
  assert.equal(lk1, lk2);
  assert.equal(isValidFirestoreId(lk1), true);

  // Handles Arabic / special characters cleanly via deterministic hex digest
  const lkAr = uniquenessLockId('item_category', 'المستلزمات الطبية / جراحة');
  assert.equal(isValidFirestoreId(lkAr), true);
});

test('formatCounterNumber and roundQty produce clean consistent values', () => {
  assert.equal(formatCounterNumber('RCV', 7, 5, 2026), 'RCV-2026-00007');
  assert.equal(formatCounterNumber('MOV', 42, 6, 2026), 'MOV-2026-000042');
  assert.equal(roundQty(1.23456), 1.235);
});
