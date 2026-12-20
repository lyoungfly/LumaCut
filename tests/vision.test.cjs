'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { available, describeFrames } = require('../src/vision.cjs');
const root = path.resolve(__dirname, '..');
const qa = path.join(root, 'qa', 'vision');
const ffmpeg = path.join(root, 'bin', 'ffmpeg.exe');
let dir, sun, night;
before(() => {
  fs.mkdirSync(qa, { recursive:true });
  dir = fs.mkdtempSync(path.join(qa, '代表帧 '));
  function image(file, time, name) {
    const out = path.join(dir, name);
    execFileSync(ffmpeg, ['-nostdin','-v','error','-n','-ss',String(time),'-protocol_whitelist','file',
      '-i',path.join(root,'demo',file),'-frames:v','1','-vf','scale=480:-2','-q:v','2',out],
      { windowsHide:true });
    return out;
  }
  // Deliberately neutral basenames: image descriptions must come from pixels.
  sun = image('暮色山谷.mp4', 2, '图片 23.jpg');
  night = image('星海.mp4', 2.5, '图片 11.jpg');
});
after(() => {
  if (dir && path.dirname(dir) === qa && path.basename(dir).startsWith('代表帧 ')) {
    fs.rmSync(dir, { recursive:true, force:true });
  }
});

test('Vision component detection and local-only JPEG input guards', async () => {
  assert.equal(available(root), true);
  assert.equal(available(dir), false);
  assert.deepEqual(await describeFrames({root, images:[]}), []);
  await assert.rejects(describeFrames({root:dir, images:[sun]}), /视觉组件/);
  await assert.rejects(describeFrames({root, images:['https://example.invalid/frame.jpg']}), /本机/);
  await assert.rejects(describeFrames({root, images:[String.raw`\\network\media\frame.jpg`]}), /本机/);
  await assert.rejects(describeFrames({root, images:[path.join(dir,'missing.jpg')]}), /代表帧/);
  await assert.rejects(describeFrames({root, images:[__filename]}), /JPEG/);
});

test('Real local Qwen3-VL distinguishes sun, moon and landscape in input order', { timeout:120000 }, async t => {
  const start = Date.now(), progress = [];
  const text = await describeFrames({root, images:[sun,night], onProgress:f=>progress.push(f)});
  t.diagnostic('2 frames in '+(Date.now()-start)+' ms: '+JSON.stringify(text));
  assert.equal(text.length,2);
  assert.match(text[0], /太阳|落日|日落|夕阳|阳光|日出|晚霞|黄昏|夕照|日光|朝阳|红日|霞光|黎明/);
  assert.match(text[1], /月|星空|夜空|星光|银河|星辰|夜晚|夜色/);
  for (const result of text) {
    assert.ok(Array.from(result).length >= 12 && Array.from(result).length <= 40);
    assert.doesNotMatch(result, /image loaded|\.jpg|Chat history|>\s*/i);
  }
  assert.equal(progress[0],0);
  assert.equal(progress.at(-1),1);
  assert.ok(progress.some(x=>x>0&&x<1));
  assert.ok(progress.every((n,i)=>n>=0 && n<=1 && (!i || n>=progress[i-1])));
  assert.ok(fs.existsSync(sun)&&fs.existsSync(night));
});

test('Cancellation before and during analysis does not return partial descriptions', async () => {
  const images=[night,sun];
  await assert.rejects(describeFrames({root,images,signal:AbortSignal.abort()}),{name:'AbortError'});
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),100);
  try {
    await assert.rejects(describeFrames({root,images,signal:controller.signal}),{name:'AbortError'});
  } finally {
    clearTimeout(timer);
  }
});
