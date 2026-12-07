declare module 'arabic-persian-reshaper' {
  export const ArabicShaper: {
    convertArabic(text: string): string;
  };
  export const PersianShaper: {
    convertArabic(text: string): string;
  };
  const reshaper: {
    ArabicShaper: typeof ArabicShaper;
    PersianShaper: typeof PersianShaper;
  };
  export default reshaper;
}

declare module 'bidi-js' {
  export interface BidiEmbeddingLevelsResult {
    levels: Uint8Array;
    paragraphs: Array<{ start: number; end: number; level: number }>;
  }
  export interface BidiApi {
    getEmbeddingLevels(text: string, baseDirection?: 'ltr' | 'rtl' | 'auto'): BidiEmbeddingLevelsResult;
    getReorderedString(text: string, embedLevelsResult: BidiEmbeddingLevelsResult): string;
    getReorderSegments(
      text: string,
      embedLevelsResult: BidiEmbeddingLevelsResult,
      start?: number,
      end?: number
    ): Array<[number, number]>;
    getMirroredCharactersMap(
      text: string,
      embedLevelsResult: BidiEmbeddingLevelsResult,
      start?: number,
      end?: number
    ): Map<number, string>;
  }
  export default function bidiFactory(): BidiApi;
}
