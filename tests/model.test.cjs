'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Run the exact browser script in a fresh realm for each test. Replace only DOM,
// playback and file bridges. Undo snapshots and time calculations remain real.
const source = fs.readFileSync(path.resolve(__dirname, '../ui/model.js'), 'utf8');
function editor() {
  const notices = [];
  const context = vm.createContext({
    window: {}, crypto: { randomUUID }, structuredClone, notices,
    pause() {}, refresh() {}, followHead() {}
  });
  vm.runInContext(source, context, { filename: 'ui/model.js' });
  const e = vm.runInContext(`
    mark = () => { dirty = true };
    toast = s => notices.push(s);
    ({
      get p() { return P }, get sel() { return sel }, set sel(id) { sel = id },
      get at() { return at }, set at(t) { at = t },
      get undoCount() { return undoList.length }, get redoCount() { return redoList.length },
      undo() { restore(undoList, redoList) }, redo() { restore(redoList, undoList) },
      clipFor, spans, locate, len, duration, cut, duplicate, removeSelected,
      addMedia, addFromPool, getSelected, readSrt, asSrt, cleanProject, notices
    })
  `, context);
  e.p.media.push(
    { id: 'v', kind: 'video', duration: 14, path: 'v.mp4', hasAudio: true, url: 'luma://v', thumb: 'data:image/png', peaks: [1,2] },
    { id: 'i', kind: 'image', duration: 5, path: 'i.png' },
    { id: 'a', kind: 'audio', duration: 3, path: 'a.wav', hasAudio: true }
  );
  return e;
}
function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-7, actual + ' != ' + expected);
}
function setup(e, props = {}) {
  e.addMedia(e.p.media[0]);
  Object.assign(e.getSelected(), {
    in: 2, out: 12, speed: 2, zoom: 1.2, endZoom: 2.2, focusX: 0.3, focusY: 0.8, ...props
  });
  return e.getSelected();
}

test('SRT round trip preserves multilingual text, milliseconds, long hours and ordering across CRLF and BOM', () => {
  const e = editor();
  const raw = '\ufeff4\r\n01:02:03,045 --> 01:02:09,100\r\n<b>第二段</b>\r\n字幕 🎵\r\n \r\n' +
    '3\r\n00:00:01,020 --> 00:00:02,950\r\n<i>第一段</i> / One <u>two</u>\r\n';
  const caps = e.readSrt(raw);
  assert.equal(caps.length, 2);
  assert.notEqual(caps[0].id, caps[1].id);
  close(caps[0].start, 1.02);
  close(caps[1].start, 3723.045);
  assert.equal(caps[0].text, '第一段 / One two');
  assert.equal(caps[1].text, '第二段\n字幕 🎵');
  e.p.captions = [...caps].reverse();
  const out = e.asSrt();
  assert.equal(out, '1\n00:00:01,020 --> 00:00:02,950\n第一段 / One two\n\n2\n01:02:03,045 --> 01:02:09,100\n第二段\n字幕 🎵\n');
  assert.equal(e.p.captions[0].text, '第二段\n字幕 🎵');
  const again = e.readSrt(out);
  for (const [i, item] of again.entries()) {
    close(item.start, caps[i].start);
    close(item.end, caps[i].end);
    assert.equal(item.text, caps[i].text);
  }
});

test('VTT accepts cue settings and non-indexed times, ignores empty/reversed cues and reports wholly invalid files', () => {
  const e = editor();
  const vtt = 'WEBVTT\n\nintro\n00:01.234 --> 00:03.500 align:start\n你好\n\n' +
    '00:04.200 --> 00:04.199\n倒序\n\n00:05.000 --> 00:06.000\n';
  const cues = e.readSrt(vtt);
  assert.equal(cues.length, 1);
  close(cues[0].start, 1.234);
  close(cues[0].end, 3.5);
  assert.equal(cues[0].text, '你好');
  assert.throws(() => e.readSrt('WEBVTT\n\n没有时间码'), /有效的字幕/);
  assert.throws(() => e.readSrt('00:00:01,000 --> 00:00:01,000\nzero'), /有效的字幕/);
});

test('Split uses clip-local source time after previous clips, preserves interpolated zoom and duration', () => {
  for (const speed of [0.25, 0.5, 1, 1.6, 2, 4]) {
    const e = editor();
    e.addMedia(e.p.media[1]);
    const original = setup(e, { speed });
    const total = e.duration(), point = 5 + 3 / speed;
    e.at = point;
    e.cut(point);
    assert.equal(e.p.clips.length, 3);
    const [, a, b] = e.p.clips;
    assert.equal(a.id, original.id);
    assert.notEqual(b.id, original.id);
    assert.equal(e.sel, b.id);
    close(a.in, 2); close(a.out, 5); close(b.in, 5); close(b.out, 12);
    close(a.endZoom, 1.5); close(b.zoom, 1.5); close(b.endZoom, 2.2);
    close(a.focusX, 0.3); close(b.focusY, 0.8);
    close(e.duration(), total);
    assert.equal(e.locate(point).c.id, b.id);
    assert.equal(e.locate(point - 0.005).c.id, a.id);
    assert.equal(e.locate(total).c.id, b.id);
  }
});

test('Split on either edge and exactly at joins is rejected without leaving tiny clips or extra undo steps', () => {
  const e = editor();
  setup(e);
  setup(e);
  for (const t of [0, 0.02, 4.98, 5, 5.01, 9.97, 10]) e.cut(t);
  assert.equal(e.p.clips.length, 2);
  assert.equal(e.duration(), 10);
  assert.equal(e.undoCount, 0);
  assert.equal(e.notices.length, 7);
});

test('Undo and redo restore the exact playhead and a valid selected clip after split or freeze', () => {
  for (const freeze of [false, true]) {
    const e = editor();
    const original = setup(e);
    e.at = 1.25;
    e.cut(e.at, freeze);
    const afterId = e.sel;
    assert.notEqual(afterId, original.id);
    assert.equal(e.undoCount, 1);
    e.undo();
    assert.equal(e.p.clips.length, 1);
    assert.equal(e.sel, original.id);
    assert.equal(e.getSelected().id, original.id);
    assert.equal(e.at, 1.25);
    e.redo();
    assert.equal(e.p.clips.length, freeze ? 3 : 2);
    assert.equal(e.sel, afterId);
    assert.equal(e.at, 1.25);
    e.undo();
    e.duplicate();
    assert.equal(e.redoCount, 0);
  }
});

test('Freeze samples the right source frame and zoom, inserts two seconds, and can itself be split', () => {
  const e = editor();
  setup(e);
  e.at = 2;
  e.cut(2, true);
  const [a, still, b] = e.p.clips;
  assert.equal(e.sel, still.id);
  close(a.out, 6); close(b.in, 6); close(still.in, 6); close(still.freeze, 2);
  close(still.zoom, 1.6); close(still.endZoom, 1.6);
  close(e.duration(), 7);
  e.cut(2.75);
  assert.equal(e.p.clips.length, 4);
  close(e.p.clips[1].freeze, 0.75);
  close(e.p.clips[2].freeze, 1.25);
  close(e.p.clips[1].in, e.p.clips[2].in);
  close(e.duration(), 7);
});

test('Near-edge freezes preserve the original duration and append exactly two seconds without tiny fragments', () => {
  for (const t of [0, 0.015, 4.99, 5]) {
    const e = editor();
    setup(e);
    e.cut(t, true);
    assert.equal(e.p.clips.length, 2);
    const video = e.p.clips.find(c => !c.freeze);
    close(video.in, 2); close(video.out, 12);
    close(e.duration(), 7);
    close(e.getSelected().freeze, 2);
  }
});

test('Duplicate and delete work independently on picture, music and caption tracks with undo', () => {
  const e = editor();
  const a = setup(e);
  e.duplicate();
  const b = e.getSelected();
  assert.notEqual(a.id, b.id);
  close(b.speed, a.speed); close(b.endZoom, a.endZoom);
  close(e.at, 5); close(e.duration(), 10);
  e.addFromPool('a', 0, 0.5);
  const song = e.getSelected();
  e.duplicate();
  assert.equal(e.p.music.length, 2);
  close(e.getSelected().start, 3.5);
  assert.notEqual(e.sel, song.id);
  e.removeSelected();
  assert.equal(e.p.music.length, 1);
  e.p.captions = [{ id: 'cap', start: 1.1, end: 2.5, text: '一句话' }];
  e.sel = 'cap';
  e.duplicate();
  const cap = e.getSelected();
  assert.equal(cap.text, '一句话');
  close(cap.start, 2.5); close(cap.end, 3.9);
  e.removeSelected();
  assert.equal(e.p.captions.length, 1);
  e.undo();
  assert.equal(e.sel, cap.id);
  assert.equal(e.p.captions.length, 2);
  e.redo();
  e.sel = a.id;
  e.removeSelected();
  assert.equal(e.p.clips.length, 1);
  assert.equal(e.p.clips[0].id, b.id);
  close(e.duration(), 5);
  e.removeSelected();
  assert.equal(e.p.clips.length, 0);
  assert.equal(e.sel, '');
  assert.equal(e.p.captions.length, 1);
  assert.equal(e.p.music.length, 1);
  e.undo();
  assert.equal(e.sel, b.id);
  assert.equal(e.getSelected().id, b.id);
});

test('Audio-only duration uses the last audible timeline boundary, and pictures retain priority', () => {
  const e = editor();
  close(e.duration(), 0);
  e.addMedia(e.p.media[2], 0, 7);
  Object.assign(e.getSelected(), { in: 1, speed: 2 });
  e.addMedia(e.p.media[2], 0, 1);
  close(e.duration(), 8);
  e.addMedia(e.p.media[1]);
  close(e.duration(), 5);
  e.removeSelected();
  close(e.duration(), 8);
  e.undo();
  close(e.duration(), 5);
});

test('Saved projects exclude temporary media URLs, thumbnails and waveforms without mutating the live pool', () => {
  const e = editor();
  setup(e);
  const saved = e.cleanProject();
  assert.equal(saved.media[0].path, 'v.mp4');
  assert.equal(saved.clips[0].mediaId, 'v');
  for (const key of ['url', 'thumb', 'peaks']) {
    assert.equal(key in saved.media[0], false);
    assert.equal(key in e.p.media[0], true);
  }
});
