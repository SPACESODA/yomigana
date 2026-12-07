let engine;
async function initialize(options = {}) {
  const adapter = await import(options.engine === 'kuromoji' ? './kuromoji-engine.js' : './engine.js');
  return { adapter, instance: await adapter.initializeEngine(options) };
}
self.onmessage = async ({ data: { id, texts, options } }) => {
  let ready;
  try {
    // Only a failed initialization is retried; an analysis error must not
    // reload the dictionaries or leak the existing analyzer.
    engine ||= initialize(options).catch((error) => { engine = undefined; throw error; });
    ready = await engine;
  } catch (error) {
    self.postMessage({ id, error: error.message || String(error) });
    return;
  }
  try {
    const { adapter, instance } = ready;
    self.postMessage({ id, results: texts.map((text) => adapter.tokenize(instance, text)) });
  } catch (error) {
    self.postMessage({ id, error: error.message || String(error) });
  }
};
