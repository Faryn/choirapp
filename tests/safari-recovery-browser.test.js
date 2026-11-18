const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');

const baseUrl = new URL(process.env.CHOIR_TEST_URL || 'http://127.0.0.1:5175/');
const chromiumBin = process.env.CHROMIUM_BIN || 'chromium';
let nextPort = Number(process.env.CHROME_REMOTE_PORT || 9340);

function appUrl(path) {
  return new URL(path, baseUrl).href;
}

function getJson(port, path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path }, (response) => {
      let body = '';
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
    }).on('error', reject);
  });
}

async function waitForPageTarget(port) {
  for (let i = 0; i < 80; i += 1) {
    try {
      const targets = await getJson(port, '/json/list');
      const target = targets.find((item) => item.type === 'page');
      if (target?.webSocketDebuggerUrl) return target;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error('No Chromium page target');
}

async function connectTarget(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let nextId = 0;
  const pending = new Map();
  const problems = [];

  function send(method, params = {}) {
    const id = ++nextId;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject, method }));
  }

  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const request = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) request.reject(new Error(`${request.method}: ${message.error.message}`));
      else request.resolve(message.result);
      return;
    }

    if (message.method === 'Runtime.exceptionThrown') {
      problems.push(`exception: ${message.params.exceptionDetails?.exception?.description || message.params.exceptionDetails?.text}`);
    }
    if (message.method === 'Runtime.consoleAPICalled') {
      const args = (message.params.args || []).map((arg) => arg.value || arg.description).join(' ');
      if (/pdf|score|error|refused|csp|worker|violat/i.test(args) || message.params.type === 'error') {
        problems.push(`console ${message.params.type}: ${args}`);
      }
    }
    if (message.method === 'Log.entryAdded') {
      const entry = message.params.entry;
      if (/pdf|score|error|refused|csp|worker|violat/i.test(entry.text)) {
        problems.push(`log ${entry.level}: ${entry.text}`);
      }
    }
    if (message.method === 'Network.loadingFailed' && message.params.type !== 'Document') {
      problems.push(`network ${message.params.type}: ${message.params.errorText}`);
    }
  };

  await new Promise((resolve) => { ws.onopen = resolve; });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');
  await send('Page.enable');
  return { send, problems, close: () => ws.close() };
}

async function withPage(url, callback) {
  const port = nextPort;
  nextPort += 1;
  const chrome = spawn(chromiumBin, [
    '--headless',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-extensions',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=/tmp/choir-browser-smoke-${port}`,
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore'] });

  try {
    const target = await waitForPageTarget(port);
    const page = await connectTarget(target);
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
    page.close();
  } finally {
    chrome.kill('SIGTERM');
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
