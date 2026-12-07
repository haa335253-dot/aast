import type { SupabaseClient } from '@supabase/supabase-js';
import type { ReceiptAttachment } from '../types/erp';

export type AttachmentFolder =
  | 'receipts'
  | 'issue-requests'
  | 'adjustments'
  | 'assets'
  | 'maintenance'
  | 'branding'
  | 'items'
  | 'pdf-imports';

const BUCKET_NAME = 'receipt-attachments';
const MAX_FILE_BYTES = 25 * 1024 * 1024;

export async function uploadPrivateAttachment(
  supabase: SupabaseClient,
  file: File,
  folder: AttachmentFolder
): Promise<ReceiptAttachment> {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) {
    throw new Error('Authentication required');
  }

  if (file.size > MAX_FILE_BYTES) {
    throw new Error('File exceeds 25 MB limit');
  }

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `${folder}/${userId}/${Date.now()}_${safeName}`;
  const contentType = file.type || 'application/octet-stream';

  const { error } = await supabase.storage.from(BUCKET_NAME).upload(storagePath, file, {
    contentType,
    upsert: false,
  });

  if (error) {
    console.error('[SupabaseStorageUploadError]', error);
    throw new Error(error.message || 'File upload failed');
  }

  return {
    name: file.name,
    path: storagePath,
    size: file.size,
    contentType,
    uploadedAt: new Date().toISOString(),
  };
}

export async function openPrivateAttachment(
  supabase: SupabaseClient,
  attachment: ReceiptAttachment
): Promise<void> {
  if (!attachment?.path || attachment.path.includes('..')) {
    throw new Error('Invalid attachment path');
  }

  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session?.user?.id) {
    throw new Error('Authentication required');
  }

  const { data, error } = await supabase.storage
    .from(BUCKET_NAME)
    .createSignedUrl(attachment.path, 3600);

  if (error || !data?.signedUrl) {
    console.error('[SupabaseStorageSignedUrlError]', error);
    throw new Error(error?.message || 'Unable to generate attachment link');
  }

  const anchor = document.createElement('a');
  anchor.href = data.signedUrl;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}
