import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { JSDOM } from 'jsdom';
import { yomigana } from '../src/yomigana.js';
import { offsetMaps, inflectReading } from '../src/readings.js';
import { normalizeOverrides } from '../src/overrides.js';

function fixture(html, options = {}) {
  const document = new JSDOM(html).window.document;
  const requests = [];
  const provider = { async analyze(texts) {
    requests.push(texts);
    return texts.map((text) => [...text.matchAll(/[桜梅]/g)].map((match) => ({
      surface: match[0], reading: match[0] === '桜' ? 'さくら' : 'うめ', start: match.index, end: match.index + 1,
    })));
  } };
  const reader = new yomigana({ root: document.body, provider, ...options });
  return { document, reader, requests };
}
async function until(predicate) {
  const deadline = Date.now() + 10000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test('an attribute change refreshes only the changed subtree', async (t) => {
  const { document, reader } = fixture('<html lang="ja"><body><p id="a">桜</p><div id="menu"><p id="b">梅</p></div></body></html>');
  t.after(() => reader.destroy());
  await reader.annotate();
  reader.observe();
  const untouched = document.querySelector('#a ruby');
  assert.ok(untouched);
  document.querySelector('#menu').setAttribute('aria-hidden', 'true');
  await until(() => !document.querySelector('#b ruby'));
  assert.equal(document.querySelector('#a ruby'), untouched, 'unrelated ruby must not be rebuilt');
  assert.equal(document.querySelector('#b').textContent, '梅');
  document.querySelector('#menu').removeAttribute('aria-hidden');
  await until(() => document.querySelector('#b ruby'));
  assert.equal(document.querySelector('#a ruby'), untouched);
  // Attribute changes on the root or above still refresh everything.
  document.body.setAttribute('lang', 'en');
  await until(() => !document.querySelector('ruby'));
});

test('text nodes are analyzed in batches and the cache evicts least recently used', async () => {
  const paragraphs = Array.from({ length: 20 }, (_, i) => `<p>桜${i}。梅${i}</p>`).join('');
  const { document, reader, requests } = fixture(`<html lang="ja"><body>${paragraphs}</body></html>`, { cacheSize: 3 });
  await reader.annotate();
  assert.equal(document.querySelectorAll('ruby').length, 40);
  assert.equal(requests.length, 1, 'one provider request for a small document');
  assert.equal(requests[0].length, 40);
  assert.deepEqual([...reader.cache.keys()], ['梅18', '桜19。', '梅19']);
  reader.cache.clear();
  reader._remember('a', []); reader._remember('b', []); reader._remember('c', []);
  reader._cached('a');
  reader._remember('d', []);
  assert.deepEqual([...reader.cache.keys()], ['c', 'a', 'd']);
  assert.equal(reader.setVisible(false), reader);
  reader.destroy();
});

test('normalized override lists are reused, not revalidated per node', () => {
  const rules = normalizeOverrides([{ match: '桜', annotation: 'さくら' }]);
  assert.equal(normalizeOverrides(rules), rules);
  assert.throws(() => { rules.push({}); });
});

test('offsets survive analyzer normalization that collapses or drops characters', () => {
  const map = (original, normalized) => offsetMaps(original, normalized);
  // ーー collapsed to ー: the token after the gap starts after both marks.
  let m = map('東京ーー大阪', '東京ー大阪');
  assert.equal(m.end(2), 2);
  assert.equal(m.start(3), 4);
  assert.equal(m.end(5), 6);
  // A dropped zero-width space stays outside both neighbouring tokens.
  m = map('東京​大阪', '東京大阪');
  assert.equal(m.end(2), 2);
  assert.equal(m.start(2), 3);
  // Full-width letters still map exactly.
  m = map('ＡＢ桜', 'AB桜');
  assert.equal(m.start(2), 2);
  assert.equal(m.end(3), 3);
  // Unrecoverable text maps what it can and leaves the rest unmapped.
  m = map('桜', '別');
  assert.equal(m.end(1), undefined);
});

test('irregular godan onbin forms inflect correctly', () => {
  assert.equal(inflectReading('行く', '行っ', 'いく', ['v5k-s']), 'いっ');
  assert.equal(inflectReading('行く', '行き', 'いく', ['v5k-s']), 'いき');
  assert.equal(inflectReading('行く', '行い', 'いく', ['v5k-s']), null);
  assert.equal(inflectReading('行く', '行っ', 'ゆく', ['v5k-s']), null);
  assert.equal(inflectReading('問う', '問う', 'とう', ['v5u-s']), 'とう');
  assert.equal(inflectReading('問う', '問っ', 'とう', ['v5u-s']), null);
  assert.equal(inflectReading('書く', '書い', 'かく', ['v5k']), 'かい');
});

test('worker keeps its analyzer after an analysis error and retries failed initialization', async () => {
  const source = (await readFile(new URL('../src/worker.js', import.meta.url), 'utf8'))
    .replace("await import(options.engine === 'kuromoji' ? './kuromoji-engine.js' : './engine.js')", 'adapterModule()');
  let inits = 0;
  let failInit = true;
  const messages = [];
  const self = { postMessage: (data) => messages.push(data) };
  runInNewContext(source, { self, adapterModule: () => ({
    async initializeEngine() {
      inits++;
      if (failInit) { failInit = false; throw new Error('network'); }
      return {};
    },
    tokenize(_, text) { if (text === 'bad') throw new Error('bad text'); return [text]; },
  }) });
  await self.onmessage({ data: { id: 1, texts: ['a'], options: {} } });
  assert.equal(messages.at(-1).error, 'network');
  await self.onmessage({ data: { id: 2, texts: ['a'], options: {} } });
  assert.deepEqual(messages.at(-1).results, [['a']]);
  await self.onmessage({ data: { id: 3, texts: ['bad'], options: {} } });
  assert.equal(messages.at(-1).error, 'bad text');
  await self.onmessage({ data: { id: 4, texts: ['b'], options: {} } });
  assert.deepEqual(messages.at(-1).results, [['b']]);
  assert.equal(inits, 2, 'only the failed initialization is retried');
});
