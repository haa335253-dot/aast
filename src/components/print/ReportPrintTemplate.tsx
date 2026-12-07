import type { SupabaseClient } from '@supabase/supabase-js';
import type { UserProfile } from '../../types/erp';
import { resolveReportPageOrientation } from '../../lib/printDocumentLogic';
import {
  exportOfficialPdf,
  recordPrintAuditEvent,
  type OfficialPdfDocumentSpec,
} from '../../lib/pdfExportService';
import { hasPermission } from '../../lib/permissions';
import { OfficialDocumentHeader } from './OfficialDocumentHeader';
import { OfficialPrintLayout } from './OfficialPrintLayout';

export interface OfficialReportPrintInput {
  reportId: string;
  reportTitleAr: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  dateRangeLabel: string;
  departmentLabel: string;
  categoryLabel: string;
  searchLabel?: string;
}

export function buildReportPdfSpec(
  input: OfficialReportPrintInput,
  hospitalLogoDataUrl?: string | null
): OfficialPdfDocumentSpec {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);
  const ts = now.toISOString().slice(0, 16).replace('T', ' ');
  const orientation = resolveReportPageOrientation(input.headers.length, input.reportId);

  const metaPairs = [
    { label: 'الفترة الزمنية', value: input.dateRangeLabel },
    { label: 'القسم', value: input.departmentLabel },
    { label: 'التصنيف', value: input.categoryLabel },
    { label: 'عدد السجلات المطابقة', value: String(input.rows.length) },
  ];
  if (input.searchLabel) {
    metaPairs.push({ label: 'تصفية البحث', value: input.searchLabel });
  }

  return {
    docCategory: 'report',
    filenameType: `Report_${input.reportId}`,
    titleAr: input.reportTitleAr,
    docNumberLabel: 'كود التقرير',
    docNumberValue: `RPT-${input.reportId.toUpperCase()}`,
    docDateLabel: 'تاريخ الإصدار',
    docDateValue: dateStr,
    printTimestamp: ts,
    orientation,
    isDraft: false,
    hospitalLogoDataUrl,
    metaPairs,
    table: {
      headers: input.headers,
      rows: input.rows,
    },
    signatureBlocks: [
      { title: 'إعداد أمين المخزن' },
      { title: 'مراجعة التدقيق / الرقابة' },
      { title: 'اعتماد مدير المخازن' },
    ],
    footerNote: 'تقرير رسمي صادر من نظام إدارة مخازن مستشفى الأكاديمية العربية',
  };
}

interface ReportPrintModalProps {
  supabase: SupabaseClient;
  userProfile: UserProfile;
  reportInput: OfficialReportPrintInput;
  hospitalLogoDataUrl?: string | null;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
  onClose: () => void;
}

export function ReportPrintModal({
  supabase,
  userProfile,
  reportInput,
  hospitalLogoDataUrl,
  onNotify,
  onClose,
}: ReportPrintModalProps) {
  const spec = buildReportPdfSpec(reportInput, hospitalLogoDataUrl);
  const canPrint = hasPermission(userProfile.role, 'print_documents');
  const canPdf = hasPermission(userProfile.role, 'export_pdf');

  const handlePrint = async () => {
    await recordPrintAuditEvent(supabase, userProfile, {
      mode: 'print',
      docCategory: 'report',
      documentNumber: spec.docNumberValue,
      isDraft: false,
      details: `Printed Official Report: ${reportInput.reportTitleAr} (${reportInput.rows.length} rows)`,
    });
  };

  const handleExportPdf = async () => {
    try {
      const filename = await exportOfficialPdf(spec);
      await recordPrintAuditEvent(supabase, userProfile, {
        mode: 'pdf',
        docCategory: 'report',
        documentNumber: spec.docNumberValue,
        isDraft: false,
        details: `Exported Report PDF: ${reportInput.reportTitleAr} (${filename})`,
      });
      onNotify('success', `تم تصدير ملف PDF بنجاح: ${filename}`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'فشل تصدير التقرير PDF');
    }
  };

  return (
    <OfficialPrintLayout
      orientation={spec.orientation}
      isDraft={false}
      canPrint={canPrint}
      canExportPdf={canPdf}
      onPrint={handlePrint}
      onExportPdf={handleExportPdf}
      onClose={onClose}
      toolbarTitle={`طباعة التقرير الرسمي · ${reportInput.reportTitleAr}`}
      signatureBoxes={[
        { title: 'إعداد أمين المخزن' },
        { title: 'مراجعة التدقيق / الرقابة' },
        { title: 'اعتماد مدير المخازن' },
      ]}
    >
      <OfficialDocumentHeader
        hospitalLogoDataUrl={hospitalLogoDataUrl}
        docNumberLabel={spec.docNumberLabel}
        docNumberValue={spec.docNumberValue}
        docDateLabel={spec.docDateLabel}
        docDateValue={spec.docDateValue}
        printTimestamp={spec.printTimestamp}
        documentTitleAr={reportInput.reportTitleAr}
        canUploadLogo={hasPermission(userProfile.role, 'manage_settings')}
      />

      <section className="grid grid-cols-2 sm:grid-cols-4 gap-3 border border-slate-300 rounded-lg bg-slate-50/70 p-3 text-xs">
        {spec.metaPairs.map((mp, idx) => (
          <div key={idx}>
            <span className="text-slate-500">{mp.label}: </span>
            <strong className="text-slate-900">{mp.value}</strong>
          </div>
        ))}
      </section>

      <div className="overflow-x-auto border border-slate-300 rounded-lg">
        <table className="official-print-table text-[11px]">
          <thead className="bg-slate-100 text-[#0F3D5E] border-b-2 border-[#0F3D5E]">
            <tr>
              {reportInput.headers.map((h, i) => (
                <th key={i} className="px-2.5 py-2 text-start font-bold border-l last:border-l-0 border-slate-300">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {reportInput.rows.length === 0 ? (
              <tr>
                <td colSpan={Math.max(1, reportInput.headers.length)} className="px-3 py-8 text-center text-slate-500">
                  لا توجد بيانات مطابقة لمعايير التصفية المحددة
                </td>
              </tr>
            ) : (
              reportInput.rows.map((row, rIdx) => (
                <tr key={rIdx} className="odd:bg-white even:bg-slate-50/50">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="px-2.5 py-2 text-slate-800 border-l last:border-l-0 border-slate-200">
                      {cell === null || cell === undefined || cell === '' ? '—' : String(cell)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </OfficialPrintLayout>
  );
}
