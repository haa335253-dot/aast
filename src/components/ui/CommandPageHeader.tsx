import React from 'react';

interface CommandPageHeaderStat {
  label: string;
  value: string | number;
  tone?: 'default' | 'teal' | 'amber' | 'danger' | 'blue';
}

interface CommandPageHeaderProps {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  subtitle: string;
  stats?: CommandPageHeaderStat[];
  actions?: React.ReactNode;
}

const STAT_VALUE_TONE: Record<NonNullable<CommandPageHeaderStat['tone']>, string> = {
  default: 'text-slate-900',
  teal: 'text-[#0D9488]',
  amber: 'text-amber-700',
  danger: 'text-red-700',
  blue: 'text-[#1E56A0]',
};

export function CommandPageHeader({
  icon: Icon,
  title,
  subtitle,
  stats = [],
  actions,
}: CommandPageHeaderProps) {
  return (
    <header className="mcc-card px-5 py-4 flex flex-wrap items-center justify-between gap-4 no-print">
      <div className="flex items-start gap-3.5 min-w-0">
        <div className="w-10 h-10 rounded-xl bg-[#0B243B] text-[#38BDF8] flex items-center justify-center shrink-0">
          <Icon className="w-5 h-5" />
        </div>
        <div className="min-w-0 space-y-0.5">
          <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">{title}</h2>
          <p className="text-xs text-slate-500 leading-relaxed">{subtitle}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 sm:gap-5 shrink-0">
        {stats.length > 0 && (
          <div className="flex flex-wrap items-center gap-4 border-e border-slate-200 pe-4 last:border-e-0 last:pe-0">
            {stats.map((st, idx) => (
              <div key={idx} className="min-w-0">
                <p className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
                  {st.label}
                </p>
                <p
                  className={`text-sm font-bold font-mono-tabular whitespace-nowrap ${
                    STAT_VALUE_TONE[st.tone || 'default']
                  }`}
                >
                  {st.value}
                </p>
              </div>
            ))}
          </div>
        )}
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
