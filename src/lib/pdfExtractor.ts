import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { createWorker, type Worker as TesseractWorker } from 'tesseract.js';
import type { PdfExtractedPage, PdfTextToken } from './pdfImportLogic';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type PdfOcrMode = 'auto' | 'force_ocr' | 'text_only';

export interface PdfPagePreview extends PdfExtractedPage {
  previewDataUrl: string;
}

export interface PdfAnalysisProgress {
  phase: 'loading' | 'extracting_text' | 'rendering_preview' | 'running_ocr' | 'finalizing';
  currentPage: number;
  totalPages: number;
  percent: number;
  messageAr: string;
  messageEn: string;
}

export interface PdfInspectionResult {
  fileName: string;
  fileSize: number;
  fileHash: string;
  pageCount: number;
  buffer: Uint8Array;
}

export interface PdfExtractionOutput {
  pages: PdfPagePreview[];
  extractionMethod: 'text' | 'ocr' | 'mixed';
  ocrUsedPages: number[];
  ocrWarnings: string[];
}

export async function computeBufferSha256(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await window.crypto.subtle.digest('SHA-256', copy.buffer);
  const view = new Uint8Array(digest);
  return Array.from(view)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function inspectPdfFile(file: File): Promise<PdfInspectionResult> {
  const arrayBuf = await file.arrayBuffer();
  const buffer = new Uint8Array(arrayBuf);
  const fileHash = await computeBufferSha256(buffer);

  // Clone bytes for pdfjs so buffer stays intact if worker transfers it
  const loadingTask = pdfjsLib.getDocument({ data: buffer.slice() });
  const pdfDoc = await loadingTask.promise;
  try {
    return {
      fileName: file.name,
      fileSize: file.size,
      fileHash,
      pageCount: pdfDoc.numPages,
      buffer,
    };
  } finally {
    await loadingTask.destroy();
  }
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const err = new Error('PDF_ANALYSIS_CANCELLED');
    err.name = 'AbortError';
    throw err;
  }
}

export async function analyzePdfDocument(params: {
  buffer: Uint8Array;
  ocrMode: PdfOcrMode;
  signal?: AbortSignal;
  onProgress?: (progress: PdfAnalysisProgress) => void;
}): Promise<PdfExtractionOutput> {
  const { buffer, ocrMode, signal, onProgress } = params;
  throwIfAborted(signal);

  onProgress?.({
    phase: 'loading',
    currentPage: 0,
    totalPages: 0,
    percent: 5,
    messageAr: 'جاري قراءة بنية ملف PDF...',
    messageEn: 'Reading PDF structure...',
  });

  const loadingTask = pdfjsLib.getDocument({ data: buffer.slice() });
  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages;

  const pages: PdfPagePreview[] = [];
  const ocrUsedPages: number[] = [];
  const ocrWarnings: string[] = [];
  let textPageCount = 0;
  let ocrWorker: TesseractWorker | null = null;

  const getOcrWorker = async (): Promise<TesseractWorker> => {
    if (ocrWorker) return ocrWorker;
    ocrWorker = await createWorker(['ara', 'eng']);
    return ocrWorker;
  };

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      throwIfAborted(signal);

      const basePct = Math.round(((pageNum - 1) / Math.max(1, totalPages)) * 85) + 8;
      onProgress?.({
        phase: 'extracting_text',
        currentPage: pageNum,
        totalPages,
        percent: basePct,
        messageAr: `جاري تحليل الصفحة ${pageNum} من ${totalPages}...`,
        messageEn: `Analyzing page ${pageNum} of ${totalPages}...`,
      });

      const page = await pdfDoc.getPage(pageNum);
      const previewViewport = page.getViewport({ scale: 1.35 });

      // Render preview canvas
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(previewViewport.width));
      canvas.height = Math.max(1, Math.floor(previewViewport.height));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        await page.render({ canvas, canvasContext: ctx, viewport: previewViewport }).promise;
      }
      const previewDataUrl = canvas.toDataURL('image/png');

      throwIfAborted(signal);

      // Extract native PDF text layer tokens
      const textContent = await page.getTextContent();
      const textTokens: PdfTextToken[] = [];
      let readableChars = 0;

      for (const rawItem of textContent.items) {
        if (!('str' in rawItem)) continue;
        const text = rawItem.str ?? '';
        const stripped = text.replace(/\s+/g, '');
        if (!stripped) continue;
        readableChars += stripped.length;

        const tx = pdfjsLib.Util.transform(previewViewport.transform, rawItem.transform);
        const fontHeight = Math.hypot(tx[2], tx[3]) || (rawItem.height || 10) * previewViewport.scale;
        textTokens.push({
          text,
          x: tx[4],
          y: tx[5] - fontHeight * 0.8,
          width: Math.max(2, (rawItem.width || 0) * previewViewport.scale),
          height: Math.max(6, fontHeight),
        });
      }

      const shouldRunOcr =
        ocrMode === 'force_ocr' || (ocrMode === 'auto' && readableChars < 18);

      if (shouldRunOcr) {
        throwIfAborted(signal);
        onProgress?.({
          phase: 'running_ocr',
          currentPage: pageNum,
          totalPages,
          percent: Math.min(94, basePct + Math.round(45 / Math.max(1, totalPages))),
          messageAr: `جاري قراءة الصفحة المصورة بـ OCR (عربي/إنجليزي) - صفحة ${pageNum} من ${totalPages}...`,
          messageEn: `Running Arabic/English OCR on scanned page ${pageNum} of ${totalPages}...`,
        });

        try {
          // Render higher-DPI canvas for sharper Arabic OCR recognition
          const ocrViewport = page.getViewport({ scale: 2.0 });
          const ocrCanvas = document.createElement('canvas');
          ocrCanvas.width = Math.max(1, Math.floor(ocrViewport.width));
          ocrCanvas.height = Math.max(1, Math.floor(ocrViewport.height));
          const ocrCtx = ocrCanvas.getContext('2d');
          if (ocrCtx) {
            await page.render({ canvas: ocrCanvas, canvasContext: ocrCtx, viewport: ocrViewport }).promise;
          }

          const worker = await getOcrWorker();
          throwIfAborted(signal);
          const result = await worker.recognize(ocrCanvas, {}, { blocks: true, text: true });
          throwIfAborted(signal);

          const ocrTokens: PdfTextToken[] = [];
          const blocks = result.data.blocks ?? [];
          for (const block of blocks) {
            for (const para of block.paragraphs ?? []) {
              for (const line of para.lines ?? []) {
                for (const word of line.words ?? []) {
                  const wText = (word.text || '').trim();
                  if (!wText) continue;
                  ocrTokens.push({
                    text: wText,
                    x: word.bbox.x0,
                    y: word.bbox.y0,
                    width: Math.max(4, word.bbox.x1 - word.bbox.x0),
                    height: Math.max(8, word.bbox.y1 - word.bbox.y0),
                    confidence: typeof word.confidence === 'number' ? word.confidence : result.data.confidence,
                  });
                }
              }
            }
          }

          ocrUsedPages.push(pageNum);
          pages.push({
            pageNumber: pageNum,
            method: 'ocr',
            ocrConfidence: Number((result.data.confidence ?? 0).toFixed(1)),
            pageWidth: ocrViewport.width,
            pageHeight: ocrViewport.height,
            tokens: ocrTokens,
            plainText: result.data.text || '',
            previewDataUrl,
          });
          continue;
        } catch (ocrErr) {
          if (ocrErr instanceof Error && ocrErr.name === 'AbortError') {
            throw ocrErr;
          }
          ocrWarnings.push(
            `Page ${pageNum} OCR fallback failed: ${ocrErr instanceof Error ? ocrErr.message : 'OCR error'}`
          );
          // Fall back gracefully to whatever text tokens exist without inventing data
          pages.push({
            pageNumber: pageNum,
            method: 'text',
            ocrConfidence: null,
            pageWidth: previewViewport.width,
            pageHeight: previewViewport.height,
            tokens: textTokens,
            plainText: textTokens.map((t) => t.text).join(' '),
            previewDataUrl,
          });
          continue;
        }
      }

      textPageCount++;
      pages.push({
        pageNumber: pageNum,
        method: 'text',
        ocrConfidence: null,
        pageWidth: previewViewport.width,
        pageHeight: previewViewport.height,
        tokens: textTokens,
        plainText: textTokens.map((t) => t.text).join(' '),
        previewDataUrl,
      });
    }

    onProgress?.({
      phase: 'finalizing',
      currentPage: totalPages,
      totalPages,
      percent: 98,
      messageAr: 'جاري تجميع الجداول ومطابقة الأصناف مع قاعدة البيانات...',
      messageEn: 'Reconstructing tables & matching catalog items...',
    });

    const extractionMethod: PdfExtractionOutput['extractionMethod'] =
      ocrUsedPages.length === 0
        ? 'text'
        : textPageCount === 0
          ? 'ocr'
          : 'mixed';

    return {
      pages,
      extractionMethod,
      ocrUsedPages,
      ocrWarnings,
    };
  } finally {
    if (ocrWorker) {
      await ocrWorker.terminate().catch(() => undefined);
    }
    await loadingTask.destroy().catch(() => undefined);
  }
}
