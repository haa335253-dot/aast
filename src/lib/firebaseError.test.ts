import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyFirebaseError,
  extractFirebaseErrorDetails,
  formatFirebaseError,
  validateFirebaseClientConfig,
} from './firebaseError';

test('extractFirebaseErrorDetails parses structured FirestoreErrorInfo JSON errors', () => {
  const structured = new Error(
    JSON.stringify({
      error: 'Missing or insufficient permissions.',
      operationType: 'create',
      path: 'stock_receipts/rc_1',
      authInfo: { userId: 'uid_1' },
    })
  );
  const details = extractFirebaseErrorDetails(structured);
  assert.equal(details.message, 'Missing or insufficient permissions.');
  assert.equal(details.path, 'stock_receipts/rc_1');
  assert.equal(details.operationType, 'create');
});

test('classifyFirebaseError distinguishes auth, permission, quota, network, and unknown errors', () => {
  assert.equal(classifyFirebaseError({ code: 'auth/invalid-credential', message: 'bad' }), 'auth');
  assert.equal(classifyFirebaseError({ code: 'permission-denied', message: 'denied' }), 'permission');
  assert.equal(classifyFirebaseError({ code: 'resource-exhausted', message: 'quota' }), 'quota');
  assert.equal(classifyFirebaseError({ code: 'unavailable', message: 'The client is offline' }), 'network');
  assert.equal(classifyFirebaseError(new Error('unexpected issue')), 'unknown');
});

test('formatFirebaseError translates business invariants and Firebase codes into Arabic & English', () => {
  const dupCode = formatFirebaseError(new Error('DUPLICATE_ITEM_CODE: Item ITM-1 already exists'), 'ar');
  assert.ok(dupCode.includes('كود الصنف مسجل بالفعل'));

  const dupBarcode = formatFirebaseError(new Error('DUPLICATE_BARCODE: 622123 exists'), 'en');
  assert.ok(dupBarcode.includes('barcode is already registered'));

  const selfApproval = formatFirebaseError(new Error('Self-approval forbidden on RC-2026-0001'), 'ar');
  assert.ok(selfApproval.includes('غير مسموح باعتماد'));

  const quotaErr = formatFirebaseError({ code: 'resource-exhausted', message: 'Quota exceeded' }, 'en');
  assert.ok(quotaErr.includes('resource-exhausted'));

  const opNotAllowedAr = formatFirebaseError(
    { code: 'auth/operation-not-allowed', message: 'Firebase: Error (auth/operation-not-allowed).' },
    'ar'
  );
  assert.ok(opNotAllowedAr.includes('Email/Password'));
  assert.equal(opNotAllowedAr.includes('Google'), false);

  const pwdDisabledEn = formatFirebaseError(
    new Error('PASSWORD_LOGIN_DISABLED'),
    'en'
  );
  assert.ok(pwdDisabledEn.includes('Email/Password sign-in is not enabled'));
  assert.equal(pwdDisabledEn.includes('Google'), false);
});

test('validateFirebaseClientConfig rejects missing required Firebase keys', () => {
  assert.equal(validateFirebaseClientConfig({ projectId: '', apiKey: 'k', authDomain: 'd', appId: 'a' }).valid, false);
  assert.equal(validateFirebaseClientConfig({ projectId: 'p', apiKey: '', authDomain: 'd', appId: 'a' }).valid, false);
  assert.equal(validateFirebaseClientConfig({ projectId: 'p', apiKey: 'k', authDomain: 'd', appId: 'a' }).valid, true);
});
