import type { SupabaseClient } from '@supabase/supabase-js';
import type { UserProfile } from '../types/erp';

export async function recordAuditLog(
  supabase: SupabaseClient,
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
  await supabase.from('audit_logs').insert({
    user_id: actor.id,
    user_email: actor.email,
    user_name: actor.full_name_en || actor.full_name_ar || actor.email,
    action: params.action,
    document_type: params.documentType,
    document_id: params.documentId ?? null,
    document_number: params.documentNumber ?? '',
    old_values: params.oldValues ?? null,
    new_values: params.newValues ?? null,
    details: params.details,
  });
}
