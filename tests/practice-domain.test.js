const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const code = fs.readFileSync('web/vendor/choir/practice-domain.js', 'utf8');

const window = {};
const context = {
  window,
  console,
  Math,
  Number,
  Object,
  RegExp,
  Set,
  String,
};
window.window = window;
vm.createContext(context);
vm.runInContext(code, context);

const domain = window.ChoirPracticeDomain;

{
  const sections = domain.normalizeSections({
    entry: {
      song: 'Song',
      sections: [
        { label: 'B', time: 12 },
        { name: 'A', start: 0 },
        { name: '', start: 4 },
        { name: 'Too late', start: 99 },
      ],
    },
    currentGroup: 'main',
    duration: 60,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(sections)), [
    { name: 'A', start: 0 },
    { name: 'B', start: 12 },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(domain.currentSectionAt(sections, 12.01))), { name: 'B', start: 12 });
  assert.equal(domain.normalizeSections({ entry: { sections: [{ name: 'A', start: 0 }] }, currentGroup: 'slow' }).length, 0);
  assert.equal(domain.normalizeSections({
    entry: { song: 'Song' },
    exampleMarkers: { song: [{ name: 'Old fallback', start: 0 }] },
    songSlug: () => 'song',
  }).length, 0);
}

{
  const sections = [{ name: 'A', start: 0 }, { name: 'B', start: 30 }];
  assert.equal(domain.snapToSegmentMarker({
    seconds: 30.2,
    duration: 60,
    sections,
    timelineWidth: 600,
  }), 30);
  assert.equal(domain.snapToSegmentMarker({
    seconds: 25,
    duration: 60,
    sections,
    timelineWidth: 600,
  }), 25);
}

{
  const entry = {
    files: [
      { name: 'Main S.mp3', url: 'main-s' },
      { name: 'Main A.mp3', url: 'main-a' },
      { name: 'Slow.mp3', url: 'slow' },
      { name: 'Coda.mp3', url: 'coda' },
      { name: 'Short.mp3', url: 'short' },
      { name: 'Other.wav', url: 'ignored' },
    ],
  };
  const waveformCache = {
    'main-s': { duration: 101 },
    'main-a': { duration: 100 },
    slow: { duration: 140 },
    coda: { duration: 15 },
    short: { duration: 40 },
  };
  assert.equal(domain.mainDurationForEntry(entry, waveformCache), 101);
  assert.equal(domain.versionGroupForFile(entry.files[2], { entry, waveformCache }), 'slow');
  assert.equal(domain.versionGroupForFile(entry.files[3], { entry, waveformCache }), 'coda');
  assert.equal(domain.versionGroupForFile(entry.files[4], { entry, waveformCache }), 'short');
  assert.deepEqual(Array.from(domain.versionGroupsForEntry(entry, waveformCache)), ['main', 'coda', 'short', 'slow']);
  assert.deepEqual(Array.from(domain.filesForVersion(entry, 'main', waveformCache).map((file) => file.url)), ['main-a', 'main-s']);
}

{
  assert.equal(domain.inferTrackSection('TM Africa - A.mp3'), 'Alto');
  assert.equal(domain.inferTrackSection('Beatbox.mp3'), 'Beatbox');
  assert.equal(domain.inferTrackSection('Full Chor reference.mp3'), 'Tutti / Reference');
  assert.equal(domain.inferTrackSection('Whatever.mp3'), 'Other');
  assert.equal(domain.sectionEndTime([{ start: 0 }, { start: 8 }], 0, 20), 8);
  assert.equal(domain.sectionEndTime([{ start: 0 }], 0, 20), 20);
  assert.equal(domain.trackOptionLabel({ name: 'Alto' }, 0, [{ buffer: true }], []), 'Alto (loaded)');
  assert.equal(domain.trackOptionLabel({ name: 'Alto' }, 0, [], [true]), 'Alto (cached)');
}

console.log('practice-domain tests ok');

// Different voice-track lengths must not override authored arrangement metadata.
{
  const entry = { files: [
    { name: 'Bass Champion.mp3', url: 'bc', versionGroup: 'main' },
    { name: 'Sopran (S2).mp3', url: 's2', versionGroup: 'main' },
    { name: 'Bass.mp3', url: 'b', versionGroup: 'main' },
    { name: 'Sopran (S1).mp3', url: 's1', versionGroup: 'main' },
  ] };
  const cache = { bc: { duration: 342 }, b: { duration: 342 }, s1: { duration: 372 }, s2: { duration: 372 } };
  assert.deepEqual(Array.from(domain.versionGroupsForEntry(entry, cache)), ['main']);
  assert.deepEqual(Array.from(domain.filesForVersion(entry, 'main', cache), f => f.url), ['b', 's1', 's2', 'bc']);
}

{
  const entry = { sections: [{ name: 'Chorus', start: 61.288 }] };
  const bass = domain.normalizeSections({ entry, duration: 342, timelineOffset: 0 });
  const longer = domain.normalizeSections({ entry, duration: 372, timelineOffset: 30 });
  assert.equal(bass[0].start, 61.288);
  assert.equal(longer[0].start, 91.288);
  assert.equal(domain.snapToSegmentMarker({ seconds: 91.3, duration: 372, sections: longer, timelineWidth: 800 }), 91.288);
}

{
  const base = { previousPosition: 35, previousDuration: 100, newDuration: 110, newBufferDuration: 110, previousOffset: 2, nextOffset: 7, loopStart: 10, loopEnd: 50 };
  const switchPos = (overrides = {}) => JSON.parse(JSON.stringify(domain.trackSwitchPosition({ ...base, ...overrides })));
  assert.deepEqual(switchPos(), { start: 15, end: 55, pausedAt: 40, position: 40 });
  assert.deepEqual(switchPos({ loopStart: 0, loopEnd: 100 }), { start: 0, end: 110, pausedAt: 40, position: 40 });
  assert.deepEqual(switchPos({ nextOffset: null }), { start: 10, end: 50, pausedAt: 35, position: 35 });
  assert.deepEqual(switchPos({ preservePos: false }), { start: 15, end: 55, pausedAt: 0, position: 15 });
  assert.deepEqual(switchPos({ previousPosition: 109, loopStart: 90, loopEnd: 100 }), { start: 95, end: 105, pausedAt: 110, position: 105 });
}

{
  const files = [{name: 'A', url: '/a'}, {name: 'B', url: '/b'}];
  assert.equal(domain.preferredTrackIndex(files, {}), -1);
  assert.equal(domain.preferredTrackIndex(files, {preferredTrackUrl: '/b'}), 1);
  assert.equal(domain.preferredTrackIndex(files, {preferredTrackName: 'A'}), 0);
  assert.equal(domain.preferredTrackIndex(files, {preferredTrackUrl: '/missing', preferredTrackName: 'B'}), 1);
}
