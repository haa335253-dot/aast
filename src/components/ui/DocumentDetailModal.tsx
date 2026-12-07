import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { FileText, History, Paperclip, Printer, X } from 'lucide-react';
import type { ReceiptAttachment } from '../../types/erp';
import type { Language } from '../../lib/i18n';
import { openPrivateAttachment } from '../../lib/attachments';
import { StatusBadge, type StatusBadgeDomain } from './StatusBadge';
import { DocumentTimeline, type TimelineStep } from './DocumentTimeline';

export interface DocumentMetadataItem {
  label: string;
  value: string | React.ReactNode;
  mono?: boolean;
}

interface DocumentDetailModalProps {
  open: boolean;
  lang: Language;
  supabase?: SupabaseClient | null;
  title: string;
  documentNumber: string;
  statusDomain: StatusBadgeDomain;
  status: string;
  metadata: DocumentMetadataItem[];
  timeline?: TimelineStep[];
  rejectionReason?: string | null;
  notes?: string | null;
  attachments?: ReceiptAttachment[];
  historyContent?: React.ReactNode;
  printLabel?: string;
  onPrint?: () => void;
  footerActions?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}

export function DocumentDetailModal({
  open,
  lang,
  supabase,
  title,
  documentNumber,
  statusDomain,
  status,
  metadata,
  timeline,
  rejectionReason,
  notes,
  attachments,
  historyContent,
  printLabel,
  onPrint,
  footerActions,
  onClose,
  children,
}: DocumentDetailModalProps) {
  const [activeTab, setActiveTab] = useState<'details' | 'history'>('details');
  const isAr = lang === 'ar';

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 no-print"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0 bg-white">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <h3 className="text-base sm:text-lg font-bold text-slate-900 truncate">{title}</h3>
            <span className="font-mono-tabular text-sm font-bold text-[#0F3D5E] bg-[#EFF6FF] border border-[#BFDBFE] px-2.5 py-0.5 rounded-md">
              {documentNumber}
            </span>
            <StatusBadge domain={statusDomain} status={status} lang={lang} />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onPrint && (
              <button
                type="button"
                onClick={onPrint}
                className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Printer className="w-4 h-4 text-[#0F3D5E]" />
                <span>{printLabel || (isAr ? 'طباعة / PDF رسمي' : 'Official Print / PDF')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 min-h-[40px] min-w-[40px] rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center"
              aria-label={isAr ? 'إغلاق' : 'Close'}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Optional Details / History Tabs */}
        {historyContent && (
          <div className="px-6 border-b border-slate-200 bg-slate-50/70 flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('details')}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                activeTab === 'details'
                  ? 'border-[#0F3D5E] text-[#0F3D5E]'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{isAr ? 'تفاصيل المستند والأصناف' : 'Document Details'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                activeTab === 'history'
                  ? 'border-[#0F3D5E] text-[#0F3D5E]'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>{isAr ? 'سجل الاعتماد والتدقيق' : 'Approval & Audit History'}</span>
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {activeTab === 'history' && historyContent ? (
            historyContent
          ) : (
            <>
              {/* Metadata summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4 rounded-xl border border-slate-200 bg-slate-50/60">
                {metadata.map((item, idx) => (
                  <div key={idx} className="min-w-0">
                    <p className="text-xs text-slate-500 mb-0.5">{item.label}</p>
                    <div
                      className={`text-sm font-semibold text-slate-900 truncate ${
                        item.mono ? 'font-mono-tabular' : ''
                      }`}
                    >
                      {item.value}
                    </div>
                  </div>
                ))}
              </div>

              {timeline && timeline.length > 0 && <DocumentTimeline steps={timeline} />}

              {rejectionReason && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                  <span className="font-bold">{isAr ? 'سبب الرفض / العكس: ' : 'Reason: '}</span>
                  <span>{rejectionReason}</span>
                </div>
              )}

              {notes && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/50 px-4 py-3 text-sm text-slate-700">
                  <span className="font-semibold text-slate-900">{isAr ? 'ملاحظات: ' : 'Notes: '}</span>
                  <span>{notes}</span>
                </div>
              )}

              {children}

              {attachments && attachments.length > 0 && supabase && (
                <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
                  <h4 className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <Paperclip className="w-3.5 h-3.5" />
                    <span>
                      {isAr ? 'المرفقات' : 'Attachments'} ({attachments.length})
                    </span>
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {attachments.map((att, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => openPrivateAttachment(supabase, att)}
                        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-[#EFF6FF] hover:border-[#BFDBFE] text-xs font-medium text-slate-700 transition-colors"
                      >
                        <Paperclip className="w-3.5 h-3.5 text-[#1E56A0]" />
                        <span className="truncate max-w-[220px]">{att.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
          >
            {isAr ? 'إغلاق' : 'Close'}
          </button>
          <div className="flex flex-wrap items-center gap-2">{footerActions}</div>
        </div>
      </div>
    </div>
  );
}
