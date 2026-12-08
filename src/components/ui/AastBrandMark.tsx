import React from 'react';

interface AastBrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
  subtitle?: string;
  className?: string;
}

export function AastBrandMark({
  size = 'md',
  subtitle,
  className = '',
}: AastBrandMarkProps) {
  const dims =
    size === 'lg'
      ? { svg: 'w-44 h-12', text: 'text-3xl', sub: 'text-[11px]' }
      : size === 'sm'
      ? { svg: 'w-28 h-8', text: 'text-xl', sub: 'text-[10px]' }
      : { svg: 'w-32 h-9', text: 'text-2xl', sub: 'text-[11px]' };

  return (
    <div className={`flex flex-col items-center text-center select-none ${className}`}>
      <div dir="ltr" className="relative flex flex-col items-center">
        <svg
          viewBox="0 0 180 42"
          className={dims.svg}
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="aastArcGrad" x1="0%" y1="50%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#38BDF8" />
              <stop offset="55%" stopColor="#22D3EE" />
              <stop offset="100%" stopColor="#2DD4BF" />
            </linearGradient>
          </defs>
          <path
            d="M 14 34 C 48 6, 122 2, 166 26"
            fill="none"
            stroke="url(#aastArcGrad)"
            strokeWidth="4.2"
            strokeLinecap="round"
          />
          <path
            d="M 28 38 C 60 15, 118 12, 152 29"
            fill="none"
            stroke="#7DD3FC"
            strokeOpacity="0.65"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
        <span
          className={`-mt-3 font-extrabold tracking-wider text-white leading-none ${dims.text}`}
          style={{ fontFamily: 'var(--font-en)' }}
        >
          AAST
        </span>
      </div>
      {subtitle && (
        <span className={`mt-1 text-slate-300/90 font-medium leading-tight ${dims.sub}`}>
          {subtitle}
        </span>
      )}
    </div>
  );
}

export function AastEkgGlyph({ className = 'w-28 h-8' }: { className?: string }) {
  return (
    <div dir="ltr" className="flex items-center justify-center" aria-hidden="true">
      <svg viewBox="0 0 160 40" className={className}>
        <defs>
          <linearGradient id="ekgLineGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#22D3EE" stopOpacity="0" />
            <stop offset="25%" stopColor="#22D3EE" stopOpacity="0.95" />
            <stop offset="75%" stopColor="#2DD4BF" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#2DD4BF" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M 4 22 L 48 22 L 57 22 L 64 14 L 71 31 L 79 6 L 87 34 L 94 17 L 101 22 L 156 22"
          fill="none"
          stroke="url(#ekgLineGrad)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export function AastAcademyCrest({ className = 'w-9 h-9' }: { className?: string }) {
  return (
    <div dir="ltr" className="flex items-center justify-center" aria-hidden="true">
      <svg viewBox="0 0 64 64" className={className} fill="none">
        <circle cx="32" cy="32" r="27" stroke="rgba(226,232,240,0.45)" strokeWidth="1.5" />
        <circle cx="32" cy="32" r="21" stroke="rgba(56,189,248,0.45)" strokeWidth="1.2" />
        <path
          d="M16 41 C20 49, 44 49, 48 41"
          stroke="rgba(226,232,240,0.75)"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <path
          d="M22 36 L22 25 L32 18 L42 25 L42 36"
          stroke="#E2E8F0"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path
          d="M32 18 L32 39 M25 30 L39 30"
          stroke="#38BDF8"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <path
          d="M14 27 C14 34, 17 39, 21 43 M50 27 C50 34, 47 39, 43 43"
          stroke="rgba(226,232,240,0.6)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}
