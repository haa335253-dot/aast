import { useState } from 'react';
import { Activity, Warehouse as WarehouseIcon } from 'lucide-react';
import type {
  ConsumptionTrendPoint,
  MovementSeriesBucket,
  NavigationIntent,
  StockHealthBreakdown,
  WarehouseDistributionRow,
} from '../../lib/erpUiLogic';
import type { Language } from '../../lib/i18n';

interface Point2D {
  x: number;
  y: number;
}

function buildSmoothSplinePath(pts: Point2D[]): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  if (pts.length === 2) {
    return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)} L ${pts[1].x.toFixed(1)} ${pts[1].y.toFixed(1)}`;
  }

  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i === 0 ? i : i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2 < pts.length ? i + 2 : i + 1];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

/* 1. Inventory Health Donut Card Matching Reference Row 2 Col 1 */
interface InventoryHealthCardProps {
  lang: Language;
  health: StockHealthBreakdown;
  onNavigateIntent: (intent: Omit<NavigationIntent, 'nonce'>) => void;
}

export function InventoryHealthCard({
  lang,
  health,
  onNavigateIntent,
}: InventoryHealthCardProps) {
  const isAr = lang === 'ar';

  const total = Math.max(1, health.activeItemsCount);
  const healthyPct =
    health.activeItemsCount === 0
      ? 100
      : Math.round((health.healthyCount / total) * 100);
  const lowPct =
    health.activeItemsCount === 0
      ? 0
      : Math.round((health.lowStockCount / total) * 100);
  const outPct =
    health.activeItemsCount === 0
      ? 0
      : Math.max(0, 100 - healthyPct - lowPct);

  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const healthyRatio = health.activeItemsCount === 0 ? 1 : health.healthyCount / total;
  const lowRatio = health.activeItemsCount === 0 ? 0 : health.lowStockCount / total;
  const outRatio = health.activeItemsCount === 0 ? 0 : health.outOfStockCount / total;

  const healthyLen = healthyRatio * circumference;
  const lowLen = lowRatio * circumference;
  const outLen = outRatio * circumference;

  return (
    <section className="mcc-glass-card p-4 flex flex-col justify-between gap-3 h-full">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-white">
          {isAr ? 'صحة المخزون' : 'Inventory Health'}
        </h3>
      </div>

      <div className="flex items-center justify-between gap-3 my-auto">
        {/* Thick Neon-Teal Donut inside explicit LTR wrapper */}
        <div dir="ltr" className="relative w-28 h-28 shrink-0 flex items-center justify-center">
          <svg
            viewBox="0 0 112 112"
            className="w-28 h-28 -rotate-90"
            role="img"
            aria-label={
              isAr
                ? `نسبة صحة المخزون ${health.healthPercentage}%`
                : `Inventory health ${health.healthPercentage}%`
            }
          >
            <circle
              cx="56"
              cy="56"
              r={radius}
              fill="none"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth="12"
            />
            {healthyLen > 0 && (
              <circle
                cx="56"
                cy="56"
                r={radius}
                fill="none"
                stroke="#14B8A6"
                strokeWidth="12"
                strokeDasharray={`${healthyLen} ${circumference}`}
                strokeDashoffset={0}
              />
            )}
            {lowLen > 0 && (
              <circle
                cx="56"
                cy="56"
                r={radius}
                fill="none"
                stroke="#F59E0B"
                strokeWidth="12"
                strokeDasharray={`${lowLen} ${circumference}`}
                strokeDashoffset={-healthyLen}
              />
            )}
            {outLen > 0 && (
              <circle
                cx="56"
                cy="56"
                r={radius}
                fill="none"
                stroke="#EF4444"
                strokeWidth="12"
                strokeDasharray={`${outLen} ${circumference}`}
                strokeDashoffset={-(healthyLen + lowLen)}
              />
            )}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
            <span className="text-xl font-bold font-mono-tabular text-white leading-none">
              {health.healthPercentage}%
            </span>
            <span className="text-[10px] font-semibold text-[#2DD4BF] mt-1">
              ✓ {isAr ? 'مستقر' : 'Healthy'}
            </span>
          </div>
        </div>

        {/* Breakdown Legend */}
        <div className="flex-1 min-w-0 space-y-2.5">
          <button
            type="button"
            onClick={() => onNavigateIntent({ section: 'items' })}
            title={`${health.healthyCount} ${isAr ? 'صنف' : 'items'}`}
            className="w-full flex items-center justify-between gap-2 text-xs hover:bg-white/[0.04] px-1.5 py-1 rounded-md transition-colors"
          >
            <span className="inline-flex items-center gap-2 text-slate-200 truncate">
              <span className="w-2.5 h-2.5 rounded-full bg-[#2DD4BF] shrink-0" />
              <span className="truncate">{isAr ? 'آمن' : 'Healthy'}</span>
            </span>
            <span className="font-mono-tabular font-bold text-white shrink-0">
              {healthyPct}%
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigateIntent({ section: 'items', filterStatus: 'low_stock' })}
            title={`${health.lowStockCount} ${isAr ? 'صنف' : 'items'}`}
            className="w-full flex items-center justify-between gap-2 text-xs hover:bg-white/[0.04] px-1.5 py-1 rounded-md transition-colors"
          >
            <span className="inline-flex items-center gap-2 text-slate-200 truncate">
              <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B] shrink-0" />
              <span className="truncate">{isAr ? 'منخفض' : 'Low Stock'}</span>
            </span>
            <span className="font-mono-tabular font-bold text-amber-300 shrink-0">
              {lowPct}%
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigateIntent({ section: 'items', filterStatus: 'out_of_stock' })}
            title={`${health.outOfStockCount} ${isAr ? 'صنف' : 'items'}`}
            className="w-full flex items-center justify-between gap-2 text-xs hover:bg-white/[0.04] px-1.5 py-1 rounded-md transition-colors"
          >
            <span className="inline-flex items-center gap-2 text-slate-200 truncate">
              <span className="w-2.5 h-2.5 rounded-full bg-[#EF4444] shrink-0" />
              <span className="truncate">{isAr ? 'نافد' : 'Out of Stock'}</span>
            </span>
            <span className="font-mono-tabular font-bold text-rose-300 shrink-0">
              {outPct}%
            </span>
          </button>
        </div>
      </div>
    </section>
  );
}

/* 2. Inventory Movement Smooth Dual Spline Chart Matching Reference Row 2 Col 2 */
interface InwardOutwardChartProps {
  lang: Language;
  series: MovementSeriesBucket[];
  periodDays: 7 | 30 | 90;
}

export function InwardOutwardChart({ lang, series, periodDays }: InwardOutwardChartProps) {
  const isAr = lang === 'ar';
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  const hasData = series.some((b) => b.inward > 0 || b.outward > 0);
  const maxVal = Math.max(1, ...series.flatMap((b) => [b.inward, b.outward]));

  const activeIndex =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < series.length
      ? selectedIdx
      : series.length - 1;
  const activeBucket = series[activeIndex];

  const svgWidth = 460;
  const svgHeight = 165;
  const padLeft = 34;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 24;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;

  const inboundPts: Point2D[] = series.map((b, idx) => {
    const x = series.length <= 1 ? padLeft + plotW / 2 : padLeft + (idx / (series.length - 1)) * plotW;
    const y = padTop + plotH - (b.inward / maxVal) * plotH;
    return { x, y };
  });

  const outboundPts: Point2D[] = series.map((b, idx) => {
    const x = series.length <= 1 ? padLeft + plotW / 2 : padLeft + (idx / (series.length - 1)) * plotW;
    const y = padTop + plotH - (b.outward / maxVal) * plotH;
    return { x, y };
  });

  const inboundLine = buildSmoothSplinePath(inboundPts);
  const outboundLine = buildSmoothSplinePath(outboundPts);
  const baseBottom = (padTop + plotH).toFixed(1);

  const inboundArea =
    inboundPts.length > 0
      ? `${inboundLine} L ${inboundPts[inboundPts.length - 1].x.toFixed(1)} ${baseBottom} L ${inboundPts[0].x.toFixed(1)} ${baseBottom} Z`
      : '';
  const outboundArea =
    outboundPts.length > 0
      ? `${outboundLine} L ${outboundPts[outboundPts.length - 1].x.toFixed(1)} ${baseBottom} L ${outboundPts[0].x.toFixed(1)} ${baseBottom} Z`
      : '';

  const yTicks = [0, 0.33, 0.66, 1];

  return (
    <section className="mcc-glass-card p-4 flex flex-col justify-between gap-2.5 h-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-white">
          {isAr ? 'حركة المخزون' : 'Inventory Movement'}
        </h3>
        <div className="flex items-center gap-3.5 text-[11px] font-medium text-slate-300 shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#2DD4BF]" />
            <span>{isAr ? 'وارد' : 'Inbound'}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#38BDF8]" />
            <span>{isAr ? 'منصرف' : 'Outbound'}</span>
          </span>
        </div>
      </div>

      {!hasData ? (
        <div className="flex-1 min-h-[145px] rounded-xl border border-dashed border-white/10 bg-white/[0.02] flex flex-col items-center justify-center text-center px-4">
          <Activity className="w-5 h-5 text-slate-400 mb-1.5" />
          <p className="text-xs font-semibold text-slate-300">
            {isAr
              ? `لا توجد حركات وارد أو صرف خلال آخر ${periodDays} يوم`
              : `No inbound or outbound movements in the last ${periodDays} days`}
          </p>
        </div>
      ) : (
        <div className="space-y-1.5 flex-1 flex flex-col justify-between">
          <div dir="ltr" className="w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              className="w-full h-40 min-w-[300px]"
              role="img"
              aria-label={
                isAr ? 'مخطط حركة الوارد والمنصرف' : 'Inbound versus outbound inventory movement chart'
              }
            >
              <defs>
                <linearGradient id="inboundAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#2DD4BF" stopOpacity="0.26" />
                  <stop offset="100%" stopColor="#2DD4BF" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="outboundAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
                </linearGradient>
              </defs>

              {yTicks.map((ratio) => {
                const y = padTop + plotH * (1 - ratio);
                const tickVal = Math.round(maxVal * ratio);
                const label =
                  tickVal >= 1000 ? `${(tickVal / 1000).toFixed(tickVal % 1000 === 0 ? 0 : 1)}K` : String(tickVal);
                return (
                  <g key={ratio}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={svgWidth - padRight}
                      y2={y}
                      stroke="rgba(148, 197, 238, 0.1)"
                      strokeDasharray={ratio === 0 ? undefined : '2 3'}
                    />
                    <text
                      x={padLeft - 6}
                      y={y + 3}
                      textAnchor="end"
                      className="fill-slate-400 text-[9px]"
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      {label}
                    </text>
                  </g>
                );
              })}

              {outboundArea && <path d={outboundArea} fill="url(#outboundAreaGrad)" />}
              {inboundArea && <path d={inboundArea} fill="url(#inboundAreaGrad)" />}

              {outboundLine && (
                <path
                  d={outboundLine}
                  fill="none"
                  stroke="#38BDF8"
                  strokeWidth={2}
                  strokeLinecap="round"
                />
              )}
              {inboundLine && (
                <path
                  d={inboundLine}
                  fill="none"
                  stroke="#2DD4BF"
                  strokeWidth={2.2}
                  strokeLinecap="round"
                />
              )}

              {series.map((bucket, idx) => {
                const inPt = inboundPts[idx];
                const outPt = outboundPts[idx];
                const isSelected = idx === activeIndex;
                return (
                  <g
                    key={bucket.dateKey}
                    className="cursor-pointer"
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={() => setSelectedIdx(idx)}
                  >
                    <rect
                      x={inPt.x - 16}
                      y={padTop}
                      width={32}
                      height={plotH}
                      fill="transparent"
                    />
                    <circle
                      cx={outPt.x}
                      cy={outPt.y}
                      r={isSelected ? 4 : 2.8}
                      fill={isSelected ? '#FFFFFF' : '#38BDF8'}
                      stroke="#081C31"
                      strokeWidth={1.2}
                    />
                    <circle
                      cx={inPt.x}
                      cy={inPt.y}
                      r={isSelected ? 4.2 : 3}
                      fill={isSelected ? '#FFFFFF' : '#2DD4BF'}
                      stroke="#081C31"
                      strokeWidth={1.2}
                    />
                    <text
                      x={inPt.x}
                      y={svgHeight - 6}
                      textAnchor="middle"
                      className={`text-[9px] ${isSelected ? 'fill-[#22D3EE] font-bold' : 'fill-slate-400'}`}
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      {bucket.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {activeBucket && (
            <div className="px-2.5 py-1 rounded-lg bg-[#051424]/70 border border-white/10 flex items-center justify-between gap-2 text-[11px] font-mono-tabular">
              <span className="text-slate-300">{activeBucket.dateKey}</span>
              <div className="flex items-center gap-3">
                <span className="text-[#2DD4BF] font-semibold">
                  +{activeBucket.inward.toLocaleString()}
                </span>
                <span className="text-[#38BDF8] font-semibold">
                  -{activeBucket.outward.toLocaleString()}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/* 3. Warehouse Distribution Donut Card Matching Reference Row 2 Col 3 */
const WH_COLORS = ['#14B8A6', '#38BDF8', '#F59E0B', '#64748B', '#A855F7'];

interface WarehouseDistributionCardProps {
  lang: Language;
  warehouses: WarehouseDistributionRow[];
  onNavigateIntent: (intent: Omit<NavigationIntent, 'nonce'>) => void;
}

export function WarehouseDistributionCard({
  lang,
  warehouses,
  onNavigateIntent,
}: WarehouseDistributionCardProps) {
  const isAr = lang === 'ar';
  const totalQty = warehouses.reduce((s, w) => s + w.totalQuantity, 0);
  const topRows = warehouses.slice(0, 4);

  const radius = 42;
  const circumference = 2 * Math.PI * radius;

  let cumulativeOffset = 0;
  const segments = topRows.map((wh, idx) => {
    const ratio = totalQty > 0 ? wh.totalQuantity / totalQty : idx === 0 ? 1 : 0;
    const len = ratio * circumference;
    const offset = -cumulativeOffset;
    cumulativeOffset += len;
    const pct = totalQty > 0 ? Math.round((wh.totalQuantity / totalQty) * 100) : 0;
    return {
      wh,
      color: WH_COLORS[idx % WH_COLORS.length],
      len,
      offset,
      pct,
    };
  });

  return (
    <section className="mcc-glass-card p-4 flex flex-col justify-between gap-3 h-full">
      <h3 className="text-sm font-bold text-white">
        {isAr ? 'توزيع المخازن' : 'Warehouse Distribution'}
      </h3>

      {warehouses.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-xs text-slate-400 py-6">
          {isAr ? 'لا توجد مخازن مسجلة' : 'No warehouses registered'}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3 my-auto">
          <div dir="ltr" className="relative w-24 h-24 shrink-0 flex items-center justify-center">
            <svg viewBox="0 0 108 108" className="w-24 h-24 -rotate-90" aria-hidden="true">
              <circle
                cx="54"
                cy="54"
                r={radius}
                fill="none"
                stroke="rgba(255,255,255,0.08)"
                strokeWidth="12"
              />
              {segments.map((seg) =>
                seg.len > 0 ? (
                  <circle
                    key={seg.wh.warehouseId}
                    cx="54"
                    cy="54"
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth="12"
                    strokeDasharray={`${seg.len} ${circumference}`}
                    strokeDashoffset={seg.offset}
                  />
                ) : null
              )}
            </svg>
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="w-9 h-9 rounded-lg bg-[#092038] border border-white/10 text-[#38BDF8] flex items-center justify-center">
                <WarehouseIcon className="w-4 h-4" />
              </div>
            </div>
          </div>

          <div className="flex-1 min-w-0 space-y-1.5">
            {segments.map((seg) => (
              <button
                key={seg.wh.warehouseId}
                type="button"
                onClick={() => onNavigateIntent({ section: 'inventory', subTab: 'balances' })}
                className="w-full flex items-center justify-between gap-2 text-xs hover:bg-white/[0.04] px-1.5 py-1 rounded-md transition-colors"
              >
                <span className="inline-flex items-center gap-2 text-slate-200 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: seg.color }}
                  />
                  <span className="truncate">{isAr ? seg.wh.nameAr : seg.wh.nameEn}</span>
                </span>
                <span className="font-mono-tabular font-bold text-white shrink-0">
                  {seg.pct}%
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

/* Kept for secondary analytics compatibility */
interface ConsumptionTrendChartProps {
  lang: Language;
  series: ConsumptionTrendPoint[];
  periodDays: 7 | 30 | 90;
}

export function ConsumptionTrendChart({ lang, series, periodDays }: ConsumptionTrendChartProps) {
  const isAr = lang === 'ar';
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  const hasData = series.some((p) => p.consumedUnits > 0);
  const maxVal = Math.max(1, ...series.map((p) => p.consumedUnits));
  const totalConsumed = series.reduce((s, p) => s + p.consumedUnits, 0);

  const activeIndex =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < series.length
      ? selectedIdx
      : series.length - 1;
  const activePoint = series[activeIndex];

  const svgWidth = 480;
  const svgHeight = 165;
  const padLeft = 36;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 24;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;

  const coords = series.map((p, idx) => {
    const x =
      series.length <= 1 ? padLeft + plotW / 2 : padLeft + (idx / (series.length - 1)) * plotW;
    const y = padTop + plotH - (p.consumedUnits / maxVal) * plotH;
    return { x, y, point: p, idx };
  });

  const linePath = buildSmoothSplinePath(coords);
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : '';

  return (
    <section className="mcc-glass-card p-4 flex flex-col justify-between gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-white">
          {isAr
            ? `اتجاه استهلاك المخزون (آخر ${periodDays} يوم)`
            : `Consumption Trend (${periodDays}d)`}
        </h3>
        <span className="text-xs font-mono-tabular text-[#38BDF8] font-semibold">
          {totalConsumed.toLocaleString()} {isAr ? 'وحدة' : 'units'}
        </span>
      </div>

      {!hasData ? (
        <div className="h-36 rounded-xl border border-dashed border-white/10 bg-white/[0.02] flex items-center justify-center text-xs text-slate-400">
          {isAr ? 'لا توجد عمليات صرف مسجلة في هذه الفترة' : 'No consumption events in selected period'}
        </div>
      ) : (
        <div className="space-y-2">
          <div dir="ltr" className="w-full overflow-x-auto">
            <svg viewBox={`0 0 ${svgWidth} ${svgHeight}`} className="w-full h-36 min-w-[300px]">
              {areaPath && <path d={areaPath} fill="#22D3EE" fillOpacity="0.14" />}
              {linePath && (
                <path d={linePath} fill="none" stroke="#22D3EE" strokeWidth={2.2} strokeLinecap="round" />
              )}
              {coords.map(({ x, y, point, idx }) => {
                const isSelected = idx === activeIndex;
                return (
                  <g
                    key={point.dateKey}
                    className="cursor-pointer"
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={() => setSelectedIdx(idx)}
                  >
                    <circle cx={x} cy={y} r={12} fill="transparent" />
                    <circle
                      cx={x}
                      cy={y}
                      r={isSelected ? 4.5 : 3}
                      fill={isSelected ? '#FFFFFF' : '#22D3EE'}
                    />
                    <text
                      x={x}
                      y={svgHeight - 6}
                      textAnchor="middle"
                      className={`text-[9px] ${isSelected ? 'fill-[#22D3EE] font-bold' : 'fill-slate-400'}`}
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      {point.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
          {activePoint && (
            <div className="px-2.5 py-1 rounded-lg bg-[#051424]/70 border border-white/10 flex items-center justify-between text-[11px] font-mono-tabular text-slate-300">
              <span>{activePoint.dateKey}</span>
              <span className="text-[#22D3EE] font-semibold">
                {activePoint.consumedUnits.toLocaleString()} ({activePoint.outwardEvents})
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
