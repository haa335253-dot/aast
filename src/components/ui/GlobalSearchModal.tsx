import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Building,
  ClipboardCheck,
  ClipboardList,
  Package,
  PackageCheck,
  RotateCcw,
  Search,
  Stethoscope,
  Truck,
  X,
} from 'lucide-react';
import {
  buildGlobalSearchResults,
  type GlobalSearchCategory,
  type GlobalSearchDataset,
  type GlobalSearchResultItem,
  type NavigationIntent,
} from '../../lib/erpUiLogic';
import { UI_TEXT, type Language } from '../../lib/i18n';

interface GlobalSearchModalProps {
  open: boolean;
  lang: Language;
  dataset: GlobalSearchDataset;
  onClose: () => void;
  onNavigate: (intent: Omit<NavigationIntent, 'nonce'>) => void;
}

const CATEGORY_LABELS: Record<GlobalSearchCategory, { ar: string; en: string }> = {
  items: { ar: 'الأصناف', en: 'Items' },
  receipts: { ar: 'أذون الاستلام الوارد', en: 'Stock Receipts' },
  issue_requests: { ar: 'طلبات الصرف', en: 'Issue Requests' },
  stock_issues: { ar: 'أذون الصرف', en: 'Stock Issues' },
  returns: { ar: 'المرتجعات', en: 'Returns' },
  counts: { ar: 'محاضر الجرد', en: 'Inventory Counts' },
  adjustments: { ar: 'التسويات المخزنية', en: 'Adjustments' },
  departments: { ar: 'الأقسام', en: 'Departments' },
  suppliers: { ar: 'الموردون', en: 'Suppliers' },
  assets: { ar: 'الأجهزة الطبية والأصول', en: 'Equipment & Assets' },
};

function CategoryIcon({ category }: { category: GlobalSearchCategory }) {
  switch (category) {
    case 'items':
      return <Package className="w-4 h-4 text-[#1E56A0]" />;
    case 'receipts':
      return <PackageCheck className="w-4 h-4 text-teal-700" />;
    case 'issue_requests':
      return <ClipboardList className="w-4 h-4 text-amber-600" />;
    case 'stock_issues':
      return <ArrowRight className="w-4 h-4 text-[#0F3D5E]" />;
    case 'returns':
      return <RotateCcw className="w-4 h-4 text-slate-600" />;
    case 'counts':
    case 'adjustments':
      return <ClipboardCheck className="w-4 h-4 text-slate-700" />;
    case 'departments':
      return <Building className="w-4 h-4 text-slate-600" />;
    case 'suppliers':
      return <Truck className="w-4 h-4 text-slate-600" />;
    case 'assets':
      return <Stethoscope className="w-4 h-4 text-teal-700" />;
  }
}

export function GlobalSearchModal({
  open,
  lang,
  dataset,
  onClose,
  onNavigate,
}: GlobalSearchModalProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  const results = useMemo(
    () => buildGlobalSearchResults(query, dataset, lang, 4),
    [query, dataset, lang]
  );

  useEffect(() => {
    setSelectedIndex(0);
  }, [results.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown' && results.length > 0) {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % results.length);
      } else if (e.key === 'ArrowUp' && results.length > 0) {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + results.length) % results.length);
      } else if (e.key === 'Enter' && results[selectedIndex]) {
        e.preventDefault();
        onNavigate(results[selectedIndex].intent);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, results, selectedIndex, onClose, onNavigate]);

  const grouped = useMemo(() => {
    const map = new Map<GlobalSearchCategory, GlobalSearchResultItem[]>();
    for (const r of results) {
      const list = map.get(r.category) ?? [];
      list.push(r);
      map.set(r.category, list);
    }
    return Array.from(map.entries());
  }, [results]);

  if (!open) return null;

  let flatIdx = -1;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#061829]/65 backdrop-blur-[2px] flex items-start justify-center pt-[10vh] p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-label={t.globalSearchPlaceholder}
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl border border-[#DCE4EE] shadow-2xl w-full max-w-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[#DCE4EE] bg-[#F8FAFD] flex items-center gap-3">
          <Search className="w-5 h-5 text-[#0891B2] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.globalSearchPlaceholder}
            className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label={t.close}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-3">
          {!query.trim() ? (
            <div className="py-10 text-center space-y-1.5">
              <p className="text-sm font-semibold text-slate-700">
                {isAr
                  ? 'ابحث بالكود أو الباركود أو الاسم أو رقم المستند'
                  : 'Search by item code, barcode, name, voucher number, supplier, or asset'}
              </p>
              <p className="text-xs text-slate-500">
                {isAr
                  ? 'استخدم الأسهم للتنقل و Enter للفتح الفوري'
                  : 'Use Up/Down arrows to navigate and Enter to open immediately'}
              </p>
            </div>
          ) : results.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">{t.noSearchResults}</div>
          ) : (
            <div className="space-y-4">
              {grouped.map(([cat, list]) => (
                <div key={cat} className="space-y-1">
                  <p className="px-2.5 text-xs font-bold text-slate-500">
                    {CATEGORY_LABELS[cat][lang]}
                  </p>
                  {list.map((item) => {
                    flatIdx += 1;
                    const idx = flatIdx;
                    const active = idx === selectedIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onMouseEnter={() => setSelectedIndex(idx)}
                        onClick={() => {
                          onNavigate(item.intent);
                          onClose();
                        }}
                        className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-start transition-colors ${
                          active ? 'bg-[#EFF6FF] text-[#0F3D5E]' : 'hover:bg-slate-50 text-slate-800'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                            <CategoryIcon category={item.category} />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold truncate">{item.title}</p>
                            <p className="text-xs text-slate-500 truncate">{item.subtitle}</p>
                          </div>
                        </div>
                        <span className="font-mono-tabular text-xs font-semibold text-slate-600 shrink-0">
                          {item.code}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
