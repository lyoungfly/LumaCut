'use strict';
// Synthetic two-source capture, region selection, marker timing, prompter,
// and camera-only capture. No native display, keyboard, cursor or device access.
const { app, BrowserWindow, ipcMain }=require('electron');
const path=require('node:path');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {registerRecording}=require('../src/record.cjs');
const root=path.resolve(__dirname,'..');
const directory=path.join(root,'qa','rec');
fs.mkdirSync(directory,{recursive:true});
const scratch=fs.mkdtempSync(path.join(directory,'multi-'));
app.setPath('userData',scratch);
app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const guard=setTimeout(()=>{console.error('timed out');app.exit(1);},24000);

async function main(){
  const preload=path.join(scratch,'test.cjs'),html=path.join(scratch,'test.html');
  fs.writeFileSync(preload,`
    const {contextBridge,ipcRenderer}=require('electron');
    contextBridge.exposeInMainWorld('studio',{rec:require('../../../src/record-preload.cjs')(ipcRenderer)});
    contextBridge.exposeInMainWorld('grant',()=>ipcRenderer.invoke('mock:grant'));
  `);
  fs.writeFileSync(html,`<!doctype html><meta charset="utf-8">
    <link rel="stylesheet" href="../../../ui/style.css"><link rel="stylesheet" href="../../../ui/record.css">
    <script src="../../../ui/record.js"></script>
    <body><script>
      window.icon=()=>'';
      window.toast=msg=>window.failure=msg;
      window.saved=[];
      window.importRecording=x=>window.saved.push(x);
      window.activity=[];
      function movie(w,h){
        const canvas=document.createElement('canvas');
        canvas.width=w;canvas.height=h;
        const ctx=canvas.getContext('2d');
        function draw(){
          ctx.fillStyle='rgb(200,'+(Math.floor(Date.now()/8)%200)+',100)';
          ctx.fillRect(0,0,w,h);
        }
        draw();setInterval(draw,33);
        return canvas;
      }
      window.picture=movie(480,320);
      function audio(){
        const context=new AudioContext();
        const destination=context.createMediaStreamDestination();
        const wave=context.createOscillator();
        wave.connect(destination);wave.start();
        return destination.stream;
      }
      Object.defineProperty(navigator,'mediaDevices',{value:{
        enumerateDevices:async()=>[
          {kind:'audioinput',deviceId:'audio-a',label:'音频 A'},
          {kind:'videoinput',deviceId:'video-a',label:'测试摄像头 A'},
          {kind:'videoinput',deviceId:'video-b',label:'测试摄像头 B'}
        ],
        getDisplayMedia:async opts=>{
          window.activity.push('display');
          await window.grant();
          return picture.captureStream(30);
        },
        getUserMedia:async opts=>{
          if(opts.audio){window.activity.push(opts.audio.deviceId?.exact);return audio();}
          window.activity.push(opts.video.deviceId?.exact||'default camera');
          return movie(320,240).captureStream(30);
        }
      }});
    </script></body>`);
  const win=new BrowserWindow({show:false,width:1140,height:800,focusable:false,
    webPreferences:{sandbox:false,contextIsolation:true,preload,backgroundThrottling:false}});
  await win.loadFile(html);
  const run=js=>win.webContents.executeJavaScript(js,true);
  const image=await run('picture.toDataURL()');
  const keys=new Map();
  let displayAccess,reads=0,click,monitor,closed=0;
  const engine=registerRecording({
    win,ipcMain,app:{getPath:()=>scratch},ffmpeg:path.join(root,'bin','ffmpeg.exe'),
    desktopCapturer:{async getSources(){return [{name:'Synthetic source',id:'screen:101:0',display_id:'123',
      thumbnail:{isEmpty:()=>false,toDataURL:()=>image}}];}},
    session:{setDisplayMediaRequestHandler:cb=>displayAccess=cb},
    shortcuts:{register(k,fn){keys.set(k,fn);return true;},unregister(k){keys.delete(k);}},
    screen:{
      getAllDisplays:()=>[{id:123,bounds:{x:-1600,y:0,width:1600,height:900}}],
      getCursorScreenPoint:()=>{reads++;return {x:-800,y:450};}
    },
    observeClicks(fn){click=fn;return {update(){},close(){closed++;}};},
    Window:class {
      constructor(opts){
        monitor=new BrowserWindow({...opts,show:false,alwaysOnTop:false});
        monitor.showInactive=()=>{};
        return monitor;
      }
    }
  });
  ipcMain.handle('mock:grant',()=>{
    let result;
    displayAccess({frame:win.webContents.mainFrame,videoRequested:true,audioRequested:false},x=>result=x);
    assert.equal(result.video.id,'screen:101:0');
  });
  const clickButton=cls=>run('document.querySelector(".'+cls+'").click()');
  const until=async expr=>{
    for(let n=0;n<70;n++){
      const issue=await run("window.failure || document.querySelector('.rec-error')?.textContent");
      if(issue)throw Error(issue);
      if(await run(expr))return;
      await wait(100);
    }
    throw Error('Timed out '+expr);
  };
  const probe=file=>JSON.parse(execFileSync(path.join(root,'bin','ffprobe.exe'),
    ['-v','error','-show_entries','format=duration:stream=codec_name,width,height','-of','json',file],{encoding:'utf8'}));
  await run('openRecorder()');
  await run('document.querySelector("[data-source=region]").click()');
  await until("document.querySelector('.rec-map img')?.naturalWidth===480");
  const box=await run(`(()=>{const {x,y,width,height}=document.querySelector('.rec-map img').getBoundingClientRect();return {x,y,width,height}})()`);
  function mouse(type,x,y){
    win.webContents.sendInputEvent({type,x:Math.round(box.x+x*box.width),y:Math.round(box.y+y*box.height),
      button:'left',clickCount:1,modifiers:['leftButtonDown']});
  }
  mouse('mouseDown',.25,.25);mouse('mouseMove',.75,.75);mouse('mouseUp',.75,.75);
  await until("!document.querySelector('.rec-start').disabled");
  for(const name of ['camera','mic','pointer','clicks','notes']) await clickButton('rec-'+name);
  await run(`
    document.querySelector('.rec-audio-id').value='audio-a';
    document.querySelector('.rec-video-id').value='video-b';
    document.querySelector('.rec-text').value='测试 <b>原样</b>\\n'.repeat(55);
    document.querySelector('.rec-speed').value='75';
    document.querySelector('.rec-delay').value='0';
  `);
  assert.equal(reads,0);
  await win.webContents.executeJavaScript('document.fonts.ready.then(()=>true)');
  fs.writeFileSync(path.join(scratch,'region-preview.png'),(await win.webContents.capturePage()).toPNG());
  await clickButton('rec-start');
  await until("document.querySelector('.rec-label')?.textContent==='正在录制'");
  await wait(750);
  assert.ok(reads>3);
  click();
  keys.get('F10')();
  keys.get('F8')();
  await until("document.querySelector('.rec-label')?.textContent==='录制已暂停'");
  const pausedReads=reads;
  const prompt=()=>monitor.webContents.executeJavaScript("document.querySelector('article').scrollTop");
  const start=await prompt();
  if(start<=4) console.error(await monitor.webContents.executeJavaScript("({speed:document.querySelector('output').textContent,total:document.querySelector('article').scrollHeight,length:document.querySelector('article').textContent.length,visibility:document.visibilityState})"));
  assert.ok(start>4);
  assert.equal(await monitor.webContents.executeJavaScript("document.querySelectorAll('article b').length"),0);
  await wait(420);
  assert.equal(reads,pausedReads);
  assert.equal(await prompt(),start);
  keys.get('F8')();
  await until("document.querySelector('.rec-label')?.textContent==='正在录制'");
  await wait(790);
  keys.get('F10')();
  keys.get('F9')();
  await until('window.saved.length===1');
  assert.equal(closed,2);
  assert.equal(engine.isActive(),false);
  assert.ok(monitor.isDestroyed());
  const result=await run('window.saved[0]');
  const primary=probe(result.path),camera=probe(result.cameraPath);
  assert.ok(result.path.startsWith(scratch) && result.cameraPath.startsWith(scratch));
  assert.equal(primary.streams[1].codec_name,'opus');
  assert.ok(Math.abs(primary.streams[0].width-240)<=4 && Math.abs(primary.streams[0].height-160)<=4);
  assert.equal(camera.streams.length,1);
  assert.equal(camera.streams[0].width,320);
  assert.ok(Math.abs(Number(camera.format.duration)-Number(primary.format.duration))<.25);
  assert.equal(result.markers.length,2);
  assert.ok(result.markers[1]-result.markers[0]<1.18);
  assert.equal(result.pointer.filter(t=>t.click).length,1);
  assert.ok(result.pointer.every(t=>Math.abs(t.x-.5)<.02 && Math.abs(t.y-.5)<.02));
  assert.deepEqual(await run('window.activity'),['display','video-b','audio-a']);
  const recorded=reads;
  await run('openRecorder()');
  await run('document.querySelector("[data-source=camera]").click()');
  await run("document.querySelector('.rec-delay').value='0'");
  await clickButton('rec-start');
  await until("document.querySelector('.rec-label')?.textContent==='正在录制'");
  await wait(1210);
  keys.get('F9')();
  await until('window.saved.length===2');
  const solo=await run('window.saved[1]');
  assert.equal(solo.cameraPath,undefined);
  assert.equal(probe(solo.path).streams[0].width,320);
  assert.deepEqual(await run('window.activity'),['display','video-b','audio-a','default camera']);
  assert.equal(reads,recorded);
  console.log('Synthetic region + PiP + mic + prompter + markers + cursor + camera-only passed',
    JSON.stringify({primary,camera,markers:result.markers,pointer:result.pointer}));
  win.destroy();
}
app.whenReady().then(main).then(()=>{clearTimeout(guard);app.exit(0);})
  .catch(error=>{console.error(error);app.exit(1);});
