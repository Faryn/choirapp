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
    await page.send('Page.addScriptToEvaluateOnNewDocument', {source: `
      Object.defineProperty(navigator, 'userAgent', {value:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'});
      const BaseAudioContext = window.AudioContext;
      window.__contextsCreated = 0;
      window.__testSources = [];
      window.AudioContext = class extends BaseAudioContext {
        constructor(...args) { super(...args); window.__contextsCreated++; }
        createBufferSource() { const source = super.createBufferSource(); window.__testSources.push(source); return source; }
      };
    `});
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

(async()=>{await withPage(appUrl(''),async page=>{
 const state=`(()=>({status:document.querySelector('#status')?.textContent||'',song:document.querySelector('#songSelect')?.value,track:document.querySelector('#trackSelect')?.value,pos:document.querySelector('#sVal')?.textContent,a:document.querySelector('#aVal')?.textContent,b:document.querySelector('#bVal')?.textContent,contexts:window.__contextsCreated||0}))()`;
 await waitForEvaluation(page,state,x=>/loaded/.test(x.status),'initial track',60000);
 await page.send('Runtime.evaluate',{expression:`document.querySelector('#play').click()`,userGesture:true});
 let first=await waitForEvaluation(page,state,x=>/^playing/.test(x.status) && x.contexts===2,'first play');
 await new Promise(r=>setTimeout(r,1300));
 await page.send('Runtime.evaluate',{expression:`document.querySelector('#pause').click()`,userGesture:true});
 let paused=await waitForEvaluation(page,state,x=>x.status==='paused','pause');
 await page.send('Runtime.evaluate',{expression:`document.querySelector('#play').click()`,userGesture:true});
 let second=await waitForEvaluation(page,state,x=>/^playing/.test(x.status)&&x.contexts===3,'resume');
 assert.equal(second.song,paused.song); assert.equal(second.track,paused.track); assert.equal(second.a,paused.a); assert.equal(second.b,paused.b); assert(Math.abs(Number(second.pos)-Number(paused.pos))<1);
 await new Promise(r=>setTimeout(r,1200));
 let after=(await page.send('Runtime.evaluate',{expression:state,returnByValue:true})).result.value;
 assert(Number(after.pos)>Number(paused.pos)+0.5);
 // Natural source-end may beat the 20ms loop timer. Exercise that exact path.
 await page.send('Runtime.evaluate',{expression:`window.__testSources.slice().forEach(s=>{ if (s.onended) s.onended(new Event('ended')); })`,userGesture:true});
 const looped=await waitForEvaluation(page,`(()=>({status:document.querySelector('#status').textContent,count:document.querySelector('#loopCount').textContent,pos:document.querySelector('#sVal').textContent}))()`,x=>x.count==='1','source-end loop');
 assert.match(looped.status,/^playing/); await new Promise(r=>setTimeout(r,1100));
 const continued=(await page.send('Runtime.evaluate',{expression:state,returnByValue:true})).result.value;
 assert(Number(continued.pos)>0.5,'loop playback must advance');
 // With looping off, ending must stop; a subsequent Play must recover.
 await page.send('Runtime.evaluate',{expression:`(()=>{const toggle=document.querySelector('#loopEnabled');toggle.checked=false;toggle.dispatchEvent(new Event('change'));window.__testSources.slice().forEach(s=>{if(s.onended)s.onended(new Event('ended'));});})()`,userGesture:true});
 await waitForEvaluation(page,state,x=>x.status==='ended','non-looping end');
 await page.send('Runtime.evaluate',{expression:`document.querySelector('#play').click()`,userGesture:true});
 const restarted=await waitForEvaluation(page,state,x=>/^playing/.test(x.status)&&x.contexts===4,'play after end');
 await new Promise(r=>setTimeout(r,1100)); const moving=(await page.send('Runtime.evaluate',{expression:state,returnByValue:true})).result.value;
 assert(Number(moving.pos)>0.5 && Number(moving.pos)<10,'play after end must restart and advance');
 console.log('Safari-like pause, source-end looping and restart passed',JSON.stringify({contexts:restarted.contexts,loopCount:looped.count,position:moving.pos}));
});})().catch(e=>{console.error(e);process.exitCode=1});
