import type { Language } from './i18n';

export interface SupabaseErrorDetails {
  code: string;
  message: string;
  details: string;
  hint: string;
  status?: number;
}

export function extractSupabaseErrorDetails(err: unknown): SupabaseErrorDetails {
  if (!err) {
    return { code: '', message: '', details: '', hint: '' };
  }
  if (typeof err === 'string') {
    return { code: '', message: err, details: '', hint: '' };
  }
  if (err instanceof Error) {
    const record = err as Error & Record<string, unknown>;
    return {
      code: typeof record.code === 'string' ? record.code : '',
      message: err.message || '',
      details: typeof record.details === 'string' ? record.details : '',
      hint: typeof record.hint === 'string' ? record.hint : '',
      status: typeof record.status === 'number' ? record.status : undefined,
    };
  }
  if (typeof err === 'object') {
    const record = err as Record<string, unknown>;
    return {
      code: typeof record.code === 'string' ? record.code : '',
      message:
        typeof record.message === 'string'
          ? record.message
          : typeof record.error_description === 'string'
            ? record.error_description
            : typeof record.error === 'string'
              ? record.error
              : '',
      details: typeof record.details === 'string' ? record.details : '',
      hint: typeof record.hint === 'string' ? record.hint : '',
      status: typeof record.status === 'number' ? record.status : undefined,
    };
  }
  return { code: '', message: String(err), details: '', hint: '' };
}

export function formatSupabaseError(
  err: unknown,
  lang: Language,
  fallbackContext?: { ar: string; en: string }
): string {
  const info = extractSupabaseErrorDetails(err);
  const combined = `${info.code} ${info.message} ${info.details} ${info.hint}`.toLowerCase();

  if (typeof console !== 'undefined' && typeof console.error === 'function') {
    console.error('[SupabaseError]', {
      code: info.code || undefined,
      message: info.message || undefined,
      details: info.details || undefined,
      hint: info.hint || undefined,
      status: info.status,
      raw: err,
    });
  }

  // Duplicate code / barcode / constraint
  if (
    info.code === '23505' ||
    combined.includes('duplicate_item_code') ||
    combined.includes('duplicate_barcode') ||
    combined.includes('duplicate key')
  ) {
    if (combined.includes('barcode') || combined.includes('uidx_items_barcode')) {
      return lang === 'ar'
        ? 'هذا الباركود مسجل بالفعل لصنف آخر. لا يمكن إنشاء صنف مكرر.'
        : 'This barcode is already registered to another item. Duplicate items are not allowed.';
    }
    if (combined.includes('item_code') || combined.includes('items_item_code_key')) {
      return lang === 'ar'
        ? 'كود الصنف مسجل بالفعل لصنف موجود. يمكنك فتح الصنف الموجود أو إضافة كمية له.'
        : 'Item code already exists. Open the existing item or add stock quantity to it.';
    }
    if (combined.includes('duplicate posting')) {
      return lang === 'ar'
        ? 'تم ترحيل هذا المستند مسبقًا ولا يمكن ترحيله مرة أخرى.'
        : 'This document has already been posted and cannot be posted twice.';
    }
    return lang === 'ar'
      ? `سجل مكرر في قاعدة البيانات: ${info.message || info.details}`
      : `Duplicate database record: ${info.message || info.details}`;
  }

  // Insufficient / negative / expired / quarantined stock
  if (
    combined.includes('insufficient') ||
    combined.includes('negative') ||
    combined.includes('exceeds') ||
    combined.includes('more than')
  ) {
    return lang === 'ar'
      ? `الرصيد المتاح غير كافٍ لإتمام العملية (${info.message})`
      : `Insufficient available stock to complete this operation (${info.message})`;
  }

  if (combined.includes('expired batch') || combined.includes('has expired')) {
    return lang === 'ar'
      ? `لا يمكن صرف أو قبول تشغيلة منتهية الصلاحية (${info.message})`
      : `Expired batches cannot be issued or accepted into active stock (${info.message})`;
  }

  if (combined.includes('quarantined')) {
    return lang === 'ar'
      ? `لا يمكن صرف كميات معزولة في الحجر المخزني (${info.message})`
      : `Quarantined stock cannot be issued (${info.message})`;
  }

  // Permission / RLS errors
  if (
    info.code === '42501' ||
    combined.includes('row-level security') ||
    combined.includes('unauthorized') ||
    combined.includes('permission denied')
  ) {
    return lang === 'ar'
      ? `ليست لديك الصلاحية اللازمة أو أن سياسة الأمان تمنع هذا الإجراء: ${info.message || info.code}`
      : `Permission denied or security policy blocked this action: ${info.message || info.code}`;
  }

  // Foreign key / missing item or department or warehouse
  if (info.code === '23503' || combined.includes('foreign key')) {
    return lang === 'ar'
      ? `بيانات مرجعية غير موجودة أو محذوفة (القسم / المخزن / الصنف): ${info.details || info.message}`
      : `Referenced record is missing (Department / Warehouse / Item): ${info.details || info.message}`;
  }

  // NOT NULL / CHECK constraint
  if (info.code === '23502' || info.code === '23514') {
    return lang === 'ar'
      ? `حقل إلزامي مفقود أو قيمة غير صالحة (${info.code}): ${info.message}${info.details ? ` — ${info.details}` : ''}`
      : `Missing required field or invalid constraint (${info.code}): ${info.message}${info.details ? ` — ${info.details}` : ''}`;
  }

  // Schema cache / missing RPC or table
  if (info.code === 'PGRST202' || info.code === 'PGRST204' || info.code === 'PGRST205') {
    return lang === 'ar'
      ? `تحديث قاعدة البيانات أو الدالة غير متاح في schema cache (${info.code}): ${info.message}`
      : `Database function or column missing in schema cache (${info.code}): ${info.message}`;
  }

  // Network / connection failure
  if (
    combined.includes('failed to fetch') ||
    combined.includes('networkerror') ||
    combined.includes('network error') ||
    combined.includes('fetch failed')
  ) {
    return lang === 'ar'
      ? 'تعذر الاتصال بخادم قاعدة البيانات. تحقق من اتصال الشبكة وحاول مجددًا.'
      : 'Unable to reach the database server. Check your connection and try again.';
  }

  if (info.message) {
    const prefix = info.code ? `[${info.code}] ` : '';
    const suffix = info.details ? ` — ${info.details}` : '';
    return `${prefix}${info.message}${suffix}`;
  }

  if (fallbackContext) {
    return fallbackContext[lang];
  }

  return lang === 'ar'
    ? 'حدث خطأ غير متوقع أثناء الاتصال بقاعدة البيانات.'
    : 'An unexpected database error occurred.';
}

export type SupabaseErrorCategory =
  | 'schema'
  | 'network'
  | 'auth'
  | 'permission'
  | 'unknown';

export function classifySupabaseError(err: unknown): SupabaseErrorCategory {
  const info = extractSupabaseErrorDetails(err);
  const combined = `${info.code} ${info.message} ${info.details} ${info.hint}`.toLowerCase();

  if (
    info.code === '42P01' ||
    info.code === 'PGRST202' ||
    info.code === 'PGRST204' ||
    info.code === 'PGRST205' ||
    combined.includes('schema cache') ||
    combined.includes('does not exist')
  ) {
    return 'schema';
  }

  if (
    combined.includes('failed to fetch') ||
    combined.includes('networkerror') ||
    combined.includes('network error') ||
    combined.includes('fetch failed') ||
    combined.includes('load failed') ||
    combined.includes('econnrefused') ||
    combined.includes('timed out') ||
    (typeof info.status === 'number' && (info.status === 0 || info.status >= 500))
  ) {
    return 'network';
  }

  if (
    combined.includes('invalid login credentials') ||
    combined.includes('email not confirmed') ||
    combined.includes('invalid refresh token') ||
    combined.includes('jwt expired') ||
    combined.includes('session_not_found') ||
    info.status === 401
  ) {
    return 'auth';
  }

  if (
    info.code === '42501' ||
    combined.includes('row-level security') ||
    combined.includes('permission denied') ||
    combined.includes('unauthorized') ||
    info.status === 403
  ) {
    return 'permission';
  }

  return 'unknown';
}

export interface SupabaseClientConfigValidation {
  valid: boolean;
  reason?: 'missing_url' | 'invalid_url' | 'missing_anon_key' | 'service_role_in_client' | 'placeholder';
  developerMessage?: string;
}

function decodeJwtRole(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const jsonStr =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const parsed = JSON.parse(jsonStr) as { role?: unknown };
    return typeof parsed.role === 'string' ? parsed.role : null;
  } catch {
    return null;
  }
}

export function validateSupabaseClientConfig(
  url?: string | null,
  anonKey?: string | null
): SupabaseClientConfigValidation {
  const cleanUrl = (url || '').trim();
  const cleanKey = (anonKey || '').trim();

  if (!cleanUrl) {
    return {
      valid: false,
      reason: 'missing_url',
      developerMessage:
        'VITE_SUPABASE_URL is missing. Configure VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.local or Vercel Environment Variables.',
    };
  }

  try {
    const parsed = new URL(cleanUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        valid: false,
        reason: 'invalid_url',
        developerMessage: `VITE_SUPABASE_URL has unsupported protocol (${parsed.protocol}). Expected https://...`,
      };
    }
  } catch {
    return {
      valid: false,
      reason: 'invalid_url',
      developerMessage: 'VITE_SUPABASE_URL is not a valid URL.',
    };
  }

  if (!cleanKey) {
    return {
      valid: false,
      reason: 'missing_anon_key',
      developerMessage:
        'VITE_SUPABASE_ANON_KEY is missing. Configure your public anon/publishable key in .env.local or Vercel Environment Variables.',
    };
  }

  if (cleanKey.startsWith('MY_') || cleanUrl.includes('MY_SUPABASE')) {
    return {
      valid: false,
      reason: 'placeholder',
      developerMessage: 'Supabase environment variables still contain placeholder values.',
    };
  }

  if (decodeJwtRole(cleanKey) === 'service_role' || cleanKey.startsWith('sb_secret_')) {
    return {
      valid: false,
      reason: 'service_role_in_client',
      developerMessage:
        'Security error: A service_role/secret key must NEVER be used as VITE_SUPABASE_ANON_KEY in the browser. Use the public anon/publishable key instead.',
    };
  }

  return { valid: true };
}

