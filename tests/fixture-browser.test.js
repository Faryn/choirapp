// Self-contained browser checks: generated media only, never household repertoire.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { chromium } = require('playwright');

function pdfFixture() {
  const parts = ['%PDF-1.4\n'];
  const offsets = [0];
  const stream = 'BT /F1 24 Tf 30 130 Td (Test score) Tj ET\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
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
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', err => errors.push(err.message));
    const audio = wavFixture(), pdf = pdfFixture();
    const entry = { song: 'Fixture song', files: [{ name: 'Voice A.mp3', url: 'fixture.mp3', group: 'main', fingerprint: '1', timelineOffset: 0 }, { name: 'Voice B.mp3', url: 'fixture2.mp3', group: 'main', fingerprint: '1', timelineOffset: 1 }], score: { name: 'Score.pdf', url: 'fixture.pdf', fingerprint: '1' }, sections: [{ name: 'A', start: 0 }] };
    await page.route('**/*', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/repertoire.json')) return route.fulfill({ json: [entry] });
      if (path.endsWith('.mp3')) return route.fulfill({ status: 200, contentType: 'audio/wav', body: audio });
      if (path.endsWith('.pdf')) return route.fulfill({ status: 200, contentType: 'application/pdf', body: pdf });
      if (path.endsWith('waveforms.json') || path.includes('/waveforms/')) return route.fulfill({ json: {} });
      return route.continue();
    });
    page.setDefaultTimeout(15000);
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.locator('#songSelect option').first().waitFor({ state: 'attached' });
    await page.locator('.score-page').first().waitFor();
    assert.equal(await page.locator('#songSelect option').count(), 1);
    await page.waitForFunction(() => /loaded|ready/.test(document.querySelector('#status')?.textContent || ''));
    await page.locator('#play').click();
    await page.waitForFunction(() => /^playing/.test(document.querySelector('#status')?.textContent || ''));
    await page.locator('#pause').click();
    await page.locator('#trackSelect').selectOption({ index: 1 });
    await page.waitForFunction(() => /switched/.test(document.querySelector('#status')?.textContent || ''));
    assert.equal(await page.locator('#trackSelect').inputValue(), '1');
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
