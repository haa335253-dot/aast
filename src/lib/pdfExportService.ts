import { degrees, PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { UserProfile } from '../types/erp';
import { recordAuditLog } from './auditService';
import {
  buildOfficialDocumentFilename,
  DRAFT_WATERMARK_AR,
  OFFICIAL_HOSPITAL_HEADER_AR,
  reshapeArabicForPdf,
  type IssueVoucherPrintModel,
  type OfficialDocCategory,
} from './printDocumentLogic';

export interface PdfMetaPair {
  label: string;
  value: string;
  fullWidth?: boolean;
}

export interface PdfSignatureBlock {
  title: string;
  nameLabel?: string;
  signatureLabel?: string;
  dateLabel?: string;
}

export interface OfficialPdfDocumentSpec {
  docCategory: OfficialDocCategory;
  filenameType: string;
  titleAr: string;
  docNumberLabel: string;
  docNumberValue: string;
  docDateLabel: string;
  docDateValue: string;
  printTimestamp: string;
  orientation: 'portrait' | 'landscape';
  isDraft: boolean;
  hospitalLogoDataUrl?: string | null;
  metaPairs: PdfMetaPair[];
  table: {
    headers: string[];
    colWeightHints?: number[];
    alignments?: Array<'right' | 'center' | 'left'>;
    rows: Array<Array<string | number | null | undefined>>;
  };
  summaryPairs?: PdfMetaPair[];
  notesText?: string;
  signatureBlocks?: PdfSignatureBlock[];
  footerNote?: string;
}

export interface PdfFontProvider {
  loadFonts(): Promise<{ regular: Uint8Array; bold: Uint8Array }>;
}

let cachedBrowserFontsPromise: Promise<{ regular: Uint8Array; bold: Uint8Array }> | null = null;

const defaultBrowserFontProvider: PdfFontProvider = {
  async loadFonts() {
    if (!cachedBrowserFontsPromise) {
      cachedBrowserFontsPromise = (async () => {
        const [regRes, boldRes] = await Promise.all([
          fetch('/fonts/Cairo-Regular.ttf'),
          fetch('/fonts/Cairo-Bold.ttf'),
        ]);
        if (!regRes.ok || !boldRes.ok) {
          throw new Error('Unable to load embedded Cairo PDF fonts');
        }
        const [regBuf, boldBuf] = await Promise.all([regRes.arrayBuffer(), boldRes.arrayBuffer()]);
        return {
          regular: new Uint8Array(regBuf),
          bold: new Uint8Array(boldBuf),
        };
      })();
    }
    return cachedBrowserFontsPromise;
  },
};

function dataUrlToBytes(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl.trim());
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const b64 = match[2];
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { mime, bytes };
  }
  return { mime, bytes: new Uint8Array(Buffer.from(b64, 'base64')) };
}

async function rasterizeImageToPngDataUrl(dataUrl: string): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || 320;
        const h = img.naturalHeight || 160;
        const scale = Math.min(2, Math.max(1, 600 / Math.max(w, h)));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function embedHospitalLogo(
  pdfDoc: PDFDocument,
  dataUrl?: string | null
): Promise<PDFImage | null> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;
  const parsed = dataUrlToBytes(dataUrl);
  if (!parsed) return null;
  if (parsed.mime === 'image/png') {
    return pdfDoc.embedPng(parsed.bytes);
  }
  if (parsed.mime === 'image/jpeg' || parsed.mime === 'image/jpg') {
    return pdfDoc.embedJpg(parsed.bytes);
  }
  const pngUrl = await rasterizeImageToPngDataUrl(dataUrl);
  if (!pngUrl) return null;
  const pngParsed = dataUrlToBytes(pngUrl);
  if (!pngParsed) return null;
  return pdfDoc.embedPng(pngParsed.bytes);
}

function wrapTextToLines(
  rawText: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
  supportedCodePoints: ReadonlySet<number>
): string[] {
  const clean = String(rawText ?? '').trim();
  if (!clean) return ['-'];

  const paragraphs = clean.split(/\r?\n/);
  const resultLines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      const shapedCandidate = reshapeArabicForPdf(candidate, 'rtl', supportedCodePoints);
      const width = shapedCandidate ? font.widthOfTextAtSize(shapedCandidate, fontSize) : 0;
      if (width <= maxWidth || !current) {
        if (width > maxWidth && !current) {
          // Break extra-long SKU/token cleanly by character
          let chunk = '';
          for (const ch of word) {
            const testChunk = chunk + ch;
            const shapedChunk = reshapeArabicForPdf(testChunk, 'rtl', supportedCodePoints);
            if (
              shapedChunk &&
              font.widthOfTextAtSize(shapedChunk, fontSize) > maxWidth &&
              chunk.length > 0
            ) {
              resultLines.push(reshapeArabicForPdf(chunk, 'rtl', supportedCodePoints));
              chunk = ch;
            } else {
              chunk = testChunk;
            }
          }
          current = chunk;
        } else {
          current = candidate;
        }
      } else {
        resultLines.push(reshapeArabicForPdf(current, 'rtl', supportedCodePoints));
        current = word;
      }
    }
    if (current) {
      resultLines.push(reshapeArabicForPdf(current, 'rtl', supportedCodePoints));
    }
  }

  return resultLines.length > 0 ? resultLines : ['-'];
}

function drawAlignedShapedText(params: {
  page: PDFPage;
  shapedText: string;
  font: PDFFont;
  size: number;
  x: number;
  width: number;
  y: number;
  align: 'right' | 'center' | 'left';
  color?: ReturnType<typeof rgb>;
}) {
  const { page, shapedText, font, size, x, width, y, align, color } = params;
  if (!shapedText) return;
  const textWidth = font.widthOfTextAtSize(shapedText, size);
  let drawX = x;
  if (align === 'right') {
    drawX = x + width - textWidth;
  } else if (align === 'center') {
    drawX = x + (width - textWidth) / 2;
  }
  page.drawText(shapedText, {
    x: drawX,
    y,
    size,
    font,
    color: color ?? rgb(0.06, 0.09, 0.16),
  });
}

export async function generateOfficialPdfBytes(
  spec: OfficialPdfDocumentSpec,
  fontProvider: PdfFontProvider = defaultBrowserFontProvider
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const { regular, bold } = await fontProvider.loadFonts();
  const fontReg = await pdfDoc.embedFont(regular);
  const fontBold = await pdfDoc.embedFont(bold);
  const supportedSet = new Set<number>(fontReg.getCharacterSet());
  const logoImage = await embedHospitalLogo(pdfDoc, spec.hospitalLogoDataUrl);

  const pageWidth = spec.orientation === 'landscape' ? 841.89 : 595.28;
  const pageHeight = spec.orientation === 'landscape' ? 595.28 : 841.89;
  const marginX = 28;
  const marginTop = 28;
  const footerReserve = 34;
  const contentWidth = pageWidth - marginX * 2;

  const NAVY = rgb(15 / 255, 61 / 255, 94 / 255);
  const SLATE_TEXT = rgb(15 / 255, 23 / 255, 42 / 255);
  const MUTED_TEXT = rgb(71 / 255, 85 / 255, 105 / 255);
  const BORDER = rgb(203 / 255, 213 / 255, 225 / 255);
  const HEADER_BG = rgb(241 / 255, 245 / 255, 249 / 255);
  const STRIPE_BG = rgb(248 / 255, 250 / 255, 252 / 255);

  const pages: PDFPage[] = [];

  const drawWatermark = (page: PDFPage) => {
    if (!spec.isDraft) return;
    const watermarkText = reshapeArabicForPdf(DRAFT_WATERMARK_AR, 'rtl', supportedSet);
    const wmSize = 36;
    const wmWidth = fontBold.widthOfTextAtSize(watermarkText, wmSize);
    page.drawText(watermarkText, {
      x: pageWidth / 2 - wmWidth * 0.42,
      y: pageHeight / 2 - 40,
      size: wmSize,
      font: fontBold,
      color: rgb(185 / 255, 28 / 255, 28 / 255),
      opacity: 0.13,
      rotate: degrees(32),
    });
  };

  const drawOfficialHeader = (page: PDFPage, isContinuationPage: boolean): number => {
    const headerTop = pageHeight - marginTop;
    const headerHeight = isContinuationPage ? 64 : 84;
    const zoneWidth = contentWidth / 3;

    // Right Zone: Exact 3 Institutional Arabic lines (right-aligned)
    const rightX = marginX + zoneWidth * 2;
    let lineY = headerTop - 16;
    OFFICIAL_HOSPITAL_HEADER_AR.forEach((line, idx) => {
      const shaped = reshapeArabicForPdf(line, 'rtl', supportedSet);
      drawAlignedShapedText({
        page,
        shapedText: shaped,
        font: idx === 0 || idx === 2 ? fontBold : fontReg,
        size: idx === 0 ? 8.8 : 8.5,
        x: rightX,
        width: zoneWidth - 4,
        y: lineY,
        align: 'right',
        color: idx === 0 ? NAVY : SLATE_TEXT,
      });
      lineY -= 14;
    });

    // Center Zone: Official Uploaded Hospital Logo preserving aspect ratio
    const centerX = marginX + zoneWidth;
    const maxLogoW = zoneWidth - 20;
    const maxLogoH = headerHeight - 10;
    if (logoImage) {
      const scaled = logoImage.scaleToFit(maxLogoW, maxLogoH);
      page.drawImage(logoImage, {
        x: centerX + (zoneWidth - scaled.width) / 2,
        y: headerTop - headerHeight + (headerHeight - scaled.height) / 2 + 4,
        width: scaled.width,
        height: scaled.height,
      });
    } else {
      const noLogoMsg = reshapeArabicForPdf('لم يتم رفع شعار المستشفى', 'rtl', supportedSet);
      drawAlignedShapedText({
        page,
        shapedText: noLogoMsg,
        font: fontReg,
        size: 7.5,
        x: centerX,
        width: zoneWidth,
        y: headerTop - 36,
        align: 'center',
        color: MUTED_TEXT,
      });
    }

    // Left Zone: Document Metadata
    const leftX = marginX;
    const metaLines = [
      `${spec.docNumberLabel}: ${spec.docNumberValue}`,
      `${spec.docDateLabel}: ${spec.docDateValue}`,
      `وقت الطباعة: ${spec.printTimestamp}`,
    ];
    let metaY = headerTop - 16;
    metaLines.forEach((ml, idx) => {
      const shaped = reshapeArabicForPdf(ml, 'rtl', supportedSet);
      drawAlignedShapedText({
        page,
        shapedText: shaped,
        font: idx === 0 ? fontBold : fontReg,
        size: 8.2,
        x: leftX + 4,
        width: zoneWidth - 8,
        y: metaY,
        align: 'left',
        color: idx === 0 ? NAVY : MUTED_TEXT,
      });
      metaY -= 14;
    });

    // Horizontal institutional rule
    const dividerY = headerTop - headerHeight + 2;
    page.drawLine({
      start: { x: marginX, y: dividerY },
      end: { x: pageWidth - marginX, y: dividerY },
      thickness: 1.5,
      color: NAVY,
    });

    // Centered Document Title
    const titleY = dividerY - 22;
    const titleText = isContinuationPage ? `${spec.titleAr} (تابع)` : spec.titleAr;
    const shapedTitle = reshapeArabicForPdf(titleText, 'rtl', supportedSet);
    drawAlignedShapedText({
      page,
      shapedText: shapedTitle,
      font: fontBold,
      size: isContinuationPage ? 12 : 14,
      x: marginX,
      width: contentWidth,
      y: titleY,
      align: 'center',
      color: NAVY,
    });

    return titleY - 14;
  };

  const startNewPage = (isContinuation: boolean): { page: PDFPage; cursorY: number } => {
    const page = pdfDoc.addPage([pageWidth, pageHeight]);
    pages.push(page);
    drawWatermark(page);
    const cursorY = drawOfficialHeader(page, isContinuation);
    return { page, cursorY };
  };

  let { page, cursorY } = startNewPage(false);

  // Metadata Box Grid (2 columns in RTL: first item on right, second on left)
  if (spec.metaPairs.length > 0) {
    const boxPad = 8;
    const colW = (contentWidth - boxPad * 3) / 2;
    const lineHeight = 12;

    const preparedRows: Array<{ left?: PdfMetaPair; right: PdfMetaPair; height: number }> = [];
    let i = 0;
    while (i < spec.metaPairs.length) {
      const rightItem = spec.metaPairs[i];
      if (rightItem.fullWidth) {
        const lines = wrapTextToLines(
          `${rightItem.label}: ${rightItem.value || '-'}`,
          fontReg,
          8.3,
          contentWidth - boxPad * 2,
          supportedSet
        );
        preparedRows.push({ right: rightItem, height: Math.max(16, lines.length * lineHeight + 4) });
        i += 1;
      } else {
        const leftItem = spec.metaPairs[i + 1] && !spec.metaPairs[i + 1].fullWidth ? spec.metaPairs[i + 1] : undefined;
        const rLines = wrapTextToLines(
          `${rightItem.label}: ${rightItem.value || '-'}`,
          fontReg,
          8.3,
          colW,
          supportedSet
        );
        const lLines = leftItem
          ? wrapTextToLines(`${leftItem.label}: ${leftItem.value || '-'}`, fontReg, 8.3, colW, supportedSet)
          : [];
        const h = Math.max(16, Math.max(rLines.length, lLines.length) * lineHeight + 4);
        preparedRows.push({ right: rightItem, left: leftItem, height: h });
        i += leftItem ? 2 : 1;
      }
    }

    const totalBoxHeight = preparedRows.reduce((s, r) => s + r.height, 0) + 10;
    page.drawRectangle({
      x: marginX,
      y: cursorY - totalBoxHeight,
      width: contentWidth,
      height: totalBoxHeight,
      color: STRIPE_BG,
      borderColor: BORDER,
      borderWidth: 0.75,
    });

    let rowY = cursorY - 14;
    for (const row of preparedRows) {
      if (row.right.fullWidth) {
        const lines = wrapTextToLines(
          `${row.right.label}: ${row.right.value || '-'}`,
          fontReg,
          8.3,
          contentWidth - boxPad * 2,
          supportedSet
        );
        lines.forEach((ln, idx) => {
          drawAlignedShapedText({
            page,
            shapedText: ln,
            font: fontReg,
            size: 8.3,
            x: marginX + boxPad,
            width: contentWidth - boxPad * 2,
            y: rowY - idx * lineHeight,
            align: 'right',
            color: SLATE_TEXT,
          });
        });
      } else {
        const rLines = wrapTextToLines(
          `${row.right.label}: ${row.right.value || '-'}`,
          fontReg,
          8.3,
          colW,
          supportedSet
        );
        rLines.forEach((ln, idx) => {
          drawAlignedShapedText({
            page,
            shapedText: ln,
            font: fontReg,
            size: 8.3,
            x: marginX + boxPad * 2 + colW,
            width: colW,
            y: rowY - idx * lineHeight,
            align: 'right',
            color: SLATE_TEXT,
          });
        });
        if (row.left) {
          const lLines = wrapTextToLines(
            `${row.left.label}: ${row.left.value || '-'}`,
            fontReg,
            8.3,
            colW,
            supportedSet
          );
          lLines.forEach((ln, idx) => {
            drawAlignedShapedText({
              page,
              shapedText: ln,
              font: fontReg,
              size: 8.3,
              x: marginX + boxPad,
              width: colW,
              y: rowY - idx * lineHeight,
              align: 'right',
              color: SLATE_TEXT,
            });
          });
        }
      }
      rowY -= row.height;
    }

    cursorY -= totalBoxHeight + 10;
  }

  // Official RTL Table (Column 0 sits at the FAR RIGHT, Column N-1 sits at the FAR LEFT)
  const colCount = Math.max(1, spec.table.headers.length);
  const hints =
    spec.table.colWeightHints && spec.table.colWeightHints.length === colCount
      ? spec.table.colWeightHints
      : new Array(colCount).fill(1);
  const totalWeight = hints.reduce((a, b) => a + b, 0);
  const colWidths = hints.map((h) => (h / totalWeight) * contentWidth);

  // Compute RTL column X positions: index 0 on far right, index N-1 on far left
  const colXs: number[] = new Array(colCount);
  let rightCursor = marginX + contentWidth;
  for (let c = 0; c < colCount; c++) {
    rightCursor -= colWidths[c];
    colXs[c] = rightCursor;
  }

  const headerFontSize = colCount >= 10 ? 7.4 : 8.2;
  const cellFontSize = colCount >= 10 ? 7.2 : 8.0;
  const cellPadX = colCount >= 10 ? 3 : 5;
  const lineStep = colCount >= 10 ? 9.5 : 11;

  const drawTableHeader = () => {
    const wrappedHeaders = spec.table.headers.map((h, cIdx) =>
      wrapTextToLines(h, fontBold, headerFontSize, Math.max(12, colWidths[cIdx] - cellPadX * 2), supportedSet)
    );
    const maxHeaderLines = Math.max(1, ...wrappedHeaders.map((l) => l.length));
    const headerRowH = maxHeaderLines * lineStep + 10;

    if (cursorY - headerRowH < footerReserve + 20) {
      const next = startNewPage(true);
      page = next.page;
      cursorY = next.cursorY;
    }

    page.drawRectangle({
      x: marginX,
      y: cursorY - headerRowH,
      width: contentWidth,
      height: headerRowH,
      color: HEADER_BG,
      borderColor: NAVY,
      borderWidth: 0.9,
    });

    for (let c = 0; c < colCount; c++) {
      if (c > 0) {
        page.drawLine({
          start: { x: colXs[c] + colWidths[c], y: cursorY },
          end: { x: colXs[c] + colWidths[c], y: cursorY - headerRowH },
          thickness: 0.5,
          color: BORDER,
        });
      }
      const align = spec.table.alignments?.[c] ?? 'center';
      wrappedHeaders[c].forEach((ln, idx) => {
        drawAlignedShapedText({
          page,
          shapedText: ln,
          font: fontBold,
          size: headerFontSize,
          x: colXs[c] + cellPadX,
          width: Math.max(8, colWidths[c] - cellPadX * 2),
          y: cursorY - 12 - idx * lineStep,
          align,
          color: NAVY,
        });
      });
    }

    cursorY -= headerRowH;
  };

  drawTableHeader();

  if (spec.table.rows.length === 0) {
    const emptyH = 26;
    page.drawRectangle({
      x: marginX,
      y: cursorY - emptyH,
      width: contentWidth,
      height: emptyH,
      borderColor: BORDER,
      borderWidth: 0.6,
    });
    const emptyShaped = reshapeArabicForPdf('لا توجد بنود أو سجلات مطابقة', 'rtl', supportedSet);
    drawAlignedShapedText({
      page,
      shapedText: emptyShaped,
      font: fontReg,
      size: 8.5,
      x: marginX,
      width: contentWidth,
      y: cursorY - 16,
      align: 'center',
      color: MUTED_TEXT,
    });
    cursorY -= emptyH;
  } else {
    spec.table.rows.forEach((row, rIdx) => {
      const wrappedCells = row.map((cell, cIdx) => {
        const textVal = cell === null || cell === undefined || cell === '' ? '—' : String(cell);
        return wrapTextToLines(
          textVal,
          fontReg,
          cellFontSize,
          Math.max(12, colWidths[cIdx] - cellPadX * 2),
          supportedSet
        );
      });
      const maxLines = Math.max(1, ...wrappedCells.map((l) => l.length));
      const rowH = maxLines * lineStep + 8;

      if (cursorY - rowH < footerReserve + 12) {
        const next = startNewPage(true);
        page = next.page;
        cursorY = next.cursorY;
        drawTableHeader();
      }

      page.drawRectangle({
        x: marginX,
        y: cursorY - rowH,
        width: contentWidth,
        height: rowH,
        color: rIdx % 2 === 1 ? STRIPE_BG : rgb(1, 1, 1),
        borderColor: BORDER,
        borderWidth: 0.5,
      });

      for (let c = 0; c < colCount; c++) {
        if (c > 0) {
          page.drawLine({
            start: { x: colXs[c] + colWidths[c], y: cursorY },
            end: { x: colXs[c] + colWidths[c], y: cursorY - rowH },
            thickness: 0.4,
            color: BORDER,
          });
        }
        const align = spec.table.alignments?.[c] ?? 'right';
        (wrappedCells[c] ?? ['-']).forEach((ln, idx) => {
          drawAlignedShapedText({
            page,
            shapedText: ln,
            font: fontReg,
            size: cellFontSize,
            x: colXs[c] + cellPadX,
            width: Math.max(8, colWidths[c] - cellPadX * 2),
            y: cursorY - 11 - idx * lineStep,
            align,
            color: SLATE_TEXT,
          });
        });
      }

      cursorY -= rowH;
    });
  }

  // Summary Totals & Notes Block
  if ((spec.summaryPairs && spec.summaryPairs.length > 0) || spec.notesText) {
    cursorY -= 10;
    const summaryH = (spec.summaryPairs?.length ? 30 : 0) + (spec.notesText ? 26 : 0) + 8;
    if (cursorY - summaryH < footerReserve + 12) {
      const next = startNewPage(true);
      page = next.page;
      cursorY = next.cursorY;
    }

    if (spec.summaryPairs && spec.summaryPairs.length > 0) {
      const count = spec.summaryPairs.length;
      const boxW = contentWidth / count;
      const h = 30;
      page.drawRectangle({
        x: marginX,
        y: cursorY - h,
        width: contentWidth,
        height: h,
        color: HEADER_BG,
        borderColor: BORDER,
        borderWidth: 0.75,
      });
      spec.summaryPairs.forEach((sp, idx) => {
        const bx = marginX + contentWidth - (idx + 1) * boxW;
        if (idx > 0) {
          page.drawLine({
            start: { x: bx + boxW, y: cursorY },
            end: { x: bx + boxW, y: cursorY - h },
            thickness: 0.5,
            color: BORDER,
          });
        }
        const labelShaped = reshapeArabicForPdf(sp.label, 'rtl', supportedSet);
        const valShaped = reshapeArabicForPdf(sp.value, 'rtl', supportedSet);
        drawAlignedShapedText({
          page,
          shapedText: labelShaped,
          font: fontReg,
          size: 7.5,
          x: bx + 4,
          width: boxW - 8,
          y: cursorY - 11,
          align: 'center',
          color: MUTED_TEXT,
        });
        drawAlignedShapedText({
          page,
          shapedText: valShaped,
          font: fontBold,
          size: 9,
          x: bx + 4,
          width: boxW - 8,
          y: cursorY - 24,
          align: 'center',
          color: NAVY,
        });
      });
      cursorY -= h + 8;
    }

    if (spec.notesText) {
      const noteLines = wrapTextToLines(
        `ملاحظات: ${spec.notesText}`,
        fontReg,
        8.2,
        contentWidth - 14,
        supportedSet
      );
      const nh = noteLines.length * 11 + 12;
      page.drawRectangle({
        x: marginX,
        y: cursorY - nh,
        width: contentWidth,
        height: nh,
        color: STRIPE_BG,
        borderColor: BORDER,
        borderWidth: 0.6,
      });
      noteLines.forEach((ln, idx) => {
        drawAlignedShapedText({
          page,
          shapedText: ln,
          font: fontReg,
          size: 8.2,
          x: marginX + 7,
          width: contentWidth - 14,
          y: cursorY - 14 - idx * 11,
          align: 'right',
          color: SLATE_TEXT,
        });
      });
      cursorY -= nh + 8;
    }
  }

  // Handwritten Blank Signature Blocks (keep unbroken on single page)
  if (spec.signatureBlocks && spec.signatureBlocks.length > 0) {
    const sigBlockHeight = 84;
    if (cursorY - sigBlockHeight < footerReserve + 8) {
      const next = startNewPage(true);
      page = next.page;
      cursorY = next.cursorY;
    }
    cursorY -= 10;

    const count = spec.signatureBlocks.length;
    const gap = 10;
    const sigW = (contentWidth - gap * (count - 1)) / count;

    spec.signatureBlocks.forEach((blk, idx) => {
      // RTL: first signature block on far right
      const sx = marginX + contentWidth - (idx + 1) * sigW - idx * gap;
      page.drawRectangle({
        x: sx,
        y: cursorY - sigBlockHeight,
        width: sigW,
        height: sigBlockHeight,
        color: rgb(1, 1, 1),
        borderColor: BORDER,
        borderWidth: 0.8,
      });

      const titleShaped = reshapeArabicForPdf(blk.title, 'rtl', supportedSet);
      drawAlignedShapedText({
        page,
        shapedText: titleShaped,
        font: fontBold,
        size: 8.5,
        x: sx + 6,
        width: sigW - 12,
        y: cursorY - 14,
        align: 'center',
        color: NAVY,
      });

      const nameLine = reshapeArabicForPdf(`${blk.nameLabel || 'الاسم'}: ........................`, 'rtl', supportedSet);
      const sigLine = reshapeArabicForPdf(`${blk.signatureLabel || 'التوقيع'}: ......................`, 'rtl', supportedSet);
      const dateLine = reshapeArabicForPdf(`${blk.dateLabel || 'التاريخ والختم'}: ..............`, 'rtl', supportedSet);

      drawAlignedShapedText({
        page,
        shapedText: nameLine,
        font: fontReg,
        size: 7.5,
        x: sx + 6,
        width: sigW - 12,
        y: cursorY - 34,
        align: 'right',
        color: MUTED_TEXT,
      });
      drawAlignedShapedText({
        page,
        shapedText: sigLine,
        font: fontReg,
        size: 7.5,
        x: sx + 6,
        width: sigW - 12,
        y: cursorY - 54,
        align: 'right',
        color: MUTED_TEXT,
      });
      drawAlignedShapedText({
        page,
        shapedText: dateLine,
        font: fontReg,
        size: 7.5,
        x: sx + 6,
        width: sigW - 12,
        y: cursorY - 73,
        align: 'right',
        color: MUTED_TEXT,
      });
    });
  }

  // Page numbers & institutional footer across all pages
  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    const fy = 18;
    p.drawLine({
      start: { x: marginX, y: fy + 10 },
      end: { x: pageWidth - marginX, y: fy + 10 },
      thickness: 0.5,
      color: BORDER,
    });
    const pageNumText = reshapeArabicForPdf(`صفحة ${idx + 1} من ${totalPages}`, 'rtl', supportedSet);
    drawAlignedShapedText({
      page: p,
      shapedText: pageNumText,
      font: fontBold,
      size: 7.5,
      x: marginX,
      width: contentWidth / 2,
      y: fy,
      align: 'left',
      color: MUTED_TEXT,
    });
    const rightFooter = reshapeArabicForPdf(
      spec.footerNote || 'مستند رسمي صادر من نظام إدارة مخازن مستشفى الأكاديمية العربية',
      'rtl',
      supportedSet
    );
    drawAlignedShapedText({
      page: p,
      shapedText: rightFooter,
      font: fontReg,
      size: 7.5,
      x: marginX + contentWidth / 2,
      width: contentWidth / 2,
      y: fy,
      align: 'right',
      color: MUTED_TEXT,
    });
  });

  return pdfDoc.save();
}

export function buildIssueVoucherPdfSpec(
  model: IssueVoucherPrintModel,
  hospitalLogoDataUrl?: string | null
): OfficialPdfDocumentSpec {
  return {
    docCategory: 'stock_issue',
    filenameType: 'IssueVoucher',
    titleAr: 'إذن صرف مخزني',
    docNumberLabel: 'رقم إذن الصرف',
    docNumberValue: model.issueNumber,
    docDateLabel: 'التاريخ',
    docDateValue: model.issueDate,
    printTimestamp: model.printTimestamp,
    orientation: 'landscape',
    isDraft: model.isDraft,
    hospitalLogoDataUrl,
    metaPairs: [
      { label: 'نوع الصرف', value: model.issueTypeLabelAr },
      { label: 'القسم المستلم', value: model.departmentNameAr },
      { label: 'اسم المستلم', value: model.recipientName },
      { label: 'الرقم الوظيفي للمستلم', value: model.recipientEmployeeId || '—' },
      { label: 'رقم طلب الصرف المرتبط', value: model.linkedRequestNumber },
      { label: 'اسم طالب الصرف', value: model.requesterName },
      { label: 'أمين المخزن / المسلّم', value: model.storekeeperName },
      { label: 'مُنفّذ ومرحل الإذن', value: model.storekeeperName },
      { label: 'المخزن', value: model.warehouseNameAr },
      { label: 'الغرض / سبب الصرف', value: model.purpose || '—' },
    ],
    table: {
      headers: [
        'م.',
        'كود الصنف',
        'اسم الصنف ووصفه',
        'الوحدة',
        'رقم التشغيلة',
        'تاريخ الصلاحية',
        'الكمية المطلوبة',
        'الكمية المنصرفة فعلياً',
        'المتبقي من طلب الصرف',
        'الرصيد المتاح قبل الصرف',
        'الرصيد المتبقي بالمخزن بعد الصرف',
      ],
      colWeightHints: [0.45, 0.9, 2.0, 0.75, 0.95, 0.95, 0.85, 0.95, 0.95, 1.0, 1.05],
      alignments: [
        'center',
        'center',
        'right',
        'center',
        'center',
        'center',
        'center',
        'center',
        'center',
        'center',
        'center',
      ],
      rows: model.rows.map((r) => [
        r.rowNumber,
        r.itemCode,
        r.itemNameAndDesc,
        r.unit,
        r.batchNumber,
        r.expiryDate,
        r.requestedQty === null ? '—' : r.requestedQty,
        r.issuedQty,
        r.requestRemainingQty === null ? '—' : r.requestRemainingQty,
        r.balanceBefore === null ? '—' : r.balanceBefore,
        r.balanceAfter === null ? '—' : r.balanceAfter,
      ]),
    },
    summaryPairs: [
      { label: 'إجمالي عدد الأصناف', value: String(model.totals.distinctItemsCount) },
      { label: 'إجمالي الكميات المنصرفة', value: String(model.totals.totalIssuedUnits) },
      { label: 'إجمالي الوحدات الأساسية', value: String(model.totals.totalBaseUnits) },
    ],
    notesText: model.notes || undefined,
    signatureBlocks: [
      { title: 'توقيع المستلم' },
      { title: 'توقيع أمين المخازن' },
      { title: 'مراجعة مدير المخازن' },
    ],
  };
}

export function downloadPdfBytes(bytes: Uint8Array, filename: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportOfficialPdf(
  spec: OfficialPdfDocumentSpec,
  fontProvider?: PdfFontProvider
): Promise<string> {
  const bytes = await generateOfficialPdfBytes(spec, fontProvider);
  const filename = buildOfficialDocumentFilename({
    docType: spec.filenameType,
    identifier: spec.docNumberValue,
    date: spec.docDateValue,
  });
  downloadPdfBytes(bytes, filename);
  return filename;
}

export async function recordPrintAuditEvent(
  supabase: SupabaseClient,
  actor: UserProfile,
  params: {
    mode: 'print' | 'reprint' | 'pdf';
    docCategory: OfficialDocCategory;
    documentId?: string | null;
    documentNumber: string;
    isDraft?: boolean;
    details?: string;
  }
): Promise<void> {
  const action =
    params.docCategory === 'report'
      ? params.mode === 'pdf'
        ? 'EXPORT_REPORT_PDF'
        : 'PRINT_REPORT'
      : params.mode === 'pdf'
      ? 'EXPORT_PDF'
      : params.mode === 'reprint'
      ? 'REPRINT_DOCUMENT'
      : 'PRINT_DOCUMENT';

  try {
    await recordAuditLog(supabase, actor, {
      action,
      documentType: params.docCategory,
      documentId: params.documentId ?? null,
      documentNumber: params.documentNumber,
      newValues: {
        mode: params.mode,
        isDraft: Boolean(params.isDraft),
        timestamp: new Date().toISOString(),
      },
      details:
        params.details ||
        `${action} (${params.docCategory}: ${params.documentNumber})${params.isDraft ? ' [DRAFT]' : ''}`,
    });
  } catch {
    // Audit insert failure should never block printing itself
  }
}
