'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { montage } = require('../src/montage.cjs');
const { render } = require('../src/export.cjs');

const clip = (id, changes = {}) => ({
  id, mediaId: 'v', in: 0, out: 10, speed: 1, volume: 1, zoom: 1, endZoom: 2,
  focusX: 0.3, focusY: 0.6, ...changes
});
const sample = (p = {}) => ({
  version: 1, name: '原始工程', style: { ratio: '16:9', fit: 'contain', bg: 0, custom: '#224466',
    textColor: '#ffffff', fontSize: 52, textY: 0.86, padding: 0, radius: 0, shadow: 0 },
  media: [
    { id: 'v', kind: 'video', hasAudio: true, duration: 25, pointer: [{ t: 1, x: 0.3, y: 0.7 }] },
    { id: 'm', kind: 'audio', hasAudio: true, duration: 18 },
    { id: 'p', kind: 'image', duration: 5 }
  ], clips: [clip('main')], captions: [], overlays: [], markers: [], music: [], ...p
});
const ranges = (...list) => list.map(([start, end]) => ({ start, end }));
const limits = p => p.clips.reduce((total, c) => total + (c.freeze || (c.out - c.in) / c.speed), 0);
const pair = item => [item.start, item.end];
function ids(p) {
  const values = [...p.media, ...p.clips, ...p.captions, ...p.overlays, ...p.markers, ...p.music].map(x => x.id);
  assert.ok(values.every(v => typeof v === 'string' && /^[\w-]{1,100}$/.test(v)));
  assert.equal(new Set(values).size, values.length);
}

test('montage reorders, overlaps and repeats ranges, preserving source time, zoom, freezes and track edits', () => {
  const input = sample({
    clips: [clip('first', { in: 2, out: 10, speed: 2, volume: 0 }),
      clip('still', { in: 9, out: 9.04, freeze: 2 }), clip('last', { in: 10, out: 12, speed: 0.5 })],
    captions: [
      { id: 'x', start: 3, end: 7, text: '跨镜头' }, { id: 'y', start: 9, end: 30, text: '超出片尾' },
      { id: 'omit', start: 20, end: 30, text: '超出主轨' }, { id: 'gap', start: 7, end: 8, text: '不在选区' }
    ],
    markers: [{ id: 'm1', t: 3 }, { id: 'm2', t: 5 }, { id: 'm3', t: 7 }, { id: 'tail', t: 10 }],
    overlays: [
      { id: 'cam', type: 'pip', mediaId: 'v', start: 1, end: 9, in: 0.2, speed: 1.5, offset: -0.08,
        zoom: 1, endZoom: 3, mirror: true, x: 0.7, y: 0.8, w: 0.2 },
      { id: 'note', type: 'title', start: 2, end: 5, x: 0.2, y: 0.8, w: 0.5, text: '注释' },
      { id: 'discard', type: 'box', start: 12, end: 14, x: 0.5, y: 0.5, w: 0.2 }
    ],
    music: [
      { id: 'original', mediaId: 'v', start: 0, in: 2, out: 10, speed: 2, voice: true, volume: 0.7 },
      { id: 'dub', mediaId: 'm', start: 1, in: 2, out: 17, speed: 1.5, voice: true, volume: 0.8 },
      { id: 'bg', mediaId: 'm', start: 0.5, in: 3, out: 18, speed: 1.25, volume: 0.2 },
      { id: 'late', mediaId: 'm', start: 8.5, in: 0, out: 2, volume: 0.5 }
    ]
  });
  const orig = structuredClone(input);
  const out = montage(input, ranges([8, 10], [3, 5], [5, 7], [3, 5]));
  assert.deepEqual(input, orig);
  assert.deepEqual(out.media, input.media);
  assert.deepEqual(out.style, input.style);
  assert.equal(out.name, input.name);
  assert.equal(limits(out), 8);
  assert.deepEqual(out.clips.map(c => [c.in, c.out, c.speed, c.freeze || 0, c.zoom, c.endZoom]), [
    [11, 12, 0.5, 0, 1.5, 2], [8, 10, 2, 0, 1.75, 2], [9, 9.04, 1, 1, 1, 1.5],
    [9, 9.04, 1, 1, 1.5, 2], [10, 10.5, 0.5, 0, 1, 1.25],
    [8, 10, 2, 0, 1.75, 2], [9, 9.04, 1, 1, 1, 1.5]
  ]);
  assert.deepEqual(out.captions.map(pair), [[1, 2], [2, 4], [4, 6], [6, 8]]);
  assert.equal(out.captions[0].text, '超出片尾');
  assert.deepEqual(out.markers.map(m => m.t), [2, 2, 4, 6]);
  const cam = out.overlays.filter(o => o.type === 'pip');
  assert.deepEqual(cam.map(o => [o.start, o.end, o.in, o.zoom, o.endZoom]), [
    [0, 1, 10.7, 2.75, 3], [2, 4, 3.2, 1.5, 2], [4, 6, 6.2, 2, 2.5], [6, 8, 3.2, 1.5, 2]
  ]);
  assert.ok(cam.every(o => o.offset === -0.08 && o.speed === 1.5 && o.mirror));
  assert.deepEqual(out.overlays.filter(o => o.type !== 'pip').map(pair), [[2, 4], [6, 8]]);
  assert.deepEqual(out.music.filter(m => m.mediaId === 'v').map(m => [m.start, m.in, m.out, m.speed]),
    [[2, 8, 10, 2], [6, 8, 10, 2]]);
  assert.deepEqual(out.music.filter(m => m.voice && m.mediaId === 'm').map(m => [m.start, m.in, m.out]),
    [[0, 12.5, 15.5], [2, 5, 8], [4, 8, 11], [6, 5, 8]]);
  assert.deepEqual(out.music.filter(m => !m.voice), [{ ...input.music[2], out: 12.375 }]);
  ids(out);
  out.media[0].pointer[0].x = 0.12;
  out.style.bg = 2;
  assert.deepEqual(input, orig);
});

test('camera keys are clipped in media seconds with smooth interpolated edge poses and independent copies', () => {
  const input = sample({ clips: [clip('a', { in: 2, out: 10, speed: 2, keys: [
    { t: 2, x: 0, y: 1, z: 1 }, { t: 6, x: 1, y: 0, z: 3 }, { t: 10, x: 0, y: 1, z: 1 }
  ] })] });
  const out = montage(input, ranges([0.5, 3], [0.5, 3]));
  const expected = [
    { t: 3, x: 0.15625, y: 0.84375, z: 1.3125 },
    { t: 6, x: 1, y: 0, z: 3 },
    { t: 8, x: 0.5, y: 0.5, z: 2 }
  ];
  assert.deepEqual(out.clips[0].keys, expected);
  out.clips[0].keys[1].z = 1.25;
  assert.deepEqual(out.clips[1].keys, expected);
  assert.equal(input.clips[0].keys[1].z, 3);
});

test('audio fades do not restart across cuts, intervals reject malformed times, and 300 repeats stay unique', () => {
  const input = sample({
    clips: [clip('a', { fadeIn: 1, fadeOut: 2 })],
    music: [{ id: 'n', mediaId: 'm', voice: true, start: 0, in: 0, out: 10, volume: 1, fadeIn: 1, fadeOut: 2 }]
  });
  const out = montage(input, ranges([0, 2], [5, 6], [8, 10.0004]));
  for (const track of [out.clips, out.music]) assert.deepEqual(track.map(c => [c.fadeIn, c.fadeOut]), [[1, 0], [0, 0], [0, 2]]);
  const repeat = Array.from({ length: 300 }, () => ({ start: 0, end: 0.1 }));
  const many = montage(input, repeat);
  assert.equal(many.clips.length, 300);
  assert.equal(many.music.length, 300);
  ids(many);
  assert.ok(Math.abs(limits(many) - 30) < 1e-9);
  for (const bad of [undefined, [], [null], new Array(1), [{}], [{ start: 0, end: '1' }], ranges([0, Infinity]),
    ranges([NaN, 1]), ranges([-1, 2]), ranges([1, 1]), ranges([2, 1]), ranges([1, 10.1]), ranges([10, 10.0004]),
    repeat.concat(repeat[0])]) assert.throws(() => montage(input, bad), /区间|时长/);
  assert.throws(() => montage(sample({ clips: [] }), ranges([0, 1])), /主轨/);
});

test('real FFmpeg mix repeats a detached voice in the requested order over a continuous soundtrack', async t => {
  const ffmpeg = path.resolve(__dirname, '../bin/ffmpeg.exe'), ffprobe = path.resolve(__dirname, '../bin/ffprobe.exe');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumacut-montage-'));
  const video = path.join(dir, '原声.mkv'), music = path.join(dir, '配乐.wav'), output = path.join(dir, '混音.m4a');
  t.after(() => {
    for (const file of [video, music, output]) fs.rmSync(file, { force: true });
    fs.rmdirSync(dir);
  });
  const ff = (...args) => execFileSync(ffmpeg, ['-v', 'error', '-nostdin', '-n', ...args], { windowsHide: true });
  ff('-f', 'lavfi', '-i', 'color=black:s=160x90:r=25:d=3', '-f', 'lavfi', '-i',
    "aevalsrc='0.18*sin(2*PI*(400+200*floor(t))*t)':s=48000:d=3", '-c:v', 'libx264', '-c:a', 'pcm_s16le', video);
  ff('-f', 'lavfi', '-i', "aevalsrc='0.12*sin(2*PI*(1200+200*floor(t))*t)':s=48000:d=3", music);
  const input = sample({
    media: [{ id: 'v', path: video, duration: 3, hasAudio: true, kind: 'video' },
      { id: 'm', path: music, duration: 3, hasAudio: true, kind: 'audio' }],
    clips: [clip('c', { out: 3, volume: 0 })],
    music: [{ id: 'dub', mediaId: 'v', start: 0, in: 0, out: 3, voice: true, volume: 1 },
      { id: 'bgm', mediaId: 'm', start: 0, in: 0, out: 3, volume: 1 }]
  });
  const project = montage(input, ranges([2, 3], [0, 1], [2, 3]));
  const result = await render({ project, ffmpeg, ffprobe, output, options: { format: 'm4a' } });
  assert.equal(result.duration, 3);
  const raw = ff('-i', output, '-ar', '48000', '-ac', '1', '-f', 's16le', '-');
  function level(sec, hz) {
    let x = 0, y = 0;
    for (let i = 0; i < 4800; i++) {
      const sample = raw.readInt16LE((sec * 48000 + 19200 + i) * 2);
      const phase = 2 * Math.PI * i * hz / 48000;
      x += Math.cos(phase) * sample;
      y += Math.sin(phase) * sample;
    }
    return Math.hypot(x, y) / 2400;
  }
  for (const [sec, voice, bg] of [[0, 800, 1200], [1, 400, 1400], [2, 800, 1600]]) {
    assert.ok(level(sec, voice) > 1000 && level(sec, bg) > 1000, 'both tracks present at ' + sec);
    assert.ok(level(sec, 600) < 100 && level(sec, voice === 800 ? 400 : 800) < 100, 'no unwanted voice at ' + sec);
  }
});
