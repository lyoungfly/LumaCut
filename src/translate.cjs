'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const child = require('node:child_process');

const instructions = [
  'You are a professional Chinese-to-English subtitle translator. Translate each numbered Chinese subtitle into concise, natural English. Preserve the exact numeric prefix and output ONE line per subtitle. No notes. Never merge or skip lines. Glossary: 大家好 = Hello everyone; 剪辑 = editing; 字幕 = subtitles.',
  'Example input:', '1. 这里是上海。', '2. 我们准备好了。',
  'Example output:', '1. This is Shanghai.', '2. We are ready.'
].join('\n');

function check(signal) {
  if (signal?.aborted) throw Object.assign(new Error('已取消本地字幕翻译'), { name: 'AbortError', code: 'ABORT_ERR' });
}

function parseSrt(srt) {
  if (typeof srt !== 'string' || !srt.trim()) throw Error('没有可供翻译的中文字幕。');
  const ids = new Set();
  const stamps = /^(\d+):([0-5]\d):([0-5]\d),(\d{3})\s*-->\s*(\d+):([0-5]\d):([0-5]\d),(\d{3})$/;
  const ms = (h,m,s,sub) => ((h*60+Number(m))*60+Number(s))*1000+Number(sub);
  return srt.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').trim().split(/\n[ \t]*\n+/).map((block, i) => {
    const [id, time, ...lines] = block.split('\n');
    const match = time?.match(stamps);
    const text = lines.join(' ').trim();
    if (!/^\d+$/.test(id) || ids.has(id) || !match || ms(...match.slice(1,5)) >= ms(...match.slice(5)) ||
        !text || text.includes('-->')) throw Error('第 '+(i+1)+' 条字幕编号、时间码或内容无效，无法逐条翻译。');
    if (text.length > 480) throw Error('第 '+id+' 条字幕过长，请先拆成短句。');
    ids.add(id);
    return { id, block, text: text.replace(/[<>]/g, ' ') };
  });
}

function validateRows(raw, cues) {
  const lines = raw.trim().replace(/\s*\[end of text\]\s*$/, '').trim().split(/\r?\n/);
  if (lines.length !== cues.length) throw Error('英文字幕条数不匹配，已停止以防止字幕错位。');
  return lines.map((line, i) => {
    const match = line.match(/^(\d+)\. (.+)$/);
    const text = match?.[2].trim();
    if (!match || match[1] !== String(i+1) || !text || text.includes('-->') ||
        /[\u3400-\u9fff]/.test(text) || (/[\u3400-\u9fff]/.test(cues[i].text) && !/[A-Za-z]/.test(text))) {
      throw Error('第 '+cues[i].id+' 条英文字幕缺失或错行，翻译未应用。');
    }
    return cues[i].block+'\n'+text;
  });
}

async function batch(cues, tools, dir, signal) {
  check(signal);
  // Constrain decoding to exactly one numbered English line for each input cue.
  // Original IDs, Chinese text and timestamps never come back from the model.
  const body = cues.map((cue,i) => (i+1)+'. '+cue.text).join('\n');
  const prompt = '<|im_start|>system\n'+instructions+'<|im_end|>\n<|im_start|>user\n'+body+
    '<|im_end|>\n<|im_start|>assistant\n';
  const grammar = 'root ::= '+cues.map((_, i) => JSON.stringify((i?'\n':'')+(i+1)+'. ')+' line').join(' ')+
    ' "\\n"?\nline ::= [ -~’“”–—…]+\n';
  await fs.writeFile(path.join(dir,'prompt.txt'), prompt, { mode:0o600 });
  check(signal);
  const proc = child.spawn(path.join(tools,'llama-completion.exe'), [
    '--offline', '-m', path.join(tools,'qwen2.5-1.5b-instruct-q4_k_m.gguf'), '-f', 'prompt.txt',
    '--grammar', grammar, '--no-display-prompt', '--no-conversation', '--no-warmup',
    '--temp', '0', '-n', String(160+body.length*2), '-c', '3072', '-t', '6', '-co', 'off'
  ], { cwd:dir, windowsHide:true, stdio:['ignore','pipe','ignore'] });
  const stop = () => proc.kill();
  signal?.addEventListener('abort', stop, { once:true });
  const timer = setTimeout(stop, 120000);
  try {
    let raw = '', failed = false;
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', s => { raw += s; if (raw.length > 16000) stop(); });
    proc.once('error', () => { failed = true; });
    const status = await new Promise(resolve => proc.once('close',resolve));
    check(signal);
    if (failed || status !== 0) throw Error('本地翻译未完成，请检查 bin/ai 下的 Qwen 模型和推理程序。');
    return validateRows(raw, cues);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

async function translateSrt({srt, ffmpeg, signal, onProgress}) {
  check(signal);
  const cues = parseSrt(srt);
  const tools = path.join(path.dirname(ffmpeg), 'ai');
  const base = path.resolve(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(base, 'lumacut-translate-'));
  try {
    const translated = [];
    onProgress?.(0);
    while (translated.length < cues.length) {
      check(signal);
      let end = translated.length, chars = 0;
      while (end < cues.length && end - translated.length < 10 && chars + cues[end].text.length <= 480) {
        chars += cues[end++].text.length;
      }
      translated.push(...await batch(cues.slice(translated.length, end), tools, dir, signal));
      onProgress?.(translated.length / cues.length);
    }
    check(signal);
    return translated.join('\n\n')+'\n';
  } finally {
    if (path.dirname(dir) === base && path.basename(dir).startsWith('lumacut-translate-')) {
      await fs.unlink(path.join(dir,'prompt.txt')).catch(()=>{});
      await fs.rmdir(dir).catch(()=>{});
    }
  }
}
module.exports = { translateSrt };
