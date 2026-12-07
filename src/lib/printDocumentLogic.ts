import reshaper from 'arabic-persian-reshaper';
import bidiFactory from 'bidi-js';
import type {
  InventoryBalance,
  IssueRequest,
  Item,
  StockIssue,
  StockMovement,
  UserProfile,
  UserRole,
} from '../types/erp';
import { hasPermission } from './permissions';

export const OFFICIAL_HOSPITAL_HEADER_AR = [
  'الأكاديمية العربية للعلوم والتكنولوجيا والنقل البحري',
  'كلية الطب البشري',
  'مستشفى الأكاديمية العربية',
] as const;

export const DRAFT_WATERMARK_AR = 'مسودة – غير معتمد';
export const DRAFT_WATERMARK_EN = 'DRAFT – NOT APPROVED';

export type OfficialDocCategory =
  | 'stock_issue'
  | 'stock_receipt'
  | 'issue_request'
  | 'stock_return'
  | 'inventory_count'
  | 'stock_adjustment'
  | 'asset_movement'
  | 'stock_movement'
  | 'report';

const APPROVED_STATUSES_BY_DOC: Record<OfficialDocCategory, ReadonlySet<string>> = {
  stock_issue: new Set(['posted', 'partially_issued']),
  stock_receipt: new Set(['approved', 'posted']),
  issue_request: new Set(['open', 'approved', 'partially_issued', 'fully_issued']),
  stock_return: new Set(['accepted', 'quarantined', 'scrapped']),
  inventory_count: new Set(['approved']),
  stock_adjustment: new Set(['approved', 'posted']),
  asset_movement: new Set(['posted', 'completed', 'registered', 'assigned', 'transfer', 'custodian_change', 'return_to_stock', 'maintenance_out', 'maintenance_return', 'retire', 'dispose', 'register']),
  stock_movement: new Set(['posted', 'receiving', 'opening_balance', 'reversal', 'adjustment_in', 'adjustment_out', 'issue', 'direct_issue', 'return_in', 'count_adjustment_in', 'count_adjustment_out', 'supplier_return', 'damage', 'expiry', 'transfer_in', 'transfer_out']),
  report: new Set(['official', 'generated']),
};

export function isDraftPrintDocument(docType: OfficialDocCategory, status?: string | null): boolean {
  if (!status) return false;
  if (docType === 'report' || docType === 'asset_movement' || docType === 'stock_movement') return false;
  return !APPROVED_STATUSES_BY_DOC[docType].has(status);
}

export function canPrintOfficialDocument(params: {
  role: UserRole | undefined | null;
  docType: OfficialDocCategory;
  status?: string | null;
}): { allowed: boolean; isDraft: boolean; canExportPdf: boolean } {
  const isDraft = isDraftPrintDocument(params.docType, params.status);
  const canPrint = hasPermission(params.role, 'print_documents');
  const canPrintDraft = hasPermission(params.role, 'print_draft_documents');
  const canPdf = hasPermission(params.role, 'export_pdf');
  const allowed = canPrint && (!isDraft || canPrintDraft);
  return {
    allowed,
    isDraft,
    canExportPdf: allowed && canPdf,
  };
}

export interface IssueVoucherRow {
  rowNumber: number;
  itemId: string;
  itemCode: string;
  itemNameAndDesc: string;
  unit: string;
  batchNumber: string;
  expiryDate: string;
  requestedQty: number | null;
  issuedQty: number;
  issuedBaseQty: number;
  requestRemainingQty: number | null;
  balanceBefore: number | null;
  balanceAfter: number | null;
  isBatchContinuation: boolean;
}

export interface IssueVoucherPrintModel {
  issueNumber: string;
  issueDate: string;
  printTimestamp: string;
  status: string;
  isDraft: boolean;
  issueTypeLabelAr: string;
  issueTypeLabelEn: string;
  linkedRequestNumber: string;
  warehouseNameAr: string;
  warehouseNameEn: string;
  departmentNameAr: string;
  departmentNameEn: string;
  recipientName: string;
  recipientEmployeeId: string;
  requesterName: string;
  storekeeperName: string;
  approverName: string;
  purpose: string;
  notes: string;
  rows: IssueVoucherRow[];
  totals: {
    distinctItemsCount: number;
    lineCount: number;
    totalIssuedUnits: number;
    totalBaseUnits: number;
  };
}

function roundQty(n: number): number {
  return Number(Number(n).toFixed(3));
}

function resolveUserDisplayName(u?: UserProfile | null, fallback?: string): string {
  if (!u) return fallback || '';
  return u.full_name_ar || u.full_name_en || u.email || fallback || '';
}

export function computeIssueVoucherPrintData(params: {
  issue: StockIssue;
  issueRequest?: IssueRequest | null;
  itemsMap: Map<string, Item>;
  movements: StockMovement[];
  balances: InventoryBalance[];
  usersMap?: Map<string, UserProfile>;
  printNow?: Date;
}): IssueVoucherPrintModel {
  const { issue, issueRequest, itemsMap, movements, balances, usersMap, printNow } = params;
  const isDraft = isDraftPrintDocument('stock_issue', issue.status);
  const now = printNow ?? new Date();
  const printTimestamp = now.toISOString().slice(0, 16).replace('T', ' ');

  const balanceByWhItem = new Map<string, InventoryBalance>();
  for (const b of balances) {
    balanceByWhItem.set(`${b.warehouse_id}:${b.item_id}`, b);
  }

  // Chronological posted stock_movements belonging strictly to this issue
  const issueMovements = movements
    .filter(
      (m) =>
        m.reference_id === issue.id &&
        (m.reference_type === 'stock_issue' || m.movement_type === 'issue' || m.movement_type === 'direct_issue')
    )
    .slice()
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  const usedMovementIds = new Set<string>();
  const rows: IssueVoucherRow[] = [];
  const distinctItems = new Set<string>();
  let totalIssuedUnits = 0;
  let totalBaseUnits = 0;

  const reqItemsById = new Map((issueRequest?.issue_request_items ?? []).map((ri) => [ri.id, ri]));
  const reqItemsByItemId = new Map((issueRequest?.issue_request_items ?? []).map((ri) => [ri.item_id, ri]));

  for (const line of issue.stock_issue_items ?? []) {
    const item = line.items || itemsMap.get(line.item_id);
    distinctItems.add(line.item_id);

    const itemCode = item?.item_code || '-';
    const primaryName = item?.name_ar || item?.name_en || line.item_id;
    const descPart = item?.description ? ` — ${item.description}` : item?.name_en && item?.name_ar ? ` (${item.name_en})` : '';
    const itemNameAndDesc = `${primaryName}${descPart}`;
    const convFactor = Number(line.conversion_factor) || 1;
    const lineIssuedQty = Number(line.issued_quantity) || 0;

    const reqItem =
      (line.request_item_id ? reqItemsById.get(line.request_item_id) : undefined) ??
      reqItemsByItemId.get(line.item_id);

    const requestedQty =
      issue.issue_type === 'request_based'
        ? Number(line.requested_quantity || reqItem?.requested_quantity || 0) || null
        : null;

    const requestRemainingQty =
      issue.issue_type === 'request_based' && reqItem
        ? Math.max(
            0,
            roundQty(
              (Number(reqItem.approved_quantity) > 0
                ? Number(reqItem.approved_quantity)
                : Number(reqItem.requested_quantity) || 0) - Number(reqItem.issued_quantity)
            )
          )
        : null;

    // Match posted ledger movements for this line
    let matchedMoves: StockMovement[] = [];
    if (issue.status === 'posted' || issue.status === 'partially_issued') {
      if (line.batch_id) {
        const directMatch = issueMovements.find(
          (m) => !usedMovementIds.has(m.id) && m.item_id === line.item_id && m.batch_id === line.batch_id
        );
        if (directMatch) {
          usedMovementIds.add(directMatch.id);
          matchedMoves = [directMatch];
        }
      } else {
        // Auto-FEFO may split 1 issue line across multiple batch movements up to line base qty
        const targetBase = roundQty(lineIssuedQty * convFactor);
        let accumulatedBase = 0;
        for (const m of issueMovements) {
          if (usedMovementIds.has(m.id) || m.item_id !== line.item_id) continue;
          const mAbs = Math.abs(Number(m.quantity_change));
          if (accumulatedBase + mAbs <= targetBase + 0.001 || matchedMoves.length === 0) {
            usedMovementIds.add(m.id);
            matchedMoves.push(m);
            accumulatedBase = roundQty(accumulatedBase + mAbs);
            if (accumulatedBase >= targetBase - 0.001) break;
          }
        }
      }
    }

    if (matchedMoves.length > 0) {
      matchedMoves.forEach((m, mIdx) => {
        const absBase = Math.abs(Number(m.quantity_change));
        const unitQty = roundQty(absBase / convFactor);
        totalIssuedUnits = roundQty(totalIssuedUnits + unitQty);
        totalBaseUnits = roundQty(totalBaseUnits + absBase);
        rows.push({
          rowNumber: rows.length + 1,
          itemId: line.item_id,
          itemCode,
          itemNameAndDesc,
          unit: line.unit || m.unit || item?.unit_of_measure || '-',
          batchNumber: m.batch_number || line.batch_number || '-',
          expiryDate: m.expiry_date || line.expiry_date || '-',
          requestedQty: mIdx === 0 ? requestedQty : null,
          issuedQty: unitQty,
          issuedBaseQty: roundQty(absBase),
          requestRemainingQty: mIdx === 0 ? requestRemainingQty : null,
          balanceBefore: roundQty(Number(m.balance_before)),
          balanceAfter: roundQty(Number(m.balance_after)),
          isBatchContinuation: mIdx > 0,
        });
      });
    } else {
      // Unposted draft or legacy record without matched stock_movement rows
      const curBal = balanceByWhItem.get(`${issue.warehouse_id}:${line.item_id}`);
      const baseQty = roundQty(lineIssuedQty * convFactor);
      totalIssuedUnits = roundQty(totalIssuedUnits + lineIssuedQty);
      totalBaseUnits = roundQty(totalBaseUnits + baseQty);
      rows.push({
        rowNumber: rows.length + 1,
        itemId: line.item_id,
        itemCode,
        itemNameAndDesc,
        unit: line.unit || item?.unit_of_measure || '-',
        batchNumber: line.batch_number || (issue.status === 'draft' ? 'FEFO' : '-'),
        expiryDate: line.expiry_date || '-',
        requestedQty,
        issuedQty: roundQty(lineIssuedQty),
        issuedBaseQty: baseQty,
        requestRemainingQty,
        balanceBefore:
          issue.status === 'draft' && curBal ? roundQty(Number(curBal.available_quantity)) : null,
        balanceAfter: null,
        isBatchContinuation: false,
      });
    }
  }

  const requesterProfile =
    issue.requester ??
    issueRequest?.requester ??
    (issue.requested_by && usersMap ? usersMap.get(issue.requested_by) : undefined) ??
    (issueRequest?.requested_by && usersMap ? usersMap.get(issueRequest.requested_by) : undefined);

  const issuerProfile =
    issue.issuer ?? (issue.issued_by && usersMap ? usersMap.get(issue.issued_by) : undefined);

  const approverProfile =
    issue.approver ??
    issueRequest?.approver ??
    (issue.approved_by && usersMap ? usersMap.get(issue.approved_by) : undefined) ??
    (issueRequest?.approved_by && usersMap ? usersMap.get(issueRequest.approved_by) : undefined);

  return {
    issueNumber: issue.issue_number,
    issueDate: issue.issue_date,
    printTimestamp,
    status: issue.status,
    isDraft,
    issueTypeLabelAr: issue.issue_type === 'request_based' ? 'صرف بناءً على طلب قسم' : 'صرف مباشر',
    issueTypeLabelEn: issue.issue_type === 'request_based' ? 'Request-Based Issue' : 'Direct Issue',
    linkedRequestNumber:
      issue.issue_requests?.request_number ||
      issueRequest?.request_number ||
      (issue.issue_type === 'request_based' ? issue.reference_number : '') ||
      '-',
    warehouseNameAr: issue.warehouses?.name_ar || 'المخزن المركزي',
    warehouseNameEn: issue.warehouses?.name_en || 'Central Warehouse',
    departmentNameAr: issue.departments?.name_ar || '-',
    departmentNameEn: issue.departments?.name_en || '-',
    recipientName: issue.recipient_name || '-',
    recipientEmployeeId: issue.recipient_employee_id || '',
    requesterName: resolveUserDisplayName(requesterProfile, '-'),
    storekeeperName: issue.delivered_by_name || resolveUserDisplayName(issuerProfile, '-'),
    approverName: resolveUserDisplayName(
      approverProfile,
      issue.issue_type === 'direct' ? 'صرف مباشر (أمين المخزن)' : '-'
    ),
    purpose: issue.purpose || issueRequest?.reason || issue.notes || '-',
    notes: issue.notes || '',
    rows,
    totals: {
      distinctItemsCount: distinctItems.size,
      lineCount: rows.length,
      totalIssuedUnits: roundQty(totalIssuedUnits),
      totalBaseUnits: roundQty(totalBaseUnits),
    },
  };
}

export function resolveReportPageOrientation(
  headersCount: number,
  reportId?: string
): 'portrait' | 'landscape' {
  const wideReports = new Set([
    'movements',
    'batches',
    'audit_logs',
    'assets_all',
    'approvals_history',
    'count_variances',
    'issuing',
  ]);
  if (headersCount >= 7 || (reportId && wideReports.has(reportId))) {
    return 'landscape';
  }
  return 'portrait';
}

export function buildOfficialDocumentFilename(params: {
  docType: string;
  identifier: string;
  date?: string;
}): string {
  const safeId = (params.identifier || 'document')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const safeType = params.docType
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const datePart = (params.date || new Date().toISOString().slice(0, 10)).replace(/[^0-9-]/g, '');
  return `AAST-${safeType}-${safeId}-${datePart}.pdf`;
}

// Map isolated Arabic Presentation Forms-B back to standard U+0621..U+064A
// because Cairo TTF maps isolated glyphs at U+06xx and contextual forms at U+FE70..U+FEFF.
const ISOLATED_PF_TO_BASE: Record<string, string> = {
  '\uFE80': '\u0621',
  '\uFE81': '\u0622',
  '\uFE83': '\u0623',
  '\uFE85': '\u0624',
  '\uFE87': '\u0625',
  '\uFE89': '\u0626',
  '\uFE8D': '\u0627',
  '\uFE8F': '\u0628',
  '\uFE93': '\u0629',
  '\uFE95': '\u062A',
  '\uFE99': '\u062B',
  '\uFE9D': '\u062C',
  '\uFEA1': '\u062D',
  '\uFEA5': '\u062E',
  '\uFEA9': '\u062F',
  '\uFEAB': '\u0630',
  '\uFEAD': '\u0631',
  '\uFEAF': '\u0632',
  '\uFEB1': '\u0633',
  '\uFEB5': '\u0634',
  '\uFEB9': '\u0635',
  '\uFEBD': '\u0636',
  '\uFEC1': '\u0637',
  '\uFEC5': '\u0638',
  '\uFEC9': '\u0639',
  '\uFECD': '\u063A',
  '\uFED1': '\u0641',
  '\uFED5': '\u0642',
  '\uFED9': '\u0643',
  '\uFEDD': '\u0644',
  '\uFEE1': '\u0645',
  '\uFEE5': '\u0646',
  '\uFEE9': '\u0647',
  '\uFEED': '\u0648',
  '\uFEEF': '\u0649',
  '\uFEF1': '\u064A',
};

const bidiInstance = bidiFactory();

export function reshapeArabicForPdf(
  input: string,
  baseDir: 'rtl' | 'ltr' = 'rtl',
  supportedCodePoints?: ReadonlySet<number>
): string {
  const cleaned = String(input ?? '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u064B-\u065F\u0670\u0640]/g, '')
    .trim();
  if (!cleaned) return '';

  const shapedRaw = reshaper.ArabicShaper.convertArabic(cleaned);
  const normalized = [...shapedRaw].map((ch) => ISOLATED_PF_TO_BASE[ch] ?? ch).join('');
  const levels = bidiInstance.getEmbeddingLevels(normalized, baseDir);
  const reordered = bidiInstance.getReorderedString(normalized, levels);

  if (!supportedCodePoints) return reordered;
  return [...reordered]
    .filter((ch) => {
      const cp = ch.codePointAt(0);
      return cp !== undefined && supportedCodePoints.has(cp);
    })
    .join('');
}
