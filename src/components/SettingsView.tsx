import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Database,
  Image as ImageIcon,
  Plus,
  Settings,
  Trash2,
  Upload,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import type { HospitalSettings, UserProfile, Warehouse } from '../types/erp';
import { UI_TEXT, type Language } from '../lib/i18n';
import { recordAuditLog } from '../lib/auditService';
import { OFFICIAL_HOSPITAL_HEADER_AR } from '../lib/printDocumentLogic';
import { hasPermission } from '../lib/permissions';
import { firebaseConfig } from '../lib/firebaseClient';
import { HOSPITAL_SETTINGS_DOC_ID, updateHospitalLogoSetting } from '../lib/erpDataService';
import { saveWarehouse } from '../lib/erpMasterTransactions';
import { formatFirebaseError } from '../lib/firebaseError';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { CommandPageHeader } from './ui/CommandPageHeader';

interface SettingsViewProps {
  lang: Language;
  userProfile: UserProfile;
  warehouses: Warehouse[];
  hospitalSettings: HospitalSettings | null;
  onRefresh: () => Promise<void>;
  onRefreshHospitalSettings: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
}

async function readAndCompressLogoDataUrl(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });

  if (rawDataUrl.length <= 550_000 || file.type === 'image/svg+xml') {
    return rawDataUrl;
  }

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 900;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const outPng = canvas.toDataURL('image/png');
      resolve(outPng.length <= 800_000 ? outPng : canvas.toDataURL('image/webp', 0.88));
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

export function SettingsView({
  lang,
  userProfile,
  warehouses,
  hospitalSettings,
  onRefresh,
  onRefreshHospitalSettings,
  onNotify,
}: SettingsViewProps) {
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];
  const canManageSettings = hasPermission(userProfile.role, 'manage_settings');

  const [code, setCode] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [locationDesc, setLocationDesc] = useState('');
  const [saving, setSaving] = useState(false);

  const [logoUploading, setLogoUploading] = useState(false);
  const [confirmRemoveLogoOpen, setConfirmRemoveLogoOpen] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const handleUploadHospitalLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canManageSettings) return;

    const allowed = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']);
    if (!allowed.has(file.type)) {
      onNotify(
        'error',
        isAr
          ? 'يرجى اختيار ملف صورة صالح (PNG أو JPG أو WebP أو SVG)'
          : 'Please choose a valid PNG, JPG, WebP, or SVG image file'
      );
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      onNotify(
        'error',
        isAr ? 'حجم شعار المستشفى يجب ألا يتجاوز 2 ميجابايت' : 'Hospital logo must be 2 MB or smaller'
      );
      return;
    }

    setLogoUploading(true);
    try {
      const dataUrl = await readAndCompressLogoDataUrl(file);
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const logoPath = `branding/hospital-logo-${Date.now()}_${safeName}`;

      await updateHospitalLogoSetting({
        actor: userProfile,
        logoDataUrl: dataUrl,
        logoPath,
        logoMime: file.type,
        logoFilename: file.name,
      });

      await recordAuditLog(userProfile, {
        action: 'UPDATE_HOSPITAL_LOGO',
        documentType: 'hospital_settings',
        documentId: HOSPITAL_SETTINGS_DOC_ID,
        documentNumber: file.name,
        newValues: { fileName: file.name, contentType: file.type, logoPath, sizeBytes: file.size },
        details: `Updated official hospital print logo (${file.name})`,
      });

      await onRefreshHospitalSettings();
      onNotify(
        'success',
        isAr
          ? 'تم رفع وحفظ شعار المستشفى الرسمي بنجاح وسيظهر في جميع المستندات المطبوعة وملفات PDF'
          : 'Official hospital logo uploaded and applied to all printable documents'
      );
    } catch (err) {
      onNotify('error', formatFirebaseError(err, lang));
    } finally {
      setLogoUploading(false);
    }
  };

  const handleRemoveHospitalLogo = async () => {
    if (!canManageSettings) return;
    setLogoUploading(true);
    try {
      await updateHospitalLogoSetting({
        actor: userProfile,
        logoDataUrl: '',
        logoPath: '',
        logoMime: '',
        logoFilename: '',
      });

      await recordAuditLog(userProfile, {
        action: 'REMOVE_HOSPITAL_LOGO',
        documentType: 'hospital_settings',
        documentId: HOSPITAL_SETTINGS_DOC_ID,
        documentNumber: 'LOGO_REMOVED',
        details: 'Removed official hospital print logo',
      });

      await onRefreshHospitalSettings();
      onNotify('success', isAr ? 'تمت إزالة شعار المستشفى الرسمي' : 'Official hospital logo removed');
      setConfirmRemoveLogoOpen(false);
    } catch (err) {
      onNotify('error', formatFirebaseError(err, lang));
    } finally {
      setLogoUploading(false);
    }
  };

  const handleAddWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !nameAr.trim() || !nameEn.trim()) return;
    setSaving(true);
    try {
      await saveWarehouse(userProfile, {
        warehouse_code: code.trim().toUpperCase(),
        name_ar: nameAr.trim(),
        name_en: nameEn.trim(),
        location_description: locationDesc.trim(),
        is_central: false,
        status: 'active',
      });
      onNotify('success', isAr ? 'تمت إضافة المخزن بنجاح' : 'Warehouse added');
      setCode('');
      setNameAr('');
      setNameEn('');
      setLocationDesc('');
      await onRefresh();
    } catch (err) {
      onNotify('error', formatFirebaseError(err, lang));
    } finally {
      setSaving(false);
    }
  };

  const warehouseColumns: DataTableColumn<Warehouse>[] = useMemo(
    () => [
      {
        key: 'code',
        header: isAr ? 'الكود' : 'Code',
        sortable: true,
        sortValue: (w) => w.warehouse_code,
        render: (w) => (
          <span className="font-mono-tabular font-semibold text-[#0F3D5E]">
            {w.warehouse_code}
          </span>
        ),
      },
      {
        key: 'name_ar',
        header: isAr ? 'الاسم بالعربية' : 'Arabic Name',
        sortable: true,
        sortValue: (w) => w.name_ar,
        render: (w) => <span className="font-medium text-slate-900">{w.name_ar}</span>,
      },
      {
        key: 'name_en',
        header: isAr ? 'الاسم بالإنجليزية' : 'English Name',
        sortable: true,
        sortValue: (w) => w.name_en,
        render: (w) => <span className="text-slate-700">{w.name_en}</span>,
      },
      {
        key: 'type',
        header: isAr ? 'النوع' : 'Type',
        sortable: true,
        sortValue: (w) => (w.is_central ? 'central' : 'sub'),
        render: (w) => (
          <span className="text-xs font-semibold text-slate-700">
            {w.is_central
              ? isAr
                ? 'المخزن المركزي'
                : 'Central Warehouse'
              : isAr
              ? 'مخزن فرعي'
              : 'Sub-Warehouse'}
          </span>
        ),
      },
      {
        key: 'location',
        header: isAr ? 'الموقع' : 'Location',
        render: (w) => <span className="text-slate-600">{w.location_description || '-'}</span>,
      },
    ],
    [isAr]
  );

  const currentLogo = hospitalSettings?.hospital_logo_data_url || '';

  return (
    <div className="space-y-6">
      <CommandPageHeader
        icon={Settings}
        title={isAr ? 'إعدادات النظام والمخازن والهوية الرسمية' : 'System Settings, Warehouses & Identity'}
        subtitle={
          isAr
            ? 'إدارة شعار المستشفى الرسمي للمطبوعات وتكوين شبكة المخازن الرئيسية والفرعية'
            : 'Configure institutional print logo, central/sub-warehouses, and platform configuration'
        }
        stats={[
          { label: isAr ? 'المخازن' : 'Warehouses', value: warehouses.length.toLocaleString() },
          {
            label: isAr ? 'الشعار الرسمي' : 'Print Logo',
            value: currentLogo ? (isAr ? 'مفعّل' : 'Configured') : isAr ? 'غير مرفوع' : 'Missing',
            tone: currentLogo ? 'teal' : 'amber',
          },
        ]}
      />
      {/* Official Hospital Logo & Print Identity */}
      <div className="mcc-card p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE4EE] pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#0B243B] text-[#38BDF8] flex items-center justify-center shrink-0">
              <ImageIcon className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {isAr ? 'شعار المستشفى وهوية المطبوعات الرسمية' : 'Official Hospital Logo & Print Identity'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isAr
                  ? 'يُستخدم الشعار المرفوع كما هو دون أي تعديل أو تغيير في الأبعاد في ترويسة جميع أذونات الصرف والمستندات والتقارير وملفات PDF.'
                  : 'Uploaded logo is rendered with its exact original aspect ratio across all A4 vouchers, documents, reports, and PDFs.'}
              </p>
            </div>
          </div>

          {canManageSettings && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={handleUploadHospitalLogo}
                className="hidden"
              />
              <button
                type="button"
                disabled={logoUploading}
                onClick={() => logoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0B243B] text-white text-xs font-semibold hover:bg-[#0F3D5E] disabled:opacity-60 transition-colors"
              >
                <Upload className="w-4 h-4" />
                <span>
                  {logoUploading
                    ? isAr
                      ? 'جاري الرفع...'
                      : 'Uploading...'
                    : currentLogo
                    ? isAr
                      ? 'تغيير الشعار الرسمي'
                      : 'Replace Official Logo'
                    : isAr
                    ? 'رفع شعار المستشفى الرسمي'
                    : 'Upload Official Logo'}
                </span>
              </button>
              {currentLogo && (
                <button
                  type="button"
                  disabled={logoUploading}
                  onClick={() => setConfirmRemoveLogoOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 disabled:opacity-60"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{isAr ? 'إزالة الشعار' : 'Remove'}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Live 3-Zone Institutional Header Preview */}
        <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-2.5">
          <p className="text-[11px] font-semibold text-slate-600">
            {isAr ? 'معاينة الترويسة الرسمية للمستندات المطبوعة:' : 'Live Official Document Header Preview:'}
          </p>
          <div className="bg-white border border-slate-300 rounded-lg p-4 grid grid-cols-3 items-center gap-4" dir="rtl">
            <div className="text-right space-y-0.5 text-xs">
              <p className="font-bold text-[#0F3D5E]">{OFFICIAL_HOSPITAL_HEADER_AR[0]}</p>
              <p className="font-semibold text-slate-800">{OFFICIAL_HOSPITAL_HEADER_AR[1]}</p>
              <p className="font-bold text-slate-900">{OFFICIAL_HOSPITAL_HEADER_AR[2]}</p>
            </div>
            <div className="flex items-center justify-center min-h-[72px]">
              {currentLogo ? (
                <img
                  src={currentLogo}
                  alt="شعار مستشفى الأكاديمية العربية"
                  className="max-h-20 max-w-full w-auto h-auto object-contain mx-auto"
                />
              ) : (
                <div className="border border-dashed border-amber-300 bg-amber-50/70 rounded-lg px-3 py-2 text-center">
                  <p className="text-xs font-semibold text-amber-800">
                    {isAr ? 'لم يتم رفع الشعار الرسمي بعد' : 'Official logo not uploaded yet'}
                  </p>
                  <p className="text-[10px] text-amber-700 mt-0.5">
                    {isAr ? 'PNG / JPG / WebP / SVG (حد أقصى 2 ميجابايت)' : 'PNG / JPG / WebP / SVG (Max 2 MB)'}
                  </p>
                </div>
              )}
            </div>
            <div className="text-left text-[11px] text-slate-600 space-y-0.5">
              <p className="font-mono-tabular font-bold text-[#0F3D5E]">رقم إذن الصرف: ISS-2026-0001</p>
              <p className="font-mono-tabular">التاريخ: {new Date().toISOString().slice(0, 10)}</p>
              <p className="font-mono-tabular text-slate-500">
                وقت الطباعة: {new Date().toISOString().slice(0, 16).replace('T', ' ')}
              </p>
            </div>
          </div>
          {hospitalSettings?.hospital_logo_filename && (
            <p className="text-[11px] text-slate-500 font-mono-tabular">
              {isAr ? 'الملف الحالي:' : 'Current file:'} {hospitalSettings.hospital_logo_filename}
            </p>
          )}
        </div>
      </div>

      {/* Warehouses Management */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2.5 border-b border-slate-200 pb-3">
          <div className="w-9 h-9 rounded-lg bg-slate-100 border border-slate-200 text-[#0F3D5E] flex items-center justify-center shrink-0">
            <WarehouseIcon className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {isAr ? 'إعدادات المخازن' : 'Warehouse Configuration'}
            </h2>
            <p className="text-xs text-slate-500">
              {isAr
                ? 'يبدأ النظام بمخزن مركزي واحد مع قابلية إضافة مخازن فرعية أخرى مستقبلًا'
                : 'Initialized with 1 Central Warehouse and extensible for additional warehouses'}
            </p>
          </div>
        </div>

        <DataTable
          tableId="warehouses"
          lang={lang}
          rows={warehouses}
          columns={warehouseColumns}
          getRowId={(w) => w.id}
          initialPageSize={10}
          enablePrint={false}
          emptyTitle={isAr ? 'لا توجد مخازن مسجلة' : 'No warehouses configured'}
        />

        <form onSubmit={handleAddWarehouse} className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2">
          <input
            type="text"
            required
            placeholder={isAr ? 'كود المخزن (WH-SUB1)' : 'Code (WH-SUB1)'}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 font-mono-tabular"
          />
          <input
            type="text"
            required
            placeholder={isAr ? 'الاسم بالعربية' : 'Arabic Name'}
            value={nameAr}
            onChange={(e) => setNameAr(e.target.value)}
            className="px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300"
          />
          <input
            type="text"
            required
            placeholder={isAr ? 'الاسم بالإنجليزية' : 'English Name'}
            value={nameEn}
            onChange={(e) => setNameEn(e.target.value)}
            className="px-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300"
          />
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46] disabled:opacity-60"
          >
            <Plus className="w-4 h-4" />
            <span>{isAr ? 'إضافة مخزن' : 'Add Warehouse'}</span>
          </button>
        </form>
      </div>

      {/* Firebase Infrastructure Summary */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Database className="w-5 h-5 text-[#0D9488]" />
          <h3 className="text-sm font-bold text-slate-900">
            {isAr ? 'حالة الاتصال بـ Firebase' : 'Firebase Infrastructure Status'}
          </h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/50 space-y-1.5">
            <p className="text-slate-500">
              {isAr ? 'Cloud Firestore وقواعد الأمان' : 'Cloud Firestore & Rules'}
            </p>
            <p
              className={`inline-flex items-center gap-1.5 font-bold ${
                Boolean(userProfile?.is_active) ? 'text-teal-700' : 'text-amber-700'
              }`}
            >
              {Boolean(userProfile?.is_active) ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <Clock className="w-4 h-4" />
              )}
              <span>
                {Boolean(userProfile?.is_active)
                  ? isAr
                    ? 'متصل ومفعّل'
                    : 'Connected & Enforced'
                  : isAr
                  ? 'غير متصل'
                  : 'Disconnected'}
              </span>
            </p>
            <p className="text-[11px] font-mono-tabular text-slate-500 truncate">
              {firebaseConfig.projectId}
            </p>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/50 space-y-1.5">
            <p className="text-slate-500">{isAr ? 'المصادقة' : 'Authentication'}</p>
            <p className="inline-flex items-center gap-1.5 font-bold text-teal-700">
              <CheckCircle2 className="w-4 h-4" />
              <span>Firebase Auth</span>
            </p>
            <p className="text-[11px] text-slate-500">
              {isAr ? 'البريد الإلكتروني وكلمة المرور' : 'Email & Password'}
            </p>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/50 space-y-1.5">
            <p className="text-slate-500">{isAr ? 'تخزين المرفقات والشعار' : 'Attachment & Logo Store'}</p>
            <p className="font-mono-tabular font-bold text-slate-800">Firestore stored_files</p>
            <p className="text-[11px] text-slate-500">
              {isAr ? 'متوافق مع باقة Firebase Spark' : 'Firebase Spark Compatible'}
            </p>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmRemoveLogoOpen}
        lang={lang}
        variant="danger"
        title={isAr ? 'إزالة شعار المستشفى الرسمي' : 'Remove Official Hospital Logo'}
        message={
          isAr
            ? 'هل تريد إزالة الشعار الرسمي من ترويسة المستندات المطبوعة وملفات PDF؟ يمكنك رفع شعار جديد في أي وقت.'
            : 'Remove the official hospital logo from printable vouchers and PDF documents? You can upload a new logo at any time.'
        }
        confirmLabel={isAr ? 'إزالة الشعار' : 'Remove Logo'}
        cancelLabel={t.cancel}
        busy={logoUploading}
        onCancel={() => setConfirmRemoveLogoOpen(false)}
        onConfirm={handleRemoveHospitalLogo}
      />
    </div>
  );
}
