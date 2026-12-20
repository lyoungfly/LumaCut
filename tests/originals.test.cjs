'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const diagnostics = require('node:diagnostics_channel');
const { createDecoder } = require('../src/originals.cjs');
const root = path.resolve(__dirname, '..');
const ffmpeg = path.join(root, 'bin', 'ffmpeg.exe');
const temp = path.join(root, 'qa', 'export');
const ff = (args, input) => execFileSync(ffmpeg, ['-nostdin', '-v', 'error', ...args], {
  windowsHide: true, input, maxBuffer: 10 << 20
});

test('original decoder handles cuts, repeated frames and multiple layers', { timeout: 60000 }, async t => {
  fs.mkdirSync(temp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(temp, '原视频 test-'));
  const clip = path.join(dir, '10 fps [试验].mp4');
  const large = path.join(dir, '2160p.mp4');
  ff(['-f', 'lavfi', '-i', "nullsrc=s=240x160:r=10:d=2,geq=lum='16+10*N':cb=128:cr=128",
    '-c:v', 'libx264', '-crf', '0', clip]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=3840x2160:r=24:d=0.25', '-c:v', 'libx264', '-preset', 'ultrafast', large]);
  const controller = new AbortController();
  const dec = createDecoder({ ffmpeg, signal: controller.signal });
  t.after(() => dec.close());
  const get = (time, speed = 1, key = 'a') => dec.frame({ key, path: clip, time, fps: 10, speed });
  function number(jpeg) {
    assert.ok(jpeg instanceof Uint8Array);
    const raw = ff(['-i', 'pipe:0', '-pix_fmt', 'gray', '-frames:v', '1', '-f', 'rawvideo', '-'], jpeg);
    return Math.round(raw[0] * 219 / 2550);
  }
  await t.test('sequential decoding at 1×, 2× and 0.5×, jump, repeated freeze, near EOF', async () => {
    for (const [time, speed, expected] of [
      [0, 1, 0], [0.1, 1, 1], [0.2, 1, 2], [0.2, 1, 2], [0.3, 1, 3],
      [0.74, 2, 7], [0.94, 2, 9], [1.14, 2, 11], [0.2, 0.5, 2],
      [0.25, 0.5, 2], [0.3, 0.5, 3], [1.999, 1, 19], [0.5, 0, 5], [0.5, 0, 5]
    ]) assert.equal(number(await get(time, speed)), expected, 'time ' + time + ', speed ' + speed);
  });
  await t.test('simultaneous layers with more keys than the cache', async () => {
    const shots = await Promise.all([0, 1, 2, 3, 4].map(i => get(i / 10, 1, 'overlay-' + i)));
    assert.deepEqual(shots.map(number), [0, 1, 2, 3, 4]);
  });
  await t.test('primary plus three overlays keep their original processes; overflow avoids eviction cycles', async () => {
    for (const count of [4, 5]) {
      const reader = createDecoder({ ffmpeg });
      let starts = 0;
      function countSpawn() { starts++; }
      diagnostics.subscribe('child_process', countSpawn);
      try {
        for (let i = 0; i < 4; i++) {
          const layers = await Promise.all(Array.from({ length: count }, (_, key) =>
            reader.frame({ key, path: clip, time: i / 10, fps: 10, speed: 1 })));
          assert.ok(layers.every(layer => layer.length > 0));
        }
        assert.equal(starts, count === 4 ? 4 : 11);
      } finally {
        diagnostics.unsubscribe('child_process', countSpawn);
        reader.close();
      }
    }
  });
  await t.test('fractional timestamps do not repeat or skip frames after a cut', async () => {
    for (const [fps, ext] of [[24, 'mp4'], [30, 'mp4'], [30, 'webm'], [60, 'mp4'], [30000 / 1001, 'mp4']]) {
      const file = path.join(dir, fps + '.' + ext);
      const codec = ext === 'mp4' ? ['libx264', '-crf', '0'] : ['libvpx-vp9', '-lossless', '1'];
      ff(['-f', 'lavfi', '-i', "nullsrc=s=128x72:r=" + fps + ":d=1,geq=lum='16+10*mod(N,20)':cb=128:cr=128",
        '-c:v', ...codec, file]);
      for (const base of [0, 7]) {
        const frames = [];
        for (let i = 0; i < 13; i++) frames.push(await dec.frame({ key: 'pts', path: file, time: (base + i) / fps, fps }));
        const gray = ff(['-f', 'image2pipe', '-c:v', 'mjpeg', '-i', 'pipe:0', '-vf', 'crop=2:2', '-pix_fmt', 'gray',
          '-f', 'rawvideo', '-'], Buffer.concat(frames));
        const ids = [...gray].filter((_, i) => i % 4 === 0).map(v => Math.round(v * 219 / 2550));
        assert.deepEqual(ids, frames.map((_, i) => i + base), 'fps ' + fps + ', start frame ' + base);
      }
    }
  });
  await t.test('full-size, multi-chunk JPEG and file change on the same key', async () => {
    for (const i of [0, 1]) {
      const bytes = await dec.frame({ key: 'a', path: large, time: i / 24, fps: 24, speed: 1 });
      assert.ok(bytes.length > 65536);
      const size = execFileSync(path.join(root, 'bin', 'ffprobe.exe'), ['-v', 'error', '-show_entries',
        'stream=width,height', '-of', 'csv=p=0', '-i', 'pipe:0'], { windowsHide: true, input: bytes });
      assert.equal(size.toString().trim(), '3840,2160');
    }
    assert.equal(number(await get(0.7)), 7);
  });
  await t.test('original reader keeps the preceding frame on a seek deep inside a VFR hold', async () => {
    const src = path.join(dir, 'vfr.mp4');
    ff(['-f', 'lavfi', '-i', "nullsrc=s=128x72:r=10:d=5,geq=lum='16+10*mod(N,20)':cb=128:cr=128,select='eq(n,0)+eq(n,25)+gte(n,40)'",
      '-c:v', 'libx264', '-crf', '0', '-fps_mode', 'vfr', src]);
    for (const [time, expected] of [[2.2, 0], [3.8, 5], [3.9, 5], [4.0, 0], [4.1, 1], [4.999, 9]]) {
      const img = await dec.frame({ key: 'vfr', path: src, time, fps: 10, speed: 1 });
      assert.equal(number(img), expected, 'time ' + time);
    }
  });
  await t.test('invalid requests, decode error recovery and cancellation', async () => {
    await assert.rejects(get(-1), /参数/);
    await assert.rejects(dec.frame({ key: 'a', path: path.join(dir, 'missing.mp4'), time: 0, fps: 30 }), /解码失败/);
    assert.equal(number(await get(0.3)), 3);
    const pending = dec.frame({ key: 'last', path: large, time: 0, fps: 60 });
    setTimeout(() => controller.abort(), 5);
    await assert.rejects(pending, { name: 'AbortError' });
    await assert.rejects(get(0), { name: 'AbortError' });
    dec.close();
  });
});
