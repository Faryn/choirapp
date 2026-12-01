const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

(async () => {
  const url = './score-previews/0123456789abcdef0123/page-001.webp';
  const item = {fingerprint:'v1', pages:[{url, width:1600, height:2400}]};
  let requests = 0;
  const window = {};
  const document = {createElement: tag => ({tag, dataset:{}, style:{}, children:[], setAttribute(){}, removeAttribute(){}, appendChild(node){this.children.push(node)}})};
  const context = {window, document, fetch: async () => {requests++; return {ok:true,json:async()=>({'score.pdf':item})};}};
  vm.runInNewContext(fs.readFileSync('web/vendor/choir/score-previews.js','utf8'), context);
  const api = window.ChoirScorePreviews;
  assert.ok(await api.getPreview({url:'score.pdf',fingerprint:'v1'}));
  assert.equal(await api.getPreview({url:'score.pdf',fingerprint:'stale'}), null);
  assert.equal(requests, 1);
  const container = document.createElement('div');
  let rendered = 0, failed = 0;
  api.render({preview:item,container,viewer:{},isCurrent:()=>true,onSlotsReady:()=>{},onPageRendered:()=>rendered++,onError:()=>failed++});
  const slot = container.children[0], image = slot.children[0];
  assert.equal(slot.dataset.state, 'loading');
  image.onload(); assert.equal(slot.dataset.state,'ready'); assert.equal(rendered,1);
  api.dispose(container); image.onerror(); assert.equal(failed,0);
  item.pages[0].url = 'https://invalid.example/page.webp';
  assert.equal(await api.getPreview({url:'score.pdf',fingerprint:'v1'}),null);
  console.log('score preview validation and lifecycle passed');
})().catch(err=>{console.error(err);process.exit(1)});
