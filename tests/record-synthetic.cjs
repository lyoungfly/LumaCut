'use strict';
// Run with node_modules/.bin/electron tests/record-synthetic.cjs.
// All inputs are synthetic. No desktop, microphone, or global keys are accessed.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { registerRecording } = require('../src/record.cjs');
const root = path.resolve(__dirname, '..');
const scratch = path.join(root, 'qa', 'rec');
fs.mkdirSync(scratch, { recursive: true });
app.setPath('userData', scratch);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const guard = setTimeout(() => { console.error('Test timed out'); app.exit(1); }, 25000);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function test() {
  const preload = path.join(scratch, 'mock.cjs');
  const html = path.join(scratch, 'mock.html');
  fs.writeFileSync(preload, `
    const {contextBridge,ipcRenderer}=require('electron');
    contextBridge.exposeInMainWorld('studio', {
      rec: require('../../src/record-preload.cjs')(ipcRenderer)
    });`);
  fs.writeFileSync(html, `<!doctype html><meta charset="utf-8">
    <link rel="stylesheet" href="../../ui/record.css">
    <style>*{box-sizing:border-box}</style>
    <script src="../../ui/record.js"></script>
    <body><script>
    window.icon = () => "";
    window.toast = msg => { window.failure = msg; };
    window.importPaths = paths => { window.saved = paths[0]; };
    const c = document.createElement('canvas');
    c.width = 320; c.height = 240;
    const ctx = c.getContext('2d');
    setInterval(() => {
      ctx.fillStyle = 'hsl('+((Date.now()/10)%360)+',60%,50%)';
      ctx.fillRect(0,0,320,240);
    }, 33);
    function sound(hz) {
      const audio = new AudioContext();
      const mix = audio.createMediaStreamDestination();
      const osc = audio.createOscillator();
      osc.frequency.value = hz;
      osc.connect(mix);
      osc.start();
      return mix.stream;
    }
    Object.defineProperty(navigator, 'mediaDevices', { value: {
      getDisplayMedia: async opts => {
        const stream = c.captureStream(30);
        if (opts.audio) stream.addTrack(sound(310).getAudioTracks()[0]);
        return stream;
      },
      getUserMedia: async () => sound(550)
    }});
    </script></body>`);
  const win = new BrowserWindow({ show: false, width: 1140, height: 720,
    webPreferences: { sandbox: false, contextIsolation: true, preload, backgroundThrottling: false } });
  const bindings = new Map();
  const subscriptions = [];
  let requestHandler;
  const engine = registerRecording({
    ipcMain, win, app: { getPath: () => scratch },
    session: { setDisplayMediaRequestHandler: cb => requestHandler = cb },
    desktopCapturer: { async getSources({ types: [type] }) {
      subscriptions.push(type);
      return [{ id:type + ':99990:0', name:'<b>fake</b>', thumbnail: {isEmpty: () => true} }];
    } },
    shortcuts: { register(key, fn) { bindings.set(key, fn); return true; }, unregister(key) { bindings.delete(key); } },
    ffmpeg: path.join(root, 'bin', 'ffmpeg.exe')
  });
  await win.loadFile(html);
  const run = code => win.webContents.executeJavaScript(code);
  const click = cls => run('document.querySelector(".' + cls + '").click()');
  const ui = () => run(`({label:document.querySelector('.rec-label')?.textContent,
    error:document.querySelector('.rec-error')?.textContent, saved:window.saved, failure:window.failure})`);
  const until = async check => {
    for (let n = 0; n < 80; n++) {
      const status = await ui();
      if (status.error || status.failure) throw Error(JSON.stringify(status));
      if (check(status)) return;
      await wait(100);
    }
    throw Error('Condition failed: ' + JSON.stringify(await ui()));
  };
  assert.deepEqual(subscriptions, []);
  assert.equal(engine.isActive(), false);
  let request;
  const probe = () => requestHandler({frame: win.webContents.mainFrame, videoRequested:true,
    audioRequested:true}, response => request = response);
  probe();
  assert.deepEqual(request, {});
  await run('window.openRecorder()');
  assert.deepEqual(subscriptions, ['screen']);
  await click('rec-start');
  await until(status => status.label === '即将开始录制');
  bindings.get('F9')();
  await until(status => !status.label);
  assert.equal(bindings.size, 0);
  assert.equal(engine.isActive(), false);
  await run('window.openRecorder()');
  await run('document.querySelector("[data-source=window]").click()');
  await wait(200);
  await click('rec-card');
  assert.equal(await run("document.querySelector('.rec-name').textContent"), '<b>fake</b>');
  await click('rec-system');
  await click('rec-mic');
  await click('rec-start');
  await until(status => status.label === '正在录制');
  await wait(1250);
  bindings.get('F8')();
  await until(status => status.label === '录制已暂停');
  await wait(550);
  bindings.get('F8')();
  await until(status => status.label === '正在录制');
  await wait(1150);
  bindings.get('F9')();
  await until(status => status.saved);
  const output = (await ui()).saved;
  assert.ok(output.startsWith(scratch));
  assert.ok(fs.existsSync(output));
  assert.equal(engine.isActive(), false);
  assert.equal(bindings.size, 0);
  const info = JSON.parse(execFileSync(path.join(root, 'bin', 'ffprobe.exe'),
    ['-v','error','-show_entries','format=duration:stream=codec_name,width,height','-of','json',output], { encoding: 'utf8' }));
  assert.equal(info.streams[0].codec_name, 'vp8');
  assert.equal(info.streams[1].codec_name, 'opus');
  assert.ok(Number(info.format.duration) > 1.8 && Number(info.format.duration) < 3.5);
  execFileSync(path.join(root, 'bin', 'ffmpeg.exe'), ['-v','error','-xerror','-i',output,'-f','null','-']);
  console.log('Synthetic recording passed:', JSON.stringify(info), output);
  win.destroy();
}

app.whenReady().then(test).then(() => {
  clearTimeout(guard);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });

