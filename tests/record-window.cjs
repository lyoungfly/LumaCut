'use strict';
// Windows-only integration test. The single permitted source is an opaque,
// synthetic BrowserWindow owned by this same process. No device enumeration.
const { app, ipcMain, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { registerRecording } = require('../src/record.cjs');
const root = path.resolve(__dirname, '..');
const directory = path.join(root, 'qa', 'rec');
fs.mkdirSync(directory, {recursive:true});
const scratch = fs.mkdtempSync(path.join(directory, 'window-'));
app.setPath('userData', scratch);
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const guard = setTimeout(() => { console.error('Timed out'); app.exit(1); }, 22000);

async function test() {
  assert.equal(process.platform,'win32');
  const source = new BrowserWindow({
    show:false, frame:false, width:352, height:224, backgroundColor:'#d82532',
    hasShadow:false, roundedCorners:false, resizable:false, focusable:false, skipTaskbar:true,
    webPreferences:{sandbox:true,contextIsolation:true,backgroundThrottling:false}
  });
  const art = path.join(scratch,'synthetic.html');
  fs.writeFileSync(art,`<!doctype html>
    <style>
      body {margin:0;background:linear-gradient(90deg,#d82532 50%,#194edb 50%);overflow:hidden}
      div {height:25vh;background:#f2e64a;animation:slide 1s infinite alternate linear}
      @keyframes slide { from {transform:translateY(28vh)} to {transform:translateY(48vh)} }
    </style>
    <div></div>`);
  await source.loadFile(art);
  const id=source.getMediaSourceId();
  assert.match(id,/^window:[1-9][0-9]*:[0-9]+$/);
  const hwnd = source.getNativeWindowHandle().readUInt32LE();
  assert.equal(Number(id.split(':')[1]), hwnd);
  // Windows does not supply rendered content for a hidden HWND.
  // Show only this opaque, frameless test pattern without changing focus.
  source.showInactive();
  const html=path.join(scratch,'control.html');
  fs.writeFileSync(html,`<!doctype html><meta charset="utf-8">
    <link rel="stylesheet" href="../../../ui/style.css">
    <link rel="stylesheet" href="../../../ui/record.css">
    <script src="../../../ui/record.js"></script>
    <body><script>
    window.icon = () => "";
    window.toast = msg => { window.failure=msg; };
    window.importPaths = ([path]) => { window.saved=path; };
    const access = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = () => { throw Error('Not permitted'); };
    navigator.mediaDevices.getDisplayMedia = async opts => {
      if (opts.audio !== false) throw Error('Audio denied');
      let stream;
      try {
        stream = await access(opts);
        const [track] = stream.getVideoTracks();
        window.surface = track.getSettings().displaySurface;
        if (stream.getAudioTracks().length || window.surface !== 'window')
          throw Error('Not an isolated silent window');
        // Check the live synthetic palette before allowing MediaRecorder to start.
        const video = document.createElement('video');
        video.muted = true; video.srcObject = stream;
        await video.play();
        const canvas = document.createElement('canvas');
        canvas.width=80; canvas.height=50;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        for (let i=0; i<18; i++) {
          await new Promise(ok=>setTimeout(ok,80));
          ctx.drawImage(video,0,0,80,50);
          const [r,g,b] = ctx.getImageData(15,9,1,1).data;
          const [x,y,z] = ctx.getImageData(65,9,1,1).data;
          if(r>170&&g<100&&b<110&&x<90&&y<135&&z>175){
            video.srcObject=null;
            window.paletteChecked=true;
            return stream;
          }
        }
        throw Error('Synthetic colors missing');
      } catch(error) {
        stream?.getTracks().forEach(track=>track.stop());
        window.failure=error.name + ' ' + error.message;
        throw error;
      }
    };
    </script></body>`);
  const win = new BrowserWindow({
    show:false,width:1100,height:700,focusable:false,skipTaskbar:true,
    webPreferences:{preload:path.join(root,'src','preload.cjs'),contextIsolation:true,
      sandbox:false,backgroundThrottling:false}
  });
  const nativeSession = win.webContents.session;
  let grants=0;
  const seen = [];
  const engine = registerRecording({
    win, ipcMain, app:{getPath:()=>scratch},
    ffmpeg:path.join(root,'bin','ffmpeg.exe'),
    shortcuts:{register:()=>false,unregister:()=>{}},
    desktopCapturer:{ async getSources({types}){
      seen.push(types.join(','));
      if(types.length!==1 || types[0]!=='window' || source.isDestroyed()) return [];
      assert.equal(source.getMediaSourceId(), id);
      return [{id,name:'Synthetic only',thumbnail:{isEmpty:()=>true}}];
    }},
    session:{setDisplayMediaRequestHandler(handler){
      nativeSession.setDisplayMediaRequestHandler(handler && ((request,answer)=>{
        if(request.audioRequested || !request.videoRequested ||
           request.frame !== win.webContents.mainFrame || grants) return answer({});
        handler(request,result=>{
          if(source.isDestroyed() || source.getMediaSourceId()!==id ||
             result.video?.id!==id || result.audio || result.video?.name!=='Synthetic only')
            return answer({});
          grants++;
          answer(result);
        });
      }));
    }}
  });
  await win.loadFile(html);
  const run = js=>win.webContents.executeJavaScript(js,true);
  const click = cls=>run('document.querySelector(".'+cls+'").click()');
  const state = ()=>run(`({label:document.querySelector('.rec-label')?.textContent,
    error:document.querySelector('.rec-error')?.textContent, saved:window.saved, failure:window.failure,
    paletteChecked:window.paletteChecked, surface:window.surface})`);
  async function until(check){
    for(let i=0;i<78;i++){
      const s=await state();
      if(s.failure || s.error) throw Error(JSON.stringify(s));
      if(check(s)) return s;
      await wait(100);
    }
    throw Error(JSON.stringify(await state()));
  }
  await run('window.openRecorder()');
  assert.equal(await run('document.querySelectorAll(".rec-card").length'),0);
  await run('document.querySelector("[data-source=window]").click()');
  await wait(240);
  assert.equal(await run('document.querySelectorAll(".rec-card").length'),1);
  assert.equal(await run('document.querySelector(".rec-name").textContent'),'Synthetic only');
  await click('rec-card');
  assert.equal(await run('document.querySelectorAll(".rec-options input:checked").length'),0);
  await click('rec-start');
  const active=await until(s=>s.label==='正在录制');
  assert.equal(active.paletteChecked,true);
  assert.equal(active.surface,'window');
  assert.deepEqual(seen,['screen','window']);
  assert.equal(grants,1);
  await wait(1920);
  await click('rec-stop');
  const {saved}=await until(s=>s.saved);
  assert.ok(saved.startsWith(scratch));
  assert.equal(engine.isActive(),false);
  const info=JSON.parse(execFileSync(path.join(root,'bin','ffprobe.exe'),
    ['-v','error','-show_entries','stream=codec_name,width,height:format=duration','-of','json',saved],
    {encoding:'utf8'}));
  assert.equal(info.streams.length,1);
  assert.equal(info.streams[0].codec_name,'vp8');
  assert.ok(Number(info.format.duration)>1.4 && Number(info.format.duration)<2.8);
  const frames=execFileSync(path.join(root,'bin','ffmpeg.exe'),['-v','error','-xerror','-i',saved,
    '-vf','fps=5,scale=8:8','-pix_fmt','rgb24','-f','rawvideo','-']);
  const unique=new Set();
  for(let p=0;p<frames.length;p+=192){
    const f=frames.subarray(p,p+192);
    assert.ok(f[3]>160 && f[5]<115 && f[20]>165 && f[18]<85);
    unique.add(f.toString('hex'));
  }
  assert.ok(unique.size>=4);
  console.log('Native capture / isolated synthetic window OK',JSON.stringify(info),
    'distinct samples:',unique.size,'output:',saved);
  source.destroy();
  win.destroy();
}
app.whenReady().then(test).then(()=>{clearTimeout(guard);app.exit(0);})
  .catch(err=>{console.error(err);app.exit(1);});

