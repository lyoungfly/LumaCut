'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { render } = require('../src/export.cjs');
const root = path.resolve(__dirname, '..');
const ffmpeg = path.join(root, 'bin', 'ffmpeg.exe');
const ffprobe = path.join(root, 'bin', 'ffprobe.exe');
const temp = path.join(root, 'qa', 'export');
const ff = (...args) => execFileSync(ffmpeg, ['-nostdin', '-v', 'error', ...args], { windowsHide: true, maxBuffer: 20 << 20 });
const inspect = file => JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', file], { windowsHide: true })).streams;
const png = file => 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
const picture = (out, filter) => ff('-f', 'lavfi', '-i', filter, '-frames:v', '1', out);
const frame = (file, t) => ff('-ss', String(t), '-i', file, '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-');
function rms(file, t) {
  const pcm = ff('-ss', String(t), '-i', file, '-t', '0.1', '-ac', '1', '-ar', '48000', '-f', 's16le', '-');
  let sum = 0;
  for (let i = 0; i < pcm.length; i += 2) sum += pcm.readInt16LE(i) ** 2;
  return Math.sqrt(sum * 2 / pcm.length);
}

test('offline timeline export from synthetic fixtures', { timeout: 90000 }, async t => {
  fs.mkdirSync(temp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(temp, '中文 test-'));
  const file = name => path.join(dir, name);
  const video = file("红蓝 'test [1].mp4"), music = file('声音 & sample.wav'), image = file('图片.png');
  ff('-f', 'lavfi', '-i', 'color=blue:s=640x360:r=30:d=3,drawbox=x=0:y=0:w=160:h=360:c=red:t=fill',
    '-f', 'lavfi', '-i', 'sine=440:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', video);
  ff('-f', 'lavfi', '-i', 'sine=880:d=3', music);
  picture(image, 'color=cyan:s=320x240');
  picture(file('back.png'), 'color=magenta:s=640x360');
  picture(file('mask.png'), 'color=white:s=560x320,drawbox=x=0:y=0:w=32:h=32:c=black:t=fill');
  const project = {
    media: [
      { id: 'video', kind: 'video', hasAudio: true, path: video, duration: 3, width: 640, height: 360 },
      { id: 'image', kind: 'image', hasAudio: false, path: image, width: 320, height: 240 },
      { id: 'music', kind: 'audio', hasAudio: true, path: music, duration: 3 }
    ],
    clips: [
      { mediaId: 'video', in: 0.25, out: 2.25, speed: 2, volume: 1, zoom: 1, endZoom: 2, focusX: 1, focusY: 0.5 },
      { mediaId: 'video', in: 2.99, out: 3, freeze: 0.5, zoom: 1.25 },
      { mediaId: 'image', in: 1.25, out: 2.25, speed: 1 },
      { mediaId: 'video', in: 0, out: 0.25, speed: 0.5, volume: 0.5 }
    ],
    music: [{ mediaId: 'music', start: 1.7, in: 0.5, out: 1.1, volume: 0.65 }],
    captions: [{ start: 0.2, end: 0.65, text: '中文字幕测试\nLine 2 {\\i1} 😀' }],
    style: { fontSize: 72, textColor: '#FFFFFF', textY: 0.8 }
  };
  const options = { format: 'mp4', width: 640, height: 360, fps: 30, quality: 'high',
    rect: { x: 40, y: 20, w: 560, h: 320 }, background: png(file('back.png')), mask: png(file('mask.png')) };
  const output = file('导出 视频.mp4');
  const job = { ffmpeg, ffprobe, project, options, output };
  await t.test('H.264 composition + zoom + freeze + music + titles + progress', async () => {
    const progress = [];
    await render({ ...job, onProgress: p => progress.push(p) });
    assert.equal(progress[0], 0);
    assert.equal(progress.at(-1), 1);
    assert.ok(progress.every((p, i) => i === 0 || p >= progress[i - 1]));
    const [v, a] = inspect(output);
    assert.equal(v.codec_name, 'h264');
    assert.equal(v.nb_frames, '90');
    assert.equal(v.width, 640);
    assert.equal(v.height, 360);
    assert.equal(a.codec_name, 'aac');
    const first = frame(output, 0), late = frame(output, 0.9), still = frame(output, 2), title = frame(output, 0.3);
    const pixel = (buf, x, y) => Array.from(buf.subarray((y * 640 + x) * 3, (y * 640 + x) * 3 + 3), v => v > 128 ? 1 : 0);
    assert.deepEqual(pixel(first, 10, 10), [1, 0, 1]); // canvas
    assert.deepEqual(pixel(first, 48, 28), [1, 0, 1]); // masked corner
    assert.deepEqual(pixel(first, 100, 180), [1, 0, 0]);
    assert.deepEqual(pixel(late, 100, 180), [0, 0, 1]); // zoom toward right
    assert.deepEqual(pixel(still, 320, 180), [0, 1, 1]);
    assert.deepEqual(pixel(still, 60, 180), [0, 0, 0]); // pillarboxing
    let white = 0;
    for (let y = 240; y < 330; y++) for (let x = 220; x < 420; x++) {
      if (pixel(title, x, y).every(Boolean)) white++;
    }
    assert.ok(white > 250, 'title rendered');
    assert.ok(rms(output, 0.2) > 500, 'source sound');
    assert.ok(rms(output, 1.2) < 10, 'freeze is silent');
    assert.ok(rms(output, 2) > 500, 'music starts');
    assert.ok(rms(output, 2.34) < 10, 'music ends');
    assert.ok(rms(output, 2.7) > 300, 'slowed sound');
    ff('-ss', '0.3', '-i', output, '-frames:v', '1', file('preview.png'));
  });
  await t.test('M4A audio-only track', async () => {
    const output = file('仅音频.m4a');
    await render({ ...job, output, options: { format: 'm4a' } });
    assert.deepEqual(inspect(output).map(s => s.codec_name), ['aac']);
    assert.ok(rms(output, 1.2) < 10);
    assert.ok(rms(output, 2) > 500);
  });
  await t.test('HEVC single image with no music', async () => {
    const output = file('单张.mp4');
    await render({ ...job, output, options: { format: 'hevc', width: 320, height: 240, fps: 24 },
      project: { media: project.media, clips: [project.clips[2]] } });
    const [v] = inspect(output);
    assert.equal(v.codec_name, 'hevc');
    assert.equal(v.nb_frames, '24');
  });
  await t.test('60 fps short reverse zoom, near-end seek, odd image aspect, freeze', async () => {
    const output = file('60fps.mp4');
    const odd = file('奇数.png');
    picture(odd, 'testsrc=s=333x187');
    const clips = [
      { mediaId: 'video', in: 0, out: 1 / 30, zoom: 2, endZoom: 1 },
      { mediaId: 'video', in: 2.98, out: 3 },
      { mediaId: 'odd', in: 0, out: 0.333 },
      { mediaId: 'video', in: 2.995, out: 3, freeze: 0.625 }
    ];
    await render({ ...job, output, options: { width: 360, height: 640, fps: 60 },
      project: { media: [...project.media, { id: 'odd', kind: 'image', path: odd }], clips } });
    const [v] = inspect(output);
    assert.equal(v.r_frame_rate, '60/1');
    assert.equal(v.nb_frames, String(Math.round((1 / 30 + 0.02 + 0.333 + 0.625) * 60)));
  });
  await t.test('60 to 30 fps samples the visible frame at 0.25× through 4×', async () => {
    const src = file('60fps source.mp4');
    ff('-f', 'lavfi', '-i', "nullsrc=s=128x72:r=60:d=3,geq=lum='16+10*mod(N,20)':cb=128:cr=128",
      '-f', 'lavfi', '-i', 'sine=440:d=3', '-c:v', 'libx264', '-crf', '0', '-c:a', 'aac', src);
    const clips = [0.25, 0.5, 1, 2, 4].map(speed => ({ mediaId: 1, speed, in: 1, out: 1 + 0.4 * speed }));
    const out = file('60 to 30.mp4');
    await render({ ...job, output: out, options: { width: 128, height: 72, fps: 30 },
      project: { media: [{ id: 1, path: src, kind: 'video', hasAudio: true }], clips } });
    const gray = ff('-i', out, '-vf', 'crop=2:2', '-pix_fmt', 'gray', '-f', 'rawvideo', '-');
    const ids = [...gray].filter((_, i) => i % 4 === 0).map(v => Math.round(v * 219 / 2550));
    assert.deepEqual(ids, clips.flatMap(c => Array.from({ length: 12 }, (_, i) => Math.floor(i * 2 * c.speed) % 20)));
    const [v, a] = inspect(out);
    assert.equal(v.nb_frames, '60');
    assert.ok(Math.abs(+a.duration - 2) < 0.005);
    assert.ok(rms(out, 1.78) > 1000);
  });
  await t.test('a cut inside a held VFR frame and the end of a 1 fps clip keep video and audio', async () => {
    const slow = file('slow.mp4'), vfr = file('vfr.mp4');
    for (const [src, rate, select] of [[slow, 1, ''], [vfr, 10, ",select='eq(n,0)+eq(n,25)+gte(n,40)'"]]) {
      ff('-f', 'lavfi', '-i', "nullsrc=s=128x72:r=" + rate + ":d=5,geq=lum='16+10*mod(N,20)':cb=128:cr=128" + select,
        '-f', 'lavfi', '-i', 'sine=440:d=5', '-c:v', 'libx264', '-crf', '0', '-fps_mode', 'vfr', '-c:a', 'aac', src);
    }
    const clips = [{ mediaId: 0, in: 4.7, out: 5 }, { mediaId: 1, in: 3.5, out: 4.2 }];
    const media = [slow, vfr].map((path, id) => ({ id, path, kind: 'video', hasAudio: true }));
    const out = file('slow + vfr.mp4');
    await render({ ...job, output: out, options: { width: 128, height: 72, fps: 30 }, project: { media, clips } });
    const gray = ff('-i', out, '-vf', 'crop=2:2', '-pix_fmt', 'gray', '-f', 'rawvideo', '-');
    const ids = [...gray].filter((_, i) => i % 4 === 0).map(v => Math.round(v * 219 / 2550));
    assert.deepEqual(ids, [...Array(9).fill(4), ...Array(15).fill(5), 0, 0, 0, 1, 1, 1]);
    const [v, a] = inspect(out);
    assert.equal(v.nb_frames, '30');
    assert.ok(Math.abs(+a.duration - 1) < 0.005);
    assert.ok(rms(out, 0.1) > 1000 && rms(out, 0.85) > 1000);
  });
  await t.test('existing files are never touched', async () => {
    const output = file('existing.mp4');
    fs.writeFileSync(output, 'keep');
    await assert.rejects(render({ ...job, output }), { code: 'EEXIST' });
    assert.equal(fs.readFileSync(output, 'utf8'), 'keep');
  });
  await t.test('abort while FFmpeg is active', async () => {
    const controller = new AbortController();
    const output = file('取消.mp4');
    const pending = render({ ...job, project: { ...project, clips: [{ ...project.clips[2], out: 600 }] },
      output, signal: controller.signal, onProgress: p => { if (p > 0 && p < 1) controller.abort(); } });
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(fs.existsSync(output), false);
    assert.ok(!fs.readdirSync(dir).some(name => name.startsWith('.lumacut-')));
  });
  console.log('Test fixtures:', dir);
});
