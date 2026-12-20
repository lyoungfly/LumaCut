const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')
const { Readable } = require('node:stream')
const { app, protocol } = require('electron')
const root = path.resolve(__dirname, '..')
const ffmpeg = path.join(root,'bin','ffmpeg.exe'), ffprobe = path.join(root,'bin','ffprobe.exe')
const images = ['jpg','jpeg','png','webp','bmp']
const extensions = [...images,'mp4','m4v','mov','mkv','webm','avi','flv','mp3','wav','aac','m4a','flac','ogg','opus','ts','mts','wmv','wma','m4v','m4b','avif']
const playable = new Map()
function run(cmd,args,{signal,update}={}) {
  return new Promise((resolve,reject)=>{
    const child=spawn(cmd,args,{windowsHide:true,stdio:['ignore','pipe','pipe'],signal})
    let out=[],err=''
    child.stdout.on('data',c=>out.push(c))
    child.stderr.on('data',c=>{err=(err+c.toString()).slice(-2500); update?.(c.toString())})
    child.on('error',reject)
    child.on('close',code=>code===0?resolve(Buffer.concat(out)):reject(new Error(err.trim()||'处理已中断')))
  })
}
function localFile(file){
  if(typeof file!=='string'||!/^[A-Za-z]:[\\/]/.test(file)||!extensions.includes(path.extname(file).slice(1).toLowerCase()))throw Error('请选择本地磁盘上的视频、图片或音频')
  if(!fs.statSync(file).isFile())throw Error('素材文件不可用')
  return file
}
function serve(){
  protocol.handle('luma',req=>{
    const {file,kind} = playable.get(new URL(req.url).pathname.slice(1))||{}
    if(!file)return new Response('Unavailable',{status:404})
    const {size}=fs.statSync(file)
    const mime={'.mp4':'video/mp4','.mov':'video/mp4','.m4v':'video/mp4','.webm':'video/webm','.m4a':'audio/mp4','.aac':'audio/aac','.mp3':'audio/mpeg','.wav':'audio/wav','.flac':'audio/flac','.ogg':'audio/ogg','.opus':'audio/ogg','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.avif':'image/avif','.bmp':'image/bmp'}
    const headers={'Access-Control-Allow-Origin':'*','Cross-Origin-Resource-Policy':'cross-origin','Content-Type':mime[path.extname(file).toLowerCase()]||'application/octet-stream','Accept-Ranges':'bytes','Cache-Control':'private, no-store'}
    if(kind==='audio'&&headers['Content-Type']==='video/mp4')headers['Content-Type']='audio/mp4'
    const range=req.headers.get('Range')?.match(/^bytes=(\d*)-(\d*)$/i)
    let start=0,end=size-1
    if(range){
      start=range[1]?Number(range[1]):Math.max(0,size-Number(range[2]))
      if(range[1]&&range[2])end=Math.min(end,Number(range[2]))
      if(start>end||start>=size)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}})
      headers['Content-Range']='bytes '+start+'-'+end+'/'+size
    }
    headers['Content-Length']=String(end-start+1)
    const body=req.method==='HEAD'?null:Readable.toWeb(fs.createReadStream(file,{start,end}))
    return new Response(body,{status:range?206:200,headers})
  })
}
function register(file,kind){
  const token=crypto.randomUUID()
  playable.set(token,{file,kind})
  return 'luma://media/'+token
}
const opts = ['-nostdin','-hide_banner','-loglevel','error']
async function probe(file){
  localFile(file)
  const info=JSON.parse(await run(ffprobe,['-v','error','-protocol_whitelist','file,pipe','-show_streams','-show_format','-of','json',file]))
  const v=info.streams.find(t=>t.codec_type==='video'&&!t.disposition?.attached_pic)
  const a=info.streams.find(t=>t.codec_type==='audio')
  const isImage=[...images,'avif'].includes(path.extname(file).slice(1).toLowerCase())
  const kind=v?(isImage?'image':'video'):'audio'
  if(!a&&!v)throw Error('找不到音视频流')
  const duration=isImage?5:Number(v?.duration||info.format?.duration||a?.duration)
  if(!Number.isFinite(duration)||duration<0.02)throw Error('无法读取时长')
  const swap=Math.abs(v?.side_data_list?.find(d=>d.rotation)?.rotation||0)%180===90
  const width=swap?v?.height:v?.width, height=swap?v?.width:v?.height
  const id=crypto.randomUUID()
  const key=crypto.createHash('sha256').update(file+fs.statSync(file).mtimeMs).digest('hex')
  const cache=path.join(app.getPath('userData'),'preview')
  fs.mkdirSync(cache,{recursive:true})
  let preview=file
  const shouldConvert=(kind==='video'&&(!['h264','vp9','vp8','av1'].includes(v.codec_name)||!/\.(mp4|m4v|webm|mov)$/i.test(file)||a&&!['aac','mp3','vorbis','opus'].includes(a.codec_name)))||
    (kind==='audio'&&!['mp3','aac','flac','vorbis','opus','pcm_s16le','pcm_s24le','pcm_f32le'].includes(a.codec_name))
  if(shouldConvert){
    const audio=kind==='audio'
    preview=path.join(cache,key+(audio?'.m4a':'.mp4'))
    if(!fs.existsSync(preview)){
      const intermediate=preview+'.'+id+path.extname(preview)
      try {
        await run(ffmpeg,[...opts,'-protocol_whitelist','file,pipe','-i',file,...(audio?['-vn']:['-map','0:V:0','-map','0:a:0?','-vf','scale=w=1920:h=1080:force_original_aspect_ratio=decrease:force_divisible_by=2','-c:v','libx264','-preset','veryfast','-crf','20','-pix_fmt','yuv420p']),'-c:a','aac','-ac','2','-b:a','192k','-movflags','+faststart',intermediate])
        fs.renameSync(intermediate,preview)
      }finally{fs.rmSync(intermediate,{force:true})}
    }
  }
  const url=register(preview,kind)
  const m={id,path:file,name:path.basename(file),url,kind,duration,proxy:!!shouldConvert,width:width||0,height:height||0,hasAudio:!!a}
  if(v){
    try {
      const img=await run(ffmpeg,[...opts,...(isImage?[]:['-ss',String(Math.min(duration*.15,3))]),'-protocol_whitelist','file,pipe','-i',file,'-frames:v','1','-vf','scale=320:180:force_original_aspect_ratio=increase,crop=320:180','-q:v','4','-c:v','mjpeg','-f','image2pipe','-'])
      if(img.length)m.thumb='data:image/jpeg;base64,'+img.toString('base64')
    }catch{}
  }
  return m
}
async function filmstrip(file,duration){
  localFile(file)
  if(!Number.isFinite(duration)||duration<.35)return []
  const n=Math.min(12,Math.max(3,Math.ceil(duration/1.25)))
  const images=[]
  for(let i=0;i<n;i++){
    const time=(i+.5)*duration/n
    const frame=await run(ffmpeg,[...opts,'-threads','2','-ss',String(time),'-protocol_whitelist','file,pipe','-i',file,'-an','-frames:v','1','-vf','scale=176:100:force_original_aspect_ratio=increase,crop=176:100','-q:v','5','-c:v','mjpeg','-f','image2pipe','-'])
    if(frame.length)images.push('data:image/jpeg;base64,'+frame.toString('base64'))
  }
  return images
}
async function waveform(file){
  localFile(file)
  const raw=await run(ffmpeg,[...opts,'-protocol_whitelist','file,pipe','-i',file,'-vn','-ac','1','-af','aresample=8000,asetnsamples=n=160:p=1,astats=metadata=1:reset=1,ametadata=mode=print:key=lavfi.astats.Overall.Peak_level:file=-','-f','null','-'])
  const samples=Array.from(raw.toString().matchAll(/Peak_level=(\S+)/g),m=>Math.pow(10,Number(m[1])/20)||0)
  const stride=Math.max(1,Math.ceil(samples.length/2500))
  const peaks=[]
  for(let i=0;i<samples.length;i+=stride)peaks.push(Math.round(Math.max(...samples.slice(i,i+stride))*255))
  return peaks
}
module.exports={root,ffmpeg,ffprobe,probe,serve,run,extensions,localFile,waveform,filmstrip}
