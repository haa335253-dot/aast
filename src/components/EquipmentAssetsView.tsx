import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Barcode,
  Eye,
  FileUp,
  Paperclip,
  Pencil,
  Plus,
  Printer,
  ScanLine,
  Stethoscope,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  Asset,
  AssetCondition,
  AssetMaintenance,
  AssetMovement,
  AssetMovementType,
  AssetStatus,
  Department,
  MaintenancePartUsed,
  MaintenanceStatus,
  MaintenanceType,
  ReceiptAttachment,
  UserProfile,
} from '../types/erp';
import {
  ASSET_CONDITION_LABELS,
  ASSET_STATUS_LABELS,
  MAINTENANCE_STATUS_LABELS,
  MAINTENANCE_TYPE_LABELS,
  UI_TEXT,
  type Language,
} from '../lib/i18n';
import { hasPermission } from '../lib/permissions';
import { canPrintOfficialDocument } from '../lib/printDocumentLogic';
import { classifyMaintenanceDue } from '../lib/inventoryRules';
import { uploadPrivateAttachment } from '../lib/attachments';
import { recordAuditLog } from '../lib/auditService';
import type { NavigationIntent } from '../lib/erpUiLogic';
import { BarcodeLabelModal, BarcodeScannerModal } from './BarcodeTools';
import { UnifiedOfficialDocumentModal } from './print/InventoryDocumentTemplates';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { StatusBadge } from './ui/StatusBadge';
import { DocumentDetailModal } from './ui/DocumentDetailModal';
import { ConfirmDialog } from './ui/ConfirmDialog';

interface EquipmentAssetsViewProps {
  lang: Language;
  supabase: SupabaseClient;
  userProfile: UserProfile;
  departments: Department[];
  users: UserProfile[];
  assets: Asset[];
  assetMovements: AssetMovement[];
  assetMaintenances: AssetMaintenance[];
  hospitalLogoDataUrl?: string | null;
  navigationIntent?: NavigationIntent | null;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', message: string) => void;
}

export function EquipmentAssetsView({
  lang,
  supabase,
  userProfile,
  departments,
  users,
  assets,
  assetMovements,
  assetMaintenances,
  hospitalLogoDataUrl,
  navigationIntent,
  onRefresh,
  onNotify,
}: EquipmentAssetsViewProps) {
  const isAr = lang === 'ar';
  const t = UI_TEXT[lang];
  const canManageAssets = hasPermission(userProfile.role, 'manage_assets');
  const canManageMaint = hasPermission(userProfile.role, 'manage_maintenance');

  const [tab, setTab] = useState<'assets' | 'maintenance'>('assets');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | AssetStatus>('all');
  const [deptFilter, setDeptFilter] = useState('all');
  const [scannerOpen, setScannerOpen] = useState(false);

  // Asset Create/Edit Modal
  const [assetModalOpen, setAssetModalOpen] = useState(false);
  const [assetModalDirty, setAssetModalDirty] = useState(false);
  const [discardAssetOpen, setDiscardAssetOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<Asset | null>(null);
  const [assetSaving, setAssetSaving] = useState(false);
  const [assetCode, setAssetCode] = useState('');
  const [assetBarcode, setAssetBarcode] = useState('');
  const [assetNameAr, setAssetNameAr] = useState('');
  const [assetNameEn, setAssetNameEn] = useState('');
  const [assetCategory, setAssetCategory] = useState('Medical Equipment');
  const [assetManufacturer, setAssetManufacturer] = useState('');
  const [assetModel, setAssetModel] = useState('');
  const [assetSerial, setAssetSerial] = useState('');
  const [assetReceivingRef, setAssetReceivingRef] = useState('');
  const [assetReceivingDate, setAssetReceivingDate] = useState('');
  const [assetLocation, setAssetLocation] = useState('');
  const [assetCondition, setAssetCondition] = useState<AssetCondition>('excellent');
  const [assetWarranty, setAssetWarranty] = useState('');
  const [assetNextMaint, setAssetNextMaint] = useState('');
  const [assetNotes, setAssetNotes] = useState('');
  const [assetAttachments, setAssetAttachments] = useState<ReceiptAttachment[]>([]);
  const [assetUploading, setAssetUploading] = useState(false);

  // Asset Detail + Custody Modal
  const [detailAsset, setDetailAsset] = useState<Asset | null>(null);
  const [custodyMode, setCustodyMode] = useState<AssetMovementType | null>(null);
  const [custodyDeptId, setCustodyDeptId] = useState('');
  const [custodyName, setCustodyName] = useState('');
  const [custodyUserId, setCustodyUserId] = useState('');
  const [custodyLocation, setCustodyLocation] = useState('');
  const [custodyCondition, setCustodyCondition] = useState<AssetCondition>('good');
  const [custodyNextStatus, setCustodyNextStatus] = useState<AssetStatus>('assigned');
  const [custodyNotes, setCustodyNotes] = useState('');
  const [custodyBusy, setCustodyBusy] = useState(false);

  // Print Custody Handover Form Modal & Barcode Sticker Modal
  const [printCustodyMovement, setPrintCustodyMovement] = useState<AssetMovement | null>(null);
  const [labelModalAsset, setLabelModalAsset] = useState<Asset | null>(null);

  // Maintenance Modal
  const [maintFilterStatus, setMaintFilterStatus] = useState<'all' | MaintenanceStatus>('all');
  const [maintModalOpen, setMaintModalOpen] = useState(false);
  const [maintModalDirty, setMaintModalDirty] = useState(false);
  const [discardMaintOpen, setDiscardMaintOpen] = useState(false);
  const [editingMaint, setEditingMaint] = useState<AssetMaintenance | null>(null);
  const [maintSaving, setMaintSaving] = useState(false);
  const [maintAssetId, setMaintAssetId] = useState('');
  const [maintType, setMaintType] = useState<MaintenanceType>('preventive');
  const [maintDate, setMaintDate] = useState(new Date().toISOString().slice(0, 10));
  const [maintProblem, setMaintProblem] = useState('');
  const [maintTech, setMaintTech] = useState('');
  const [maintStartDate, setMaintStartDate] = useState('');
  const [maintCompletionDate, setMaintCompletionDate] = useState('');
  const [maintNextDueDate, setMaintNextDueDate] = useState('');
  const [maintResult, setMaintResult] = useState('');
  const [maintStatus, setMaintStatus] = useState<MaintenanceStatus>('open');
  const [maintParts, setMaintParts] = useState<MaintenancePartUsed[]>([]);
  const [maintNotes, setMaintNotes] = useState('');
  const [maintAttachments, setMaintAttachments] = useState<ReceiptAttachment[]>([]);
  const [maintUploading, setMaintUploading] = useState(false);

  const activeDepts = useMemo(() => departments.filter((d) => d.status === 'active'), [departments]);
  const dueAlerts = useMemo(() => classifyMaintenanceDue(assets), [assets]);

  // Sync deep-link navigation intent
  useEffect(() => {
    if (!navigationIntent || navigationIntent.section !== 'equipment') return;
    if (navigationIntent.subTab === 'maintenance') {
      setTab('maintenance');
    } else if (navigationIntent.subTab === 'assets') {
      setTab('assets');
    }
    if (navigationIntent.entityType === 'asset' && navigationIntent.entityId) {
      setTab('assets');
      const target = assets.find((a) => a.id === navigationIntent.entityId);
      if (target) {
        setDetailAsset(target);
        setCustodyMode(null);
      }
    }
  }, [navigationIntent, assets]);

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (deptFilter !== 'all' && a.department_id !== deptFilter) return false;
      if (!q) return true;
      return (
        a.asset_code.toLowerCase().includes(q) ||
        a.barcode.toLowerCase().includes(q) ||
        a.serial_number.toLowerCase().includes(q) ||
        a.name_ar.toLowerCase().includes(q) ||
        a.name_en.toLowerCase().includes(q) ||
        (a.custodian_name || '').toLowerCase().includes(q)
      );
    });
  }, [assets, search, statusFilter, deptFilter]);

  const filteredMaint = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assetMaintenances.filter((m) => {
      if (maintFilterStatus !== 'all' && m.status !== maintFilterStatus) return false;
      if (!q) return true;
      return (
        m.maintenance_number.toLowerCase().includes(q) ||
        m.problem_description.toLowerCase().includes(q) ||
        m.assigned_technician.toLowerCase().includes(q) ||
        (m.assets?.asset_code || '').toLowerCase().includes(q) ||
        (m.assets?.name_ar || '').toLowerCase().includes(q) ||
        (m.assets?.name_en || '').toLowerCase().includes(q)
      );
    });
  }, [assetMaintenances, search, maintFilterStatus]);

  const openCreateAsset = () => {
    setEditingAsset(null);
    setAssetCode('');
    setAssetBarcode('');
    setAssetNameAr('');
    setAssetNameEn('');
    setAssetCategory('Medical Equipment');
    setAssetManufacturer('');
    setAssetModel('');
    setAssetSerial('');
    setAssetReceivingRef('');
    setAssetReceivingDate(new Date().toISOString().slice(0, 10));
    setAssetLocation(isAr ? 'مخزن الأجهزة الطبية' : 'Medical Equipment Store');
    setAssetCondition('excellent');
    setAssetWarranty('');
    setAssetNextMaint('');
    setAssetNotes('');
    setAssetAttachments([]);
    setAssetModalDirty(false);
    setAssetModalOpen(true);
  };

  const openEditAsset = (a: Asset) => {
    setEditingAsset(a);
    setAssetCode(a.asset_code);
    setAssetBarcode(a.barcode);
    setAssetNameAr(a.name_ar);
    setAssetNameEn(a.name_en);
    setAssetCategory(a.category);
    setAssetManufacturer(a.manufacturer);
    setAssetModel(a.model);
    setAssetSerial(a.serial_number);
    setAssetReceivingRef(a.purchase_receiving_ref);
    setAssetReceivingDate(a.receiving_date || '');
    setAssetLocation(a.current_location);
    setAssetCondition(a.condition);
    setAssetWarranty(a.warranty_expiry || '');
    setAssetNextMaint(a.next_maintenance_date || '');
    setAssetNotes(a.notes);
    setAssetAttachments(a.attachments ?? []);
    setAssetModalDirty(false);
    setAssetModalOpen(true);
  };

  const handleAssetUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAssetUploading(true);
    try {
      const att = await uploadPrivateAttachment(supabase, file, 'assets');
      setAssetAttachments((prev) => [...prev, att]);
      setAssetModalDirty(true);
      onNotify('success', isAr ? 'تم رفع المرفق' : 'Attachment uploaded');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setAssetUploading(false);
      e.target.value = '';
    }
  };

  const handleSaveAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageAssets) return;
    if (!assetNameAr.trim() || !assetNameEn.trim()) {
      onNotify(
        'error',
        isAr ? 'اسما الجهاز بالعربية والإنجليزية مطلوبان' : 'Arabic and English asset names are required'
      );
      return;
    }

    setAssetSaving(true);
    try {
      let finalCode = assetCode.trim().toUpperCase();
      if (!finalCode) {
        const { data: genCode, error: codeErr } = await supabase.rpc('generate_asset_code');
        if (codeErr) throw codeErr;
        finalCode = String(genCode);
      }
      const finalBarcode = assetBarcode.trim() || finalCode;

      const payload = {
        asset_code: finalCode,
        barcode: finalBarcode,
        name_ar: assetNameAr.trim(),
        name_en: assetNameEn.trim(),
        category: assetCategory.trim(),
        manufacturer: assetManufacturer.trim(),
        model: assetModel.trim(),
        serial_number: assetSerial.trim(),
        purchase_receiving_ref: assetReceivingRef.trim(),
        receiving_date: assetReceivingDate || null,
        current_location: assetLocation.trim(),
        condition: assetCondition,
        warranty_expiry: assetWarranty || null,
        next_maintenance_date: assetNextMaint || null,
        notes: assetNotes.trim(),
        attachments: assetAttachments,
      };

      if (editingAsset) {
        const { error } = await supabase.from('assets').update(payload).eq('id', editingAsset.id);
        if (error) throw error;
        await recordAuditLog(supabase, userProfile, {
          action: 'UPDATE_ASSET',
          documentType: 'asset',
          documentId: editingAsset.id,
          documentNumber: finalCode,
          newValues: payload,
          details: `Updated asset ${finalCode}`,
        });
      } else {
        const { data: inserted, error } = await supabase
          .from('assets')
          .insert({ ...payload, status: 'in_stock' })
          .select()
          .single();
        if (error) throw error;

        const { data: movNum } = await supabase.rpc('generate_asset_movement_number');
        await supabase.from('asset_movements').insert({
          movement_number: String(movNum || `AMV-${Date.now()}`),
          asset_id: inserted.id,
          movement_type: 'register',
          to_location: assetLocation.trim(),
          condition_at_transfer: assetCondition,
          notes: 'Initial asset registration in central warehouse',
          performed_by: userProfile.id,
        });

        await recordAuditLog(supabase, userProfile, {
          action: 'CREATE_ASSET',
          documentType: 'asset',
          documentId: inserted.id,
          documentNumber: finalCode,
          newValues: payload,
          details: `Registered asset ${finalCode}`,
        });
      }

      onNotify(
        'success',
        editingAsset
          ? isAr
            ? 'تم تحديث بيانات الجهاز'
            : 'Asset updated'
          : isAr
          ? `تم تسجيل الجهاز ${finalCode}`
          : `Asset ${finalCode} registered`
      );
      setAssetModalDirty(false);
      setAssetModalOpen(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Save asset failed');
    } finally {
      setAssetSaving(false);
    }
  };

  const openCustodyAction = (asset: Asset, mode: AssetMovementType) => {
    setCustodyMode(mode);
    setCustodyDeptId(mode === 'return_to_stock' ? '' : asset.department_id || activeDepts[0]?.id || '');
    setCustodyName(mode === 'return_to_stock' ? '' : asset.custodian_name || '');
    setCustodyUserId(mode === 'return_to_stock' ? '' : asset.custodian_user_id || '');
    setCustodyLocation(
      mode === 'return_to_stock'
        ? isAr
          ? 'مخزن الأجهزة الطبية'
          : 'Central Equipment Store'
        : asset.current_location || ''
    );
    setCustodyCondition(asset.condition);
    setCustodyNextStatus(
      mode === 'return_to_stock'
        ? 'in_stock'
        : mode === 'assign'
        ? 'assigned'
        : mode === 'retire'
        ? 'retired'
        : mode === 'dispose'
        ? 'disposed'
        : asset.status
    );
    setCustodyNotes('');
  };

  const handleCustodySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailAsset || !custodyMode || !canManageAssets) return;
    if ((custodyMode === 'assign' || custodyMode === 'transfer') && !custodyDeptId) {
      onNotify('error', isAr ? 'يرجى تحديد القسم المستلم للعهدة' : 'Receiving department is required');
      return;
    }

    setCustodyBusy(true);
    try {
      const { data: genNum, error: numErr } = await supabase.rpc('generate_asset_movement_number');
      if (numErr) throw numErr;
      const movNum = String(genNum);

      const newDeptId = custodyMode === 'return_to_stock' ? null : custodyDeptId || null;
      const newCustodian = custodyMode === 'return_to_stock' ? '' : custodyName.trim();
      const newCustodianUid = custodyMode === 'return_to_stock' ? null : custodyUserId || null;

      const { data: movInserted, error: movErr } = await supabase
        .from('asset_movements')
        .insert({
          movement_number: movNum,
          asset_id: detailAsset.id,
          movement_type: custodyMode,
          from_department_id: detailAsset.department_id,
          to_department_id: newDeptId,
          from_custodian: detailAsset.custodian_name,
          to_custodian: newCustodian,
          from_location: detailAsset.current_location,
          to_location: custodyLocation.trim(),
          condition_at_transfer: custodyCondition,
          notes: custodyNotes.trim(),
          performed_by: userProfile.id,
        })
        .select(
          '*, from_department:departments!asset_movements_from_department_id_fkey(*), to_department:departments!asset_movements_to_department_id_fkey(*)'
        )
        .single();
      if (movErr) throw movErr;

      const { error: updErr } = await supabase
        .from('assets')
        .update({
          department_id: newDeptId,
          custodian_name: newCustodian,
          custodian_user_id: newCustodianUid,
          current_location: custodyLocation.trim(),
          condition: custodyCondition,
          status: custodyNextStatus,
        })
        .eq('id', detailAsset.id);
      if (updErr) throw updErr;

      await recordAuditLog(supabase, userProfile, {
        action: `ASSET_${custodyMode.toUpperCase()}`,
        documentType: 'asset',
        documentId: detailAsset.id,
        documentNumber: detailAsset.asset_code,
        oldValues: {
          status: detailAsset.status,
          department_id: detailAsset.department_id,
          custodian_name: detailAsset.custodian_name,
        },
        newValues: {
          status: custodyNextStatus,
          department_id: newDeptId,
          custodian_name: newCustodian,
          movement_number: movNum,
        },
        details: `Asset ${detailAsset.asset_code} custody movement ${movNum} (${custodyMode})`,
      });

      onNotify('success', isAr ? `تم تنفيذ حركة العهدة ${movNum}` : `Custody movement ${movNum} recorded`);
      setCustodyMode(null);
      setPrintCustodyMovement({
        ...(movInserted as AssetMovement),
        assets: { ...detailAsset, status: custodyNextStatus },
      });
      setDetailAsset(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Custody operation failed');
    } finally {
      setCustodyBusy(false);
    }
  };

  // Maintenance Handlers
  const openCreateMaint = (assetId?: string) => {
    setEditingMaint(null);
    setMaintAssetId(assetId || assets[0]?.id || '');
    setMaintType('preventive');
    setMaintDate(new Date().toISOString().slice(0, 10));
    setMaintProblem('');
    setMaintTech('');
    setMaintStartDate('');
    setMaintCompletionDate('');
    setMaintNextDueDate('');
    setMaintResult('');
    setMaintStatus('open');
    setMaintParts([]);
    setMaintNotes('');
    setMaintAttachments([]);
    setMaintModalDirty(false);
    setMaintModalOpen(true);
  };

  const openEditMaint = (m: AssetMaintenance) => {
    setEditingMaint(m);
    setMaintAssetId(m.asset_id);
    setMaintType(m.maintenance_type);
    setMaintDate(m.request_date);
    setMaintProblem(m.problem_description);
    setMaintTech(m.assigned_technician);
    setMaintStartDate(m.start_date || '');
    setMaintCompletionDate(m.completion_date || '');
    setMaintNextDueDate(m.next_due_date || '');
    setMaintResult(m.maintenance_result);
    setMaintStatus(m.status);
    setMaintParts(m.parts_used ?? []);
    setMaintNotes(m.notes);
    setMaintAttachments(m.attachments ?? []);
    setMaintModalDirty(false);
    setMaintModalOpen(true);
  };

  const handleMaintUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMaintUploading(true);
    try {
      const att = await uploadPrivateAttachment(supabase, file, 'maintenance');
      setMaintAttachments((prev) => [...prev, att]);
      setMaintModalDirty(true);
      onNotify('success', isAr ? 'تم إرفاق تقرير الصيانة' : 'Maintenance file attached');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setMaintUploading(false);
      e.target.value = '';
    }
  };

  const handleSaveMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageMaint || !maintAssetId || !maintProblem.trim()) {
      onNotify(
        'error',
        isAr ? 'الجهاز ووصف العطل / الصيانة مطلوبان' : 'Asset and problem description are required'
      );
      return;
    }

    setMaintSaving(true);
    try {
      const cleanParts = maintParts.filter((p) => p.item_name.trim() && p.quantity > 0);
      const payload = {
        asset_id: maintAssetId,
        maintenance_type: maintType,
        request_date: maintDate,
        problem_description: maintProblem.trim(),
        assigned_technician: maintTech.trim(),
        start_date: maintStartDate || null,
        completion_date: maintCompletionDate || null,
        next_due_date: maintNextDueDate || null,
        maintenance_result: maintResult.trim(),
        parts_used: cleanParts,
        status: maintStatus,
        notes: maintNotes.trim(),
        attachments: maintAttachments,
      };

      let maintNum = editingMaint?.maintenance_number;
      let maintId = editingMaint?.id;

      if (editingMaint) {
        const { error } = await supabase
          .from('asset_maintenance')
          .update(payload)
          .eq('id', editingMaint.id);
        if (error) throw error;
      } else {
        const { data: genNum, error: numErr } = await supabase.rpc('generate_maintenance_number');
        if (numErr) throw numErr;
        maintNum = String(genNum);

        const { data: inserted, error } = await supabase
          .from('asset_maintenance')
          .insert({
            ...payload,
            maintenance_number: maintNum,
            reported_by: userProfile.id,
            reported_by_name: userProfile.full_name_ar || userProfile.full_name_en || userProfile.email,
          })
          .select()
          .single();
        if (error) throw error;
        maintId = inserted.id;
      }

      const targetAsset = assets.find((a) => a.id === maintAssetId);
      if (targetAsset) {
        if (maintStatus === 'in_progress' && targetAsset.status !== 'under_maintenance') {
          await supabase.from('assets').update({ status: 'under_maintenance' }).eq('id', targetAsset.id);
          const { data: movNum } = await supabase.rpc('generate_asset_movement_number');
          await supabase.from('asset_movements').insert({
            movement_number: String(movNum || `AMV-${Date.now()}`),
            asset_id: targetAsset.id,
            movement_type: 'maintenance_out',
            from_department_id: targetAsset.department_id,
            to_department_id: targetAsset.department_id,
            from_custodian: targetAsset.custodian_name,
            to_custodian: maintTech.trim() || 'Biomedical Maintenance',
            from_location: targetAsset.current_location,
            to_location: 'Maintenance Workshop',
            condition_at_transfer: targetAsset.condition,
            notes: `Maintenance ${maintNum} started`,
            performed_by: userProfile.id,
          });
        } else if (maintStatus === 'completed') {
          const restoredStatus: AssetStatus = targetAsset.department_id ? 'in_use' : 'in_stock';
          await supabase
            .from('assets')
            .update({
              status: targetAsset.status === 'under_maintenance' ? restoredStatus : targetAsset.status,
              next_maintenance_date: maintNextDueDate || targetAsset.next_maintenance_date,
            })
            .eq('id', targetAsset.id);
          if (targetAsset.status === 'under_maintenance') {
            const { data: movNum } = await supabase.rpc('generate_asset_movement_number');
            await supabase.from('asset_movements').insert({
              movement_number: String(movNum || `AMV-${Date.now()}`),
              asset_id: targetAsset.id,
              movement_type: 'maintenance_return',
              from_department_id: targetAsset.department_id,
              to_department_id: targetAsset.department_id,
              from_custodian: maintTech.trim() || 'Maintenance',
              to_custodian: targetAsset.custodian_name,
              from_location: 'Maintenance Workshop',
              to_location: targetAsset.current_location,
              condition_at_transfer: targetAsset.condition,
              notes: `Maintenance ${maintNum} completed: ${maintResult.trim()}`,
              performed_by: userProfile.id,
            });
          }
        }
      }

      await recordAuditLog(supabase, userProfile, {
        action: editingMaint ? 'UPDATE_MAINTENANCE' : 'CREATE_MAINTENANCE',
        documentType: 'asset_maintenance',
        documentId: maintId,
        documentNumber: maintNum,
        newValues: payload,
        details: `${editingMaint ? 'Updated' : 'Created'} maintenance ${maintNum}`,
      });

      onNotify('success', isAr ? `تم حفظ سجل الصيانة ${maintNum}` : `Maintenance ${maintNum} saved`);
      setMaintModalDirty(false);
      setMaintModalOpen(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Save maintenance failed');
    } finally {
      setMaintSaving(false);
    }
  };

  const detailAssetMovements = useMemo(
    () => (detailAsset ? assetMovements.filter((m) => m.asset_id === detailAsset.id) : []),
    [detailAsset, assetMovements]
  );

  const detailAssetMaint = useMemo(
    () => (detailAsset ? assetMaintenances.filter((m) => m.asset_id === detailAsset.id) : []),
    [detailAsset, assetMaintenances]
  );

  const assetColumns: DataTableColumn<Asset>[] = [
    {
      key: 'asset_code',
      header: isAr ? 'كود الأصل' : 'Asset Code',
      sortable: true,
      sortValue: (a) => a.asset_code,
      exportValue: (a) => a.asset_code,
      render: (a) => <span className="font-mono-tabular font-bold text-[#0F3D5E]">{a.asset_code}</span>,
    },
    {
      key: 'name',
      header: isAr ? 'الجهاز / الأصل' : 'Asset Name',
      sortable: true,
      sortValue: (a) => (isAr ? a.name_ar : a.name_en),
      exportValue: (a) => (isAr ? a.name_ar : a.name_en),
      render: (a) => (
        <div>
          <p className="font-semibold text-slate-900">{isAr ? a.name_ar : a.name_en}</p>
          {(a.manufacturer || a.model) && (
            <p className="text-xs text-slate-500">
              {a.manufacturer} {a.model}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'serial',
      header: isAr ? 'الرقم التسلسلي' : 'Serial #',
      sortable: true,
      sortValue: (a) => a.serial_number || '',
      exportValue: (a) => a.serial_number || '-',
      render: (a) => <span className="font-mono-tabular text-xs text-slate-600">{a.serial_number || '-'}</span>,
    },
    {
      key: 'custody',
      header: isAr ? 'القسم / العهدة' : 'Dept / Custodian',
      sortable: true,
      sortValue: (a) => (a.departments ? (isAr ? a.departments.name_ar : a.departments.name_en) : ''),
      exportValue: (a) =>
        `${a.departments ? (isAr ? a.departments.name_ar : a.departments.name_en) : isAr ? 'المخزن المركزي' : 'Central Store'} (${a.custodian_name || '-'})`,
      render: (a) => (
        <div className="text-xs">
          <p className="font-semibold text-slate-900">
            {a.departments
              ? isAr
                ? a.departments.name_ar
                : a.departments.name_en
              : isAr
              ? 'المخزن المركزي'
              : 'Central Store'}
          </p>
          <p className="text-slate-500">{a.custodian_name || a.current_location || '-'}</p>
        </div>
      ),
    },
    {
      key: 'condition',
      header: isAr ? 'الحالة الفنية' : 'Condition',
      sortable: true,
      sortValue: (a) => a.condition,
      exportValue: (a) => ASSET_CONDITION_LABELS[a.condition][lang],
      render: (a) => <span className="text-xs text-slate-700">{ASSET_CONDITION_LABELS[a.condition][lang]}</span>,
    },
    {
      key: 'status',
      header: isAr ? 'حالة التشغيل' : 'Status',
      sortable: true,
      sortValue: (a) => a.status,
      exportValue: (a) => ASSET_STATUS_LABELS[a.status][lang],
      render: (a) => <StatusBadge domain="asset" status={a.status} lang={lang} />,
    },
    {
      key: 'actions',
      header: t.actions,
      align: 'end',
      render: (a) => (
        <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => setLabelModalAsset(a)}
            title={isAr ? 'ملصق الباركود' : 'Barcode Label'}
            aria-label={`Barcode ${a.asset_code}`}
            className="p-2 rounded-lg text-slate-600 hover:bg-slate-100"
          >
            <Barcode className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setDetailAsset(a);
              setCustodyMode(null);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5 text-[#1E56A0]" />
            <span>{isAr ? 'العهدة والسجل' : 'Custody & Log'}</span>
          </button>
        </div>
      ),
    },
  ];

  const maintColumns: DataTableColumn<AssetMaintenance>[] = [
    {
      key: 'maintenance_number',
      header: isAr ? 'رقم الصيانة' : 'Maint #',
      sortable: true,
      sortValue: (m) => m.maintenance_number,
      exportValue: (m) => m.maintenance_number,
      render: (m) => (
        <span className="font-mono-tabular font-bold text-[#0F3D5E]">{m.maintenance_number}</span>
      ),
    },
    {
      key: 'asset',
      header: isAr ? 'الجهاز' : 'Asset',
      sortable: true,
      sortValue: (m) => m.assets?.asset_code || m.asset_id,
      exportValue: (m) =>
        `${m.assets?.asset_code || m.asset_id} - ${m.assets ? (isAr ? m.assets.name_ar : m.assets.name_en) : ''}`,
      render: (m) => (
        <div className="text-xs">
          <p className="font-mono-tabular font-semibold text-slate-900">
            {m.assets?.asset_code || m.asset_id}
          </p>
          <p className="text-slate-600">
            {m.assets ? (isAr ? m.assets.name_ar : m.assets.name_en) : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'type',
      header: isAr ? 'النوع' : 'Type',
      sortable: true,
      sortValue: (m) => m.maintenance_type,
      exportValue: (m) => MAINTENANCE_TYPE_LABELS[m.maintenance_type][lang],
      render: (m) => (
        <span className="text-xs text-slate-700">{MAINTENANCE_TYPE_LABELS[m.maintenance_type][lang]}</span>
      ),
    },
    {
      key: 'request_date',
      header: isAr ? 'تاريخ الطلب' : 'Date',
      sortable: true,
      sortValue: (m) => m.request_date,
      exportValue: (m) => m.request_date,
      render: (m) => <span className="font-mono-tabular text-xs text-slate-600">{m.request_date}</span>,
    },
    {
      key: 'technician',
      header: isAr ? 'المسؤول' : 'Technician',
      exportValue: (m) => m.assigned_technician || '-',
      render: (m) => <span className="text-xs text-slate-800">{m.assigned_technician || '-'}</span>,
    },
    {
      key: 'next_due',
      header: isAr ? 'الصيانة القادمة' : 'Next Due',
      sortable: true,
      sortValue: (m) => m.next_due_date || '',
      exportValue: (m) => m.next_due_date || '-',
      render: (m) => (
        <span className="font-mono-tabular text-xs text-slate-600">{m.next_due_date || '-'}</span>
      ),
    },
    {
      key: 'status',
      header: t.status,
      sortable: true,
      sortValue: (m) => m.status,
      exportValue: (m) => MAINTENANCE_STATUS_LABELS[m.status][lang],
      render: (m) => <StatusBadge domain="maintenance" status={m.status} lang={lang} />,
    },
    ...(canManageMaint
      ? [
          {
            key: 'actions',
            header: t.actions,
            align: 'end' as const,
            render: (m: AssetMaintenance) => (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openEditMaint(m);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800"
              >
                <Pencil className="w-3.5 h-3.5 text-[#1E56A0]" />
                <span>{isAr ? 'إدارة' : 'Manage'}</span>
              </button>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 no-print">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-medium text-slate-500">
            {isAr ? 'إجمالي الأجهزة والأصول' : 'Total Assets'}
          </span>
          <p className="text-2xl font-bold text-slate-900 font-mono-tabular mt-1">{assets.length}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-medium text-slate-500">{isAr ? 'بالمخزن' : 'In Stock'}</span>
          <p className="text-2xl font-bold text-[#0F3D5E] font-mono-tabular mt-1">
            {assets.filter((a) => a.status === 'in_stock').length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-medium text-slate-500">
            {isAr ? 'بعهدة الأقسام' : 'Assigned / In Use'}
          </span>
          <p className="text-2xl font-bold text-teal-700 font-mono-tabular mt-1">
            {assets.filter((a) => a.status === 'assigned' || a.status === 'in_use').length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-medium text-slate-500">
            {isAr ? 'تحت الصيانة' : 'Under Maintenance'}
          </span>
          <p className="text-2xl font-bold text-amber-700 font-mono-tabular mt-1">
            {assets.filter((a) => a.status === 'under_maintenance').length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-medium text-slate-500">{isAr ? 'مستحق للصيانة' : 'Maint. Due'}</span>
          <p className="text-2xl font-bold text-red-600 font-mono-tabular mt-1">{dueAlerts.length}</p>
        </div>
      </div>

      {/* Maintenance Due Alert Banner */}
      {dueAlerts.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 no-print">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span className="font-medium">
              {isAr
                ? `يوجد ${dueAlerts.length} جهاز/أصل مستحق للصيانة الدورية أو متأخر عن موعدها.`
                : `${dueAlerts.length} asset(s) have preventive maintenance due soon or overdue.`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setTab('maintenance')}
            className="font-bold text-[#0F3D5E] hover:underline"
          >
            {isAr ? 'عرض سجل الصيانة' : 'View Maintenance'}
          </button>
        </div>
      )}

      {/* Sub-Tab Switch Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
          <button
            type="button"
            onClick={() => setTab('assets')}
            className={`inline-flex items-center gap-2 px-4 py-2 min-h-[38px] rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              tab === 'assets' ? 'bg-[#0F3D5E] text-white' : 'text-slate-700 hover:bg-white'
            }`}
          >
            <Stethoscope className="w-4 h-4" />
            <span>{isAr ? `سجل الأجهزة والعهد (${assets.length})` : `Assets & Custody (${assets.length})`}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('maintenance')}
            className={`inline-flex items-center gap-2 px-4 py-2 min-h-[38px] rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              tab === 'maintenance' ? 'bg-[#0F3D5E] text-white' : 'text-slate-700 hover:bg-white'
            }`}
          >
            <Wrench className="w-4 h-4" />
            <span>{isAr ? `الصيانة (${assetMaintenances.length})` : `Maintenance (${assetMaintenances.length})`}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setScannerOpen(true)}
          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-[#0F3D5E] hover:bg-slate-50"
        >
          <ScanLine className="w-4 h-4" />
          <span>{isAr ? 'بحث بالباركود' : 'Scan Barcode'}</span>
        </button>
      </div>

      {/* Assets DataTable */}
      {tab === 'assets' && (
        <DataTable
          tableId="equipment_assets"
          lang={lang}
          rows={filteredAssets}
          columns={assetColumns}
          getRowId={(a) => a.id}
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder={
            isAr ? 'بحث بالكود أو السيريال أو أمين العهدة...' : 'Search code, serial, custodian...'
          }
          defaultSortKey="asset_code"
          defaultSortDir="asc"
          exportFileName="aast_equipment_assets"
          exportSheetName="EquipmentAssets"
          onRowClick={(a) => {
            setDetailAsset(a);
            setCustodyMode(null);
          }}
          emptyTitle={isAr ? 'لا توجد أجهزة أو أصول مسجلة' : 'No assets registered yet'}
          emptyDescription={
            isAr
              ? 'سجّل الأجهزة الطبية والأصول الثابتة لتتبع العهد بين الأقسام وجدولة الصيانة الدورية.'
              : 'Register medical devices and equipment to track department custody and preventive maintenance.'
          }
          emptyActionLabel={canManageAssets ? (isAr ? 'تسجيل جهاز / أصل جديد' : 'Register Asset') : undefined}
          onEmptyAction={canManageAssets ? openCreateAsset : undefined}
          filterSlot={
            <>
              <select
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                className="px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700"
                aria-label={isAr ? 'تصفية بالقسم' : 'Filter by department'}
              >
                <option value="all">{isAr ? 'كل الأقسام' : 'All Departments'}</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {isAr ? d.name_ar : d.name_en}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | AssetStatus)}
                className="px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700"
                aria-label={t.status}
              >
                <option value="all">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
                {(Object.keys(ASSET_STATUS_LABELS) as AssetStatus[]).map((st) => (
                  <option key={st} value={st}>
                    {ASSET_STATUS_LABELS[st][lang]}
                  </option>
                ))}
              </select>
            </>
          }
          toolbarExtraSlot={
            canManageAssets ? (
              <button
                type="button"
                onClick={openCreateAsset}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46] whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'تسجيل جهاز / أصل جديد' : 'Register Asset'}</span>
              </button>
            ) : undefined
          }
        />
      )}

      {/* Maintenance DataTable */}
      {tab === 'maintenance' && (
        <DataTable
          tableId="asset_maintenance"
          lang={lang}
          rows={filteredMaint}
          columns={maintColumns}
          getRowId={(m) => m.id}
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder={
            isAr ? 'بحث برقم الصيانة أو الجهاز أو الفني...' : 'Search maint #, asset, technician...'
          }
          defaultSortKey="request_date"
          defaultSortDir="desc"
          exportFileName="aast_asset_maintenance"
          exportSheetName="Maintenance"
          onRowClick={canManageMaint ? openEditMaint : undefined}
          emptyTitle={isAr ? 'لا توجد سجلات صيانة مسجلة' : 'No maintenance records'}
          emptyDescription={
            isAr
              ? 'افتح طلب صيانة وقائية أو تصحيحية لتوثيق الأعطال وقطع الغيار وتاريخ الصيانة القادمة.'
              : 'Create preventive or corrective maintenance tickets to track parts and schedules.'
          }
          emptyActionLabel={canManageMaint ? (isAr ? 'طلب صيانة جديد' : 'New Maintenance Request') : undefined}
          onEmptyAction={canManageMaint ? () => openCreateMaint() : undefined}
          filterSlot={
            <select
              value={maintFilterStatus}
              onChange={(e) => setMaintFilterStatus(e.target.value as 'all' | MaintenanceStatus)}
              className="px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700"
              aria-label={t.status}
            >
              <option value="all">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
              {(Object.keys(MAINTENANCE_STATUS_LABELS) as MaintenanceStatus[]).map((st) => (
                <option key={st} value={st}>
                  {MAINTENANCE_STATUS_LABELS[st][lang]}
                </option>
              ))}
            </select>
          }
          toolbarExtraSlot={
            canManageMaint ? (
              <button
                type="button"
                onClick={() => openCreateMaint()}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46] whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'طلب صيانة جديد' : 'New Maintenance Request'}</span>
              </button>
            ) : undefined
          }
        />
      )}

      {/* Register / Edit Asset Modal */}
      {assetModalOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-3xl w-full flex flex-col max-h-[92vh] overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingAsset
                  ? isAr
                    ? 'تعديل بيانات الجهاز/الأصل'
                    : 'Edit Asset'
                  : isAr
                  ? 'تسجيل جهاز أو أصل جديد'
                  : 'Register New Asset'}
              </h3>
              <button
                type="button"
                onClick={() =>
                  assetModalDirty && !assetSaving
                    ? setDiscardAssetOpen(true)
                    : setAssetModalOpen(false)
                }
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label={t.close}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveAsset} className="p-6 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'كود الأصل (تلقائي إذا فُرغ)' : 'Asset Code (Auto if blank)'}
                  </label>
                  <input
                    type="text"
                    value={assetCode}
                    onChange={(e) => {
                      setAssetCode(e.target.value);
                      setAssetModalDirty(true);
                    }}
                    placeholder="AST-2026-..."
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الباركود' : 'Barcode'}
                  </label>
                  <input
                    type="text"
                    value={assetBarcode}
                    onChange={(e) => {
                      setAssetBarcode(e.target.value);
                      setAssetModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الفئة' : 'Category'}
                  </label>
                  <input
                    type="text"
                    value={assetCategory}
                    onChange={(e) => {
                      setAssetCategory(e.target.value);
                      setAssetModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الاسم بالعربية *' : 'Arabic Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={assetNameAr}
                    onChange={(e) => {
                      setAssetNameAr(e.target.value);
                      setAssetModalDirty(true);
                    }}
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
                    value={assetNameEn}
                    onChange={(e) => {
                      setAssetNameEn(e.target.value);
                      setAssetModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الشركة المصنعة' : 'Manufacturer'}
                  </label>
                  <input
                    type="text"
                    value={assetManufacturer}
                    onChange={(e) => {
                      setAssetManufacturer(e.target.value);
                      setAssetModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الموديل' : 'Model'}
                  </label>
                  <input
                    type="text"
                    value={assetModel}
                    onChange={(e) => {
                      setAssetModel(e.target.value);
                      setAssetModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الرقم التسلسلي' : 'Serial Number'}
                  </label>
                  <input
                    type="text"
                    value={assetSerial}
                    onChange={(e) => {
                      setAssetSerial(e.target.value);
                      setAssetModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'مرجع الاستلام' : 'Receiving Ref'}
                  </label>
                  <input
                    type="text"
                    value={assetReceivingRef}
                    onChange={(e) => {
                      setAssetReceivingRef(e.target.value);
                      setAssetModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'تاريخ الاستلام' : 'Receiving Date'}
                  </label>
                  <input
                    type="date"
                    value={assetReceivingDate}
                    onChange={(e) => {
                      setAssetReceivingDate(e.target.value);
                      setAssetModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'نهاية الضمان' : 'Warranty Expiry'}
                  </label>
                  <input
                    type="date"
                    value={assetWarranty}
                    onChange={(e) => {
                      setAssetWarranty(e.target.value);
                      setAssetModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'موعد الصيانة القادم' : 'Next Maintenance'}
                  </label>
                  <input
                    type="date"
                    value={assetNextMaint}
                    onChange={(e) => {
                      setAssetNextMaint(e.target.value);
                      setAssetModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الموقع الحالي' : 'Current Location'}
                  </label>
                  <input
                    type="text"
                    value={assetLocation}
                    onChange={(e) => {
                      setAssetLocation(e.target.value);
                      setAssetModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الحالة الفنية' : 'Condition'}
                  </label>
                  <select
                    value={assetCondition}
                    onChange={(e) => {
                      setAssetCondition(e.target.value as AssetCondition);
                      setAssetModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    {(Object.keys(ASSET_CONDITION_LABELS) as AssetCondition[]).map((c) => (
                      <option key={c} value={c}>
                        {ASSET_CONDITION_LABELS[c][lang]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                  <FileUp className="w-4 h-4 text-[#1E56A0]" />
                  <span>
                    {assetUploading
                      ? isAr
                        ? 'جاري الرفع...'
                        : 'Uploading...'
                      : isAr
                      ? 'إرفاق كتالوج / شهادة ضمان'
                      : 'Attach Manual / Warranty'}
                  </span>
                  <input
                    type="file"
                    onChange={handleAssetUpload}
                    disabled={assetUploading}
                    className="hidden"
                  />
                </label>
                {assetAttachments.map((att, idx) => (
                  <div key={idx} className="text-xs text-slate-700 flex items-center gap-1.5">
                    <Paperclip className="w-3.5 h-3.5 text-[#1E56A0]" />
                    <span>{att.name}</span>
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isAr ? 'ملاحظات' : 'Notes'}
                </label>
                <textarea
                  rows={2}
                  value={assetNotes}
                  onChange={(e) => {
                    setAssetNotes(e.target.value);
                    setAssetModalDirty(true);
                  }}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() =>
                    assetModalDirty && !assetSaving
                      ? setDiscardAssetOpen(true)
                      : setAssetModalOpen(false)
                  }
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg border border-slate-300 text-slate-700"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={assetSaving}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg bg-[#0F3D5E] text-white hover:bg-[#0B2D46] disabled:opacity-60"
                >
                  {assetSaving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : isAr ? 'حفظ الجهاز' : 'Save Asset'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Asset Detail, Custody Actions & Immutable Timeline Modal */}
      {detailAsset && (
        <DocumentDetailModal
          open={Boolean(detailAsset)}
          lang={lang}
          supabase={supabase}
          title={isAr ? detailAsset.name_ar : detailAsset.name_en}
          documentNumber={detailAsset.asset_code}
          statusDomain="asset"
          status={detailAsset.status}
          metadata={[
            { label: isAr ? 'الرقم التسلسلي' : 'Serial #', value: detailAsset.serial_number || '-', mono: true },
            {
              label: isAr ? 'القسم الحالي' : 'Department',
              value: detailAsset.departments
                ? isAr
                  ? detailAsset.departments.name_ar
                  : detailAsset.departments.name_en
                : isAr
                ? 'المخزن المركزي'
                : 'Central Store',
            },
            { label: isAr ? 'المستلم / العهدة' : 'Custodian', value: detailAsset.custodian_name || '-' },
            {
              label: isAr ? 'الحالة الفنية' : 'Condition',
              value: ASSET_CONDITION_LABELS[detailAsset.condition][lang],
            },
            { label: isAr ? 'الشركة المصنعة' : 'Manufacturer', value: detailAsset.manufacturer || '-' },
            { label: isAr ? 'الموديل' : 'Model', value: detailAsset.model || '-' },
            { label: isAr ? 'نهاية الضمان' : 'Warranty', value: detailAsset.warranty_expiry || '-', mono: true },
            {
              label: isAr ? 'الصيانة القادمة' : 'Next Maintenance',
              value: detailAsset.next_maintenance_date || '-',
              mono: true,
            },
          ]}
          notes={detailAsset.notes}
          attachments={detailAsset.attachments}
          onClose={() => {
            setDetailAsset(null);
            setCustodyMode(null);
          }}
          footerActions={
            <>
              <button
                type="button"
                onClick={() => setLabelModalAsset(detailAsset)}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Barcode className="w-4 h-4" />
                <span>{isAr ? 'ملصق الباركود' : 'Barcode Label'}</span>
              </button>
              {canManageAssets && (
                <button
                  type="button"
                  onClick={() => {
                    const target = detailAsset;
                    setDetailAsset(null);
                    openEditAsset(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{isAr ? 'تعديل البيانات' : 'Edit Asset'}</span>
                </button>
              )}
              {canManageMaint && (
                <button
                  type="button"
                  onClick={() => {
                    const id = detailAsset.id;
                    setDetailAsset(null);
                    setTab('maintenance');
                    openCreateMaint(id);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-amber-200 bg-amber-50 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  <span>{isAr ? 'فتح صيانة' : 'Schedule Maintenance'}</span>
                </button>
              )}
            </>
          }
        >
          {/* Custody Action Buttons */}
          {canManageAssets && !custodyMode && (
            <div className="flex flex-wrap gap-2 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              {detailAsset.status === 'in_stock' && (
                <button
                  type="button"
                  onClick={() => openCustodyAction(detailAsset, 'assign')}
                  className="px-3.5 py-2 min-h-[38px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46]"
                >
                  {isAr ? 'تسليم عهدة لقسم / موظف' : 'Assign Custody'}
                </button>
              )}
              {(detailAsset.status === 'assigned' || detailAsset.status === 'in_use') && (
                <>
                  <button
                    type="button"
                    onClick={() => openCustodyAction(detailAsset, 'transfer')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46]"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span>{isAr ? 'نقل عهدة لقسم آخر' : 'Transfer Dept'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openCustodyAction(detailAsset, 'custodian_change')}
                    className="px-3.5 py-2 min-h-[38px] rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100"
                  >
                    {isAr ? 'تغيير أمين العهدة' : 'Change Custodian'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openCustodyAction(detailAsset, 'return_to_stock')}
                    className="px-3.5 py-2 min-h-[38px] rounded-lg border border-teal-200 bg-teal-50 text-xs font-semibold text-teal-800 hover:bg-teal-100"
                  >
                    {isAr ? 'إرجاع العهدة للمخزن' : 'Return to Stock'}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => openCustodyAction(detailAsset, 'retire')}
                className="px-3.5 py-2 min-h-[38px] rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                {isAr ? 'تكهين / إخراج من الخدمة' : 'Retire / Out of Service'}
              </button>
              <button
                type="button"
                onClick={() => openCustodyAction(detailAsset, 'dispose')}
                className="px-3.5 py-2 min-h-[38px] rounded-lg border border-red-200 bg-red-50 text-xs font-semibold text-red-700 hover:bg-red-100"
              >
                {isAr ? 'استبعاد نهائي' : 'Dispose Asset'}
              </button>
            </div>
          )}

          {/* Custody Action Form */}
          {custodyMode && (
            <form
              onSubmit={handleCustodySubmit}
              className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
            >
              <p className="text-xs font-bold text-[#0F3D5E]">
                {custodyMode === 'assign'
                  ? isAr
                    ? 'نموذج تسليم عهدة جديدة'
                    : 'Assign Asset Custody'
                  : custodyMode === 'transfer'
                  ? isAr
                    ? 'نموذج نقل عهدة لقسم آخر'
                    : 'Transfer Asset Custody'
                  : custodyMode === 'custodian_change'
                  ? isAr
                    ? 'تغيير المستلم / أمين العهدة'
                    : 'Change Custodian'
                  : custodyMode === 'return_to_stock'
                  ? isAr
                    ? 'إرجاع الأصل للمخزن'
                    : 'Return Asset to Stock'
                  : custodyMode === 'dispose'
                  ? isAr
                    ? 'استبعاد الأصل نهائيًا'
                    : 'Dispose Asset'
                  : isAr
                  ? 'تحديث حالة / تكهين الأصل'
                  : 'Retire / Update Asset Status'}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {custodyMode !== 'return_to_stock' && (
                  <>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {isAr ? 'القسم المستلم' : 'Department'}
                      </label>
                      <select
                        value={custodyDeptId}
                        onChange={(e) => setCustodyDeptId(e.target.value)}
                        className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                      >
                        <option value="">{isAr ? '-- اختر القسم --' : '-- Select Dept --'}</option>
                        {activeDepts.map((d) => (
                          <option key={d.id} value={d.id}>
                            {isAr ? d.name_ar : d.name_en}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {isAr ? 'أمين العهدة (الاسم)' : 'Custodian Name'}
                      </label>
                      <input
                        type="text"
                        value={custodyName}
                        onChange={(e) => setCustodyName(e.target.value)}
                        className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {isAr ? 'ربط بحساب مستخدم (اختياري)' : 'Link User Account'}
                      </label>
                      <select
                        value={custodyUserId}
                        onChange={(e) => {
                          const uid = e.target.value;
                          setCustodyUserId(uid);
                          const u = users.find((x) => x.id === uid);
                          if (u && !custodyName.trim()) {
                            setCustodyName(u.full_name_ar || u.full_name_en || u.email);
                          }
                        }}
                        className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                      >
                        <option value="">--</option>
                        {users
                          .filter((u) => u.is_active)
                          .map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.full_name_ar || u.full_name_en || u.email}
                            </option>
                          ))}
                      </select>
                    </div>
                  </>
                )}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {isAr ? 'الموقع' : 'Location'}
                  </label>
                  <input
                    type="text"
                    value={custodyLocation}
                    onChange={(e) => setCustodyLocation(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {isAr ? 'الحالة الفنية' : 'Condition'}
                  </label>
                  <select
                    value={custodyCondition}
                    onChange={(e) => setCustodyCondition(e.target.value as AssetCondition)}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                  >
                    {(Object.keys(ASSET_CONDITION_LABELS) as AssetCondition[]).map((c) => (
                      <option key={c} value={c}>
                        {ASSET_CONDITION_LABELS[c][lang]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {isAr ? 'الحالة الجديدة' : 'Next Status'}
                  </label>
                  <select
                    value={custodyNextStatus}
                    onChange={(e) => setCustodyNextStatus(e.target.value as AssetStatus)}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                  >
                    {(Object.keys(ASSET_STATUS_LABELS) as AssetStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {ASSET_STATUS_LABELS[st][lang]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <input
                type="text"
                placeholder={isAr ? 'ملاحظات الحركة / التسليم...' : 'Movement notes...'}
                value={custodyNotes}
                onChange={(e) => setCustodyNotes(e.target.value)}
                className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
              />

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCustodyMode(null)}
                  className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={custodyBusy}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0D9488] text-white hover:bg-[#0F766E]"
                >
                  {isAr ? 'حفظ وطباعة نموذج العهدة' : 'Confirm & Print Form'}
                </button>
              </div>
            </form>
          )}

          {/* Immutable Movement Timeline */}
          <div className="space-y-2">
            <h4 className="text-xs font-bold text-slate-800">
              {isAr
                ? `سجل حركات وتنقلات العهدة (${detailAssetMovements.length})`
                : `Custody Movement History (${detailAssetMovements.length})`}
            </h4>
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2 text-start font-bold">{isAr ? 'الرقم' : 'Mov #'}</th>
                    <th className="px-3 py-2 text-start font-bold">{isAr ? 'التاريخ' : 'Date'}</th>
                    <th className="px-3 py-2 text-start font-bold">{isAr ? 'النوع' : 'Type'}</th>
                    <th className="px-3 py-2 text-start font-bold">{isAr ? 'من ← إلى' : 'From → To'}</th>
                    <th className="px-3 py-2 text-end font-bold">{isAr ? 'نموذج' : 'Form'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {detailAssetMovements.map((mov) => (
                    <tr key={mov.id}>
                      <td className="px-3 py-2 font-mono-tabular font-semibold text-slate-900">
                        {mov.movement_number}
                      </td>
                      <td className="px-3 py-2 font-mono-tabular text-slate-600">
                        {mov.created_at.slice(0, 10)}
                      </td>
                      <td className="px-3 py-2 text-slate-700">{mov.movement_type}</td>
                      <td className="px-3 py-2 text-slate-700">
                        {mov.from_custodian || mov.from_location || '-'} →{' '}
                        <strong className="text-slate-900">{mov.to_custodian || mov.to_location || '-'}</strong>
                      </td>
                      <td className="px-3 py-2 text-end">
                        {canPrintOfficialDocument({
                          role: userProfile.role,
                          docType: 'asset_movement',
                          status: 'posted',
                        }).allowed && (
                          <button
                            type="button"
                            onClick={() => setPrintCustodyMovement({ ...mov, assets: detailAsset })}
                            className="inline-flex items-center gap-1 text-[#0F3D5E] font-semibold hover:underline"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>{isAr ? 'طباعة / PDF' : 'Print / PDF'}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {detailAssetMaint.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-800">
                {isAr ? 'سجل الصيانة لهذا الجهاز' : 'Asset Maintenance History'}
              </h4>
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl text-xs">
                {detailAssetMaint.map((m) => (
                  <div key={m.id} className="p-3 flex items-center justify-between gap-2">
                    <span className="truncate">
                      <strong className="font-mono-tabular text-[#0F3D5E]">{m.maintenance_number}</strong> ·{' '}
                      {MAINTENANCE_TYPE_LABELS[m.maintenance_type][lang]} · {m.problem_description}
                    </span>
                    <StatusBadge domain="maintenance" status={m.status} lang={lang} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </DocumentDetailModal>
      )}

      {/* Official Printable Handover / Return Custody Form Modal */}
      {printCustodyMovement && (
        <UnifiedOfficialDocumentModal
          supabase={supabase}
          userProfile={userProfile}
          hospitalLogoDataUrl={hospitalLogoDataUrl}
          onNotify={onNotify}
          onClose={() => setPrintCustodyMovement(null)}
          document={{ kind: 'asset_movement', data: printCustodyMovement }}
        />
      )}

      {/* Maintenance Create / Update Modal */}
      {maintModalOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-3xl w-full flex flex-col max-h-[92vh] overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingMaint
                  ? `${isAr ? 'إدارة سجل الصيانة' : 'Manage Maintenance'} · ${editingMaint.maintenance_number}`
                  : isAr
                  ? 'طلب / سجل صيانة جديد'
                  : 'New Maintenance Record'}
              </h3>
              <button
                type="button"
                onClick={() =>
                  maintModalDirty && !maintSaving
                    ? setDiscardMaintOpen(true)
                    : setMaintModalOpen(false)
                }
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label={t.close}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMaintenance} className="p-6 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الجهاز *' : 'Asset *'}
                  </label>
                  <select
                    required
                    value={maintAssetId}
                    onChange={(e) => {
                      setMaintAssetId(e.target.value);
                      setMaintModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">{isAr ? '-- اختر الجهاز --' : '-- Select Asset --'}</option>
                    {assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.asset_code} · {isAr ? a.name_ar : a.name_en}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'نوع الصيانة *' : 'Type *'}
                  </label>
                  <select
                    value={maintType}
                    onChange={(e) => {
                      setMaintType(e.target.value as MaintenanceType);
                      setMaintModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    {(Object.keys(MAINTENANCE_TYPE_LABELS) as MaintenanceType[]).map((typ) => (
                      <option key={typ} value={typ}>
                        {MAINTENANCE_TYPE_LABELS[typ][lang]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'حالة الصيانة' : 'Status'}
                  </label>
                  <select
                    value={maintStatus}
                    onChange={(e) => {
                      setMaintStatus(e.target.value as MaintenanceStatus);
                      setMaintModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    {(Object.keys(MAINTENANCE_STATUS_LABELS) as MaintenanceStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {MAINTENANCE_STATUS_LABELS[st][lang]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isAr ? 'وصف العطل / نطاق الصيانة *' : 'Problem / Maintenance Scope *'}
                </label>
                <textarea
                  rows={2}
                  required
                  value={maintProblem}
                  onChange={(e) => {
                    setMaintProblem(e.target.value);
                    setMaintModalDirty(true);
                  }}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'تاريخ الطلب' : 'Request Date'}
                  </label>
                  <input
                    type="date"
                    value={maintDate}
                    onChange={(e) => {
                      setMaintDate(e.target.value);
                      setMaintModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'تاريخ البدء' : 'Start Date'}
                  </label>
                  <input
                    type="date"
                    value={maintStartDate}
                    onChange={(e) => {
                      setMaintStartDate(e.target.value);
                      setMaintModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'تاريخ الانتهاء' : 'Completion Date'}
                  </label>
                  <input
                    type="date"
                    value={maintCompletionDate}
                    onChange={(e) => {
                      setMaintCompletionDate(e.target.value);
                      setMaintModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الصيانة القادمة' : 'Next Due Date'}
                  </label>
                  <input
                    type="date"
                    value={maintNextDueDate}
                    onChange={(e) => {
                      setMaintNextDueDate(e.target.value);
                      setMaintModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'الفني / الجهة المنفذة' : 'Technician / Vendor'}
                  </label>
                  <input
                    type="text"
                    value={maintTech}
                    onChange={(e) => {
                      setMaintTech(e.target.value);
                      setMaintModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isAr ? 'نتيجة الصيانة' : 'Maintenance Result'}
                  </label>
                  <input
                    type="text"
                    value={maintResult}
                    onChange={(e) => {
                      setMaintResult(e.target.value);
                      setMaintModalDirty(true);
                    }}
                    className="w-full px-3 py-2 min-h-[40px] text-sm rounded-lg border border-slate-300"
                  />
                </div>
              </div>

              {/* Spare Parts Used */}
              <div className="border border-slate-200 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">
                    {isAr ? 'قطع الغيار المستخدمة' : 'Spare Parts Used'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setMaintModalDirty(true);
                      setMaintParts((prev) => [...prev, { item_name: '', part_number: '', quantity: 1 }]);
                    }}
                    className="text-xs font-semibold text-[#0F3D5E] hover:underline"
                  >
                    + {isAr ? 'إضافة قطعة' : 'Add Part'}
                  </button>
                </div>
                {maintParts.map((part, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      placeholder={isAr ? 'اسم قطعة الغيار' : 'Part Name'}
                      value={part.item_name}
                      onChange={(e) => {
                        setMaintModalDirty(true);
                        setMaintParts((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, item_name: e.target.value } : r))
                        );
                      }}
                      className="col-span-5 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
                    />
                    <input
                      type="text"
                      placeholder={isAr ? 'رقم القطعة' : 'Part #'}
                      value={part.part_number}
                      onChange={(e) => {
                        setMaintModalDirty(true);
                        setMaintParts((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, part_number: e.target.value } : r))
                        );
                      }}
                      className="col-span-4 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 font-mono-tabular"
                    />
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={part.quantity}
                      onChange={(e) => {
                        setMaintModalDirty(true);
                        setMaintParts((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, quantity: Number(e.target.value) || 1 } : r
                          )
                        );
                      }}
                      className="col-span-2 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 font-mono-tabular"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setMaintModalDirty(true);
                        setMaintParts((prev) => prev.filter((_, i) => i !== idx));
                      }}
                      className="col-span-1 p-1.5 text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="space-y-1.5">
                <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                  <FileUp className="w-4 h-4 text-[#1E56A0]" />
                  <span>
                    {maintUploading
                      ? isAr
                        ? 'جاري الرفع...'
                        : 'Uploading...'
                      : isAr
                      ? 'إرفاق تقرير الصيانة'
                      : 'Attach Maintenance Report'}
                  </span>
                  <input
                    type="file"
                    onChange={handleMaintUpload}
                    disabled={maintUploading}
                    className="hidden"
                  />
                </label>
                {maintAttachments.map((att, idx) => (
                  <div key={idx} className="text-xs text-slate-700 flex items-center gap-1.5">
                    <Paperclip className="w-3.5 h-3.5 text-[#1E56A0]" />
                    <span>{att.name}</span>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() =>
                    maintModalDirty && !maintSaving
                      ? setDiscardMaintOpen(true)
                      : setMaintModalOpen(false)
                  }
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg border border-slate-300 text-slate-700"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={maintSaving}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold rounded-lg bg-[#0F3D5E] text-white hover:bg-[#0B2D46] disabled:opacity-60"
                >
                  {maintSaving
                    ? isAr
                      ? 'جاري الحفظ...'
                      : 'Saving...'
                    : isAr
                    ? 'حفظ الصيانة'
                    : 'Save Maintenance'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Discard Asset Modal Guard */}
      <ConfirmDialog
        open={discardAssetOpen}
        lang={lang}
        variant="warning"
        title={t.unsavedTitle}
        message={t.unsavedMessage}
        cancelLabel={t.keepEditing}
        confirmLabel={t.discardChanges}
        onCancel={() => setDiscardAssetOpen(false)}
        onConfirm={() => {
          setDiscardAssetOpen(false);
          setAssetModalDirty(false);
          setAssetModalOpen(false);
        }}
      />

      {/* Discard Maintenance Modal Guard */}
      <ConfirmDialog
        open={discardMaintOpen}
        lang={lang}
        variant="warning"
        title={t.unsavedTitle}
        message={t.unsavedMessage}
        cancelLabel={t.keepEditing}
        confirmLabel={t.discardChanges}
        onCancel={() => setDiscardMaintOpen(false)}
        onConfirm={() => {
          setDiscardMaintOpen(false);
          setMaintModalDirty(false);
          setMaintModalOpen(false);
        }}
      />

      {labelModalAsset && (
        <BarcodeLabelModal
          lang={lang}
          entries={[
            {
              code: labelModalAsset.asset_code,
              barcode: labelModalAsset.barcode || labelModalAsset.asset_code,
              titleAr: labelModalAsset.name_ar,
              titleEn: labelModalAsset.name_en,
              subtitle: labelModalAsset.serial_number
                ? `SN: ${labelModalAsset.serial_number}`
                : undefined,
            },
          ]}
          onClose={() => setLabelModalAsset(null)}
        />
      )}

      {scannerOpen && (
        <BarcodeScannerModal
          lang={lang}
          onDetected={(code: string) => {
            setSearch(code);
            setScannerOpen(false);
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}
    </div>
  );
}
