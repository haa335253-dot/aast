import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebaseClient';
import { newRandomDocId } from './firestoreIds';
import type { UserProfile } from '../types/erp';

export async function recordAuditLog(
  actor: UserProfile,
  params: {
    action: string;
    documentType: string;
    documentId?: string | null;
    documentNumber?: string;
    oldValues?: Record<string, unknown> | null;
    newValues?: Record<string, unknown> | null;
    details: string;
  }
): Promise<void> {
  const id = newRandomDocId('aud');
  const path = `audit_logs/${id}`;
  try {
    await setDoc(doc(db, 'audit_logs', id), {
      id,
      user_id: actor.id,
      user_email: actor.email || '',
      user_name: actor.full_name_en || actor.full_name_ar || actor.email || '',
      action: params.action.slice(0, 120),
      document_type: params.documentType.slice(0, 80),
      document_id: params.documentId ?? null,
      document_number: (params.documentNumber ?? '').slice(0, 120),
      old_values: params.oldValues ?? null,
      new_values: params.newValues ?? null,
      details: (params.details ?? '').slice(0, 2000),
      created_at: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
