const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const code = fs.readFileSync('web/vendor/choir/audio-engine.js', 'utf8');

const window = {};
const context = {
  window,
  Math,
  Number,
  Object,
};
window.window = window;
vm.createContext(context);
vm.runInContext(code, context);

const audio = window.ChoirAudioEngine;

function fakeBuffer(samples, sampleRate = 1000) {
  return {
    duration: samples.length / sampleRate,
    sampleRate,
    getChannelData: () => Float32Array.from(samples),
  };
}

{
  const buffer = fakeBuffer([
    ...Array(3000).fill(0),
    ...Array(4000).fill(0.25),
    ...Array(3000).fill(0),
  ]);
  const active = audio.detectActiveRange(buffer);
  assert.equal(active.start >= 0, true);
  assert.equal(active.start < 3.1, true);
  assert.equal(active.end > 6.8, true);
  assert.equal(active.end <= 10, true);
}

{
  const track = { buffer: { duration: 110 }, activeStart: 10, activeEnd: 100 };
  assert.equal(audio.shouldActiveRangeAlignTrack({
    enabled: true,
    track,
    refDurationSec: 100,
    sameTimelineToleranceSec: 3,
  }), true);
  assert.equal(audio.shouldActiveRangeAlignTrack({
    enabled: true,
    track: { buffer: { duration: 101 } },
    refDurationSec: 100,
    sameTimelineToleranceSec: 3,
  }), false);
}

{
  const track = { buffer: { duration: 110 }, activeStart: 10, activeEnd: 100 };
  const trackTime = audio.toTrackTime({
    masterSec: 50,
    track,
    offsetSec: 0.25,
    shouldAlign: true,
    refDurationSec: 100,
    refActiveStartSec: 0,
    refActiveEndSec: 100,
  });
  assert.equal(trackTime, 55.25);

  const masterTime = audio.fromTrackTime({
    trackSec: trackTime,
    track,
    offsetSec: 0.25,
    shouldAlign: true,
    duration: 100,
    refDurationSec: 100,
    refActiveStartSec: 0,
    refActiveEndSec: 100,
  });
  assert.equal(masterTime, 50);
  assert.equal(audio.safeTrackOffset(999, track), 109.999);
}

console.log('audio-engine tests ok');

(async () => {
  const reference = Array.from({ length: 3000 }, (_, i) => Math.sin(i * 0.13) + 0.5 * Math.sin(i * 0.071));
  const delayed = [...Array(40).fill(0), ...reference.slice(0, -40)];
  let yields = 0;
  const result = await audio.findBestLagSec(fakeBuffer(reference), 1.5, fakeBuffer(delayed), 1.5, {
    maxLagSec: 0.1, winSec: 1.2, yieldToBrowser: async () => { yields++; },
  });
  assert.ok(Math.abs(result.lagSec - 0.04) < 0.005, `unexpected lag ${result.lagSec}`);
  assert.ok(result.score > 0.99);
  assert.ok(yields > 0, 'long scans yield to the browser');
  const cancelled = await audio.findBestLagSec(fakeBuffer(reference), 1.5, fakeBuffer(delayed), 1.5, { isCurrent: () => false });
  assert.equal(cancelled, null);
  console.log('audio synchronization tests ok');
})().catch(error => { console.error(error); process.exitCode = 1; });
