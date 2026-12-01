// Real-repertoire test: the optional Africa preview must already be generated.
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
(async () => {
  const useWebKit = process.env.CHOIR_BROWSER === 'webkit';
  const browser = await (useWebKit ? webkit : chromium).launch({ headless: true, ...(useWebKit ? {} : {args:['--no-sandbox']}) });
  try {
    const context = await browser.newContext({ viewport: {width:390,height:844}, deviceScaleFactor:2, isMobile:true, hasTouch:true });
    const page = await context.newPage();
    let pdfRequests = 0;
    page.on('request', request => { if (new URL(request.url()).pathname.toLowerCase().endsWith('.pdf')) pdfRequests++; });
    await page.goto(process.env.CHOIR_TEST_URL || 'http://127.0.0.1:5175/');
    await page.locator('.score-page-slot[data-state="ready"] img').first().waitFor();
    assert.equal(await page.locator('.score-page-slot').count(), 13);
    assert.equal(pdfRequests, 0, 'preview does not download the PDF');
    const image = page.locator('.score-page-slot img').first();
    assert.equal(await image.evaluate(el => getComputedStyle(el).filter), 'none');
    await page.emulateMedia({ colorScheme: 'dark' });
    assert.match(await image.evaluate(el => getComputedStyle(el).filter), /invert\(1\)/, 'dark mode inverts preview notation');
    const placeholderColor = await page.locator('.score-page-slot[data-state="loading"]').first().evaluate(el => getComputedStyle(el, '::after').backgroundColor);
    assert.equal(placeholderColor, 'rgb(17, 17, 17)', 'loading pages stay dark');
    if (process.env.CHOIR_DARK_SCREENSHOT) await page.locator('.score-page-slot').first().screenshot({path:process.env.CHOIR_DARK_SCREENSHOT});
    await page.emulateMedia({ colorScheme: 'light' });
    assert.equal(await image.evaluate(el => getComputedStyle(el).filter), 'none', 'light mode restores preview');
    await page.locator('.score-page-slot').nth(8).scrollIntoViewIfNeeded();
    await page.locator('.score-page-slot').nth(8).locator('img').waitFor();
    await page.waitForFunction(() => /Page (8|9|10)\/13/.test(document.querySelector('#pageBadge')?.textContent || ''));
    assert.ok(await page.locator('.score-page-slot[data-state="loading"]').count() > 0);
    if (process.env.CHOIR_SCREENSHOT) await page.locator('.score-page-slot').nth(8).screenshot({path:process.env.CHOIR_SCREENSHOT});
    await context.close();
    // Broken image must restore the original PDF viewer, not leave a blank score.
    const fallback = await browser.newContext({viewport:{width:390,height:844}});
    const p = await fallback.newPage();
    await p.route('**/score-previews/**/*.webp', route => route.abort());
    await p.goto(process.env.CHOIR_TEST_URL || 'http://127.0.0.1:5175/');
    await p.locator('.score-page-slot[data-state="ready"] canvas').first().waitFor({timeout:30000});
    await fallback.close();
    console.log('score preview, lazy pages and PDF fallback passed');
  } finally { await browser.close(); }
})().catch(err => {console.error(err); process.exitCode = 1;});
