import React, { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  ClipboardCheck,
  Globe,
  KeyRound,
  Lock,
  Mail,
  PackageCheck,
  RefreshCw,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Language } from '../lib/i18n';
import { classifySupabaseError, extractSupabaseErrorDetails } from '../lib/supabaseError';

interface AuthAndSetupViewProps {
  lang: Language;
  onToggleLang: () => void;
  supabase: SupabaseClient | null;
  authError?: string;
  onRetryInit: () => Promise<void>;
  onSignedIn: () => Promise<void>;
}

export function AuthAndSetupView({
  lang,
  onToggleLang,
  supabase,
  authError,
  onRetryInit,
  onSignedIn,
}: AuthAndSetupViewProps) {
  const isAr = lang === 'ar';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleRetryConnection = async () => {
    setErrorMsg('');
    setRetrying(true);
    try {
      await onRetryInit();
    } finally {
      setRetrying(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!supabase) {
      setErrorMsg(
        isAr
          ? 'النظام غير متصل بخدمة المصادقة حاليًا. يرجى المحاولة لاحقًا أو التواصل مع الدعم الفني.'
          : 'Authentication service is currently unavailable. Please try again later or contact IT support.'
      );
      return;
    }
    setSubmitting(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });
      if (error) throw error;
      await onSignedIn();
    } catch (err) {
      const category = classifySupabaseError(err);
      const details = extractSupabaseErrorDetails(err);
      console.error('[AAST ERP Sign-In Error]', {
        category,
        code: details.code || undefined,
        message: details.message,
      });

      if (category === 'network') {
        setErrorMsg(
          isAr
            ? 'تعذر الاتصال بخادم المصادقة. يرجى التحقق من اتصال الإنترنت والمحاولة مرة أخرى.'
            : 'Unable to reach the authentication server. Check your internet connection and try again.'
        );
      } else if (category === 'schema') {
        setErrorMsg(
          isAr
            ? 'خدمة النظام قيد الصيانة أو التهيئة. يرجى التواصل مع مسؤول النظام.'
            : 'System database is not initialized yet. Please contact your system administrator.'
        );
      } else if (details.message.toLowerCase().includes('invalid login credentials')) {
        setErrorMsg(
          isAr
            ? 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'
            : 'Invalid email address or password.'
        );
      } else if (details.message.toLowerCase().includes('email not confirmed')) {
        setErrorMsg(
          isAr
            ? 'يرجى تأكيد البريد الإلكتروني للحساب قبل تسجيل الدخول.'
            : 'Please confirm your email address before signing in.'
        );
      } else {
        setErrorMsg(
          details.message ||
            (isAr ? 'تعذر إتمام تسجيل الدخول.' : 'Authentication failed.')
        );
      }
    } finally {
      setSubmitting(false);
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

        {/* Sign In Card (never exposes internal secrets or developer setup wizard to end users) */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-center">
          {!supabase ? (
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
                      ? 'تعذر الاتصال بخدمة قاعدة البيانات والمصادقة في الوقت الحالي. يرجى المحاولة مجددًا أو التواصل مع إدارة تقنية المعلومات بالمستشفى.'
                      : 'Unable to establish a connection with the hospital database and authentication service right now. Please try again or contact hospital IT administration.'}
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
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="flex items-start gap-3 mb-2">
                <div className="w-10 h-10 rounded-lg bg-[#EFF6FF] text-[#1E56A0] border border-[#BFDBFE] flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    {isAr ? 'تسجيل الدخول إلى النظام' : 'Sign In to AAST Inventory ERP'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {isAr
                      ? 'المصادقة محمية عبر Supabase Auth وصلاحيات الأدوار'
                      : 'Secured by Supabase Authentication & Role-Based Access Control'}
                  </p>
                </div>
              </div>

              {displayedError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{displayedError}</span>
                </div>
              )}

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

              <div>
                <label
                  htmlFor="login-password"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  {isAr ? 'كلمة المرور' : 'Password'}
                </label>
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

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg bg-[#0F3D5E] text-white text-sm font-semibold hover:bg-[#0B2D46] disabled:opacity-60 transition-colors"
              >
                <span>
                  {submitting
                    ? isAr
                      ? 'جاري التحقق...'
                      : 'Signing In...'
                    : isAr
                    ? 'تسجيل الدخول'
                    : 'Sign In'}
                </span>
              </button>
            </form>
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
