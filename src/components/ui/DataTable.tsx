import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  FileSpreadsheet,
  Inbox,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { UI_TEXT, type Language } from '../../lib/i18n';
import { sortAndPaginateRows } from '../../lib/erpUiLogic';

export interface DataTableColumn<T> {
  key: string;
  header: string;
  align?: 'start' | 'end' | 'center';
  sortable?: boolean;
  sortValue?: (row: T) => string | number | null | undefined;
  exportValue?: (row: T) => string | number | boolean | null | undefined;
  render: (row: T) => React.ReactNode;
  defaultHidden?: boolean;
  widthClass?: string;
}

export interface DataTableFilterPreset {
  id: string;
  name: string;
  search: string;
  payload?: Record<string, string>;
}

interface DataTableProps<T> {
  tableId: string;
  lang: Language;
  rows: T[];
  columns: DataTableColumn<T>[];
  getRowId: (row: T) => string;
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  filterSlot?: React.ReactNode;
  currentFilterPayload?: Record<string, string>;
  onApplyFilterPreset?: (preset: DataTableFilterPreset) => void;
  defaultSortKey?: string;
  defaultSortDir?: 'asc' | 'desc';
  initialPageSize?: number;
  loading?: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  onRowClick?: (row: T) => void;
  selectable?: boolean;
  selectedIds?: string[];
  onSelectionChange?: (ids: string[]) => void;
  bulkActionsSlot?: (selectedRows: T[], clearSelection: () => void) => React.ReactNode;
  exportFileName?: string;
  exportSheetName?: string;
  enablePrint?: boolean;
  toolbarExtraSlot?: React.ReactNode;
}

export function DataTable<T>({
  tableId,
  lang,
  rows,
  columns,
  getRowId,
  searchValue,
  onSearchChange,
  searchPlaceholder,
  filterSlot,
  currentFilterPayload,
  onApplyFilterPreset,
  defaultSortKey,
  defaultSortDir = 'asc',
  initialPageSize = 10,
  loading = false,
  errorMessage = null,
  onRetry,
  emptyTitle,
  emptyDescription,
  emptyActionLabel,
  onEmptyAction,
  onRowClick,
  selectable = false,
  selectedIds,
  onSelectionChange,
  bulkActionsSlot,
  exportFileName,
  exportSheetName,
  enablePrint = true,
  toolbarExtraSlot,
}: DataTableProps<T>) {
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];

  const [localSearch, setLocalSearch] = useState(searchValue ?? '');
  const [sortKey, setSortKey] = useState<string | null>(defaultSortKey ?? null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(defaultSortDir);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const [showPresetsMenu, setShowPresetsMenu] = useState(false);
  const [presetNameInput, setPresetNameInput] = useState('');

  const [hiddenCols, setHiddenCols] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(`aast_cols_${tableId}`);
      if (saved) return JSON.parse(saved) as string[];
    } catch {
      // ignore local UI preference errors
    }
    return columns.filter((c) => c.defaultHidden).map((c) => c.key);
  });

  const [presets, setPresets] = useState<DataTableFilterPreset[]>(() => {
    try {
      const saved = localStorage.getItem(`aast_presets_${tableId}`);
      if (saved) return JSON.parse(saved) as DataTableFilterPreset[];
    } catch {
      // ignore
    }
    return [];
  });

  // Debounce external search propagation
  useEffect(() => {
    if (searchValue !== undefined && searchValue !== localSearch) {
      setLocalSearch(searchValue);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchValue]);

  useEffect(() => {
    if (!onSearchChange) return;
    const id = setTimeout(() => {
      onSearchChange(localSearch);
      setPage(1);
    }, 180);
    return () => clearTimeout(id);
  }, [localSearch, onSearchChange]);

  useEffect(() => {
    setPage(1);
  }, [rows.length]);

  const toggleColumnVisibility = (key: string) => {
    setHiddenCols((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      try {
        localStorage.setItem(`aast_cols_${tableId}`, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const saveCurrentPreset = () => {
    const clean = presetNameInput.trim();
    if (!clean) return;
    const next: DataTableFilterPreset[] = [
      ...presets,
      {
        id: `${Date.now()}`,
        name: clean,
        search: localSearch,
        payload: currentFilterPayload,
      },
    ];
    setPresets(next);
    setPresetNameInput('');
    try {
      localStorage.setItem(`aast_presets_${tableId}`, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const deletePreset = (id: string) => {
    const next = presets.filter((p) => p.id !== id);
    setPresets(next);
    try {
      localStorage.setItem(`aast_presets_${tableId}`, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const visibleColumns = useMemo(
    () => columns.filter((c) => !hiddenCols.includes(c.key)),
    [columns, hiddenCols]
  );

  const columnMap = useMemo(() => new Map(columns.map((c) => [c.key, c])), [columns]);

  const { sortedRows, pagedRows, totalPages, safePage } = useMemo(
    () =>
      sortAndPaginateRows({
        rows,
        sortKey,
        sortDir,
        getSortValue: (row, key) => {
          const col = columnMap.get(key);
          return col?.sortValue ? col.sortValue(row) : undefined;
        },
        page,
        pageSize,
      }),
    [rows, sortKey, sortDir, columnMap, page, pageSize]
  );

  const handleSort = (col: DataTableColumn<T>) => {
    if (!col.sortable && !col.sortValue) return;
    if (sortKey === col.key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(col.key);
      setSortDir('asc');
    }
  };

  const handleExportExcel = async () => {
    const exportCols = visibleColumns.filter((c) => c.exportValue);
    const colsToUse = exportCols.length > 0 ? exportCols : visibleColumns.filter((c) => c.sortValue);
    const payload = sortedRows.map((row) => {
      const record: Record<string, string | number | boolean | null | undefined> = {};
      for (const col of colsToUse) {
        record[col.header] = col.exportValue
          ? col.exportValue(row)
          : col.sortValue
          ? col.sortValue(row)
          : '';
      }
      return record;
    });
    const { exportRowsToExcel } = await import('../../lib/excelImport');
    exportRowsToExcel(exportFileName || tableId, exportSheetName || 'Data', payload);
  };

  const selectedSet = useMemo(() => new Set(selectedIds ?? []), [selectedIds]);
  const selectedRowObjects = useMemo(
    () => rows.filter((r) => selectedSet.has(getRowId(r))),
    [rows, selectedSet, getRowId]
  );

  const allPagedSelected =
    selectable && pagedRows.length > 0 && pagedRows.every((r) => selectedSet.has(getRowId(r)));

  const toggleAllPaged = () => {
    if (!onSelectionChange) return;
    const pagedIds = pagedRows.map((r) => getRowId(r));
    if (allPagedSelected) {
      onSelectionChange((selectedIds ?? []).filter((id) => !pagedIds.includes(id)));
    } else {
      const merged = new Set([...(selectedIds ?? []), ...pagedIds]);
      onSelectionChange(Array.from(merged));
    }
  };

  const toggleRow = (id: string) => {
    if (!onSelectionChange) return;
    if (selectedSet.has(id)) {
      onSelectionChange((selectedIds ?? []).filter((x) => x !== id));
    } else {
      onSelectionChange([...(selectedIds ?? []), id]);
    }
  };

  const startItem = sortedRows.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endItem = Math.min(sortedRows.length, safePage * pageSize);

  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
      {/* Toolbar */}
      <div className="p-4 border-b border-slate-200 space-y-3 no-print">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
            {onSearchChange && (
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  type="text"
                  value={localSearch}
                  onChange={(e) => setLocalSearch(e.target.value)}
                  placeholder={searchPlaceholder || t.search}
                  className="w-full ps-9 pe-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-slate-50/70 text-sm text-slate-900 focus:bg-white focus:border-[#1E56A0] focus:outline-none transition-colors"
                />
              </div>
            )}
            {filterSlot}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {toolbarExtraSlot}

            {/* Saved Presets Dropdown */}
            {onApplyFilterPreset && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowPresetsMenu((p) => !p);
                    setShowColumnMenu(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Bookmark className="w-3.5 h-3.5 text-[#1E56A0]" />
                  <span>{t.presets}</span>
                </button>
                {showPresetsMenu && (
                  <div className="absolute end-0 mt-1.5 w-72 bg-white rounded-xl border border-slate-200 shadow-lg z-30 p-3 space-y-2.5">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={presetNameInput}
                        onChange={(e) => setPresetNameInput(e.target.value)}
                        placeholder={isAr ? 'اسم الفلتر...' : 'Preset name...'}
                        className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={saveCurrentPreset}
                        className="px-2.5 py-1.5 rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46] whitespace-nowrap"
                      >
                        {t.save}
                      </button>
                    </div>
                    {presets.length === 0 ? (
                      <p className="text-xs text-slate-400 text-center py-2">
                        {isAr ? 'لا توجد فلاتر محفوظة' : 'No saved presets'}
                      </p>
                    ) : (
                      <div className="space-y-1 max-h-48 overflow-y-auto">
                        {presets.map((p) => (
                          <div key={p.id} className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-50">
                            <button
                              type="button"
                              onClick={() => {
                                setLocalSearch(p.search);
                                onApplyFilterPreset(p);
                                setShowPresetsMenu(false);
                              }}
                              className="text-xs font-medium text-slate-700 hover:text-[#1E56A0] truncate text-start flex-1"
                            >
                              {p.name}
                            </button>
                            <button
                              type="button"
                              onClick={() => deletePreset(p.id)}
                              className="p-1 text-slate-400 hover:text-red-600"
                              aria-label={isAr ? 'حذف الفلتر' : 'Delete preset'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Column Visibility Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowColumnMenu((p) => !p);
                  setShowPresetsMenu(false);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Columns3 className="w-3.5 h-3.5 text-slate-500" />
                <span>{t.columns}</span>
              </button>
              {showColumnMenu && (
                <div className="absolute end-0 mt-1.5 w-56 bg-white rounded-xl border border-slate-200 shadow-lg z-30 p-2.5 space-y-1 max-h-64 overflow-y-auto">
                  {columns.map((col) => {
                    const checked = !hiddenCols.includes(col.key);
                    return (
                      <label
                        key={col.key}
                        className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-50 cursor-pointer text-xs text-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleColumnVisibility(col.key)}
                          className="rounded border-slate-300 text-[#0F3D5E]"
                        />
                        <span className="truncate">{col.header}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {exportFileName && (
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={sortedRows.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700" />
                <span>{t.exportExcel}</span>
              </button>
            )}

            {enablePrint && (
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5 text-slate-600" />
                <span>{t.print}</span>
              </button>
            )}
          </div>
        </div>

        {/* Bulk Actions Bar */}
        {selectable && selectedRowObjects.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE]">
            <div className="flex items-center gap-3 text-xs font-semibold text-[#0F3D5E]">
              <span className="font-mono-tabular">
                {selectedRowObjects.length} {t.selectedRows}
              </span>
              <button
                type="button"
                onClick={() => onSelectionChange?.([])}
                className="underline hover:text-[#1E56A0]"
              >
                {t.clearSelection}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {bulkActionsSlot?.(selectedRowObjects, () => onSelectionChange?.([]))}
            </div>
          </div>
        )}
      </div>

      {/* Table Body / States */}
      {errorMessage ? (
        <div className="p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-red-700">{errorMessage}</p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46]"
            >
              <RefreshCw className="w-4 h-4" />
              <span>{t.refresh}</span>
            </button>
          )}
        </div>
      ) : loading ? (
        <div className="p-4 space-y-2.5">
          {[0, 1, 2, 3, 4].map((idx) => (
            <div key={idx} className="h-11 rounded-lg bg-slate-100/80 border border-slate-100" />
          ))}
        </div>
      ) : sortedRows.length === 0 ? (
        <div className="py-14 px-6 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
            <Inbox className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <p className="text-sm font-bold text-slate-900">{emptyTitle || t.noData}</p>
            {emptyDescription && <p className="text-xs text-slate-500">{emptyDescription}</p>}
          </div>
          {emptyActionLabel && onEmptyAction && (
            <button
              type="button"
              onClick={onEmptyAction}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46]"
            >
              <Plus className="w-4 h-4" />
              <span>{emptyActionLabel}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10">
              <tr>
                {selectable && (
                  <th className="w-10 px-3 py-3 text-center no-print">
                    <input
                      type="checkbox"
                      checked={allPagedSelected}
                      onChange={toggleAllPaged}
                      aria-label={isAr ? 'تحديد الكل' : 'Select all'}
                      className="rounded border-slate-300 text-[#0F3D5E]"
                    />
                  </th>
                )}
                {visibleColumns.map((col) => {
                  const canSort = Boolean(col.sortable || col.sortValue);
                  const isSorted = sortKey === col.key;
                  const alignClass =
                    col.align === 'end'
                      ? 'text-end'
                      : col.align === 'center'
                      ? 'text-center'
                      : 'text-start';
                  return (
                    <th
                      key={col.key}
                      className={`px-3.5 py-3 text-xs font-bold text-slate-600 whitespace-nowrap ${alignClass} ${col.widthClass || ''}`}
                    >
                      {canSort ? (
                        <button
                          type="button"
                          onClick={() => handleSort(col)}
                          className="inline-flex items-center gap-1 hover:text-slate-900 transition-colors"
                        >
                          <span>{col.header}</span>
                          {isSorted ? (
                            sortDir === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-[#1E56A0]" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5 text-[#1E56A0]" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 text-slate-400" />
                          )}
                        </button>
                      ) : (
                        col.header
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {pagedRows.map((row) => {
                const rowId = getRowId(row);
                const isSelected = selectedSet.has(rowId);
                return (
                  <tr
                    key={rowId}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={`min-h-[44px] transition-colors ${
                      isSelected ? 'bg-[#EFF6FF]/60' : 'hover:bg-slate-50/90'
                    } ${onRowClick ? 'cursor-pointer' : ''}`}
                  >
                    {selectable && (
                      <td
                        className="px-3 py-2.5 text-center no-print"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleRow(rowId)}
                          aria-label={isAr ? 'تحديد الصف' : 'Select row'}
                          className="rounded border-slate-300 text-[#0F3D5E]"
                        />
                      </td>
                    )}
                    {visibleColumns.map((col) => {
                      const alignClass =
                        col.align === 'end'
                          ? 'text-end'
                          : col.align === 'center'
                          ? 'text-center'
                          : 'text-start';
                      return (
                        <td
                          key={col.key}
                          className={`px-3.5 py-2.5 text-slate-800 align-middle ${alignClass} ${col.widthClass || ''}`}
                        >
                          {col.render(row)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination Footer */}
      {sortedRows.length > 0 && (
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 no-print">
          <div className="flex items-center gap-3">
            <span className="font-mono-tabular">
              {t.showing} {startItem}-{endItem} {t.of} {sortedRows.length}
            </span>
            <label className="inline-flex items-center gap-1.5">
              <span>{t.rowsPerPage}:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-mono-tabular"
              >
                {[10, 25, 50, 100].map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40"
              aria-label={isAr ? 'الصفحة السابقة' : 'Previous page'}
            >
              {isAr ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
            <span className="px-2.5 font-mono-tabular font-semibold text-slate-800">
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40"
              aria-label={isAr ? 'الصفحة التالية' : 'Next page'}
            >
              {isAr ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
