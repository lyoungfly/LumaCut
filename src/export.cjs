'use strict';

// Render a timeline from the original media. No shell, network inputs, or user
// text/filenames in the FFmpeg expression language. The last step publishes a
// verified, finished file exclusively, even if a second export raced us.
const path = require('node:path');
const fs = require('node:fs/promises');
const { createReadStream, createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { COPYFILE_EXCL } = require('node:fs').constants;
const { spawn } = require('node:child_process');
const RATE = 48000;
const fixed = n => Number(n.toFixed(8)).toString();
const clamp = (n, lo, hi, fallback) => Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;

function check(signal) {
  if (signal?.aborted) throw Object.assign(new Error('导出已取消'), { name: 'AbortError', code: 'ABORT_ERR' });
}

function run(program, args, cwd, signal, progress) {
  check(signal);
  return new Promise((resolve, reject) => {
    const proc = spawn(program, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const cancel = () => proc.kill();
    signal?.addEventListener('abort', cancel, { once: true });
    let stdout = '', stderr = '', spawnError;
    proc.stdout.setEncoding('utf8');
    proc.stderr.setEncoding('utf8');
    proc.stdout.on('data', chunk => {
      stdout += chunk;
      if (progress) {
        const lines = stdout.split(/\r?\n/);
        stdout = lines.pop();
        for (const line of lines) {
          const match = /^out_time_us=(\d+)$/.exec(line);
          if (match) progress(Number(match[1]) / 1e6);
        }
      }
    });
    proc.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-5000); });
    proc.on('error', error => { spawnError = error; });
    proc.once('close', code => {
      signal?.removeEventListener('abort', cancel);
      try {
        check(signal);
        if (spawnError) throw spawnError;
        if (code !== 0) throw new Error(`导出失败 (${code}) ${stderr.trim().slice(-1600)}`);
        resolve(stdout);
      } catch (error) { reject(error); }
    });
  });
}

function assTime(seconds) {
  const t = Math.round(seconds * 100);
  const two = n => String(n).padStart(2, '0');
  return `${Math.floor(t / 360000)}:${two(Math.floor(t / 6000) % 60)}:${two(Math.floor(t / 100) % 60)}.${two(t % 100)}`;
}

function makeAss(captions = [], style = {}, width, height, duration) {
  const rgb = /^#[a-f0-9]{6}$/i.test(style.textColor) ? style.textColor.slice(1) : 'FFFFFF';
  const color = rgb.match(/../g).reverse().join('');
  const size = clamp(style.fontSize, 4, 500, 52) * height / 1080;
  const requestedY = Math.round(clamp(style.textY, 0, 1, 0.85) * height);
  const events = [];
  for (const { start, end, text } of captions) {
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= Math.max(start, 0) || start >= duration || !text) continue;
    const margin = Math.min(height / 2, String(text).split(/\r\n?|\n/).length * size * 0.66 + height * 0.02);
    const y = Math.round(Math.max(margin, Math.min(height - margin, requestedY)));
    // Break "\N" and similar control sequences with a zero-width space.
    const literal = String(text).replaceAll('\\', '\\\u200b').replace(/[{}]/g, ch => '\\' + ch)
      .replaceAll('\0', '').replace(/\r\n?|\n/g, '\\N');
    const when = assTime(Math.max(0, start)) + ',' + assTime(Math.min(duration, end));
    events.push(`Dialogue: 0,${when},Default,,0,0,0,,{\\pos(${width / 2},${y})}${literal}`);
  }
  if (!events.length) return '';
  // YaHei's Windows line height is about 1.32 em. libass uses this height,
  // whereas browser canvas font sizes specify one em.
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
ScaledBorderAndShadow: yes
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Microsoft YaHei,${fixed(size * 1.32)},&H00${color},&H00${color},&H18000000,&H80000000,-1,0,0,0,100,100,0,0,1,${fixed(Math.max(1, size * 0.065))},0,5,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join('\n')}
`;
}

function zoomFilter(clip, frames) {
  const start = clamp(clip.zoom, 1, 3, 1);
  const end = clamp(clip.endZoom, 1, 3, start);
  if (start === 1 && end === 1) return '';
  // perspective evaluates sub-pixel sample coordinates. Integer crops jitter
  // considerably in a slow push-in, especially at low export resolutions.
  // Unlike setpts N, the perspective filter's "on" starts at 1.
  const z = start === end ? fixed(start) : `(${fixed(start)}+(${fixed(end - start)})*(on-1)/${Math.max(1, frames - 1)})`;
  const x = `W*(1-1/${z})*${fixed(clamp(clip.focusX, 0, 1, 0.5))}`;
  const y = `H*(1-1/${z})*${fixed(clamp(clip.focusY, 0, 1, 0.5))}`;
  const right = `${x}+W/${z}`, bottom = `${y}+H/${z}`;
  return `,perspective=x0=${x}:y0=${y}:x1=${right}:y1=${y}:x2=${x}:y2=${bottom}:x3=${right}:y3=${bottom}:eval=${start === end ? 'init' : 'frame'}`;
}

function tempo(speed) {
  const steps = [];
  while (speed < 0.5) { steps.push(0.5); speed *= 2; }
  while (speed > 2) { steps.push(2); speed /= 2; }
  if (speed !== 1) steps.push(speed);
  return steps.map(n => ',atempo=' + fixed(n)).join('');
}

function fades(track, samples) {
  const n = key => Math.min(samples, Math.round(clamp(track[key], 0, 86400, 0) * RATE));
  const a = n('fadeIn'), b = n('fadeOut');
  return (a ? `,afade=t=in:ss=0:ns=${a}` : '') + (b ? `,afade=t=out:ss=${samples - b}:ns=${b}` : '');
}

function encoder({ format = 'mp4', fps = 30, quality = 'medium' }) {
  const hevc = format === 'hevc';
  const crf = quality === 'high' ? 16 : quality === 'low' ? 27 : 21;
  const args = ['-c:v', hevc ? 'libx265' : 'libx264', '-crf', String(crf + (hevc ? 3 : 0)),
    '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', String(fps), '-fps_mode', 'cfr', '-threads:v', '8'];
  if (hevc) args.push('-tag:v', 'hvc1', '-x265-params', 'pools=6:log-level=error');
  return args;
}

async function writePng(file, source, width, height) {
  if (typeof source !== 'string' || !source.startsWith('data:image/png;base64,')) throw new Error('画布图片格式无效');
  const data = Buffer.from(source.slice(22), 'base64');
  if (data.length < 24 || data.readUInt32BE(0) !== 0x89504e47 ||
      data.readUInt32BE(16) !== width || data.readUInt32BE(20) !== height) throw new Error('画布图片尺寸不符');
  await fs.writeFile(file, data);
}

async function build(project, options, dir, { primary, raw = false, before = 0 } = {}) {
  const { format = 'mp4', width = 1920, height = 1080, fps = 30, quality = 'medium', background, mask } = options;
  const { x, y, w, h } = options.rect || { x: 0, y: 0, w: width, h: height };
  const video = format !== 'm4a';
  if (!['mp4', 'hevc', 'm4a'].includes(format)) throw new Error('不支持的导出格式');
  if (!Number.isFinite(fps) || fps < 1 || fps > 120) throw new Error('帧率无效');
  if (video && (![width, height, x, y, w, h].every(Number.isInteger) || width % 2 || height % 2 ||
      Math.max(width, height) > 8192 || Math.min(w, h) < 2 || x < 0 || y < 0 || x + w > width || y + h > height)) {
    throw new Error('导出分辨率或画布尺寸无效');
  }
  const audioOnly = !project.clips?.length;
  if (audioOnly && video) throw new Error('请先把素材添加到视频轨道');
  if (audioOnly && !project.music?.length) throw new Error('请先添加音频素材');
  const media = new Map(project.media.map(item => [item.id, item]));
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n', '-stats_period', '0.2', '-progress', 'pipe:1',
    '-filter_complex_threads', '6'];
  const filters = [], sounds = [], pictures = [], mix = [], narration = [];
  let inputCount = 0, duration = 0, frameCount = 0, sampleCount = 0;
  function input(file, seek = 0, len = 0, still = false, keepPreroll = false) {
    args.push('-protocol_whitelist', 'file', '-threads', '2');
    if (seek > 0) args.push('-ss', fixed(seek));
    // When retaining keyframe pre-roll, an input -t counts from that earlier
    // keyframe. Trim by stream PTS in the filter graph instead.
    if (keepPreroll && seek > 0) args.push('-noaccurate_seek');
    else if (len > 0) args.push('-t', fixed(len));
    if (still) args.push('-framerate', String(fps));
    args.push('-i', file);
    return inputCount++;
  }
  function source(id) {
    const item = media.get(id);
    if (!item || !path.isAbsolute(item.path)) throw new Error('找不到本地素材，请检查工程文件');
    return item;
  }
  const audioFormat = `aresample=${RATE}:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo`;
  const tracks = (project.music || []).map(music => {
    const item = source(music.mediaId);
    const start = music.start ?? 0, offset = music.in ?? 0;
    const speed = clamp(music.speed, 0.25, 4, 1);
    const seconds = ((music.out ?? item.duration) - offset) / speed;
    if (![start, offset, seconds].every(Number.isFinite) || start < 0 || offset < 0 || seconds <= 0) throw new Error('音轨时间无效');
    return { music, item, start, offset, speed, seconds };
  });
  if (audioOnly) {
    // A silent reference spanning the mix preserves delayed starts, overlaps and muted tails.
    for (const track of tracks) duration = Math.max(duration, track.start + track.seconds);
    sampleCount = Math.round(duration * RATE);
    filters.push(`anullsrc=r=${RATE}:cl=stereo,aformat=sample_fmts=fltp,atrim=end_sample=${sampleCount}[silence]`);
    sounds.push('[silence]');
  }
  for (const [i, clip] of (project.clips || []).entries()) {
    const item = source(clip.mediaId);
    const start = clip.in ?? 0, length = clip.out - start, speed = clip.speed ?? 1;
    const freeze = clip.freeze > 0;
    const seconds = freeze ? clip.freeze : length / speed;
    if (item.kind === 'audio' || ![start, speed, seconds].every(Number.isFinite) || start < 0 || speed < 0.05 ||
        speed > 32 || seconds <= 0 || seconds > 86400) throw new Error(`第 ${i + 1} 段素材的类型或时长无效`);
    const image = item.kind === 'image';
    const volume = clamp(clip.volume, 0, 2, 1);
    const audible = item.hasAudio && !image && !freeze && volume > 0;
    // Round cumulative boundaries, not individual clip lengths. Adjacent
    // fractional cuts cannot introduce accumulating audio/video drift.
    duration += seconds;
    const frames = Math.round(duration * fps) - frameCount;
    const samples = Math.round((before + duration) * RATE) - Math.round(before * RATE) - sampleCount;
    frameCount += frames;
    sampleCount += samples;
    if (primary) continue;
    // Keep some preceding video for near-EOF cuts (the last visible frame
    // can start before the requested seek position). The same offset must
    // be removed from audio before changing its tempo.
    const pre = image || !video ? 0 : Math.min(freeze ? 1 : 0.15, start);
    const idx = (video && frames > 0) || audible
      ? input(item.path, image ? 0 : start - pre, image ? 0 : pre + (freeze ? 0.5 : length), false, video) : null;
    if (video && frames > 0) {
      const fit = project.style?.fit === 'cover'
        ? `scale=${w}:${h}:force_original_aspect_ratio=increase:reset_sar=1:flags=bicubic,format=yuv420p,crop=${w}:${h}:(iw-ow)*${fixed(clamp(clip.focusX,0,1,.5))}:(ih-oh)*${fixed(clamp(clip.focusY,0,1,.5))},setsar=1`
        : `scale=${w}:${h}:force_original_aspect_ratio=decrease:reset_sar=1:flags=bicubic,format=yuv420p,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`;
      // Select the frame covering the requested instant, matching the canvas
      // decoder, including cuts inside long held frames in VFR recordings.
      const playback = freeze ? 1 : speed;
      const epsilon = Math.min(0.00101, 0.1 * playback / fps);
      const sample = `trim=end=${fixed(pre + (freeze ? 0.5 : length))},settb=AVTB,setpts=(PTS-${fixed(pre + epsilon)}/TB)/${fixed(playback)},tpad=stop_mode=clone:stop=-1,fps=${fps}:start_time=0:round=up,`;
      const time = image || freeze
        ? (image ? 'trim=end_frame=1,format=gbrap,premultiply=inplace=1,' : sample + 'trim=end_frame=1,') +
          `${fit},loop=loop=${frames}:size=1,settb=1/${fps},setpts=N,fps=${fps},trim=end_frame=${frames}`
        : `${sample}trim=end_frame=${frames},${fit}`;
      filters.push(`[${idx}:V:0]${time},settb=AVTB,setpts=N/(${fps}*TB)${zoomFilter(clip, frames)}[v${i}]`);
      pictures.push(`[v${i}]`);
    }
    if (samples > 0) {
      const sound = audible
        ? `[${idx}:a:0]${audioFormat},atrim=start=${fixed(pre)}:end=${fixed(pre + length)},asetpts=N/SR/TB${tempo(speed)},volume=${fixed(volume)},apad=whole_len=${samples}`
        : `anullsrc=r=${RATE}:cl=stereo,aformat=sample_fmts=fltp`;
      filters.push(`${sound},atrim=end_sample=${samples},asetpts=N/SR/TB${fades(clip, samples)}[a${i}]`);
      sounds.push(`[a${i}]`);
    }
  }
  if (!sampleCount || (video && !frameCount)) throw new Error('时间线过短，无法导出');
  if (primary) {
    args.push('-protocol_whitelist', 'file', '-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', primary);
    filters.push(`[${inputCount++}:a:0]aformat=sample_fmts=fltp,apad=whole_len=${sampleCount},atrim=end_sample=${sampleCount}[main]`);
  } else filters.push(`${sounds.join('')}concat=n=${sounds.length}:v=0:a=1[main]`);
  if (raw) {
    await fs.writeFile(path.join(dir, 'primary.ffgraph'), filters.join(';\n'));
    args.push('-/filter_complex', 'primary.ffgraph', '-map', '[main]', '-c:a', 'pcm_f32le', '-f', 'f32le');
    return { args, duration };
  }
  for (const [i, { music, item, start, offset, speed, seconds }] of tracks.entries()) {
    const len = Math.min(seconds, duration - start);
    const vol = clamp(music.volume, 0, 2, 1);
    if (len <= 0 || vol === 0) continue;
    const index = input(item.path, offset, len * speed);
    const n = Math.max(1, Math.round(len * RATE));
    filters.push(`[${index}:a:0]${audioFormat}${tempo(speed)},apad=whole_len=${n},atrim=end_sample=${n},asetpts=N/SR/TB,volume=${fixed(vol)}${fades(music, n)},adelay=${Math.round(start * RATE)}S:all=1[m${i}]`);
    (music.voice === true ? narration : mix).push(`[m${i}]`);
  }
  let bus = '[main]';
  // Voiceovers retain full level and participate in the detector even when
  // the video is muted, frozen or contains no audio track.
  if (narration.length) {
    filters.push(bus + narration.join('') +
      `amix=inputs=${narration.length + 1}:duration=first:normalize=0[foreground]`);
    bus = '[foreground]';
  }
  if (mix.length) {
    filters.push(mix.join('') + (mix.length > 1 ? `amix=inputs=${mix.length}:duration=longest:normalize=0,` : '') +
      `apad=whole_len=${sampleCount},atrim=end_sample=${sampleCount}[music]`);
    if (project.style?.duck) {
      // The music compressor is keyed only from the primary signal. Silent
      // gaps, freezes and muted primary clips leave the bed at unity gain.
      filters.push(bus + 'asplit=2[voice][key]',
        '[music][key]sidechaincompress=threshold=0.018:ratio=6:attack=15:release=240:detection=rms:link=maximum[ducked]');
      bus = '[voice][ducked]';
    } else bus += '[music]';
    filters.push(bus + 'amix=inputs=2:duration=first:normalize=0[mix]');
    bus = '[mix]';
  }
  const normalize = project.style?.normalize ? `loudnorm=I=-16:TP=-1.5:LRA=11,aresample=${RATE},` : '';
  filters.push(bus + normalize + `alimiter=limit=0.98:level=0:latency=1,apad=whole_len=${sampleCount},atrim=end_sample=${sampleCount}[aout]`);
  if (video) {
    filters.push(`${pictures.join('')}concat=n=${pictures.length}:v=1:a=0,settb=AVTB,setpts=N/(${fps}*TB)[inside]`);
    let layer = '[inside]';
    if (mask) {
      await writePng(path.join(dir, 'mask.png'), mask, w, h);
      const idx = input('mask.png');
      filters.push(`[${idx}:v]format=gray[matte]`, '[inside][matte]alphamerge[rounded]');
      layer = '[rounded]';
    }
    if (background || mask || x || y || w !== width || h !== height) {
      if (background) {
        await writePng(path.join(dir, 'back.png'), background, width, height);
        const idx = input('back.png', 0, 0, true);
        filters.push(`[${idx}:v]format=yuv420p,loop=loop=${frameCount - 1}:size=1,setpts=N/(${fps}*TB)[bg]`);
      } else filters.push(`color=black:s=${width}x${height}:r=${fps},trim=end_frame=${frameCount}[bg]`);
      filters.push(`[bg]${layer}overlay=x=${x}:y=${y}:eval=init:ts_sync_mode=nearest[full]`);
      layer = '[full]';
    }
    const ass = makeAss(project.captions, project.style, width, height, duration);
    if (ass) await fs.writeFile(path.join(dir, 'titles.ass'), ass, 'utf8');
    filters.push(layer + (ass ? 'ass=titles.ass,' : '') + 'format=yuv420p[vout]');
  }
  await fs.writeFile(path.join(dir, 'timeline.ffgraph'), filters.join(';\n'));
  args.push('-/filter_complex', 'timeline.ffgraph');
  if (video) args.push('-map', '[vout]', ...encoder(options));
  args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', quality === 'low' ? '128k' : '192k',
    '-ar', String(RATE), '-map_metadata', '-1', '-map_chapters', '-1', '-movflags', '+faststart');
  if (process.platform === 'win32' && args.join(' ').length > 31000) throw new Error('当前素材路径总长度超出 Windows 限制，请将工程分段导出');
  return { args, duration, frames: frameCount, video };
}

// Limit simultaneous file handles and decoders on long, heavily cut projects.
// Store only the primary track as 32-bit PCM, preserving sample boundaries and
// headroom. Apply music, ducking, normalization and AAC encoding once at the end.
async function batchPrimary({ project, ffmpeg, signal, onProgress }, dir) {
  let before = 0;
  const name = 'primary.f32le';
  const file = path.join(dir, name);
  const count = project.clips.length;
  for (let i = 0; i < count; i += 32) {
    check(signal);
    const clips = project.clips.slice(i, i + 32);
    const part = path.join(dir, 'chunk.f32le');
    const { args, duration } = await build({ ...project, clips }, { format: 'm4a' }, dir, { raw: true, before });
    await run(ffmpeg, [...args, 'chunk.f32le'], dir, signal, seconds => {
      onProgress?.(0.55 * (i + clips.length * Math.min(1, seconds / duration)) / count);
    });
    await pipeline(createReadStream(part), createWriteStream(file, { flags: 'a' }), { signal });
    await fs.unlink(part);
    before += duration;
  }
  return name;
}

async function render(job) {
  const { project, ffmpeg, onProgress, signal, options = {} } = job;
  return publish(job, async (dir, filename) => {
    const batch = options.format === 'm4a' && project.clips?.length > 32;
    const primary = batch ? await batchPrimary(job, dir) : null;
    const { args, duration, frames } = await build(project, options, dir, { primary });
    let last = 0;
    await run(ffmpeg, [...args, filename], dir, signal, seconds => {
      const fraction = Math.min(0.99, seconds / duration);
      if (fraction > last) {
        last = fraction;
        onProgress?.(batch ? 0.55 + 0.45 * fraction : fraction);
      }
    });
    return { duration, frames };
  });
}

async function publish({ output, ffprobe, onProgress, signal, options = {} }, produce) {
  check(signal);
  const dest = path.resolve(output);
  try {
    await fs.lstat(dest);
    throw Object.assign(new Error('文件已存在，请另选文件名'), { code: 'EEXIST' });
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const dir = await fs.mkdtemp(path.join(path.dirname(dest), '.lumacut-'));
  try {
    onProgress?.(0);
    const video = options.format !== 'm4a';
    const filename = video ? 'result.mp4' : 'result.m4a';
    const { duration, frames } = await produce(dir, filename);
    if (ffprobe) {
      const info = JSON.parse(await run(ffprobe, ['-v', 'error', '-show_entries',
        'stream=codec_type,codec_name,nb_frames,width,height:format=duration', '-of', 'json', filename], dir, signal));
      const v = info.streams.find(s => s.codec_type === 'video');
      if ((video && (Number(v?.nb_frames) !== frames || v.width !== (options.width ?? 1920) ||
          v.height !== (options.height ?? 1080) || v.codec_name !== (options.format === 'hevc' ? 'hevc' : 'h264'))) ||
          !info.streams.some(s => s.codec_type === 'audio' && s.codec_name === 'aac') ||
          Math.abs(Number(info.format.duration) - duration) > Math.max(0.1, 1 / (options.fps || 30))) {
        throw new Error('成片时长或帧数与工程不符，请检查素材时长及片段入点');
      }
    }
    check(signal);
    const result = path.join(dir, filename);
    try { await fs.link(result, dest); }
    catch (err) {
      if (!['ENOTSUP', 'EPERM', 'ENOSYS', 'EINVAL', 'EXDEV'].includes(err.code)) throw err;
      await fs.copyFile(result, dest, COPYFILE_EXCL);
    }
    onProgress?.(1);
    return { output: dest, duration };
  } finally {
    // Only the fresh, privately generated work directory is ever removed.
    if (path.dirname(dir) === path.dirname(dest) && path.basename(dir).startsWith('.lumacut-')) {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  }
}

module.exports = { render, publish, encoder, check };
