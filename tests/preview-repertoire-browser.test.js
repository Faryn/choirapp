// Real-repertoire test: previews must be generated in the target instance.
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
(async () => {
  const useWebKit = process.env.CHOIR_BROWSER === 'webkit';
  const browser = await (useWebKit ? webkit : chromium).launch({headless:true,...(useWebKit ? {} : {args:['--no-sandbox']})});
  try {
    const context = await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,colorScheme:'dark'});
    const page = await context.newPage();
    const base = process.env.CHOIR_TEST_URL || 'http://127.0.0.1:5175/';
    let pdfRequests = 0;
    await page.route('**/*', route => {
      const path = new URL(route.request().url()).pathname.toLowerCase();
      if (path.endsWith('.pdf')) pdfRequests++;
      if (/\.(mp3|m4a|wav)$/.test(path)) return route.abort();
      return route.continue();
    });
    const aliento = process.env.CHOIR_REPERTOIRE === 'aliento';
    const url = new URL(base); if (aliento) url.searchParams.set('r','aliento');
    await page.goto(url.href);
    const {songs,index} = await page.evaluate(async (manifest) => ({songs:await (await fetch(manifest)).json(),index:await (await fetch('./score-previews/index.json',{cache:'no-cache'})).json()}), aliento ? './data/repertoire/02_Aliento/repertoire.json' : './repertoire.json');
    let checked = 0;
    for (const [i, song] of songs.entries()) {
      if (!song.score) continue;
      const preview = index[song.score.url];
      assert.ok(preview && preview.fingerprint === song.score.fingerprint, `${song.song}: missing or stale preview`);
      await page.locator('#songSelect').selectOption({index:i});
      await page.waitForFunction(([name,src]) => {
        const image = document.querySelector('.score-page-slot[data-page="1"][data-state="ready"] img');
        return document.querySelector('#currentSongTitle')?.textContent === name && image?.complete && image.naturalWidth > 0 && image.src === new URL(src, location.href).href;
      }, [song.song,preview.pages[0].url], {timeout:30000});
      assert.equal(await page.locator('.score-page-slot').count(), preview.pages.length, `${song.song}: page count`);
      assert.match(await page.locator('.score-page-slot img').first().evaluate(el => getComputedStyle(el).filter), /invert\(1\)/, `${song.song}: dark mode`);
      checked++;
    }
    assert.equal(pdfRequests,0,'preview browsing should not fetch PDFs');
    console.log(`preview repertoire: ${checked} scores, dark mode and no PDF downloads passed (${useWebKit ? 'WebKit' : 'Chromium'})`);
    await context.close();
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exit(1)});
