'use strict';

const path = require('node:path');
const { spawn } = require('node:child_process');
const { render, publish, encoder, check } = require('./export.cjs');

// A closed renderer, IPC failure, or cancellation must not leave FFmpeg
// waiting indefinitely on stdin. Remove listeners after every frame rather
// than racing each request against a single long-lived promise.
async function receiveFrame(nextFrame, index, fps, signal) {
  signal.throwIfAborted();
  let abort, timer;
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => reject(new Error('等待预览画面超时，请检查素材是否可正常播放')), 60000);
      Promise.resolve(nextFrame(index, index / fps)).then(resolve, reject);
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

function jpegBuffer(data, width, height) {
  const bytes = ArrayBuffer.isView(data)
    ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    : data instanceof ArrayBuffer ? Buffer.from(data) : null;
  // Check every SOF, since FFmpeg can silently resize a mismatched JPEG.
  if (bytes?.length >= 12 && bytes.readUInt16BE(0) === 0xffd8 &&
      bytes.readUInt16BE(bytes.length - 2) === 0xffd9) {
    let pos = 2;
    while (pos + 9 < bytes.length && bytes[pos] === 0xff) {
      const type = bytes[pos + 1], length = bytes.readUInt16BE(pos + 2);
      if (length < 2 || pos + 2 + length > bytes.length || type === 0xda) break;
      if (type === 0xc0 || type === 0xc1 || type === 0xc2) {
        if (bytes.readUInt16BE(pos + 5) !== height || bytes.readUInt16BE(pos + 7) !== width)
          throw new Error('渲染画面尺寸与导出分辨率不一致');
        return bytes;
      }
      pos += length + 2;
    }
  }
  throw new Error('渲染器返回了无效的 JPEG 画面');
}

async function encodeFrames(job, dir, filename, frames) {
  const { ffmpeg, signal, onProgress, options, nextFrame } = job;
  const { fps = 30, width = 1920, height = 1080 } = options;
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n',
    '-protocol_whitelist', 'pipe', '-f', 'image2pipe', '-framerate', String(fps),
    '-threads:v', '2', '-c:v', 'mjpeg', '-i', 'pipe:0',
    '-protocol_whitelist', 'file', '-i', 'audio.m4a', '-map', '0:v:0', '-map', '1:a:0',
    '-vf', 'scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,setsar=1,format=yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    ...encoder(options), '-c:a', 'copy', '-map_metadata', '-1', '-map_chapters', '-1', '-movflags', '+faststart', filename];
  check(signal);
  const stop = new AbortController();
  const proc = spawn(ffmpeg, args, { cwd: dir, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  let errors = '', failure;
  const fail = error => {
    failure ??= error;
    stop.abort(failure);
  };
  const cancel = () => {
    fail(Object.assign(new Error('导出已取消'), { name: 'AbortError', code: 'ABORT_ERR' }));
    proc.kill();
  };
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', chunk => { errors = (errors + chunk).slice(-1600); });
  proc.stdin.on('error', fail);
  proc.on('error', fail);
  const closed = new Promise(resolve => proc.once('close', code => {
    if (code !== 0) fail(new Error(`视频编码失败 (${code}) ${errors.trim()}`));
    resolve();
  }));
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    let lastUpdate = 0;
    for (let i = 0; i < frames; i++) {
      const data = await receiveFrame(nextFrame, i, fps, stop.signal);
      stop.signal.throwIfAborted();
      const frame = jpegBuffer(data, width, height);
      // Backpressure bounds JS memory to one rendered frame regardless of
      // output resolution or the length of the timeline.
      await new Promise((resolve, reject) => proc.stdin.write(frame, err => err ? reject(err) : resolve()));
      if (Date.now() - lastUpdate >= 70 || i === frames - 1) {
        onProgress?.(0.1 + 0.88 * (i + 1) / frames);
        lastUpdate = Date.now();
      }
    }
    proc.stdin.end();
    await closed;
    check(signal);
    if (failure) throw failure;
  } catch (error) {
    proc.kill();
    await closed;
    check(signal);
    if (errors && error.code === 'EPIPE') throw new Error('视频编码失败 ' + errors.trim());
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

async function renderFrames(job) {
  const { project, ffmpeg, ffprobe, signal, onProgress, options = {}, nextFrame } = job;
  if (options.format === 'm4a') return render(job);
  const { format = 'mp4', fps = 30, width = 1920, height = 1080 } = options;
  if (!['mp4', 'hevc'].includes(format) || !Number.isFinite(fps) || fps < 1 || fps > 120 ||
      ![width, height].every(n => Number.isInteger(n) && n >= 2 && n <= 8192 && n % 2 === 0))
    throw new Error('导出分辨率、格式或帧率无效');
  if (typeof nextFrame !== 'function') throw new Error('渲染器尚未启动');
  return publish(job, async (dir, filename) => {
    const { duration } = await render({
      project, ffmpeg, ffprobe, signal, output: path.join(dir, 'audio.m4a'),
      options: { format: 'm4a', quality: options.quality },
      onProgress: p => onProgress?.(p * 0.1)
    });
    const frames = Math.round(duration * fps);
    if (frames < 1) throw new Error('时间线过短，无法导出');
    await encodeFrames({ ...job, options }, dir, filename, frames);
    return { duration, frames };
  });
}

module.exports = { renderFrames };
