import React, { useMemo, useState } from 'react';
import {
  FileText,
  KeyRound,
  Mail,
  Pencil,
  Plus,
  Power,
  Shield,
  Users,
  X,
} from 'lucide-react';
import type { AuditLog, Department, UserProfile, UserRole } from '../types/erp';
import { ROLE_DESCRIPTIONS, ROLE_LABELS, UI_TEXT, type Language } from '../lib/i18n';
import { hasPermission } from '../lib/permissions';
import { recordAuditLog } from '../lib/auditService';
import {
  provisionAuthUserWithSecondaryApp,
  sendFirebasePasswordReset,
} from '../lib/firebaseClient';
import {
  createUserProfileDoc,
  toggleUserProfileActive,
  updateUserProfileDoc,
} from '../lib/erpMasterTransactions';
import { formatFirebaseError } from '../lib/firebaseError';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { StatusBadge } from './ui/StatusBadge';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { CommandPageHeader } from './ui/CommandPageHeader';

interface UsersAndAuditViewProps {
  lang: Language;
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

  // Reset Password Email Modal
  const [resetTarget, setResetTarget] = useState<UserProfile | null>(null);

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

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageUsers) return;
    setSaving(true);
    try {
      if (editingUser) {
        await updateUserProfileDoc(userProfile, editingUser, {
          full_name_ar: fullNameAr.trim(),
          full_name_en: fullNameEn.trim(),
          role,
          department_id: departmentId || null,
          phone: phone.trim(),
          is_active: editingUser.is_active,
        });
        onNotify('success', isAr ? 'تم تحديث بيانات المستخدم' : 'User updated');
      } else {
        const cleanEmail = email.trim().toLowerCase();
        const provisioned = await provisionAuthUserWithSecondaryApp(cleanEmail, password);
        await createUserProfileDoc(userProfile, {
          uid: provisioned.uid,
          email: provisioned.email,
          full_name_ar: fullNameAr.trim(),
          full_name_en: fullNameEn.trim(),
          role,
          department_id: departmentId || null,
          phone: phone.trim(),
          is_active: true,
        });
        onNotify(
          'success',
          isAr
            ? 'تم إنشاء المستخدم بنجاح ويمكنه تسجيل الدخول مباشرة بالبريد الإلكتروني وكلمة المرور'
            : 'User created successfully and can sign in immediately with email & password'
        );
      }
      setIsDirty(false);
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', formatFirebaseError(err, lang));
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
    if (u.email.trim().toLowerCase() === 'amgadshazly1@gmail.com' && u.is_active) {
      onNotify(
        'error',
        isAr
          ? 'لا يمكن تعطيل حساب Super Admin الرئيسي للنظام'
          : 'The primary Super Admin account cannot be deactivated'
      );
      return;
    }
    setToggling(true);
    try {
      const nextActive = await toggleUserProfileActive(userProfile, u);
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
      onNotify('error', formatFirebaseError(err, lang));
    } finally {
      setToggling(false);
    }
  };

  const handleSendPasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setSaving(true);
    try {
      await sendFirebasePasswordReset(resetTarget.email);
      await recordAuditLog(userProfile, {
        action: 'SEND_PASSWORD_RESET_EMAIL',
        documentType: 'user_profile',
        documentId: resetTarget.id,
        documentNumber: resetTarget.email,
        details: `Sent Firebase Auth password reset link to ${resetTarget.email}`,
      });
      onNotify(
        'success',
        isAr
          ? `تم إرسال رابط إعادة تعيين كلمة المرور إلى ${resetTarget.email}`
          : `Password reset email sent to ${resetTarget.email}`
      );
      setResetTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', formatFirebaseError(err, lang));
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
              onClick={() => setResetTarget(u)}
              className="p-2 min-h-[36px] min-w-[36px] rounded-lg text-slate-600 hover:bg-slate-100 hover:text-[#1E56A0] inline-flex items-center justify-center"
              aria-label={`${isAr ? 'إرسال رابط إعادة تعيين كلمة المرور' : 'Send password reset'} ${u.email}`}
              title={isAr ? 'إرسال رابط إعادة تعيين كلمة المرور' : 'Send password reset email'}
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
      <CommandPageHeader
        icon={Users}
        title={isAr ? 'إدارة المستخدمين وسجل التدقيق' : 'Users, Permissions & Audit Trail'}
        subtitle={
          isAr
            ? 'إدارة حسابات الموظفين والأدوار والصلاحيات ومراجعة سجل العمليات غير القابل للتعديل'
            : 'Manage staff accounts, role access governance, and immutable security audit logs'
        }
        stats={[
          { label: isAr ? 'المستخدمون' : 'Users', value: users.length.toLocaleString() },
          {
            label: isAr ? 'نشط' : 'Active',
            value: users.filter((u) => u.is_active).length.toLocaleString(),
            tone: 'teal',
          },
          { label: isAr ? 'سجلات التدقيق' : 'Audit Events', value: auditLogs.length.toLocaleString(), tone: 'blue' },
        ]}
      />
      {/* Sub-Tabs */}
      <div className="mcc-card p-3 flex flex-wrap items-center gap-3 no-print">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#F4F7FB] rounded-lg border border-[#DCE4EE]">
          {canManageUsers && (
            <button
              type="button"
              onClick={() => setActiveTab('users')}
              className={`inline-flex items-center gap-2 px-4 py-2 min-h-[38px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'users'
                  ? 'bg-[#0B243B] text-white shadow-sm'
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
              className={`inline-flex items-center gap-2 px-4 py-2 min-h-[38px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'audit'
                  ? 'bg-[#0B243B] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Shield className="w-4 h-4" />
              <span>{isAr ? 'سجل التدقيق (Audit Log)' : 'Immutable Audit Log'}</span>
            </button>
          )}
        </div>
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
                <>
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
                  <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                    {isAr
                      ? 'سيتمكن المستخدم من تسجيل الدخول مباشرة بالبريد الإلكتروني وكلمة المرور دون انتظار رسالة تأكيد.'
                      : 'The user will be able to sign in immediately using email and password without email verification.'}
                  </p>
                </>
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
                    disabled={editingUser?.email.trim().toLowerCase() === 'amgadshazly1@gmail.com'}
                    onChange={(e) => setRole(e.target.value as UserRole)}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r][lang]}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                    {editingUser?.email.trim().toLowerCase() === 'amgadshazly1@gmail.com'
                      ? isAr
                        ? 'دور Super Admin الرئيسي ثابت ولا يمكن تعديله.'
                        : 'Primary Super Admin role is locked and cannot be changed.'
                      : ROLE_DESCRIPTIONS[role][lang]}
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

      {/* Send Password Reset Email Modal */}
      {resetTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {isAr ? 'إرسال رابط إعادة تعيين كلمة المرور' : 'Send Password Reset Email'}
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
            <form onSubmit={handleSendPasswordReset} className="p-6 space-y-4">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-start gap-2.5">
                <Mail className="w-4 h-4 text-[#1E56A0] shrink-0 mt-0.5" />
                <div className="text-xs text-slate-700 space-y-1">
                  <p className="font-mono-tabular font-bold text-slate-900">{resetTarget.email}</p>
                  <p className="leading-relaxed">
                    {isAr
                      ? 'سيقوم Firebase Authentication بإرسال رابط آمن إلى هذا البريد الإلكتروني لتمكين المستخدم من تعيين كلمة مرور جديدة بنفسه.'
                      : 'Firebase Authentication will send a secure password-reset link directly to this email address so the user can choose a new password.'}
                  </p>
                </div>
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
                  {saving
                    ? isAr
                      ? 'جاري الإرسال...'
                      : 'Sending...'
                    : isAr
                    ? 'إرسال الرابط'
                    : 'Send Reset Link'}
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
