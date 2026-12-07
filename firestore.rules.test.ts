import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

const rulesText = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
  entities: Record<string, unknown>;
  firestore: Record<string, { schema: string; description: string }>;
};

test('firestore.rules enforces global default-deny safety net', () => {
  assert.match(rulesText, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
});

test('firestore.rules covers every collection path defined in firebase-blueprint.json', () => {
  const paths = Object.keys(blueprint.firestore);
  assert.ok(paths.length >= 30, 'Expected full ERP blueprint collections');

  for (const collectionPath of paths) {
    if (collectionPath.includes('/chunks/')) {
      assert.match(rulesText, /match \/chunks\/\{chunkId\}/);
      continue;
    }
    const [topLevel] = collectionPath.replace(/^\/+/, '').split('/');
    const escapedTop = topLevel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`match \\/${escapedTop}\\/\\{`);
    assert.match(rulesText, pattern, `Missing match rule block for ${collectionPath}`);
  }
});

test('Dirty Dozen security invariants are explicitly enforced in firestore.rules', () => {
  // 1 & 2. Authenticated active user, Custom Claim superAdmin, and protected primary owner email
  assert.match(rulesText, /function isActiveUser\(\)[\s\S]*isSignedIn\(\) && hasProfile\(\) && currentProfile\(\)\.is_active == true/);
  assert.match(rulesText, /function hasSuperAdminClaim\(\)[\s\S]*request\.auth\.token\.superAdmin == true/);
  assert.match(rulesText, /function isPrimaryOwnerEmail\(\)[\s\S]*amgadshazly1@gmail\.com/);

  // 3. Privilege escalation prevention on user_profiles (only super_admin updates role/is_active; primary owner locked)
  assert.match(rulesText, /match \/user_profiles\/\{userId\}[\s\S]*allow update:[\s\S]*isSuperAdmin\(\)/);
  assert.match(rulesText, /existing\(\)\.email\.lower\(\) != 'amgadshazly1@gmail\.com'/);

  // 4. Schema keys().hasAll(...) and keys().hasOnly(...) on all entities (blocking ghost fields)
  assert.ok((rulesText.match(/\.keys\(\)\.hasOnly\(/g) || []).length >= 25);

  // 5. Anti-self-approval on stock_receipts, inventory_counts, and stock_adjustments
  assert.match(rulesText, /existing\(\)\.created_by != request\.auth\.uid[\s\S]*existing\(\)\.received_by != request\.auth\.uid/);
  assert.match(rulesText, /existing\(\)\.created_by != request\.auth\.uid[\s\S]*existing\(\)\.counted_by != request\.auth\.uid/);
  assert.match(rulesText, /match \/stock_adjustments\/\{adjustmentId\}[\s\S]*existing\(\)\.created_by != request\.auth\.uid/);

  // 6. Immutable posted stock_issues and stock_issue_items
  assert.match(rulesText, /match \/stock_issues\/\{issueId\}[\s\S]*existing\(\)\.status == 'draft'/);
  assert.match(rulesText, /match \/stock_issue_items\/\{lineId\}[\s\S]*allow update: if false;/);

  // 7. Append-only audit & stock ledgers (no update/delete)
  for (const ledger of ['stock_movements', 'asset_movements', 'approval_history', 'audit_logs']) {
    const blockRegex = new RegExp(
      `match \\/${ledger}\\/\\{[a-zA-Z]+\\}[\\s\\S]*?allow update: if false;[\\s\\S]*?allow delete: if false;`
    );
    assert.match(rulesText, blockRegex, `Expected immutable update/delete=false on ${ledger}`);
  }

  // 8. Negative stock & non-zero quantity constraints
  assert.match(rulesText, /data\.available_quantity is number && data\.available_quantity >= 0/);
  assert.match(rulesText, /data\.quarantined_quantity is number && data\.quarantined_quantity >= 0/);
  assert.match(rulesText, /data\.quantity_change is number && data\.quantity_change != 0/);

  // 9. Document ID validation regex + max length
  assert.match(rulesText, /id\.size\(\) <= 128 && id\.matches\('\^\[a-zA-Z0-9_\\\\-\]\+\$'\)/);

  // 10. PII isolation on user_profiles list (department_user cannot blanket-list)
  assert.match(
    rulesText,
    /match \/user_profiles\/\{userId\}[\s\S]*allow list: if isSignedIn\(\) && \(isPrivilegedUserReader\(\) \|\| resource\.data\.id == request\.auth\.uid\);/
  );

  // 11. Server timestamp enforcement
  assert.ok((rulesText.match(/== request\.time/g) || []).length >= 30);

  // 12. Relational parent guards on child line items
  assert.match(rulesText, /getAfter\(\/databases\/\$\(database\)\/documents\/stock_issues\/\$\(incoming\(\)\.issue_id\)\)/);
  assert.match(rulesText, /getAfter\(\/databases\/\$\(database\)\/documents\/stock_receipts\/\$\(incoming\(\)\.receipt_id\)\)/);
});

test('no insecure permissive allow patterns exist anywhere in firestore.rules', () => {
  assert.equal(/allow\s+read,\s*write\s*:\s*if\s+true\s*;/.test(rulesText), false);
  assert.equal(/allow\s+(read|write|get|list|create|update|delete)\s*:\s*if\s+request\.auth\s*!=\s*null\s*;/.test(rulesText), false);
});

test('operational ERP collection list rules do not reject unbounded/ordered client queries with resource.data checks', () => {
  const operationalCollections = [
    'hospital_settings',
    'warehouses',
    'storage_locations',
    'departments',
    'suppliers',
    'item_categories',
    'items',
    'item_units',
    'inventory_balances',
    'inventory_batches',
    'stock_movements',
    'stock_receipts',
    'stock_receipt_items',
    'issue_requests',
    'issue_request_items',
    'stock_reservations',
    'stock_issues',
    'stock_issue_items',
    'stock_returns',
    'stock_return_items',
    'inventory_counts',
    'inventory_count_items',
    'stock_adjustments',
    'assets',
    'asset_movements',
    'asset_maintenance',
    'approval_history',
    'audit_logs',
    'import_batches',
    'pdf_import_batches',
    'pdf_import_rows',
  ];

  for (const col of operationalCollections) {
    const blockMatch = rulesText.match(new RegExp(`match \\/${col}\\/\\{[a-zA-Z]+\\}\\s*\\{[\\s\\S]*?allow list:\\s*([^;]+);`));
    assert.ok(blockMatch, `Expected allow list rule for ${col}`);
    assert.equal(
      blockMatch[1].includes('resource.data'),
      false,
      `Operational collection ${col} allow list must not require un-queried resource.data predicates: ${blockMatch[1]}`
    );
  }

  assert.match(
    rulesText,
    /function isPrimaryOwnerEmail\(\)[\s\S]*request\.auth\.token\.email\.lower\(\) == 'amgadshazly1@gmail\.com'/
  );
  assert.equal(rulesText.includes('email_verified'), false);
});
