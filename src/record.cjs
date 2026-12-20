'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');

// MediaRecorder streams WebM without an index. A lossless remux writes the
// duration and seek table for frame-accurate navigation in the editor.
function indexRecording(ffmpeg, source, output) {
  return new Promise((resolve, reject) => {
    const process = spawn(ffmpeg, [
      '-nostdin', '-v', 'error', '-n', '-fflags', '+genpts', '-i', source,
      '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', output
    ], { windowsHide: true, stdio: 'ignore' });
    process.once('error', reject);
    process.once('exit', code => code === 0 ? resolve() : reject(new Error('无法写入视频索引')));
  });
}

function leftClickBridge(onPress, onFail) {
  const process = spawn(path.join(__dirname,'..','ui','rec-click.exe'), [], {
    windowsHide:true, stdio:['pipe','pipe','ignore']
  });
  let ended = false;
  const fail = () => {
    if (ended) return;
    ended = true;
    process.kill();
    onFail();
  };
  process.on('error',fail);
  process.on('exit',fail);
  process.stdin.on('error',fail);
  process.stdout.on('data',data=>{
    for (const signal of data) if(!ended && signal===49) onPress();
  });
  return {
    update(inside) { if(!ended) process.stdin.write(inside?'1':'0'); },
    close() {
      ended = true;
      process.stdin.end();
      process.kill();
    }
  };
}

function pointerTracker(screen, displayId, rect, observeClicks) {
  if (!screen || !displayId) return null;
  const display = screen.getAllDisplays().find(d => String(d.id) === displayId);
  if (!display) return null;
  const {x, y, w, h} = rect || {x:0,y:0,w:1,h:1};
  if (![x,y,w,h].every(Number.isFinite) || Math.min(x,y)<0 || Math.min(w,h)<=0 ||
    x+w>1.00001 || y+h>1.00001) return null;
  const bounds = display.bounds;
  const result = [];
  let start = 0, elapsed = 0, timer, clicks;
  const tracker = {
    result, pause, warning:'',
    resume() {
      if (timer) return;
      start = performance.now();
      timer = setInterval(sample, 80);
      if (observeClicks) {
        clicks = observeClicks(()=>{ if (timer) sample(true); },
          ()=>{tracker.warning='点击反馈不可用，已保留鼠标位置轨迹。';});
      }
      sample();
    }
  };
  function sample(clicked=false) {
    const now = performance.now();
    const t = (now-start+elapsed)/1000;
    const pos = screen.getCursorScreenPoint();
    const px = ((pos.x-bounds.x)/bounds.width-x)/w;
    const py = ((pos.y-bounds.y)/bounds.height-y)/h;
    const inside = !(px<0 || py<0 || px>1 || py>1);
    clicks?.update(inside);
    if (!inside) return;
    const last = result.at(-1);
    if (!clicked && last && t-last.t<.45 && Math.abs(px-last.x)+Math.abs(py-last.y)<.002) return;
    const point={ t: +t.toFixed(3), x: +px.toFixed(5), y: +py.toFixed(5) };
    if (clicked) point.click=true;
    result.push(point);
  }
  function pause() {
    if (!timer) return;
    elapsed += performance.now()-start;
    clearInterval(timer);
    timer = null;
    clicks?.close();
    clicks = null;
  }
  return tracker;
}

async function promptWindow(text, speed, Window) {
  const overlay = new Window({
    title:'光剪 · 提词器', width:520, height:230, minWidth:360, minHeight:135,
    show:false, frame:false, alwaysOnTop:true, skipTaskbar:true,
    backgroundColor:'#181920', webPreferences:{
      preload:path.join(__dirname,'record-prompt-preload.cjs'),
      sandbox:true, contextIsolation:true, nodeIntegration:false, backgroundThrottling:false
    }
  });
  try {
    overlay.setContentProtection(true);
    overlay.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    overlay.webContents.on('will-navigate',e=>e.preventDefault());
    await overlay.loadFile(path.join(__dirname,'..','ui','rec-prompt.html'));
    overlay.webContents.send('rec:prompt',{text:text.slice(0,50000),
      speed:Number.isFinite(speed)? Math.max(0, Math.min(120,speed)) : 0});
    overlay.showInactive();
    return overlay;
  } catch(error) {
    if(!overlay.isDestroyed()) overlay.destroy();
    throw error;
  }
}

function track(base) {
  return {raw:base+'.recording.webm', output:base+'.webm', file:null, bytes:0, writes:Promise.resolve()};
}
async function finishTrack(ffmpeg, item) {
  let diskError;
  try { await item.writes; } catch (error) { diskError = error; }
  await item.file.close();
  if (diskError) throw Error('写入中断，请检查磁盘空间。已写入的内容保存在 ' + item.raw);
  if (!item.bytes) {
    await fs.unlink(item.raw).catch(() => {});
    return null;
  }
  try {
    await indexRecording(ffmpeg, item.raw, item.output);
  } catch {
    throw Error('录制未能生成索引，原始文件保存在 ' + item.raw);
  }
  await fs.unlink(item.raw).catch(() => {});
  return item.output;
}

function registerRecording({ ipcMain, desktopCapturer, session, app, ffmpeg, win,
  screen, Window, observeClicks = leftClickBridge, shortcuts = require('electron').globalShortcut }) {
  const view = win.webContents;
  const handlers = [];
  const sources = new Map();
  let permission, grantedScreenId, rec;
  let requestNumber = 0;
  const shortcutKeys = [];

  function handle(name, callback) {
    const channel = 'rec:' + name;
    ipcMain.handle(channel, (event, ...args) => {
      if (event.sender !== view || event.senderFrame !== view.mainFrame) throw Error('无权访问录制');
      return callback(...args);
    });
    handlers.push(channel);
  }
  function clearPermission() {
    requestNumber++;
    permission = null;
    grantedScreenId = null;
    sources.clear();
  }
  handle('list', async type => {
    if (rec || !['screen','window','region'].includes(type)) return [];
    clearPermission();
    const seq = requestNumber;
    const windowMode = type === 'window';
    const items = await desktopCapturer.getSources({
      types:[windowMode?'window':'screen'], thumbnailSize: type==='region' ?
        {width:1120,height:700} : {width:384,height:216}
    });
    if (seq!==requestNumber) return [];
    const self = win.getMediaSourceId().split(':')[1];
    const result = [];
    for (const source of items) {
      if (windowMode && source.id.split(':')[1]===self) continue;
      const displayId = !windowMode && source.id.startsWith('screen:') ? source.display_id : null;
      sources.set(source.id,{video:{id:source.id,name:source.name},displayId});
      result.push({id:source.id,
        label: windowMode ? source.name || '无标题窗口' : '显示器 ' + (result.length+1),
        image: source.thumbnail.isEmpty() ? '' : source.thumbnail.toDataURL()
      });
    }
    return result;
  });
  handle('clear', clearPermission);
  handle('choose', (id,audio) => {
    if (rec || !sources.has(id)) throw Error('请选择当前可用的窗口或屏幕');
    permission = {...sources.get(id),audio:audio===true,until:Date.now()+10000};
    sources.clear();
  });
  session.setDisplayMediaRequestHandler((request, answer) => {
    if (view.isDestroyed() || request.frame!==view.mainFrame || !request.videoRequested ||
      !permission || permission.until<Date.now()) return answer({});
    const granted = {video:permission.video};
    const displayId = permission.displayId;
    if (permission.audio && request.audioRequested) granted.audio = 'loopback';
    clearPermission();
    grantedScreenId = displayId;
    answer(granted);
  });

  function dispatch(action) {
    if (rec && !view.isDestroyed()) view.send('rec:command', action);
  }
  function bind(key,command) {
    try {
      if (shortcuts.register(key,()=>dispatch(command))) {
        shortcutKeys.push(key);
        return true;
      }
    } catch {}
    return false;
  }
  function restore(show=true) {
    for (const key of shortcutKeys.splice(0)) shortcuts.unregister(key);
    rec?.tracker?.pause();
    if(rec?.prompt && !rec.prompt.isDestroyed()) rec.prompt.destroy();
    if(!rec || win.isDestroyed()) return;
    if(!view.isDestroyed()) view.backgroundThrottling = rec.throttling;
    if(show) {
      if(win.isMinimized()) win.restore();
      win.focus();
    }
  }

  handle('begin', async (opts={}) => {
    if (rec) throw Error('当前仍有录制任务');
    const tracker = opts.pointer===true && grantedScreenId ?
      pointerTracker(screen || require('electron').screen,String(grantedScreenId),opts.rect,
        opts.clicks===true ? observeClicks : null) : null;
    clearPermission();
    if(opts.pointer===true && !tracker) throw Error('当前显示器无法记录鼠标位置，请关闭鼠标轨迹选项后重试。');
    const stamp = new Date().toLocaleString('sv-SE').replaceAll(':', '-').replace(' ', '_');
    const folder = path.join(app.getPath('videos'),'LumaCut');
    const base = path.join(folder,'录屏_'+stamp+'_'+randomUUID().slice(0,8));
    const job = rec = {
      tracks:[track(base)], tracker, prompt:null, closing:false, throttling:view.backgroundThrottling
    };
    if(opts.camera===true) job.tracks.push(track(base+'_摄像头'));
    try {
      await fs.mkdir(folder,{recursive:true});
      for(const item of job.tracks) item.file = await fs.open(item.raw,'wx');
      if(typeof opts.text==='string' && opts.text.trim()) {
        job.prompt = await promptWindow(opts.text,opts.speed,Window || require('electron').BrowserWindow);
      }
      if(job!==rec || view.isDestroyed()) throw Error('录制窗口已关闭');
      view.backgroundThrottling = false;
      return {stop:bind('F9','stop'),pause:bind('F8','pause'),mark:bind('F10','mark')};
    } catch(error) {
      if(job.prompt && !job.prompt.isDestroyed()) job.prompt.destroy();
      for(const item of job.tracks) if(item.file){
        await item.file.close().catch(()=>{});
        await fs.unlink(item.raw).catch(()=>{});
      }
      if(job===rec) rec = null;
      throw error;
    }
  });
  handle('running',enabled=>{
    if (!rec || rec.closing) return;
    if(enabled===true) rec.tracker?.resume();
    else rec.tracker?.pause();
    if(rec.prompt && !rec.prompt.isDestroyed())
      rec.prompt.webContents.send('rec:prompt',{running:enabled===true});
  });
  handle('minimize',()=>{
    if(rec && !rec.closing && shortcutKeys.includes('F9')) win.minimize();
  });
  handle('chunk',(bytes,camera)=>{
    const item=rec?.tracks[camera===true?1:0];
    if(!item?.file || rec.closing || !(bytes instanceof Uint8Array)) throw Error('无法保存录制数据');
    return item.writes=item.writes.then(async()=>{
      await item.file.writeFile(bytes);
      item.bytes+=bytes.length;
    });
  });
  handle('finish',async()=>{
    const job=rec;
    if (!job?.tracks[0].file || job.closing) throw Error('录制已结束');
    job.closing=true;
    restore();
    try {
      const [main,cam]=await Promise.allSettled(job.tracks.map(item=>finishTrack(ffmpeg,item)));
      if(main.status==='rejected') throw main.reason;
      if(!main.value) return null;
      const saved={path:main.value};
      if(cam?.status==='fulfilled' && cam.value) saved.cameraPath=cam.value;
      else if(cam) saved.warning=cam.reason?.message || '摄像头没有录入有效画面';
      if(job.tracker) saved.pointer=job.tracker.result;
      if(job.tracker?.warning) saved.warning=[saved.warning,job.tracker.warning].filter(Boolean).join(' ');
      return saved;
    } finally { if(rec===job) rec=null; }
  });
  win.prependListener('close',event=>{
    if(rec){
      event.preventDefault();
      dispatch('stop');
    }
  });
  function abandon() {
    clearPermission();
    restore(false);
    const job=rec;
    rec=null;
    if(job && !job.closing)
      for(const item of job.tracks)
        if(item.file) item.writes.catch(()=>{}).then(()=>item.file.close()).catch(()=>{});
  }
  view.on('render-process-gone',abandon);
  view.on('did-start-navigation',(_e,_url,inPlace,mainFrame)=>{
    if(mainFrame && !inPlace) abandon();
  });
  win.once('closed',()=>{
    abandon();
    for(const channel of handlers) ipcMain.removeHandler(channel);
    session.setDisplayMediaRequestHandler(null);
  });
  return { isActive:()=>Boolean(rec) };
}

module.exports={ registerRecording, pointerTracker };
