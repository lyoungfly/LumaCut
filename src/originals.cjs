'use strict';

// Full-resolution, frame-stepped decoding for the canvas exporter. Each live
// layer holds a single previous JPEG; FFmpeg stalls on its pipe while the UI
// renders. No per-frame subprocesses or temporary images on disk.
const path = require('node:path');
const { spawn } = require('node:child_process');
const LIMIT = 4; // primary + three concurrent video overlays
const MAX_IMAGE = 96 * 1024 * 1024;
const EOI = Buffer.from([0xff, 0xd9]);
const decimal = n => n.toFixed(9);

async function* jpegStream(stdout) {
  // FFmpeg's own MJPEG encoder escapes FF bytes in entropy-coded data.
  // Account for split markers as well as multiple images in a pipe read.
  let chunks = [], size = 0, lastFF = false;
  for await (const bytes of stdout) {
    let start = 0;
    while (start < bytes.length) {
      const marker = lastFF && bytes[start] === 0xd9 ? start - 1 : bytes.indexOf(EOI, start);
      const complete = marker >= start || (lastFF && bytes[start] === 0xd9);
      const end = complete ? marker + 2 : bytes.length;
      size += end - start;
      if (size > MAX_IMAGE) throw new Error('原视频单帧数据过大');
      chunks.push(bytes.subarray(start, end));
      if (complete) {
        const image = Buffer.concat(chunks, size);
        if (size < 4 || image.readUInt16BE(0) !== 0xffd8) throw new Error('原视频解码返回了异常画面');
        chunks = [];
        size = 0;
        lastFF = false;
        yield image;
      } else lastFF = bytes[end - 1] === 0xff;
      start = end;
    }
  }
  if (size > 0) throw new Error('原视频画面数据不完整');
}

function stream(ffmpeg, file, time, rate, lookback) {
  // Seeking just before a cut keeps the frame covering that instant, even
  // near EOF. Map output timestamps to source seconds at fps/playbackSpeed.
  const pre = Math.min(time, lookback);
  // Decimal timestamps for 24/30/60 fps do not land on integer microseconds.
  // WebM quantizes the seek offset and the frame timestamp independently.
  // Tolerate a combined millisecond before ceiling the sample time; otherwise
  // an exact cut can repeat the preceding frame.
  const epsilon = Math.min(0.00101, 0.1 / rate);
  const filter = [
    'settb=AVTB', 'setpts=PTS-' + decimal(pre + epsilon) + '/TB',
    'tpad=stop_mode=clone:stop_duration=2',
    'fps=fps=' + decimal(rate) + ':start_time=0:round=up'
  ].join(',');
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin',
    '-protocol_whitelist', 'file', '-ss', decimal(time - pre), '-noaccurate_seek', '-threads:v', '2', '-i', file,
    '-an', '-sn', '-dn', '-map', '0:V:0', '-map_metadata', '-1',
    '-filter_threads', '2', '-vf', filter, '-c:v', 'mjpeg', '-threads:v', '2',
    '-pix_fmt', 'yuvj444p', '-q:v', '2', '-f', 'image2pipe', 'pipe:1'];
  const proc = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const iter = jpegStream(proc.stdout);
  let error = '', stopped = false;
  proc.on('error', err => { error = err.message; });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', chunk => { error = (error + chunk).slice(-600); });
  function stop() {
    if (stopped) return;
    stopped = true;
    proc.stdout.destroy();
    if (proc.exitCode === null) proc.kill();
  }
  return {
    file, rate, origin: time, index: 0, last: null, stop,
    async read() {
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; stop(); }, 25000);
      try {
        const result = await iter.next();
        if (result.done && error) throw new Error('原视频解码失败 ' + error.trim());
        if (result.done) return null;
        this.index++;
        this.last = result.value;
        return this.last;
      } finally {
        clearTimeout(timer);
        if (timedOut) throw new Error('原视频解码超时，请检查文件');
      }
    }
  };
}

function createDecoder({ ffmpeg, signal }) {
  const cache = new Map();
  let closed = false, tail = Promise.resolve(), sequence = 0;
  function check() {
    if (closed || signal?.aborted) throw Object.assign(new Error('原视频解码已取消'), { name: 'AbortError', code: 'ABORT_ERR' });
  }
  function drop(key) {
    cache.get(key)?.stop();
    cache.delete(key);
  }
  function makeRoom() {
    if (cache.size < LIMIT) return;
    const [oldest, head] = cache.entries().next().value;
    let victim = oldest;
    // A plain LRU cyclically evicts every active stream when layers exceed
    // capacity. Prefer the newest one-shot reader as an overflow slot; retire
    // inactive clips normally after a few rounds of requests.
    if (sequence - head.used <= LIMIT * 3) {
      for (const [key, item] of cache) if (!item.reused) victim = key;
    }
    drop(victim);
  }
  function close() {
    closed = true;
    signal?.removeEventListener('abort', close);
    for (const key of cache.keys()) drop(key);
  }
  signal?.addEventListener('abort', close, { once: true });

  async function read({ key, path: file, time, fps, speed = 1 }) {
    check();
    if (typeof file !== 'string' || !path.isAbsolute(file) || ![time, fps, speed].every(Number.isFinite) ||
        time < 0 || fps < 1 || fps > 120 || speed < 0 || speed > 32 || (speed > 0 && speed < 0.05))
      throw new Error('原视频解码参数无效');
    const rate = fps / (speed || 1);
    const tolerance = Math.min(0.001, 0.2 / rate);
    sequence++;
    let s = cache.get(key);
    if (s && s.file === file && s.rate === rate) {
      s.used = sequence;
      s.reused = true;
      cache.delete(key);
      cache.set(key, s);
      const expected = s.origin + s.index / rate;
      if (s.last && Math.abs(time - (expected - 1 / rate)) < tolerance) return s.last;
      if (Math.abs(time - expected) >= tolerance) s = null;
    } else s = null;
    const open = lookback => {
      drop(key);
      makeRoom();
      const item = stream(ffmpeg, file, time, rate, lookback);
      item.used = sequence;
      cache.set(key, item);
      return item;
    };
    try {
      s ??= open(0.2);
      let bytes = await s.read();
      check();
      // Low-frame-rate captures may have their very last frame well before
      // the encoded duration. Retry once with a longer seek pre-roll.
      if (!bytes && time > 0.2) bytes = await open(2).read();
      check();
      if (!bytes) throw new Error('原视频中没有该时刻的画面');
      return bytes;
    } catch (err) {
      drop(key);
      check();
      throw err;
    }
  }
  function frame(request) {
    // A simultaneous Promise.all of layers cannot evict an active reader.
    // Decoder processes still run in parallel until their pipes fill.
    const result = tail.then(() => read(request));
    tail = result.then(() => {}, () => {});
    return result;
  }
  return { frame, close };
}

module.exports = { createDecoder };
