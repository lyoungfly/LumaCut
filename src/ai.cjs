'use strict';
const {randomUUID}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const {synthesize,voices}=require('./ai-voice.cjs');
const {classify}=require('./ai-engine.cjs');
const {openBridge}=require('./ai-mcp.cjs');

function registerAI({ipcMain,app,win,root}){
  let task,bridge,preview,installed,opening=false;
  const queue=[];
  function on(key,handler){
    ipcMain.handle('lc:ai:'+key,async(event,...args)=>{
      if(win.isDestroyed()||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw Error('无效窗口');
      return handler(...args);
    });
  }
  const job=fn=>async(...args)=>{
    if(task)throw Error('请等待当前助手任务完成');
    task=new AbortController();
    try{return await fn(task.signal,...args)}finally{task=null}
  };
  on('cancel',()=>task?.abort());
  on('plan',job((signal,input)=>classify(input,root,signal)));
  on('voices',job(async signal=>installed??=await voices(signal)));
  on('preview',job(async(signal,input)=>{
    const buffer=await synthesize(input,signal);
    if(signal.aborted)throw Error('已取消合成');
    preview={key:randomUUID(),buffer,name:input.type==='tts'?'配音':'音效'};
    return {key:preview.key,data:Uint8Array.from(buffer)};
  }));
  on('keep',job(async(signal,id)=>{
    if(!preview||preview.key!==id)throw Error('试听已失效，请重新生成。');
    const dir=!app.isPackaged&&process.env.LUMACUT_QA==='ai'
      ?path.join(root,'qa','ai','声音'):path.join(app.getPath('videos'),'LumaCut','声音');
    await fs.mkdir(dir,{recursive:true});
    const target=path.join(dir,preview.name+'_'+Date.now()+'_'+id.slice(0,8)+'.wav');
    await fs.writeFile(target,preview.buffer,{flag:'wx'});
    preview=null;
    return target;
  }));
  on('bridge',async enabled=>{
    if(opening)throw Error('正在启动连接');
    if(!enabled){bridge?.close();bridge=null;return ''}
    if(!bridge){
      opening=true;
      try{
        bridge=await openBridge(prompt=>{
          if(queue.length>=8||win.isDestroyed())return false;
          queue.push({id:randomUUID(),prompt});
          win.webContents.send('lc:ai:queued',queue.length);
          return true;
        });
        if(win.isDestroyed()){bridge.close();bridge=null;}
      }finally{opening=false;}
    }
    return bridge?.config||'';
  });
  on('queue',id=>{
    const i=queue.findIndex(q=>q.id===id);
    if(i>=0)queue.splice(i,1);
    return queue;
  });
  win.once('closed',()=>{task?.abort();bridge?.close();preview=null;queue.length=0;});
}
module.exports={registerAI};
