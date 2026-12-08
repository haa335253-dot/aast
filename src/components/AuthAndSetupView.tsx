import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import { motion } from 'motion/react';
import { signInWithEmailAndPassword } from 'firebase/auth';
import type { Language } from '../lib/i18n';
import {
  firebaseAuth,
  firebaseConfig,
  sendFirebasePasswordReset,
} from '../lib/firebaseClient';
import { extractFirebaseErrorDetails, formatFirebaseError } from '../lib/firebaseError';
import { AastAcademyCrest, AastBrandMark, AastEkgGlyph } from './ui/AastBrandMark';

interface AuthAndSetupViewProps {
  lang: Language;
  onToggleLang: () => void;
  firebaseReady: boolean;
  authError?: string;
  onRetryInit: () => Promise<void>;
  onSignedIn: () => Promise<void>;
}

const STATIC_BG_STORAGE_KEY = 'aast_login_static_bg';

export function AuthAndSetupView({
  lang,
  onToggleLang,
  firebaseReady,
  authError,
  onRetryInit,
  onSignedIn,
}: AuthAndSetupViewProps) {
  const isAr = lang === 'ar';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resetMode, setResetMode] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [providerDisabledHint, setProviderDisabledHint] = useState(false);
  const [staticBackdrop, setStaticBackdrop] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STATIC_BG_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [parallax, setParallax] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const toggleStaticBackdrop = () => {
    setStaticBackdrop((prev) => {
      const next = !prev;
      if (next) setParallax({ x: 0, y: 0 });
      try {
        localStorage.setItem(STATIC_BG_STORAGE_KEY, String(next));
      } catch {
        // ignore UI preference storage error
      }
      return next;
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (staticBackdrop) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 10;
    const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 10;
    setParallax({ x: Number(nx.toFixed(1)), y: Number(ny.toFixed(1)) });
  };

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

  const pillars = [
    {
      icon: ShieldCheck,
      line1: isAr ? 'آمن' : 'Secure',
      line2: isAr ? 'وموثوق' : '& Reliable',
    },
    {
      icon: Activity,
      line1: isAr ? 'مراقبة' : 'Real-Time',
      line2: isAr ? 'فورية حية' : 'Monitoring',
    },
    {
      icon: Building2,
      line1: isAr ? 'التميّز' : 'Healthcare',
      line2: isAr ? 'الطبي' : 'Excellence',
    },
  ];

  const displayedError = errorMsg || authError || '';
  const CtaArrow = isAr ? ArrowLeft : ArrowRight;

  return (
    <div
      onPointerMove={handlePointerMove}
      onPointerLeave={() => setParallax({ x: 0, y: 0 })}
      className={`relative min-h-screen overflow-x-clip bg-[#041426] text-white flex flex-col justify-between px-4 py-5 sm:px-8 sm:py-6 ${
        staticBackdrop ? 'mcc-static-motion' : ''
      }`}
    >
      {/* Panoramic Twilight Hospital Architecture & Atmospheric Backdrop */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        {/* Blue-hour dusk sky gradient */}
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 70% 55% at 48% 36%, rgba(14, 165, 233, 0.24) 0%, rgba(12, 74, 110, 0.14) 45%, transparent 72%), radial-gradient(ellipse 65% 55% at 12% 20%, rgba(20, 184, 166, 0.2) 0%, transparent 60%), linear-gradient(160deg, #03101e 0%, #07203a 48%, #0b2f4e 100%)',
          }}
        />

        {/* Subtle blueprint lattice */}
        <div
          className="absolute inset-0 mcc-login-grid opacity-40 transition-transform duration-300 ease-out"
          style={{
            transform: staticBackdrop
              ? 'none'
              : `translate3d(${parallax.x * -0.4}px, ${parallax.y * -0.4}px, 0)`,
          }}
        />

        {/* Atmospheric volumetric cyan & indigo glow orbs */}
        <div
          className="mcc-animate-beam-a absolute -top-36 -start-20 w-[520px] h-[520px] rounded-full blur-3xl"
          style={{
            background:
              'radial-gradient(circle, rgba(34, 211, 238, 0.22) 0%, rgba(14, 165, 233, 0.06) 50%, transparent 75%)',
          }}
        />
        <div
          className="mcc-animate-beam-b absolute -bottom-36 -end-20 w-[620px] h-[620px] rounded-full blur-3xl"
          style={{
            background:
              'radial-gradient(circle, rgba(20, 184, 166, 0.2) 0%, rgba(30, 86, 160, 0.14) 50%, transparent 75%)',
          }}
        />

        {/* Architectural Illuminated Glass Hospital Campus SVG Silhouette */}
        <div
          dir="ltr"
          className="absolute inset-0 flex items-end justify-center opacity-80 transition-transform duration-500 ease-out"
          style={{
            transform: staticBackdrop
              ? 'none'
              : `translate3d(${parallax.x * 0.35}px, ${parallax.y * 0.25}px, 0)`,
          }}
        >
          <svg
            viewBox="0 0 1440 760"
            preserveAspectRatio="xMidYMax slice"
            className="w-full h-full object-cover"
          >
            <defs>
              <linearGradient id="hospWingGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#163E66" stopOpacity="0.82" />
                <stop offset="100%" stopColor="#07192E" stopOpacity="0.96" />
              </linearGradient>
              <linearGradient id="atriumGlow" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#FDE68A" stopOpacity="0.7" />
                <stop offset="55%" stopColor="#F59E0B" stopOpacity="0.32" />
                <stop offset="100%" stopColor="#0A233E" stopOpacity="0.1" />
              </linearGradient>
              <linearGradient id="corniceCyan" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.1" />
                <stop offset="35%" stopColor="#38BDF8" stopOpacity="0.88" />
                <stop offset="68%" stopColor="#7DD3FC" stopOpacity="0.95" />
                <stop offset="100%" stopColor="#22D3EE" stopOpacity="0.2" />
              </linearGradient>
              <linearGradient id="courtyardReflect" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#09213A" stopOpacity="0.78" />
                <stop offset="100%" stopColor="#03101F" stopOpacity="0.98" />
              </linearGradient>
            </defs>

            {/* Courtyard ground & wet reflection base */}
            <rect x="0" y="545" width="1440" height="215" fill="url(#courtyardReflect)" />
            <ellipse cx="770" cy="595" rx="340" ry="42" fill="#38BDF8" fillOpacity="0.09" />
            <ellipse cx="835" cy="585" rx="180" ry="26" fill="#FBBF24" fillOpacity="0.12" />

            {/* Left hospital multi-story clinical wing */}
            <polygon points="365,280 655,210 655,548 365,548" fill="url(#hospWingGrad)" />
            {/* Right modern hospital curtain-wall pavilion */}
            <polygon points="655,150 1135,235 1135,548 655,548" fill="url(#hospWingGrad)" />

            {/* Illuminated hospital glass bays (left wing) */}
            {[0, 1, 2, 3, 4].map((col) =>
              [0, 1, 2].map((row) => (
                <rect
                  key={`lw-${col}-${row}`}
                  x={392 + col * 50}
                  y={315 + row * 48 - col * 11}
                  width="36"
                  height="28"
                  rx="2"
                  fill={row === 1 && col % 2 === 0 ? '#7DD3FC' : '#38BDF8'}
                  fillOpacity={row === 1 ? 0.34 : 0.2}
                />
              ))
            )}

            {/* Illuminated hospital glass bays (main pavilion) */}
            {[0, 1, 2, 3, 4, 5, 6].map((col) =>
              [0, 1, 2].map((row) => (
                <rect
                  key={`rw-${col}-${row}`}
                  x={678 + col * 62}
                  y={215 + row * 56 + col * 8}
                  width="46"
                  height="38"
                  rx="2"
                  fill={
                    (col + row) % 3 === 0
                      ? '#BAE6FD'
                      : (col + row) % 2 === 0
                      ? '#38BDF8'
                      : '#1E6091'
                  }
                  fillOpacity={(col + row) % 3 === 0 ? 0.38 : 0.25}
                />
              ))
            )}

            {/* Signature curved glowing cyan architectural cornice */}
            <path
              d="M 358 430 Q 650 385 712 400 L 1140 448"
              fill="none"
              stroke="url(#corniceCyan)"
              strokeWidth="6"
              strokeLinecap="round"
            />
            <path
              d="M 358 438 Q 650 393 712 408 L 1140 456"
              fill="none"
              stroke="#7DD3FC"
              strokeOpacity="0.45"
              strokeWidth="12"
              strokeLinecap="round"
            />

            {/* Main illuminated glass atrium entrance */}
            <rect x="692" y="428" width="290" height="120" rx="3" fill="url(#atriumGlow)" />
            {[0, 1, 2, 3, 4, 5].map((pillar) => (
              <rect
                key={`p-${pillar}`}
                x={692 + pillar * 56}
                y="428"
                width="6"
                height="120"
                fill="#0D2640"
                fillOpacity="0.72"
              />
            ))}

            {/* Subtle Ambulance Emergency Silhouette on Courtyard Apron */}
            <g transform="translate(525, 494)" opacity="0.88">
              <rect x="0" y="10" width="96" height="44" rx="6" fill="#E2E8F0" fillOpacity="0.86" />
              <path d="M96 20 L122 28 L126 54 L96 54 Z" fill="#CBD5E1" fillOpacity="0.85" />
              <rect x="99" y="25" width="18" height="14" rx="2" fill="#0F2C4A" />
              <rect x="8" y="27" width="84" height="8" fill="#EF4444" fillOpacity="0.85" />
              <rect x="42" y="16" width="10" height="26" rx="1" fill="#EF4444" fillOpacity="0.85" />
              <rect x="34" y="24" width="26" height="10" rx="1" fill="#EF4444" fillOpacity="0.85" />
              <rect x="36" y="4" width="22" height="6" rx="2" fill="#38BDF8" />
              <circle cx="26" cy="55" r="9" fill="#091B30" stroke="#94A3B8" strokeWidth="2" />
              <circle cx="105" cy="55" r="9" fill="#091B30" stroke="#94A3B8" strokeWidth="2" />
            </g>

            {/* Courtyard reflection streaks */}
            {[0, 1, 2, 3, 4].map((idx) => (
              <line
                key={`ref-${idx}`}
                x1={715 + idx * 54}
                y1="560"
                x2={715 + idx * 54}
                y2={625 + (idx % 2) * 18}
                stroke="#FDE68A"
                strokeOpacity="0.16"
                strokeWidth="4"
                strokeLinecap="round"
              />
            ))}
          </svg>
        </div>

        {/* Horizon EKG glowing sweep aligned cleanly on hero side in both LTR & RTL */}
        <div className="absolute top-[52%] start-0 w-[40%] h-20 opacity-45">
          <div dir="ltr" className="w-full h-full rtl:scale-x-[-1]">
            <svg viewBox="0 0 460 80" preserveAspectRatio="none" className="w-full h-full">
              <path
                d="M 0 44 L 38 44 L 48 44 L 56 26 L 66 64 L 78 12 L 88 58 L 98 36 L 108 44 L 460 44"
                fill="none"
                stroke="#22D3EE"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="mcc-animate-ekg"
              />
            </svg>
          </div>
        </div>
      </div>

      {/* Top Bar: Minimalist Pill Language Switcher & Motion Control (Matches top-right reference) */}
      <header className="relative z-20 max-w-7xl w-full mx-auto flex items-center justify-end gap-2.5">
        <button
          type="button"
          onClick={toggleStaticBackdrop}
          aria-pressed={staticBackdrop}
          title={
            staticBackdrop
              ? isAr
                ? 'تشغيل حركة الخلفية'
                : 'Enable animated backdrop'
              : isAr
              ? 'إيقاف حركة الخلفية'
              : 'Static backdrop'
          }
          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-full border border-white/15 bg-[#081F36]/75 backdrop-blur-md text-[11px] font-semibold text-slate-300 hover:text-white transition-colors whitespace-nowrap"
        >
          <Sparkles className="w-3.5 h-3.5 text-[#22D3EE]" />
          <span className="hidden sm:inline">
            {staticBackdrop
              ? isAr
                ? 'خلفية متحركة'
                : 'Animate'
              : isAr
              ? 'خلفية هادئة'
              : 'Static'}
          </span>
        </button>

        {/* Reference Bilingual Pill Switcher */}
        <div
          key={`lang-pill-${lang}`}
          className="inline-flex items-center gap-1 p-1 rounded-full bg-[#092038]/85 backdrop-blur-md border border-white/15 shadow-lg"
          role="group"
          aria-label={isAr ? 'تبديل اللغة' : 'Language switcher'}
        >
          <span className="ps-2 pe-1 text-slate-200 flex items-center" aria-hidden="true">
            <Globe className="w-4 h-4 text-[#22D3EE]" />
          </span>
          <button
            type="button"
            onClick={() => {
              if (isAr) onToggleLang();
            }}
            className={`px-3 py-1 min-h-[30px] rounded-full text-xs font-bold ${
              !isAr
                ? 'bg-[#14B8A6] text-white shadow-sm'
                : 'bg-transparent text-slate-200 hover:text-white'
            }`}
          >
            EN
          </button>
          <button
            type="button"
            onClick={() => {
              if (!isAr) onToggleLang();
            }}
            className={`px-3 py-1 min-h-[30px] rounded-full text-xs font-bold ${
              isAr
                ? 'bg-[#14B8A6] text-white shadow-sm'
                : 'bg-transparent text-slate-200 hover:text-white'
            }`}
          >
            عربي
          </button>
        </div>
      </header>

      {/* Main Split Command Portal Matching Reference Geometry */}
      <main className="relative z-10 max-w-7xl w-full mx-auto my-auto py-4 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
        {/* Left / Start: Open Floating Hero Identity + 3 Frosted Pillars */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          className="order-2 lg:order-1 lg:col-span-7 flex flex-col items-center lg:items-start text-center lg:text-start gap-6 pt-3 pb-2 lg:py-2"
        >
          <div className="w-full max-w-md flex flex-col items-center text-center space-y-5">
            <AastBrandMark
              size="lg"
              subtitle={
                isAr
                  ? 'الأكاديمية العربية للعلوم والتكنولوجيا والنقل البحري'
                  : 'Arab Academy for Science, Technology & Maritime Transport'
              }
            />

            <div className="space-y-2 pt-1">
              <h1 className="text-3xl sm:text-4xl xl:text-[42px] font-extrabold tracking-tight leading-[1.12] text-white uppercase drop-shadow-sm">
                {isAr ? (
                  <>
                    نظام مخازن مستشفى
                    <br />
                    الأكاديمية العربية
                  </>
                ) : (
                  <>
                    AAST HOSPITAL
                    <br />
                    INVENTORY
                  </>
                )}
              </h1>
              <p className="text-lg sm:text-xl font-medium text-[#22D3EE] tracking-wide">
                {isAr ? 'مركز القيادة الطبية' : 'Medical Command Center'}
              </p>
            </div>

            <div className="w-56 h-px bg-gradient-to-r from-transparent via-[#38BDF8]/45 to-transparent" />

            <p className="text-sm font-medium text-slate-200/90 tracking-wide">
              {isAr ? 'مخزون ذكي . رعاية أفضل' : 'Smart Inventory . Better Care'}
            </p>
          </div>

          {/* Bottom-Left 3 Translucent Compact Feature Pills */}
          <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 w-full max-w-[460px]">
            {pillars.map((p, idx) => {
              const Icon = p.icon;
              return (
                <div
                  key={idx}
                  className="rounded-xl bg-[#071D34]/68 backdrop-blur-md border border-white/12 px-3 py-3.5 flex flex-col items-center justify-center text-center gap-2 shadow-lg"
                >
                  <Icon className="w-5 h-5 text-[#22D3EE]" />
                  <div className="text-[11px] sm:text-xs font-medium text-slate-200 leading-tight">
                    <p>{p.line1}</p>
                    <p className="text-slate-300/90">{p.line2}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </motion.section>

        {/* Right / End: Dark Frosted Translucent Glass Sign-In Card */}
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
          className="order-1 lg:order-2 lg:col-span-5 flex justify-center lg:justify-end"
        >
          <div className="w-full max-w-[420px] rounded-2xl border border-[#38BDF8]/25 bg-[#071D34]/82 backdrop-blur-xl text-white shadow-[0_24px_64px_rgba(2,8,20,0.72)] p-6 sm:p-8">
            {!firebaseReady ? (
              <div className="space-y-5">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-300 border border-amber-400/30 flex items-center justify-center shrink-0">
                    <WifiOff className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold text-white">
                      {isAr
                        ? 'الخدمة غير متاحة مؤقتًا'
                        : 'Service Temporarily Unavailable'}
                    </h2>
                    <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                      {isAr
                        ? 'تعذر الاتصال بخدمة Firebase في الوقت الحالي. يرجى المحاولة مجددًا أو التواصل مع إدارة تقنية المعلومات بالمستشفى.'
                        : 'Unable to establish a connection with Firebase right now. Please try again or contact hospital IT administration.'}
                    </p>
                  </div>
                </div>

                {displayedError && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-xl bg-red-500/15 border border-red-400/30 text-red-200 text-xs flex items-start gap-2"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
                    <span>{displayedError}</span>
                  </div>
                )}

                <button
                  type="button"
                  disabled={retrying}
                  onClick={handleRetryConnection}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[46px] rounded-xl mcc-cyan-cta text-sm font-bold disabled:opacity-60 transition-all"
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
              <div className="space-y-5">
                {/* Top Card Identity Matching Reference */}
                <div className="flex flex-col items-center text-center">
                  <AastEkgGlyph className="w-28 h-8 mb-1" />
                  <h2 className="text-xl font-bold text-white tracking-tight">
                    {isAr ? 'مخازن مستشفى الأكاديمية' : 'AAST Hospital Inventory'}
                  </h2>
                  <p className="text-xs text-[#7DD3FC]/90 font-medium mt-0.5">
                    {isAr ? 'مركز القيادة الطبية' : 'Medical Command Center'}
                  </p>

                  <h3 className="text-base font-bold text-white mt-5">
                    {resetMode
                      ? isAr
                        ? 'استعادة كلمة المرور'
                        : 'Reset Password'
                      : isAr
                      ? 'مرحبًا بعودتك'
                      : 'Welcome Back'}
                  </h3>
                  <p className="text-xs text-slate-300/80 mt-1">
                    {resetMode
                      ? isAr
                        ? 'أدخل بريدك المؤسسي لإرسال رابط إعادة التعيين'
                        : 'Enter your institutional email to receive a reset link'
                      : isAr
                      ? 'سجّل الدخول للوصول إلى لوحة إدارة المخازن'
                      : 'Sign in to access your inventory dashboard'}
                  </p>
                </div>

                {displayedError && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-xl bg-red-500/15 border border-red-400/35 text-red-100 text-xs flex items-start gap-2.5"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
                    <div className="space-y-1.5 min-w-0">
                      <p>{displayedError}</p>
                      {providerDisabledHint && firebaseConfig.projectId && (
                        <p className="text-[11px] text-red-200 break-all font-mono-tabular">
                          {isAr ? 'رابط التفعيل المباشر: ' : 'Firebase Console: '}
                          <a
                            href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline font-semibold text-[#7DD3FC]"
                          >
                            {`https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`}
                          </a>
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {resetSent && (
                  <div
                    role="status"
                    className="p-3.5 rounded-xl bg-teal-500/15 border border-teal-400/35 text-teal-100 text-xs flex items-start gap-2.5"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-teal-300" />
                    <span>
                      {isAr
                        ? 'تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني إن كان مسجلاً.'
                        : 'If the email is registered, a password reset link has been sent to your inbox.'}
                    </span>
                  </div>
                )}

                <form onSubmit={handleLogin} className="space-y-3.5">
                  <div>
                    <label htmlFor="login-email" className="sr-only">
                      {isAr ? 'البريد الإلكتروني' : 'Email Address'}
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-300/80 absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                      <input
                        id="login-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={isAr ? 'البريد الإلكتروني' : 'Email Address'}
                        className="w-full ps-10 pe-3.5 py-2.5 min-h-[46px] text-sm rounded-xl mcc-glass-input transition-colors"
                      />
                    </div>
                  </div>

                  {!resetMode && (
                    <div className="space-y-1.5">
                      <label htmlFor="login-password" className="sr-only">
                        {isAr ? 'كلمة المرور' : 'Password'}
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-300/80 absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                        <input
                          id="login-password"
                          type={showPassword ? 'text' : 'password'}
                          required
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={isAr ? 'كلمة المرور' : 'Password'}
                          className="w-full ps-10 pe-11 py-2.5 min-h-[46px] text-sm rounded-xl mcc-glass-input transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={
                            showPassword
                              ? isAr
                                ? 'إخفاء كلمة المرور'
                                : 'Hide password'
                              : isAr
                              ? 'إظهار كلمة المرور'
                              : 'Show password'
                          }
                          aria-pressed={showPassword}
                          className="absolute top-1/2 -translate-y-1/2 end-1.5 w-9 h-9 rounded-lg flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
                        >
                          {showPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>

                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            setResetMode(true);
                            setErrorMsg('');
                            setResetSent(false);
                          }}
                          className="text-xs font-medium text-[#7DD3FC] hover:text-[#22D3EE] hover:underline py-0.5"
                        >
                          {isAr ? 'نسيت كلمة المرور؟' : 'Forgot password?'}
                        </button>
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[46px] rounded-xl mcc-cyan-cta text-sm font-bold disabled:opacity-60 transition-all"
                  >
                    {submitting && (
                      <span className="w-4 h-4 border-2 border-[#041426]/40 border-t-[#041426] rounded-full animate-spin" />
                    )}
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
                          ? 'جاري التحقق والدخول...'
                          : 'Authenticating...'
                        : isAr
                        ? 'تسجيل الدخول'
                        : 'Sign In'}
                    </span>
                    {!submitting && <CtaArrow className="w-4 h-4" />}
                  </button>

                  {resetMode && (
                    <button
                      type="button"
                      onClick={() => {
                        setResetMode(false);
                        setErrorMsg('');
                        setResetSent(false);
                      }}
                      className="w-full text-center text-xs font-semibold text-slate-300 hover:text-white py-1.5"
                    >
                      {isAr ? 'العودة إلى تسجيل الدخول' : 'Back to Sign In'}
                    </button>
                  )}
                </form>

                {/* Institutional Crest Footer inside card matching reference */}
                <div className="pt-4 border-t border-white/10 flex flex-col items-center text-center gap-1.5">
                  <AastAcademyCrest className="w-9 h-9" />
                  <p className="text-[11px] text-slate-300/80 leading-tight">
                    {isAr
                      ? 'الأكاديمية العربية للعلوم والتكنولوجيا والنقل البحري'
                      : 'Arab Academy for Science, Technology & Maritime Transport'}
                  </p>
                </div>
              </div>
            )}
          </div>
        </motion.section>
      </main>

      <div className="relative z-10 h-2" aria-hidden="true" />
    </div>
  );
}
