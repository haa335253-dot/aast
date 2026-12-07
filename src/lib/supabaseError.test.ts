import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifySupabaseError,
  extractSupabaseErrorDetails,
  formatSupabaseError,
  validateSupabaseClientConfig,
} from './supabaseError';

test('extractSupabaseErrorDetails reads plain PostgrestError objects (non-Error instances)', () => {
  const postgrestErr = {
    code: '42501',
    message: 'new row violates row-level security policy for table "issue_request_items"',
    details: 'Failing row contains (...)',
    hint: null,
  };
  const extracted = extractSupabaseErrorDetails(postgrestErr);
  assert.equal(extracted.code, '42501');
  assert.match(extracted.message, /row-level security/);
  assert.equal(extracted.details, 'Failing row contains (...)');
  assert.equal(extracted.hint, '');
});

test('formatSupabaseError exposes clear localized messages for RLS, duplicates, insufficient stock, and network failures', () => {
  const origConsoleError = console.error;
  console.error = () => undefined;
  try {
    const rlsMsg = formatSupabaseError(
      { code: '42501', message: 'new row violates row-level security policy', details: '' },
      'ar'
    );
    assert.match(rlsMsg, /الصلاحية|الأمان/);
    assert.match(rlsMsg, /row-level security/);

    const dupBarcode = formatSupabaseError(
      { code: '23505', message: 'duplicate key value violates unique constraint "uidx_items_barcode_nonempty"' },
      'en'
    );
    assert.match(dupBarcode, /barcode/i);

    const dupCode = formatSupabaseError(
      { message: 'DUPLICATE_ITEM_CODE: Item code already exists' },
      'ar'
    );
    assert.match(dupCode, /كود الصنف مسجل بالفعل/);

    const stockMsg = formatSupabaseError(
      { message: 'Insufficient unreserved available stock for item 0111: available 0, requested 5' },
      'ar'
    );
    assert.match(stockMsg, /الرصيد المتاح غير كافٍ/);
    assert.match(stockMsg, /0111/);

    const netMsg = formatSupabaseError(new TypeError('Failed to fetch'), 'en');
    assert.match(netMsg, /Unable to reach the database server/);
  } finally {
    console.error = origConsoleError;
  }
});

test('classifySupabaseError separates schema, network, auth, permission, and unknown errors', () => {
  assert.equal(
    classifySupabaseError({
      code: 'PGRST205',
      message: "Could not find the table 'public.user_profiles' in the schema cache",
    }),
    'schema'
  );
  assert.equal(classifySupabaseError({ code: '42P01', message: 'relation does not exist' }), 'schema');
  assert.equal(classifySupabaseError(new TypeError('Failed to fetch')), 'network');
  assert.equal(classifySupabaseError({ status: 503, message: 'Service Unavailable' }), 'network');
  assert.equal(classifySupabaseError({ message: 'Invalid login credentials', status: 400 }), 'auth');
  assert.equal(classifySupabaseError({ code: '42501', message: 'row-level security violation' }), 'permission');
  assert.equal(classifySupabaseError({ code: '23505', message: 'duplicate key value' }), 'unknown');
});

test('validateSupabaseClientConfig validates URL, anon key, placeholders, and blocks service_role keys', () => {
  const makeJwt = (role: string) => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ role, iss: 'supabase' })).toString('base64url');
    return `${header}.${payload}.sig`;
  };

  assert.equal(validateSupabaseClientConfig('', '').reason, 'missing_url');
  assert.equal(validateSupabaseClientConfig('not-a-url', 'abc').reason, 'invalid_url');
  assert.equal(validateSupabaseClientConfig('ftp://example.supabase.co', 'abc').reason, 'invalid_url');
  assert.equal(validateSupabaseClientConfig('https://proj.supabase.co', '').reason, 'missing_anon_key');
  assert.equal(
    validateSupabaseClientConfig('https://proj.supabase.co', 'MY_SUPABASE_ANON_KEY').reason,
    'placeholder'
  );
  assert.equal(
    validateSupabaseClientConfig('https://proj.supabase.co', makeJwt('service_role')).reason,
    'service_role_in_client'
  );
  assert.equal(
    validateSupabaseClientConfig('https://proj.supabase.co', 'sb_secret_abcdef').reason,
    'service_role_in_client'
  );
  assert.equal(
    validateSupabaseClientConfig('https://proj.supabase.co', makeJwt('anon')).valid,
    true
  );
});
