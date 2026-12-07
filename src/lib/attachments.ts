import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db, firebaseAuth, handleFirestoreError, OperationType } from './firebaseClient';
import { newRandomDocId } from './firestoreIds';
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

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB Spark-safe Firestore document limit (max 32 chunks)
const CHUNK_RAW_BYTES = 384 * 1024; // ~512 KB base64 per chunk (< 750 KB rule max)

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const len = binary.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function uploadPrivateAttachment(
  file: File | Blob,
  folder: AttachmentFolder,
  explicitFileName?: string
): Promise<ReceiptAttachment> {
  const uid = firebaseAuth.currentUser?.uid;
  if (!uid) {
    throw new Error('Authentication required');
  }

  const fileName =
    explicitFileName || (file instanceof File ? file.name : `attachment_${Date.now()}.bin`);
  const contentType = file.type || 'application/octet-stream';

  if (file.size > MAX_FILE_BYTES) {
    throw new Error(
      `File exceeds 10 MB Firestore attachment limit (${(file.size / (1024 * 1024)).toFixed(1)} MB)`
    );
  }

  const buffer = new Uint8Array(await file.arrayBuffer());
  const chunks: string[] = [];
  if (buffer.length === 0) {
    chunks.push(bytesToBase64(new Uint8Array([0])));
  } else {
    for (let offset = 0; offset < buffer.length; offset += CHUNK_RAW_BYTES) {
      const slice = buffer.subarray(offset, Math.min(offset + CHUNK_RAW_BYTES, buffer.length));
      chunks.push(bytesToBase64(slice));
    }
  }

  if (chunks.length > 32) {
    throw new Error('File exceeds maximum allowed chunk count (32)');
  }

  const fileId = newRandomDocId('file');
  const filePath = `stored_files/${fileId}`;

  try {
    // Write parent metadata + chunks in bounded batches (<= 10 docs per batch)
    const headerBatch = writeBatch(db);
    headerBatch.set(doc(db, 'stored_files', fileId), {
      id: fileId,
      folder,
      file_name: fileName.slice(0, 240),
      content_type: contentType.slice(0, 120),
      size: file.size,
      chunk_count: chunks.length,
      uploaded_by: uid,
      created_at: serverTimestamp(),
    });

    const firstChunkBatchCount = Math.min(chunks.length, 8);
    for (let i = 0; i < firstChunkBatchCount; i++) {
      headerBatch.set(doc(db, 'stored_files', fileId, 'chunks', `chk_${String(i).padStart(4, '0')}`), {
        index: i,
        data: chunks[i],
      });
    }
    await headerBatch.commit();

    for (let i = firstChunkBatchCount; i < chunks.length; i += 8) {
      const nextBatch = writeBatch(db);
      const end = Math.min(i + 8, chunks.length);
      for (let j = i; j < end; j++) {
        nextBatch.set(doc(db, 'stored_files', fileId, 'chunks', `chk_${String(j).padStart(4, '0')}`), {
          index: j,
          data: chunks[j],
        });
      }
      await nextBatch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, filePath);
  }

  return {
    name: fileName,
    path: filePath,
    size: file.size,
    contentType,
    uploadedAt: new Date().toISOString(),
  };
}

export async function downloadPrivateAttachmentBlob(attachmentPath: string): Promise<{
  blob: Blob;
  fileName: string;
  contentType: string;
}> {
  if (!attachmentPath || attachmentPath.includes('..')) {
    throw new Error('Invalid attachment path');
  }
  const uid = firebaseAuth.currentUser?.uid;
  if (!uid) {
    throw new Error('Authentication required');
  }

  const fileId = attachmentPath.startsWith('stored_files/')
    ? attachmentPath.slice('stored_files/'.length).split('/')[0]
    : attachmentPath;

  let metaSnap;
  try {
    metaSnap = await getDoc(doc(db, 'stored_files', fileId));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `stored_files/${fileId}`);
  }

  if (!metaSnap.exists()) {
    throw new Error('Attachment document not found in Firestore store');
  }

  const meta = metaSnap.data() as {
    file_name: string;
    content_type: string;
    size: number;
  };

  let chunkDocs;
  try {
    chunkDocs = await getDocs(
      query(collection(db, 'stored_files', fileId, 'chunks'), orderBy('index', 'asc'))
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `stored_files/${fileId}/chunks`);
  }

  if (meta.size === 0) {
    return {
      blob: new Blob([], { type: meta.content_type || 'application/octet-stream' }),
      fileName: meta.file_name,
      contentType: meta.content_type,
    };
  }

  const byteChunks = chunkDocs.docs.map((d) => base64ToBytes((d.data() as { data: string }).data));
  const totalBytes = byteChunks.reduce((sum, arr) => sum + arr.length, 0);
  const merged = new Uint8Array(totalBytes);
  let cursor = 0;
  for (const part of byteChunks) {
    merged.set(part, cursor);
    cursor += part.length;
  }

  return {
    blob: new Blob([merged], { type: meta.content_type || 'application/octet-stream' }),
    fileName: meta.file_name,
    contentType: meta.content_type,
  };
}

export async function openPrivateAttachment(attachment: ReceiptAttachment): Promise<void> {
  if (!attachment?.path || attachment.path.includes('..')) {
    throw new Error('Invalid attachment path');
  }

  if (attachment.path.startsWith('data:')) {
    const anchor = document.createElement('a');
    anchor.href = attachment.path;
    anchor.download = attachment.name || 'attachment';
    anchor.rel = 'noopener noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    return;
  }

  const { blob, fileName } = await downloadPrivateAttachmentBlob(attachment.path);
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.target = '_blank';
  anchor.download = attachment.name || fileName;
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}
