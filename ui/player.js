'use strict'
const palettes=[
  ['#090a0e'],['#faf9fa'],['#303442'],['#483976','#a784f3','#f2bdd7'],['#192b55','#587ec8','#a8e1ef'],
  ['#111427','#574280','#c57193'],['#183448','#408b98','#b1e6d1'],['#432044','#e77973','#ffdd93'],['#202336','#363451','#7c7d9b'],['#410f29','#932644','#eb6c72']
]
const screenEl=$('#screen'),ctx=screenEl.getContext('2d',{alpha:false}),holder=$('#surface')
let playing=false,anchor=0,monitor=.8,muted=false,raf=0,activeKey='',backCache
const elements=new Map()
function ratio(){
  const first=media(P.clips[0]?.mediaId)
  if(P.style.ratio==='source')return first?.width&&first.height?first.width/first.height:16/9
  const [a,b]=P.style.ratio.split(':').map(Number)
  return a/b
}
function dims(height){
  const r=ratio(),even=v=>Math.max(2,Math.round(v/2)*2)
  const max=Math.round(height*16/9)
  return r>=1?{width:even(Math.min(height*r,max)),height:even(Math.min(height,max/r))}:
    {width:even(Math.min(height,max*r)),height:even(Math.min(height/r,max))}
}
function canvasOf(w,h){
  const el=document.createElement('canvas');el.width=w;el.height=h;return el
}
function decor(W,H){
  const s=P.style, short=Math.min(W,H),even=x=>Math.round(x/2)*2
  const first=media(P.clips[0]?.mediaId)
  const r=first?.width/first?.height||W/H
  let w=W,h=H
  if(s.fit!=='cover'){if(r>W/H)h=W/r;else w=H*r}
  w=Math.max(2,even(w*(1-s.padding/50)));h=Math.max(2,even(h*(1-s.padding/50)))
  const x=even((W-w)/2),y=even((H-h)/2),radius=s.radius*short/1080
  const bg=canvasOf(W,H),g=bg.getContext('2d')
  const colors=palettes[s.bg]||[s.custom]
  let fill=colors[0]
  if(colors.length>1){fill=g.createLinearGradient(0,0,W*.8,H);colors.forEach((v,i)=>fill.addColorStop(i/(colors.length-1),v))}
  g.fillStyle=fill;g.fillRect(0,0,W,H)
  if(s.shadow&&!s.tiltX&&!s.tiltY&&!s.motion){
    g.shadowColor='rgba(0,0,0,'+s.shadow/105+')';g.shadowBlur=short*.05;g.shadowOffsetY=short*.022
    g.fillStyle='#000';g.beginPath();g.roundRect(x,y,w,h,radius);g.fill()
  }
  return {bg,rect:{x,y,w,h},radius}
}
function exportArt(width,height){
  const {bg,rect,radius}=decor(width,height),{w,h}=rect
  const mask=canvasOf(w,h),m=mask.getContext('2d')
  m.fillStyle='black';m.fillRect(0,0,w,h)
  m.fillStyle='white';m.beginPath();m.roundRect(0,0,w,h,radius);m.fill()
  return {rect,background:bg.toDataURL(),mask:radius?mask.toDataURL():undefined}
}
function resizePlayer(){
  const area=$('#stage'),r=ratio(),w=Math.min(area.clientWidth,area.clientHeight*r)
  holder.style.width=w+'px';holder.style.height=w/r+'px'
  const {width,height}=dims(document.body.classList.contains('theater')?1080:720)
  if(screenEl.width!==width||screenEl.height!==height){screenEl.width=width;screenEl.height=height}
  backCache=decor(width,height)
  paint()
}
function nodeFor(m,key=m.id){
  if(elements.has(key))return elements.get(key)
  const el=document.createElement(m.kind==='image'?'img':m.kind)
  el.crossOrigin="anonymous"
  el.onerror=()=>toast('预览解码失败 · '+m.name)
  el.onload=el.onloadeddata=el.onseeked=()=>{if(!playing)paint()}
  if(m.kind!=='image'){el.preload='auto';el.playsInline=true;el.preservesPitch=true}
  el.src=m.url
  elements.set(key,el)
  return el
}
function releaseMedia(all=false){
  for(const [key,el] of elements){
    if(!all&&(P.media.some(m=>m.id===key)||P.music.some(c=>c.id===key)||P.overlays.some(o=>o.id===key)))continue
    el.pause?.();el.removeAttribute('src');el.load?.();elements.delete(key)
  }
}
function wrapText(text,style,W,H,context=ctx){
  const size=H*style.fontSize/1080
  context.font=`bold ${size}px "Microsoft YaHei"`
  const lines=[],limit=W*.9,width=s=>context.measureText(s).width
  for(const raw of text.split('\n')){
    const line=raw.trim()
    if(!line)continue
    if(width(line)<=limit){lines.push(line);continue}
    const words=(line.match(/[A-Za-z0-9'’_-]+|[^\n]/gu)||[]).flatMap(s=>s.length>1&&width(s)>limit?[...s]:[s])
    // Balance Chinese lines without starting a line with closing punctuation.
    let rest=width(line),chunk=''
    const closing=/^[。！？，、,.;:?!）】”’》]$/u
    let goal=rest/Math.ceil(rest/limit)
    for(let i=0;i<words.length;i++){
      const token=words[i],next=words[i+1]
      const measure=width(chunk+token)
      const over=measure>limit||(next&&closing.test(next)&&width(chunk+token+next)>limit)
      const balanced=rest>limit&&width(chunk)>=goal-size*.25&&!closing.test(token)
      if(chunk&&(over||balanced)){
        lines.push(chunk.trimEnd())
        rest=Math.max(1,rest-width(chunk))
        goal=rest/Math.ceil(rest/limit)
        chunk=''
      }
      if(chunk||token.trim())chunk+=token
    }
    if(chunk)lines.push(chunk.trimEnd())
  }
  return lines
}
function drawAudioPreview(){
  if(!audioOnly())return
  const title=$('#audioTitle'),canvas=$('#audioWave canvas'),g=canvas.getContext('2d')
  title.textContent=title.title=P.music.length===1?media(P.music[0].mediaId).name:P.name+' · '+P.music.length+' 段音频'
  g.clearRect(0,0,canvas.width,canvas.height)
  const scale=canvas.width/duration()
  for(const a of P.music){
    const m=media(a.mediaId)
    if(!m.peaks?.length)continue
    const wave=canvasOf(Math.max(1,Math.round(len(a)*scale)),canvas.height)
    drawWave(wave,m.peaks,'#82daca',a.in/m.duration,a.out/m.duration)
    g.drawImage(wave,Math.round(a.start*scale),0)
  }
}
$('#audioWave').onclick=e=>{
  const rect=e.currentTarget.getBoundingClientRect()
  seekTo((e.clientX-rect.left)/rect.width*duration());followHead()
}
function paint(){
  if(!P.clips.length)return
  composeFrame(ctx,at,backCache,nodeFor)
  drawSelection()
}
function syncMedia(force=false){
  const active=new Set()
  const prepare=(m,key,t,speed,volume,still=false)=>{
    const el=nodeFor(m,key)
    if(m.kind==='image')return
    active.add(key)
    const target=clamp(t,0,Math.max(0,m.duration-.001))
    if(force||!playing||(!el.seeking&&Math.abs(el.currentTime-target)>Math.max(.115,.052*speed))){
      if(Math.abs(el.currentTime-target)>.002)el.currentTime=target
    }
    el.volume=clamp(volume*monitor,0,1);el.muted=muted||still||!volume
    el.playbackRate=speed
    if(playing&&!still&&el.paused&&!el.ended)el.play().catch(e=>{if(e.name!=='AbortError')report(e)})
    else if((!playing||still)&&!el.paused)el.pause()
  }
  const pos=locate()
  if(pos){
    const {c,start,i,end}=pos,m=media(c.mediaId)
    if(activeKey!==c.id){force=true;activeKey=c.id}
    prepare(m,m.id,c.in+(c.freeze?0:(at-start)*c.speed),c.speed,c.volume*fadeGain(c,at-start),!!c.freeze)
    if(playing&&end-at<.55&&P.clips[i+1])nodeFor(media(P.clips[i+1].mediaId))
    for(const o of activeOverlays(at))if(o.mediaId){
      const m=media(o.mediaId),t=overlayTime(o,at)
      prepare(m,o.id,t,o.speed||1,0,t>=m.duration-.001||t<=0&&o.offset<0)
    }
  }
  const duck=voiceGain(pos)
  for(const a of P.music)if(at>=a.start&&at<a.start+len(a)){
    const speed=a.speed||1
    prepare(media(a.mediaId),a.id,a.in+(at-a.start)*speed,speed,a.volume*fadeGain(a,at-a.start)*(a.voice?1:duck))
  }
  for(const [k,el] of elements)if(!active.has(k)&&el.pause&&!el.paused)el.pause()
}
function updatePosition(force=false){
  const end=duration()
  at=clamp(at,0,end)
  const seek=$('#seek');seek.max=end||1;seek.value=at;tint(seek)
  $('#now').textContent=fmt(at);$('#total').textContent=fmt(end)
  if(audioOnly())$('#audioWave').style.setProperty('--played',100*at/(end||1)+'%')
  $('#head').style.left=(originX+at*pps)+'px'
  syncMedia(force);paint()
}
function seekTo(t){
  at=clamp(t,0,duration())
  if(playing)anchor=performance.now()-at*1000
  updatePosition(true)
}
function pause(){
  if(!playing)return
  playing=false;cancelAnimationFrame(raf)
  for(const el of elements.values())el.pause?.()
  $('#play').innerHTML=icon('Play')
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()})
function tick(){
  if(!playing)return
  at=(performance.now()-anchor)/1000
  if(at>=duration()){at=duration();pause()}
  updatePosition()
  followHead()
  if(playing)raf=requestAnimationFrame(tick)
}
function play(){
  if(playing)return pause()
  if(!duration())return
  if(at>=duration()-.008)at=0
  anchor=performance.now()-at*1000
  playing=true;$('#play').innerHTML=icon('Pause')
  syncMedia(true);tick()
}
$('#seek').oninput=e=>{seekTo(+e.target.value);followHead()}
$('#monitor').oninput=e=>{monitor=+e.target.value;muted=false;tint(e.target);updateMonitor()}
function updateMonitor(){
  $('[data-do=monitor]').innerHTML=icon(muted||!monitor?'VolumeX':'Volume2')
  syncMedia()
}
screenEl.ondblclick=e=>{if(!hitOverlay(e))dispatch('clean')}
screenEl.onclick=e=>{
  if(e.altKey||hitOverlay(e)||movingLayer)return
  if(prop!=='clip'||!locate()||!backCache||(P.style.fit!=='cover'&&Math.max(locate().c.zoom,locate().c.endZoom)===1))return
  const {x,y,w,h}=backCache.rect
  const fx=clamp((e.offsetX*screenEl.width/screenEl.clientWidth-x)/w,0,1),fy=clamp((e.offsetY*screenEl.height/screenEl.clientHeight-y)/h,0,1)
  const o=locate().c
  edit(()=>{o.focusX=rnd(fx);o.focusY=rnd(fy);sel=o.id})
  const target=$('#target');target.hidden=false;target.style.left=e.offsetX+'px';target.style.top=e.offsetY+'px'
  setTimeout(()=>target.hidden=true,600)
}
