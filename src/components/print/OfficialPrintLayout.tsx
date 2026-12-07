import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, FileDown, Printer, X } from 'lucide-react';
import { DRAFT_WATERMARK_AR } from '../../lib/printDocumentLogic';

export interface SignatureBoxConfig {
  title: string;
}

interface OfficialPrintLayoutProps {
  orientation?: 'portrait' | 'landscape';
  isDraft?: boolean;
  canPrint?: boolean;
  canExportPdf?: boolean;
  onPrint: () => void | Promise<void>;
  onExportPdf: () => void | Promise<void>;
  onClose: () => void;
  toolbarTitle?: string;
  signatureBoxes?: SignatureBoxConfig[];
  footerNote?: string;
  children: React.ReactNode;
}

export function OfficialPrintLayout({
  orientation = 'portrait',
  isDraft = false,
  canPrint = true,
  canExportPdf = true,
  onPrint,
  onExportPdf,
  onClose,
  toolbarTitle,
  signatureBoxes,
  footerNote,
  children,
}: OfficialPrintLayoutProps) {
  const [pdfBusy, setPdfBusy] = useState(false);

  const handlePrintClick = async () => {
    await onPrint();
    window.print();
  };

  const handlePdfClick = async () => {
    setPdfBusy(true);
    try {
      await onExportPdf();
    } finally {
      setPdfBusy(false);
    }
  };

  const portalTarget =
    typeof document !== 'undefined'
      ? document.getElementById('official-print-root') ?? document.body
      : null;

  const content = (
    <div
      className="fixed inset-0 z-[70] bg-slate-900/60 overflow-y-auto p-3 sm:p-6 official-print-backdrop"
      dir="rtl"
    >
      <div className="mx-auto space-y-3 official-print-shell" style={{ maxWidth: orientation === 'landscape' ? '297mm' : '210mm' }}>
        {/* Action Toolbar (Hidden when printing) */}
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm no-print">
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-bold text-[#0F3D5E]">
              {toolbarTitle || 'معاينة المستند الرسمي للطباعة (A4)'}
            </span>
            {isDraft && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-800 text-xs font-bold">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>{DRAFT_WATERMARK_AR}</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canPrint && (
              <button
                type="button"
                onClick={handlePrintClick}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46]"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة</span>
              </button>
            )}
            {canExportPdf && (
              <button
                type="button"
                disabled={pdfBusy}
                onClick={handlePdfClick}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0D9488] text-white text-xs font-semibold hover:bg-[#0F766E] disabled:opacity-60"
              >
                <FileDown className="w-4 h-4" />
                <span>{pdfBusy ? 'جاري التصدير...' : 'تصدير PDF'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <X className="w-4 h-4" />
              <span>إغلاق</span>
            </button>
          </div>
        </div>

        {/* Official A4 Paper Sheet */}
        <div
          className={`official-print-sheet ${
            orientation === 'landscape'
              ? 'official-print-sheet--landscape'
              : 'official-print-sheet--portrait'
          } bg-white border border-slate-200 shadow-lg rounded-lg p-6 sm:p-8 mx-auto`}
        >
          {/* Draft Watermark Layer */}
          {isDraft && (
            <div
              aria-hidden="true"
              className="pointer-events-none select-none fixed inset-0 flex items-center justify-center z-10 opacity-15 print:fixed"
            >
              <div className="-rotate-24 border-4 border-rose-700/60 px-10 py-4 rounded-xl text-rose-800 text-4xl font-extrabold tracking-wide whitespace-nowrap">
                {DRAFT_WATERMARK_AR}
              </div>
            </div>
          )}

          <div className="relative z-20 space-y-4">
            {children}

            {/* Blank Handwritten Signature Blocks */}
            {signatureBoxes && signatureBoxes.length > 0 && (
              <section className="signature-blocks-row pt-4 mt-4 border-t border-slate-300">
                <div
                  className={`grid gap-4 ${
                    signatureBoxes.length === 2 ? 'grid-cols-2' : 'grid-cols-3'
                  }`}
                >
                  {signatureBoxes.map((box, idx) => (
                    <div
                      key={idx}
                      className="border border-slate-300 rounded-lg p-3 bg-white min-h-[108px] flex flex-col justify-between"
                    >
                      <p className="text-xs font-bold text-[#0F3D5E] text-center border-b border-slate-200 pb-1.5">
                        {box.title}
                      </p>
                      <div className="space-y-2.5 pt-2 text-[11px] text-slate-600">
                        <div className="flex items-center justify-between gap-2">
                          <span>الاسم:</span>
                          <span className="flex-1 border-b border-dotted border-slate-400 h-3" />
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span>التوقيع:</span>
                          <span className="flex-1 border-b border-dotted border-slate-400 h-3" />
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span>التاريخ والختم:</span>
                          <span className="flex-1 border-b border-dotted border-slate-400 h-3" />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Institutional Print Footer */}
            <footer className="pt-3 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-500">
              <span>
                {footerNote ||
                  'مستند رسمي صادر عن نظام إدارة مخازن مستشفى الأكاديمية العربية للعلوم والتكنولوجيا والنقل البحري'}
              </span>
              <span className="font-mono-tabular">AHIMS · A4 Official Document</span>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );

  return portalTarget ? createPortal(content, portalTarget) : content;
}
