#!/usr/bin/env node
/**
 * Supabase -> Cloud Firestore Migration CLI for AAST Hospital Inventory ERP (AHIMS)
 *
 * Zero external dependencies (uses Node 20+ built-in fetch & crypto).
 * Reads target projectId & firestoreDatabaseId from firebase-applet-config.json.
 *
 * Usage examples:
 *   1) Dry-run from JSON export directory:
 *      node scripts/migrate-supabase-to-firestore.mjs --input-dir ./supabase-export --dry-run
 *
 *   2) Live migration directly from Supabase REST API using a Google Service Account JSON:
 *      node scripts/migrate-supabase-to-firestore.mjs \
 *        --supabase-url https://YOUR_REF.supabase.co \
 *        --supabase-key YOUR_SUPABASE_SERVICE_ROLE_KEY \
 *        --service-account ./service-account.json
 *
 *   3) Live migration from JSON export directory using an OAuth2 access token (`gcloud auth print-access-token`):
 *      FIREBASE_ACCESS_TOKEN="$(gcloud auth print-access-token)" \
 *      node scripts/migrate-supabase-to-firestore.mjs --input-dir ./supabase-export
 *
 * Optional:
 *   --uid-map ./uid-map.json   JSON object mapping legacy Supabase auth.users UUIDs -> Firebase Auth UIDs
 *   --project <id>             Override Firebase projectId
 *   --database <id>            Override Firestore databaseId
 *   --batch-size <n>           Writes per Firestore commit (default: 300, max: 450)
 *
 * Important Auth Notice:
 *   If existing Supabase users are imported into Firebase Auth via `firebase auth:import`,
 *   their UIDs are preserved and no --uid-map is needed. Otherwise, pass --uid-map to remap
 *   legacy user UUIDs to each user's Firebase Auth UID across user_profiles and actor fields.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const TABLES = [
  'warehouses',
  'storage_locations',
  'departments',
  'user_profiles',
  'suppliers',
  'item_categories',
  'items',
  'item_units',
  'inventory_batches',
  'inventory_balances',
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
  'hospital_settings',
];

const HOSPITAL_SETTINGS_DOC_ID = '00000000-0000-0000-0000-000000000001';

// ---------------------------------------------------------------------------
// Deterministic IDs matching src/lib/firestoreIds.ts exactly
// ---------------------------------------------------------------------------

function normalizeKeySegment(value) {
  return String(value ?? '').trim().toLowerCase();
}

function fnv1a32(str, seed = 0x811c9dc5) {
  let hash = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function fnvDoubleHex(input) {
  const h1 = fnv1a32(input, 0x811c9dc5).toString(16).padStart(8, '0');
  const h2 = fnv1a32(`s2:${input}`, 0x9e3779b9).toString(16).padStart(8, '0');
  const h3 = fnv1a32(`s3:${input}`, 0x85ebca6b).toString(16).padStart(8, '0');
  const h4 = fnv1a32(`s4:${input}`, 0xc2b2ae35).toString(16).padStart(8, '0');
  return `${h1}${h2}${h3}${h4}`;
}

function deterministicDocId(prefix, ...parts) {
  const cleanPrefix = String(prefix).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24) || 'doc';
  const joined = parts.map((p) => String(p ?? '').trim()).join('||');
  return `${cleanPrefix}_${fnvDoubleHex(joined)}`;
}

function balanceDocId(warehouseId, itemId) {
  return deterministicDocId('bal', warehouseId, itemId);
}

function batchDocId({ warehouseId, itemId, storageLocationId, batchNumber, serialNumber }) {
  return deterministicDocId(
    'bat',
    warehouseId,
    itemId,
    storageLocationId ?? '',
    String(batchNumber ?? '').trim(),
    String(serialNumber ?? '').trim()
  );
}

function uniquenessLockId(kind, rawValue) {
  return deterministicDocId(`lk_${kind}`, normalizeKeySegment(rawValue));
}

function sanitizeDocId(raw, fallbackPrefix = 'doc') {
  const clean = String(raw ?? '').trim();
  if (/^[a-zA-Z0-9_-]{1,128}$/.test(clean)) return clean;
  return deterministicDocId(fallbackPrefix, clean || Math.random().toString(36).slice(2));
}

function roundQty(value) {
  return Math.round((Number(value) || 0) * 1000) / 1000;
}

// ---------------------------------------------------------------------------
// Helpers for strings, timestamps, numbers, and UID remapping
// ---------------------------------------------------------------------------

function str(val, maxLen = 2000, fallback = '') {
  if (val === null || val === undefined) return fallback;
  const s = String(val);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function optStr(val, maxLen = 400) {
  if (val === null || val === undefined || val === '') return null;
  const s = String(val).trim();
  if (!s) return null;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function num(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function nonNegNum(val, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return roundQty(n);
}

function bool(val, fallback = false) {
  if (typeof val === 'boolean') return val;
  if (val === 'true' || val === 1) return true;
  if (val === 'false' || val === 0) return false;
  return fallback;
}

class TimestampMarker {
  constructor(iso) {
    this.iso = iso;
  }
}

function ts(val, fallbackIso = new Date().toISOString()) {
  if (val instanceof TimestampMarker) return val;
  if (val === null || val === undefined || val === '') {
    return new TimestampMarker(new Date(fallbackIso).toISOString());
  }
  const parsed = new Date(val);
  if (Number.isNaN(parsed.getTime())) {
    return new TimestampMarker(new Date(fallbackIso).toISOString());
  }
  return new TimestampMarker(parsed.toISOString());
}

function mapUid(rawUid, uidMap, fallback = null) {
  if (rawUid === null || rawUid === undefined || rawUid === '') return fallback;
  const s = String(rawUid).trim();
  if (!s) return fallback;
  const mapped = uidMap[s] || s;
  return sanitizeDocId(mapped, 'usr');
}

function mapOptUid(rawUid, uidMap) {
  if (rawUid === null || rawUid === undefined || rawUid === '') return null;
  return mapUid(rawUid, uidMap, null);
}

function normalizeAttachments(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw.slice(0, 25)) {
    if (item && typeof item === 'object') {
      const name = str(item.name || item.fileName || 'attachment', 300, 'attachment');
      const p = str(item.path || item.url || item.storage_path || '', 400, '');
      if (p) {
        out.push({
          ...item,
          name,
          path: p,
        });
      }
    }
  }
  return out;
}

function normalizeErrorsSummary(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 100).map((entry) => {
    if (entry && typeof entry === 'object' && typeof entry.message === 'string') {
      return entry;
    }
    if (typeof entry === 'string') {
      return { message: entry.slice(0, 500) };
    }
    return { message: JSON.stringify(entry ?? {}).slice(0, 500) };
  });
}

function normalizePartsUsed(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 50).map((entry) => {
    if (entry && typeof entry === 'object') {
      return {
        ...entry,
        item_name: str(entry.item_name || entry.name || 'Part', 200, 'Part'),
      };
    }
    return { item_name: str(entry || 'Part', 200, 'Part') };
  });
}

function extractMaxSeq(records, field) {
  let maxSeq = 0;
  for (const rec of records) {
    const val = String(rec?.[field] ?? '');
    const m = val.match(/(\d+)$/);
    if (m) {
      const parsed = Number.parseInt(m[1], 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) maxSeq = parsed;
    }
  }
  return maxSeq;
}

// ---------------------------------------------------------------------------
// Firestore REST Value Encoding
// ---------------------------------------------------------------------------

function toFirestoreValue(val) {
  if (val instanceof TimestampMarker) {
    return { timestampValue: val.iso };
  }
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { doubleValue: 0 };
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

// ---------------------------------------------------------------------------
// Argument Parsing & Source Loading
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq !== -1) {
      args[token.slice(2, eq)] = token.slice(eq + 1);
    } else {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    }
  }
  return args;
}

function printHelp() {
  console.log(`
AAST Hospital Inventory ERP — Supabase to Cloud Firestore Migration CLI

Options:
  --input-dir <dir>         Load JSON exports (<dir>/<table>.json) instead of fetching live Supabase
  --supabase-url <url>      Source Supabase URL (or env SOURCE_SUPABASE_URL)
  --supabase-key <key>      Source Supabase service_role key (or env SOURCE_SUPABASE_SERVICE_ROLE_KEY)
  --service-account <file>  Google Cloud Service Account JSON key path (or env GOOGLE_APPLICATION_CREDENTIALS)
  --firebase-token <token>  Google OAuth2 Bearer token (or env FIREBASE_ACCESS_TOKEN)
  --uid-map <file>          Optional JSON file mapping Supabase user UUIDs -> Firebase Auth UIDs
  --project <id>            Target Firebase projectId (defaults to firebase-applet-config.json)
  --database <id>           Target Firestore databaseId (defaults to firebase-applet-config.json)
  --batch-size <num>        Writes per Firestore commit batch (default: 300, max: 450)
  --dry-run                 Transform & validate all documents without writing to Firestore
  --help                    Show this help message
`);
}

async function fetchSupabaseTable(baseUrl, apiKey, table) {
  const rows = [];
  const pageSize = 1000;
  let offset = 0;

  while (true) {
    const url = `${baseUrl.replace(/\/+$/, '')}/rest/v1/${table}?select=*`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${apiKey}`,
        Range: `${offset}-${offset + pageSize - 1}`,
        Accept: 'application/json',
      },
    });

    if (res.status === 404 || res.status === 400) {
      const errText = await res.text();
      if (errText.includes('does not exist') || errText.includes('42P01')) {
        console.warn(`[warn] Table "${table}" does not exist in source Supabase — skipping (0 rows).`);
        return [];
      }
      throw new Error(`Supabase fetch failed for "${table}" (${res.status}): ${errText}`);
    }

    if (!res.ok && res.status !== 206) {
      throw new Error(`Supabase fetch failed for "${table}" (${res.status}): ${await res.text()}`);
    }

    const page = await res.json();
    if (!Array.isArray(page) || page.length === 0) break;
    rows.push(...page);
    if (page.length < pageSize) break;
    offset += pageSize;
  }

  return rows;
}

function readJsonDirTable(inputDir, table) {
  const candidates = [
    path.join(inputDir, `${table}.json`),
    path.join(inputDir, `${table}.ndjson`),
  ];
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return [];
    if (filePath.endsWith('.ndjson')) {
      return raw
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray(parsed.rows)) return parsed.rows;
    if (parsed && Array.isArray(parsed.data)) return parsed.data;
    return [parsed];
  }
  return [];
}

// ---------------------------------------------------------------------------
// Google Service Account OAuth2 Token Exchange (no firebase-admin needed)
// ---------------------------------------------------------------------------

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getAccessTokenFromServiceAccount(serviceAccountPath) {
  const sa = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );
  const unsigned = `${header}.${claimSet}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const signature = base64UrlEncode(signer.sign(sa.private_key));
  const assertion = `${unsigned}.${signature}`;

  const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';
  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!res.ok) {
    throw new Error(`Failed to exchange Google Service Account token (${res.status}): ${await res.text()}`);
  }
  const payload = await res.json();
  if (!payload.access_token) {
    throw new Error('OAuth2 token endpoint did not return access_token');
  }
  return payload.access_token;
}

// ---------------------------------------------------------------------------
// Dataset Transformation & Schema Normalization
// ---------------------------------------------------------------------------

function transformDataset(source, uidMap) {
  const writesByCollection = {};
  const addDoc = (col, id, data) => {
    if (!writesByCollection[col]) writesByCollection[col] = [];
    writesByCollection[col].push({ id, data });
  };

  const lockMap = new Map();
  const addLock = (kind, rawValue, targetId, createdAt) => {
    const trimmed = String(rawValue ?? '').trim();
    if (!trimmed) return;
    const lockId = uniquenessLockId(kind, trimmed);
    if (!lockMap.has(lockId)) {
      lockMap.set(lockId, {
        kind,
        target_id: targetId,
        created_at: ts(createdAt),
      });
    }
  };

  const warnings = [];
  const defaultActor = mapUid(source.user_profiles?.[0]?.id, uidMap, 'migrated_system');

  // 1. Warehouses
  const warehousesOut = [];
  for (const r of source.warehouses || []) {
    const id = sanitizeDocId(r.id, 'wh');
    const doc = {
      id,
      warehouse_code: str(r.warehouse_code || id, 64, id),
      name_ar: str(r.name_ar || r.name_en || id, 200, id),
      name_en: str(r.name_en || r.name_ar || id, 200, id),
      location_description: str(r.location_description ?? '', 400, ''),
      is_central: bool(r.is_central, false),
      status: r.status === 'inactive' ? 'inactive' : 'active',
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at || r.created_at),
    };
    warehousesOut.push(doc);
    addDoc('warehouses', id, doc);
    addLock('warehouse_code', doc.warehouse_code, id, r.created_at);
  }

  // 2. Storage locations
  for (const r of source.storage_locations || []) {
    const id = sanitizeDocId(r.id, 'loc');
    const warehouseId = sanitizeDocId(r.warehouse_id, 'wh');
    const doc = {
      id,
      warehouse_id: warehouseId,
      location_code: str(r.location_code || id, 64, id),
      zone: str(r.zone ?? '', 64, ''),
      rack: str(r.rack ?? '', 64, ''),
      shelf: str(r.shelf ?? '', 64, ''),
      bin: str(r.bin ?? '', 64, ''),
      storage_condition: str(r.storage_condition || 'ambient', 100, 'ambient'),
      description: str(r.description ?? '', 400, ''),
      status: r.status === 'inactive' ? 'inactive' : 'active',
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at || r.created_at),
    };
    addDoc('storage_locations', id, doc);
    addLock('storage_location', `${warehouseId}::${doc.location_code.toLowerCase()}`, id, r.created_at);
  }

  // 3. Departments
  for (const r of source.departments || []) {
    const id = sanitizeDocId(r.id, 'dept');
    const doc = {
      id,
      department_code: str(r.department_code || id, 64, id),
      name_ar: str(r.name_ar || r.name_en || id, 200, id),
      name_en: str(r.name_en || r.name_ar || id, 200, id),
      department_type: str(r.department_type || 'clinical', 64, 'clinical'),
      manager_name: str(r.manager_name ?? '', 200, ''),
      contact_info: str(r.contact_info ?? '', 300, ''),
      status: r.status === 'inactive' ? 'inactive' : 'active',
      created_by: mapOptUid(r.created_by, uidMap),
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at || r.created_at),
    };
    addDoc('departments', id, doc);
    addLock('department_code', doc.department_code, id, r.created_at);
  }

  // 4. User Profiles
  const validRoles = new Set(['super_admin', 'warehouse_manager', 'storekeeper', 'approver', 'department_user', 'auditor']);
  for (const r of source.user_profiles || []) {
    const id = mapUid(r.id, uidMap);
    if (!id) continue;
    const role = validRoles.has(r.role) ? r.role : 'department_user';
    const doc = {
      id,
      email: str(r.email || `${id}@hospital.local`, 200),
      full_name_ar: str(r.full_name_ar ?? '', 200, ''),
      full_name_en: str(r.full_name_en ?? '', 200, ''),
      role,
      department_id: r.department_id ? sanitizeDocId(r.department_id, 'dept') : null,
      phone: str(r.phone ?? '', 60, ''),
      is_active: bool(r.is_active, true),
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at || r.created_at),
    };
    addDoc('user_profiles', id, doc);
  }

  // 5. Suppliers
  for (const r of source.suppliers || []) {
    const id = sanitizeDocId(r.id, 'sup');
    const doc = {
      id,
      supplier_code: str(r.supplier_code || id, 64, id),
      name: str(r.name || id, 240, id),
      contact_person: str(r.contact_person ?? '', 200, ''),
      phone: str(r.phone ?? '', 60, ''),
      email: str(r.email ?? '', 200, ''),
      address: str(r.address ?? '', 400, ''),
      notes: str(r.notes ?? '', 1000, ''),
      status: r.status === 'inactive' ? 'inactive' : 'active',
      created_by: mapOptUid(r.created_by, uidMap),
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at || r.created_at),
    };
    addDoc('suppliers', id, doc);
    addLock('supplier_code', doc.supplier_code, id, r.created_at);
  }

  // 6. Item Categories
  for (const r of source.item_categories || []) {
    const catName = str(r.name || r.name_en || r.name_ar || 'Uncategorized', 160, 'Uncategorized');
    const id = r.id ? sanitizeDocId(r.id, 'cat') : deterministicDocId('cat', catName.toLowerCase());
    const doc = {
      id,
      name: catName,
      name_ar: str(r.name_ar ?? catName, 160, catName),
      name_en: str(r.name_en ?? catName, 160, catName),
      is_system: bool(r.is_system, false),
      created_by: mapOptUid(r.created_by, uidMap),
      created_at: ts(r.created_at),
    };
    addDoc('item_categories', id, doc);
  }

  // 7. Items
  for (const r of source.items || []) {
    const id = sanitizeDocId(r.id, 'itm');
    const doc = {
      id,
      item_code: str(r.item_code || id, 80, id),
      barcode: str(r.barcode ?? '', 120, ''),
      name_ar: str(r.name_ar ?? '', 240, ''),
      name_en: str(r.name_en ?? '', 240, ''),
      main_category: str(r.main_category || 'المستلزمات الطبية', 160, 'المستلزمات الطبية'),
      subcategory: str(r.subcategory ?? '', 160, ''),
      description: str(r.description ?? '', 1500, ''),
      unit_of_measure: str(r.unit_of_measure || 'قطعة', 64, 'قطعة'),
      manufacturer: str(r.manufacturer ?? '', 200, ''),
      model_number: str(r.model_number ?? '', 120, ''),
      min_stock_level: nonNegNum(r.min_stock_level, 0),
      max_stock_level: nonNegNum(r.max_stock_level, 0),
      reorder_level: nonNegNum(r.reorder_level, 0),
      is_batch_tracked: bool(r.is_batch_tracked, false),
      is_expiry_tracked: bool(r.is_expiry_tracked, false),
      is_serialized: bool(r.is_serialized, false),
      storage_requirements: str(r.storage_requirements ?? '', 400, ''),
      status: r.status === 'inactive' ? 'inactive' : 'active',
      created_by: mapOptUid(r.created_by, uidMap),
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at || r.created_at),
    };
    addDoc('items', id, doc);
    addLock('item_code', doc.item_code, id, r.created_at);
    if (doc.barcode) addLock('barcode', doc.barcode, id, r.created_at);
  }

  // 8. Item Units
  for (const r of source.item_units || []) {
    const id = sanitizeDocId(r.id, 'unit');
    const factor = num(r.conversion_factor, 1);
    const doc = {
      id,
      item_id: sanitizeDocId(r.item_id, 'itm'),
      unit_name: str(r.unit_name || 'قطعة', 64, 'قطعة'),
      conversion_factor: factor > 0 ? factor : 1,
      barcode: str(r.barcode ?? '', 120, ''),
      is_default: bool(r.is_default, false),
      created_at: ts(r.created_at),
    };
    addDoc('item_units', id, doc);
  }

  // 9. Inventory Batches (remap IDs to deterministic batchDocId & merge duplicates if any)
  const batchIdRemap = new Map();
  const mergedBatches = new Map();
  for (const r of source.inventory_batches || []) {
    const warehouseId = sanitizeDocId(r.warehouse_id, 'wh');
    const itemId = sanitizeDocId(r.item_id, 'itm');
    const storageLocationId = r.storage_location_id ? sanitizeDocId(r.storage_location_id, 'loc') : null;
    const batchNumber = str(r.batch_number ?? '', 120, '');
    const serialNumber = str(r.serial_number ?? '', 120, '');

    const deterministicBatchId = batchDocId({
      warehouseId,
      itemId,
      storageLocationId,
      batchNumber,
      serialNumber,
    });
    if (r.id) {
      batchIdRemap.set(String(r.id), deterministicBatchId);
    }

    const existing = mergedBatches.get(deterministicBatchId);
    if (existing) {
      existing.available_quantity = roundQty(existing.available_quantity + nonNegNum(r.available_quantity, 0));
      existing.reserved_quantity = roundQty(existing.reserved_quantity + nonNegNum(r.reserved_quantity, 0));
      existing.quarantined_quantity = roundQty(existing.quarantined_quantity + nonNegNum(r.quarantined_quantity, 0));
    } else {
      mergedBatches.set(deterministicBatchId, {
        id: deterministicBatchId,
        warehouse_id: warehouseId,
        item_id: itemId,
        storage_location_id: storageLocationId,
        batch_number: batchNumber,
        production_date: optStr(r.production_date, 32),
        expiry_date: optStr(r.expiry_date, 32),
        serial_number: serialNumber,
        available_quantity: nonNegNum(r.available_quantity, 0),
        reserved_quantity: nonNegNum(r.reserved_quantity, 0),
        quarantined_quantity: nonNegNum(r.quarantined_quantity, 0),
        last_movement_at: ts(r.last_movement_at || r.created_at),
        created_at: ts(r.created_at),
      });
    }
  }
  for (const [id, doc] of mergedBatches.entries()) {
    addDoc('inventory_batches', id, doc);
  }

  // 10. Inventory Balances (use deterministic balanceDocId & enforce total_quantity)
  const mergedBalances = new Map();
  for (const r of source.inventory_balances || []) {
    const warehouseId = sanitizeDocId(r.warehouse_id, 'wh');
    const itemId = sanitizeDocId(r.item_id, 'itm');
    const deterministicBalId = balanceDocId(warehouseId, itemId);
    const avail = nonNegNum(r.available_quantity, 0);
    const reserved = nonNegNum(r.reserved_quantity, 0);

    const existing = mergedBalances.get(deterministicBalId);
    if (existing) {
      existing.available_quantity = roundQty(existing.available_quantity + avail);
      existing.reserved_quantity = roundQty(existing.reserved_quantity + reserved);
      existing.total_quantity = roundQty(existing.available_quantity + existing.reserved_quantity);
    } else {
      mergedBalances.set(deterministicBalId, {
        id: deterministicBalId,
        warehouse_id: warehouseId,
        item_id: itemId,
        available_quantity: avail,
        reserved_quantity: reserved,
        total_quantity: roundQty(avail + reserved),
        updated_at: ts(r.updated_at),
      });
    }
  }
  for (const [id, doc] of mergedBalances.entries()) {
    addDoc('inventory_balances', id, doc);
  }

  // 11. Stock Movements
  const validMovementTypes = new Set([
    'receiving', 'opening_balance', 'reversal', 'adjustment_in', 'adjustment_out',
    'issue', 'direct_issue', 'return_in', 'count_adjustment_in', 'count_adjustment_out',
    'supplier_return', 'damage', 'expiry', 'transfer_in', 'transfer_out',
  ]);
  for (const r of source.stock_movements || []) {
    const qtyChange = num(r.quantity_change, 0);
    if (qtyChange === 0) {
      warnings.push(`Skipped stock_movements row ${r.id || r.movement_number}: quantity_change === 0 violates rule invariant.`);
      continue;
    }
    const id = sanitizeDocId(r.id, 'mov');
    const rawBatchId = r.batch_id ? (batchIdRemap.get(String(r.id ? r.batch_id : '')) || sanitizeDocId(r.batch_id, 'bat')) : null;
    const doc = {
      id,
      movement_number: str(r.movement_number || id, 64, id),
      warehouse_id: sanitizeDocId(r.warehouse_id, 'wh'),
      item_id: sanitizeDocId(r.item_id, 'itm'),
      batch_id: r.batch_id ? (batchIdRemap.get(String(r.batch_id)) || sanitizeDocId(r.batch_id, 'bat')) : rawBatchId,
      storage_location_id: r.storage_location_id ? sanitizeDocId(r.storage_location_id, 'loc') : null,
      department_id: r.department_id ? sanitizeDocId(r.department_id, 'dept') : null,
      movement_type: validMovementTypes.has(r.movement_type) ? r.movement_type : 'adjustment_in',
      quantity_change: roundQty(qtyChange),
      balance_before: nonNegNum(r.balance_before, 0),
      balance_after: nonNegNum(r.balance_after, 0),
      unit: str(r.unit || 'قطعة', 64, 'قطعة'),
      batch_number: str(r.batch_number ?? '', 120, ''),
      production_date: optStr(r.production_date, 32),
      expiry_date: optStr(r.expiry_date, 32),
      serial_number: str(r.serial_number ?? '', 120, ''),
      reference_type: str(r.reference_type || 'system', 64, 'system'),
      reference_id: r.reference_id ? sanitizeDocId(r.reference_id, 'ref') : null,
      reference_number: str(r.reference_number ?? '', 120, ''),
      idempotency_key: optStr(r.idempotency_key, 200),
      notes: str(r.notes ?? '', 1000, ''),
      performed_by: mapUid(r.performed_by, uidMap, defaultActor),
      created_at: ts(r.created_at),
    };
    addDoc('stock_movements', id, doc);
    if (doc.idempotency_key) addLock('idem', doc.idempotency_key, id, r.created_at);
  }

  // 12. Stock Receipts & Lines
  const receiptStatuses = new Set(['draft', 'pending_approval', 'approved', 'posted', 'rejected', 'cancelled']);
  for (const r of source.stock_receipts || []) {
    const id = sanitizeDocId(r.id, 'rcv');
    const createdBy = mapUid(r.created_by || r.received_by, uidMap, defaultActor);
    const receivedBy = mapUid(r.received_by || createdBy, uidMap, createdBy);
    const doc = {
      id,
      receipt_number: str(r.receipt_number || id, 64, id),
      receipt_date: str(r.receipt_date || new Date().toISOString().slice(0, 10), 32),
      supplier_id: r.supplier_id ? sanitizeDocId(r.supplier_id, 'sup') : null,
      source_label: optStr(r.source_label, 240),
      warehouse_id: sanitizeDocId(r.warehouse_id, 'wh'),
      reference_number: optStr(r.reference_number, 120),
      received_by: receivedBy,
      approved_by: mapOptUid(r.approved_by, uidMap),
      posted_by: mapOptUid(r.posted_by, uidMap),
      approved_at: optStr(r.approved_at, 64),
      posted_at: optStr(r.posted_at, 64),
      notes: optStr(r.notes, 2000),
      rejection_reason: optStr(r.rejection_reason, 1000),
      attachments: normalizeAttachments(r.attachments),
      status: receiptStatuses.has(r.status) ? r.status : 'posted',
      created_by: createdBy,
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at || r.created_at),
    };
    addDoc('stock_receipts', id, doc);
  }

  for (const r of source.stock_receipt_items || []) {
    const id = sanitizeDocId(r.id, 'rcvi');
    const qty = num(r.quantity, 0);
    const doc = {
      id,
      receipt_id: sanitizeDocId(r.receipt_id, 'rcv'),
      item_id: sanitizeDocId(r.item_id, 'itm'),
      quantity: qty > 0 ? roundQty(qty) : 1,
      unit: str(r.unit || 'قطعة', 64, 'قطعة'),
      conversion_factor: num(r.conversion_factor, 1) > 0 ? num(r.conversion_factor, 1) : 1,
      batch_number: str(r.batch_number ?? '', 120, ''),
      production_date: optStr(r.production_date, 32),
      expiry_date: optStr(r.expiry_date, 32),
      serial_number: str(r.serial_number ?? '', 120, ''),
      storage_location_id: r.storage_location_id ? sanitizeDocId(r.storage_location_id, 'loc') : null,
      accepted_quantity: nonNegNum(r.accepted_quantity ?? qty, 0),
      rejected_quantity: nonNegNum(r.rejected_quantity ?? 0, 0),
      rejection_reason: str(r.rejection_reason ?? '', 500, ''),
      created_at: ts(r.created_at),
    };
    addDoc('stock_receipt_items', id, doc);
  }

  // 13. Issue Requests, Lines & Reservations
  const reqStatuses = new Set(['draft', 'open', 'pending_approval', 'approved', 'partially_issued', 'fully_issued', 'rejected', 'cancelled']);
  for (const r of source.issue_requests || []) {
    const id = sanitizeDocId(r.id, 'req');
    const createdBy = mapUid(r.created_by || r.requested_by, uidMap, defaultActor);
    const requestedBy = mapUid(r.requested_by || createdBy, uidMap, createdBy);
    const doc = {
      id,
      request_number: str(r.request_number || id, 64, id),
      request_date: str(r.request_date || new Date().toISOString().slice(0, 10), 32),
      department_id: sanitizeDocId(r.department_id, 'dept'),
      warehouse_id: sanitizeDocId(r.warehouse_id, 'wh'),
      requested_by: requestedBy,
      reviewed_by: mapOptUid(r.reviewed_by, uidMap),
      reviewed_at: optStr(r.reviewed_at, 64),
      approved_by: mapOptUid(r.approved_by, uidMap),
      approved_at: optStr(r.approved_at, 64),
      reason: str(r.reason ?? '', 1000, ''),
      notes: str(r.notes ?? '', 2000, ''),
      rejection_reason: str(r.rejection_reason ?? '', 1000, ''),
      attachments: normalizeAttachments(r.attachments),
      status: reqStatuses.has(r.status) ? r.status : 'open',
      created_by: createdBy,
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at || r.created_at),
    };
    addDoc('issue_requests', id, doc);
  }

  for (const r of source.issue_request_items || []) {
    const id = sanitizeDocId(r.id, 'reqi');
    const reqQty = num(r.requested_quantity, 0);
    const doc = {
      id,
      request_id: sanitizeDocId(r.request_id, 'req'),
      item_id: sanitizeDocId(r.item_id, 'itm'),
      unit: str(r.unit || 'قطعة', 64, 'قطعة'),
      conversion_factor: num(r.conversion_factor, 1) > 0 ? num(r.conversion_factor, 1) : 1,
      requested_quantity: reqQty > 0 ? roundQty(reqQty) : 1,
      approved_quantity: nonNegNum(r.approved_quantity ?? reqQty, 0),
      issued_quantity: nonNegNum(r.issued_quantity ?? 0, 0),
      notes: str(r.notes ?? '', 500, ''),
      created_at: ts(r.created_at),
    };
    addDoc('issue_request_items', id, doc);
  }

  const resStatuses = new Set(['active', 'partially_fulfilled', 'fulfilled', 'released']);
  for (const r of source.stock_reservations || []) {
    const id = sanitizeDocId(r.id, 'res');
    const doc = {
      id,
      request_id: sanitizeDocId(r.request_id, 'req'),
      request_item_id: sanitizeDocId(r.request_item_id, 'reqi'),
      warehouse_id: sanitizeDocId(r.warehouse_id, 'wh'),
      item_id: sanitizeDocId(r.item_id, 'itm'),
      batch_id: batchIdRemap.get(String(r.batch_id)) || sanitizeDocId(r.batch_id, 'bat'),
      reserved_quantity: nonNegNum(r.reserved_quantity, 0),
      issued_quantity: nonNegNum(r.issued_quantity, 0),
      released_quantity: nonNegNum(r.released_quantity, 0),
      status: resStatuses.has(r.status) ? r.status : 'active',
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at || r.created_at),
    };
    addDoc('stock_reservations', id, doc);
  }

  // 14. Stock Issues & Lines
  const issueStatuses = new Set(['draft', 'posted', 'partially_issued', 'cancelled']);
  for (const r of source.stock_issues || []) {
    const id = sanitizeDocId(r.id, 'iss');
    const createdBy = mapUid(r.created_by || r.issued_by, uidMap, defaultActor);
    const issuedBy = mapUid(r.issued_by || createdBy, uidMap, createdBy);
    const doc = {
      id,
      issue_number: str(r.issue_number || id, 64, id),
      issue_type: r.issue_type === 'request_based' ? 'request_based' : 'direct',
      issue_date: str(r.issue_date || new Date().toISOString().slice(0, 10), 32),
      warehouse_id: sanitizeDocId(r.warehouse_id, 'wh'),
      department_id: sanitizeDocId(r.department_id, 'dept'),
      issue_request_id: r.issue_request_id ? sanitizeDocId(r.issue_request_id, 'req') : null,
      requested_by: mapOptUid(r.requested_by, uidMap),
      issued_by: issuedBy,
      approved_by: mapOptUid(r.approved_by, uidMap),
      delivered_by_name: str(r.delivered_by_name ?? '', 200, ''),
      recipient_name: str(r.recipient_name ?? '', 200, ''),
      recipient_employee_id: optStr(r.recipient_employee_id, 80),
      recipient_signature: str(r.recipient_signature ?? '', 250000, ''),
      reference_number: str(r.reference_number ?? '', 120, ''),
      purpose: optStr(r.purpose, 1000),
      notes: str(r.notes ?? '', 2000, ''),
      status: issueStatuses.has(r.status) ? r.status : 'posted',
      posted_by: mapOptUid(r.posted_by, uidMap),
      posted_at: optStr(r.posted_at, 64),
      created_by: createdBy,
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at || r.created_at),
    };
    addDoc('stock_issues', id, doc);
  }

  for (const r of source.stock_issue_items || []) {
    const id = sanitizeDocId(r.id, 'issi');
    const issuedQty = num(r.issued_quantity, 0);
    const doc = {
      id,
      issue_id: sanitizeDocId(r.issue_id, 'iss'),
      request_item_id: r.request_item_id ? sanitizeDocId(r.request_item_id, 'reqi') : null,
      item_id: sanitizeDocId(r.item_id, 'itm'),
      batch_id: r.batch_id ? (batchIdRemap.get(String(r.batch_id)) || sanitizeDocId(r.batch_id, 'bat')) : null,
      storage_location_id: r.storage_location_id ? sanitizeDocId(r.storage_location_id, 'loc') : null,
      unit: str(r.unit || 'قطعة', 64, 'قطعة'),
      conversion_factor: num(r.conversion_factor, 1) > 0 ? num(r.conversion_factor, 1) : 1,
      requested_quantity: nonNegNum(r.requested_quantity ?? issuedQty, 0),
      approved_quantity: nonNegNum(r.approved_quantity ?? issuedQty, 0),
      issued_quantity: issuedQty > 0 ? roundQty(issuedQty) : 1,
      batch_number: str(r.batch_number ?? '', 120, ''),
      expiry_date: optStr(r.expiry_date, 32),
      created_at: ts(r.created_at),
    };
    addDoc('stock_issue_items', id, doc);
  }

  // 15. Stock Returns & Lines
  const returnStatuses = new Set(['pending_inspection', 'accepted', 'quarantined', 'rejected', 'scrapped']);
  for (const r of source.stock_returns || []) {
    const id = sanitizeDocId(r.id, 'ret');
    const createdBy = mapUid(r.created_by || r.received_by, uidMap, defaultActor);
    const receivedBy = mapUid(r.received_by || createdBy, uidMap, createdBy);
    const doc = {
      id,
      return_number: str(r.return_number || id, 64, id),
      return_date: str(r.return_date || new Date().toISOString().slice(0, 10), 32),
      warehouse_id: sanitizeDocId(r.warehouse_id, 'wh'),
      department_id: sanitizeDocId(r.department_id, 'dept'),
      original_issue_id: r.original_issue_id ? sanitizeDocId(r.original_issue_id, 'iss') : null,
      original_issue_number: optStr(r.original_issue_number, 64),
      returned_by_name: str(r.returned_by_name ?? '', 200, ''),
      received_by: receivedBy,
      inspected_by: mapOptUid(r.inspected_by, uidMap),
      inspected_at: optStr(r.inspected_at, 64),
      return_reason: str(r.return_reason ?? '', 1000, ''),
      rejection_reason: str(r.rejection_reason ?? '', 1000, ''),
      notes: str(r.notes ?? '', 2000, ''),
      status: returnStatuses.has(r.status) ? r.status : 'pending_inspection',
      created_by: createdBy,
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at || r.created_at),
    };
    addDoc('stock_returns', id, doc);
  }

  const returnConditions = new Set(['good', 'opened', 'damaged', 'expired', 'defective']);
  const returnInspections = new Set(['pending', 'accepted', 'quarantined', 'rejected', 'scrapped']);
  for (const r of source.stock_return_items || []) {
    const id = sanitizeDocId(r.id, 'reti');
    const qty = num(r.quantity, 0);
    const doc = {
      id,
      return_id: sanitizeDocId(r.return_id, 'ret'),
      item_id: sanitizeDocId(r.item_id, 'itm'),
      storage_location_id: r.storage_location_id ? sanitizeDocId(r.storage_location_id, 'loc') : null,
      unit: str(r.unit || 'قطعة', 64, 'قطعة'),
      conversion_factor: num(r.conversion_factor, 1) > 0 ? num(r.conversion_factor, 1) : 1,
      quantity: qty > 0 ? roundQty(qty) : 1,
      batch_number: str(r.batch_number ?? '', 120, ''),
      expiry_date: optStr(r.expiry_date, 32),
      condition: returnConditions.has(r.condition) ? r.condition : 'good',
      inspection_result: returnInspections.has(r.inspection_result) ? r.inspection_result : 'pending',
      rejection_reason: str(r.rejection_reason ?? '', 500, ''),
      created_at: ts(r.created_at),
    };
    addDoc('stock_return_items', id, doc);
  }

  // 16. Inventory Counts & Lines
  const countScopes = new Set(['all', 'category', 'specific_items', 'location']);
  const countStatuses = new Set(['draft', 'in_progress', 'pending_approval', 'approved', 'rejected']);
  for (const r of source.inventory_counts || []) {
    const id = sanitizeDocId(r.id, 'cnt');
    const createdBy = mapUid(r.created_by || r.counted_by, uidMap, defaultActor);
    const countedBy = mapUid(r.counted_by || createdBy, uidMap, createdBy);
    const doc = {
      id,
      count_number: str(r.count_number || id, 64, id),
      count_date: str(r.count_date || new Date().toISOString().slice(0, 10), 32),
      warehouse_id: sanitizeDocId(r.warehouse_id, 'wh'),
      scope: countScopes.has(r.scope) ? r.scope : 'all',
      scope_filter: r.scope_filter && typeof r.scope_filter === 'object' && !Array.isArray(r.scope_filter) ? r.scope_filter : {},
      is_blind: bool(r.is_blind, false),
      counted_by: countedBy,
      reviewed_by: mapOptUid(r.reviewed_by, uidMap),
      approved_by: mapOptUid(r.approved_by, uidMap),
      approved_at: optStr(r.approved_at, 64),
      rejection_reason: str(r.rejection_reason ?? '', 1000, ''),
      notes: str(r.notes ?? '', 2000, ''),
      status: countStatuses.has(r.status) ? r.status : 'draft',
      created_by: createdBy,
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at || r.created_at),
    };
    addDoc('inventory_counts', id, doc);
  }

  for (const r of source.inventory_count_items || []) {
    const id = sanitizeDocId(r.id, 'cnti');
    const doc = {
      id,
      count_id: sanitizeDocId(r.count_id, 'cnt'),
      item_id: sanitizeDocId(r.item_id, 'itm'),
      batch_id: r.batch_id ? (batchIdRemap.get(String(r.batch_id)) || sanitizeDocId(r.batch_id, 'bat')) : null,
      storage_location_id: r.storage_location_id ? sanitizeDocId(r.storage_location_id, 'loc') : null,
      batch_number: str(r.batch_number ?? '', 120, ''),
      expiry_date: optStr(r.expiry_date, 32),
      book_quantity: nonNegNum(r.book_quantity, 0),
      actual_quantity: r.actual_quantity === null || r.actual_quantity === undefined ? null : nonNegNum(r.actual_quantity, 0),
      variance_quantity: r.variance_quantity === null || r.variance_quantity === undefined ? null : roundQty(num(r.variance_quantity, 0)),
      notes: str(r.notes ?? '', 500, ''),
      created_at: ts(r.created_at),
    };
    addDoc('inventory_count_items', id, doc);
  }

  // 17. Stock Adjustments
  const adjTypes = new Set(['increase', 'decrease', 'damage', 'loss', 'error_correction', 'expiry', 'count_variance']);
  const adjStatuses = new Set(['draft', 'pending_approval', 'approved', 'posted', 'rejected']);
  for (const r of source.stock_adjustments || []) {
    const qtyChange = num(r.quantity_change, 0);
    if (qtyChange === 0) {
      warnings.push(`Skipped stock_adjustments row ${r.id || r.adjustment_number}: quantity_change === 0 violates rule invariant.`);
      continue;
    }
    const id = sanitizeDocId(r.id, 'adj');
    const doc = {
      id,
      adjustment_number: str(r.adjustment_number || id, 64, id),
      adjustment_date: str(r.adjustment_date || new Date().toISOString().slice(0, 10), 32),
      warehouse_id: sanitizeDocId(r.warehouse_id, 'wh'),
      item_id: sanitizeDocId(r.item_id, 'itm'),
      batch_id: r.batch_id ? (batchIdRemap.get(String(r.batch_id)) || sanitizeDocId(r.batch_id, 'bat')) : null,
      storage_location_id: r.storage_location_id ? sanitizeDocId(r.storage_location_id, 'loc') : null,
      batch_number: str(r.batch_number ?? '', 120, ''),
      expiry_date: optStr(r.expiry_date, 32),
      adjustment_type: adjTypes.has(r.adjustment_type) ? r.adjustment_type : 'error_correction',
      quantity_change: roundQty(qtyChange),
      reason: str(r.reason || 'Stock adjustment', 1000, 'Stock adjustment'),
      supporting_document: str(r.supporting_document ?? '', 240, ''),
      attachments: normalizeAttachments(r.attachments),
      inventory_count_id: r.inventory_count_id ? sanitizeDocId(r.inventory_count_id, 'cnt') : null,
      status: adjStatuses.has(r.status) ? r.status : 'posted',
      rejection_reason: str(r.rejection_reason ?? '', 1000, ''),
      created_by: mapUid(r.created_by, uidMap, defaultActor),
      approved_by: mapOptUid(r.approved_by, uidMap),
      approved_at: optStr(r.approved_at, 64),
      posted_at: optStr(r.posted_at, 64),
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at || r.created_at),
    };
    addDoc('stock_adjustments', id, doc);
  }

  // 18. Assets, Asset Movements, Asset Maintenance
  const assetConditions = new Set(['excellent', 'good', 'fair', 'poor', 'damaged']);
  const assetStatuses = new Set(['in_stock', 'assigned', 'in_use', 'under_maintenance', 'out_of_service', 'retired', 'disposed']);
  for (const r of source.assets || []) {
    const id = sanitizeDocId(r.id, 'ast');
    const doc = {
      id,
      asset_code: str(r.asset_code || id, 64, id),
      name_ar: str(r.name_ar || r.name_en || id, 240, id),
      name_en: str(r.name_en || r.name_ar || id, 240, id),
      category: str(r.category || 'الأجهزة الطبية', 160, 'الأجهزة الطبية'),
      manufacturer: str(r.manufacturer ?? '', 200, ''),
      model: str(r.model ?? '', 120, ''),
      serial_number: str(r.serial_number ?? '', 120, ''),
      barcode: str(r.barcode ?? '', 120, ''),
      purchase_receiving_ref: str(r.purchase_receiving_ref ?? '', 120, ''),
      receiving_date: optStr(r.receiving_date, 32),
      department_id: r.department_id ? sanitizeDocId(r.department_id, 'dept') : null,
      current_location: str(r.current_location ?? '', 240, ''),
      custodian_name: str(r.custodian_name ?? '', 200, ''),
      custodian_user_id: mapOptUid(r.custodian_user_id, uidMap),
      condition: assetConditions.has(r.condition) ? r.condition : 'good',
      status: assetStatuses.has(r.status) ? r.status : 'in_stock',
      warranty_expiry: optStr(r.warranty_expiry, 32),
      next_maintenance_date: optStr(r.next_maintenance_date, 32),
      attachments: normalizeAttachments(r.attachments),
      notes: str(r.notes ?? '', 2000, ''),
      created_by: mapOptUid(r.created_by, uidMap),
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at || r.created_at),
    };
    addDoc('assets', id, doc);
    addLock('asset_code', doc.asset_code, id, r.created_at);
    if (doc.serial_number) addLock('asset_serial', doc.serial_number, id, r.created_at);
    if (doc.barcode) addLock('asset_barcode', doc.barcode, id, r.created_at);
  }

  const assetMovTypes = new Set(['register', 'assign', 'transfer', 'custodian_change', 'return_to_stock', 'maintenance_out', 'maintenance_return', 'retire', 'dispose']);
  for (const r of source.asset_movements || []) {
    const id = sanitizeDocId(r.id, 'amv');
    const doc = {
      id,
      movement_number: str(r.movement_number || id, 64, id),
      asset_id: sanitizeDocId(r.asset_id, 'ast'),
      movement_type: assetMovTypes.has(r.movement_type) ? r.movement_type : 'register',
      from_department_id: r.from_department_id ? sanitizeDocId(r.from_department_id, 'dept') : null,
      to_department_id: r.to_department_id ? sanitizeDocId(r.to_department_id, 'dept') : null,
      from_custodian: str(r.from_custodian ?? '', 200, ''),
      to_custodian: str(r.to_custodian ?? '', 200, ''),
      from_location: str(r.from_location ?? '', 240, ''),
      to_location: str(r.to_location ?? '', 240, ''),
      condition_at_transfer: str(r.condition_at_transfer ?? '', 64, ''),
      notes: str(r.notes ?? '', 1000, ''),
      performed_by: mapUid(r.performed_by, uidMap, defaultActor),
      created_at: ts(r.created_at),
    };
    addDoc('asset_movements', id, doc);
  }

  const mntTypes = new Set(['preventive', 'corrective', 'emergency']);
  const mntStatuses = new Set(['open', 'in_progress', 'completed', 'cancelled']);
  for (const r of source.asset_maintenance || []) {
    const id = sanitizeDocId(r.id, 'mnt');
    const doc = {
      id,
      maintenance_number: str(r.maintenance_number || id, 64, id),
      asset_id: sanitizeDocId(r.asset_id, 'ast'),
      maintenance_type: mntTypes.has(r.maintenance_type) ? r.maintenance_type : 'corrective',
      request_date: str(r.request_date || new Date().toISOString().slice(0, 10), 32),
      reported_by: mapOptUid(r.reported_by, uidMap),
      reported_by_name: str(r.reported_by_name ?? '', 200, ''),
      problem_description: str(r.problem_description || 'Maintenance request', 2000, 'Maintenance request'),
      assigned_technician: str(r.assigned_technician ?? '', 200, ''),
      start_date: optStr(r.start_date, 32),
      completion_date: optStr(r.completion_date, 32),
      next_due_date: optStr(r.next_due_date, 32),
      maintenance_result: str(r.maintenance_result ?? '', 2000, ''),
      parts_used: normalizePartsUsed(r.parts_used),
      status: mntStatuses.has(r.status) ? r.status : 'open',
      notes: str(r.notes ?? '', 2000, ''),
      attachments: normalizeAttachments(r.attachments),
      created_by: mapOptUid(r.created_by, uidMap),
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at || r.created_at),
    };
    addDoc('asset_maintenance', id, doc);
  }

  // 19. Approval History & Audit Logs
  const decisions = new Set(['approved', 'rejected', 'cancelled']);
  for (const r of source.approval_history || []) {
    const id = sanitizeDocId(r.id, 'aph');
    const doc = {
      id,
      document_type: str(r.document_type || 'stock_adjustment', 64, 'stock_adjustment'),
      document_id: sanitizeDocId(r.document_id, 'doc'),
      document_number: str(r.document_number || id, 120, id),
      decision: decisions.has(r.decision) ? r.decision : 'approved',
      reason: str(r.reason ?? '', 1000, ''),
      decided_by: mapUid(r.decided_by, uidMap, defaultActor),
      decided_by_name: str(r.decided_by_name ?? '', 200, ''),
      decided_at: ts(r.decided_at),
    };
    addDoc('approval_history', id, doc);
  }

  for (const r of source.audit_logs || []) {
    const id = sanitizeDocId(r.id, 'aud');
    const doc = {
      id,
      user_id: mapUid(r.user_id, uidMap, defaultActor),
      user_email: str(r.user_email ?? '', 200, ''),
      user_name: str(r.user_name ?? '', 200, ''),
      action: str(r.action || 'event', 120, 'event'),
      document_type: str(r.document_type || 'system', 80, 'system'),
      document_id: r.document_id ? sanitizeDocId(r.document_id, 'doc') : null,
      document_number: str(r.document_number ?? '', 120, ''),
      old_values: r.old_values && typeof r.old_values === 'object' && !Array.isArray(r.old_values) ? r.old_values : null,
      new_values: r.new_values && typeof r.new_values === 'object' && !Array.isArray(r.new_values) ? r.new_values : null,
      details: str(r.details ?? '', 2000, ''),
      created_at: ts(r.created_at),
    };
    addDoc('audit_logs', id, doc);
  }

  // 20. Excel & PDF Import History
  const importTypes = new Set(['items', 'items_and_opening_balances', 'departments', 'suppliers']);
  const importStatuses = new Set(['completed', 'partial', 'failed']);
  for (const r of source.import_batches || []) {
    const id = sanitizeDocId(r.id, 'imp');
    const doc = {
      id,
      file_name: str(r.file_name || 'import.xlsx', 300, 'import.xlsx'),
      import_type: importTypes.has(r.import_type) ? r.import_type : 'items',
      total_rows: nonNegNum(r.total_rows, 0),
      inserted_items: nonNegNum(r.inserted_items, 0),
      updated_items: nonNegNum(r.updated_items, 0),
      opening_balances_posted: nonNegNum(r.opening_balances_posted, 0),
      skipped_duplicates: nonNegNum(r.skipped_duplicates, 0),
      error_rows: nonNegNum(r.error_rows, 0),
      status: importStatuses.has(r.status) ? r.status : 'completed',
      errors_summary: normalizeErrorsSummary(r.errors_summary),
      imported_by: mapUid(r.imported_by, uidMap, defaultActor),
      created_at: ts(r.created_at),
    };
    addDoc('import_batches', id, doc);
  }

  const pdfBatchStatuses = new Set(['pending_review', 'processing', 'completed', 'partial', 'failed', 'cancelled']);
  const pdfMethods = new Set(['text', 'ocr', 'mixed']);
  for (const r of source.pdf_import_batches || []) {
    const id = sanitizeDocId(r.id, 'pdfb');
    const doc = {
      id,
      import_number: str(r.import_number || id, 64, id),
      file_name: str(r.file_name || 'import.pdf', 300, 'import.pdf'),
      file_size: nonNegNum(r.file_size, 0),
      file_hash: str(r.file_hash || id, 128, id),
      page_count: nonNegNum(r.page_count, 0),
      storage_path: str(r.storage_path ?? '', 300, ''),
      warehouse_id: sanitizeDocId(r.warehouse_id, 'wh'),
      import_mode: r.import_mode === 'receiving' ? 'receiving' : 'opening_balance',
      supplier_id: r.supplier_id ? sanitizeDocId(r.supplier_id, 'sup') : null,
      source_label: str(r.source_label ?? '', 240, ''),
      document_date: str(r.document_date || new Date().toISOString().slice(0, 10), 32),
      extraction_method: pdfMethods.has(r.extraction_method) ? r.extraction_method : 'mixed',
      total_rows: nonNegNum(r.total_rows, 0),
      new_items_count: nonNegNum(r.new_items_count, 0),
      existing_matched_count: nonNegNum(r.existing_matched_count, 0),
      excluded_count: nonNegNum(r.excluded_count, 0),
      imported_count: nonNegNum(r.imported_count, 0),
      failed_count: nonNegNum(r.failed_count, 0),
      total_quantity: nonNegNum(r.total_quantity, 0),
      linked_receipt_id: r.linked_receipt_id ? sanitizeDocId(r.linked_receipt_id, 'rcv') : null,
      linked_receipt_number: str(r.linked_receipt_number ?? '', 64, ''),
      status: pdfBatchStatuses.has(r.status) ? r.status : 'completed',
      notes: str(r.notes ?? '', 2000, ''),
      errors_summary: normalizeErrorsSummary(r.errors_summary),
      imported_by: mapUid(r.imported_by, uidMap, defaultActor),
      imported_by_name: str(r.imported_by_name ?? '', 200, ''),
      created_at: ts(r.created_at),
      posted_at: optStr(r.posted_at, 64),
    };
    addDoc('pdf_import_batches', id, doc);
  }

  const matchStatuses = new Set(['matched_existing', 'new_item', 'ambiguous', 'excluded']);
  const rowStatuses = new Set(['pending', 'created_and_stocked', 'linked_and_stocked', 'excluded', 'failed']);
  for (const r of source.pdf_import_rows || []) {
    const id = sanitizeDocId(r.id, 'pdfr');
    const doc = {
      id,
      batch_id: sanitizeDocId(r.batch_id, 'pdfb'),
      row_index: nonNegNum(r.row_index, 0),
      pdf_page: Math.max(1, nonNegNum(r.pdf_page, 1)),
      raw_text: str(r.raw_text ?? '', 4000, ''),
      item_code: str(r.item_code ?? '', 80, ''),
      barcode: str(r.barcode ?? '', 120, ''),
      name_ar: str(r.name_ar ?? '', 240, ''),
      name_en: str(r.name_en ?? '', 240, ''),
      raw_category: str(r.raw_category ?? '', 160, ''),
      mapped_category: str(r.mapped_category ?? '', 160, ''),
      subcategory: str(r.subcategory ?? '', 160, ''),
      unit_of_measure: str(r.unit_of_measure ?? '', 64, ''),
      quantity: nonNegNum(r.quantity, 0),
      batch_number: str(r.batch_number ?? '', 120, ''),
      expiry_date: optStr(r.expiry_date, 32),
      extra_data: r.extra_data && typeof r.extra_data === 'object' && !Array.isArray(r.extra_data) ? r.extra_data : {},
      ocr_confidence: r.ocr_confidence === null || r.ocr_confidence === undefined ? null : num(r.ocr_confidence, 0),
      needs_review: bool(r.needs_review, false),
      match_status: matchStatuses.has(r.match_status) ? r.match_status : 'new_item',
      matched_item_id: r.matched_item_id ? sanitizeDocId(r.matched_item_id, 'itm') : null,
      matched_by: str(r.matched_by ?? '', 64, ''),
      row_status: rowStatuses.has(r.row_status) ? r.row_status : 'pending',
      error_message: str(r.error_message ?? '', 500, ''),
      movement_id: r.movement_id ? sanitizeDocId(r.movement_id, 'mov') : null,
      movement_number: str(r.movement_number ?? '', 64, ''),
      created_at: ts(r.created_at),
    };
    addDoc('pdf_import_rows', id, doc);
  }

  // 21. Hospital Settings (single fixed doc ID)
  if (Array.isArray(source.hospital_settings) && source.hospital_settings.length > 0) {
    const sorted = [...source.hospital_settings].sort(
      (a, b) => new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime()
    );
    const latest = sorted[0];
    const logoDataUrl = str(latest.hospital_logo_data_url ?? '', 900000, '');
    if (String(latest.hospital_logo_data_url ?? '').length > 900000) {
      warnings.push('Truncated hospital_logo_data_url exceeding 900,000 chars; re-upload logo in Settings after migration if needed.');
    }
    addDoc('hospital_settings', HOSPITAL_SETTINGS_DOC_ID, {
      id: HOSPITAL_SETTINGS_DOC_ID,
      hospital_logo_data_url: logoDataUrl,
      hospital_logo_path: str(latest.hospital_logo_path ?? '', 300, ''),
      hospital_logo_mime: str(latest.hospital_logo_mime ?? '', 80, ''),
      hospital_logo_filename: str(latest.hospital_logo_filename ?? '', 200, ''),
      updated_by: mapOptUid(latest.updated_by, uidMap),
      updated_at: ts(latest.updated_at),
    });
  }

  // 22. Uniqueness Locks
  for (const [lockId, lockDoc] of lockMap.entries()) {
    addDoc('uniqueness_locks', lockId, lockDoc);
  }

  // 23. System Sequence Counters (prevent document number collisions on future writes)
  const nowMarker = ts(new Date().toISOString());
  const counterDefinitions = [
    ['stock_movement_seq', extractMaxSeq(writesByCollection.stock_movements?.map((x) => x.data) || [], 'movement_number')],
    ['stock_receipt_seq', extractMaxSeq(writesByCollection.stock_receipts?.map((x) => x.data) || [], 'receipt_number')],
    ['issue_request_seq', extractMaxSeq(writesByCollection.issue_requests?.map((x) => x.data) || [], 'request_number')],
    ['stock_issue_seq', extractMaxSeq(writesByCollection.stock_issues?.map((x) => x.data) || [], 'issue_number')],
    ['stock_return_seq', extractMaxSeq(writesByCollection.stock_returns?.map((x) => x.data) || [], 'return_number')],
    ['inventory_count_seq', extractMaxSeq(writesByCollection.inventory_counts?.map((x) => x.data) || [], 'count_number')],
    ['stock_adjustment_seq', extractMaxSeq(writesByCollection.stock_adjustments?.map((x) => x.data) || [], 'adjustment_number')],
    ['asset_code_seq', extractMaxSeq(writesByCollection.assets?.map((x) => x.data) || [], 'asset_code')],
    ['asset_movement_seq', extractMaxSeq(writesByCollection.asset_movements?.map((x) => x.data) || [], 'movement_number')],
    ['asset_maintenance_seq', extractMaxSeq(writesByCollection.asset_maintenance?.map((x) => x.data) || [], 'maintenance_number')],
    ['pdf_import_seq', extractMaxSeq(writesByCollection.pdf_import_batches?.map((x) => x.data) || [], 'import_number')],
  ];
  for (const [counterId, maxSeq] of counterDefinitions) {
    if (maxSeq >= 1) {
      addDoc('system_counters', counterId, {
        id: counterId,
        seq: maxSeq,
        updated_at: nowMarker,
      });
    }
  }

  return { writesByCollection, warnings };
}

// ---------------------------------------------------------------------------
// Firestore Batch Commit Writer
// ---------------------------------------------------------------------------

async function commitBatches({ projectId, databaseId, accessToken, writeList, batchSize }) {
  const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents:commit`;
  const docBase = `projects/${projectId}/databases/${databaseId}/documents`;

  let committed = 0;
  for (let i = 0; i < writeList.length; i += batchSize) {
    const chunk = writeList.slice(i, i + batchSize);
    const writes = chunk.map((item) => ({
      update: {
        name: `${docBase}/${item.collection}/${item.id}`,
        fields: toFirestoreFields(item.data),
      },
    }));

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes }),
    });

    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`Firestore commit failed at batch offset ${i} (${res.status}): ${errBody}`);
    }

    committed += chunk.length;
    console.log(`  Committed ${committed}/${writeList.length} documents...`);
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }

  const configPath = path.join(ROOT_DIR, 'firebase-applet-config.json');
  const firebaseConfig = fs.existsSync(configPath)
    ? JSON.parse(fs.readFileSync(configPath, 'utf8'))
    : {};

  const projectId = String(args.project || process.env.FIREBASE_PROJECT_ID || firebaseConfig.projectId || '').trim();
  const databaseId = String(args.database || process.env.FIRESTORE_DATABASE_ID || firebaseConfig.firestoreDatabaseId || '(default)').trim();
  const dryRun = Boolean(args['dry-run']);
  const batchSize = Math.min(450, Math.max(1, Number(args['batch-size'] || 300)));

  if (!projectId) {
    throw new Error('Missing Firebase projectId (not found in firebase-applet-config.json or --project).');
  }

  let uidMap = {};
  if (args['uid-map']) {
    uidMap = JSON.parse(fs.readFileSync(path.resolve(String(args['uid-map'])), 'utf8'));
  }

  // Load source tables either from --input-dir or live Supabase REST API
  const inputDir = args['input-dir'] ? path.resolve(String(args['input-dir'])) : null;
  const supabaseUrl = String(args['supabase-url'] || process.env.SOURCE_SUPABASE_URL || '').trim();
  const supabaseKey = String(args['supabase-key'] || process.env.SOURCE_SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (!inputDir && (!supabaseUrl || !supabaseKey)) {
    throw new Error(
      'Specify either --input-dir <exported-json-dir> OR both --supabase-url and --supabase-key (or SOURCE_SUPABASE_URL + SOURCE_SUPABASE_SERVICE_ROLE_KEY).'
    );
  }

  console.log(`Target Firebase Project : ${projectId}`);
  console.log(`Target Firestore DB     : ${databaseId}`);
  console.log(`Source Mode             : ${inputDir ? `Local JSON directory (${inputDir})` : `Supabase REST API (${supabaseUrl})`}`);
  console.log(`Execution Mode          : ${dryRun ? 'DRY RUN (no Firestore writes)' : 'LIVE WRITE'}`);

  const source = {};
  for (const table of TABLES) {
    source[table] = inputDir
      ? readJsonDirTable(inputDir, table)
      : await fetchSupabaseTable(supabaseUrl, supabaseKey, table);
  }

  const { writesByCollection, warnings } = transformDataset(source, uidMap);

  console.log('\nMigration Verification Summary (Source Rows -> Prepared Firestore Docs):');
  console.log('------------------------------------------------------------------------');
  const writeList = [];
  const summaryCollections = [...TABLES, 'uniqueness_locks', 'system_counters'];
  for (const col of summaryCollections) {
    const srcCount = Array.isArray(source[col]) ? source[col].length : '-';
    const outDocs = writesByCollection[col] || [];
    console.log(`  ${col.padEnd(24)} | source: ${String(srcCount).padStart(6)} | firestore: ${String(outDocs.length).padStart(6)}`);
    for (const d of outDocs) {
      writeList.push({ collection: col, id: d.id, data: d.data });
    }
  }

  if (warnings.length > 0) {
    console.log('\nWarnings:');
    for (const w of warnings) console.log(`  - ${w}`);
  }

  if (Object.keys(uidMap).length === 0 && (source.user_profiles?.length || 0) > 0) {
    console.log(
      '\nReminder: Ensure Supabase Auth UIDs are preserved via `firebase auth:import` or pass --uid-map so `user_profiles/{uid}` matches Firebase Auth UIDs.'
    );
  }

  if (dryRun) {
    console.log(`\nDry run complete. Total documents validated & ready: ${writeList.length}`);
    return;
  }

  let accessToken = String(args['firebase-token'] || process.env.FIREBASE_ACCESS_TOKEN || '').trim();
  const saPath = String(args['service-account'] || process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();

  if (!accessToken && saPath) {
    console.log(`\nExchanging OAuth2 token from service account: ${saPath}`);
    accessToken = await getAccessTokenFromServiceAccount(path.resolve(saPath));
  }

  if (!accessToken) {
    throw new Error(
      'Missing Firestore write credentials. Provide --service-account <key.json>, GOOGLE_APPLICATION_CREDENTIALS, or --firebase-token / FIREBASE_ACCESS_TOKEN (e.g., gcloud auth print-access-token).'
    );
  }

  console.log(`\nWriting ${writeList.length} documents to Firestore (batch size: ${batchSize})...`);
  await commitBatches({
    projectId,
    databaseId,
    accessToken,
    writeList,
    batchSize,
  });
  console.log('\nMigration finished successfully.');
}

main().catch((err) => {
  console.error('\nMigration failed:', err?.message || err);
  process.exit(1);
});
