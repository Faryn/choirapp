// Self-contained browser checks: generated media only, never household repertoire.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { chromium, webkit } = require('playwright');

function pdfFixture(pageCount = 12) {
  const parts = ['%PDF-1.4\n'];
  const offsets = [0];
  const stream = 'BT /F1 24 Tf 30 400 Td (Test score) Tj ET\n';
  const pageRefs = Array.from({ length: pageCount }, (_, i) => `${5 + i} 0 R`).join(' ');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageRefs}] /Count ${pageCount} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
    ...Array.from({ length: pageCount }, () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 500] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>'),
  ];
  for (const [i, body] of objects.entries()) {
    offsets.push(Buffer.byteLength(parts.join('')));
    parts.push(`${i + 1} 0 obj\n${body}\nendobj\n`);
  }
  const start = Buffer.byteLength(parts.join(''));
  parts.push(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) parts.push(`${String(offset).padStart(10, '0')} 00000 n \n`);
  parts.push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return Buffer.from(parts.join(''));
}
function wavFixture() {
  const rate = 8000, samples = rate * 4, wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(6000 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + i * 2);
  return wav;
}
async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer(); server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); });
  });
}
async function main() {
  const port = await freePort(), origin = `http://127.0.0.1:${port}`;
  const server = spawn('python3', ['serve_static.py', '--host', '127.0.0.1', '--port', String(port), '--directory', 'web'], { stdio: 'ignore' });
  let browser;
  try {
    let ready = false;
    for (let i = 0; i < 50; i++) {
      try { const response = await fetch(origin); await response.arrayBuffer(); if (response.ok) { ready = true; break; } } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready, 'fixture server did not start');
    const response = await fetch(origin);
    assert.match(response.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    await response.arrayBuffer();
    const useWebKit = process.env.CHOIR_BROWSER === 'webkit';
    browser = await (useWebKit ? webkit : chromium).launch({ headless: true, ...(useWebKit ? {} : { args: ['--no-sandbox'] }) });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', err => errors.push(err.message));
    const audio = wavFixture(), pdf = pdfFixture();
    const entry = { song: 'Fixture song', files: [{ name: 'Voice A.mp3', url: 'fixture.mp3', group: 'main', fingerprint: '1', timelineOffset: 0 }, { name: 'Voice B.mp3', url: 'fixture2.mp3', group: 'main', fingerprint: '1', timelineOffset: 1 }], score: { name: 'Score.pdf', url: 'fixture.pdf', fingerprint: '1' }, sections: [{ name: 'A', start: 0 }] };
    const second = { ...entry, song: 'Second fixture', files: [{ ...entry.files[0], url: 'slow-track.mp3' }], score: { name: 'Other.pdf', url: 'slow.pdf', fingerprint: '2' } };
    const audioRequests = [];
    let blockPdf = false;
    await page.route('**/*', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/repertoire.json')) return route.fulfill({ json: [entry, second] });
      if (path.endsWith('slow-track.mp3')) await new Promise(resolve => setTimeout(resolve, 600));
      if (path.endsWith('.mp3')) audioRequests.push(path);
      if (path.endsWith('.mp3')) return route.fulfill({ status: 200, contentType: 'audio/wav', body: audio }).catch(() => {});
      if (path.endsWith('slow.pdf')) await new Promise(resolve => setTimeout(resolve, 300));
      if (path.endsWith('.pdf') && blockPdf) return route.abort();
      if (path.endsWith('.pdf')) return route.fulfill({ status: 200, contentType: 'application/pdf', body: pdf });
      if (path.endsWith('waveforms.json') || path.includes('/waveforms/')) return route.fulfill({ json: {} });
      return route.continue();
    });
    page.setDefaultTimeout(15000);
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.locator('#songSelect option').first().waitFor({ state: 'attached' });
    await page.locator('.score-page').first().waitFor();
    if (process.env.CHOIR_SCREENSHOT) await page.locator('.score-page-slot').first().screenshot({ path: process.env.CHOIR_SCREENSHOT });
    assert.equal(await page.locator('#songSelect option').count(), 2);
    assert.equal(await page.locator('.score-page-slot').count(), 12);
    assert.ok(await page.locator('canvas.score-page').count() < 12, 'only nearby score pages are rendered initially');
    assert.ok(await page.locator('.score-page-slot[data-state=loading]').count() > 0, 'unrendered pages indicate loading');
    await page.locator('.score-page-slot').nth(8).scrollIntoViewIfNeeded();
    await page.locator('.score-page-slot').nth(8).locator('canvas').waitFor();
    await page.waitForFunction(() => /Page 9\/12/.test(document.querySelector('#pageBadge')?.textContent || ''));
    assert.ok(await page.locator('canvas.score-page').count() < 12, 'unseen pages remain unrendered');
    await page.setViewportSize({ width: 600, height: 844 });
    await page.waitForTimeout(600);
    await page.waitForFunction(() => /Page (8|9|10)\/12/.test(document.querySelector('#pageBadge')?.textContent || ''));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(600);
    await page.waitForFunction(() => /loaded|ready/.test(document.querySelector('#status')?.textContent || ''));
    assert.equal(audioRequests.filter(path => path.endsWith('/fixture.mp3')).length, 1, 'first track fetched once');
    assert.equal(audioRequests.filter(path => path.endsWith('/fixture2.mp3')).length, 0, 'other track not prefetched');
    await page.locator('#songSelect').selectOption({ index: 1 });
    await page.waitForFunction(() => /Second fixture/.test(document.querySelector('#currentSongTitle')?.textContent || ''));
    await page.locator('#songSelect').selectOption({ index: 0 });
    await page.waitForFunction(() => document.querySelector('#scoreName')?.textContent.includes('Score.pdf'));
    await page.locator('.score-page-slot').first().locator('canvas').waitFor();
    await page.waitForTimeout(500);
    assert.ok((await page.locator('#scoreName').textContent()).includes('Score.pdf'), 'stale score must not replace the current one');
    await page.waitForTimeout(700);
    assert.equal(await page.locator('#currentSongTitle').textContent(), 'Fixture song', 'stale audio must not replace the current song');
    assert.equal(await page.locator('#trackSelect option').count(), 2);
    await page.waitForFunction(() => /loaded|ready/.test(document.querySelector('#status')?.textContent || ''));
    await page.locator('#play').click();
    await page.waitForFunction(() => /^playing/.test(document.querySelector('#status')?.textContent || ''));
    await page.locator('#pause').click();
    await page.locator('#trackSelect').selectOption({ index: 1 });
    await page.waitForFunction(() => /switched/.test(document.querySelector('#status')?.textContent || ''));
    assert.equal(await page.locator('#trackSelect').inputValue(), '1');
    assert.equal(audioRequests.filter(path => path.endsWith('/fixture.mp3')).length, 1, 'returning to song reuses cache');
    assert.equal(audioRequests.filter(path => path.endsWith('/fixture2.mp3')).length, 1, 'second track fetched on demand');
    await page.waitForFunction(async () => {
      const cache = await window.ChoirMediaCache.getPdf(new URL('fixture.pdf?v=1', location.href).href);
      // Cache keys can be relative; inspect all keys via IndexedDB instead.
      if (cache) return true;
      return await new Promise(resolve => {
        const request = indexedDB.open('choir-app-audio-cache', 2);
        request.onsuccess = () => {
          const db = request.result;
          const query = db.transaction('score-pdfs', 'readonly').objectStore('score-pdfs').getAllKeys();
          query.onsuccess = () => { resolve(query.result.some(key => String(key).includes('fixture.pdf'))); db.close(); };
          query.onerror = () => { resolve(false); db.close(); };
        };
        request.onerror = () => resolve(false);
      });
    });
    blockPdf = true;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.score-page-slot[data-state=ready]').first().waitFor();
    blockPdf = false;
    await page.goto(`${origin}/page-coder.html`, { waitUntil: 'domcontentloaded' });
    await page.locator('#songSelect option').first().waitFor({ state: 'attached' });
    await page.locator('.score-page').first().waitFor();
    assert.deepEqual(errors, []);
    await context.close();
    console.log('fixture browser smoke: practice, playback, PDF and page coder passed');
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
