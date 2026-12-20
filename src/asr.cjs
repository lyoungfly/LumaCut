'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { render } = require('./export.cjs');

const LANGUAGES = new Set(['auto', 'zh', 'en', 'ja', 'translate']);
const NO_VOICE = '没有检测到清晰的人声。请检查视频原声或旁白的音量，配乐不会参与识别。';
function check(signal) {
  if (signal?.aborted) throw Object.assign(new Error('已取消字幕识别'), { name: 'AbortError', code: 'ABORT_ERR' });
}

// No shell or network. Resolve only after the executable releases its temporary files.
async function run(file, args, cwd, signal, onLine, errorMessage) {
  check(signal);
  const proc = spawn(file, args, { cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  const stop = () => proc.kill();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    createInterface({ input: proc.stderr }).on('line', onLine);
    let failed = false;
    const code = await new Promise(resolve => {
      proc.once('error', () => { failed = true; });
      proc.once('close', resolve);
    });
    check(signal);
    if (failed || code !== 0) throw new Error(errorMessage);
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

function format(ms) {
  const two = n => String(Math.floor(n)).padStart(2, '0');
  return two(ms / 3600000) + ':' + two(ms / 60000 % 60) + ':' + two(ms / 1000 % 60) +
    ',' + String(ms % 1000).padStart(3, '0');
}

// VAD timestamps and AAC padding can extend slightly past the true end of a cut.
function cleanSrt(raw, duration) {
  const limit = Math.floor(duration * 1000);
  const output = [];
  const parse = t => t.split(/[:,]/).map(Number).reduce((v, n, i) => v * (i === 3 ? 1000 : 60) + n, 0);
  let last = 0;
  for (const block of raw.trim().replaceAll('\r', '').split(/\n\s*\n/)) {
    const [, time, ...body] = block.split('\n');
    const m = time?.match(/^(\d+:\d\d:\d\d,\d{3})\s*-->\s*(\d+:\d\d:\d\d,\d{3})$/);
    const text = body.join('\n').trim();
    if (!m || !text) continue;
    const start = Math.max(last, parse(m[1]));
    const end = Math.min(limit, parse(m[2]));
    if (output.length && /^[，。！？、：；,.?!…\s]+$/u.test(text) && start-last<300) {
      const index=output.length-1
      output[index]=output[index].replace(' --> '+format(last),' --> '+format(end))+text
      last=end
      continue
    }
    if (end - start < 40) continue;
    output.push((output.length + 1) + '\n' + format(start) + ' --> ' + format(end) + '\n' + text);
    last = end;
  }
  if (!output.length) throw new Error(NO_VOICE);
  return output.join('\n\n') + '\n';
}

// Keep both lines on screen together. A translated phrase may span multiple Chinese cues.
function bilingual(chinese, english) {
  const parse = s => s.trim().split(/\n\n+/).map(chunk => {
    const [id,time,...body]=chunk.split('\n')
    const [start,end]=time.split(' --> ').map(t=>t.replace(',','.').split(':').reduce((a,b)=>a*60+Number(b),0))
    return {id,time,start,end,text:body.join(' ')}
  })
  const zh=parse(chinese),en=parse(english)
  // Allocate every translated cue once, including when the two passes split at different times.
  let index=0
  for(const phrase of en){
    const mid=(phrase.start+phrase.end)/2
    while(index+1<zh.length && mid>(zh[index].end+zh[index+1].start)/2)index++
    ;(zh[index].translation??=[]).push(phrase.text)
  }
  return zh.map(c=>[c.id,c.time,c.text,c.translation?.join(' ')].filter(Boolean).join('\n')).join('\n\n')+'\n'
}
async function transcribe({ project, ffmpeg, ffprobe, signal, onProgress, language = 'zh', modelSize='small' }) {
  check(signal);
  if (language==='dual-qwen'){
    const zh=await transcribe({project,ffmpeg,ffprobe,signal,language:'zh',modelSize,onProgress:f=>onProgress?.(f*.45)})
    check(signal)
    return require('./translate.cjs').translateSrt({srt:zh,ffmpeg,signal,onProgress:f=>onProgress?.(.45+f*.55)})
  }
  if (language==='dual'){
    const params={project,ffmpeg,ffprobe,signal,modelSize}
    const zh=await transcribe({...params,language:'zh',onProgress:f=>onProgress?.(f*.5)})
    const en=await transcribe({...params,language:'translate',onProgress:f=>onProgress?.(.5+f*.5)})
    return bilingual(zh,en)
  }
  if (!LANGUAGES.has(language)) throw new Error('请选择有效的识别语言。');
  const audible = new Set(project.media.filter(m => m.kind === 'video' && m.hasAudio).map(m => m.id));
  const narration=(project.music || []).filter(a=>a.voice && a.volume>0);
  if (!narration.length && !project.clips.some(c => audible.has(c.mediaId) && !c.freeze && (c.volume ?? 1) > 0)) {
    throw new Error(NO_VOICE);
  }
  const tools = path.join(path.dirname(ffmpeg), 'asr');
  const cli = path.join(tools, 'whisper-cli.exe');
  const model = path.join(tools, modelSize==='base'?'ggml-base-q5_1.bin':'ggml-small-q5_1.bin');
  const vad = path.join(tools, 'ggml-silero-v6.2.0.bin');
  try {
    await Promise.all([cli, model, vad].map(file => fs.access(file)));
  } catch {
    throw new Error('本地字幕组件缺失，请检查 bin/asr 下的程序和模型。');
  }
  const root = path.resolve(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(root, 'lumacut-asr-'));
  let last = -1;
  const progress = value => {
    if (!signal?.aborted && value > last) { last = value; onProgress?.(value); }
  };
  try {
    progress(0);
    // Reuse the exact export mix, including gaps, stills, speed and volume, minus background music.
    const { duration } = await render({
      project: { ...project, music: narration }, ffmpeg, ffprobe, signal, output: path.join(dir, 'voice.m4a'),
      options: { format: 'm4a' }, onProgress: f => progress(f * 0.18)
    });
    await run(ffmpeg, [
      '-nostdin', '-hide_banner', '-nostats', '-n', '-loglevel', 'error', '-progress', 'pipe:2',
      '-protocol_whitelist', 'file', '-i', 'voice.m4a', '-map', '0:a:0', '-ar', '16000', '-ac', '1',
      '-c:a', 'pcm_s16le', '-map_metadata', '-1', 'audio.wav'
    ], dir, signal, line => {
      const m = line.match(/^out_time_us=(\d+)$/);
      if (m) progress(0.18 + 0.04 * Math.min(1, Number(m[1]) / 1e6 / duration));
    }, '提取原声失败，请检查磁盘空间和音轨。');
    progress(0.22);
    const translate = language === 'translate';
    const english = language === 'en' || translate;
    const vertical = project.style?.ratio === '9:16';
    const chars = english ? (vertical ? 25 : 42) : (vertical ? 17 : 20);
    const args = [
      '-m', model, '-f', 'audio.wav', '-osrt', '-of', 'speech', '-l', translate ? 'auto' : language,
      '-t', String(Math.max(1, Math.min(6, os.availableParallelism() - 1))), '-ml', String(chars),
      '-pp', '-sns', '--vad', '-vm', vad, '-vsd', '320', '-vp', '100', '-ng'
    ];
    if (language === 'zh') args.push('--prompt', '以下是简体中文的普通话字幕，含有标点符号。');
    if (english) args.push('-sow');
    if (translate) args.push('-tr');
    await run(cli, args, dir, signal, line => {
      const m = line.match(/progress\s*=\s*(\d+)%/);
      // On very short inputs whisper.cpp may report progress past 100%.
      if (m) progress(0.22 + 0.76 * Math.min(1, Number(m[1]) / 100));
    }, '本地字幕识别失败，请检查模型和可用内存。');
    const raw = await fs.readFile(path.join(dir, 'speech.srt'), 'utf8').catch(() => {
      throw new Error('未能读取本地识别结果，请检查模型和磁盘空间。');
    });
    check(signal);
    const result = cleanSrt(raw, duration);
    progress(1);
    return result;
  } catch (error) {
    check(signal);
    throw error;
  } finally {
    if (path.dirname(dir) === root && path.basename(dir).startsWith('lumacut-asr-')) {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  }
}

module.exports = { transcribe };
