'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { suggest } = require('../src/assist.cjs');

const ffmpeg = path.resolve(__dirname, '../bin/ffmpeg.exe');
const tmp = path.resolve(__dirname, '../qa/assist');
let fixture;
before(() => {
  fs.mkdirSync(tmp, { recursive: true });
  fixture = path.join(tmp, '静音 检测 ' + process.pid + '.mkv');
  execFileSync(ffmpeg, [
    '-v', 'error', '-nostdin', '-n', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:d=5:r=25',
    '-f', 'lavfi', '-i', "aevalsrc='if(between(t,1,2)+between(t,3,4),0.3*sin(2*PI*500*t),0)':s=48000:d=5",
    '-c:v', 'libx264', '-c:a', 'pcm_s16le', fixture
  ], { windowsHide: true });
});
after(() => { if (fixture && fs.existsSync(fixture)) fs.unlinkSync(fixture); });

function clip(id, props) {
  return { id, mediaId: 'v', in: 0, out: 5, volume: 1, speed: 1, zoom: 1, endZoom: 2, focusX: 0.35, focusY: 0.7, ...props };
}
function project(props) {
  return {
    media: [{ id: 'v', path: fixture, kind: 'video', hasAudio: true, duration: 5 },
      { id: 'm', kind: 'audio', hasAudio: true, duration: 12 }],
    clips: [clip('a')], captions: [], music: [], style: { ratio: '16:9', other: 'ok' },
    name: '工程', ...props
  };
}
function run(p, prompt, more) {
  return suggest({ project: p, prompt, ffmpeg, ...more });
}
function close(a, b) { assert.ok(Math.abs(a-b) < 0.005, a + ' ≉ ' + b); }

test('FFmpeg removes three pauses with padding and preserves the original, zoom continuity, captions and music', async () => {
  const progress = [];
  const p = project({
    captions: [{ id: 'x', start: 2.25, end: 2.6, text: 'drop' }, { id: 'y', start: 3, end: 4, text: 'keep' }],
    music: [{ id: 's', mediaId: 'm', start: 0, in: 2, out: 7, volume: 1 }]
  });
  const original = structuredClone(p);
  const { project: q, summary } = await run(p, '删除静音', { onProgress: f => progress.push(f) });
  assert.deepEqual(p, original);
  assert.notEqual(p, q);
  assert.equal(q.clips.length, 2);
  const [a, b] = q.clips;
  assert.equal(a.id, 'a');
  assert.notEqual(a.id, b.id);
  close(a.in, 0.88); close(a.out, 2.12); close(b.in, 2.88); close(b.out, 4.12);
  close(a.endZoom, b.zoom); close(b.endZoom, 2); close(b.focusX, 0.35);
  assert.equal(q.captions.length, 1);
  assert.equal(q.captions[0].id, 'y');
  close(q.captions[0].start, 1.36); close(q.captions[0].end, 2.36);
  close(q.music[0].in, 2.88); close(q.music[0].out, 5.36);
  assert.match(summary, /剪掉 3 处静音/);
  assert.equal(progress[0], 0);
  assert.equal(progress.at(-1), 1);
  assert.ok(progress.every((x, i) => !i || x >= progress[i - 1]));
});

test('Trimmed and sped-up clips use source seconds, skip silent and frozen clips and keep the intended selection', async () => {
  const p = project({ clips: [clip('a', { in: 0.3, out: 3.5, speed: 2 }),
    clip('b', { in: 0, out: 0.85 }), clip('f', { freeze: 1 }), clip('silent', { volume: 0 })] });
  const result = await run(p, '删除静音，选中片段1.5倍速，转为竖屏', { selectedId: 'a' });
  const q = result.project;
  assert.equal(q.clips.length, 5);
  close(q.clips[0].in, 0.88); close(q.clips[0].out, 2.12);
  close(q.clips[1].in, 2.88); close(q.clips[1].out, 3.5);
  assert.equal(q.clips[0].speed, 1.5); assert.equal(q.clips[1].speed, 1.5);
  assert.deepEqual(q.clips.slice(2), p.clips.slice(1));
  assert.deepEqual(q.style, { ratio: '9:16', other: 'ok' });
  const noCuts = await run(p, '删除超过1.5秒的静音');
  assert.deepEqual(noCuts.project, p);
});

test('Selected clip changes, whole-project scope and music are independent', async () => {
  const p = project({
    clips: [clip('a'), clip('b')],
    music: [{ id: 's', mediaId: 'm', start: 2, in: 2, out: 10, volume: 1 }],
    captions: [{ id: 't', text: 'hello', start: 3, end: 7 }]
  });
  const { project: q } = await run(p, '原声静音；缓慢推进；配乐音量调到30%；全片2倍速；转为方形', { selectedId: 'b' });
  assert.equal(q.clips[0].volume, 1);
  assert.equal(q.clips[1].volume, 0);
  assert.equal(q.clips[0].endZoom, 2);
  assert.equal(q.clips[1].endZoom, 1.18);
  assert.equal(q.style.ratio, '1:1');
  assert.deepEqual(q.captions.map(c => [c.start, c.end]), [[1.5, 3.5]]);
  assert.deepEqual(q.music.map(m => [m.start, m.in, m.out, m.volume]), [[1, 2, 6, 0.3]]);
});

test('Head/tail ripple spans complete clips, partial freezes and variable speed, keeping the playhead anchored', async () => {
  const p = project({ clips: [clip('a'), clip('b', { freeze: 2 }), clip('c', { speed: 0.5 })] });
  const { project: q } = await run(p, '剪掉开头6秒，剪掉结尾2秒，添加字幕：你好，世界！', { time: 8 });
  assert.deepEqual(q.clips.map(c => c.id), ['b','c']);
  assert.equal(q.clips[0].freeze, 1);
  assert.equal(q.clips[1].out, 4);
  assert.equal(q.captions[0].text, '你好，世界！');
  assert.equal(q.captions[0].start, 2);
  assert.equal(q.captions[0].end, 5);
});

test('Caption insertion avoids collisions and rejects requests at the end of the timeline', async () => {
  const p = project({ captions: [{ id: 'x', text: 'first', start: 0, end: 2 }, { id: 'y', text: 'last', start: 4, end: 5 }] });
  const { project: q } = await run(p, '添加字幕：“你好”', { time: 1 });
  assert.deepEqual(q.captions.map(c => [c.start, c.end, c.text]), [[0,2,'first'], [2,4,'你好'], [4,5,'last']]);
  await assert.rejects(run(p, '添加字幕：内容', { time: 4.3 }), /字幕空位/);
});

test('Unsupported, unsafe and out-of-range requests fail without mutating the input', async () => {
  const p = project();
  const original = structuredClone(p);
  await assert.rejects(run(p, '全片推进，删除我的硬盘'), /未识别/);
  await assert.rejects(run(p, '删除静音，剪掉开头100秒'), /足够的画面/);
  await assert.rejects(run(p, '选中片段1.5倍速'), /先选中/);
  await assert.rejects(run(p, '全片8倍速'), /0.25/);
  await assert.rejects(run(p, '删除静音', { ffmpeg: path.resolve(tmp, '不存在.exe') }), /无法分析/);
  await assert.rejects(run(p, '删除静音', { signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.deepEqual(p, original);
  p.media[0].path = 'https://example.com/video.mp4';
  await assert.rejects(run(p, '删除静音'), /本机素材/);
});

test('Detached recording, dubbing, video PiP, title and markers follow silence cuts and speed while music stays continuous', async () => {
  const p = project({
    // This is the state produced by the editor's "分离原声" command.
    clips: [clip('a', { volume: 0 })],
    music: [
      { id: 'original', mediaId: 'v', voice: true, start: 0, in: 0, out: 5, speed: 1, volume: .8, fadeIn: .3, fadeOut: .4 },
      { id: 'dub', mediaId: 'm', voice: true, start: .5, in: 1, out: 7, speed: 1.5, volume: .9 },
      { id: 'removed', mediaId: 'm', voice: true, start: 2.2, in: 0, out: .4, volume: .6 },
      { id: 'bgm', mediaId: 'm', start: 0, in: 2, out: 7, volume: .15 }
    ],
    overlays: [
      { id: 'cam', type: 'pip', mediaId: 'v', start: .5, end: 4.5, in: .25, speed: .75, offset: -.08, mirror: true },
      { id: 'title', type: 'title', start: 1.5, end: 3.6, text: '同步' }
    ],
    markers: [{ id: 'before', t: .32 }, { id: 'one', t: 1.5 }, { id: 'gap', t: 2.4 }, { id: 'two', t: 3.25 }]
  });
  const original = structuredClone(p);
  const { project: q } = await run(p, '删除静音，全片2倍速');
  assert.deepEqual(p, original);
  assert.equal(q.clips.length, 2);
  assert.equal(q.music.length, 5);
  assert.equal(q.overlays.length, 3);
  const ids = [...q.clips, ...q.music, ...q.overlays, ...q.markers].map(c => c.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(!ids.includes('removed'));
  const [v1, v2, d1, d2, bgm] = q.music;
  const [cam1, cam2, title] = q.overlays;
  assert.deepEqual([v1.id, d1.id, cam1.id], ['original', 'dub', 'cam']);
  for (const [index, v, d, cam] of [[0, v1, d1, cam1], [1, v2, d2, cam2]]) {
    const c = q.clips[index];
    assert.equal(c.volume, 0);
    assert.equal(v.voice, true); assert.equal(d.voice, true);
    close(v.speed, 2); close(d.speed, 3); close(cam.speed, 1.5);
    close(v.start, index * .62); close(d.start, v.start); close(cam.start, v.start);
    close(v.in, c.in); close(v.out, c.out);
    close(d.in, 1 + (c.in - .5) * 1.5); close(d.out, 1 + (c.out - .5) * 1.5);
    close(cam.in, .25 + (c.in - .5) * .75);
    close(cam.end, v.start + (v.out - v.in) / v.speed);
    close(cam.end, d.start + (d.out - d.in) / d.speed);
    close(cam.offset, -.08); assert.equal(cam.mirror, true);
  }
  close(v1.fadeIn, .15); close(v1.fadeOut, 0); close(v2.fadeIn, 0); close(v2.fadeOut, .2);
  assert.equal(bgm.id, 'bgm'); close(bgm.in, 2.88); close(bgm.out, 4.12);
  assert.equal(title.text, '同步'); close(title.start, .31); close(title.end, .98);
  assert.deepEqual(q.markers.map(m => m.id), ['one', 'two']);
  close(q.markers[0].t, .31); close(q.markers[1].t, .805);
});

test('A selected speed change composes with prior voice and PiP rates, leaving adjacent unaffected intervals continuous', async () => {
  const p = project({
    clips: [clip('first'), clip('b', { in: 1, speed: 2 }), clip('f', { freeze: 1 }), clip('last')],
    music: [{ id: 'dub', mediaId: 'm', voice: true, start: 3, in: 1, out: 11, speed: 1.25, volume: .6 }],
    markers: [{ id: 'left', t: 4.5 }, { id: 'mid', t: 6 }, { id: 'right', t: 7.5 }],
    overlays: [{ id: 'cam', type: 'pip', mediaId: 'v', start: 4, end: 7.5, in: .1, speed: 1 }]
  });
  const { project: q } = await run(p, '选中片段1倍速', { selectedId: 'b' });
  assert.deepEqual(q.music.map(c => [c.start, c.in, c.out, c.speed]), [
    [3, 1, 3.5, 1.25], [5, 3.5, 6, .625], [9, 6, 11, 1.25]
  ]);
  assert.deepEqual(q.markers.map(m => m.t), [4.5, 7, 9.5]);
  assert.deepEqual(q.overlays.map(c => [c.start, c.end, c.in, c.speed]), [
    [4, 5, .1, 1], [5, 9, 1.1, .5], [9, 9.5, 3.1, 1]
  ]);
  const { project: trimmed } = await run(q, '剪掉开头4秒，剪掉结尾3秒');
  assert.deepEqual(trimmed.music.map(c => [c.start, c.in, c.out, c.speed]), [
    [0, 2.25, 3.5, 1.25], [1, 3.5, 6, .625], [5, 6, 9.75, 1.25]
  ]);
});

test('Muted or unrelated voice tracks cannot drive silence cuts, and unsupported compounded rates cannot cause drift', async () => {
  for (const override of [{ volume: 0 }, { mediaId: 'm' }, { voice: false }, { start: .2 }, { speed: 2 }, { out: 3 }]) {
    const p = project({ clips: [clip('a', { volume: 0 })],
      music: [{ id: 'track', mediaId: 'v', voice: true, start: 0, in: 0, out: 5, volume: 1, ...override }] });
    await assert.rejects(run(p, '删除静音'), /没有可分析的原声/);
  }
  const p = project({ music: [{ id: 'dub', mediaId: 'm', voice: true, start: 0, in: 0, out: 10, speed: 2, volume: 1 }] });
  const original = structuredClone(p);
  await assert.rejects(run(p, '全片4倍速'), /同步速度/);
  assert.deepEqual(p, original);
});

test('Ripple trim at the playhead keeps voice, video overlays, bookmarks and notes in sync',()=>{
  const {rippleCut}=require('../src/assist.cjs');
  const p=project({
    clips:[clip('x',{out:1}),clip('y',{speed:2}),clip('z',{out:1})],
    markers:[{t:.4},{t:2},{t:4}],
    captions:[{start:.8,end:4,text:'保留'}],
    overlays:[{id:'eye',mediaId:'v',start:.5,end:4.5,in:0}],
    music:[{id:'vox',mediaId:'v',start:.5,in:0,out:4,volume:1,voice:true}]
  });
  for(const [side,duration,at] of [['left',1,1],['right',1.5,2],['whole',2.5,1]]){
    const r=rippleCut({project:p,selectedId:'y',time:2,side});
    assert.equal(r.removed,duration);assert.equal(r.time,at);
    assert.equal(r.project.music.at(-1).start+r.project.music.at(-1).out-r.project.music.at(-1).in,4.5-duration);
    assert.equal(r.project.overlays.at(-1).end,4.5-duration);
    assert.equal(r.project.captions[0].end,4-duration);
    assert.equal(r.project.markers.at(-1).t,4-duration);
    assert.equal(p.clips[1].in,0);
  }
  assert.throws(()=>rippleCut({project:p,selectedId:'x',time:0,side:'left'}),/内部/);
});
