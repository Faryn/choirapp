const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadController() {
  const context = { window: {}, console, URL };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('web/vendor/choir/playback-controller.js', 'utf8'), context);
  return context.window.ChoirPlaybackController;
}

function fakeContext() {
  const createdSources = [];
  const listeners = {};
  const context = {
    state: 'running',
    addEventListener(type, callback) { listeners[type] = callback; },
    removeEventListener(type, callback) { if (listeners[type] === callback) delete listeners[type]; },
    emit(type) { listeners[type]?.(); },
    currentTime: 10,
    destination: {},
    createBufferSource() {
      const source = {
        connectCalls: [],
        connect(node) { this.connectCalls.push(node); },
        disconnect() { this.disconnected = true; },
        start(when, offset) { this.started = { when, offset }; },
        stop() { this.stopped = true; },
      };
      createdSources.push(source);
      return source;
    },
    createGain() {
      return {
        gain: {
          value: 0,
          cancelScheduledValues() {},
          setValueAtTime(value) { this.value = value; },
          linearRampToValueAtTime(value) { this.value = value; },
        },
        connect() {},
        disconnect() {},
      };
    },
    createChannelSplitter() { return { connect() {}, disconnect() {} }; },
    createChannelMerger() { return { connect() {}, disconnect() {} }; },
  };
  return { context, createdSources };
}

const { createPlaybackController } = loadController();
const { context, createdSources } = fakeContext();
const tracks = [
  { buffer: { duration: 120 } },
  { buffer: { duration: 120 } },
];
let currentTrackIndex = 0;
let started = null;
let stopped = 0;
let interrupted = null;
let ended = null;
const controller = createPlaybackController({
  ctx: context,
  nativeAudio: { src: '', pause() {}, play: async () => {} },
  getTracks: () => tracks,
  getCurrentTrackIndex: () => currentTrackIndex,
  setCurrentTrackIndex: (idx) => { currentTrackIndex = idx; },
  getPlaybackRate: () => 1,
  getChannelMix: () => 'stereo',
  getTrackFile: () => ({ url: 'track.mp3', fingerprint: '1' }),
  toTrackTime: (seconds) => seconds,
  fromTrackTime: (seconds) => seconds,
  safeTrackOffset: (seconds) => seconds,
  getDuration: () => 120,
  cacheBustedUrl: (url) => url,
  browserSafeUrl: (url) => url,
  onStarted: (event) => { started = event; },
  onStopped: () => { stopped += 1; },
  onInterrupted: position => { interrupted = position; },
  onEnded: position => { ended = position; },
});

assert.equal(controller.playFrom(12), true);
assert.equal(started.mode, 'web-audio');
assert.equal(started.playbackRate, 1);
assert.equal(createdSources.length, 2);
assert.equal(createdSources[0].started.offset, 12);
context.currentTime = 14;
assert.equal(controller.currentPosition({ isPlaying: true, pausedAt: 0 }), 15.98);

controller.setActiveTrack(1, 0.01);
assert.equal(currentTrackIndex, 1);
controller.stop();
assert.equal(stopped >= 2, true, 'playback is stopped before a replacement source is started and when explicitly stopped');
assert.equal(createdSources.every((source) => source.stopped), true);

console.log('playback-controller tests ok');

// Safari interruption: preserve the position, discard stopped sources and rebuild.
controller.playFrom(20);
context.currentTime += 3;
context.state = 'interrupted';
context.emit('statechange');
assert(Math.abs(interrupted - 22.98) < 0.001);
assert(createdSources.slice(-2).every(s => s.stopped && s.disconnected));
context.state = 'running';
controller.playFrom(interrupted);
assert.equal(createdSources.at(-1).started.offset, interrupted);
// Inactive or obsolete sources ending must not stop the audible source.
const oldEnded = createdSources.at(-1).onended;
createdSources.at(-2).onended();
assert.equal(ended, null);
controller.playFrom(40);
oldEnded();
assert.equal(ended, null);
createdSources.at(-1).onended();
assert.equal(ended, 120);
assert(createdSources.slice(-2).every(s => s.stopped && s.disconnected));
controller.playFrom(5);
controller.dispose();
const previousInterruption = interrupted;
context.state = 'interrupted';
context.emit('statechange');
assert.equal(interrupted, previousInterruption, 'disposed context must not dispatch stale interruption callbacks');
console.log('interruption/end recovery tests ok');

(async () => {
  const { reactivateAudioContext } = loadController();
  const calls = [];
  let finishSuspend;
  const ctx = {
    state: 'running',
    suspend() { calls.push('suspend'); return new Promise(resolve => { finishSuspend = resolve; }); },
    resume() { calls.push('resume'); return Promise.resolve(); },
  };
  const reset = reactivateAudioContext(ctx, { resetOutput: true });
  assert.deepEqual(calls, ['suspend', 'resume'], 'resume must be requested before yielding the Safari user gesture');
  finishSuspend();
  await reset;
  ctx.state = 'interrupted';
  await assert.rejects(reactivateAudioContext(ctx), /Audio output is not available/);
  console.log('Safari output reactivation tests ok');
})().catch(err => { console.error(err); process.exitCode = 1; });
