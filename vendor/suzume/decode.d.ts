import type { AnalysisResult, PosLabel, Tag } from './index.js';
export interface DecodeMemory {
    UTF8ToString: (ptr: number) => string;
    HEAPU32: Uint32Array;
}
/** Byte view over the module heap, derived from HEAPU32 (HEAPU8 may not be exported). */
export declare function heapBytes(module: Pick<DecodeMemory, 'HEAPU32'>): Uint8Array;
/** Maps a native code to its label; `null` means the morpheme has none. */
export type OptionalLabelLookup = (code: number) => string | null;
export type LabelLookup = (code: number) => string;
export type PosLabelLookup = (code: number) => PosLabel;
export declare function decodeAnalysisResult(module: DecodeMemory, resultPtr: number, conjugationTypeLabel: OptionalLabelLookup, conjugationFormLabel: OptionalLabelLookup, extendedPosLabel: LabelLookup, posLabel: PosLabelLookup, posJapaneseLabel: LabelLookup): AnalysisResult;
export declare function decodeTags(module: DecodeMemory, tagsPtr: number, posLabel: PosLabelLookup): Tag[];
