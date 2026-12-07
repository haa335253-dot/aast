import React from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowUpRight,
  Ban,
  CheckCircle2,
  Clock,
  FileText,
  Lock,
  PackageCheck,
  RotateCcw,
  ShieldAlert,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  ADJUSTMENT_STATUS_LABELS,
  ASSET_STATUS_LABELS,
  COUNT_STATUS_LABELS,
  ISSUE_REQUEST_STATUS_LABELS,
  MAINTENANCE_STATUS_LABELS,
  RECEIPT_STATUS_LABELS,
  RETURN_STATUS_LABELS,
  STOCK_ISSUE_STATUS_LABELS,
  STOCK_STATUS_LABELS,
  UI_TEXT,
  type Language,
} from '../../lib/i18n';
import type {
  AdjustmentStatus,
  AssetStatus,
  EntityStatus,
  InventoryCountStatus,
  IssueRequestStatus,
  MaintenanceStatus,
  ReceiptStatus,
  ReturnStatus,
  StockIssueStatus,
} from '../../types/erp';
import type { ItemStockStatus } from '../../lib/erpUiLogic';

export type StatusBadgeDomain =
  | 'receipt'
  | 'issue_request'
  | 'stock_issue'
  | 'return'
  | 'count'
  | 'adjustment'
  | 'asset'
  | 'maintenance'
  | 'expiry'
  | 'entity'
  | 'item_stock';

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const TONE_CLASSES: Record<Tone, string> = {
  neutral: 'bg-slate-100 text-slate-700 border-slate-200',
  info: 'bg-[#EFF6FF] text-[#1E56A0] border-[#BFDBFE]',
  success: 'bg-teal-50 text-teal-800 border-teal-200',
  warning: 'bg-amber-50 text-amber-800 border-amber-200',
  danger: 'bg-red-50 text-red-700 border-red-200',
};

function resolveBadgeConfig(
  domain: StatusBadgeDomain,
  status: string,
  lang: Language
): { label: string; tone: Tone; Icon: React.ComponentType<{ className?: string }> } {
  const isAr = lang === 'ar';

  switch (domain) {
    case 'receipt': {
      const s = status as ReceiptStatus;
      const label = RECEIPT_STATUS_LABELS[s]?.[lang] ?? status;
      if (s === 'posted') return { label, tone: 'success', Icon: PackageCheck };
      if (s === 'approved') return { label, tone: 'info', Icon: CheckCircle2 };
      if (s === 'pending_approval') return { label, tone: 'warning', Icon: Clock };
      if (s === 'rejected') return { label, tone: 'danger', Icon: XCircle };
      if (s === 'cancelled') return { label, tone: 'danger', Icon: RotateCcw };
      return { label, tone: 'neutral', Icon: FileText };
    }
    case 'issue_request': {
      const s = status as IssueRequestStatus;
      const label = ISSUE_REQUEST_STATUS_LABELS[s]?.[lang] ?? status;
      if (s === 'fully_issued') return { label, tone: 'success', Icon: CheckCircle2 };
      if (s === 'open') return { label, tone: 'info', Icon: ArrowUpRight };
      if (s === 'approved') return { label, tone: 'info', Icon: Lock };
      if (s === 'partially_issued') return { label, tone: 'info', Icon: Clock };
      if (s === 'pending_approval') return { label, tone: 'warning', Icon: Clock };
      if (s === 'rejected') return { label, tone: 'danger', Icon: XCircle };
      if (s === 'cancelled') return { label, tone: 'neutral', Icon: Ban };
      return { label, tone: 'neutral', Icon: FileText };
    }
    case 'stock_issue': {
      const s = status as StockIssueStatus;
      const label = STOCK_ISSUE_STATUS_LABELS[s]?.[lang] ?? status;
      if (s === 'posted') return { label, tone: 'success', Icon: CheckCircle2 };
      if (s === 'partially_issued') return { label, tone: 'info', Icon: Clock };
      if (s === 'cancelled') return { label, tone: 'danger', Icon: Ban };
      return { label, tone: 'neutral', Icon: FileText };
    }
    case 'return': {
      const s = status as ReturnStatus;
      const label = RETURN_STATUS_LABELS[s]?.[lang] ?? status;
      if (s === 'accepted') return { label, tone: 'success', Icon: CheckCircle2 };
      if (s === 'pending_inspection') return { label, tone: 'warning', Icon: Clock };
      if (s === 'quarantined') return { label, tone: 'warning', Icon: ShieldAlert };
      if (s === 'rejected' || s === 'scrapped') return { label, tone: 'danger', Icon: XCircle };
      return { label, tone: 'neutral', Icon: FileText };
    }
    case 'count': {
      const s = status as InventoryCountStatus;
      const label = COUNT_STATUS_LABELS[s]?.[lang] ?? status;
      if (s === 'approved') return { label, tone: 'success', Icon: CheckCircle2 };
      if (s === 'pending_approval') return { label, tone: 'warning', Icon: Clock };
      if (s === 'in_progress') return { label, tone: 'info', Icon: Clock };
      if (s === 'rejected') return { label, tone: 'danger', Icon: XCircle };
      return { label, tone: 'neutral', Icon: FileText };
    }
    case 'adjustment': {
      const s = status as AdjustmentStatus;
      const label = ADJUSTMENT_STATUS_LABELS[s]?.[lang] ?? status;
      if (s === 'posted' || s === 'approved') return { label, tone: 'success', Icon: CheckCircle2 };
      if (s === 'pending_approval') return { label, tone: 'warning', Icon: Clock };
      if (s === 'rejected') return { label, tone: 'danger', Icon: XCircle };
      return { label, tone: 'neutral', Icon: FileText };
    }
    case 'asset': {
      const s = status as AssetStatus;
      const label = ASSET_STATUS_LABELS[s]?.[lang] ?? status;
      if (s === 'in_stock') return { label, tone: 'info', Icon: PackageCheck };
      if (s === 'assigned' || s === 'in_use') return { label, tone: 'success', Icon: CheckCircle2 };
      if (s === 'under_maintenance') return { label, tone: 'warning', Icon: Wrench };
      if (s === 'out_of_service') return { label, tone: 'danger', Icon: AlertTriangle };
      return { label, tone: 'neutral', Icon: Archive };
    }
    case 'maintenance': {
      const s = status as MaintenanceStatus;
      const label = MAINTENANCE_STATUS_LABELS[s]?.[lang] ?? status;
      if (s === 'completed') return { label, tone: 'success', Icon: CheckCircle2 };
      if (s === 'in_progress') return { label, tone: 'info', Icon: Wrench };
      if (s === 'open') return { label, tone: 'warning', Icon: Clock };
      return { label, tone: 'neutral', Icon: Ban };
    }
    case 'expiry': {
      if (status === 'expired') {
        return { label: isAr ? 'منتهي الصلاحية' : 'Expired', tone: 'danger', Icon: XCircle };
      }
      if (status === 'expiring_soon') {
        return { label: isAr ? 'قريب الانتهاء' : 'Expiring Soon', tone: 'warning', Icon: AlertTriangle };
      }
      if (status === 'no_expiry') {
        return { label: isAr ? 'بدون صلاحية' : 'No Expiry', tone: 'neutral', Icon: FileText };
      }
      return { label: isAr ? 'صالح' : 'Valid', tone: 'success', Icon: CheckCircle2 };
    }
    case 'item_stock': {
      const s = status as ItemStockStatus;
      const label = STOCK_STATUS_LABELS[s]?.[lang] ?? status;
      if (s === 'in_stock') return { label, tone: 'success', Icon: CheckCircle2 };
      if (s === 'low_stock') return { label, tone: 'warning', Icon: AlertTriangle };
      if (s === 'out_of_stock') return { label, tone: 'danger', Icon: XCircle };
      return { label, tone: 'neutral', Icon: Ban };
    }
    case 'entity':
    default: {
      const s = status as EntityStatus;
      if (s === 'active') {
        return { label: UI_TEXT[lang].active, tone: 'success', Icon: CheckCircle2 };
      }
      return { label: UI_TEXT[lang].inactive, tone: 'neutral', Icon: Ban };
    }
  }
}

export function StatusBadge({
  domain,
  status,
  lang,
  className = '',
}: {
  domain: StatusBadgeDomain;
  status: string;
  lang: Language;
  className?: string;
}) {
  const { label, tone, Icon } = resolveBadgeConfig(domain, status, lang);
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-semibold whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]} ${className}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}
