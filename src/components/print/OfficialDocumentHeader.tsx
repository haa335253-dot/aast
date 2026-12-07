import { Upload } from 'lucide-react';
import { OFFICIAL_HOSPITAL_HEADER_AR } from '../../lib/printDocumentLogic';

interface OfficialDocumentHeaderProps {
  hospitalLogoDataUrl?: string | null;
  docNumberLabel: string;
  docNumberValue: string;
  docDateLabel: string;
  docDateValue: string;
  printTimestamp: string;
  documentTitleAr: string;
  documentSubtitle?: string;
  canUploadLogo?: boolean;
}

export function OfficialDocumentHeader({
  hospitalLogoDataUrl,
  docNumberLabel,
  docNumberValue,
  docDateLabel,
  docDateValue,
  printTimestamp,
  documentTitleAr,
  documentSubtitle,
  canUploadLogo,
}: OfficialDocumentHeaderProps) {
  return (
    <header className="space-y-3 mb-4" dir="rtl">
      <div className="grid grid-cols-3 items-center gap-4 border-b-2 border-[#0F3D5E] pb-3">
        {/* RIGHT SIDE – Exact 3 Institutional Lines (Arabic RTL, Right-Aligned) */}
        <div className="text-right space-y-0.5 leading-snug">
          <p className="text-xs font-bold text-[#0F3D5E]">{OFFICIAL_HOSPITAL_HEADER_AR[0]}</p>
          <p className="text-xs font-semibold text-slate-800">{OFFICIAL_HOSPITAL_HEADER_AR[1]}</p>
          <p className="text-xs font-bold text-slate-900">{OFFICIAL_HOSPITAL_HEADER_AR[2]}</p>
        </div>

        {/* CENTER – Exact Uploaded Hospital Logo (Aspect Ratio Preserved, Never Fabricated) */}
        <div className="flex items-center justify-center min-h-[72px] px-2">
          {hospitalLogoDataUrl ? (
            <img
              src={hospitalLogoDataUrl}
              alt="شعار مستشفى الأكاديمية العربية"
              className="max-h-20 max-w-full w-auto h-auto object-contain mx-auto"
            />
          ) : (
            <div className="border border-dashed border-slate-300 rounded-lg px-3 py-2 text-center bg-slate-50/70">
              <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600">
                <Upload className="w-3.5 h-3.5 text-slate-500 no-print" />
                <span>لم يتم رفع شعار المستشفى الرسمي</span>
              </div>
              {canUploadLogo && (
                <p className="text-[10px] text-slate-500 mt-0.5 no-print">
                  يرجى رفع الشعار الرسمي من شاشة الإعدادات
                </p>
              )}
            </div>
          )}
        </div>

        {/* LEFT SIDE – Document Metadata */}
        <div className="text-left space-y-1 text-[11px] leading-snug" dir="rtl">
          <div className="flex items-center justify-end gap-1.5">
            <span className="text-slate-600">{docNumberLabel}:</span>
            <span className="font-mono-tabular font-bold text-[#0F3D5E]" dir="ltr">
              {docNumberValue}
            </span>
          </div>
          <div className="flex items-center justify-end gap-1.5">
            <span className="text-slate-600">{docDateLabel}:</span>
            <span className="font-mono-tabular font-semibold text-slate-900" dir="ltr">
              {docDateValue}
            </span>
          </div>
          <div className="flex items-center justify-end gap-1.5">
            <span className="text-slate-500">وقت الطباعة:</span>
            <span className="font-mono-tabular text-slate-700" dir="ltr">
              {printTimestamp}
            </span>
          </div>
        </div>
      </div>

      {/* Centered Official Document Title */}
      <div className="text-center pt-1">
        <h1 className="text-xl font-bold text-[#0F3D5E] tracking-tight">{documentTitleAr}</h1>
        {documentSubtitle && (
          <p className="text-xs text-slate-600 mt-0.5">{documentSubtitle}</p>
        )}
      </div>
    </header>
  );
}
