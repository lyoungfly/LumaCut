'use strict';

const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { createInterface } = require('node:readline');
const path = require('node:path');

const EPS = 1e-6;
const duration = c => c.freeze > 0 ? c.freeze : (c.out - c.in) / c.speed;
const lengthOf = clips => clips.reduce((s, c) => s + duration(c), 0);
const bound = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const round = v => Math.round(v * 1000000) / 1000000;
const seconds = v => Number(v.toFixed(2)) + ' 秒';

function check(signal) {
  if (signal?.aborted) throw Object.assign(new Error('已取消剪辑分析。'), { name: 'AbortError' });
}

// Parse complete commands before doing any work. Punctuation in caption text is literal.
const captionPrefix = /^(?:在(?:这里|当前位置|播放头)?|给我|帮我)?(?:添加|加上|加|插入|新增|写上)?(?:一条|一行)?字幕\s*(?:[:：]\s*|\s+|(?=[“「"『]))(.+)$/u;
function commands(prompt) {
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('请输入剪辑指令，例如「删除静音」。');
  if (prompt.length > 4096) throw new Error('指令过长，请分开处理。');
  const result = [];
  for (let line of prompt.split(/[;；\r\n]/)) {
    line = line.trim();
    while (line) {
      const caption = line.match(captionPrefix);
      if (caption) {
        const text = caption[1].trim().replace(/^(?:“(.+)”|「(.+)」|"(.+)"|『(.+)』)$/, '$1$2$3$4');
        if (!text.trim()) throw new Error('请在「添加字幕：」后面输入文字。');
        result.push({ kind: 'caption', text });
        break;
      }
      const sep = line.search(/[,，、]/);
      const chunk = sep < 0 ? line : line.slice(0, sep);
      line = sep < 0 ? '' : line.slice(sep + 1).trim();
      if (chunk.trim()) result.push(parse(chunk.trim()));
    }
  }
  if (!result.length || result.length > 16) throw new Error('一次请输入 1 到 16 条指令。');
  return result;
}

function parse(input) {
  let s = input.normalize('NFKC').replace(/\s+/g, '').replace(/[。.!]+$/, '')
    .replace(/^(?:请|帮我|给我|然后|再|把|将|自动|智能|一键)+/, '');
  const prefix = s.match(/^(?:全部片段|所有片段|整个视频|整片|全片|全部|(?:当前|选中|这个)(?:的)?(?:片段|视频)?)/)?.[0];
  const scope = !prefix ? 'auto' : /^(当前|选中|这个)/.test(prefix) ? 'selected' : 'all';
  if (prefix) s = s.slice(prefix.length).replace(/^的/, '');
  let m;
  if ((m = s.match(/^(?:删除|去掉|移除|去除|去|清除|剪掉|删掉|删|裁掉)(?:超过|大于|长于)?(?:(\d+(?:\.\d+)?)秒(?:以上)?的?)?(?:静音|无声|停顿|空白|静默)(?:片段|部分|段落|段)?$/)) || s === '口播精剪') {
    const threshold = Number(m?.[1] ?? 0.55);
    if (threshold < 0.4 || threshold > 60) throw new Error('静音检测时长请设在 0.4 到 60 秒之间。');
    return { kind: 'silence', threshold, scope: scope === 'auto' ? 'all' : scope };
  }
  if ((m = s.match(/^(?:镜头|画面)?(?:缓慢|缓缓|慢慢|轻微|平滑|慢速)?(?:推进|推近|放大|推镜头)(?:(?:到|至)?(\d+(?:\.\d+)?)(倍|%|x)?)?$/i))) {
    const zoom = m[1] ? Number(m[1]) / (m[2] === '%' ? 100 : 1) : 1.18;
    if (zoom <= 1 || zoom > 3) throw new Error('推进倍率请设为大于 1 倍，最高 3 倍。');
    return { kind: 'zoom', zoom, scope };
  }
  if ((m = s.match(/^(?:变速|加速|减速|速度|倍速|播放速度|调速)?(?:为|设为|调为|调到|调整为|调整到|改为|改成|至|到)?(\d+(?:\.\d+)?)(?:倍速?|[xX×])$/))) {
    const speed = Number(m[1]);
    if (speed < 0.25 || speed > 4) throw new Error('速度请设在 0.25 到 4 倍之间。');
    return { kind: 'speed', speed, scope };
  }
  if ((m = s.match(/^(配乐|背景音乐|音乐|BGM|原声|原音|视频|声音)?(?:音量)?(?:设置为|设为|调整到|调到|改为|调为|调整为|改成|到|为)?(?:(\d+(?:\.\d+)?)%|(静音|取消静音|恢复原声))$/i))) {
    const volume = m[3] ? (m[3] === '静音' ? 0 : 1) : Number(m[2]) / 100;
    const music = /^(配乐|背景音乐|音乐|BGM)$/i.test(m[1]);
    if (volume > 2) throw new Error('音量请设在 0% 到 200% 之间。');
    return { kind: 'volume', music, volume, scope };
  }
  if (scope !== 'selected') {
    if ((m = s.match(/^(?:剪掉|裁掉|去掉|删除|删掉|去除|移除|去|剪|删)(?:视频)?(开头|片头|最前面|前面|前|头|结尾|片尾|最后|后面|后|尾)的?(\d+(?:\.\d+)?)秒$/))) {
      const amount = Number(m[2]);
      if (!(amount > 0 && isFinite(amount))) throw new Error('请指定正数秒数。');
      return { kind: 'trim', head: /^(开头|片头|最前面|前面|前|头)$/.test(m[1]), amount };
    }
    if ((m = s.match(/^(?:视频|画面|画布|比例|画幅)?(?:转为|转成|换成|改为|改成|切换到|设置为|设为|转|调整为)?(竖屏|竖版|横屏|横版|方形|正方形|原比例|原始比例|16:9|9:16|4:3|1:1)(?:视频|比例|画幅)?$/))) {
      const ratio = { 竖屏:'9:16', 竖版:'9:16', 横屏:'16:9', 横版:'16:9', 方形:'1:1', 正方形:'1:1', 原比例:'source', 原始比例:'source' }[m[1]] || m[1];
      return { kind: 'ratio', ratio };
    }
  }
  throw new Error('未识别「' + input.slice(0, 32) + '」。可试「删除静音，转为竖屏，全片1.2倍速」。');
}

// Decode only the used source interval. No prompt text is passed to FFmpeg.
async function detect(ffmpeg, file, clip, threshold, signal, progress) {
  check(signal);
  if (!ffmpeg || !file || !path.isAbsolute(file) || /^[/\\]{2}/.test(file)) {
    throw new Error('请先连接本机素材，再分析静音。');
  }
  const len = clip.out - clip.in;
  const cuts = [];
  let start, decoded = 0;
  const p = spawn(ffmpeg, [
    '-hide_banner', '-nostdin', '-nostats', '-loglevel', 'info', '-progress', 'pipe:1',
    '-protocol_whitelist', 'file', '-ss', String(clip.in), '-t', String(len), '-i', file,
    '-vn', '-sn', '-dn', '-map', '0:a:0',
    '-af', 'aresample=48000:async=1:first_pts=0,silencedetect=noise=-38dB:d=' + threshold, '-f', 'null', '-'
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const stop = () => p.kill();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    createInterface({ input: p.stdout }).on('line', line => {
      if (!line.startsWith('out_time_us=')) return;
      decoded = Math.max(decoded, Number(line.slice(12)) / 1e6 || 0);
      progress(bound(decoded / len, 0, 1));
    });
    createInterface({ input: p.stderr }).on('line', line => {
      const m = line.match(/^\[Parsed_silencedetect_\d+ @ [^\]]+\] silence_(start|end): ([-+e.\d]+)/i);
      if (!m || !isFinite(Number(m[2]))) return;
      const t = bound(Number(m[2]), 0, len);
      if (m[1] === 'start') start = t;
      else if (start !== undefined) {
        if (t > start) cuts.push([start, t]);
        start = undefined;
      }
    });
    const code = await new Promise(resolve => {
      p.once('error', () => resolve(-1));
      p.once('close', resolve);
    });
    check(signal);
    if (code !== 0) throw new Error('无法分析「' + path.basename(file) + '」的音轨，请确认原文件可读且包含声音。');
  } finally {
    signal?.removeEventListener('abort', stop);
  }
  // Preserve entirely silent clips, missing audio, and a safety margin around speech.
  if (Math.min(decoded, len) - cuts.reduce((n, [a,b]) => n + b - a, 0) < 0.12) return [];
  const pad = 0.12;
  return cuts.map(([a,b]) => [a < 0.04 ? 0 : a + pad, b > len - 0.04 ? len : b - pad])
    .filter(([a,b]) => b - a > 0.08);
}

function targets(ctx, scope) {
  const selected = scope === 'selected' || (scope === 'auto' && ctx.selected.size);
  const clips = ctx.project.clips.filter(c => !selected || ctx.selected.has(c.id));
  if (!clips.length) throw new Error(selected ? '请先选中要处理的视频片段。' : '请先将视频或图片加入时间线。');
  return clips;
}

// Single monotonic time map for playhead, captions and music across every ripple edit.
function ripple(ctx, parts) {
  const p = ctx.project;
  let total = 0;
  for (const part of parts) {
    part.at = total;
    total += duration(part.clip);
    part.end = total;
  }
  if (!parts.length || total < 0.08) throw new Error('处理后没有足够的画面，请减少要剪掉的时长。');
  function locate(t) {
    let l = 0, r = parts.length;
    while (l < r) {
      const mid = (l + r) >> 1;
      if (parts[mid].to <= t) l = mid + 1;
      else r = mid;
    }
    const part = parts[l];
    if (!part) return { value: total, advance: 0 };
    const f = Math.max(0, (t - part.from) / (part.to - part.from));
    return { value: round(part.at + f * (part.end - part.at)), advance: Math.max(0, part.from - t) };
  }
  ctx.time = locate(ctx.time).value;
  p.clips = parts.map(part => part.clip);
  p.captions = p.captions.map(c => ({
    ...c, start: locate(c.start).value, end: locate(c.end).value
  })).filter(c => c.end - c.start >= 0.04);
  if(p.markers)p.markers=p.markers.filter(m=>parts.some(part=>m.t>=part.from&&m.t<=part.to))
    .map(m=>({...m,t:locate(m.t).value}));
  // Project one secondary source onto each surviving interval. Its own playback
  // speed is relative to the old timeline, so compose it with the rate change.
  function intersect(item, end) {
    const pieces = [];
    const rate = item.speed || 1;
    for (const part of parts) {
      const a = Math.max(item.start, part.from), b = Math.min(end, part.to);
      if (b - a < .02) continue;
      const ratio = (part.to - part.from) / (part.end - part.at);
      pieces.push({
        start: round(part.at + (a - part.from) / ratio),
        end: round(part.at + (b - part.from) / ratio),
        in: round((item.in || 0) + (a - item.start) * rate),
        out: round((item.in || 0) + (b - item.start) * rate),
        speed: round(ratio * rate)
      });
    }
    return pieces;
  }
  if(p.overlays)p.overlays=p.overlays.flatMap(o=>{
    const item=o.mediaId&&p.media.find(m=>m.id===o.mediaId);
    if(item?.kind!=='video'){
      const start=locate(o.start).value,end=locate(o.end).value;
      return end-start>=.04?[{...o,start,end}]:[];
    }
    return intersect(o, o.end).map(({ start, end, in: sourceIn, speed }, i) => ({
      ...o, id: i ? randomUUID() : o.id, start, end, in: sourceIn, speed
    }));
  });
  p.music = p.music.flatMap(m => {
    if (m.voice === true) {
      // A detached original or dubbing must skip the exact source intervals
      // removed from the picture. Avoid extra edits at continuous, same-rate joins.
      const rate = m.speed || 1;
      const voice = [];
      for (const piece of intersect(m, m.start + (m.out - m.in) / rate)) {
        if (piece.speed < .25 || piece.speed > 4) {
          throw new Error('旁白或已分离原声的同步速度会超出 0.25 到 4 倍，请缩小变速幅度。');
        }
        const prev = voice.at(-1);
        if (prev && prev.speed === piece.speed && Math.abs(prev.end - piece.start) < EPS &&
            Math.abs(prev.out - piece.in) < EPS) {
          prev.end = piece.end;
          prev.out = piece.out;
        } else voice.push(piece);
      }
      return voice.map(({ start, end, in: sourceIn, out, speed }, i) => {
        const item = { ...m, id: i ? randomUUID() : m.id, start, in: sourceIn, out, speed };
        // Apply a fade only once at the outer edge, not at each new cut.
        if (m.fadeIn) item.fadeIn = i ? 0 : Math.min(end - start, round(m.fadeIn * rate / speed));
        if (m.fadeOut) item.fadeOut = i === voice.length - 1 ? Math.min(end - start, round(m.fadeOut * rate / speed)) : 0;
        return item;
      });
    }
    // Keep background music continuous. Trim its head if its start was removed.
    const { value: start, advance } = locate(m.start);
    const end = locate(m.start + (m.out - m.in)/(m.speed||1)).value;
    const sourceIn = round(m.in + advance*(m.speed||1));
    const out = Math.min(m.out, round(sourceIn + (end - start)*(m.speed||1)));
    return out - sourceIn >= .04 ? [{ ...m, start, in: sourceIn, out }] : [];
  });
}

function split(ctx, removals, preserveMotion) {
  const parts = [];
  let pos = 0, removed = 0;
  for (const clip of ctx.project.clips) {
    const len = duration(clip);
    const cuts = removals.get(clip.id) || [];
    if (!cuts.length) {
      parts.push({ from: pos, to: pos + len, clip });
      pos += len;
      continue;
    }
    const keep = [];
    let from = 0;
    for (const [a,b] of [...cuts, [len, len]]) {
      if (a - from >= 0.04) keep.push([from, a]);
      from = b;
    }
    const remain = keep.reduce((n, [a,b]) => n + b - a, 0);
    removed += len - remain;
    const zoom = x => round(clip.zoom + x * (clip.endZoom - clip.zoom));
    let elapsed = 0;
    for (const [a,b] of keep) {
      const next = { ...clip, id: elapsed ? randomUUID() : clip.id };
      if (ctx.selected.has(clip.id)) ctx.selected.add(next.id);
      if (clip.freeze > 0) next.freeze = round(b - a);
      else {
        next.in = round(clip.in + a * clip.speed);
        next.out = round(clip.in + b * clip.speed);
      }
      next.zoom = zoom(preserveMotion ? elapsed / remain : a / len);
      elapsed += b - a;
      next.endZoom = zoom(preserveMotion ? elapsed / remain : b / len);
      parts.push({ from: pos + a, to: pos + b, clip: next });
    }
    pos += len;
  }
  ripple(ctx, parts);
  return removed;
}

async function silence(ctx, command, progress) {
  const media = new Map(ctx.project.media.map(m => [m.id, m]));
  const positions = new Map();
  let cursor = 0;
  for (const clip of ctx.project.clips) {
    positions.set(clip.id, cursor);
    cursor += duration(clip);
  }
  // Detaching a clip's own audio mutes the embedded track. Only an audible,
  // source-aligned copy of that recording can stand in for it during detection.
  const voices = ctx.project.music.filter(m => m.voice === true && m.volume > 0);
  const candidates = targets(ctx, command.scope).filter(c => {
    const m = media.get(c.mediaId);
    if (m?.kind !== 'video' || !m.hasAudio || c.freeze) return false;
    return c.volume > 0 || voices.some(v => {
      const elapsed = positions.get(c.id) - v.start, rate = v.speed || 1;
      return v.mediaId === c.mediaId && elapsed >= -EPS && Math.abs(rate - c.speed) < EPS &&
        Math.abs(v.in + elapsed * rate - c.in) <= .001 && v.out >= c.out - .001;
    });
  });
  if (!candidates.length) throw new Error('没有可分析的原声，请添加带声音的视频并打开原声音量。');
  const cache = new Map(), removals = new Map();
  const total = candidates.reduce((sum, c) => sum + c.out - c.in, 0);
  let processed = 0, count = 0;
  for (const c of candidates) {
    check(ctx.signal);
    const key = JSON.stringify([c.mediaId, c.in, c.out]);
    const len = c.out - c.in;
    if (!cache.has(key)) {
      cache.set(key, await detect(ctx.ffmpeg, media.get(c.mediaId).path, c, command.threshold,
        ctx.signal, f => progress((processed + f * len) / total)));
    }
    const cuts = cache.get(key);
    if (cuts.length) removals.set(c.id, cuts.map(([a,b]) => [a / c.speed, b / c.speed]));
    count += cuts.length;
    processed += len;
    progress(processed / total);
  }
  if (!count) return '未发现可安全剪掉的静音，整段无声的视频已保留';
  const removed = split(ctx, removals, true);
  const note = ctx.project.clips.length > 32 ? '\n剪辑后有 ' + ctx.project.clips.length +
    ' 个片段，导出会占用较多内存。也可尝试「删除超过1秒的静音」。' : '';
  return '剪掉 ' + count + ' 处静音，共 ' + seconds(removed) + '（保留语音前后各 0.12 秒）' + note;
}

function edit(ctx, cmd) {
  const p = ctx.project;
  if (cmd.kind === 'ratio') {
    p.style.ratio = cmd.ratio;
    return '画幅设为' + (cmd.ratio === 'source' ? '原比例' : ' ' + cmd.ratio);
  }
  if (cmd.kind === 'caption') {
    const len = lengthOf(p.clips);
    let start = ctx.time, end = Math.min(start + 3, len);
    for (const c of [...p.captions].sort((a,b) => a.start - b.start)) {
      if (c.end <= start) continue;
      if (c.start >= end) break;
      if (c.start - start >= 0.5) { end = c.start; break; }
      start = c.end;
      end = Math.min(start + 3, len);
    }
    if (end - start < 0.2) throw new Error('播放头后没有足够的字幕空位，请将播放头移到更早的位置。');
    p.captions.push({ id: randomUUID(), start, end, text: cmd.text });
    p.captions.sort((a,b) => a.start - b.start);
    return '添加字幕「' + cmd.text + '」（' + seconds(start) + ' 至 ' + seconds(end) + '）';
  }
  if (cmd.kind === 'trim') {
    const total = lengthOf(p.clips), cuts = new Map();
    let pos = 0;
    for (const c of p.clips) {
      const len = duration(c);
      const a = cmd.head ? 0 : Math.max(0, total - cmd.amount - pos);
      const b = cmd.head ? Math.min(len, cmd.amount - pos) : len;
      if (a < b - EPS) cuts.set(c.id, [[a,b]]);
      pos += len;
    }
    return '剪掉' + (cmd.head ? '开头 ' : '结尾 ') + seconds(split(ctx, cuts, false));
  }
  if (cmd.music) {
    if (!p.music.length) throw new Error('请先添加配乐。');
    for (const m of p.music) m.volume = cmd.volume;
    return '配乐音量设为 ' + round(cmd.volume * 100) + '%';
  }
  const clips = targets(ctx, cmd.scope);
  if (cmd.kind === 'zoom') {
    for (const c of clips) { c.zoom = 1; c.endZoom = cmd.zoom; }
    return clips.length + ' 个片段从原始大小缓慢推进到 ' + cmd.zoom + ' 倍';
  }
  const media = new Map(p.media.map(m => [m.id, m]));
  if (cmd.kind === 'volume') {
    const audible = clips.filter(c => media.get(c.mediaId)?.hasAudio && !c.freeze);
    if (!audible.length) throw new Error('目标片段没有可调节的原声。');
    for (const c of audible) c.volume = cmd.volume;
    return audible.length + ' 个片段原声音量设为 ' + round(cmd.volume * 100) + '%';
  }
  const affected = new Set(clips.filter(c => !c.freeze && media.get(c.mediaId)?.kind === 'video'));
  if (!affected.size) throw new Error('请选择可变速的视频片段，图片和定格画面会保持原时长。');
  let pos = 0;
  const parts = p.clips.map(c => {
    const from = pos;
    pos += duration(c);
    return { from, to: pos, clip: affected.has(c) ? { ...c, speed: cmd.speed } : c };
  });
  ripple(ctx, parts);
  return affected.size + ' 个视频片段设为 ' + cmd.speed + ' 倍速';
}

async function suggest({ project, selectedId, time = 0, prompt, ffmpeg, signal, onProgress }) {
  check(signal);
  const list = commands(prompt);
  const p = structuredClone(project);
  p.captions ??= [];
  p.music ??= [];
  if (p.clips.some(c => !Number.isFinite(duration(c)) || duration(c) <= 0)) throw new Error('请先修复时间线中时长无效的片段。');
  const ctx = { project: p, selected: new Set(p.clips.filter(c => c.id === selectedId).map(c => c.id)),
    time: bound(Number(time) || 0, 0, lengthOf(p.clips)), ffmpeg, signal };
  const summaries = [];
  const before = lengthOf(p.clips);
  onProgress?.(0);
  for (const [index, cmd] of list.entries()) {
    check(signal);
    const progress = f => onProgress?.((index + f) / list.length);
    summaries.push(cmd.kind === 'silence' ? await silence(ctx, cmd, progress) : edit(ctx, cmd));
    progress(1);
  }
  check(signal);
  const after = lengthOf(p.clips);
  if (Math.abs(after - before) > EPS) {
    summaries.push('总时长 ' + seconds(before) + ' → ' + seconds(after) +
      ((project.music?.length || project.captions?.length) ? '，字幕和配乐位置同步调整' : ''));
  }
  return { project: p, summary: summaries.join('\n') };
}

function rippleCut({project,selectedId,time,side}){
  const p=structuredClone(project);
  const i=p.clips.findIndex(c=>c.id===selectedId);
  if(i<0||!['whole','left','right'].includes(side)||!Number.isFinite(time))throw Error('请先选中主轨片段。');
  const clip=p.clips[i],start=lengthOf(p.clips.slice(0,i)),len=duration(clip);
  const off=time-start;
  if(side!=='whole'&&(off<.04||len-off<.04))throw Error('请把播放头移到主轨片段内部。');
  const a=side==='right'?off:0,b=side==='left'?off:len;
  const ctx={project:p,time,selected:new Set([selectedId])};
  split(ctx,new Map([[clip.id,[[a,b]]]]),false);
  return {project:p,time:round(start+a),removed:round(b-a)};
}

module.exports = { suggest, rippleCut };
