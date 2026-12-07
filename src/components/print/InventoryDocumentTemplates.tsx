import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AssetMovement,
  InventoryCount,
  IssueRequest,
  Item,
  StockAdjustment,
  StockMovement,
  StockReceipt,
  StockReturn,
  UserProfile,
} from '../../types/erp';
import {
  ADJUSTMENT_STATUS_LABELS,
  ADJUSTMENT_TYPE_LABELS,
  COUNT_STATUS_LABELS,
  ISSUE_REQUEST_STATUS_LABELS,
  MOVEMENT_TYPE_LABELS,
  RECEIPT_STATUS_LABELS,
  RETURN_CONDITION_LABELS,
  RETURN_STATUS_LABELS,
} from '../../lib/i18n';
import { canPrintOfficialDocument, isDraftPrintDocument, type OfficialDocCategory } from '../../lib/printDocumentLogic';
import {
  exportOfficialPdf,
  recordPrintAuditEvent,
  type OfficialPdfDocumentSpec,
} from '../../lib/pdfExportService';
import { hasPermission } from '../../lib/permissions';
import { computeCountVariance, shouldHideBookQuantities } from '../../lib/inventoryRules';
import { OfficialDocumentHeader } from './OfficialDocumentHeader';
import { OfficialPrintLayout, type SignatureBoxConfig } from './OfficialPrintLayout';

export interface UnifiedOfficialDocumentModalProps {
  supabase: SupabaseClient;
  userProfile: UserProfile;
  hospitalLogoDataUrl?: string | null;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
  onClose: () => void;
  document:
    | { kind: 'receipt'; data: StockReceipt; itemsMap: Map<string, Item> }
    | { kind: 'issue_request'; data: IssueRequest; itemsMap: Map<string, Item> }
    | { kind: 'return'; data: StockReturn; itemsMap: Map<string, Item> }
    | { kind: 'count'; data: InventoryCount; itemsMap: Map<string, Item> }
    | { kind: 'adjustment'; data: StockAdjustment; itemsMap: Map<string, Item>; usersMap?: Map<string, UserProfile> }
    | { kind: 'asset_movement'; data: AssetMovement }
    | { kind: 'stock_movement'; data: StockMovement; itemsMap: Map<string, Item> };
}

function nowPrintTimestamp(): string {
  return new Date().toISOString().slice(0, 16).replace('T', ' ');
}

export function UnifiedOfficialDocumentModal({
  supabase,
  userProfile,
  hospitalLogoDataUrl,
  onNotify,
  onClose,
  document,
}: UnifiedOfficialDocumentModalProps) {
  const ts = nowPrintTimestamp();

  const buildSpecAndContent = (): {
    docCategory: OfficialDocCategory;
    documentId: string;
    documentNumber: string;
    status: string;
    spec: OfficialPdfDocumentSpec;
    signatureBoxes: SignatureBoxConfig[];
    metaPairs: Array<{ label: string; value: string }>;
    noticeBanner?: string;
    notesText?: string;
  } => {
    switch (document.kind) {
      case 'receipt': {
        const r = document.data;
        const isDraft = isDraftPrintDocument('stock_receipt', r.status);
        const rows = (r.stock_receipt_items ?? []).map((li, idx) => {
          const it = li.items || document.itemsMap.get(li.item_id);
          return [
            idx + 1,
            it?.item_code || '-',
            it ? `${it.name_ar}${it.description ? ` — ${it.description}` : ''}` : li.item_id,
            li.unit,
            li.batch_number || '-',
            li.expiry_date || '-',
            li.storage_locations?.location_code || '-',
            li.quantity,
            li.accepted_quantity,
            li.rejected_quantity,
          ];
        });
        const metaPairs = [
          { label: 'المورد', value: r.suppliers?.name || '-' },
          { label: 'المخزن', value: r.warehouses?.name_ar || 'المخزن المركزي' },
          { label: 'الرقم المرجعي / أمر التوريد', value: r.reference_number || '-' },
          { label: 'حالة المستند', value: RECEIPT_STATUS_LABELS[r.status].ar },
          { label: 'المستلم', value: r.receiver?.full_name_ar || r.receiver?.email || '-' },
          { label: 'المسؤول المعتمد', value: r.approver?.full_name_ar || r.approver?.email || '-' },
        ];
        return {
          docCategory: 'stock_receipt',
          documentId: r.id,
          documentNumber: r.receipt_number,
          status: r.status,
          metaPairs,
          notesText: r.notes || r.rejection_reason || undefined,
          signatureBoxes: [
            { title: 'توقيع أمين المخزن المستلم' },
            { title: 'توقيع لجنة الفحص' },
            { title: 'اعتماد مدير المخازن' },
          ],
          spec: {
            docCategory: 'stock_receipt',
            filenameType: 'ReceivingVoucher',
            titleAr: 'إذن إضافة مخزني',
            docNumberLabel: 'رقم إذن الإضافة',
            docNumberValue: r.receipt_number,
            docDateLabel: 'تاريخ الاستلام',
            docDateValue: r.receipt_date,
            printTimestamp: ts,
            orientation: 'landscape',
            isDraft,
            hospitalLogoDataUrl,
            metaPairs,
            table: {
              headers: ['م.', 'كود الصنف', 'اسم الصنف ووصفه', 'الوحدة', 'التشغيلة', 'الصلاحية', 'الموقع', 'الكمية الواردة', 'المقبول', 'المرفوض'],
              colWeightHints: [0.4, 0.9, 2.0, 0.7, 0.9, 0.9, 0.8, 0.8, 0.8, 0.8],
              rows,
            },
            summaryPairs: [
              { label: 'إجمالي البنود', value: String(rows.length) },
              {
                label: 'إجمالي الكمية المقبولة',
                value: String(
                  (r.stock_receipt_items ?? []).reduce((s, l) => s + Number(l.accepted_quantity || 0), 0)
                ),
              },
              {
                label: 'إجمالي المرفوض',
                value: String(
                  (r.stock_receipt_items ?? []).reduce((s, l) => s + Number(l.rejected_quantity || 0), 0)
                ),
              },
            ],
            notesText: r.notes || r.rejection_reason || undefined,
            signatureBlocks: [
              { title: 'توقيع أمين المخزن المستلم' },
              { title: 'توقيع لجنة الفحص' },
              { title: 'اعتماد مدير المخازن' },
            ],
          },
        };
      }

      case 'issue_request': {
        const req = document.data;
        const isDraft = isDraftPrintDocument('issue_request', req.status);
        const rows = (req.issue_request_items ?? []).map((li, idx) => {
          const it = li.items || document.itemsMap.get(li.item_id);
          const targetQty =
            Number(li.approved_quantity) > 0
              ? Number(li.approved_quantity)
              : Number(li.requested_quantity) || 0;
          const rem = Math.max(0, Number((targetQty - Number(li.issued_quantity)).toFixed(3)));
          return [
            idx + 1,
            it?.item_code || '-',
            it ? `${it.name_ar}${it.description ? ` — ${it.description}` : ''}` : li.item_id,
            li.unit,
            li.requested_quantity,
            li.issued_quantity,
            req.status === 'open' ||
            req.status === 'approved' ||
            req.status === 'partially_issued' ||
            req.status === 'fully_issued'
              ? rem
              : '-',
          ];
        });
        const metaPairs = [
          { label: 'القسم الطالب', value: req.departments?.name_ar || '-' },
          { label: 'المخزن', value: req.warehouses?.name_ar || 'المخزن المركزي' },
          { label: 'مقدم الطلب', value: req.requester?.full_name_ar || req.requester?.email || '-' },
          { label: 'حالة الطلب', value: ISSUE_REQUEST_STATUS_LABELS[req.status].ar },
          { label: 'سبب الطلب', value: req.reason || '-', fullWidth: true },
        ];
        return {
          docCategory: 'issue_request',
          documentId: req.id,
          documentNumber: req.request_number,
          status: req.status,
          metaPairs,
          notesText: req.notes || req.rejection_reason || undefined,
          signatureBoxes: [
            { title: 'توقيع مقدم الطلب' },
            { title: 'مراجعة وتجهيز أمين المخزن' },
            { title: 'توقيع رئيس القسم الطالب' },
          ],
          spec: {
            docCategory: 'issue_request',
            filenameType: 'IssueRequest',
            titleAr: 'طلب صرف قسم',
            docNumberLabel: 'رقم طلب الصرف',
            docNumberValue: req.request_number,
            docDateLabel: 'تاريخ الطلب',
            docDateValue: req.request_date,
            printTimestamp: ts,
            orientation: 'portrait',
            isDraft,
            hospitalLogoDataUrl,
            metaPairs,
            table: {
              headers: ['م.', 'كود الصنف', 'اسم الصنف', 'الوحدة', 'المطلوب', 'المنصرف', 'المتبقي'],
              colWeightHints: [0.45, 0.95, 2.3, 0.8, 0.9, 0.9, 0.9],
              rows,
            },
            notesText: req.notes || req.rejection_reason || undefined,
            signatureBlocks: [
              { title: 'توقيع مقدم الطلب' },
              { title: 'مراجعة وتجهيز أمين المخزن' },
              { title: 'توقيع رئيس القسم الطالب' },
            ],
          },
        };
      }

      case 'return': {
        const ret = document.data;
        const isDraft = isDraftPrintDocument('stock_return', ret.status);
        const rows = (ret.stock_return_items ?? []).map((li, idx) => {
          const it = li.items || document.itemsMap.get(li.item_id);
          return [
            idx + 1,
            it?.item_code || '-',
            it ? it.name_ar : li.item_id,
            li.unit,
            li.quantity,
            li.batch_number || '-',
            li.expiry_date || '-',
            RETURN_CONDITION_LABELS[li.condition].ar,
            RETURN_STATUS_LABELS[li.inspection_result === 'pending' ? 'pending_inspection' : li.inspection_result].ar,
          ];
        });
        const metaPairs = [
          { label: 'القسم المُرجِع', value: ret.departments?.name_ar || '-' },
          { label: 'المخزن', value: ret.warehouses?.name_ar || 'المخزن المركزي' },
          { label: 'إذن الصرف الأصلي', value: ret.original_issue_number || '-' },
          { label: 'القائم بالإرجاع', value: ret.returned_by_name || '-' },
          { label: 'حالة الفحص', value: RETURN_STATUS_LABELS[ret.status].ar },
          { label: 'سبب الإرجاع', value: ret.return_reason || '-' },
        ];
        return {
          docCategory: 'stock_return',
          documentId: ret.id,
          documentNumber: ret.return_number,
          status: ret.status,
          metaPairs,
          notesText: ret.rejection_reason || ret.notes || undefined,
          signatureBoxes: [
            { title: 'توقيع القائم بالإرجاع' },
            { title: 'توقيع لجنة الفحص / أمين المخزن' },
            { title: 'اعتماد مدير المخازن' },
          ],
          spec: {
            docCategory: 'stock_return',
            filenameType: 'ReturnVoucher',
            titleAr: 'إذن مرتجع مخزني',
            docNumberLabel: 'رقم إذن المرتجع',
            docNumberValue: ret.return_number,
            docDateLabel: 'تاريخ الإرجاع',
            docDateValue: ret.return_date,
            printTimestamp: ts,
            orientation: 'landscape',
            isDraft,
            hospitalLogoDataUrl,
            metaPairs,
            table: {
              headers: ['م.', 'كود الصنف', 'اسم الصنف', 'الوحدة', 'الكمية', 'التشغيلة', 'الصلاحية', 'الحالة', 'قرار الفحص'],
              colWeightHints: [0.45, 0.9, 2.0, 0.75, 0.8, 0.9, 0.9, 1.0, 1.1],
              rows,
            },
            notesText: ret.rejection_reason || ret.notes || undefined,
            signatureBlocks: [
              { title: 'توقيع القائم بالإرجاع' },
              { title: 'توقيع لجنة الفحص / أمين المخزن' },
              { title: 'اعتماد مدير المخازن' },
            ],
          },
        };
      }

      case 'count': {
        const cnt = document.data;
        const isDraft = isDraftPrintDocument('inventory_count', cnt.status);
        const blindActive = shouldHideBookQuantities(cnt.is_blind, cnt.status);
        const headers = blindActive
          ? ['م.', 'كود الصنف', 'اسم الصنف', 'التشغيلة', 'الجرد الفعلي', 'ملاحظات']
          : ['م.', 'كود الصنف', 'اسم الصنف', 'التشغيلة', 'الرصيد الدفتري', 'الجرد الفعلي', 'الفرق', 'ملاحظات'];

        const rows = (cnt.inventory_count_items ?? []).map((li, idx) => {
          const it = li.items || document.itemsMap.get(li.item_id);
          const { variance, status: varStatus } = computeCountVariance(
            Number(li.book_quantity),
            li.actual_quantity
          );
          if (blindActive) {
            return [
              idx + 1,
              it?.item_code || '-',
              it ? it.name_ar : li.item_id,
              li.batch_number || '-',
              li.actual_quantity === null || li.actual_quantity === undefined ? '—' : li.actual_quantity,
              li.notes || '-',
            ];
          }
          return [
            idx + 1,
            it?.item_code || '-',
            it ? it.name_ar : li.item_id,
            li.batch_number || '-',
            li.book_quantity,
            li.actual_quantity === null || li.actual_quantity === undefined ? '—' : li.actual_quantity,
            varStatus === 'uncounted' ? '—' : variance > 0 ? `+${variance}` : variance,
            li.notes || '-',
          ];
        });
        const metaPairs = [
          { label: 'المخزن', value: cnt.warehouses?.name_ar || 'المخزن المركزي' },
          { label: 'نطاق الجرد', value: cnt.scope },
          { label: 'نوع الجرد', value: cnt.is_blind ? 'جرد أعمى (Blind Count)' : 'جرد قياسي' },
          { label: 'حالة المحضر', value: COUNT_STATUS_LABELS[cnt.status].ar },
        ];
        return {
          docCategory: 'inventory_count',
          documentId: cnt.id,
          documentNumber: cnt.count_number,
          status: cnt.status,
          metaPairs,
          noticeBanner: blindActive
            ? 'وضع الجرد الأعمى مفعل: تم إخفاء الأرصدة الدفترية والفروق في هذه النسخة حتى إنهاء العد وإرساله للمراجعة.'
            : undefined,
          notesText: cnt.notes || cnt.rejection_reason || undefined,
          signatureBoxes: [
            { title: 'توقيع عضو لجنة الجرد' },
            { title: 'توقيع أمين المخزن' },
            { title: 'اعتماد مدير المخازن' },
          ],
          spec: {
            docCategory: 'inventory_count',
            filenameType: 'InventoryCount',
            titleAr: 'محضر جرد فعلي',
            docNumberLabel: 'رقم محضر الجرد',
            docNumberValue: cnt.count_number,
            docDateLabel: 'تاريخ الجرد',
            docDateValue: cnt.count_date,
            printTimestamp: ts,
            orientation: blindActive ? 'portrait' : 'landscape',
            isDraft,
            hospitalLogoDataUrl,
            metaPairs,
            table: {
              headers,
              colWeightHints: blindActive
                ? [0.45, 0.9, 2.0, 0.95, 0.9, 1.4]
                : [0.45, 0.9, 1.9, 0.9, 0.85, 0.85, 0.75, 1.2],
              rows,
            },
            notesText: cnt.notes || cnt.rejection_reason || undefined,
            signatureBlocks: [
              { title: 'توقيع عضو لجنة الجرد' },
              { title: 'توقيع أمين المخزن' },
              { title: 'اعتماد مدير المخازن' },
            ],
          },
        };
      }

      case 'adjustment': {
        const adj = document.data;
        const isDraft = isDraftPrintDocument('stock_adjustment', adj.status);
        const it = adj.items || document.itemsMap.get(adj.item_id);
        const creator = adj.creator ?? (adj.created_by && document.usersMap ? document.usersMap.get(adj.created_by) : undefined);
        const approver = adj.approver ?? (adj.approved_by && document.usersMap ? document.usersMap.get(adj.approved_by) : undefined);
        const rows = [
          [
            1,
            it?.item_code || '-',
            it ? it.name_ar : adj.item_id,
            it?.unit_of_measure || '-',
            adj.batch_number || '-',
            adj.expiry_date || '-',
            ADJUSTMENT_TYPE_LABELS[adj.adjustment_type].ar,
            Number(adj.quantity_change) > 0 ? `+${adj.quantity_change}` : adj.quantity_change,
          ],
        ];
        const metaPairs = [
          { label: 'المخزن', value: adj.warehouses?.name_ar || 'المخزن المركزي' },
          { label: 'حالة التسوية', value: ADJUSTMENT_STATUS_LABELS[adj.status].ar },
          { label: 'مُعد التسوية', value: creator?.full_name_ar || creator?.email || '-' },
          { label: 'المسؤول المعتمد', value: approver?.full_name_ar || approver?.email || '-' },
          { label: 'المستند المؤيد', value: adj.supporting_document || '-' },
          { label: 'سبب التسوية', value: adj.reason || '-' },
        ];
        return {
          docCategory: 'stock_adjustment',
          documentId: adj.id,
          documentNumber: adj.adjustment_number,
          status: adj.status,
          metaPairs,
          notesText: adj.rejection_reason || undefined,
          signatureBoxes: [
            { title: 'توقيع أمين المخزن' },
            { title: 'مراجعة الرقابة / التدقيق' },
            { title: 'اعتماد المسؤول المختص' },
          ],
          spec: {
            docCategory: 'stock_adjustment',
            filenameType: 'StockAdjustment',
            titleAr: 'إذن تسوية مخزنية',
            docNumberLabel: 'رقم إذن التسوية',
            docNumberValue: adj.adjustment_number,
            docDateLabel: 'تاريخ التسوية',
            docDateValue: adj.adjustment_date,
            printTimestamp: ts,
            orientation: 'portrait',
            isDraft,
            hospitalLogoDataUrl,
            metaPairs,
            table: {
              headers: ['م.', 'كود الصنف', 'اسم الصنف', 'الوحدة', 'التشغيلة', 'الصلاحية', 'نوع التسوية', 'التغير بالرصيد'],
              colWeightHints: [0.45, 0.9, 1.8, 0.7, 0.9, 0.9, 1.1, 0.9],
              rows,
            },
            notesText: adj.rejection_reason || undefined,
            signatureBlocks: [
              { title: 'توقيع أمين المخزن' },
              { title: 'مراجعة الرقابة / التدقيق' },
              { title: 'اعتماد المسؤول المختص' },
            ],
          },
        };
      }

      case 'asset_movement': {
        const mov = document.data;
        const fromText = `${mov.from_department?.name_ar || 'المخزن'} / ${mov.from_custodian || '-'}`;
        const toText = `${mov.to_department?.name_ar || 'المخزن'} / ${mov.to_custodian || '-'}`;
        const titleAr =
          mov.movement_type === 'return_to_stock'
            ? 'مستند إرجاع عهدة جهاز للمخزن'
            : 'مستند تسليم / تحويل عهدة جهاز';
        const rows = [
          [
            1,
            mov.assets?.asset_code || '-',
            mov.assets?.name_ar || '-',
            mov.assets?.serial_number || '-',
            fromText,
            toText,
            mov.condition_at_transfer || '-',
          ],
        ];
        const metaPairs = [
          { label: 'نوع الحركة', value: mov.movement_type },
          { label: 'الموقع السابق', value: mov.from_location || '-' },
          { label: 'الموقع الجديد', value: mov.to_location || '-' },
          { label: 'ملاحظات', value: mov.notes || '-' },
        ];
        return {
          docCategory: 'asset_movement',
          documentId: mov.id,
          documentNumber: mov.movement_number,
          status: mov.movement_type,
          metaPairs,
          notesText: mov.notes || undefined,
          signatureBoxes: [
            { title: 'توقيع المسلّم / أمين المخزن' },
            { title: 'توقيع المستلم (أمين العهدة)' },
            { title: 'اعتماد مدير المخازن / الصيانة' },
          ],
          spec: {
            docCategory: 'asset_movement',
            filenameType: 'AssetCustodyMovement',
            titleAr,
            docNumberLabel: 'رقم مستند الحركة',
            docNumberValue: mov.movement_number,
            docDateLabel: 'التاريخ',
            docDateValue: mov.created_at.slice(0, 10),
            printTimestamp: ts,
            orientation: 'portrait',
            isDraft: false,
            hospitalLogoDataUrl,
            metaPairs,
            table: {
              headers: ['م.', 'كود الجهاز', 'اسم الجهاز', 'السيريال', 'من القسم / العهدة', 'إلى القسم / العهدة', 'الحالة الفنية'],
              colWeightHints: [0.45, 0.9, 1.6, 1.0, 1.3, 1.3, 0.9],
              rows,
            },
            notesText: mov.notes || undefined,
            signatureBlocks: [
              { title: 'توقيع المسلّم / أمين المخزن' },
              { title: 'توقيع المستلم (أمين العهدة)' },
              { title: 'اعتماد مدير المخازن / الصيانة' },
            ],
          },
        };
      }

      case 'stock_movement': {
        const mv = document.data;
        const it = mv.items || document.itemsMap.get(mv.item_id);
        const rows = [
          [
            1,
            it?.item_code || '-',
            it ? it.name_ar : mv.item_id,
            mv.unit || it?.unit_of_measure || '-',
            mv.batch_number || '-',
            mv.expiry_date || '-',
            mv.balance_before,
            mv.quantity_change > 0 ? `+${mv.quantity_change}` : mv.quantity_change,
            mv.balance_after,
          ],
        ];
        const metaPairs = [
          { label: 'نوع الحركة', value: MOVEMENT_TYPE_LABELS[mv.movement_type]?.ar || mv.movement_type },
          { label: 'المستند المرجعي', value: mv.reference_number || '-' },
          { label: 'القسم', value: mv.departments?.name_ar || '-' },
          { label: 'التفاصيل', value: mv.notes || '-' },
        ];
        return {
          docCategory: 'stock_movement',
          documentId: mv.id,
          documentNumber: mv.movement_number,
          status: 'posted',
          metaPairs,
          notesText: mv.notes || undefined,
          signatureBoxes: [
            { title: 'توقيع أمين المخزن' },
            { title: 'مراجعة التدقيق' },
            { title: 'اعتماد مدير المخازن' },
          ],
          spec: {
            docCategory: 'stock_movement',
            filenameType: 'StockMovement',
            titleAr: mv.movement_type === 'reversal' ? 'مستند عكس حركة مخزنية' : 'مستند حركة مخزنية',
            docNumberLabel: 'رقم الحركة',
            docNumberValue: mv.movement_number,
            docDateLabel: 'التاريخ',
            docDateValue: mv.created_at.slice(0, 10),
            printTimestamp: ts,
            orientation: 'landscape',
            isDraft: false,
            hospitalLogoDataUrl,
            metaPairs,
            table: {
              headers: ['م.', 'كود الصنف', 'اسم الصنف', 'الوحدة', 'التشغيلة', 'الصلاحية', 'الرصيد قبل', 'مقدار الحركة', 'الرصيد بعد'],
              colWeightHints: [0.45, 0.9, 2.0, 0.75, 0.9, 0.9, 0.9, 0.9, 0.9],
              rows,
            },
            notesText: mv.notes || undefined,
            signatureBlocks: [
              { title: 'توقيع أمين المخزن' },
              { title: 'مراجعة التدقيق' },
              { title: 'اعتماد مدير المخازن' },
            ],
          },
        };
      }
    }
  };

  const resolved = buildSpecAndContent();
  const perms = canPrintOfficialDocument({
    role: userProfile.role,
    docType: resolved.docCategory,
    status: resolved.status,
  });

  const handlePrint = async () => {
    await recordPrintAuditEvent(supabase, userProfile, {
      mode: resolved.spec.isDraft ? 'print' : 'reprint',
      docCategory: resolved.docCategory,
      documentId: resolved.documentId,
      documentNumber: resolved.documentNumber,
      isDraft: resolved.spec.isDraft,
      details: `Printed ${resolved.spec.titleAr} (${resolved.documentNumber})`,
    });
  };

  const handleExportPdf = async () => {
    try {
      const filename = await exportOfficialPdf(resolved.spec);
      await recordPrintAuditEvent(supabase, userProfile, {
        mode: 'pdf',
        docCategory: resolved.docCategory,
        documentId: resolved.documentId,
        documentNumber: resolved.documentNumber,
        isDraft: resolved.spec.isDraft,
        details: `Exported PDF for ${resolved.spec.titleAr} (${filename})`,
      });
      onNotify('success', `تم تصدير ملف PDF بنجاح: ${filename}`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'فشل تصدير ملف PDF');
    }
  };

  return (
    <OfficialPrintLayout
      orientation={resolved.spec.orientation}
      isDraft={resolved.spec.isDraft}
      canPrint={perms.allowed}
      canExportPdf={perms.canExportPdf}
      onPrint={handlePrint}
      onExportPdf={handleExportPdf}
      onClose={onClose}
      toolbarTitle={`${resolved.spec.titleAr} · ${resolved.documentNumber}`}
      signatureBoxes={resolved.signatureBoxes}
    >
      <OfficialDocumentHeader
        hospitalLogoDataUrl={hospitalLogoDataUrl}
        docNumberLabel={resolved.spec.docNumberLabel}
        docNumberValue={resolved.spec.docNumberValue}
        docDateLabel={resolved.spec.docDateLabel}
        docDateValue={resolved.spec.docDateValue}
        printTimestamp={resolved.spec.printTimestamp}
        documentTitleAr={resolved.spec.titleAr}
        canUploadLogo={hasPermission(userProfile.role, 'manage_settings')}
      />

      <section className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 border border-slate-300 rounded-lg bg-slate-50/70 p-3 text-xs">
        {resolved.metaPairs.map((mp, idx) => (
          <div key={idx}>
            <span className="text-slate-500">{mp.label}: </span>
            <strong className="text-slate-900">{mp.value || '-'}</strong>
          </div>
        ))}
      </section>

      {resolved.noticeBanner && (
        <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
          {resolved.noticeBanner}
        </div>
      )}

      <div className="overflow-x-auto border border-slate-300 rounded-lg">
        <table className="official-print-table text-[11px]">
          <thead className="bg-slate-100 text-[#0F3D5E] border-b-2 border-[#0F3D5E]">
            <tr>
              {resolved.spec.table.headers.map((h, i) => (
                <th key={i} className="px-2.5 py-2 text-center font-bold border-l last:border-l-0 border-slate-300">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {resolved.spec.table.rows.length === 0 ? (
              <tr>
                <td colSpan={resolved.spec.table.headers.length} className="px-3 py-6 text-center text-slate-500">
                  لا توجد بنود مسجلة
                </td>
              </tr>
            ) : (
              resolved.spec.table.rows.map((row, rIdx) => (
                <tr key={rIdx} className="odd:bg-white even:bg-slate-50/50">
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className={`px-2.5 py-2 border-l last:border-l-0 border-slate-200 ${
                        cIdx === 2 ? 'text-right font-medium text-slate-900' : 'text-center font-mono-tabular text-slate-800'
                      }`}
                    >
                      {cell === null || cell === undefined || cell === '' ? '—' : String(cell)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {resolved.spec.summaryPairs && resolved.spec.summaryPairs.length > 0 && (
        <div className="grid grid-cols-3 gap-3 border border-slate-300 rounded-lg bg-slate-100/80 p-2.5 text-center text-xs avoid-page-break">
          {resolved.spec.summaryPairs.map((sp, idx) => (
            <div key={idx}>
              <span className="text-slate-600 block text-[11px]">{sp.label}</span>
              <strong className="font-mono-tabular text-sm text-[#0F3D5E]">{sp.value}</strong>
            </div>
          ))}
        </div>
      )}

      {resolved.notesText && (
        <div className="border border-slate-200 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-800">
          <strong className="text-[#0F3D5E]">ملاحظات: </strong>
          <span>{resolved.notesText}</span>
        </div>
      )}
    </OfficialPrintLayout>
  );
}
