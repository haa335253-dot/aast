export function normalizeKeySegment(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

/**
 * Computes a deterministic SHA-1-length (40 hex chars) FNV/XOR-free Web Crypto SHA-256 prefix
 * asynchronously, with a deterministic synchronous 64-bit FNV-1a hex fallback when needed.
 */
export async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return fnvDoubleHex(input);
}

function fnv1a32(str: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function fnvDoubleHex(input: string): string {
  const h1 = fnv1a32(input, 0x811c9dc5).toString(16).padStart(8, '0');
  const h2 = fnv1a32(`s2:${input}`, 0x9e3779b9).toString(16).padStart(8, '0');
  const h3 = fnv1a32(`s3:${input}`, 0x85ebca6b).toString(16).padStart(8, '0');
  const h4 = fnv1a32(`s4:${input}`, 0xc2b2ae35).toString(16).padStart(8, '0');
  return `${h1}${h2}${h3}${h4}`;
}

/**
 * Synchronous deterministic Firestore-safe document ID (matches `^[a-zA-Z0-9_-]+$`, <= 128 chars).
 */
export function deterministicDocId(prefix: string, ...parts: Array<string | null | undefined>): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24) || 'doc';
  const joined = parts.map((p) => (p ?? '').trim()).join('||');
  const hash = fnvDoubleHex(joined);
  return `${cleanPrefix}_${hash}`;
}

export async function deterministicShaDocId(
  prefix: string,
  ...parts: Array<string | null | undefined>
): Promise<string> {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24) || 'doc';
  const joined = parts.map((p) => (p ?? '').trim()).join('||');
  const digest = (await sha256Hex(joined)).slice(0, 40);
  return `${cleanPrefix}_${digest}`;
}

export function balanceDocId(warehouseId: string, itemId: string): string {
  return deterministicDocId('bal', warehouseId, itemId);
}

export function batchDocId(params: {
  warehouseId: string;
  itemId: string;
  storageLocationId?: string | null;
  batchNumber?: string | null;
  serialNumber?: string | null;
}): string {
  return deterministicDocId(
    'bat',
    params.warehouseId,
    params.itemId,
    params.storageLocationId ?? '',
    (params.batchNumber ?? '').trim(),
    (params.serialNumber ?? '').trim()
  );
}

export function uniquenessLockId(kind: string, rawValue: string): string {
  return deterministicDocId(`lk_${kind}`, normalizeKeySegment(rawValue));
}

export function newRandomDocId(prefix = 'id'): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 16) || 'id';
  const raw =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  return `${cleanPrefix}_${raw}`.slice(0, 120);
}

export function formatCounterNumber(
  prefix: string,
  seq: number,
  padLength = 5,
  year = new Date().getFullYear()
): string {
  return `${prefix}-${year}-${String(seq).padStart(padLength, '0')}`;
}

export function roundQty(value: number): number {
  return Math.round((Number(value) || 0) * 1000) / 1000;
}

export function isValidFirestoreId(id: string): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);
}

export function timestampToIso(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    const maybe = value as { toDate?: () => Date; seconds?: number };
    if (typeof maybe.toDate === 'function') {
      return maybe.toDate().toISOString();
    }
    if (typeof maybe.seconds === 'number') {
      return new Date(maybe.seconds * 1000).toISOString();
    }
  }
  return new Date().toISOString();
}

export function nullableTimestampToIso(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return timestampToIso(value);
}
