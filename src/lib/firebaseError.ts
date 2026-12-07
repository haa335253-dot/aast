import type { Language } from './i18n';

export interface FirebaseErrorDetails {
  code: string;
  message: string;
  path?: string;
  operationType?: string;
}

export function extractFirebaseErrorDetails(err: unknown): FirebaseErrorDetails {
  if (!err) return { code: '', message: '' };
  if (typeof err === 'string') return { code: '', message: err };

  if (err instanceof Error) {
    const record = err as Error & Record<string, unknown>;
    const rawMsg = err.message || '';
    if (rawMsg.startsWith('{')) {
      try {
        const parsed = JSON.parse(rawMsg) as {
          error?: unknown;
          path?: unknown;
          operationType?: unknown;
        };
        if (typeof parsed.error === 'string') {
          return {
            code: typeof record.code === 'string' ? record.code : '',
            message: parsed.error,
            path: typeof parsed.path === 'string' ? parsed.path : undefined,
            operationType: typeof parsed.operationType === 'string' ? parsed.operationType : undefined,
          };
        }
      } catch {
        // Fallback to plain Error message
      }
    }
    return {
      code: typeof record.code === 'string' ? record.code : '',
      message: rawMsg,
    };
  }

  if (typeof err === 'object') {
    const record = err as Record<string, unknown>;
    return {
      code: typeof record.code === 'string' ? record.code : '',
      message: typeof record.message === 'string' ? record.message : '',
      path: typeof record.path === 'string' ? record.path : undefined,
    };
  }

  return { code: '', message: String(err) };
}

export function formatFirebaseError(
  err: unknown,
  lang: Language,
  fallbackContext?: { ar: string; en: string }
): string {
  const info = extractFirebaseErrorDetails(err);
  const combined = `${info.code} ${info.message} ${info.path ?? ''}`.toLowerCase();

  const isHandledAuthError =
    info.code.startsWith('auth/') ||
    combined.includes('password_login_disabled') ||
    combined.includes('operation-not-allowed');

  if (typeof console !== 'undefined') {
    const logFn = isHandledAuthError
      ? console.warn?.bind(console)
      : console.error?.bind(console);
    logFn?.('[FirebaseError]', {
      code: info.code || undefined,
      message: info.message || undefined,
      path: info.path || undefined,
      operationType: info.operationType || undefined,
    });
  }

  // Firebase Auth errors
  if (
    info.code === 'auth/invalid-credential' ||
    info.code === 'auth/wrong-password' ||
    info.code === 'auth/user-not-found' ||
    combined.includes('invalid-credential')
  ) {
    return lang === 'ar'
      ? 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'
      : 'Invalid email or password.';
  }
  if (info.code === 'auth/email-already-in-use' || combined.includes('email-already-in-use')) {
    return lang === 'ar'
      ? 'هذا البريد الإلكتروني مستخدم بالفعل في Firebase Authentication.'
      : 'This email address is already registered in Firebase Authentication.';
  }
  if (info.code === 'auth/weak-password') {
    return lang === 'ar'
      ? 'كلمة المرور ضعيفة جداً (يجب أن لا تقل عن 6 أحرف، ويفضل 8+).'
      : 'Password is too weak (must be at least 6 characters; 8+ recommended).';
  }
  if (
    info.code === 'auth/operation-not-allowed' ||
    info.code === 'auth/admin-restricted-operation' ||
    combined.includes('operation-not-allowed') ||
    combined.includes('password_login_disabled')
  ) {
    return lang === 'ar'
      ? 'طريقة تسجيل الدخول بالبريد الإلكتروني وكلمة المرور غير مفعّلة في Firebase Console (Authentication ← Sign-in method ← Email/Password ← Enable). يمكنك تسجيل الدخول الآن عبر حساب Google أو تفعيلها من Firebase Console.'
      : 'Email/Password sign-in is not enabled in Firebase Console (Authentication → Sign-in method → Email/Password → Enable). Sign in with Google now or enable Email/Password in Firebase Console.';
  }
  if (info.code === 'auth/popup-closed-by-user') {
    return lang === 'ar'
      ? 'تم إغلاق نافذة تسجيل الدخول عبر Google قبل إتمام العملية.'
      : 'Google sign-in popup was closed before completing authentication.';
  }
  if (info.code === 'auth/popup-blocked') {
    return lang === 'ar'
      ? 'قام المتصفح بحظر نافذة Google المنبثقة. يرجى السماح بالنوافذ المنبثقة لهذا الموقع.'
      : 'Sign-in popup was blocked by the browser. Please allow popups for this site.';
  }
  if (info.code === 'auth/too-many-requests') {
    return lang === 'ar'
      ? 'تم إرسال طلبات كثيرة مؤقتًا. يرجى الانتظار قليلاً ثم المحاولة مجددًا.'
      : 'Too many requests temporarily. Please wait a moment and try again.';
  }

  // Duplicate business constraints
  if (combined.includes('duplicate_item_code')) {
    return lang === 'ar'
      ? 'كود الصنف مسجل بالفعل لصنف موجود. يمكنك فتح الصنف الموجود أو إضافة كمية له.'
      : 'Item code already exists. Open the existing item or add stock quantity to it.';
  }
  if (combined.includes('duplicate_barcode')) {
    return lang === 'ar'
      ? 'هذا الباركود مسجل بالفعل لصنف آخر. لا يمكن إنشاء صنف مكرر.'
      : 'This barcode is already registered to another item. Duplicate items are not allowed.';
  }
  if (combined.includes('duplicate_import_commit') || combined.includes('already been posted') || combined.includes('duplicate_idempotency')) {
    return lang === 'ar'
      ? 'تم ترحيل هذا المستند مسبقًا ولا يمكن ترحيله مرة أخرى.'
      : 'This document has already been posted and cannot be posted twice.';
  }
  if (combined.includes('duplicate_code')) {
    return lang === 'ar'
      ? `الكود المدخل مسجل بالفعل: ${info.message}`
      : `Duplicate code already exists: ${info.message}`;
  }

  // Inventory & self-approval invariants
  if (combined.includes('self-approval forbidden')) {
    return lang === 'ar'
      ? 'غير مسموح باعتماد المستند من نفس المستخدم الذي أنشأه أو نفذه.'
      : 'Self-approval forbidden: you cannot approve your own document.';
  }
  if (
    combined.includes('insufficient') ||
    combined.includes('negative') ||
    combined.includes('exceeds')
  ) {
    return lang === 'ar'
      ? `الرصيد المتاح غير كافٍ لإتمام العملية (${info.message})`
      : `Insufficient available stock to complete this operation (${info.message})`;
  }
  if (combined.includes('expired batch') || combined.includes('expired')) {
    return lang === 'ar'
      ? `لا يمكن صرف أو قبول تشغيلة منتهية الصلاحية (${info.message})`
      : `Expired batches cannot be issued or accepted into active stock (${info.message})`;
  }
  if (combined.includes('quarantined')) {
    return lang === 'ar'
      ? `لا يمكن صرف كميات معزولة في الحجر المخزني (${info.message})`
      : `Quarantined stock cannot be issued (${info.message})`;
  }

  // Quota exhaustion
  if (info.code === 'resource-exhausted' || combined.includes('resource-exhausted') || combined.includes('quota')) {
    return lang === 'ar'
      ? 'تم استهلاك حصة القراءة أو الكتابة اليومية لـ Firebase Spark. حاول تقليل حجم الدفعة أو الانتظار حتى إعادة التعيين.'
      : 'Firebase Firestore quota exceeded (resource-exhausted). Please reduce batch size or wait for daily Spark quota reset.';
  }

  // Security rules / permissions
  if (
    info.code === 'permission-denied' ||
    combined.includes('missing or insufficient permissions') ||
    combined.includes('permission denied') ||
    combined.includes('unauthorized')
  ) {
    return lang === 'ar'
      ? `ليست لديك الصلاحية اللازمة أو أن قواعد أمان Firestore منعت هذا الإجراء${info.path ? ` (${info.path})` : ''}.`
      : `Missing or insufficient permissions${info.path ? ` (${info.path})` : ''}: security rules blocked this action.`;
  }

  // Transaction contention / offline
  if (info.code === 'aborted' || combined.includes('aborted')) {
    return lang === 'ar'
      ? 'حدث تعارض متزامن أثناء تنفيذ المعاملة في Firestore. يرجى إعادة المحاولة.'
      : 'Transaction aborted due to concurrent modification. Please try again.';
  }
  if (
    info.code === 'unavailable' ||
    combined.includes('client is offline') ||
    combined.includes('failed to fetch') ||
    combined.includes('network')
  ) {
    return lang === 'ar'
      ? 'تعذر الاتصال بخدمة Firebase. تحقق من اتصال الإنترنت وحاول مجددًا.'
      : 'Unable to reach Firebase. Check your internet connection and try again.';
  }

  if (info.message) {
    return info.code ? `[${info.code}] ${info.message}` : info.message;
  }

  if (fallbackContext) {
    return fallbackContext[lang];
  }

  return lang === 'ar'
    ? 'حدث خطأ غير متوقع أثناء الاتصال بـ Firebase.'
    : 'An unexpected Firebase error occurred.';
}

export type FirebaseErrorCategory = 'network' | 'auth' | 'permission' | 'quota' | 'unknown';

export function classifyFirebaseError(err: unknown): FirebaseErrorCategory {
  const info = extractFirebaseErrorDetails(err);
  const combined = `${info.code} ${info.message}`.toLowerCase();

  if (info.code === 'resource-exhausted' || combined.includes('resource-exhausted') || combined.includes('quota')) {
    return 'quota';
  }
  if (info.code.startsWith('auth/') || combined.includes('email_verified') || combined.includes('unauthenticated')) {
    return 'auth';
  }
  if (
    info.code === 'permission-denied' ||
    combined.includes('missing or insufficient permissions') ||
    combined.includes('permission denied')
  ) {
    return 'permission';
  }
  if (
    info.code === 'unavailable' ||
    combined.includes('client is offline') ||
    combined.includes('network') ||
    combined.includes('timed out')
  ) {
    return 'network';
  }
  return 'unknown';
}

export interface FirebaseConfigValidation {
  valid: boolean;
  reason?: 'missing_project_id' | 'missing_api_key' | 'missing_auth_domain' | 'missing_app_id';
  developerMessage?: string;
}

export function validateFirebaseClientConfig(config: {
  projectId?: string | null;
  apiKey?: string | null;
  authDomain?: string | null;
  appId?: string | null;
}): FirebaseConfigValidation {
  if (!(config.projectId || '').trim()) {
    return {
      valid: false,
      reason: 'missing_project_id',
      developerMessage: 'Firebase projectId is missing in firebase-applet-config.json / VITE_FIREBASE_PROJECT_ID.',
    };
  }
  if (!(config.apiKey || '').trim()) {
    return {
      valid: false,
      reason: 'missing_api_key',
      developerMessage: 'Firebase apiKey is missing.',
    };
  }
  if (!(config.authDomain || '').trim()) {
    return {
      valid: false,
      reason: 'missing_auth_domain',
      developerMessage: 'Firebase authDomain is missing.',
    };
  }
  if (!(config.appId || '').trim()) {
    return {
      valid: false,
      reason: 'missing_app_id',
      developerMessage: 'Firebase appId is missing.',
    };
  }
  return { valid: true };
}
