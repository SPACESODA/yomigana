/**
 * Suzume - Lightweight Japanese tokenizer
 *
 * @example
 * ```typescript
 * import { Suzume } from '@libraz/suzume';
 *
 * const suzume = await Suzume.create();
 * const morphemes = suzume.analyze('すもももももももものうち');
 * console.log(morphemes);
 * ```
 */
/**
 * Error categories carried by {@link SuzumeError.code}. Values 0-7 mirror the
 * C ABI's `SUZUME_ERROR_*`; `Unknown` (255) is reserved for bindings and is
 * what any other value maps to.
 */
export declare const ErrorCode: Readonly<{
    readonly Success: 0;
    readonly InvalidUtf8: 1;
    readonly DictionaryLoadFailed: 2;
    readonly FileNotFound: 3;
    readonly Parse: 4;
    readonly OutOfMemory: 5;
    readonly InvalidInput: 6;
    readonly Internal: 7;
    readonly Unknown: 255;
}>;
/** One of the {@link ErrorCode} values. */
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
/**
 * The call that raised a {@link SuzumeError}. Tokens are snake_case and shared
 * with the other bindings; a setter carries its getter's token.
 */
export type SuzumeOperation = 'create' | 'analyze' | 'generate_tags' | 'load_user_dictionary' | 'load_binary_dictionary' | 'clear_user_dictionaries' | 'mode' | 'version' | 'dictionary_warnings' | 'has_core_dictionary' | 'wasm_memory_bytes';
/**
 * Every error this package throws: invalid input (`code` InvalidInput, a
 * message naming the option and the accepted values), use after `destroy()`,
 * and native failures, whose message is the library's own text.
 */
export declare class SuzumeError extends Error {
    readonly code: ErrorCode;
    /** The call that raised the error; undefined only on an error constructed without one. */
    readonly operation?: SuzumeOperation;
    /** The wrapped non-native error (module load, scorer-options serialization). */
    readonly cause?: unknown;
    /**
     * @param code - any number; values outside {@link ErrorCode} become `ErrorCode.Unknown`
     */
    constructor(message: string, code?: number, options?: {
        operation?: SuzumeOperation;
        cause?: unknown;
    });
}
/** Analysis mode: `normal`, `search` (finer split for indexing) or `split`. */
export type AnalysisMode = 'normal' | 'search' | 'split';
/**
 * Options for creating a Suzume instance. Unknown keys are ignored at runtime;
 * TypeScript rejects them at compile time.
 *
 * There is no data-directory option: the dictionaries are embedded in the
 * WebAssembly binary, and user dictionaries are loaded with
 * {@link Suzume.loadUserDictionary} or {@link Suzume.loadBinaryDictionary}.
 */
export interface SuzumeOptions {
    /** Preserve ヴ (don't normalize to ビ etc.), default: true */
    preserveVu?: boolean;
    /** Preserve case (don't lowercase ASCII), default: true */
    preserveCase?: boolean;
    /** Keep punctuation-like SYMBOL tokens; emoji and content symbols stay OTHER either way. Default: false */
    preserveSymbols?: boolean;
    /** Analysis mode, default: normal */
    mode?: AnalysisMode;
    /** Correct base forms after analysis; conjugation and POS annotations are always computed. Default: true */
    lemmatize?: boolean;
    /** Merge consecutive noun compounds, default: false */
    mergeCompounds?: boolean;
    /** Skip automatic loading of the bundled user dictionary, default: false */
    skipBundledUserDictionary?: boolean;
    /** Skip automatic loading of the bundled core dictionary, default: false */
    skipCoreDictionary?: boolean;
    /**
     * Ignore native scorer configuration environment variables, default: false.
     * The WebAssembly build reads no environment, so this has no effect here.
     */
    skipEnvConfig?: boolean;
    /** Add scorer configuration diagnostics to dictionaryWarnings, default: false */
    reportScorerConfig?: boolean;
    /** Final-priority scorer override JSON, or an object serialized to JSON; null means none */
    scorerOptions?: string | Record<string, unknown> | null;
}
/** How the WebAssembly runtime is located and shared; accepted by `Suzume.create` and `version`. */
export interface RuntimeOptions {
    /** URL or path of `suzume.wasm`, for bundlers that move it */
    wasmPath?: string;
    /** Create an isolated WASM runtime instead of sharing the cached module, default: false */
    freshWasmModule?: boolean;
}
/** A part-of-speech label as {@link Morpheme.pos} and {@link Tag.pos} print it. */
export type PosLabel = 'NOUN' | 'PRON' | 'VERB' | 'ADJ' | 'ADV' | 'PARTICLE' | 'AUX' | 'CONJ' | 'DET' | 'PREFIX' | 'SUFFIX' | 'INTJ' | 'SYMBOL' | 'OTHER';
/**
 * Morpheme - A single token produced by analysis
 */
export interface Morpheme {
    /** Surface form (as it appears in the text) */
    readonly surface: string;
    /** Part of speech (English label) */
    readonly pos: PosLabel;
    /** Base (dictionary) form */
    readonly baseForm: string;
    /** Part of speech (Japanese) */
    readonly posJa: string;
    /** Conjugation type (Japanese, e.g., "一段", "五段・カ行") - null for non-conjugating words */
    readonly conjType: string | null;
    /** Conjugation form (Japanese, e.g., "連用形", "終止形") - null for non-conjugating words */
    readonly conjForm: string | null;
    /** Stable extended POS code (e.g., "VERB_連用", "AUX_過去") */
    readonly extendedPos: string;
    /** Start Unicode code-point offset in normalized text */
    readonly start: number;
    /** End Unicode code-point offset in normalized text */
    readonly end: number;
    /** Start JavaScript UTF-16 offset, suitable for normalizedText.slice() */
    readonly startUtf16: number;
    /** End JavaScript UTF-16 offset, suitable for normalizedText.slice() */
    readonly endUtf16: number;
    /** True if matched from a user dictionary */
    readonly isUserDict: boolean;
    /** True if the morpheme is a formal noun */
    readonly isFormalNoun: boolean;
    /** True if the morpheme is low information for tag generation */
    readonly isLowInfo: boolean;
    /** True if generated as an unknown word */
    readonly isUnknown: boolean;
    /** True if matched from any dictionary */
    readonly isFromDictionary: boolean;
    /** Candidate score/cost */
    readonly score: number;
}
/** Normalized input together with its morphemes. */
export interface AnalysisResult {
    readonly normalizedText: string;
    readonly morphemes: readonly Morpheme[];
}
/**
 * Tag entry with POS information
 */
export interface Tag {
    /** Tag text (surface or base form) */
    readonly tag: string;
    /** Part of speech (English label) */
    readonly pos: PosLabel;
}
/** A part of speech `posFilter` can select: the labels {@link Tag.pos} prints, case-sensitive. */
export type TagPosLabel = 'NOUN' | 'VERB' | 'ADJ' | 'ADV' | 'PARTICLE' | 'AUX';
/**
 * Options for tag generation
 */
export interface TagOptions {
    /**
     * Parts of speech to keep: one label or an array of labels. `NOUN` also
     * keeps pronouns (`PRON`). Naming `PARTICLE` or `AUX` keeps those tags
     * although `excludeParticles` and `excludeAuxiliaries` default to true.
     * Absent, null or an empty array keeps every part of speech.
     */
    posFilter?: TagPosLabel | readonly TagPosLabel[] | null;
    /** Exclude basic/common words whose base form is hiragana only (default: false) */
    excludeBasic?: boolean;
    /** Use the base form instead of the surface form (default: true) */
    useBaseForm?: boolean;
    /** Minimum tag length in characters (default: 2) */
    minLength?: number;
    /** Maximum number of tags, 0 for unlimited (default: 0) */
    maxTags?: number;
    /** Exclude particles (default: true) */
    excludeParticles?: boolean;
    /** Exclude auxiliaries (default: true) */
    excludeAuxiliaries?: boolean;
    /** Exclude formal nouns (default: true) */
    excludeFormalNouns?: boolean;
    /** Exclude low information words (default: true) */
    excludeLowInfo?: boolean;
    /** Remove duplicate tags (default: true) */
    removeDuplicates?: boolean;
}
/**
 * Suzume instance for Japanese tokenization.
 *
 * Every call on an instance is synchronous and runs to completion, so one
 * instance can be shared freely within a JavaScript thread. A worker needs its
 * own instance, since a WebAssembly module belongs to the thread that loaded it.
 *
 * Error contract note: under the WebAssembly build, a memory-allocation failure
 * aborts the module rather than returning NULL, so the allocation-failure path
 * (an `Expected` error in C++, a `SuzumeError` in Python) is unreachable here.
 */
export declare class Suzume {
    private module;
    private handle;
    private cleanupRef;
    private readonly _posLabels;
    private readonly _posJapaneseLabels;
    private readonly _conjugationTypeLabels;
    private readonly _conjugationFormLabels;
    private readonly _extendedPosLabels;
    private unregisterToken;
    private constructor();
    /**
     * Create a new Suzume instance
     *
     * @param options - Optional configuration options; unknown keys are ignored
     * @returns Promise resolving to Suzume instance
     * @throws {SuzumeError} InvalidInput for an invalid option (before the module
     *   loads), Internal when the WASM module fails to load, or the native code
     *   and text when the library rejects the configuration
     */
    static create(options?: SuzumeOptions & RuntimeOptions): Promise<Suzume>;
    /**
     * Analyze Japanese text into morphemes
     *
     * @param text - Japanese text
     * @returns The morphemes, in text order
     * @throws {SuzumeError} InvalidInput for a non-string or an unpaired surrogate,
     *   or after {@link destroy}
     */
    analyze(text: string): readonly Morpheme[];
    /**
     * Current analysis mode for this instance.
     *
     * @throws {SuzumeError} InvalidInput after {@link destroy}
     */
    get mode(): AnalysisMode;
    /**
     * Change analysis mode without reloading dictionaries.
     *
     * @throws {SuzumeError} InvalidInput for a name other than normal, search or
     *   split, or after {@link destroy}
     */
    set mode(value: AnalysisMode);
    /**
     * Analyze text and return the exact normalized text used for offsets.
     *
     * @throws {SuzumeError} as {@link analyze}
     */
    analyzeWithNormalizedText(text: string): AnalysisResult;
    /**
     * Generate tags from Japanese text
     *
     * @param text - Japanese text
     * @param options - Optional tag generation options; unknown keys are ignored
     * @returns The tags with their POS labels
     * @throws {SuzumeError} InvalidInput for an invalid text or option, or after
     *   {@link destroy}
     */
    generateTags(text: string, options?: TagOptions): readonly Tag[];
    /**
     * Add entries from tab-separated dictionary text. Loads are additive; a
     * failed load leaves earlier dictionaries installed.
     *
     * @param data - Rows of `surface<TAB>POS[<TAB>conj_type][<TAB>base_form]`, as
     *   text or as its UTF-8 bytes (bytes that are not UTF-8 fail with the
     *   library's own parse error)
     * @returns The number of installed entries (always at least 1)
     * @throws {SuzumeError} with the native code and text when the source cannot
     *   be loaded (an empty or entry-less source included), InvalidInput for
     *   anything but a string or a Uint8Array, or after {@link destroy}
     */
    loadUserDictionary(data: string | Uint8Array): number;
    /**
     * Add a compiled binary dictionary (.dic) as a user dictionary.
     *
     * @param data - Binary dictionary bytes
     * @returns The number of installed entries (always at least 1)
     * @throws {SuzumeError} DictionaryLoadFailed with the native text when the
     *   bytes cannot be loaded, InvalidInput for a non-Uint8Array, or after
     *   {@link destroy}
     */
    loadBinaryDictionary(data: Uint8Array): number;
    /**
     * Remove caller-loaded dictionaries while retaining the bundled user dictionary.
     *
     * @throws {SuzumeError} after {@link destroy}
     */
    clearUserDictionaries(): void;
    /**
     * Current WebAssembly linear-memory size in bytes.
     *
     * @throws {SuzumeError} after {@link destroy}
     */
    wasmMemoryBytes(): number;
    /**
     * Dictionary-loading, parsing, and scorer-configuration diagnostics; empty when there are none.
     *
     * @throws {SuzumeError} after {@link destroy}
     */
    get dictionaryWarnings(): readonly string[];
    /**
     * Whether the bundled L2 core dictionary is loaded.
     *
     * @throws {SuzumeError} after {@link destroy}
     */
    get hasCoreDictionary(): boolean;
    /**
     * Destroy this analyzer handle. The shared WASM runtime remains cached for
     * other and future Suzume instances.
     */
    destroy(): void;
    private ensureAlive;
    /** Copy `data` into WASM memory for the duration of `body`. */
    private withBytes;
    /** Pass an already validated string to `body` as UTF-8 in WASM memory. */
    private withUtf8;
    private consumeTags;
    private parseResult;
    private posLabel;
    private posJapaneseLabel;
    private conjugationTypeLabel;
    private conjugationFormLabel;
    private extendedPosLabel;
    private cachedLabel;
}
/**
 * Return the package version without creating an analyzer handle.
 *
 * @throws {SuzumeError} Internal when the WASM module fails to load
 */
export declare function version(options?: RuntimeOptions): Promise<string>;
