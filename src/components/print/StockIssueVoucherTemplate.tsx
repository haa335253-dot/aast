import { useMemo } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  InventoryBalance,
  IssueRequest,
  Item,
  StockIssue,
  StockMovement,
  UserProfile,
} from '../../types/erp';
import { canPrintOfficialDocument, computeIssueVoucherPrintData } from '../../lib/printDocumentLogic';
import {
  buildIssueVoucherPdfSpec,
  exportOfficialPdf,
  recordPrintAuditEvent,
} from '../../lib/pdfExportService';
import { hasPermission } from '../../lib/permissions';
import { OfficialDocumentHeader } from './OfficialDocumentHeader';
import { OfficialPrintLayout } from './OfficialPrintLayout';

interface StockIssueVoucherModalProps {
  supabase: SupabaseClient;
  userProfile: UserProfile;
  issue: StockIssue;
  issueRequest?: IssueRequest | null;
  itemsMap: Map<string, Item>;
  movements: StockMovement[];
  balances: InventoryBalance[];
  usersMap: Map<string, UserProfile>;
  hospitalLogoDataUrl?: string | null;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
  onClose: () => void;
}

export function StockIssueVoucherModal({
  supabase,
  userProfile,
  issue,
  issueRequest,
  itemsMap,
  movements,
  balances,
  usersMap,
  hospitalLogoDataUrl,
  onNotify,
  onClose,
}: StockIssueVoucherModalProps) {
  const perms = canPrintOfficialDocument({
    role: userProfile.role,
    docType: 'stock_issue',
    status: issue.status,
  });

  const model = useMemo(
    () =>
      computeIssueVoucherPrintData({
        issue,
        issueRequest,
        itemsMap,
        movements,
        balances,
        usersMap,
      }),
    [issue, issueRequest, itemsMap, movements, balances, usersMap]
  );

  const handlePrint = async () => {
    await recordPrintAuditEvent(supabase, userProfile, {
      mode: issue.status === 'posted' || issue.status === 'partially_issued' ? 'reprint' : 'print',
      docCategory: 'stock_issue',
      documentId: issue.id,
      documentNumber: issue.issue_number,
      isDraft: model.isDraft,
      details: `Printed Official Stock Issue Voucher ${issue.issue_number}`,
    });
  };

  const handleExportPdf = async () => {
    try {
      const spec = buildIssueVoucherPdfSpec(model, hospitalLogoDataUrl);
      const filename = await exportOfficialPdf(spec);
      await recordPrintAuditEvent(supabase, userProfile, {
        mode: 'pdf',
        docCategory: 'stock_issue',
        documentId: issue.id,
        documentNumber: issue.issue_number,
        isDraft: model.isDraft,
        details: `Exported Official Stock Issue Voucher PDF (${filename})`,
      });
      onNotify('success', `تم تصدير ملف PDF بنجاح: ${filename}`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'فشل تصدير ملف PDF');
    }
  };

  return (
    <OfficialPrintLayout
      orientation="landscape"
      isDraft={model.isDraft}
      canPrint={perms.allowed}
      canExportPdf={perms.canExportPdf}
      onPrint={handlePrint}
      onExportPdf={handleExportPdf}
      onClose={onClose}
      toolbarTitle={`إذن صرف مخزني · ${model.issueNumber}`}
      signatureBoxes={[
        { title: 'توقيع المستلم' },
        { title: 'توقيع أمين المخازن' },
        { title: 'مراجعة مدير المخازن' },
      ]}
    >
      <OfficialDocumentHeader
        hospitalLogoDataUrl={hospitalLogoDataUrl}
        docNumberLabel="رقم إذن الصرف"
        docNumberValue={model.issueNumber}
        docDateLabel="التاريخ"
        docDateValue={model.issueDate}
        printTimestamp={model.printTimestamp}
        documentTitleAr="إذن صرف مخزني"
        canUploadLogo={hasPermission(userProfile.role, 'manage_settings')}
      />

      {/* Recipient, Department & Authorization Details */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2 border border-slate-300 rounded-lg bg-slate-50/70 p-3 text-xs">
        <div>
          <span className="text-slate-500">نوع الصرف: </span>
          <strong className="text-slate-900">{model.issueTypeLabelAr}</strong>
        </div>
        <div>
          <span className="text-slate-500">القسم المستلم: </span>
          <strong className="text-slate-900">{model.departmentNameAr}</strong>
        </div>
        <div>
          <span className="text-slate-500">اسم المستلم: </span>
          <strong className="text-slate-900">{model.recipientName}</strong>
        </div>
        <div>
          <span className="text-slate-500">الرقم الوظيفي للمستلم: </span>
          <strong className="font-mono-tabular text-slate-900">{model.recipientEmployeeId || '—'}</strong>
        </div>
        <div>
          <span className="text-slate-500">رقم طلب الصرف المرتبط: </span>
          <strong className="font-mono-tabular text-[#0F3D5E]">{model.linkedRequestNumber}</strong>
        </div>
        <div>
          <span className="text-slate-500">اسم طالب الصرف: </span>
          <strong className="text-slate-900">{model.requesterName}</strong>
        </div>
        <div>
          <span className="text-slate-500">أمين المخزن / المسلّم: </span>
          <strong className="text-slate-900">{model.storekeeperName}</strong>
        </div>
        <div>
          <span className="text-slate-500">مُنفّذ ومرحل الإذن: </span>
          <strong className="text-slate-900">{model.storekeeperName}</strong>
        </div>
        <div>
          <span className="text-slate-500">المخزن: </span>
          <strong className="text-slate-900">{model.warehouseNameAr}</strong>
        </div>
        <div className="sm:col-span-3">
          <span className="text-slate-500">الغرض / سبب الصرف: </span>
          <strong className="text-slate-900">{model.purpose || '—'}</strong>
        </div>
      </section>

      {/* Official 11-Column RTL Items Table */}
      <div className="overflow-x-auto border border-slate-300 rounded-lg">
        <table className="official-print-table text-[11px]">
          <thead className="bg-slate-100 text-[#0F3D5E] border-b-2 border-[#0F3D5E]">
            <tr>
              <th className="px-2 py-2 text-center font-bold border-l border-slate-300">م.</th>
              <th className="px-2 py-2 text-center font-bold border-l border-slate-300">كود الصنف</th>
              <th className="px-2.5 py-2 text-right font-bold border-l border-slate-300">اسم الصنف ووصفه</th>
              <th className="px-2 py-2 text-center font-bold border-l border-slate-300">الوحدة</th>
              <th className="px-2 py-2 text-center font-bold border-l border-slate-300">رقم التشغيلة</th>
              <th className="px-2 py-2 text-center font-bold border-l border-slate-300">تاريخ الصلاحية</th>
              <th className="px-2 py-2 text-center font-bold border-l border-slate-300">الكمية المطلوبة</th>
              <th className="px-2 py-2 text-center font-bold border-l border-slate-300">الكمية المنصرفة فعلياً</th>
              <th className="px-2 py-2 text-center font-bold border-l border-slate-300">الكمية المتبقية من طلب الصرف</th>
              <th className="px-2 py-2 text-center font-bold border-l border-slate-300">الرصيد المتاح قبل الصرف</th>
              <th className="px-2 py-2 text-center font-bold">الرصيد المتبقي بالمخزن بعد الصرف</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {model.rows.map((r) => (
              <tr key={`${r.rowNumber}-${r.itemCode}-${r.batchNumber}`} className="odd:bg-white even:bg-slate-50/50">
                <td className="px-2 py-2 text-center font-mono-tabular border-l border-slate-200">
                  {r.rowNumber}
                </td>
                <td className="px-2 py-2 text-center font-mono-tabular font-semibold text-slate-900 border-l border-slate-200">
                  {r.itemCode}
                </td>
                <td className="px-2.5 py-2 text-right text-slate-900 font-medium border-l border-slate-200">
                  {r.itemNameAndDesc}
                </td>
                <td className="px-2 py-2 text-center text-slate-700 border-l border-slate-200">
                  {r.unit}
                </td>
                <td className="px-2 py-2 text-center font-mono-tabular text-slate-800 border-l border-slate-200">
                  {r.batchNumber}
                </td>
                <td className="px-2 py-2 text-center font-mono-tabular text-slate-700 border-l border-slate-200">
                  {r.expiryDate}
                </td>
                <td className="px-2 py-2 text-center font-mono-tabular border-l border-slate-200">
                  {r.requestedQty === null ? '—' : r.requestedQty}
                </td>
                <td className="px-2 py-2 text-center font-mono-tabular font-bold text-[#0F3D5E] border-l border-slate-200">
                  {r.issuedQty}
                </td>
                <td className="px-2 py-2 text-center font-mono-tabular border-l border-slate-200">
                  {r.requestRemainingQty === null ? '—' : r.requestRemainingQty}
                </td>
                <td className="px-2 py-2 text-center font-mono-tabular border-l border-slate-200">
                  {r.balanceBefore === null ? '—' : r.balanceBefore}
                </td>
                <td className="px-2 py-2 text-center font-mono-tabular font-semibold text-slate-900">
                  {r.balanceAfter === null ? '—' : r.balanceAfter}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Totals & Notes Section */}
      <section className="avoid-page-break space-y-2">
        <div className="grid grid-cols-3 gap-3 border border-slate-300 rounded-lg bg-slate-100/80 p-2.5 text-center text-xs">
          <div>
            <span className="text-slate-600 block text-[11px]">إجمالي عدد الأصناف</span>
            <strong className="font-mono-tabular text-sm text-[#0F3D5E]">
              {model.totals.distinctItemsCount}
            </strong>
          </div>
          <div className="border-x border-slate-300">
            <span className="text-slate-600 block text-[11px]">إجمالي الكميات المنصرفة</span>
            <strong className="font-mono-tabular text-sm text-[#0F3D5E]">
              {model.totals.totalIssuedUnits}
            </strong>
          </div>
          <div>
            <span className="text-slate-600 block text-[11px]">إجمالي عدد الوحدات / القطع</span>
            <strong className="font-mono-tabular text-sm text-[#0F3D5E]">
              {model.totals.totalBaseUnits}
            </strong>
          </div>
        </div>

        {model.notes && (
          <div className="border border-slate-200 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-800">
            <strong className="text-[#0F3D5E]">ملاحظات إضافية: </strong>
            <span>{model.notes}</span>
          </div>
        )}
      </section>
    </OfficialPrintLayout>
  );
}
