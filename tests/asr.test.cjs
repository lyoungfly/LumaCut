'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { transcribe } = require('../src/asr.cjs');

const ffmpeg = path.resolve(__dirname, '../bin/ffmpeg.exe');
const ffprobe = path.resolve(__dirname, '../bin/ffprobe.exe');
const root = path.resolve(__dirname, '../qa/assist');
let dir;
function createVideo(source, name) {
  const out = path.join(dir, name + '.mkv');
  execFileSync(ffmpeg, [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-n', '-f', 'lavfi', '-i', 'color=c=black:s=128x72:r=12',
    ...source, '-c:v', 'libx264', '-c:a', 'pcm_s16le', '-shortest', out
  ], { windowsHide: true });
  const duration = Number(execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration',
    '-of', 'csv=p=0', out], { windowsHide: true, encoding: 'utf8' }));
  return { id: 'a', kind: 'video', path: out, duration, hasAudio: true };
}
let tone, silent;
before(() => {
  fs.mkdirSync(root, { recursive: true });
  dir = fs.mkdtempSync(path.join(root, '识别测试 '));
  tone = createVideo(['-f', 'lavfi', '-i', 'sine=frequency=480:duration=2.5'], '纯音');
  silent = createVideo(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=2.5'], '静音');
});
after(() => {
  if (dir && path.dirname(dir) === root && path.basename(dir).startsWith('识别测试 ')) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
function project(media) {
  return {
    media: [media], style: { ratio: '16:9' },
    clips: [{ id: 'c', mediaId: 'a', in: 0, out: media.duration, speed: 1, volume: 1 }],
    captions: [], music: []
  };
}
function run(p, options) {
  return transcribe({ ffmpeg, ffprobe, project: p, ...options });
}
function synth(language) {
  // Use installed Windows voices and an isolated WAV. Never open a microphone.
  const wav = path.join(dir, language + '.wav');
  const ps = `
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    Add-Type -AssemblyName System.Speech
    $s = [System.Speech.Synthesis.SpeechSynthesizer]::new()
    try {
      $voice = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq $env:LC_TEST_LANG } | Select-Object -First 1
      if ($null -eq $voice) { exit 0 }
      $s.SelectVoice($voice.VoiceInfo.Name)
      $s.SetOutputToWaveFile($env:LC_TEST_WAV)
      if ($env:LC_TEST_LANG -eq 'zh-CN') { $s.Speak('大家好，欢迎来到今天的视频剪辑教程，接下来我们一起学习如何制作字幕。') }
      else { $s.Speak('Hello everyone. Welcome to our new video. Today we are going to learn how to add subtitles.') }
    } finally { $s.Dispose() }
  `;
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')],
    { windowsHide: true, env: { ...process.env, LC_TEST_LANG: language, LC_TEST_WAV: wav } });
  return fs.existsSync(wav) ? createVideo(['-i', wav], language) : null;
}

test('Whisper and Silero recognize local Chinese speech, respect freeze timing and translate speech to English', async t => {
  const voice = synth('zh-CN');
  if (!voice) return t.skip('No Chinese Windows TTS voice');
  const p = project(voice);
  p.clips.unshift({ ...p.clips[0], id: 'f', freeze: 1.5 });
  p.music.push({ id: 'x', mediaId: 'missing', start: 0, in: 0, out: 9, volume: 1 });
  const original = structuredClone(p);
  const progress = [];
  const text = await run(p, { language: 'zh', onProgress: n => progress.push(n) });
  assert.deepEqual(p, original);
  assert.match(text, /^1\n00:00:0[12],\d{3} --> /);
  assert.match(text, /欢迎|大家好|学习|字幕/);
  assert.equal(progress[0], 0);
  assert.equal(progress.at(-1), 1);
  assert.ok(progress.every((v, i) => !i || progress[i - 1] <= v));
  const translated = await run(p, { language: 'translate' });
  assert.match(translated, /hello|video|welcome|learn|tutorial/i);
  const dual = await run(p, { language: 'dual' });
  assert.match(dual, /欢迎|大家好|学习|字幕/);
  assert.match(dual, /hello|video|welcome|learn|tutorial/i);
});

test('English recognition uses local voice and produces SRT', async t => {
  const voice = synth('en-US');
  if (!voice) return t.skip('No English Windows TTS voice');
  const srt = await run(project(voice), { language: 'en' });
  assert.match(srt, /video|learn|everyone|welcome/i);
  assert.match(srt, /^1\n\d+:\d\d:\d\d,\d{3} --> /);
});

test('Pure tone, silence, muted original and background music alone cannot create captions', async () => {
  await assert.rejects(run(project(tone), { language: 'auto' }), /人声/);
  await assert.rejects(run(project(silent), { language: 'zh' }), /人声/);
  const p = project(tone);
  p.clips[0].volume = 0;
  p.music = [{ id: 'bg', mediaId: 'a', start: 0, in: 0, out: tone.duration, volume: 1 }];
  await assert.rejects(run(p), /人声/);
});

test('Unrecognized language and cancellation are handled before committing any result', async () => {
  await assert.rejects(run(project(tone), { language: '-x' }), /语言/);
  await assert.rejects(run(project(tone), { signal: AbortSignal.abort() }), { name: 'AbortError' });
  const controller = new AbortController();
  await assert.rejects(run(project(tone), {
    signal: controller.signal, onProgress: n => { if (n >= 0.22) controller.abort(); }
  }), { name: 'AbortError' });
});
