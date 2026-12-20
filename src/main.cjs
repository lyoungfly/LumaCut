const {app, BrowserWindow, ipcMain, protocol, shell, session, desktopCapturer, dialog, Menu} = require('electron')
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto')
const {root,ffmpeg,ffprobe,probe,serve,extensions,waveform,filmstrip,localFile}=require('./media.cjs')
const {render}=require('./export.cjs')
const {suggest}=require('./assist.cjs')
const {registerRecording}=require('./record.cjs')
const qa=!!process.env.LUMACUT_QA && !app.isPackaged
if(!app.commandLine.hasSwitch('user-data-dir'))app.setPath('userData',path.join(app.getPath('appData'),'LumaCut AI'))
if(qa&&!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData',path.join(root,'qa',process.env.LUMACUT_QA==='ai'?'profile-ai':'profile-v2'))
app.setAppUserModelId('LumaCut.Studio.AI')
// Export callbacks must continue at full speed when another app covers the editor.
for(const flag of ['disable-background-timer-throttling','disable-backgrounding-occluded-windows','disable-renderer-backgrounding'])app.commandLine.appendSwitch(flag)
protocol.registerSchemesAsPrivileged([{scheme:'luma',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true,corsEnabled:true}}])
let win, currentPath, dirty=false, task, lastOutput, getFrame
const pick=async(title,ext,multiple=false)=>{
  const res=await dialog.showOpenDialog(win,{title,properties:multiple?['openFile','multiSelections']:['openFile'],filters:[{name:title,extensions:ext}]})
  if(!res.canceled)return multiple?res.filePaths:res.filePaths[0]
}
const filename=(name)=>String(name||'未命名工程').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,100)
async function savePath(title,ext,defaultPath){
  const res=await dialog.showSaveDialog(win,{title,defaultPath,filters:[{name:title,extensions:[ext]}]})
  if(!res.canceled&&res.filePath)return res.filePath.toLowerCase().endsWith('.'+ext)?res.filePath:res.filePath+'.'+ext
}
function writeFile(file,data){
  const tmp=file+'.'+crypto.randomUUID()+'.tmp'
  try{fs.writeFileSync(tmp,data,{flag:'wx'});fs.renameSync(tmp,file)}
  finally{fs.rmSync(tmp,{force:true})}
}
function validate(p){
  if(p?.version!==1||!Array.isArray(p.media)||!p.style||!['clips','music','captions'].every(k=>Array.isArray(p[k])))throw Error('这不是有效的 LumaCut 工程')
  if(!Array.isArray(p.overlays??[])||!Array.isArray(p.markers??[]))throw Error('工程叠加轨道无效')
  const ids=new Set()
  for (const item of [...p.media,...p.clips,...p.music,...p.captions,...(p.overlays||[]),...(p.markers||[])]){
    if(!item||typeof item.id!=='string'||!/^[\w-]{1,100}$/.test(item.id)||ids.has(item.id))throw Error('工程中的片段编号无效')
    ids.add(item.id)
  }
  const valid=(v,lo,hi)=>Number.isFinite(v)&&v>=lo&&v<=hi
  const style=p.style
  if(!['source','16:9','9:16','1:1','4:3'].includes(style.ratio)||!valid(style.padding,0,30)||
    !valid(style.radius,0,120)||!valid(style.shadow,0,100)||!valid(style.fontSize,1,300)||
    !valid(style.textY,0,1)||!valid(style.bg,-1,9)||![style.textColor,style.custom].every(v=>/^#[0-9a-f]{6}$/i.test(v)))
    throw Error('工程画布设置无效')
  for(const m of p.media){
    localFile(m.path)
    if(m.pointer!==undefined&&(!Array.isArray(m.pointer)||m.pointer.some(pt=>!valid(pt.t,0,1e7)||!valid(pt.x,0,1)||!valid(pt.y,0,1))))throw Error('录制轨迹数据无效')
  }
  for(const o of p.overlays||[]){
    if(!['title','html','pip','sticker','spot','blur','arrow','ring','box'].includes(o.type)||
      !valid(o.start,0,1e7)||!valid(o.end,o.start,1e7)||!valid(o.w,.001,5)||!valid(o.x,-1,2)||!valid(o.y,-1,2)||
      (o.mediaId&&!p.media.some(m=>m.id===o.mediaId))||(o.text!=null&&typeof o.text!=='string'))throw Error('叠加元素参数无效')
  }
  for(const o of p.markers||[])if(!valid(o.t,0,1e7))throw Error('标记时间无效')
  for(const c of p.captions)if(typeof c.text!=='string'||!valid(c.start,0,1e7)||!valid(c.end,c.start,1e7))throw Error('字幕信息无效')
  for(const c of p.clips)if(!valid(c.speed,.25,4)||!valid(c.zoom,1,3)||!valid(c.endZoom,1,3)||!valid(c.focusX,0,1)||!valid(c.focusY,0,1)||(c.freeze&&!valid(c.freeze,0,86400)))throw Error('运镜或变速参数无效')
  for(const c of p.music)if(!valid(c.start,0,1e7))throw Error('配乐时间无效')
  for(const c of [...p.clips,...p.music]){
    if(!valid(c.volume,0,2)||!p.media.some(m=>m.id===c.mediaId)||!Number.isFinite(c.in)||!Number.isFinite(c.out)||c.in<0||(!c.freeze&&c.out<=c.in))throw Error('片段信息无效')
  }
  return p
}
const cacheFile=()=>path.join(app.getPath('userData'),'draft.lumacut')
async function perform(type,data){
  if(task)throw Error('请等待当前任务完成')
  validate(data.project)
  task=new AbortController()
  const params={...data,root,ffmpeg,ffprobe,signal:task.signal,onProgress:(n,label)=>{if(!win.isDestroyed())win.webContents.send('progress',Math.max(0,Math.min(1,n)),label)}}
  try{
    if(type==='scan')return await require('./director-scan.cjs').analyze(params)
    if(type==='plan-input')return require('./director.cjs').requestData(params)
    if(type==='plan'){
      const director=require('./director.cjs')
      const advice=await director.plan(params)
      return {...advice,selected:director.fitPicks(params.candidates,advice.picks,params.target,!!params.spoken,!!params.byRank)}
    }
    if(type==='compose')return validate(require('./director.cjs').compose(params))
    if(type==='ripple')return require('./assist.cjs').rippleCut(params)
    if(type==='assist')return await suggest(params)
    if(type==='translate')return await require('./translate.cjs').translateSrt(params)
    if(type==='asr')return await require('./asr.cjs').transcribe(params)
    if(type==='render'){
      const ext=data.options.format==='m4a'?'m4a':'mp4'
      const output=await savePath('导出成片',ext,path.join(app.getPath('videos'),filename(params.project.name)+'.'+ext))
      if(!output)return null
      if(fs.existsSync(output))throw Error('同名文件已存在，请换一个文件名以保留原文件')
      if(data.options.composite)task.originals={
        decoder:require('./originals.cjs').createDecoder({ffmpeg,signal:task.signal}),fps:data.options.fps,
        media:new Map(data.project.media.map(m=>[m.id,m]))
      }
      const result=data.options.composite&&ext==='mp4'
        ?await require('./frames.cjs').renderFrames({...params,output,nextFrame:(i,t)=>getFrame(params.signal,i,t)})
        :await render({...params,output})
      lastOutput=output
      return result
    }
    throw Error('未知任务')
  }finally{task?.originals?.decoder.close();task=null}
}
function handlers(){
  const on=(channel,fn)=>ipcMain.handle('lc:'+channel,async(e,...args)=>{
    if(e.sender!==win.webContents||e.senderFrame!==win.webContents.mainFrame)throw Error('无效窗口')
    return fn(...args)
  })
  on('pick',()=>pick('导入视频、图片或声音',extensions,true))
  on('info',file=>probe(file))
  on('wave',file=>waveform(file))
  on('strip',(file,duration)=>filmstrip(file,duration))
  on('overlayPick',()=>pick('选择画中画或贴图',extensions,true))
  on('demo',()=>['暮色山谷.mp4','星海.mp4','潮汐.wav'].map(name=>path.join(root,'demo',name)))
  on('job',perform)
  on('original',async(id,key,time,speed)=>{
    const ref=task?.originals
    const m=ref?.media.get(id)
    if(!m||m.kind!=='video')throw Error('找不到原始视频')
    return ref.decoder.frame({path:m.path,key,time,speed,fps:ref.fps})
  })
  on('cancel',()=>task?.abort())
  on('show',()=>{if(lastOutput)shell.showItemInFolder(lastOutput)})
  on('srt',async(str,name)=>{
    if(typeof str==='string'){
      const file=await savePath('导出字幕','srt',filename(name)+'.srt')
      if(file)writeFile(file,'\ufeff'+str)
      return file
    }
    const file=await pick('导入字幕',['srt','vtt'])
    if(file){
      const buf=fs.readFileSync(file)
      const t=buf.toString('utf8')
      return t.includes('\ufffd')?new TextDecoder('gb18030').decode(buf):t
    }
  })
  on('hasDraft',()=>fs.existsSync(cacheFile()))
  on('load',async(recover=false)=>{
    const file=recover?cacheFile():await pick('打开工程',['lumacut'])
    if(!file)return null
    const p=JSON.parse(fs.readFileSync(file,'utf8'))
    validate(p)
    const media=[]
    for(const m of p.media)media.push({...await probe(m.path),id:m.id,pointer:m.pointer})
    if(!recover)fs.rmSync(cacheFile(),{force:true})
    currentPath=recover?null:file
    dirty=!!recover
    return {...p,media}
  })
  on('reset',()=>{
    currentPath=null
    dirty=false
    fs.rmSync(cacheFile(),{force:true})
  })
  on('draft',p=>{
    dirty=true
    writeFile(cacheFile(),JSON.stringify(p))
  })
  on('save',async(p,as)=>{
    const file=!as&&currentPath||await savePath('保存工程','lumacut',filename(p.name)+'.lumacut')
    if(!file)return null
    writeFile(file,JSON.stringify(p,null,2))
    currentPath=file
    dirty=false
    fs.rmSync(cacheFile(),{force:true})
    return file
  })
  on('frame',a=>{
    if(a==='mini')win.minimize()
    if(a==='max')win.isMaximized()?win.unmaximize():win.maximize()
    if(a==='close')win.close()
  })
  ipcMain.on('lc:modified',(e,flag)=>{if(e.sender===win.webContents)dirty=!!flag})
}
function init(){
  Menu.setApplicationMenu(null)
  serve()
  win=new BrowserWindow({width:1560,height:974,minWidth:1050,minHeight:680,backgroundColor:'#101114',frame:false,show:false,
    title:'LumaCut AI · 光剪',icon:path.join(root,'ui','icon.ico'),webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:false,
      preload:path.join(__dirname,'preload.cjs'),backgroundThrottling:false,spellcheck:false}})
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',e=>e.preventDefault())
  handlers()
  getFrame=require('./composite.cjs').attachFrameChannel(ipcMain,win)
  require('./ai.cjs').registerAI({ipcMain,app,win,ffmpeg,root})
  registerRecording({ipcMain,desktopCapturer,session:session.defaultSession,app,ffmpeg,root,win})
  win.on('close',e=>{
    if(e.defaultPrevented||qa)return
    if(task){e.preventDefault();dialog.showMessageBox(win,{type:'info',message:'有任务正在处理，请先取消或等待完成。'});return}
    if(dirty){
      e.preventDefault()
      win.webContents.send('request-close')
    }
  })
  win.once('ready-to-show',()=>{if(!qa)win.maximize();win.show()})
  win.loadFile(path.join(root,'ui','index.html'))
}
if(!qa&&!app.requestSingleInstanceLock())app.quit()
else {
  app.on('second-instance',()=>{if(win){win.restore();win.focus()}})
  app.whenReady().then(init)
  app.on('window-all-closed',()=>app.quit())
}
