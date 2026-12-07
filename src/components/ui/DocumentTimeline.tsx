import { CheckCircle2, Clock, XCircle } from 'lucide-react';

export interface TimelineStep {
  key: string;
  label: string;
  state: 'completed' | 'current' | 'rejected' | 'upcoming';
  actor?: string | null;
  timestamp?: string | null;
}

export function DocumentTimeline({ steps }: { steps: TimelineStep[] }) {
  return (
    <div className="bg-slate-50/80 rounded-xl border border-slate-200 p-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {steps.map((step, idx) => {
          const isCompleted = step.state === 'completed';
          const isCurrent = step.state === 'current';
          const isRejected = step.state === 'rejected';

          const badgeClass = isCompleted
            ? 'bg-teal-600 text-white border-teal-600'
            : isCurrent
            ? 'bg-[#1E56A0] text-white border-[#1E56A0]'
            : isRejected
            ? 'bg-red-600 text-white border-red-600'
            : 'bg-white text-slate-400 border-slate-300';

          const Icon = isCompleted ? CheckCircle2 : isRejected ? XCircle : Clock;

          return (
            <div key={step.key} className="flex items-start gap-2.5 min-w-0">
              <div className={`w-7 h-7 rounded-full border flex items-center justify-center shrink-0 mt-0.5 ${badgeClass}`}>
                {step.state === 'upcoming' ? (
                  <span className="text-[11px] font-mono-tabular font-bold">{idx + 1}</span>
                ) : (
                  <Icon className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0">
                <p
                  className={`text-xs font-bold truncate ${
                    step.state === 'upcoming' ? 'text-slate-400' : 'text-slate-900'
                  }`}
                >
                  {step.label}
                </p>
                {step.actor && <p className="text-[11px] text-slate-600 truncate">{step.actor}</p>}
                {step.timestamp && (
                  <p className="text-[11px] text-slate-500 font-mono-tabular truncate">
                    {step.timestamp.slice(0, 16).replace('T', ' ')}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
