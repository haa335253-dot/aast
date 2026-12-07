import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Printer, QrCode, ScanLine, X } from 'lucide-react';
import type { Language } from '../lib/i18n';

const CODE39_PATTERNS: Record<string, string> = {
  '0': 'nnnwwnwnn',
  '1': 'wnnwnnnnw',
  '2': 'nnwwnnnnw',
  '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn',
  '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn',
  '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw',
  B: 'nnwnnwnnw',
  C: 'wnwnnwnnn',
  D: 'nnnnwwnnw',
  E: 'wnnnwwnnn',
  F: 'nnwnwwnnn',
  G: 'nnnnnwwnw',
  H: 'wnnnnwwnn',
  I: 'nnwnnwwnn',
  J: 'nnnnwwwnn',
  K: 'wnnnnnnww',
  L: 'nnwnnnnww',
  M: 'wnwnnnnwn',
  N: 'nnnnwnnww',
  O: 'wnnnwnnwn',
  P: 'nnwnwnnwn',
  Q: 'nnnnnnwww',
  R: 'wnnnnnwwn',
  S: 'nnwnnnwwn',
  T: 'nnnnwnwwn',
  U: 'wwnnnnnnw',
  V: 'nwwnnnnnw',
  W: 'wwwnnnnnn',
  X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw',
  '.': 'wwnnnnwnn',
  ' ': 'nwwnnnwnn',
  $: 'nwnwnwnnn',
  '/': 'nwnwnnnwn',
  '+': 'nwnnnwnwn',
  '%': 'nnnwnwnwn',
  '*': 'nwnnwnwnn',
};

export function BarcodeSvg({
  value,
  height = 44,
}: {
  value: string;
  height?: number;
}) {
  const sanitized = (value || '0000')
    .toUpperCase()
    .replace(/[^0-9A-Z\-. $/+%]/g, '-');
  const encoded = `*${sanitized}*`;

  const bars = useMemo(() => {
    const rects: Array<{ x: number; w: number }> = [];
    let cursor = 4;
    for (let cIdx = 0; cIdx < encoded.length; cIdx += 1) {
      const pattern = CODE39_PATTERNS[encoded[cIdx]] || CODE39_PATTERNS['-'];
      for (let i = 0; i < pattern.length; i += 1) {
        const w = pattern[i] === 'w' ? 3 : 1.2;
        if (i % 2 === 0) {
          rects.push({ x: cursor, w });
        }
        cursor += w;
      }
      cursor += 1.5;
    }
    return { rects, width: cursor + 4 };
  }, [encoded]);

  return (
    <div className="inline-flex flex-col items-center bg-white px-2 py-1.5 rounded border border-slate-200">
      <svg
        width={Math.min(260, bars.width)}
        height={height}
        viewBox={`0 0 ${bars.width} ${height}`}
        aria-label={`Barcode ${sanitized}`}
      >
        <rect x={0} y={0} width={bars.width} height={height} fill="#FFFFFF" />
        {bars.rects.map((r, idx) => (
          <rect key={idx} x={r.x} y={2} width={r.w} height={height - 4} fill="#0F172A" />
        ))}
      </svg>
      <span className="text-[11px] font-mono-tabular font-semibold text-slate-800 tracking-wider mt-0.5">
        {sanitized}
      </span>
    </div>
  );
}

export interface PrintableBarcodeEntry {
  code: string;
  barcode: string;
  titleAr: string;
  titleEn: string;
  subtitle?: string;
}

export function BarcodeLabelModal({
  lang,
  entries,
  onClose,
}: {
  lang: Language;
  entries: PrintableBarcodeEntry[];
  onClose: () => void;
}) {
  const isAr = lang === 'ar';
  const [copies, setCopies] = useState(1);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-xl border border-slate-200 max-w-3xl w-full p-5 space-y-4 my-6 print-container">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 no-print">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5 text-[#0F3D5E]" />
            <h3 className="text-base font-bold text-slate-900">
              {isAr ? 'طباعة ملصقات الباركود' : 'Print Barcode Labels'}
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-600 flex items-center gap-1.5">
              <span>{isAr ? 'عدد النسخ:' : 'Copies:'}</span>
              <input
                type="number"
                min={1}
                max={24}
                value={copies}
                onChange={(e) => setCopies(Math.max(1, Math.min(24, Number(e.target.value) || 1)))}
                className="w-16 px-2 py-1 text-xs rounded border border-slate-300 font-mono-tabular"
              />
            </label>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46]"
            >
              <Printer className="w-4 h-4" />
              <span>{isAr ? 'طباعة الملصقات' : 'Print Stickers'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          {entries.flatMap((entry, idx) =>
            Array.from({ length: copies }).map((_, copyIdx) => (
              <div
                key={`${idx}-${copyIdx}`}
                className="border border-slate-300 rounded-lg p-3 flex flex-col items-center text-center bg-white break-inside-avoid"
              >
                <p className="text-[10px] text-slate-500 font-semibold">
                  {isAr ? 'مخازن مستشفى الأكاديمية' : 'AAST Hospital Warehouse'}
                </p>
                <p className="text-xs font-bold text-slate-900 mt-0.5 line-clamp-1">
                  {isAr ? entry.titleAr : entry.titleEn}
                </p>
                <p className="text-[11px] text-slate-500 font-mono-tabular mb-1.5">
                  {entry.code}
                  {entry.subtitle ? ` · ${entry.subtitle}` : ''}
                </p>
                <BarcodeSvg value={entry.barcode || entry.code} height={38} />
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>;
}

export function BarcodeScannerModal({
  lang,
  title,
  onDetected,
  onClose,
}: {
  lang: Language;
  title?: string;
  onDetected: (code: string) => void;
  onClose: () => void;
}) {
  const isAr = lang === 'ar';
  const [manualCode, setManualCode] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const startCameraScan = async () => {
    setCameraError('');
    const detectorCtor = (window as unknown as { BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike }).BarcodeDetector;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        isAr
          ? 'المتصفح الحالي لا يدعم الوصول للكاميرا. استخدم قارئ الباركود USB أو الإدخال اليدوي.'
          : 'Camera access is not available in this browser. Use a USB barcode scanner or manual input.'
      );
      return;
    }
    if (!detectorCtor) {
      setCameraError(
        isAr
          ? 'ميزة قراءة الباركود بالكاميرا المباشرة غير مدعومة في هذا المتصفح؛ يمكنك استخدام قارئ الباركود USB (لوحة المفاتيح) في الحقل أعلاه.'
          : 'Live camera BarcodeDetector API is not supported in this browser; please use a USB keyboard-wedge scanner above.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      const detector = new detectorCtor({
        formats: ['code_128', 'code_39', 'ean_13', 'ean_8', 'qr_code', 'upc_a'],
      });

      const scanFrame = async () => {
        if (!streamRef.current || !videoRef.current) return;
        try {
          const hits = await detector.detect(videoRef.current);
          const first = hits.find((h) => h.rawValue);
          if (first?.rawValue) {
            stopCamera();
            onDetected(first.rawValue.trim());
            onClose();
            return;
          }
        } catch {
          // continue scanning
        }
        if (streamRef.current) {
          requestAnimationFrame(scanFrame);
        }
      };
      requestAnimationFrame(scanFrame);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Camera error');
      stopCamera();
    }
  };

  const submitManual = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.trim();
    if (!cleaned) return;
    stopCamera();
    onDetected(cleaned);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <ScanLine className="w-5 h-5 text-[#0F3D5E]" />
            <h3 className="text-sm font-bold text-slate-900">
              {title || (isAr ? 'مسح الباركود (USB / كاميرا)' : 'Scan Barcode (USB / Camera)')}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={submitManual} className="space-y-2">
          <label className="block text-xs font-semibold text-slate-700">
            {isAr
              ? 'امسح باستخدام قارئ الباركود USB أو اكتب الكود واضغط Enter'
              : 'Scan with USB barcode reader or enter code and press Enter'}
          </label>
          <div className="flex gap-2">
            <input
              ref={inputRef}
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder={isAr ? 'كود الصنف أو الباركود...' : 'Item code or barcode...'}
              className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-300 font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#0F3D5E]"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#0F3D5E] text-white text-xs font-semibold hover:bg-[#0B2D46]"
            >
              {isAr ? 'بحث' : 'Apply'}
            </button>
          </div>
        </form>

        <div className="pt-2 border-t border-slate-100 space-y-2">
          <button
            type="button"
            onClick={cameraActive ? stopCamera : startCameraScan}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            <Camera className="w-4 h-4 text-[#0D9488]" />
            <span>
              {cameraActive
                ? isAr ? 'إيقاف الكاميرا' : 'Stop Camera'
                : isAr ? 'فتح مسح الباركود بالكاميرا' : 'Scan via Device Camera'}
            </span>
          </button>

          {cameraActive && (
            <video
              ref={videoRef}
              playsInline
              muted
              className="w-full h-48 object-cover rounded-lg border border-slate-200 bg-slate-900"
            />
          )}

          {cameraError && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
              {cameraError}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
