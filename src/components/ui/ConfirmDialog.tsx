import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import type { Language } from '../../lib/i18n';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  variant?: 'primary' | 'danger' | 'warning';
  requireReason?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  initialReason?: string;
  busy?: boolean;
  lang: Language;
  onCancel: () => void;
  onConfirm: (reason: string) => void | Promise<void>;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  variant = 'primary',
  requireReason = false,
  reasonLabel,
  reasonPlaceholder,
  initialReason = '',
  busy = false,
  lang,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const [reason, setReason] = useState(initialReason);
  const [touched, setTouched] = useState(false);
  const isAr = lang === 'ar';

  useEffect(() => {
    if (open) {
      setReason(initialReason);
      setTouched(false);
    }
  }, [open, initialReason]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const missingReason = requireReason && !reason.trim();
  const Icon = variant === 'danger' ? AlertTriangle : variant === 'warning' ? AlertTriangle : Info;
  const iconBoxClass =
    variant === 'danger'
      ? 'bg-red-50 text-red-600 border-red-200'
      : variant === 'warning'
      ? 'bg-amber-50 text-amber-600 border-amber-200'
      : 'bg-[#EFF6FF] text-[#1E56A0] border-[#BFDBFE]';
  const confirmBtnClass =
    variant === 'danger'
      ? 'bg-red-600 hover:bg-red-700 text-white'
      : variant === 'warning'
      ? 'bg-amber-600 hover:bg-amber-700 text-white'
      : 'bg-[#0F3D5E] hover:bg-[#0B2D46] text-white';

  return (
    <div
      className="fixed inset-0 z-50 bg-[#061829]/60 backdrop-blur-[2px] flex items-center justify-center p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="bg-white rounded-2xl border border-[#DCE4EE] shadow-2xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-[#DCE4EE] bg-[#F8FAFD] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${iconBoxClass}`}>
              <Icon className="w-4 h-4" />
            </div>
            <h3 id="confirm-dialog-title" className="text-base font-bold text-slate-900 truncate">
              {title}
            </h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-50"
            aria-label={isAr ? 'إغلاق' : 'Close'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-sm text-slate-700 leading-relaxed">{message}</p>

          {requireReason && (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                {reasonLabel || (isAr ? 'السبب / المبرر (إلزامي)' : 'Reason (Required)')}
              </label>
              <textarea
                rows={3}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setTouched(true);
                }}
                placeholder={
                  reasonPlaceholder ||
                  (isAr ? 'أدخل السبب بوضوح للتوثيق في سجل التدقيق...' : 'Enter clear reason for audit trail...')
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E56A0] focus:outline-none"
              />
              {touched && missingReason && (
                <p className="text-xs font-medium text-red-600">
                  {isAr ? 'يرجى كتابة السبب قبل المتابعة.' : 'Please provide a reason before confirming.'}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-4 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
          >
            {cancelLabel || (isAr ? 'إلغاء' : 'Cancel')}
          </button>
          <button
            type="button"
            disabled={busy || missingReason}
            onClick={() => {
              if (missingReason) {
                setTouched(true);
                return;
              }
              onConfirm(reason.trim());
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap ${confirmBtnClass}`}
          >
            {busy ? (
              <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
            ) : (
              <CheckCircle2 className="w-4 h-4" />
            )}
            <span>{confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
