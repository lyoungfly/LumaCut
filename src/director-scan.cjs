'use strict'
const {spawn}=require('node:child_process')
const fs=require('node:fs/promises'), path=require('node:path'), os=require('node:os')
const {randomUUID}=require('node:crypto')
const round=n=>Math.round(n*1e6)/1e6
const length=c=>c.freeze>0?c.freeze:(c.out-c.in)/(c.speed||1)
const total=p=>p.clips.reduce((t,c)=>t+length(c),0)
const check=s=>{if(s?.aborted)throw Error('已取消分析，工程保持原样')}
function timeMap(p){
  let t=0
  const m=new Map(p.media.map(x=>[x.id,x]))
  return p.clips.map(c=>({c,m:m.get(c.mediaId),start:t,end:t+=length(c)}))
}
function sampleAt(seq,t){
  const part=seq.find(x=>x.end>t)||seq.at(-1),{c,m,start}=part
  const pos=c.in+(c.freeze?0:(t-start)*c.speed)
  return {m,time:Math.max(0,Math.min(pos,m.duration-.001))}
}
function readSrt(raw){
  const seconds=s=>s.replace(',','.').split(':').reduce((t,v)=>t*60+Number(v),0)
  return raw.trim().split(/\r?\n\s*\r?\n/).map(s=>{
    const [,stamp,...lines]=s.split(/\r?\n/)
    const [start,end]=stamp.split(' --> ').map(seconds)
    return {id:randomUUID(),start,end,text:lines.join('\n')}
  })
}
function ff(exe,args,signal,limit=12e6){
  check(signal)
  return new Promise((resolve,reject)=>{
    let size=0,buf=[],err='',tooLarge=false
    const p=spawn(exe,['-nostdin','-hide_banner','-v','error','-threads','2','-filter_threads','2',...args],{windowsHide:true,stdio:['ignore','pipe','pipe']})
    const kill=()=>p.kill()
    const timer=setTimeout(kill,180000)
    signal?.addEventListener('abort',kill,{once:true})
    p.stdout.on('data',b=>{size+=b.length;if(size<=limit)buf.push(b);else{tooLarge=true;kill()}})
    p.stderr.on('data',b=>{err=(err+b.toString()).slice(-180)})
    p.on('error',reject)
    p.on('close',code=>{
      clearTimeout(timer);signal?.removeEventListener('abort',kill)
      if(signal?.aborted)return reject(Error('已取消分析'))
      if(code!==0||tooLarge)return reject(Error('无法分析画面 · '+err))
      resolve(Buffer.concat(buf))
    })
  })
}
function speechGroups(captions,end){
  const rows=captions.filter(c=>c.text?.trim()&&c.start<end&&c.end>c.start)
    .sort((a,b)=>a.start-b.start).map(c=>({start:Math.max(0,c.start),end:Math.min(end,c.end),text:c.text.trim()}))
  const items=[]
  for(const r of rows){
    const prev=items.at(-1)
    if(prev&&(r.start<prev.end||(prev.end-prev.start<.85&&r.start-prev.end<.34))){
      prev.end=Math.max(prev.end,r.end);prev.text+=' '+r.text
    }else items.push(r)
  }
  return items.map((r,i)=>{
    const gap=i?r.start-items[i-1].end:1,next=items[i+1]?.start??end+1
    return {...r,start:Math.max(0,r.start-Math.min(.09,gap/2)),end:Math.min(end,r.end+.13,(next+r.end)/2)}
  }).filter(r=>r.end-r.start>=.08)
}
function group(rows,max){
  if(rows.length<=max)return rows
  const result=[]
  for(let i=0;i<max;i++){
    const slice=rows.slice(Math.floor(i*rows.length/max),Math.floor((i+1)*rows.length/max))
    result.push({start:slice[0].start,end:slice.at(-1).end,text:slice.map(x=>x.text||'').join(' ').trim(),
       energy:Math.max(...slice.map(x=>x.energy||0))})
  }
  return result
}
// A low-resolution pass detects large frame changes within each source cut.
// All intervals stay in project seconds, including sources played at non-unit speed.
async function scenes(seq,{ffmpeg,signal,onProgress}){
  const rows=[],duration=seq.at(-1).end
  for(const {c,m,start,end} of seq){
    check(signal)
    const d=end-start,points=[start],activity=[]
    if(m.kind==='video'&&!c.freeze&&d>=1.2){
      const rate=Math.min(4,3600/d)
      const bytes=await ff(ffmpeg,['-ss',String(c.in),'-t',String(c.out-c.in),'-protocol_whitelist','file','-i',m.path,
        '-an','-sn','-map','0:V:0','-vf','fps='+rate/c.speed+',scale=32:18:flags=area,format=rgb24','-f','rawvideo','pipe:1'],signal)
      const stride=32*18*3
      let prev=0
      for(let i=stride;i+stride<=bytes.length;i+=stride){
        let delta=0
        for(let j=i;j<i+stride;j++)delta+=Math.abs(bytes[j]-bytes[j-stride])
        delta/=stride*255
        const t=start+i/stride/rate
        if(delta>Math.max(.115,prev*2.6)&&t-points.at(-1)>.72&&end-t>.62)points.push(t)
        activity.push({t,delta});prev=delta
      }
    }
    points.push(end)
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i],n=Math.ceil((b-a)/Math.max(4.3,duration/36))
      for(let j=0;j<n;j++){
        const from=a+j*(b-a)/n,to=a+(j+1)*(b-a)/n
        let k=0,move=0
        for(const f of activity)if(f.t>from+.01&&f.t<to){move+=f.delta;k++}
        rows.push({start:from,end:to,energy:round(Math.min(1,move*18/(k||1))),text:''})
      }
    }
    onProgress(.23+.12*end/duration,'检测镜头切换和画面运动')
  }
  return rows
}
async function thumbnail(seq,t,exe,signal){
  const {m,time}=sampleAt(seq,t)
  const read=sec=>ff(exe,[...(m.kind==='image'?[]:['-ss',String(sec)]),'-protocol_whitelist','file','-i',m.path,
    '-map','0:V:0','-an','-frames:v','1','-vf','scale=512:384:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1',
    '-pix_fmt','yuvj420p','-c:v','mjpeg','-q:v','3','-f','image2pipe','pipe:1'],signal)
  let data=await read(time)
  if(!data.length)data=await read(Math.max(0,time-1))
  if(!data.length)throw Error('未能提取代表帧，请检查素材或更换分析方式')
  return data
}
async function analyze({project,mode='auto',root,ffmpeg,ffprobe,signal,onProgress=()=>{}}){
  check(signal)
  const seq=timeMap(project),end=total(project)
  if(!seq.length||!Number.isFinite(end)||end<.12)throw Error('请先把视频或图片放入主轨')
  if(!['auto','visual','speech','both'].includes(mode))throw Error('未知分析模式')
  let captions=project.captions||[],source='已有字幕',rows=[],message=''
  if(mode!=='visual'&&!captions.length&&(seq.some(x=>x.c.volume&&x.m.hasAudio&&!x.c.freeze)||project.music.some(a=>a.voice&&a.volume))){
    onProgress(.01,'本机 Whisper 正在识别人声')
    try{
      const raw=await require('./asr.cjs').transcribe({project,ffmpeg,ffprobe,signal,language:'auto',modelSize:'small',onProgress:n=>onProgress(.01+.22*n,'本机 Whisper 正在识别人声')})
      captions=readSrt(raw);source='Whisper 语音识别'
    }catch(e){
      check(signal)
      if(mode==='speech'||!/没有检测到清晰的人声/.test(e.message))throw e
      message='未检测到清晰人声，改按画面选段。'
    }
  }
  if(mode!=='visual')rows=speechGroups(captions,end)
  const spoken=rows.length>0
  if(!spoken){
    if(mode==='speech')throw Error('没有可分析的字幕或人声，可以先导入 SRT，或选择画面模式')
    source='画面';rows=await scenes(seq,{ffmpeg,signal,onProgress})
  }
  const useVision=!spoken||mode==='both'
  const count=rows.length
  rows=group(rows,useVision?16:48)
  if(!rows.length)throw Error('没有足够长的镜头可供剪辑')
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lumacut-scan-'))
  const images=[],candidates=[]
  try{
    for(let i=0;i<rows.length;i++){
      check(signal)
      const r=rows[i],pic=await thumbnail(seq,(r.start+r.end)/2,ffmpeg,signal)
      const file=path.join(dir,i+'.jpg')
      if(useVision){await fs.writeFile(file,pic);images.push(file)}
      candidates.push({id:i+1,start:round(r.start),end:round(r.end),text:r.text||'',energy:r.energy||0,visual:'',thumb:'data:image/jpeg;base64,'+pic.toString('base64')})
      onProgress(.35+.17*(i+1)/rows.length,'提取代表帧 · '+(i+1)+' / '+rows.length)
    }
    if(useVision){
      check(signal)
      const vision=require('./vision.cjs')
      if(!vision.available(root))throw Error('本机视觉组件不完整，请保留 bin/vision，或切换到字幕与语音模式')
      onProgress(.52,'本机视觉模型正在读图')
      const descriptions=await vision.describeFrames({images,signal,root,onProgress:f=>onProgress(.52+f*.48,'本机视觉模型正在读图 · '+Math.min(images.length,Math.floor(f*images.length)+1)+' / '+images.length)})
      if(descriptions.length!==candidates.length)throw Error('画面分析结果不完整，请重试')
      descriptions.forEach((s,i)=>{candidates[i].visual=s})
      source=spoken?source+' + 视觉模型':'镜头检测 + 视觉模型'
    }
    check(signal);onProgress(1,'候选片段已准备好')
    if(count>rows.length)message+='已将 '+count+' 个小段合并为 '+rows.length+' 组。'
    return {candidates,captions:project.captions.length?[]:captions,source,spoken,message,end:round(end),mode}
  }finally{
    if(path.dirname(dir)===path.resolve(os.tmpdir())&&path.basename(dir).startsWith('lumacut-scan-'))
      await fs.rm(dir,{recursive:true,force:true,maxRetries:3}).catch(()=>{})
  }
}
module.exports={analyze,total,length,speechGroups,group,sampleAt,timeMap,scenes,readSrt}

