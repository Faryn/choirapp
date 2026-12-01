const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const code = fs.readFileSync('web/vendor/choir/repertoire-data.js', 'utf8');

function loadHelper(fetchImpl) {
  const window = {};
  const context = {
    window,
    console,
    fetch: fetchImpl,
    Object,
    Set,
    String,
  };
  window.window = window;
  vm.createContext(context);
  vm.runInContext(code, context);
  return window.ChoirRepertoireData;
}

function okJson(value) {
  return {
    ok: true,
    json: async () => value,
  };
}

function notFound() {
  return {
    ok: false,
    json: async () => {
      throw new Error('unexpected json read');
    },
  };
}

(async () => {
  assert.equal(loadHelper().songSlug('Nur ein Wort'), 'nur-ein-wort');
  assert.equal(loadHelper().songSlug('Àliento!'), 'aliento');

  {
    const helper = loadHelper(async (url) => {
      assert.equal(url, 'assets/waveforms/africa.json');
      return okJson({ 'africa-a.mp3': { duration: 1 } });
    });
    const result = await helper.loadSongWaveforms({
      song: { song: 'Africa', files: [{ url: 'africa-a.mp3' }] },
      assetUrl: (path) => `assets/${path}`,
      aggregateCache: null,
    });
    assert.deepEqual(result.waveformCache, { 'africa-a.mp3': { duration: 1 } });
    assert.equal(result.aggregateCache, null);
  }

  {
    const calls = [];
    const helper = loadHelper(async (url) => {
      calls.push(url);
      if (url.endsWith('thank-you.json')) return notFound();
      return okJson({
        'keep.mp3': { duration: 2 },
        'ignore.mp3': { duration: 3 },
      });
    });
    const result = await helper.loadSongWaveforms({
      song: { song: 'Thank You', files: [{ url: 'keep.mp3' }] },
      assetUrl: (path) => `assets/${path}`,
      aggregateCache: null,
    });
    assert.deepEqual(calls, ['assets/waveforms/thank-you.json', 'assets/waveforms.json']);
    assert.deepEqual(result.waveformCache, { 'keep.mp3': { duration: 2 } });
    assert.deepEqual(result.aggregateCache, {
      'keep.mp3': { duration: 2 },
      'ignore.mp3': { duration: 3 },
    });
  }

  {
    const helper = loadHelper(async () => okJson({ stale: true }));
    const result = await helper.loadSongWaveforms({
      song: { song: 'Africa', files: [] },
      assetUrl: (path) => path,
      aggregateCache: null,
      shouldUseResult: () => false,
    });
    assert.equal(result, null);
  }

  {
    const helper = loadHelper();
    const pending = new Map();
    let resolveOld, resolveNew, count = 0;
    const old = helper.dedupePendingLoad(pending, 'song', () => { count++; return new Promise(resolve => { resolveOld = resolve; }); });
    const duplicate = helper.dedupePendingLoad(pending, 'song', () => { count++; });
    assert.equal(old, duplicate);
    await Promise.resolve();
    assert.equal(count, 1);
    pending.clear();
    const newer = helper.dedupePendingLoad(pending, 'song', () => new Promise(resolve => { resolveNew = resolve; }));
    await Promise.resolve();
    resolveOld('old');
    assert.equal(await old, 'old');
    assert.equal(pending.get('song'), newer, 'old completion must not delete newer load');
    resolveNew('new');
    assert.equal(await newer, 'new');
    assert.equal(pending.size, 0);
  }
  {
    let calls = 0;
    const helper = loadHelper(async () => { calls++; return notFound(); });
    const result = await helper.loadSongWaveforms({ song: { song: 'Old', files: [] }, assetUrl: path => path, aggregateCache: null, shouldUseResult: () => false });
    assert.equal(result, null);
    assert.equal(calls, 1, 'stale load must not start fallback request');
  }

  console.log('repertoire-data tests ok');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
