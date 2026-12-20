'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { renderFrames } = require('../src/frames.cjs');
const { render } = require('../src/export.cjs');
const root = path.resolve(__dirname, '..');
const ffmpeg = path.join(root, 'bin', 'ffmpeg.exe');
const ffprobe = path.join(root, 'bin', 'ffprobe.exe');
const temp = path.join(root, 'qa', 'export');
const ff = (...args) => execFileSync(ffmpeg, ['-nostdin', '-v', 'error', ...args], { windowsHide: true });
const still = color => ff('-f', 'lavfi', '-i', 'color=' + color + ':s=320x180', '-frames:v', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', '-');
function amplitude(file, t, frequency) {
  const pcm = ff('-ss', String(t), '-i', file, '-t', '0.1', '-ac', '1', '-ar', '48000', '-f', 's16le', '-');
  let x = 0, y = 0;
  for (let i = 0; i < pcm.length; i += 2) {
    const a = i * Math.PI * frequency / 48000;
    x += Math.sin(a) * pcm.readInt16LE(i);
    y += Math.cos(a) * pcm.readInt16LE(i);
  }
  return Math.hypot(x, y) * 4 / pcm.length;
}

test('canvas frame bridge and advanced audio', { timeout: 90000 }, async t => {
  fs.mkdirSync(temp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(temp, '画布 frames-'));
  const file = name => path.join(dir, name);
  const video = file('原声.mp4'), music = file('配乐.wav');
  ff('-f', 'lavfi', '-i', 'color=black:s=160x90:d=4', '-f', 'lavfi', '-i', 'sine=440:d=4',
    '-c:v', 'libx264', '-c:a', 'aac', video);
  ff('-f', 'lavfi', '-i', 'sine=1000:d=4', music);
  const red = new Uint8Array(still('red')), blue = new Uint8Array(still('blue'));
  const media = [
    { id: 1, path: video, kind: 'video', hasAudio: true, duration: 4 },
    { id: 2, path: music, kind: 'audio', hasAudio: true, duration: 4 }
  ];
  const voice = { mediaId: 1, in: 0, out: 2 };
  const song = { mediaId: 2, in: 0, out: 4, start: 0, volume: 0.75 };
  const project = { media, clips: [voice, { ...voice, freeze: 2 }], style: { duck: true }, music: [song] };
  const options = { format: 'mp4', width: 320, height: 180, fps: 12, quality: 'high' };
  const output = file('合成.mp4');
  const job = { ffmpeg, ffprobe, project, output, options, nextFrame: async i => i < 24 ? red : blue.buffer };

  await t.test('sequenced JPEGs, exact frame timing, color, speech-keyed bed', async () => {
    let index = 0, last = 0;
    const result = await renderFrames({ ...job,
      onProgress: p => { assert.ok(p >= last && p <= 1); last = p; },
      nextFrame: async (i, seconds) => {
        assert.equal(index++, i);
        assert.equal(seconds, i / 12);
        return job.nextFrame(i);
      }
    });
    assert.equal(index, 48);
    assert.equal(last, 1);
    assert.equal(result.duration, 4);
    const pixel = sec => ff('-ss', sec, '-i', output, '-frames:v', '1', '-vf', 'crop=2:2', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-');
    assert.ok(pixel('0.3')[0] > 200);
    assert.ok(pixel('3')[2] > 200);
    const ducked = amplitude(output, 1, 1000), full = amplitude(output, 3.5, 1000);
    assert.ok(ducked < full * 0.5 && full > 1000, 'background recovers during silent freeze');
    assert.ok(amplitude(output, 1, 440) > 1000);
  });
  await t.test('HEVC with normalization', async () => {
    const out = file('标准响度.mp4');
    await renderFrames({ ...job, project: { ...project, style: { normalize: true }, music: [],
      clips: [{ ...voice, volume: 0.10, out: 4 }] }, output: out, options: { ...options, format: 'hevc' } });
    assert.ok(amplitude(out, 1.5, 440) > 1000, 'normalization lifts quiet audio');
  });
  await t.test('narration stays in front and ducks music over an otherwise silent video', async () => {
    const out = file('旁白.m4a');
    const muted = { ...voice, volume: 0, out: 4 };
    const narration = { ...voice, start: 1, voice: true };
    await render({ ...job, output: out, options: { format: 'm4a' },
      project: { ...project, clips: [muted], music: [song, narration] } });
    const before = amplitude(out, 0.5, 1000);
    assert.ok(before > 1000);
    assert.ok(amplitude(out, 2, 1000) < before * 0.5);
    assert.ok(amplitude(out, 3.75, 1000) > before * 0.9);
    assert.ok(amplitude(out, 2, 440) > 1800);
    assert.ok(amplitude(out, 0.4, 440) < 100);
  });
  await t.test('timescaled music / separate fades / no duck against silence', async () => {
    const out = file('变速.m4a');
    await renderFrames({ ...job, options: { format: 'm4a' }, output: out, project: { ...project,
      clips: [{ ...voice, fadeIn: 0.7, fadeOut: 0.7 }, { ...voice, volume: 0, out: 3 }],
      music: [{ ...song, start: 2.1, speed: 2, fadeIn: 0.6, fadeOut: 0.6 }] } });
    const level = amplitude(out, 1, 440);
    assert.ok(level > 1000 && amplitude(out, 0, 440) < level * 0.25 && amplitude(out, 1.88, 440) < level * 0.25);
    const peak = amplitude(out, 3.1, 1000);
    assert.ok(peak > 1100 && amplitude(out, 2.1, 1000) < peak * 0.25 && amplitude(out, 3.99, 1000) < peak * 0.25);
    assert.ok(amplitude(out, 4.3, 1000) < 10);
  });
  await t.test('batch mix keeps exact total, original signal and global music timing', async () => {
    const out = file('批量.m4a');
    const clips = Array.from({ length: 70 }, () => ({ ...voice, out: 0.05215 }));
    const { duration } = await render({ ...job, output: out, options: { format: 'm4a' },
      project: { ...project, clips, music: [{ ...song, start: 2.3, speed: 0.5 }], style: {} } });
    assert.ok(Math.abs(duration - 70 * 0.05215) < 1e-6);
    assert.ok(amplitude(out, 1.0, 1000) < 300 && amplitude(out, 3.0, 1000) > 1000);
  });
  await t.test('reject malformed frame, cancel hung IPC and avoid overwrites', async () => {
    await assert.rejects(renderFrames(job), { code: 'EEXIST' });
    const output = file('中断.mp4');
    await assert.rejects(renderFrames({ ...job, output, nextFrame: () => Buffer.from('oops') }), /JPEG/);
    const controller = new AbortController();
    await assert.rejects(renderFrames({ ...job, output, signal: controller.signal,
      nextFrame: () => new Promise(() => setTimeout(() => controller.abort(), 20)) }), { name: 'AbortError' });
    assert.equal(fs.existsSync(output), false);
    assert.ok(!fs.readdirSync(dir).some(f => f.startsWith('.lumacut-')));
  });
});
