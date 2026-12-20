'use strict';

const { randomUUID } = require('node:crypto');

const EPS = 1e-8;
const END_SLOP = 0.001; // millisecond timecodes for fractional-frame sources
const round = n => Math.round(n * 1e9) / 1e9;
const mix = (a, b, t) => round(a + (b - a) * Math.max(0, Math.min(1, t)));
const duration = c => c.freeze > 0 ? c.freeze : (c.out - c.in) / (c.speed ?? 1);
const valid = (n, min = 0, max = 1e7) => Number.isFinite(n) && n >= min && n <= max;

function selection(ranges, length) {
  if (!Array.isArray(ranges) || !ranges.length || ranges.length > 300)
    throw new Error('请选择 1 到 300 个剪辑区间。');
  const windows = [];
  let at = 0;
  for (const [i, r] of ranges.entries()) {
    if (!r || !valid(r.start, -END_SLOP, length) || !valid(r.end, 0, length + END_SLOP) ||
        Math.min(length, r.end) - Math.max(0, r.start) <= EPS)
      throw new Error(`第 ${i + 1} 个剪辑区间无效，请检查起止时间和主轨时长。`);
    const start = Math.max(0, r.start), end = Math.min(length, r.end);
    windows.push({ start, end, at });
    at += end - start;
  }
  if (!valid(at, 1 / 48, 1e7)) throw new Error('成片时长超出范围，请至少保留一个视频帧。');
  return { windows, total: round(at) };
}

// Camera keys live in media time, not edit time. Match the smoothstep used
// by cameraPose/samplePoints at a cut between two existing control points.
function keyAt(keys, t) {
  const right = keys.findIndex(k => k.t >= t);
  if (right <= 0 || Math.abs(keys[right].t - t) <= EPS)
    return { ...(right === -1 ? keys.at(-1) : keys[right]), t };
  const a = keys[right - 1], b = keys[right];
  const f = (t - a.t) / (b.t - a.t);
  const s = f * f * (3 - 2 * f);
  return { t, x: mix(a.x, b.x, s), y: mix(a.y, b.y, s), z: mix(a.z, b.z, s) };
}

function limitKeys(c) {
  if (!c.keys?.length) return;
  const keys = c.keys;
  if (!Array.isArray(keys) || keys.some((k, i) => !k || !valid(k.t) || !valid(k.x, 0, 1) ||
      !valid(k.y, 0, 1) || !valid(k.z, 1, 3) || (i > 0 && k.t < keys[i - 1].t)))
    throw new Error('镜头关键帧数据无效。');
  if (c.freeze > 0) c.keys = [keyAt(keys, c.in)];
  else c.keys = [keyAt(keys, c.in), ...keys.filter(k => k.t > c.in + EPS && k.t < c.out - EPS), keyAt(keys, c.out)];
}

// New cuts inside the body of a sound must not restart an old fade.
function trimFades(c, a, b, full) {
  if (c.fadeIn) c.fadeIn = round(Math.min(b - a, Math.max(0, c.fadeIn - a)));
  if (c.fadeOut) c.fadeOut = round(Math.min(b - a, Math.max(0, c.fadeOut - (full - b))));
}

function trimZoom(c, a, b, full) {
  const z = c.zoom ?? 1, end = c.endZoom ?? z;
  c.zoom = mix(z, end, a / full);
  c.endZoom = mix(z, end, b / full);
}

function sourceSlice(c, a, b, full) {
  if (c.freeze > 0) c.freeze = round(b - a);
  else {
    const start = c.in, speed = c.speed ?? 1;
    c.in = round(start + a * speed);
    c.out = round(Math.min(c.out, start + b * speed));
  }
  trimFades(c, a, b, full);
}

// A selection is an ordered edit list. Windows may overlap, repeat or run in
// reverse order. Secondary items intersect each window once, even when the
// window spans several primary clips.
function montage(project, ranges) {
  if (!Array.isArray(project?.media) || !Array.isArray(project.clips) || !project.clips.length ||
      ['captions', 'music', 'overlays', 'markers'].some(k => !Array.isArray(project[k] ?? [])))
    throw new Error('请先打开含有主轨画面的工程。');
  const out = structuredClone({ ...project, clips: [], music: [], captions: [], markers: [], overlays: [] });
  const sources = new Map(out.media.map(m => [m.id, m]));
  const used = new Set(sources.keys());
  function copy(item) {
    const next = structuredClone(item);
    if (typeof item.id !== 'string' || !/^[\w-]{1,100}$/.test(item.id) || used.has(item.id)) next.id = randomUUID();
    used.add(next.id);
    return next;
  }
  let length = 0;
  const clips = project.clips.map(c => {
    const start = length;
    if (!c || !sources.has(c.mediaId) || sources.get(c.mediaId).kind === 'audio' ||
        !valid(c.in) || !valid(c.out) || !valid(c.speed, 0.25, 4) || !valid(c.freeze ?? 0, 0, 86400) ||
        !valid(duration(c), EPS, 86400)) throw new Error('主轨片段的素材、入点、出点或速度无效。');
    length += duration(c);
    return { c, start, end: length };
  });
  const { windows, total } = selection(ranges, length);
  const voices = [];
  for (const item of project.music ?? []) {
    if (!item || !sources.has(item.mediaId) || !valid(item.start) || !valid(item.in) || !valid(item.out) ||
        item.out <= item.in || !valid(item.speed ?? 1, 0.25, 4)) throw new Error('声音片段时间或速度无效。');
    if (item.voice === true) voices.push(item);
  }
  for (const w of windows) {
    const projectTime = t => Math.min(total, round(w.at + (t - w.start)));
    function overlap(start, end) {
      if (!valid(start) || !valid(end, start)) throw new Error('字幕或叠加轨道的时间无效。');
      const left = Math.max(w.start, start), right = Math.min(w.end, end);
      if (right - left <= EPS) return null;
      return { start: projectTime(left), end: projectTime(right), a: left - start, b: right - start, full: end - start };
    }
    for (const { c, start, end } of clips) {
      if (start >= w.end) break;
      if (end <= w.start) continue;
      const part = overlap(start, end);
      if (!part) continue;
      const next = copy(c);
      sourceSlice(next, part.a, part.b, part.full);
      trimZoom(next, part.a, part.b, part.full);
      limitKeys(next);
      out.clips.push(next);
    }
    for (const item of project.captions ?? []) {
      const part = overlap(item.start, item.end);
      if (part) out.captions.push({ ...copy(item), start: part.start, end: part.end });
    }
    for (const item of project.overlays ?? []) {
      const part = overlap(item.start, item.end);
      if (!part) continue;
      const next = { ...copy(item), start: part.start, end: part.end };
      if (item.mediaId) {
        const source = sources.get(item.mediaId);
        if (!source) throw new Error('叠加图层的素材缺失。');
        if (source.kind === 'video') next.in = round((item.in ?? 0) + part.a * (item.speed ?? 1));
        trimZoom(next, part.a, part.b, part.full);
      }
      out.overlays.push(next);
    }
    for (const m of project.markers ?? []) {
      if (!valid(m.t)) throw new Error('标记时间无效。');
      // Half-open windows avoid duplicating a shared marker. A marker at
      // the original end belongs to the closing window of the source.
      if (m.t >= w.start - EPS && (m.t < w.end - EPS ||
          (Math.abs(w.end - length) <= EPS && Math.abs(m.t - length) <= EPS)))
        out.markers.push({ ...copy(m), t: projectTime(Math.max(w.start, m.t)) });
    }
    for (const item of voices) {
      const part = overlap(item.start, item.start + duration(item));
      if (!part) continue;
      const next = { ...copy(item), start: part.start };
      sourceSlice(next, part.a, part.b, part.full);
      out.music.push(next);
    }
  }
  // A soundtrack has its own clock. Reordering pictures must not reorder
  // its bars or create extra loops. Keep the original cue and trim only EOF.
  for (const item of project.music ?? []) {
    if (item.voice === true || item.start >= total - EPS) continue;
    const next = copy(item);
    next.out = round(Math.min(item.out, item.in + (total - item.start) * (item.speed ?? 1)));
    if (next.fadeIn) next.fadeIn = Math.min(next.fadeIn, duration(next));
    if (next.fadeOut) next.fadeOut = Math.min(next.fadeOut, duration(next));
    out.music.push(next);
  }
  out.captions.sort((a, b) => a.start - b.start);
  out.markers.sort((a, b) => a.t - b.t);
  return out;
}

module.exports = { montage };
