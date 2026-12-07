import React, { useEffect, useMemo, useState } from 'react';
import { Pencil, Plus, Power, X } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { EntityStatus, Supplier, UserProfile } from '../types/erp';
import { UI_TEXT, type Language } from '../lib/i18n';
import { hasPermission } from '../lib/permissions';
import { recordAuditLog } from '../lib/auditService';
import type { NavigationIntent } from '../lib/erpUiLogic';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { StatusBadge } from './ui/StatusBadge';
import { ConfirmDialog } from './ui/ConfirmDialog';

interface SuppliersViewProps {
  lang: Language;
  supabase: SupabaseClient;
  userProfile: UserProfile;
  suppliers: Supplier[];
  navigationIntent?: NavigationIntent | null;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
}

export function SuppliersView({
  lang,
  supabase,
  userProfile,
  suppliers,
  navigationIntent,
  onRefresh,
  onNotify,
}: SuppliersViewProps) {
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];
  const canManage = hasPermission(userProfile.role, 'manage_suppliers');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | EntityStatus>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [saving, setSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const [toggleTarget, setToggleTarget] = useState<Supplier | null>(null);
  const [toggling, setToggling] = useState(false);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState<EntityStatus>('active');

  useEffect(() => {
    if (!navigationIntent || navigationIntent.section !== 'suppliers') return;
    if (navigationIntent.entityType === 'supplier' && navigationIntent.entityId) {
      const target = suppliers.find((s) => s.id === navigationIntent.entityId);
      if (target) {
        setSearch(target.supplier_code);
      }
    }
  }, [navigationIntent, suppliers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.supplier_code.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.contact_person.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q)
      );
    });
  }, [suppliers, search, statusFilter]);

  const openCreate = () => {
    setEditing(null);
    setCode('');
    setName('');
    setContactPerson('');
    setPhone('');
    setEmail('');
    setAddress('');
    setNotes('');
    setStatus('active');
    setIsDirty(false);
    setModalOpen(true);
  };

  const openEdit = (s: Supplier) => {
    setEditing(s);
    setCode(s.supplier_code);
    setName(s.name);
    setContactPerson(s.contact_person);
    setPhone(s.phone);
    setEmail(s.email);
    setAddress(s.address);
    setNotes(s.notes);
    setStatus(s.status);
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
    if (!cleanCode || !name.trim()) {
      onNotify('error', isAr ? 'كود المورد والاسم مطلوبان' : 'Supplier code and name are required');
      return;
    }

    const dup = suppliers.find(
      (s) => s.supplier_code.toUpperCase() === cleanCode && s.id !== editing?.id
    );
    if (dup) {
      onNotify('error', isAr ? 'كود المورد مستخدم بالفعل' : 'Supplier code already exists');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        supplier_code: cleanCode,
        name: name.trim(),
        contact_person: contactPerson.trim(),
        phone: phone.trim(),
        email: email.trim(),
        address: address.trim(),
        notes: notes.trim(),
        status,
      };
      if (editing) {
        const { error } = await supabase.from('suppliers').update(payload).eq('id', editing.id);
        if (error) throw error;
        await recordAuditLog(supabase, userProfile, {
          action: 'UPDATE_SUPPLIER',
          documentType: 'supplier',
          documentId: editing.id,
          documentNumber: cleanCode,
          oldValues: editing as unknown as Record<string, unknown>,
          newValues: payload,
          details: `Updated supplier ${cleanCode}`,
        });
        onNotify('success', isAr ? 'تم تحديث بيانات المورد' : 'Supplier updated');
      } else {
        const { data, error } = await supabase
          .from('suppliers')
          .insert({ ...payload, created_by: userProfile.id })
          .select()
          .single();
        if (error) throw error;
        await recordAuditLog(supabase, userProfile, {
          action: 'CREATE_SUPPLIER',
          documentType: 'supplier',
          documentId: data?.id,
          documentNumber: cleanCode,
          newValues: payload,
          details: `Created supplier ${cleanCode}`,
        });
        onNotify('success', isAr ? 'تمت إضافة المورد بنجاح' : 'Supplier created');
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
    const s = toggleTarget;
    const nextStatus: EntityStatus = s.status === 'active' ? 'inactive' : 'active';
    setToggling(true);
    try {
      const { error } = await supabase
        .from('suppliers')
        .update({ status: nextStatus })
        .eq('id', s.id);
      if (error) throw error;
      await recordAuditLog(supabase, userProfile, {
        action: nextStatus === 'active' ? 'ACTIVATE_SUPPLIER' : 'DEACTIVATE_SUPPLIER',
        documentType: 'supplier',
        documentId: s.id,
        documentNumber: s.supplier_code,
        oldValues: { status: s.status },
        newValues: { status: nextStatus },
        details: `Changed supplier ${s.supplier_code} status to ${nextStatus}`,
      });
      onNotify('success', isAr ? 'تم تحديث حالة المورد' : 'Supplier status updated');
      setToggleTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Update failed');
    } finally {
      setToggling(false);
    }
  };

  const columns: DataTableColumn<Supplier>[] = useMemo(() => {
    const cols: DataTableColumn<Supplier>[] = [
      {
        key: 'code',
        header: isAr ? 'كود المورد' : 'Code',
        sortable: true,
        sortValue: (s) => s.supplier_code,
        exportValue: (s) => s.supplier_code,
        render: (s) => (
          <span className="font-mono-tabular font-semibold text-[#0F3D5E]">
            {s.supplier_code}
          </span>
        ),
      },
      {
        key: 'name',
        header: isAr ? 'اسم المورد' : 'Supplier Name',
        sortable: true,
        sortValue: (s) => s.name,
        exportValue: (s) => s.name,
        render: (s) => <span className="font-medium text-slate-900">{s.name}</span>,
      },
      {
        key: 'contact',
        header: isAr ? 'الشخص المسؤول' : 'Contact Person',
        sortable: true,
        sortValue: (s) => s.contact_person || '',
        exportValue: (s) => s.contact_person || '-',
        render: (s) => <span className="text-slate-700">{s.contact_person || '-'}</span>,
      },
      {
        key: 'phone',
        header: isAr ? 'الهاتف' : 'Phone',
        sortValue: (s) => s.phone || '',
        exportValue: (s) => s.phone || '-',
        render: (s) => (
          <span className="font-mono-tabular text-xs text-slate-700">{s.phone || '-'}</span>
        ),
      },
      {
        key: 'email',
        header: isAr ? 'البريد الإلكتروني' : 'Email',
        sortValue: (s) => s.email || '',
        exportValue: (s) => s.email || '-',
        render: (s) => <span className="text-xs text-slate-600">{s.email || '-'}</span>,
      },
      {
        key: 'address',
        header: isAr ? 'العنوان' : 'Address',
        defaultHidden: true,
        exportValue: (s) => s.address || '-',
        render: (s) => (
          <span className="text-slate-600 max-w-xs truncate block">{s.address || '-'}</span>
        ),
      },
      {
        key: 'status',
        header: t.status,
        sortable: true,
        sortValue: (s) => s.status,
        exportValue: (s) => s.status,
        render: (s) => <StatusBadge domain="entity" status={s.status} lang={lang} />,
      },
    ];

    if (canManage) {
      cols.push({
        key: 'actions',
        header: t.actions,
        align: 'end',
        render: (s) => (
          <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => openEdit(s)}
              className="p-2 min-h-[36px] min-w-[36px] rounded-lg text-slate-600 hover:bg-slate-100 hover:text-[#0F3D5E] inline-flex items-center justify-center"
              aria-label={`${t.edit} ${s.supplier_code}`}
              title={t.edit}
            >
              <Pencil className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setToggleTarget(s)}
              className={`p-2 min-h-[36px] min-w-[36px] rounded-lg inline-flex items-center justify-center ${
                s.status === 'active'
                  ? 'text-slate-600 hover:bg-amber-50 hover:text-amber-700'
                  : 'text-slate-600 hover:bg-teal-50 hover:text-teal-700'
              }`}
              aria-label={`${s.status === 'active' ? t.deactivate : t.activate} ${s.supplier_code}`}
              title={s.status === 'active' ? t.deactivate : t.activate}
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
        tableId="suppliers"
        lang={lang}
        rows={filtered}
        columns={columns}
        getRowId={(s) => s.id}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={
          isAr ? 'بحث بالكود أو اسم المورد أو الهاتف...' : 'Search code, supplier, phone...'
        }
        defaultSortKey="code"
        defaultSortDir="asc"
        exportFileName="aast_suppliers"
        exportSheetName="Suppliers"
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
              <span>{isAr ? 'إضافة مورد' : 'Add Supplier'}</span>
            </button>
          ) : undefined
        }
        emptyTitle={isAr ? 'لا يوجد موردون مسجلون حتى الآن' : 'No suppliers recorded yet'}
        emptyDescription={
          isAr
            ? 'أضف الموردين المعتمدين للمستشفى لربط أذون الاستلام الوارد والتتبع.'
            : 'Add approved hospital suppliers to link stock receipts and traceability.'
        }
        emptyActionLabel={canManage ? (isAr ? 'إضافة مورد' : 'Add Supplier') : undefined}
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
                {editing
                  ? isAr
                    ? 'تعديل بيانات المورد'
                    : 'Edit Supplier'
                  : isAr
                  ? 'إضافة مورد جديد'
                  : 'Add New Supplier'}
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
                    {isAr ? 'كود المورد *' : 'Supplier Code *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="SUP-001"
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'اسم المورد *' : 'Supplier Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الشخص المسؤول' : 'Contact Person'}
                  </label>
                  <input
                    type="text"
                    value={contactPerson}
                    onChange={(e) => setContactPerson(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الهاتف' : 'Phone'}
                  </label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'البريد الإلكتروني' : 'Email'}
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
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
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isAr ? 'العنوان' : 'Address'}
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isAr ? 'ملاحظات' : 'Notes'}
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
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
              ? 'إيقاف المورد'
              : 'Deactivate Supplier'
            : isAr
            ? 'تفعيل المورد'
            : 'Activate Supplier'
        }
        message={
          toggleTarget
            ? isAr
              ? `هل تريد تغيير حالة المورد "${toggleTarget.supplier_code} - ${toggleTarget.name}"؟`
              : `Confirm changing status for supplier "${toggleTarget.supplier_code} - ${toggleTarget.name}"?`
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
