'use strict'
const {randomUUID}=require('node:crypto')
// Exactly one pending frame limits memory when the encoder falls behind.
function attachFrameChannel(ipcMain,win){
  let pending
  const answer=(e,id,pixels,error)=>{
    if(e.sender!==win.webContents||e.senderFrame!==win.webContents.mainFrame||pending?.id!==id)return
    if(error||!(pixels instanceof Uint8Array)||!pixels.length)return pending.done(Error(String(error||'空画面')))
    pending.done(null,pixels)
  }
  ipcMain.on('lc:frame-reply',answer)
  win.once('closed',()=>{pending?.done(Error('窗口已关闭'));ipcMain.removeListener('lc:frame-reply',answer)})
  return function getFrame(signal,index,time){
    return new Promise((resolve,reject)=>{
      if(pending)return reject(Error('上一帧仍在处理'))
      const id=randomUUID()
      const cancel=()=>done(Object.assign(Error('已取消导出'),{name:'AbortError'}))
      const timer=setTimeout(()=>done(Error('画面解码超时，请检查片段 '+time.toFixed(2)+' 秒')),45000)
      const done=(err,data)=>{
        clearTimeout(timer);signal.removeEventListener('abort',cancel)
        if(pending?.id===id)pending=null
        if(err)reject(err);else resolve(data)
      }
      pending={id,done}
      if(signal.aborted)return cancel()
      signal.addEventListener('abort',cancel,{once:true})
      win.webContents.send('lc:get-frame',id,index,time)
    })
  }
}
module.exports={attachFrameChannel}
