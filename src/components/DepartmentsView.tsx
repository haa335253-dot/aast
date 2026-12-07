import React, { useEffect, useMemo, useState } from 'react';
import { Pencil, Plus, Power, X } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Department, EntityStatus, UserProfile } from '../types/erp';
import { UI_TEXT, type Language } from '../lib/i18n';
import { hasPermission } from '../lib/permissions';
import { recordAuditLog } from '../lib/auditService';
import type { NavigationIntent } from '../lib/erpUiLogic';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { StatusBadge } from './ui/StatusBadge';
import { ConfirmDialog } from './ui/ConfirmDialog';

interface DepartmentsViewProps {
  lang: Language;
  supabase: SupabaseClient;
  userProfile: UserProfile;
  departments: Department[];
  navigationIntent?: NavigationIntent | null;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
}

const DEPT_TYPES = [
  { value: 'clinical', ar: 'قسم طبي / إكلينيكي', en: 'Clinical' },
  { value: 'surgical', ar: 'عمليات وجراحة', en: 'Surgical' },
  { value: 'diagnostic', ar: 'معامل وأشعة', en: 'Diagnostic / Lab' },
  { value: 'pharmacy', ar: 'صيدلية', en: 'Pharmacy' },
  { value: 'administrative', ar: 'إداري', en: 'Administrative' },
  { value: 'support', ar: 'خدمات وصيانة', en: 'Support & Maintenance' },
];

export function DepartmentsView({
  lang,
  supabase,
  userProfile,
  departments,
  navigationIntent,
  onRefresh,
  onNotify,
}: DepartmentsViewProps) {
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];
  const canManage = hasPermission(userProfile.role, 'manage_departments');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | EntityStatus>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [saving, setSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const [toggleTarget, setToggleTarget] = useState<Department | null>(null);
  const [toggling, setToggling] = useState(false);

  const [code, setCode] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [deptType, setDeptType] = useState('clinical');
  const [managerName, setManagerName] = useState('');
  const [contactInfo, setContactInfo] = useState('');
  const [status, setStatus] = useState<EntityStatus>('active');

  useEffect(() => {
    if (!navigationIntent || navigationIntent.section !== 'departments') return;
    if (navigationIntent.entityType === 'department' && navigationIntent.entityId) {
      const target = departments.find((d) => d.id === navigationIntent.entityId);
      if (target) {
        setSearch(target.department_code);
      }
    }
  }, [navigationIntent, departments]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return departments.filter((d) => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (!q) return true;
      return (
        d.department_code.toLowerCase().includes(q) ||
        d.name_ar.toLowerCase().includes(q) ||
        d.name_en.toLowerCase().includes(q) ||
        d.manager_name.toLowerCase().includes(q)
      );
    });
  }, [departments, search, statusFilter]);

  const openCreate = () => {
    setEditingDept(null);
    setCode('');
    setNameAr('');
    setNameEn('');
    setDeptType('clinical');
    setManagerName('');
    setContactInfo('');
    setStatus('active');
    setIsDirty(false);
    setModalOpen(true);
  };

  const openEdit = (d: Department) => {
    setEditingDept(d);
    setCode(d.department_code);
    setNameAr(d.name_ar);
    setNameEn(d.name_en);
    setDeptType(d.department_type);
    setManagerName(d.manager_name);
    setContactInfo(d.contact_info);
    setStatus(d.status);
    setIsDirty(false);
    setModalOpen(true);
  };

  const requestCloseModal = () => {
    if (isDirty) {
      setDiscardDialogOpen(true);
      return;
    }
    setModalOpen(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode || !nameAr.trim() || !nameEn.trim()) {
      onNotify('error', isAr ? 'يرجى استيفاء الحقول الإلزامية' : 'Required fields are missing');
      return;
    }

    const dup = departments.find(
      (d) => d.department_code.toUpperCase() === cleanCode && d.id !== editingDept?.id
    );
    if (dup) {
      onNotify('error', isAr ? 'كود القسم مسجل بالفعل' : 'Department code already exists');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        department_code: cleanCode,
        name_ar: nameAr.trim(),
        name_en: nameEn.trim(),
        department_type: deptType,
        manager_name: managerName.trim(),
        contact_info: contactInfo.trim(),
        status,
      };

      if (editingDept) {
        const { error } = await supabase
          .from('departments')
          .update(payload)
          .eq('id', editingDept.id);
        if (error) throw error;
        await recordAuditLog(supabase, userProfile, {
          action: 'UPDATE_DEPARTMENT',
          documentType: 'department',
          documentId: editingDept.id,
          documentNumber: cleanCode,
          oldValues: editingDept as unknown as Record<string, unknown>,
          newValues: payload,
          details: `Updated department ${cleanCode}`,
        });
        onNotify('success', isAr ? 'تم تحديث بيانات القسم بنجاح' : 'Department updated');
      } else {
        const { data, error } = await supabase
          .from('departments')
          .insert({ ...payload, created_by: userProfile.id })
          .select()
          .single();
        if (error) throw error;
        await recordAuditLog(supabase, userProfile, {
          action: 'CREATE_DEPARTMENT',
          documentType: 'department',
          documentId: data?.id,
          documentNumber: cleanCode,
          newValues: payload,
          details: `Created department ${cleanCode}`,
        });
        onNotify('success', isAr ? 'تمت إضافة القسم بنجاح' : 'Department created');
      }
      setIsDirty(false);
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const confirmToggleStatus = async () => {
    if (!canManage || !toggleTarget) return;
    const d = toggleTarget;
    const nextStatus: EntityStatus = d.status === 'active' ? 'inactive' : 'active';
    setToggling(true);
    try {
      const { error } = await supabase
        .from('departments')
        .update({ status: nextStatus })
        .eq('id', d.id);
      if (error) throw error;
      await recordAuditLog(supabase, userProfile, {
        action: nextStatus === 'active' ? 'ACTIVATE_DEPARTMENT' : 'DEACTIVATE_DEPARTMENT',
        documentType: 'department',
        documentId: d.id,
        documentNumber: d.department_code,
        oldValues: { status: d.status },
        newValues: { status: nextStatus },
        details: `Changed department ${d.department_code} status to ${nextStatus}`,
      });
      onNotify(
        'success',
        nextStatus === 'active'
          ? isAr
            ? 'تم تفعيل القسم'
            : 'Department activated'
          : isAr
          ? 'تم إيقاف القسم'
          : 'Department deactivated'
      );
      setToggleTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Status update failed');
    } finally {
      setToggling(false);
    }
  };

  const columns: DataTableColumn<Department>[] = useMemo(() => {
    const cols: DataTableColumn<Department>[] = [
      {
        key: 'code',
        header: isAr ? 'كود القسم' : 'Code',
        sortable: true,
        sortValue: (d) => d.department_code,
        exportValue: (d) => d.department_code,
        render: (d) => (
          <span className="font-mono-tabular font-semibold text-[#0F3D5E]">
            {d.department_code}
          </span>
        ),
      },
      {
        key: 'name_ar',
        header: isAr ? 'الاسم بالعربية' : 'Arabic Name',
        sortable: true,
        sortValue: (d) => d.name_ar,
        exportValue: (d) => d.name_ar,
        render: (d) => <span className="font-medium text-slate-900">{d.name_ar}</span>,
      },
      {
        key: 'name_en',
        header: isAr ? 'الاسم بالإنجليزية' : 'English Name',
        sortable: true,
        sortValue: (d) => d.name_en,
        exportValue: (d) => d.name_en,
        render: (d) => <span className="text-slate-700">{d.name_en}</span>,
      },
      {
        key: 'type',
        header: isAr ? 'النوع' : 'Type',
        sortable: true,
        sortValue: (d) => DEPT_TYPES.find((item) => item.value === d.department_type)?.[lang] || d.department_type,
        exportValue: (d) => DEPT_TYPES.find((item) => item.value === d.department_type)?.[lang] || d.department_type,
        render: (d) => (
          <span className="text-xs text-slate-600">
            {DEPT_TYPES.find((item) => item.value === d.department_type)?.[lang] || d.department_type}
          </span>
        ),
      },
      {
        key: 'manager',
        header: isAr ? 'مدير القسم' : 'Manager',
        sortable: true,
        sortValue: (d) => d.manager_name || '',
        exportValue: (d) => d.manager_name || '-',
        render: (d) => <span className="text-slate-700">{d.manager_name || '-'}</span>,
      },
      {
        key: 'contact',
        header: isAr ? 'بيانات التواصل' : 'Contact',
        sortValue: (d) => d.contact_info || '',
        exportValue: (d) => d.contact_info || '-',
        render: (d) => (
          <span className="font-mono-tabular text-xs text-slate-600">{d.contact_info || '-'}</span>
        ),
      },
      {
        key: 'status',
        header: t.status,
        sortable: true,
        sortValue: (d) => d.status,
        exportValue: (d) => d.status,
        render: (d) => <StatusBadge domain="entity" status={d.status} lang={lang} />,
      },
    ];

    if (canManage) {
      cols.push({
        key: 'actions',
        header: t.actions,
        align: 'end',
        render: (d) => (
          <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => openEdit(d)}
              className="p-2 min-h-[36px] min-w-[36px] rounded-lg text-slate-600 hover:bg-slate-100 hover:text-[#0F3D5E] inline-flex items-center justify-center"
              aria-label={`${t.edit} ${d.department_code}`}
              title={t.edit}
            >
              <Pencil className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setToggleTarget(d)}
              className={`p-2 min-h-[36px] min-w-[36px] rounded-lg inline-flex items-center justify-center ${
                d.status === 'active'
                  ? 'text-slate-600 hover:bg-amber-50 hover:text-amber-700'
                  : 'text-slate-600 hover:bg-teal-50 hover:text-teal-700'
              }`}
              aria-label={`${d.status === 'active' ? t.deactivate : t.activate} ${d.department_code}`}
              title={d.status === 'active' ? t.deactivate : t.activate}
            >
              <Power className="w-4 h-4" />
            </button>
          </div>
        ),
      });
    }

    return cols;
  }, [canManage, isAr, lang, t]);

  return (
    <div className="space-y-4">
      <DataTable
        tableId="departments"
        lang={lang}
        rows={filtered}
        columns={columns}
        getRowId={(d) => d.id}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={
          isAr ? 'بحث بالكود أو اسم القسم أو المدير...' : 'Search code, name, manager...'
        }
        defaultSortKey="code"
        defaultSortDir="asc"
        exportFileName="aast_departments"
        exportSheetName="Departments"
        currentFilterPayload={{ statusFilter }}
        onApplyFilterPreset={(preset) => {
          setSearch(preset.search);
          if (preset.payload?.statusFilter) {
            setStatusFilter(preset.payload.statusFilter as 'all' | EntityStatus);
          }
        }}
        filterSlot={
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | EntityStatus)}
            className="px-3 py-2 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 bg-white text-slate-700"
            aria-label={isAr ? 'تصفية بالحالة' : 'Filter by status'}
          >
            <option value="all">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
            <option value="active">{t.active}</option>
            <option value="inactive">{t.inactive}</option>
          </select>
        }
        toolbarExtraSlot={
          canManage ? (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>{isAr ? 'إضافة قسم' : 'Add Department'}</span>
            </button>
          ) : undefined
        }
        emptyTitle={isAr ? 'لا توجد أقسام مطابقة' : 'No departments found'}
        emptyDescription={
          isAr
            ? 'أضف أقسام المستشفى الطبية والإدارية الفعلية لربط طلبات الصرف والعهد.'
            : 'Add your clinical and administrative hospital departments to link issue requests and custody.'
        }
        emptyActionLabel={canManage ? (isAr ? 'إضافة قسم' : 'Add Department') : undefined}
        onEmptyAction={canManage ? openCreate : undefined}
      />

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-lg w-full overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingDept
                  ? isAr
                    ? 'تعديل بيانات القسم'
                    : 'Edit Department'
                  : isAr
                  ? 'إضافة قسم جديد'
                  : 'Add New Department'}
              </h3>
              <button
                type="button"
                onClick={requestCloseModal}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label={t.close}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmit}
              onChange={() => setIsDirty(true)}
              className="p-6 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'كود القسم *' : 'Department Code *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="DEPT-ICU"
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'نوع القسم' : 'Department Type'}
                  </label>
                  <select
                    value={deptType}
                    onChange={(e) => setDeptType(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    {DEPT_TYPES.map((dt) => (
                      <option key={dt.value} value={dt.value}>
                        {dt[lang]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الاسم بالعربية *' : 'Arabic Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={nameAr}
                    onChange={(e) => setNameAr(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الاسم بالإنجليزية *' : 'English Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={nameEn}
                    onChange={(e) => setNameEn(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'مدير القسم' : 'Department Manager'}
                  </label>
                  <input
                    type="text"
                    value={managerName}
                    onChange={(e) => setManagerName(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'بيانات التواصل' : 'Contact Info'}
                  </label>
                  <input
                    type="text"
                    value={contactInfo}
                    onChange={(e) => setContactInfo(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.status}
                </label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as EntityStatus)}
                  className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                >
                  <option value="active">{t.active}</option>
                  <option value="inactive">{t.inactive}</option>
                </select>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={requestCloseModal}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg bg-[#0F3D5E] text-white hover:bg-[#0B2D46] disabled:opacity-60"
                >
                  {saving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : t.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(toggleTarget)}
        lang={lang}
        variant={toggleTarget?.status === 'active' ? 'warning' : 'primary'}
        title={
          toggleTarget?.status === 'active'
            ? isAr
              ? 'إيقاف القسم'
              : 'Deactivate Department'
            : isAr
            ? 'تفعيل القسم'
            : 'Activate Department'
        }
        message={
          toggleTarget
            ? isAr
              ? `هل تريد تغيير حالة القسم "${toggleTarget.department_code} - ${toggleTarget.name_ar}"؟`
              : `Confirm changing status for department "${toggleTarget.department_code} - ${toggleTarget.name_en}"?`
            : ''
        }
        confirmLabel={toggleTarget?.status === 'active' ? t.deactivate : t.activate}
        busy={toggling}
        onCancel={() => setToggleTarget(null)}
        onConfirm={confirmToggleStatus}
      />

      <ConfirmDialog
        open={discardDialogOpen}
        lang={lang}
        variant="warning"
        title={t.unsavedTitle}
        message={t.unsavedMessage}
        confirmLabel={t.discardChanges}
        cancelLabel={t.keepEditing}
        onCancel={() => setDiscardDialogOpen(false)}
        onConfirm={() => {
          setDiscardDialogOpen(false);
          setIsDirty(false);
          setModalOpen(false);
        }}
      />
    </div>
  );
}
