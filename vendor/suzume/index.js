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
import { C_LAYOUTS } from './abi_layout.js';
import { decodeAnalysisResult, decodeTags, heapBytes } from './decode.js';
/**
 * Error categories carried by {@link SuzumeError.code}. Values 0-7 mirror the
 * C ABI's `SUZUME_ERROR_*`; `Unknown` (255) is reserved for bindings and is
 * what any other value maps to.
 */
export const ErrorCode = Object.freeze({
    Success: 0,
    InvalidUtf8: 1,
    DictionaryLoadFailed: 2,
    FileNotFound: 3,
    Parse: 4,
    OutOfMemory: 5,
    InvalidInput: 6,
    Internal: 7,
    Unknown: 255,
});
const ERROR_CODE_VALUES = new Set(Object.values(ErrorCode));
/**
 * Every error this package throws: invalid input (`code` InvalidInput, a
 * message naming the option and the accepted values), use after `destroy()`,
 * and native failures, whose message is the library's own text.
 */
export class SuzumeError extends Error {
    /**
     * @param code - any number; values outside {@link ErrorCode} become `ErrorCode.Unknown`
     */
    constructor(message, code = ErrorCode.Internal, options) {
        super(message);
        this.name = 'SuzumeError';
        this.code = ERROR_CODE_VALUES.has(code) ? code : ErrorCode.Unknown;
        if (options?.operation !== undefined) {
            this.operation = options.operation;
        }
        if (options !== undefined && 'cause' in options) {
            this.cause = options.cause;
        }
    }
}
const RELEASED_MESSAGE = 'Suzume instance has been released';
const MAX_SIZE_OPTION = 0xffffffff;
/** Render a rejected value the same way in every binding. */
function renderValue(value) {
    if (typeof value === 'string') {
        return JSON.stringify(value);
    }
    if (typeof value === 'number' || typeof value === 'boolean' || value === undefined) {
        return String(value);
    }
    if (value === null) {
        return 'null';
    }
    if (Array.isArray(value)) {
        return 'array';
    }
    if (typeof value === 'object') {
        return 'object';
    }
    return 'value';
}
function invalidInput(operation, message, cause) {
    return new SuzumeError(message, ErrorCode.InvalidInput, cause === undefined ? { operation } : { operation, cause });
}
/** The snake_case spelling every binding uses in messages (`preserveVu` -> `preserve_vu`). */
function messageName(name) {
    return name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}
const modulePromises = new Map();
async function instantiateModule(wasmPath, freshWasmModule) {
    const createModule = await import('./suzume.js');
    const moduleOptions = {};
    if (wasmPath) {
        moduleOptions.locateFile = (path) => (path.endsWith('.wasm') ? wasmPath : path);
    }
    if (freshWasmModule) {
        return createModule.default(moduleOptions);
    }
    const key = wasmPath ?? '';
    const cached = modulePromises.get(key);
    if (cached) {
        return cached;
    }
    const pending = createModule.default(moduleOptions);
    modulePromises.set(key, pending);
    try {
        return await pending;
    }
    catch (error) {
        modulePromises.delete(key);
        throw error;
    }
}
const ANALYSIS_MODE_CODES = {
    normal: 0,
    search: 1,
    split: 2,
};
const ANALYSIS_MODE_NAMES = Object.fromEntries(Object.keys(ANALYSIS_MODE_CODES).map((name) => [
    ANALYSIS_MODE_CODES[name],
    name,
]));
// Keep the binding's public defaults explicit so CI can compare them with the
// C ABI initializer. Values are consumed below rather than duplicated there.
const EXTENDED_OPTION_DEFAULTS = {
    preserveVu: true,
    preserveCase: true,
    preserveSymbols: false,
    mode: 'normal',
    lemmatize: true,
    mergeCompounds: false,
    skipBundledUserDictionary: false,
    skipCoreDictionary: false,
    skipEnvConfig: false,
    reportScorerConfig: false,
    scorerOptions: null,
};
/** Look up a caller-supplied name in a table, ignoring inherited keys such as `constructor`. */
function ownEntry(table, key) {
    return Object.getOwnPropertyDescriptor(table, key)?.value;
}
/** Validate a tag option that the C struct stores as a 32-bit `size_t`; -0 becomes 0. */
function sizeOption(operation, name, value) {
    if (typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < 0 ||
        value > MAX_SIZE_OPTION) {
        throw invalidInput(operation, `invalid ${messageName(name)}: ${renderValue(value)} (expected an integer from 0 to ${MAX_SIZE_OPTION})`);
    }
    return value + 0;
}
function modeCode(operation, mode) {
    const code = typeof mode === 'string' ? ownEntry(ANALYSIS_MODE_CODES, mode) : undefined;
    if (code === undefined) {
        throw invalidInput(operation, `invalid mode: ${renderValue(mode)} (expected one of: ${Object.keys(ANALYSIS_MODE_CODES).join(', ')})`);
    }
    return code;
}
function booleanOption(operation, name, value) {
    if (value !== undefined && typeof value !== 'boolean') {
        throw invalidInput(operation, `invalid ${messageName(name)}: ${renderValue(value)} (expected a boolean)`);
    }
}
function stringArgument(operation, name, value) {
    if (typeof value !== 'string') {
        throw invalidInput(operation, `invalid ${name}: ${renderValue(value)} (expected a string)`);
    }
    return value;
}
/** Serialize `scorerOptions` to the JSON text the C struct carries, or null when absent. */
function scorerOptionsJson(value) {
    if (value === undefined || value === null) {
        return null;
    }
    let json;
    if (typeof value === 'string') {
        json = value;
    }
    else {
        try {
            // JSON.stringify escapes a lone surrogate as ASCII, so check each key and string first.
            json = JSON.stringify(value, (key, member) => {
                assertWellFormedUtf16('create', 'scorer_options', key);
                if (typeof member === 'string') {
                    assertWellFormedUtf16('create', 'scorer_options', member);
                }
                else if (member === undefined ||
                    (typeof member === 'number' && !Number.isFinite(member))) {
                    // JSON.stringify would write null or drop the member; JSON has no such value.
                    throw invalidInput('create', 'invalid scorer_options: not serializable as JSON');
                }
                return member;
            });
        }
        catch (error) {
            if (error instanceof SuzumeError) {
                throw error;
            }
            throw invalidInput('create', 'invalid scorer_options: not serializable as JSON', error);
        }
    }
    assertWellFormedUtf16('create', 'scorer_options', json);
    if (json.includes('\0')) {
        throw invalidInput('create', 'invalid scorer_options: contains a NUL character');
    }
    return json;
}
// Boolean options in C struct field order, split where `mode` sits between them;
// options are validated in this order so every binding reports the same one first.
const EXTENDED_BOOL_FIELDS_BEFORE_MODE = ['preserveVu', 'preserveCase', 'preserveSymbols'];
const EXTENDED_BOOL_FIELDS_AFTER_MODE = [
    'lemmatize',
    'mergeCompounds',
    'skipBundledUserDictionary',
    'skipCoreDictionary',
    'reportScorerConfig',
    'skipEnvConfig',
];
const EXTENDED_BOOL_FIELDS = [
    ...EXTENDED_BOOL_FIELDS_BEFORE_MODE,
    ...EXTENDED_BOOL_FIELDS_AFTER_MODE,
];
// As with construction options, this is checked against suzume_init_tag_options.
const TAG_OPTION_DEFAULTS = {
    posFilter: 0,
    excludeBasic: false,
    useBaseForm: true,
    minLength: 2,
    maxTags: 0,
    excludeParticles: true,
    excludeAuxiliaries: true,
    excludeFormalNouns: true,
    excludeLowInfo: true,
    removeDuplicates: true,
};
// Boolean tag options in C struct field order, split where the size fields sit between them.
const TAG_BOOL_FIELDS_BEFORE_SIZES = ['excludeBasic', 'useBaseForm'];
const TAG_BOOL_FIELDS_AFTER_SIZES = [
    'excludeParticles',
    'excludeAuxiliaries',
    'excludeFormalNouns',
    'excludeLowInfo',
    'removeDuplicates',
];
const TAG_BOOL_FIELDS = [...TAG_BOOL_FIELDS_BEFORE_SIZES, ...TAG_BOOL_FIELDS_AFTER_SIZES];
// Each name's native SUZUME_TAG_POS_* bit.
const TAG_POS_FILTER_BITS = {
    NOUN: 1,
    VERB: 2,
    ADJ: 4,
    ADV: 8,
    PARTICLE: 16,
    AUX: 32,
};
/** Write each (already validated) boolean field as one heap byte, falling back to its default when unset. */
function writeBoolFields(heap, structPtr, layout, fields, options, defaults) {
    for (const field of fields) {
        heap[structPtr + layout[field]] = (options[field] ?? defaults[field]) ? 1 : 0;
    }
}
/** Read a native C string; a NULL pointer and an empty string both mean "missing". */
function nativeString(module, pointer) {
    if (pointer === 0) {
        return undefined;
    }
    const value = module.UTF8ToString(pointer);
    return value === '' ? undefined : value;
}
/**
 * Build the error for a native call that reported failure: the library's own
 * text and code, or `<operation> failed` when it left no text. A failure whose
 * code reads Success is the library breaking its contract, i.e. Internal.
 */
function nativeError(module, operation) {
    const code = module._suzume_last_error_code();
    const fallback = `${operation} failed`;
    if (code === ErrorCode.Success) {
        return new SuzumeError(fallback, ErrorCode.Internal, { operation });
    }
    const text = nativeString(module, module._suzume_last_error());
    return new SuzumeError(text ?? fallback, code, { operation });
}
function readVersion(module) {
    return module.UTF8ToString(module._suzume_version());
}
/** Instantiate the WASM runtime, reporting a load failure as an Internal error of `operation`. */
async function loadModule(operation, wasmPath, freshWasmModule) {
    try {
        return await instantiateModule(wasmPath, freshWasmModule);
    }
    catch (error) {
        const text = error instanceof Error ? error.message : '';
        return Promise.reject(new SuzumeError(text || `${operation} failed`, ErrorCode.Internal, {
            operation,
            cause: error,
        }));
    }
}
/** The native bitmask for a label or an array of labels; absent or null selects every POS. */
function tagPosFilter(value) {
    if (value === undefined || value === null) {
        return 0;
    }
    const names = Array.isArray(value) ? value : [value];
    let filter = 0;
    for (const name of names) {
        const bit = typeof name === 'string' ? ownEntry(TAG_POS_FILTER_BITS, name) : undefined;
        if (bit === undefined) {
            throw invalidInput('generate_tags', `invalid pos_filter: ${renderValue(name)} (expected one of: ${Object.keys(TAG_POS_FILTER_BITS).join(', ')})`);
        }
        filter |= bit;
    }
    return filter;
}
const registry = new FinalizationRegistry((ref) => {
    if (ref.handle !== 0) {
        ref.module._suzume_destroy(ref.handle);
        ref.handle = 0;
    }
});
/** Validate `value` as the string argument `name`: a string with a UTF-8 encoding. */
function utf8Argument(operation, name, value) {
    const text = stringArgument(operation, name, value);
    assertWellFormedUtf16(operation, name, text);
    return text;
}
/** Rejects an unpaired surrogate, which has no UTF-8 encoding, as invalid input named `name`. */
function assertWellFormedUtf16(operation, name, value) {
    for (let idx = 0; idx < value.length; idx++) {
        const codeUnit = value.charCodeAt(idx);
        if (codeUnit < 0xd800 || codeUnit > 0xdfff) {
            continue;
        }
        if (codeUnit <= 0xdbff) {
            // charCodeAt past the end is NaN, which no range test admits.
            const next = value.charCodeAt(idx + 1);
            if (next >= 0xdc00 && next <= 0xdfff) {
                idx++;
                continue;
            }
        }
        throw invalidInput(operation, `invalid ${name}: contains an unpaired surrogate`);
    }
}
/**
 * Copy a well-formed string into freshly malloc'd NUL-terminated UTF-8; the
 * caller frees `pointer`. `payloadByteLength` excludes the trailing NUL.
 */
function allocUtf8(module, value) {
    const payloadByteLength = module.lengthBytesUTF8(value);
    const bufferSize = payloadByteLength + 1;
    const pointer = module._malloc(bufferSize);
    try {
        module.stringToUTF8(value, pointer, bufferSize);
    }
    catch (error) {
        module._free(pointer);
        throw error;
    }
    return { pointer, payloadByteLength };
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
export class Suzume {
    constructor(module, handle) {
        this._posLabels = new Map();
        this._posJapaneseLabels = new Map();
        this._conjugationTypeLabels = new Map();
        this._conjugationFormLabels = new Map();
        this._extendedPosLabels = new Map();
        this.unregisterToken = {};
        this.module = module;
        this.handle = handle;
        this.cleanupRef = { module, handle };
        registry.register(this, this.cleanupRef, this.unregisterToken);
    }
    /**
     * Create a new Suzume instance
     *
     * @param options - Optional configuration options; unknown keys are ignored
     * @returns Promise resolving to Suzume instance
     * @throws {SuzumeError} InvalidInput for an invalid option (before the module
     *   loads), Internal when the WASM module fails to load, or the native code
     *   and text when the library rejects the configuration
     */
    static async create(options) {
        for (const field of EXTENDED_BOOL_FIELDS_BEFORE_MODE) {
            booleanOption('create', field, options?.[field]);
        }
        const modeValue = options?.mode === undefined ? EXTENDED_OPTION_DEFAULTS.mode : options.mode;
        const mode = modeCode('create', modeValue);
        for (const field of EXTENDED_BOOL_FIELDS_AFTER_MODE) {
            booleanOption('create', field, options?.[field]);
        }
        const scorerJson = scorerOptionsJson(options?.scorerOptions);
        const wasmPath = options?.wasmPath;
        const module = await loadModule('create', wasmPath, options?.freshWasmModule === true);
        let handle;
        if (options &&
            (EXTENDED_BOOL_FIELDS.some((field) => options[field] !== undefined) ||
                options.mode !== undefined ||
                scorerJson !== null)) {
            // Create with options
            const layout = C_LAYOUTS.options;
            const OPTIONS_SIZE = layout.size;
            const optionsPtr = module._malloc(OPTIONS_SIZE);
            let scorerOptionsPtr = 0;
            try {
                // _malloc hands back uninitialized heap, so seed the struct with the C
                // defaults before overriding fields. Every field below is written today,
                // but a field added to the C struct would otherwise be read as garbage.
                module._suzume_init_options(optionsPtr);
                const heap = heapBytes(module);
                heap[optionsPtr + layout.mode] = mode;
                writeBoolFields(heap, optionsPtr, layout, EXTENDED_BOOL_FIELDS, options, EXTENDED_OPTION_DEFAULTS);
                if (scorerJson !== null) {
                    scorerOptionsPtr = allocUtf8(module, scorerJson).pointer;
                    module.HEAPU32[(optionsPtr + layout.scorerOptionsJson) >> 2] = scorerOptionsPtr;
                }
                handle = module._suzume_create_with_options(optionsPtr);
            }
            finally {
                if (scorerOptionsPtr !== 0) {
                    module._free(scorerOptionsPtr);
                }
                module._free(optionsPtr);
            }
        }
        else {
            // Create with default options
            handle = module._suzume_create();
        }
        if (handle === 0) {
            throw nativeError(module, 'create');
        }
        return new Suzume(module, handle);
    }
    /**
     * Analyze Japanese text into morphemes
     *
     * @param text - Japanese text
     * @returns The morphemes, in text order
     * @throws {SuzumeError} InvalidInput for a non-string or an unpaired surrogate,
     *   or after {@link destroy}
     */
    analyze(text) {
        return this.analyzeWithNormalizedText(text).morphemes;
    }
    /**
     * Current analysis mode for this instance.
     *
     * @throws {SuzumeError} InvalidInput after {@link destroy}
     */
    get mode() {
        this.ensureAlive('mode');
        const mode = ANALYSIS_MODE_NAMES[this.module._suzume_mode(this.handle)];
        if (mode === undefined) {
            throw nativeError(this.module, 'mode');
        }
        return mode;
    }
    /**
     * Change analysis mode without reloading dictionaries.
     *
     * @throws {SuzumeError} InvalidInput for a name other than normal, search or
     *   split, or after {@link destroy}
     */
    set mode(value) {
        this.ensureAlive('mode');
        if (this.module._suzume_set_mode(this.handle, modeCode('mode', value)) !== 1) {
            throw nativeError(this.module, 'mode');
        }
    }
    /**
     * Analyze text and return the exact normalized text used for offsets.
     *
     * @throws {SuzumeError} as {@link analyze}
     */
    analyzeWithNormalizedText(text) {
        this.ensureAlive('analyze');
        return this.withUtf8(utf8Argument('analyze', 'text', text), (textPtr, textByteLength) => {
            const resultPtr = this.module._suzume_analyze_n(this.handle, textPtr, textByteLength);
            if (resultPtr === 0) {
                throw nativeError(this.module, 'analyze');
            }
            try {
                return this.parseResult(resultPtr);
            }
            finally {
                this.module._suzume_result_free(resultPtr);
            }
        });
    }
    /**
     * Generate tags from Japanese text
     *
     * @param text - Japanese text
     * @param options - Optional tag generation options; unknown keys are ignored
     * @returns The tags with their POS labels
     * @throws {SuzumeError} InvalidInput for an invalid text or option, or after
     *   {@link destroy}
     */
    generateTags(text, options) {
        this.ensureAlive('generate_tags');
        const validText = utf8Argument('generate_tags', 'text', text);
        let posFilter = 0;
        let minLength = TAG_OPTION_DEFAULTS.minLength;
        let maxTags = TAG_OPTION_DEFAULTS.maxTags;
        if (options) {
            posFilter = tagPosFilter(options.posFilter);
            for (const field of TAG_BOOL_FIELDS_BEFORE_SIZES) {
                booleanOption('generate_tags', field, options[field]);
            }
            if (options.minLength !== undefined) {
                minLength = sizeOption('generate_tags', 'minLength', options.minLength);
            }
            if (options.maxTags !== undefined) {
                maxTags = sizeOption('generate_tags', 'maxTags', options.maxTags);
            }
            for (const field of TAG_BOOL_FIELDS_AFTER_SIZES) {
                booleanOption('generate_tags', field, options[field]);
            }
        }
        return this.withUtf8(validText, (textPtr, textByteLength) => {
            if (options) {
                const optionsPtr = this.module._malloc(C_LAYOUTS.tagOptions.size);
                try {
                    // Same reason as create(): seed the C defaults into freshly malloc'd
                    // memory, including the struct padding the field writes never touch.
                    this.module._suzume_init_tag_options(optionsPtr);
                    const heapU32 = this.module.HEAPU32;
                    const heapU8 = heapBytes(this.module);
                    const layout = C_LAYOUTS.tagOptions;
                    heapU8[optionsPtr + layout.posFilter] = posFilter & 0xff;
                    heapU32[(optionsPtr + layout.minLength) >> 2] = minLength;
                    heapU32[(optionsPtr + layout.maxTags) >> 2] = maxTags;
                    writeBoolFields(heapU8, optionsPtr, layout, TAG_BOOL_FIELDS, options, TAG_OPTION_DEFAULTS);
                    return this.consumeTags(this.module._suzume_generate_tags_with_options_n(this.handle, textPtr, textByteLength, optionsPtr));
                }
                finally {
                    this.module._free(optionsPtr);
                }
            }
            return this.consumeTags(this.module._suzume_generate_tags_n(this.handle, textPtr, textByteLength));
        });
    }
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
    loadUserDictionary(data) {
        this.ensureAlive('load_user_dictionary');
        const load = (dataPtr, dataByteLength) => this.module._suzume_load_user_dictionary(this.handle, dataPtr, dataByteLength);
        let installed;
        if (data instanceof Uint8Array) {
            installed = this.withBytes(data, load);
        }
        else if (typeof data === 'string') {
            installed = this.withUtf8(utf8Argument('load_user_dictionary', 'dictionary', data), load);
        }
        else {
            throw invalidInput('load_user_dictionary', `invalid dictionary: ${renderValue(data)} (expected a string or binary data)`);
        }
        if (installed === 0) {
            throw nativeError(this.module, 'load_user_dictionary');
        }
        return installed;
    }
    /**
     * Add a compiled binary dictionary (.dic) as a user dictionary.
     *
     * @param data - Binary dictionary bytes
     * @returns The number of installed entries (always at least 1)
     * @throws {SuzumeError} DictionaryLoadFailed with the native text when the
     *   bytes cannot be loaded, InvalidInput for a non-Uint8Array, or after
     *   {@link destroy}
     */
    loadBinaryDictionary(data) {
        this.ensureAlive('load_binary_dictionary');
        if (!(data instanceof Uint8Array)) {
            throw invalidInput('load_binary_dictionary', `invalid dictionary: ${renderValue(data)} (expected binary data)`);
        }
        const installed = this.withBytes(data, (dataPtr, dataByteLength) => this.module._suzume_load_binary_dictionary(this.handle, dataPtr, dataByteLength));
        if (installed === 0) {
            throw nativeError(this.module, 'load_binary_dictionary');
        }
        return installed;
    }
    /**
     * Remove caller-loaded dictionaries while retaining the bundled user dictionary.
     *
     * @throws {SuzumeError} after {@link destroy}
     */
    clearUserDictionaries() {
        this.ensureAlive('clear_user_dictionaries');
        if (this.module._suzume_clear_user_dictionaries(this.handle) !== 1) {
            throw nativeError(this.module, 'clear_user_dictionaries');
        }
    }
    /**
     * Current WebAssembly linear-memory size in bytes.
     *
     * @throws {SuzumeError} after {@link destroy}
     */
    wasmMemoryBytes() {
        this.ensureAlive('wasm_memory_bytes');
        return this.module.HEAPU32.buffer.byteLength;
    }
    /**
     * Dictionary-loading, parsing, and scorer-configuration diagnostics; empty when there are none.
     *
     * @throws {SuzumeError} after {@link destroy}
     */
    get dictionaryWarnings() {
        this.ensureAlive('dictionary_warnings');
        const count = this.module._suzume_dictionary_warning_count(this.handle);
        const warnings = [];
        for (let idx = 0; idx < count; idx++) {
            const warning = nativeString(this.module, this.module._suzume_dictionary_warning(this.handle, idx));
            if (warning !== undefined) {
                warnings.push(warning);
            }
        }
        return warnings;
    }
    /**
     * Whether the bundled L2 core dictionary is loaded.
     *
     * @throws {SuzumeError} after {@link destroy}
     */
    get hasCoreDictionary() {
        this.ensureAlive('has_core_dictionary');
        return this.module._suzume_has_core_dictionary(this.handle) === 1;
    }
    /**
     * Destroy this analyzer handle. The shared WASM runtime remains cached for
     * other and future Suzume instances.
     */
    destroy() {
        if (this.handle !== 0) {
            registry.unregister(this.unregisterToken);
            this.module._suzume_destroy(this.handle);
            this.handle = 0;
            this.cleanupRef.handle = 0;
        }
    }
    ensureAlive(operation) {
        if (this.handle === 0) {
            throw new SuzumeError(RELEASED_MESSAGE, ErrorCode.InvalidInput, { operation });
        }
    }
    /** Copy `data` into WASM memory for the duration of `body`. */
    withBytes(data, body) {
        const pointer = this.module._malloc(data.byteLength);
        try {
            heapBytes(this.module).set(data, pointer);
            return body(pointer, data.byteLength);
        }
        finally {
            this.module._free(pointer);
        }
    }
    /** Pass an already validated string to `body` as UTF-8 in WASM memory. */
    withUtf8(text, body) {
        const { pointer, payloadByteLength } = allocUtf8(this.module, text);
        try {
            return body(pointer, payloadByteLength);
        }
        finally {
            this.module._free(pointer);
        }
    }
    consumeTags(tagsPtr) {
        if (tagsPtr === 0) {
            throw nativeError(this.module, 'generate_tags');
        }
        try {
            return decodeTags(this.module, tagsPtr, (code) => this.posLabel(code));
        }
        finally {
            this.module._suzume_tags_free(tagsPtr);
        }
    }
    // Parse suzume_result_t structure from WASM memory
    parseResult(resultPtr) {
        return decodeAnalysisResult(this.module, resultPtr, (code) => this.conjugationTypeLabel(code), (code) => this.conjugationFormLabel(code), (code) => this.extendedPosLabel(code), (code) => this.posLabel(code), (code) => this.posJapaneseLabel(code));
    }
    posLabel(code) {
        // The native table holds exactly the PosLabel members, and 'OTHER' for any other code.
        return this.cachedLabel(this._posLabels, this.module._suzume_pos_label, code, 'OTHER');
    }
    posJapaneseLabel(code) {
        return this.cachedLabel(this._posJapaneseLabels, this.module._suzume_pos_label_ja, code, 'その他');
    }
    conjugationTypeLabel(code) {
        return this.cachedLabel(this._conjugationTypeLabels, this.module._suzume_conjugation_type_label, code, null);
    }
    conjugationFormLabel(code) {
        return this.cachedLabel(this._conjugationFormLabels, this.module._suzume_conjugation_form_label, code, null);
    }
    extendedPosLabel(code) {
        return this.cachedLabel(this._extendedPosLabels, this.module._suzume_extended_pos_label, code, 'UNKNOWN');
    }
    cachedLabel(cache, nativeLabel, code, fallback) {
        const cached = cache.get(code);
        if (cached !== undefined) {
            return cached;
        }
        const native = nativeString(this.module, nativeLabel(code));
        const label = native === undefined ? fallback : native;
        cache.set(code, label);
        return label;
    }
}
/**
 * Return the package version without creating an analyzer handle.
 *
 * @throws {SuzumeError} Internal when the WASM module fails to load
 */
export async function version(options) {
    const module = await loadModule('version', options?.wasmPath, options?.freshWasmModule === true);
    return readVersion(module);
}
