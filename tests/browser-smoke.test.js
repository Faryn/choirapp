const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const baseUrl = new URL(process.env.CHOIR_TEST_URL || 'http://127.0.0.1:5175/');
function appUrl(path) { return new URL(path, baseUrl).href; }

async function connectTarget(browser) {
  const context = await browser.newContext();
  const targetPage = await context.newPage();
  const session = await context.newCDPSession(targetPage);
  const problems = [];
  session.on('Runtime.exceptionThrown', event => {
    problems.push(`exception: ${event.exceptionDetails?.exception?.description || event.exceptionDetails?.text}`);
  });
  session.on('Runtime.consoleAPICalled', event => {
    const args = (event.args || []).map(arg => arg.value || arg.description).join(' ');
    if (/pdf|score|error|refused|csp|worker|violat/i.test(args) || event.type === 'error') problems.push(`console ${event.type}: ${args}`);
  });
  session.on('Log.entryAdded', event => {
    if (/pdf|score|error|refused|csp|worker|violat/i.test(event.entry.text)) problems.push(`log ${event.entry.level}: ${event.entry.text}`);
  });
  session.on('Network.loadingFailed', event => {
    if (event.type !== 'Document') problems.push(`network ${event.type}: ${event.errorText}`);
  });
  async function send(method, params = {}) {
    let timer;
    try {
      return await Promise.race([
        session.send(method, params),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${method}: DevTools request timed out`)), 15000); }),
      ]);
    } finally { clearTimeout(timer); }
  }
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');
  await send('Page.enable');
  return { send, problems, close: () => context.close() };
}

async function withPage(url, callback) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_BIN || undefined, args: ['--no-sandbox'] });
  let page;
  try {
    page = await connectTarget(browser);
    await page.send('Page.navigate', { url });
    await callback(page);
    const actionableProblems = page.problems.filter((item) => (
      !/favicon\\.ico/.test(item) &&
      !/network Media: net::ERR_ABORTED/.test(item)
    ));
    assert.deepEqual(actionableProblems, []);
  } finally {
    if (page) await page.close();
    await browser.close();
  }
}

async function waitForEvaluation(page, expression, predicate, label, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  let lastValue = null;
  while (Date.now() < deadline) {
    const result = await page.send('Runtime.evaluate', { expression, returnByValue: true });
    lastValue = result.result.value;
    if (predicate(lastValue)) return lastValue;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${label} did not become ready: ${JSON.stringify(lastValue)}`);
}

const practiceStateExpression = `(() => {
  const scoreElement = document.querySelector('.score-page');
  let nonWhite = null;
  if (scoreElement && (scoreElement.tagName !== 'IMG' || (scoreElement.complete && scoreElement.naturalWidth))) {
    const canvas = scoreElement.tagName === 'IMG' ? document.createElement('canvas') : scoreElement;
    if (scoreElement.tagName === 'IMG') { canvas.width = scoreElement.naturalWidth; canvas.height = scoreElement.naturalHeight; canvas.getContext('2d').drawImage(scoreElement, 0, 0); }
    const ctx = canvas.getContext('2d');
    let count = 0;
    let total = 0;
    for (let y = 0; y < canvas.height; y += 20) {
      for (let x = 0; x < canvas.width; x += 20) {
        const data = ctx.getImageData(x, y, 1, 1).data;
        const avg = (data[0] + data[1] + data[2]) / 3;
        if (avg < 245) count += 1;
        total += 1;
      }
    }
    nonWhite = { count, total };
  }
  return {
    songs: [...document.querySelectorAll('#songSelect option')].map((option) => option.textContent),
    songOptions: document.querySelectorAll('#songSelect option').length,
    scorePages: document.querySelectorAll('.score-page').length,
    scoreOpen: document.querySelector('#scoreOpen')?.href || '',
    scoreMessage: document.querySelector('#scorePages')?.innerText || '',
    speedValue: document.querySelector('#speedSelect')?.value || '',
    channelMixDisabled: Boolean(document.querySelector('#channelMixSelect')?.disabled),
    channelMixHint: document.querySelector('#channelMixHint')?.textContent || '',
    loopEnabled: Boolean(document.querySelector('#loopEnabled')?.checked),
    currentSeconds: document.querySelector('#sVal')?.textContent || '',
    trackValue: document.querySelector('#trackSelect')?.value || '',
    trackOptions: document.querySelectorAll('#trackSelect option').length,
    nonWhite,
  };
})()`;

const pageCoderStateExpression = `(() => ({
  songOptions: document.querySelectorAll('#songSelect option').length,
  trackOptions: document.querySelectorAll('#trackSelect option').length,
  scorePages: document.querySelectorAll('.score-page').length,
  scoreName: document.querySelector('#scoreName')?.textContent || '',
}))()`;

(async () => {
  await withPage(appUrl(''), async (page) => {
    const state = await waitForEvaluation(
      page,
      practiceStateExpression,
      (value) => value.songOptions > 0 && value.scorePages > 0 && value.nonWhite?.count > 0,
      'practice PDF render',
    );
    assert.equal(state.songOptions > 0, true, 'practice song list did not populate');
    assert.equal(state.scorePages > 0, true, 'practice score pages did not render');
    assert.equal(state.nonWhite.count > 0, true, 'practice score canvas appears blank');
    assert.doesNotMatch(state.scoreOpen, /%2520/, 'practice PDF URL is double encoded');

    await page.send('Runtime.evaluate', { expression: `
      document.querySelector('#speedSelect').value = '0.85';
      document.querySelector('#speedSelect').dispatchEvent(new Event('change'));
      document.querySelector('#loopEnabled').checked = false;
      document.querySelector('#loopEnabled').dispatchEvent(new Event('change'));
    ` });
    await page.send('Page.reload', { ignoreCache: true });
    const restored = await waitForEvaluation(
      page,
      practiceStateExpression,
      (value) => value.songOptions > 0 && value.speedValue === '0.85' && value.loopEnabled === false,
      'practice settings restore',
    );
    assert.equal(restored.speedValue, '0.85');
    assert.equal(restored.loopEnabled, false);
    assert.equal(restored.channelMixDisabled, true, 'channel mix should be unavailable below 100% tempo');
    assert.match(restored.channelMixHint, /Stereo playback only below 100% tempo/);

    await waitForEvaluation(page, `(() => ({ status: document.querySelector('#status')?.textContent || '' }))()`, value => /loaded|ready/.test(value.status), 'track decode');
    await page.send('Runtime.evaluate', { expression: `(() => {
      const speed = document.querySelector('#speedSelect');
      speed.value = '1';
      speed.dispatchEvent(new Event('change'));
      document.querySelector('#play').click();
    })()`, userGesture: true });
    const playback = await waitForEvaluation(
      page,
      `(() => ({ status: document.querySelector('#status')?.textContent || '', channelMixDisabled: Boolean(document.querySelector('#channelMixSelect')?.disabled) }))()`,
      (value) => /^playing/.test(value.status),
      'decoded audio playback',
    );
    assert.equal(playback.channelMixDisabled, false, 'channel mix should be available at 100% tempo');
    await page.send('Runtime.evaluate', { expression: `document.querySelector('#stop').click()`, userGesture: true });

    const switched = await page.send('Runtime.evaluate', { expression: `(() => {
      const before = document.querySelector('#sVal')?.textContent || '';
      const select = document.querySelector('#trackSelect');
      if (!select || select.options.length < 2) return { skipped: true, before };
      select.value = select.options[1].value;
      select.dispatchEvent(new Event('change'));
      return { skipped: false, before, selected: select.value };
    })()`, returnByValue: true });
	    if (!switched.result.value.skipped) {
	      const afterSwitch = await waitForEvaluation(
	        page,
	        practiceStateExpression,
	        (value) => value.trackValue === switched.result.value.selected,
	        'paused track switch',
	      );
	      assert.equal(afterSwitch.currentSeconds, switched.result.value.before, 'paused track switch moved the playhead');
	    }
	  });

  await withPage(appUrl('?r=aliento'), async (page) => {
    const state = await waitForEvaluation(
      page,
      practiceStateExpression,
      (value) => value.songOptions > 0 && value.scorePages > 0 && value.nonWhite?.count > 0,
      'aliento PDF render',
      60000,
    );
    assert.deepEqual(state.songs.sort(), ['amarantine', 'incayuyo']);
    assert.equal(state.scorePages > 0, true, 'Aliento score pages did not render');
    assert.equal(state.nonWhite.count > 0, true, 'Aliento score canvas appears blank');
    assert.match(state.scoreOpen, /data\/repertoire\/02_Aliento\//);
    assert.doesNotMatch(state.scoreOpen, /%2520/, 'Aliento PDF URL is double encoded');
    assert.equal(state.speedValue, '1', 'default repertoire tempo leaked into Aliento');
    assert.equal(state.loopEnabled, true, 'default repertoire loop setting leaked into Aliento');
  });

  await withPage(appUrl('page-coder.html'), async (page) => {
    const state = await waitForEvaluation(
      page,
      pageCoderStateExpression,
      (value) => value.songOptions > 0 && value.trackOptions > 0 && value.scorePages > 0,
      'page coder PDF render',
      60000,
    );
    assert.equal(state.songOptions > 0, true, 'page coder song list did not populate');
    assert.equal(state.trackOptions > 0, true, 'page coder track list did not populate');
    assert.equal(state.scorePages > 0, true, 'page coder score page did not render');
    assert.doesNotMatch(state.scoreName, /Could not load/i);
  });

  console.log(`browser smoke ok: ${baseUrl.href}`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
