const {ipcRenderer, contextBridge,webUtils}=require('electron')
const api={}
for(const key of ['pick','overlayPick','info','wave','strip','demo','job','original','cancel','show','srt','hasDraft','load','reset','draft','save','frame'])
  api[key]=(...args)=>ipcRenderer.invoke('lc:'+key,...args)
api.modified=flag=>ipcRenderer.send('lc:modified',flag)
api.path=file=>webUtils.getPathForFile(file)
api.onProgress=fn=>ipcRenderer.on('progress',(_,n,label)=>fn(n,label))
api.onClose=fn=>ipcRenderer.on('request-close',fn)
api.onFrame=handler=>ipcRenderer.on('lc:get-frame',async(_,id,index,time)=>{
  try{ipcRenderer.send('lc:frame-reply',id,await handler(index,time))}
  catch(err){ipcRenderer.send('lc:frame-reply',id,null,err?.message||'画面处理失败')}
})
api.ai=require('./ai-preload.cjs')(ipcRenderer)
api.rec=require('./record-preload.cjs')(ipcRenderer)
contextBridge.exposeInMainWorld('studio',api)
