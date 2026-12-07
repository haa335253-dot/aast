import React, { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Globe,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  MailCheck,
  PackageCheck,
  RefreshCw,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import {
  signInWithEmailAndPassword,
  signInWithPopup,
} from 'firebase/auth';
import type { Language } from '../lib/i18n';
import {
  firebaseAuth,
  firebaseConfig,
  googleProvider,
  sendFirebasePasswordReset,
} from '../lib/firebaseClient';
import { extractFirebaseErrorDetails, formatFirebaseError } from '../lib/firebaseError';

interface AuthAndSetupViewProps {
  lang: Language;
  onToggleLang: () => void;
  firebaseReady: boolean;
  authError?: string;
  pendingVerificationUser: { email: string } | null;
  onRetryInit: () => Promise<void>;
  onSignedIn: () => Promise<void>;
  onResendVerification: () => Promise<void>;
  onCheckVerification: () => Promise<void>;
  onSignOutPending: () => Promise<void>;
}

export function AuthAndSetupView({
  lang,
  onToggleLang,
  firebaseReady,
  authError,
  pendingVerificationUser,
  onRetryInit,
  onSignedIn,
  onResendVerification,
  onCheckVerification,
  onSignOutPending,
}: AuthAndSetupViewProps) {
  const isAr = lang === 'ar';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [resetMode, setResetMode] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyFeedback, setVerifyFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [providerDisabledHint, setProviderDisabledHint] = useState(false);

  const handleRetryConnection = async () => {
    setErrorMsg('');
    setProviderDisabledHint(false);
    setRetrying(true);
    try {
      await onRetryInit();
    } finally {
      setRetrying(false);
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMsg('');
    setProviderDisabledHint(false);
    setGoogleSubmitting(true);
    try {
      await signInWithPopup(firebaseAuth, googleProvider);
      await onSignedIn();
    } catch (err) {
      setErrorMsg(formatFirebaseError(err, lang));
    } finally {
      setGoogleSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setProviderDisabledHint(false);
    setResetSent(false);
    if (!firebaseReady) {
      setErrorMsg(
        isAr
          ? 'النظام غير متصل بخدمة المصادقة حاليًا. يرجى المحاولة لاحقًا أو التواصل مع الدعم الفني.'
          : 'Authentication service is currently unavailable. Please try again later or contact IT support.'
      );
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) return;

    setSubmitting(true);
    try {
      if (resetMode) {
        await sendFirebasePasswordReset(cleanEmail);
        setResetSent(true);
      } else {
        await signInWithEmailAndPassword(firebaseAuth, cleanEmail, password);
        await onSignedIn();
      }
    } catch (err) {
      const details = extractFirebaseErrorDetails(err);
      if (
        details.code === 'auth/operation-not-allowed' ||
        details.message.toLowerCase().includes('operation-not-allowed') ||
        details.message.toLowerCase().includes('password_login_disabled')
      ) {
        setProviderDisabledHint(true);
      }
      setErrorMsg(formatFirebaseError(err, lang));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    setErrorMsg('');
    setVerifyFeedback('');
    setVerifyBusy(true);
    try {
      await onResendVerification();
      setVerifyFeedback(
        isAr
          ? 'تم إرسال رسالة تأكيد جديدة إلى بريدك الإلكتروني.'
          : 'A fresh verification email has been sent to your inbox.'
      );
    } catch (err) {
      setErrorMsg(formatFirebaseError(err, lang));
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleRefreshVerification = async () => {
    setErrorMsg('');
    setVerifyFeedback('');
    setVerifyBusy(true);
    try {
      await onCheckVerification();
    } catch (err) {
      setErrorMsg(formatFirebaseError(err, lang));
    } finally {
      setVerifyBusy(false);
    }
  };

  const pillars = [
    {
      icon: PackageCheck,
      title: isAr ? 'تتبع التشغيلات والصلاحية FEFO' : 'FEFO Batch & Expiry Traceability',
      desc: isAr
        ? 'استلام معتمد وصرف تلقائي للأقرب انتهاءً وحجر للمرتجعات المعيبة.'
        : 'Approved receiving, earliest-expiry issuing, and return quarantine control.',
    },
    {
      icon: ClipboardCheck,
      title: isAr ? 'فصل الصلاحيات وسجل التدقيق' : 'Segregation of Duties & Audit Trail',
      desc: isAr
        ? 'منع الاعتماد الذاتي وتوثيق كامل لكل حركة مخزنية ومستند رسمي.'
        : 'Strict anti-self-approval controls and immutable ledger logging.',
    },
    {
      icon: ShieldCheck,
      title: isAr ? 'مستندات رسمية معتمدة للطباعة' : 'Official Hospital A4 Documentation',
      desc: isAr
        ? 'إصدار أذون الصرف وتقارير المخزون والرقابة بتنسيق المستشفى الرسمي.'
        : 'Compliant bilingual vouchers, custody transfers, and inventory reports.',
    },
  ];

  const displayedError = errorMsg || authError || '';

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-between p-4 sm:p-8">
      <header className="max-w-6xl w-full mx-auto flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-[#0F3D5E] text-white flex items-center justify-center shrink-0">
            <Building2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-slate-900 truncate">
              {isAr
                ? 'نظام إدارة مخازن مستشفى الأكاديمية'
                : 'AAST Hospital Inventory Management System'}
            </h1>
            <p className="text-xs text-slate-500 truncate">
              {isAr
                ? 'الأكاديمية العربية للعلوم والتكنولوجيا والنقل البحري'
                : 'Arab Academy for Science, Technology & Maritime Transport'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleLang}
          className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
        >
          <Globe className="w-4 h-4 text-[#0F3D5E]" />
          <span>{isAr ? 'English' : 'العربية'}</span>
        </button>
      </header>

      <main className="max-w-6xl w-full mx-auto my-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Institutional Context Panel */}
        <section className="lg:col-span-5 bg-[#0F3D5E] text-white rounded-xl p-6 sm:p-8 flex flex-col justify-between gap-6">
          <div className="space-y-3">
            <p className="text-xs font-semibold text-[#BFDBFE]">
              {isAr
                ? 'كلية الطب البشري · مستشفى الأكاديمية العربية'
                : 'Faculty of Medicine · AAST University Hospital'}
            </p>
            <h2 className="text-xl sm:text-2xl font-bold leading-snug text-balance">
              {isAr
                ? 'بوابة الرقابة المخزنية والأصول الطبية المركزية'
                : 'Central Medical Supply & Asset Control Portal'}
            </h2>
            <p className="text-sm text-slate-200 leading-relaxed">
              {isAr
                ? 'إدارة متكاملة للمستلزمات الطبية والأدوات والأجهزة والاعتمادات بين المخزن المركزي والأقسام العلاجية.'
                : 'Unified governance for medical consumables, equipment custody, receiving workflows, and department issuing.'}
            </p>
          </div>

          <div className="space-y-4 pt-4 border-t border-white/15">
            {pillars.map((p, idx) => {
              const Icon = p.icon;
              return (
                <div key={idx} className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center shrink-0 mt-0.5">
                    <Icon className="w-4 h-4 text-[#93C5FD]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white">{p.title}</p>
                    <p className="text-xs text-slate-200 leading-relaxed mt-0.5">{p.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Sign In Card */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-center">
          {!firebaseReady ? (
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center shrink-0">
                  <WifiOff className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    {isAr
                      ? 'الخدمة غير متاحة مؤقتًا'
                      : 'Service Temporarily Unavailable'}
                  </h2>
                  <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                    {isAr
                      ? 'تعذر الاتصال بخدمة Firebase في الوقت الحالي. يرجى المحاولة مجددًا أو التواصل مع إدارة تقنية المعلومات بالمستشفى.'
                      : 'Unable to establish a connection with Firebase right now. Please try again or contact hospital IT administration.'}
                  </p>
                </div>
              </div>

              {displayedError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{displayedError}</span>
                </div>
              )}

              <button
                type="button"
                disabled={retrying}
                onClick={handleRetryConnection}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg bg-[#0F3D5E] text-white text-sm font-semibold hover:bg-[#0B2D46] disabled:opacity-60 transition-colors"
              >
                <RefreshCw className={`w-4 h-4 ${retrying ? 'animate-spin' : ''}`} />
                <span>
                  {retrying
                    ? isAr
                      ? 'جاري إعادة المحاولة...'
                      : 'Reconnecting...'
                    : isAr
                    ? 'إعادة محاولة الاتصال'
                    : 'Retry Connection'}
                </span>
              </button>
            </div>
          ) : pendingVerificationUser ? (
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center shrink-0">
                  <MailCheck className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    {isAr ? 'مطلوب تأكيد البريد الإلكتروني' : 'Email Verification Required'}
                  </h2>
                  <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                    {isAr
                      ? `لضمان أمان بيانات المستشفى، يجب تأكيد عنوان البريد الإلكتروني (${pendingVerificationUser.email}) عبر الرابط المرسل إليك قبل تفعيل الجلسة.`
                      : `For hospital data security, please verify your email address (${pendingVerificationUser.email}) via the link sent to your inbox before accessing the ERP.`}
                  </p>
                </div>
              </div>

              {verifyFeedback && (
                <div className="p-3 rounded-lg bg-teal-50 border border-teal-200 text-teal-800 text-sm flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{verifyFeedback}</span>
                </div>
              )}

              {displayedError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{displayedError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={verifyBusy}
                  onClick={handleRefreshVerification}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg bg-[#0F3D5E] text-white text-sm font-semibold hover:bg-[#0B2D46] disabled:opacity-60 transition-colors"
                >
                  <RefreshCw className={`w-4 h-4 ${verifyBusy ? 'animate-spin' : ''}`} />
                  <span>
                    {isAr ? 'تم التأكيد، تحديث الحالة' : 'I Verified, Refresh'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={verifyBusy}
                  onClick={handleResend}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-60 transition-colors"
                >
                  <Mail className="w-4 h-4" />
                  <span>
                    {isAr ? 'إعادة إرسال رابط التأكيد' : 'Resend Verification Email'}
                  </span>
                </button>
              </div>

              <button
                type="button"
                onClick={onSignOutPending}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{isAr ? 'تسجيل الخروج وتبديل الحساب' : 'Sign out and switch account'}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-start gap-3 mb-2">
                <div className="w-10 h-10 rounded-lg bg-[#EFF6FF] text-[#1E56A0] border border-[#BFDBFE] flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    {resetMode
                      ? isAr
                        ? 'استعادة كلمة المرور'
                        : 'Reset Account Password'
                      : isAr
                      ? 'تسجيل الدخول إلى النظام'
                      : 'Sign In to AAST Inventory ERP'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {isAr
                      ? 'المصادقة محمية عبر Firebase Authentication وصلاحيات الأدوار'
                      : 'Secured by Firebase Authentication & Role-Based Access Control'}
                  </p>
                </div>
              </div>

              {displayedError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-1.5 min-w-0">
                    <p>{displayedError}</p>
                    {providerDisabledHint && firebaseConfig.projectId && (
                      <p className="text-xs text-red-700 break-all font-mono-tabular">
                        {isAr ? 'رابط التفعيل المباشر: ' : 'Firebase Console: '}
                        <a
                          href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline font-semibold"
                        >
                          {`https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`}
                        </a>
                      </p>
                    )}
                  </div>
                </div>
              )}

              {resetSent && (
                <div className="p-3 rounded-lg bg-teal-50 border border-teal-200 text-teal-800 text-sm flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {isAr
                      ? 'تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني إن كان مسجلاً.'
                      : 'If the email is registered, a password reset link has been sent to your inbox.'}
                  </span>
                </div>
              )}

              {!resetMode && (
                <>
                  <button
                    type="button"
                    disabled={googleSubmitting || submitting}
                    onClick={handleGoogleLogin}
                    className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 min-h-[44px] rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 disabled:opacity-60 transition-colors"
                  >
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.08.72-2.46 1.15-4.22 1.15-3.24 0-5.99-2.19-6.97-5.14H1.02v3.14C3.03 21.14 7.19 24 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.03 14c-.25-.74-.39-1.54-.39-2.36 0-.82.14-1.62.39-2.36V6.14H1.02A11.97 11.97 0 0 0 0 11.64c0 1.94.46 3.77 1.02 5.5l4.01-3.14Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.19 15.29 0 12 0 7.19 0 3.03 2.86 1.02 6.86l4.01 3.14C6.01 6.94 8.76 4.75 12 4.75Z"
                      />
                    </svg>
                    <span>
                      {googleSubmitting
                        ? isAr
                          ? 'جاري المتابعة عبر Google...'
                          : 'Continuing with Google...'
                        : isAr
                        ? 'تسجيل الدخول عبر حساب Google'
                        : 'Continue with Google'}
                    </span>
                  </button>

                  <div className="relative flex items-center py-1">
                    <div className="flex-grow border-t border-slate-200" />
                    <span className="shrink-0 mx-3 text-[11px] font-semibold text-slate-400">
                      {isAr ? 'أو بالبريد الإلكتروني وكلمة المرور' : 'or with email & password'}
                    </span>
                    <div className="flex-grow border-t border-slate-200" />
                  </div>
                </>
              )}

              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label
                    htmlFor="login-email"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    {isAr ? 'البريد الإلكتروني' : 'Email Address'}
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                    <input
                      id="login-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="user@hospital.aast.edu"
                      className="w-full ps-9 pe-3 py-2 min-h-[42px] text-sm rounded-lg border border-slate-300 focus:border-[#1E56A0] focus:outline-none"
                    />
                  </div>
                </div>

                {!resetMode && (
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label
                        htmlFor="login-password"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        {isAr ? 'كلمة المرور' : 'Password'}
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setResetMode(true);
                          setErrorMsg('');
                          setResetSent(false);
                        }}
                        className="text-[11px] font-semibold text-[#1E56A0] hover:underline"
                      >
                        {isAr ? 'نسيت كلمة المرور؟' : 'Forgot password?'}
                      </button>
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                      <input
                        id="login-password"
                        type="password"
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full ps-9 pe-3 py-2 min-h-[42px] text-sm rounded-lg border border-slate-300 focus:border-[#1E56A0] focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || googleSubmitting}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg bg-[#0F3D5E] text-white text-sm font-semibold hover:bg-[#0B2D46] disabled:opacity-60 transition-colors"
                >
                  <span>
                    {resetMode
                      ? submitting
                        ? isAr
                          ? 'جاري الإرسال...'
                          : 'Sending Link...'
                        : isAr
                        ? 'إرسال رابط إعادة التعيين'
                        : 'Send Password Reset Link'
                      : submitting
                      ? isAr
                        ? 'جاري التحقق...'
                        : 'Signing In...'
                      : isAr
                      ? 'تسجيل الدخول'
                      : 'Sign In'}
                  </span>
                </button>

                {resetMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setResetMode(false);
                      setErrorMsg('');
                      setResetSent(false);
                    }}
                    className="w-full text-center text-xs font-semibold text-slate-600 hover:text-slate-900 py-1"
                  >
                    {isAr ? 'العودة إلى تسجيل الدخول' : 'Back to Sign In'}
                  </button>
                )}
              </form>
            </div>
          )}
        </section>
      </main>

      <footer className="max-w-6xl w-full mx-auto text-center text-xs text-slate-500">
        {isAr
          ? 'مستشفى الأكاديمية العربية للعلوم والتكنولوجيا والنقل البحري · إدارة المخازن المركزية'
          : 'Arab Academy for Science, Technology & Maritime Transport Hospital · Central Inventory ERP'}
      </footer>
    </div>
  );
}
