import { hasKanji, toHiragana } from './align.js';

let graphemes;
const segment = (text) => [...(graphemes ||= new Intl.Segmenter('ja', { granularity: 'grapheme' })).segment(text)];

export function originalOffsets(original, normalized) {
  if (original === normalized) return new Map(Array.from({ length: original.length + 1 }, (_, i) => [i, i]));
  const offsets = new Map([[0, 0]]);
  let rebuilt = '';
  for (const { segment: part, index } of segment(original)) {
    offsets.set(rebuilt.length, index);
    rebuilt += part.normalize('NFKC');
    offsets.set(rebuilt.length, index + part.length);
  }
  return rebuilt === normalized ? offsets : null;
}

const identity = { start: (i) => i, end: (i) => i };
const RESYNC = [];
for (let total = 1; total <= 8; total++) for (let skip = 0; skip <= total; skip++) RESYNC.push([skip, total - skip]);

/**
 * Maps analyzer offsets back to the original text. The analyzer may normalize
 * beyond per-grapheme NFKC (collapsing ーー, dropping zero-width characters);
 * such regions are left unmapped so only the tokens touching them lose their
 * reading, instead of the whole text.
 */
export function offsetMaps(original, normalized) {
  if (original === normalized) return identity;
  const strict = originalOffsets(original, normalized);
  if (strict) return { start: (i) => strict.get(i), end: (i) => strict.get(i) };
  const parts = segment(original).map(({ segment: part, index }) => ({ text: part.normalize('NFKC'), start: index, end: index + part.length }));
  const starts = new Map([[0, 0]]);
  const ends = new Map([[0, 0]]);
  const matches = (i, p) => i === parts.length ? p === normalized.length : normalized.startsWith(parts[i].text, p);
  let i = 0;
  let p = 0;
  while (i < parts.length) {
    if (matches(i, p)) {
      starts.set(p, parts[i].start);
      p += parts[i].text.length;
      ends.set(p, parts[i].end);
      i++;
      continue;
    }
    // Skip the fewest source and analyzer characters that restore agreement.
    const step = RESYNC.find(([di, dp]) => i + di <= parts.length && p + dp <= normalized.length && matches(i + di, p + dp)
      && (i + di === parts.length || matches(i + di + 1, p + dp + parts[i + di].text.length)));
    if (!step) break;
    // Skipped characters stay unmapped: a token ending before the gap keeps its
    // earlier end, and the next match records a later start for this boundary.
    i += step[0];
    p += step[1];
  }
  return { start: (n) => starts.get(n), end: (n) => ends.get(n) };
}
function matchesPOS(tags, pos) {
  if (pos === 'VERB') return tags.some((tag) => /^v[1-5ks]/.test(tag));
  if (pos === 'ADJ') return tags.some((tag) => tag.startsWith('adj'));
  if (pos === 'NOUN') return tags.some((tag) => /^(n($|-)|vs|adj-na)/.test(tag));
  if (pos === 'ADV') return tags.some((tag) => tag.startsWith('adv'));
  if (pos === 'PRON') return tags.includes('pn');
  return true;
}
export function inflectReading(base, surface, reading, tags) {
  const match = base.match(/^(.*[\p{Script=Han}々〆])([ぁ-ゖ]*)$/u);
  if (!match || !surface.startsWith(match[1])) return null;
  const [, stem, ending] = match;
  const suffix = surface.slice(stem.length);
  if (!/^[ぁ-ゖ]*$/u.test(suffix) || !reading.endsWith(ending)) return null;
  // Irregular kanji stems change pronunciation (来る -> 来た); do not guess them.
  if (tags.some((tag) => tag === 'vk' || tag === 'vs-s' || tag === 'v5r-i') || base === '良い' || base === '好い') return null;
  const valid = tags.some((tag) => {
    if (tag === 'v1' && ending.endsWith('る')) {
      const prefix = ending.slice(0, -1);
      return ['','る','れ','ろ','よ','よう','られ','られる','させ','させる'].some((tail) => suffix === prefix + tail);
    }
    if (tag.startsWith('v5')) {
      let row = { 'う': ['わ','い','う','え','お','っ'], 'く': ['か','き','く','け','こ','い'], 'ぐ': ['が','ぎ','ぐ','げ','ご','い'], 'す': ['さ','し','す','せ','そ'], 'つ': ['た','ち','つ','て','と','っ'], 'ぬ': ['な','に','ぬ','ね','の','ん'], 'ぶ': ['ば','び','ぶ','べ','ぼ','ん'], 'む': ['ま','み','む','め','も','ん'], 'る': ['ら','り','る','れ','ろ','っ'] }[ending.at(-1)];
      // 行く takes っ (行った, not 行いた); the literary ゆく has no standard っ form.
      if (tag === 'v5k-s') row = row?.map((tail) => tail === 'い' ? (reading.endsWith('ゆく') ? null : 'っ') : tail);
      // 問う and 乞う keep う before た/て (問うた), never っ.
      if (tag === 'v5u-s') row = row?.filter((tail) => tail !== 'っ');
      return row?.some((tail) => tail !== null && suffix === ending.slice(0, -1) + tail);
    }
    if (tag === 'adj-i' && ending.endsWith('い')) return ['い','く','けれ','かっ','かろ'].some((tail) => suffix === ending.slice(0, -1) + tail);
    return false;
  });
  return valid ? reading.slice(0, ending ? -ending.length : undefined) + suffix : null;
}
export function validateReadingPolicy(policy) {
  if (!['preferred', 'strict'].includes(policy)) throw new Error('readingPolicy must be "preferred" or "strict"');
}
export function resolveReading(token, dictionary, readingPolicy = 'preferred') {
  if (!hasKanji(token.surface)) return { reading: '', readingStatus: 'plain', candidates: [] };
  const inflected = ['VERB', 'ADJ'].includes(token.pos) && token.baseForm !== token.surface;
  const key = inflected ? token.baseForm : token.surface;
  const rows = Object.hasOwn(dictionary, key) ? dictionary[key] : [];
  const matched = rows.filter(([, tags]) => matchesPOS(tags, token.pos)).map(([reading, tags, priority = 0]) => {
    const kana = toHiragana(reading);
    return { reading: inflected ? inflectReading(key, token.surface, kana, tags) : kana, priority };
  }).filter((row) => row.reading);
  const candidates = [...new Set(matched.map((row) => row.reading))];
  const preferred = [...new Set(matched.filter((row) => row.priority === 1).map((row) => row.reading))];
  // A dictionary preference is not contextual disambiguation. Retain all
  // candidates for diagnostics and never break ties by dictionary order.
  const reading = candidates.length === 1 ? candidates[0] : readingPolicy === 'preferred' && preferred.length === 1 ? preferred[0] : '';
  return { reading, candidates,
    readingStatus: reading ? (candidates.length > 1 ? 'preferred' : inflected ? 'inflected' : 'dictionary') : candidates.length ? 'ambiguous' : 'unknown' };
}
