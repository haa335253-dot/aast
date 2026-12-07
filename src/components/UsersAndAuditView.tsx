import React, { useMemo, useState } from 'react';
import {
  FileText,
  KeyRound,
  Pencil,
  Plus,
  Power,
  Shield,
  Users,
  X,
} from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuditLog, Department, UserProfile, UserRole } from '../types/erp';
import { ROLE_DESCRIPTIONS, ROLE_LABELS, UI_TEXT, type Language } from '../lib/i18n';
import { hasPermission } from '../lib/permissions';
import { recordAuditLog } from '../lib/auditService';
import { formatSupabaseError } from '../lib/supabaseError';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { StatusBadge } from './ui/StatusBadge';
import { ConfirmDialog } from './ui/ConfirmDialog';

interface UsersAndAuditViewProps {
  lang: Language;
  supabase: SupabaseClient;
  userProfile: UserProfile;
  users: UserProfile[];
  departments: Department[];
  auditLogs: AuditLog[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
}

const ROLES: UserRole[] = [
  'super_admin',
  'warehouse_manager',
  'storekeeper',
  'approver',
  'department_user',
  'auditor',
];

export function UsersAndAuditView({
  lang,
  supabase,
  userProfile,
  users,
  departments,
  auditLogs,
  onRefresh,
  onNotify,
}: UsersAndAuditViewProps) {
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];
  const canManageUsers = hasPermission(userProfile.role, 'manage_users');
  const canViewAudit = hasPermission(userProfile.role, 'view_audit_logs');

  const [activeTab, setActiveTab] = useState<'users' | 'audit'>(
    canManageUsers ? 'users' : 'audit'
  );
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditDocType, setAuditDocType] = useState('all');
  const [selectedLog, setSelectedLog] = useState<AuditLog | null>(null);

  // User Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [saving, setSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);

  // Confirm status toggle
  const [toggleTarget, setToggleTarget] = useState<UserProfile | null>(null);
  const [toggling, setToggling] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullNameAr, setFullNameAr] = useState('');
  const [fullNameEn, setFullNameEn] = useState('');
  const [role, setRole] = useState<UserRole>('storekeeper');
  const [departmentId, setDepartmentId] = useState<string>('');
  const [phone, setPhone] = useState('');

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<UserProfile | null>(null);
  const [newPassword, setNewPassword] = useState('');

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.email.toLowerCase().includes(q) ||
        u.full_name_ar.toLowerCase().includes(q) ||
        u.full_name_en.toLowerCase().includes(q) ||
        ROLE_LABELS[u.role][lang].toLowerCase().includes(q)
      );
    });
  }, [users, search, roleFilter, lang]);

  const docTypes = useMemo(
    () => Array.from(new Set(auditLogs.map((a) => a.document_type))).sort(),
    [auditLogs]
  );

  const filteredLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((l) => {
      if (auditDocType !== 'all' && l.document_type !== auditDocType) return false;
      if (!q) return true;
      return (
        l.action.toLowerCase().includes(q) ||
        l.document_number.toLowerCase().includes(q) ||
        l.user_email.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditSearch, auditDocType]);

  const getToken = async () => {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? '';
  };

  const openCreate = () => {
    setEditingUser(null);
    setEmail('');
    setPassword('');
    setFullNameAr('');
    setFullNameEn('');
    setRole('storekeeper');
    setDepartmentId('');
    setPhone('');
    setIsDirty(false);
    setModalOpen(true);
  };

  const openEdit = (u: UserProfile) => {
    setEditingUser(u);
    setEmail(u.email);
    setPassword('');
    setFullNameAr(u.full_name_ar);
    setFullNameEn(u.full_name_en);
    setRole(u.role);
    setDepartmentId(u.department_id || '');
    setPhone(u.phone || '');
    setIsDirty(false);
    setModalOpen(true);
  };

  const requestCloseUserModal = () => {
    if (isDirty) {
      setDiscardDialogOpen(true);
      return;
    }
    setModalOpen(false);
  };

  const invokeUserAdminApi = async (params: {
    endpoint: string;
    method: 'POST' | 'PATCH';
    body: Record<string, unknown>;
    edgeAction: 'create_user' | 'update_user' | 'reset_password';
    edgePayload: Record<string, unknown>;
  }): Promise<Record<string, unknown>> => {
    const token = await getToken();
    if (!token) {
      throw new Error(isAr ? 'انتهت جلسة الدخول. يرجى إعادة تسجيل الدخول.' : 'Authentication session expired.');
    }

    let apiStatus = 0;
    let apiError = '';
    try {
      const res = await fetch(params.endpoint, {
        method: params.method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(params.body),
      });
      apiStatus = res.status;
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = (await res.json()) as Record<string, unknown>;
        if (res.ok) return data;
        apiError = typeof data.error === 'string' ? data.error : 'Admin request failed';
        // Definitive validation/auth errors (400/401/403/404-user-not-found) should surface directly
        if (res.status !== 404 && res.status !== 503 && res.status !== 502) {
          throw new Error(apiError);
        }
      }
    } catch (err) {
      if (err instanceof Error && apiStatus >= 400 && apiStatus < 500 && apiStatus !== 404) {
        throw err;
      }
    }

    // Fallback: try Supabase Edge Function (`supabase/functions/admin-users`)
    const { data: fnData, error: fnErr } = await supabase.functions.invoke('admin-users', {
      body: { action: params.edgeAction, ...params.edgePayload },
    });
    if (!fnErr && fnData && typeof fnData === 'object' && !('error' in fnData && fnData.error)) {
      return fnData as Record<string, unknown>;
    }

    console.error(
      '[AAST ERP User Admin Error] Configure server-side user admin secret in Vercel or deploy Supabase Edge Function admin-users.',
      { apiStatus, apiError, fnErr }
    );
    throw new Error(
      isAr
        ? 'تعذر تنفيذ عملية إدارة حسابات المصادقة لأن خدمة إدارة المستخدمين على الخادم غير مفعّلة حاليًا. يرجى التواصل مع مدير النظام.'
        : 'Unable to execute user auth administration because the server-side user management service is not configured yet. Please contact your system administrator.'
    );
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageUsers) return;
    setSaving(true);
    try {
      if (editingUser) {
        const profilePayload = {
          full_name_ar: fullNameAr.trim(),
          full_name_en: fullNameEn.trim(),
          role,
          department_id: departmentId || null,
          phone: phone.trim(),
        };
        try {
          await invokeUserAdminApi({
            endpoint: `/api/users/${editingUser.id}`,
            method: 'PATCH',
            body: profilePayload,
            edgeAction: 'update_user',
            edgePayload: { userId: editingUser.id, ...profilePayload },
          });
        } catch (apiErr) {
          // Editing profile metadata (name/role/department/phone) works directly via Super Admin RLS on user_profiles
          const { error: rlsErr } = await supabase
            .from('user_profiles')
            .update(profilePayload)
            .eq('id', editingUser.id);
          if (rlsErr) throw apiErr;
          await recordAuditLog(supabase, userProfile, {
            action: 'UPDATE_USER',
            documentType: 'user_profile',
            documentId: editingUser.id,
            documentNumber: editingUser.email,
            newValues: profilePayload,
            details: `Updated user profile ${editingUser.email}`,
          });
        }
        onNotify('success', isAr ? 'تم تحديث بيانات المستخدم' : 'User updated');
      } else {
        const createPayload = {
          email,
          password,
          full_name_ar: fullNameAr,
          full_name_en: fullNameEn,
          role,
          department_id: departmentId || null,
          phone,
        };
        await invokeUserAdminApi({
          endpoint: '/api/users',
          method: 'POST',
          body: createPayload,
          edgeAction: 'create_user',
          edgePayload: createPayload,
        });
        onNotify('success', isAr ? 'تم إنشاء المستخدم بنجاح' : 'User created successfully');
      }
      setIsDirty(false);
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : formatSupabaseError(err, lang));
    } finally {
      setSaving(false);
    }
  };

  const confirmToggleActive = async () => {
    if (!canManageUsers || !toggleTarget) return;
    const u = toggleTarget;
    if (u.id === userProfile.id && u.is_active) {
      onNotify(
        'error',
        isAr
          ? 'لا يمكنك إيقاف حساب مدير النظام الخاص بك أثناء تسجيل الدخول'
          : 'Cannot deactivate your own active Super Admin account'
      );
      return;
    }
    setToggling(true);
    try {
      const nextActive = !u.is_active;
      try {
        await invokeUserAdminApi({
          endpoint: `/api/users/${u.id}`,
          method: 'PATCH',
          body: { is_active: nextActive },
          edgeAction: 'update_user',
          edgePayload: { userId: u.id, is_active: nextActive },
        });
      } catch (apiErr) {
        const { error: rlsErr } = await supabase
          .from('user_profiles')
          .update({ is_active: nextActive })
          .eq('id', u.id);
        if (rlsErr) throw apiErr;
        await recordAuditLog(supabase, userProfile, {
          action: 'UPDATE_USER',
          documentType: 'user_profile',
          documentId: u.id,
          documentNumber: u.email,
          oldValues: { is_active: u.is_active },
          newValues: { is_active: nextActive },
          details: `${nextActive ? 'Activated' : 'Deactivated'} user ${u.email}`,
        });
      }
      onNotify(
        'success',
        nextActive
          ? isAr
            ? 'تم تفعيل الحساب'
            : 'Account activated'
          : isAr
          ? 'تم إيقاف الحساب'
          : 'Account deactivated'
      );
      setToggleTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : formatSupabaseError(err, lang));
    } finally {
      setToggling(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || newPassword.length < 8) return;
    setSaving(true);
    try {
      await invokeUserAdminApi({
        endpoint: `/api/users/${resetTarget.id}/reset-password`,
        method: 'POST',
        body: { newPassword },
        edgeAction: 'reset_password',
        edgePayload: { userId: resetTarget.id, newPassword },
      });
      onNotify('success', isAr ? 'تمت إعادة تعيين كلمة المرور' : 'Password reset successfully');
      setResetTarget(null);
      setNewPassword('');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : formatSupabaseError(err, lang));
    } finally {
      setSaving(false);
    }
  };

  const userColumns: DataTableColumn<UserProfile>[] = useMemo(
    () => [
      {
        key: 'name',
        header: isAr ? 'الاسم' : 'Name',
        sortable: true,
        sortValue: (u) => (isAr ? u.full_name_ar || u.full_name_en : u.full_name_en || u.full_name_ar),
        exportValue: (u) => (isAr ? u.full_name_ar || u.full_name_en : u.full_name_en || u.full_name_ar),
        render: (u) => (
          <div>
            <p className="font-semibold text-slate-900">
              {isAr ? u.full_name_ar || u.full_name_en : u.full_name_en || u.full_name_ar}
            </p>
            {u.phone && <p className="text-xs text-slate-500 font-mono-tabular">{u.phone}</p>}
          </div>
        ),
      },
      {
        key: 'email',
        header: isAr ? 'البريد الإلكتروني' : 'Email',
        sortable: true,
        sortValue: (u) => u.email,
        exportValue: (u) => u.email,
        render: (u) => <span className="font-mono-tabular text-xs text-slate-700">{u.email}</span>,
      },
      {
        key: 'role',
        header: isAr ? 'الدور الوظيفي' : 'Role',
        sortable: true,
        sortValue: (u) => ROLE_LABELS[u.role][lang],
        exportValue: (u) => ROLE_LABELS[u.role][lang],
        render: (u) => (
          <div>
            <p className="text-xs font-bold text-[#0F3D5E]">{ROLE_LABELS[u.role][lang]}</p>
            <p className="text-[11px] text-slate-500 line-clamp-1">{ROLE_DESCRIPTIONS[u.role][lang]}</p>
          </div>
        ),
      },
      {
        key: 'department',
        header: isAr ? 'القسم' : 'Department',
        sortable: true,
        sortValue: (u) =>
          u.departments ? (isAr ? u.departments.name_ar : u.departments.name_en) : '',
        exportValue: (u) =>
          u.departments ? (isAr ? u.departments.name_ar : u.departments.name_en) : '-',
        render: (u) => (
          <span className="text-xs text-slate-700">
            {u.departments ? (isAr ? u.departments.name_ar : u.departments.name_en) : '-'}
          </span>
        ),
      },
      {
        key: 'status',
        header: t.status,
        sortable: true,
        sortValue: (u) => (u.is_active ? 'active' : 'inactive'),
        exportValue: (u) => (u.is_active ? 'active' : 'inactive'),
        render: (u) => (
          <StatusBadge domain="entity" status={u.is_active ? 'active' : 'inactive'} lang={lang} />
        ),
      },
      {
        key: 'actions',
        header: t.actions,
        align: 'end',
        render: (u) => (
          <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => openEdit(u)}
              className="p-2 min-h-[36px] min-w-[36px] rounded-lg text-slate-600 hover:bg-slate-100 hover:text-[#0F3D5E] inline-flex items-center justify-center"
              aria-label={`${t.edit} ${u.email}`}
              title={t.edit}
            >
              <Pencil className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setResetTarget(u);
                setNewPassword('');
              }}
              className="p-2 min-h-[36px] min-w-[36px] rounded-lg text-slate-600 hover:bg-slate-100 hover:text-[#1E56A0] inline-flex items-center justify-center"
              aria-label={`${isAr ? 'إعادة تعيين كلمة المرور' : 'Reset password'} ${u.email}`}
              title={isAr ? 'إعادة تعيين كلمة المرور' : 'Reset password'}
            >
              <KeyRound className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setToggleTarget(u)}
              className={`p-2 min-h-[36px] min-w-[36px] rounded-lg inline-flex items-center justify-center ${
                u.is_active
                  ? 'text-slate-600 hover:bg-amber-50 hover:text-amber-700'
                  : 'text-slate-600 hover:bg-teal-50 hover:text-teal-700'
              }`}
              aria-label={`${u.is_active ? t.deactivate : t.activate} ${u.email}`}
              title={u.is_active ? t.deactivate : t.activate}
            >
              <Power className="w-4 h-4" />
            </button>
          </div>
        ),
      },
    ],
    [isAr, lang, t]
  );

  const auditColumns: DataTableColumn<AuditLog>[] = useMemo(
    () => [
      {
        key: 'timestamp',
        header: isAr ? 'التاريخ والوقت' : 'Timestamp',
        sortable: true,
        sortValue: (l) => l.created_at,
        exportValue: (l) => l.created_at.slice(0, 19).replace('T', ' '),
        render: (l) => (
          <span className="font-mono-tabular text-xs text-slate-600 whitespace-nowrap">
            {l.created_at.slice(0, 19).replace('T', ' ')}
          </span>
        ),
      },
      {
        key: 'user',
        header: isAr ? 'المستخدم' : 'User',
        sortable: true,
        sortValue: (l) => l.user_email || l.user_name,
        exportValue: (l) => l.user_email || l.user_name,
        render: (l) => <span className="text-xs text-slate-800">{l.user_email || l.user_name}</span>,
      },
      {
        key: 'action',
        header: isAr ? 'العملية' : 'Action',
        sortable: true,
        sortValue: (l) => l.action,
        exportValue: (l) => l.action,
        render: (l) => (
          <span className="font-mono-tabular text-xs font-bold text-[#0F3D5E]">{l.action}</span>
        ),
      },
      {
        key: 'doc_type',
        header: isAr ? 'النوع' : 'Doc Type',
        sortable: true,
        sortValue: (l) => l.document_type,
        exportValue: (l) => l.document_type,
        render: (l) => <span className="text-xs text-slate-700">{l.document_type}</span>,
      },
      {
        key: 'doc_num',
        header: isAr ? 'رقم المستند' : 'Document #',
        sortable: true,
        sortValue: (l) => l.document_number || '',
        exportValue: (l) => l.document_number || '-',
        render: (l) => (
          <span className="font-mono-tabular text-xs text-slate-800">
            {l.document_number || '-'}
          </span>
        ),
      },
      {
        key: 'details',
        header: isAr ? 'التفاصيل' : 'Details',
        exportValue: (l) => l.details,
        render: (l) => (
          <span className="text-xs text-slate-600 max-w-xs truncate block">{l.details}</span>
        ),
      },
      {
        key: 'diff',
        header: isAr ? 'القيم' : 'Diff',
        align: 'end',
        render: (l) => (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setSelectedLog(l);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            <FileText className="w-3.5 h-3.5 text-[#1E56A0]" />
            <span>{isAr ? 'عرض' : 'Inspect'}</span>
          </button>
        ),
      },
    ],
    [isAr]
  );

  return (
    <div className="space-y-4">
      {/* Sub-Tabs */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200">
        {canManageUsers && (
          <button
            type="button"
            onClick={() => setActiveTab('users')}
            className={`inline-flex items-center gap-2 px-4 py-2 min-h-[38px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'users'
                ? 'bg-white text-[#0F3D5E] shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>{isAr ? 'المستخدمون والأدوار' : 'Users & Roles'}</span>
          </button>
        )}
        {canViewAudit && (
          <button
            type="button"
            onClick={() => setActiveTab('audit')}
            className={`inline-flex items-center gap-2 px-4 py-2 min-h-[38px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'audit'
                ? 'bg-white text-[#0F3D5E] shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Shield className="w-4 h-4" />
            <span>{isAr ? 'سجل التدقيق (Audit Log)' : 'Immutable Audit Log'}</span>
          </button>
        )}
      </div>

      {activeTab === 'users' && canManageUsers && (
        <DataTable
          tableId="users"
          lang={lang}
          rows={filteredUsers}
          columns={userColumns}
          getRowId={(u) => u.id}
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder={
            isAr ? 'بحث بالاسم أو البريد أو الدور...' : 'Search name, email, role...'
          }
          exportFileName="aast_users"
          exportSheetName="Users"
          filterSlot={
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'all' | UserRole)}
              className="px-3 py-2 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 bg-white text-slate-700"
              aria-label={isAr ? 'تصفية بالدور' : 'Filter by role'}
            >
              <option value="all">{isAr ? 'كل الأدوار' : 'All Roles'}</option>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r][lang]}
                </option>
              ))}
            </select>
          }
          toolbarExtraSlot={
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46] whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>{isAr ? 'إضافة مستخدم' : 'Add User'}</span>
            </button>
          }
          emptyTitle={isAr ? 'لا يوجد مستخدمون مطابقون' : 'No matching users'}
        />
      )}

      {activeTab === 'audit' && canViewAudit && (
        <DataTable
          tableId="audit_logs"
          lang={lang}
          rows={filteredLogs}
          columns={auditColumns}
          getRowId={(l) => l.id}
          searchValue={auditSearch}
          onSearchChange={setAuditSearch}
          searchPlaceholder={isAr ? 'بحث في سجل التدقيق...' : 'Search audit log...'}
          defaultSortKey="timestamp"
          defaultSortDir="desc"
          initialPageSize={25}
          exportFileName="aast_audit_logs"
          exportSheetName="AuditLog"
          onRowClick={(log) => setSelectedLog(log)}
          filterSlot={
            <select
              value={auditDocType}
              onChange={(e) => setAuditDocType(e.target.value)}
              className="px-3 py-2 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 bg-white text-slate-700"
              aria-label={isAr ? 'نوع المستند' : 'Document Type'}
            >
              <option value="all">{isAr ? 'كل أنواع المستندات' : 'All Document Types'}</option>
              {docTypes.map((dt) => (
                <option key={dt} value={dt}>
                  {dt}
                </option>
              ))}
            </select>
          }
          emptyTitle={isAr ? 'لا توجد سجلات تدقيق مطابقة' : 'No audit logs found'}
        />
      )}

      {/* Create / Edit User Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-lg w-full overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingUser
                  ? isAr
                    ? 'تعديل بيانات المستخدم'
                    : 'Edit User'
                  : isAr
                  ? 'إضافة مستخدم جديد'
                  : 'Create New User'}
              </h3>
              <button
                type="button"
                onClick={requestCloseUserModal}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label={t.close}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveUser}
              onChange={() => setIsDirty(true)}
              className="p-6 space-y-4"
            >
              {!editingUser && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'البريد الإلكتروني *' : 'Email *'}
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'كلمة المرور (8+ أحرف) *' : 'Password (8+ chars) *'}
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الاسم بالعربية *' : 'Arabic Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={fullNameAr}
                    onChange={(e) => setFullNameAr(e.target.value)}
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
                    value={fullNameEn}
                    onChange={(e) => setFullNameEn(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الدور الوظيفي *' : 'Role *'}
                  </label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as UserRole)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r][lang]}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                    {ROLE_DESCRIPTIONS[role][lang]}
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'القسم التابع له' : 'Department'}
                  </label>
                  <select
                    value={departmentId}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">{isAr ? '-- بدون قسم --' : '-- None --'}</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {isAr ? d.name_ar : d.name_en}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isAr ? 'رقم الهاتف' : 'Phone'}
                </label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={requestCloseUserModal}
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

      {/* Reset Password Modal */}
      {resetTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {isAr ? 'إعادة تعيين كلمة المرور' : 'Reset Password'}
              </h3>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label={t.close}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleResetPassword} className="p-6 space-y-4">
              <p className="text-xs font-mono-tabular text-slate-600">{resetTarget.email}</p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isAr ? 'كلمة المرور الجديدة (8 أحرف على الأقل)' : 'New Password (min 8 chars)'}
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                />
              </div>
              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg bg-[#0F3D5E] text-white hover:bg-[#0B2D46] disabled:opacity-60"
                >
                  {isAr ? 'تحديث كلمة المرور' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Audit Log Diff Modal */}
      {selectedLog && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-2xl w-full max-h-[85vh] overflow-hidden flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-900 font-mono-tabular truncate">
                  {selectedLog.action} · {selectedLog.document_number || '-'}
                </h3>
                <p className="text-xs text-slate-500 font-mono-tabular mt-0.5">
                  {selectedLog.user_email || selectedLog.user_name} ·{' '}
                  {selectedLog.created_at.slice(0, 19).replace('T', ' ')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label={t.close}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4 overflow-y-auto">
              <p className="text-xs text-slate-700 leading-relaxed">{selectedLog.details}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <p className="font-bold text-slate-700 mb-1.5">
                    {isAr ? 'القيم القديمة' : 'Old Values'}
                  </p>
                  <pre className="p-3 rounded-lg bg-slate-50 border border-slate-200 overflow-x-auto font-mono-tabular text-[11px] leading-relaxed">
                    {JSON.stringify(selectedLog.old_values, null, 2)}
                  </pre>
                </div>
                <div>
                  <p className="font-bold text-slate-700 mb-1.5">
                    {isAr ? 'القيم الجديدة' : 'New Values'}
                  </p>
                  <pre className="p-3 rounded-lg bg-slate-50 border border-slate-200 overflow-x-auto font-mono-tabular text-[11px] leading-relaxed">
                    {JSON.stringify(selectedLog.new_values, null, 2)}
                  </pre>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(toggleTarget)}
        lang={lang}
        variant={toggleTarget?.is_active ? 'warning' : 'primary'}
        title={
          toggleTarget?.is_active
            ? isAr
              ? 'إيقاف حساب المستخدم'
              : 'Deactivate User Account'
            : isAr
            ? 'تفعيل حساب المستخدم'
            : 'Activate User Account'
        }
        message={
          toggleTarget
            ? isAr
              ? `هل تريد تغيير حالة الحساب "${toggleTarget.email}"؟`
              : `Confirm changing status for account "${toggleTarget.email}"?`
            : ''
        }
        confirmLabel={toggleTarget?.is_active ? t.deactivate : t.activate}
        busy={toggling}
        onCancel={() => setToggleTarget(null)}
        onConfirm={confirmToggleActive}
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
