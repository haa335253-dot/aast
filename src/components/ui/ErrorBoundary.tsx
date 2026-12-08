import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { extractFirebaseErrorDetails, formatFirebaseError } from '../../lib/firebaseError';

interface ErrorBoundaryState {
  hasError: boolean;
  friendlyMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, friendlyMessage: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const isAr =
      typeof document !== 'undefined' ? document.documentElement.lang !== 'en' : true;
    const msg = error?.message || '';
    const isChunkError =
      msg.includes('Failed to fetch dynamically imported module') ||
      msg.includes('Importing a module script failed') ||
      msg.includes('Loading chunk');
    if (isChunkError) {
      return {
        hasError: true,
        friendlyMessage: isAr
          ? 'تم تحديث ملفات النظام في الخادم. يرجى إعادة تحميل الصفحة لتحميل النسخة الأحدث.'
          : 'Application modules were updated on the server. Please reload the page to load the latest version.',
      };
    }
    const details = extractFirebaseErrorDetails(error);
    const hasStructured = Boolean(details.path || details.code || details.operationType);
    return {
      hasError: true,
      friendlyMessage: hasStructured
        ? formatFirebaseError(error, isAr ? 'ar' : 'en')
        : '',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[AAST ERP UI ErrorBoundary]', error, info.componentStack);
  }

  handleReload = (): void => {
    window.location.reload();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isAr =
      typeof document !== 'undefined' ? document.documentElement.lang !== 'en' : true;

    return (
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6"
      >
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-sm">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900">
                {isAr
                  ? 'حدث خطأ غير متوقع في واجهة النظام'
                  : 'An Unexpected Interface Error Occurred'}
              </h1>
              <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                {this.state.friendlyMessage ||
                  (isAr
                    ? 'لم تتأثر بياناتك المحفوظة في قاعدة البيانات. يمكنك إعادة تحميل الصفحة للمتابعة بأمان.'
                    : 'Your saved database records were not affected. Reload the page to continue safely.')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={this.handleReload}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg bg-[#0F3D5E] text-white text-sm font-semibold hover:bg-[#0B2D46] transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
            <span>{isAr ? 'إعادة تحميل الصفحة' : 'Reload Application'}</span>
          </button>
        </div>
      </div>
    );
  }
}
