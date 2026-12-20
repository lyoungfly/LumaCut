'use strict'
const track=$('#scroll'),rows=$('#rows'),inner=$('#trackInner'),ruler=$('#ruler'),originX=18
let pps=55,fitMode=true,zFactor=1,timelineOp=null
function drawWave(canvas,peaks,color,from=0,to=1){
  if(!canvas||!peaks?.length)return
  const {width:w,height:h}=canvas,g=canvas.getContext('2d')
  g.clearRect(0,0,w,h);g.fillStyle=color
  const start=from*peaks.length,step=(to-from)*peaks.length/w
  for(let x=0;x<w;x+=4){
    let y=0
    for(let j=Math.floor(start+x*step);j<Math.ceil(start+(x+4)*step);j++)y=Math.max(y,peaks[j]||0)
    const amplitude=Math.max(2,y*h/255)
    g.fillRect(x,(h-amplitude)/2,2.8,amplitude)
  }
}
function drawRuler(){
  const left=track.scrollLeft,w=track.clientWidth,h=ruler.clientHeight,dpr=window.devicePixelRatio||1
  ruler.width=w*dpr;ruler.height=h*dpr;ruler.style.width=w+'px'
  const g=ruler.getContext('2d')
  g.scale(dpr,dpr)
  const interval=[.1,.2,.5,1,2,5,10,15,30,60,120,300,600,1200,1800,3600,7200,14400].find(s=>s*pps>=68)||36000
  g.font='10px Segoe UI';g.fillStyle='#8c909e'
  for(let i=Math.max(0,Math.floor((left-originX)/pps/interval)*5);;i++){
    const t=i*interval/5,x=Math.round(originX+t*pps-left)
    if(x>w)break
    if(i%5===0){g.fillText(interval<1?fmt(t):fmt(t,true),x+2,14);g.fillRect(x,h-7,1,7)}
    else {g.fillStyle='#444650';g.fillRect(x,h-4,1,4);g.fillStyle='#8c909e'}
  }
  for(const m of P.markers){
    const x=originX+m.t*pps-left
    g.fillStyle='#ffbd6d';g.beginPath();g.moveTo(x-5,1);g.lineTo(x+5,1);g.lineTo(x+5,10);g.lineTo(x,15);g.lineTo(x-5,10);g.fill()
  }
  for(const s of spans())for(const k of s.c.keys||[]){
    if(k.t<s.c.in||k.t>s.c.out)continue
    g.save();g.translate(originX+(s.start+(k.t-s.c.in)/s.c.speed)*pps-left,h-5)
    g.fillStyle='#b69aff';g.rotate(Math.PI/4);g.fillRect(-3,-3,6,6);g.restore()
  }
}
const extent=()=>Math.max(duration(),...P.overlays.map(c=>c.end),...P.captions.map(c=>c.end),...P.music.map(c=>c.start+len(c)),.001)
function drawTimeline(){
  const total=extent(),base=(track.clientWidth-2*originX)/Math.max(duration()||total,2)
  if(fitMode)pps=Math.min(190,Math.max(.001,base))
  else pps=Math.min(900,Math.max(.001,base*Math.pow(2,zFactor)))
  inner.style.width=Math.max(track.clientWidth,Math.ceil(2*originX+pps*total))+'px'
  const timeRows=[['overlays',P.overlays,'拖入画中画、贴图，或添加动效'],['captions',P.captions,'点击「字幕」添加文字'],['clips',P.clips,'拖入视频或照片'],['music',P.music,'拖入音频，或拖入视频提取原声']]
  const layout=new Map()
  const sizes=timeRows.map(([lane,list])=>{
    if(lane==='clips')return 2.05
    const ends=[]
    for(const item of [...list].sort((a,b)=>a.start-b.start)){
      let y=ends.findIndex(end=>end<=item.start+.0005)
      if(y<0)y=ends.length
      ends[y]=item.start+len(item);layout.set(item.id,{y})
    }
    for(const o of list)layout.get(o.id).count=ends.length
    return Math.max(1,ends.length)
  })
  const hints=sizes.map(v=>v+'fr').join(' ')
  const minHeight=Math.ceil(27*sizes.reduce((sum,v)=>sum+v,0))+28
  const labels=$('.labels')
  const available=track.clientHeight
  inner.style.height=Math.max(available,minHeight)+'px'
  labels.style.height=Math.max(available,minHeight)+'px'
  labels.style.gridTemplateRows='var(--ruler) '+hints
  labels.style.transform='translateY('+(-track.scrollTop)+'px)'
  rows.style.gridTemplateRows=hints
  let running=0
  rows.innerHTML=timeRows.map(([lane,list,hint])=>`<div class="lane" data-lane="${lane}">${!list.length?`<span class="placeholder">${hint}</span>`:list.map(c=>{
    const clip=lane==='clips',sub=lane==='captions'||lane==='overlays',m=media(c.mediaId)
    const start=clip?running:c.start,d=sub?c.end-c.start:len(c)
    if(clip)running+=d
    const width=Math.max(3,d*pps-1.5)
    const line=layout.get(c.id)
    const pos=line?.count>1?'top:calc('+line.y*100/line.count+'% + 2px);height:calc('+100/line.count+'% - 4px);':''
    const label=lane==='overlays'?overlayName(c):sub?c.text:(c.freeze?'定格 · ':c.speed&&c.speed!==1?c.speed+'× · ':'')+(m?.name||'')+(clip&&c.zoom!==c.endZoom?' · 运镜':'')
    return `<div class="block ${lane} ${c.hidden?'disabled-layer':''} ${sel===c.id?'selected':''}" data-id="${esc(c.id)}" style="left:${originX+start*pps}px;width:${width}px;${pos}" title="${esc(label)}   ${fmt(d)}">
      ${clip?'<div class="strip"></div>':''}${!sub&&waves&&m?.hasAudio&&!c.freeze?'<canvas></canvas>':''}
      ${sub?esc(label):'<span class="name">'+esc(label)+'</span>'}
      ${width>22?'<i class="handle l"></i><i class="handle r"></i>':''}
    </div>`
  }).join('')}</div>`).join('')
  for(const block of rows.querySelectorAll('.block')){
    const c=P[block.parentElement.dataset.lane].find(x=>x.id===block.dataset.id),m=media(c.mediaId)
    const strip=block.querySelector('.strip')
    if(strip&&m?.strip?.length){
      const count=clamp(Math.ceil(block.offsetWidth/Math.max(70,block.offsetHeight*1.7)),1,90)
      for(let i=0;i<count;i++){
        const t=c.freeze?c.in:c.in+(c.out-c.in)*(i+.5)/count
        const image=new Image()
        image.src=m.strip[clamp(Math.floor(t/m.duration*m.strip.length),0,m.strip.length-1)]
        image.draggable=false;strip.appendChild(image)
      }
    }else if(strip&&m?.thumb)strip.style.backgroundImage='url('+m.thumb+')'
    const cv=block.querySelector('canvas')
    if(cv&&m?.peaks){
      cv.width=clamp(Math.ceil(block.offsetWidth*1.5),1,8192);cv.height=100
      drawWave(cv,m.peaks,strip?'#f3f1ff':'#70e5c8',c.in/m.duration,c.out/m.duration)
    }
  }
  $('#head').style.left=originX+at*pps+'px'
  drawRuler()
  $('[data-do=ripple]').disabled=P.clips.length<2||laneOf(sel)!=='clips'
  $('[data-do=split]').disabled=!P.clips.length&&laneOf(sel)!=='music'
  for(const act of ['freeze','push','caption'])$('[data-do='+act+']').disabled=!P.clips.length
  for(const act of ['delete','duplicate'])$('[data-do='+act+']').disabled=!getSelected()
}
function followHead(){
  const x=at*pps+originX
  if(x<track.scrollLeft||x>track.scrollLeft+track.clientWidth-8)track.scrollLeft=Math.max(0,x-35)
}
function zoomTimeline(value){
  const center=at*pps-track.scrollLeft
  const r=$('#zoom');r.value=clamp(value,0,100);tint(r)
  fitMode=+r.value===20;zFactor=(+r.value-20)/10;drawTimeline()
  track.scrollLeft=fitMode?0:Math.max(0,at*pps-center)
}
$('#zoom').oninput=e=>zoomTimeline(+e.target.value)
track.onscroll=()=>{drawRuler();$('.labels').style.transform='translateY('+(-track.scrollTop)+'px)'}
track.onwheel=e=>{
  e.preventDefault()
  if(e.ctrlKey)zoomTimeline(+$('#zoom').value-Math.sign(e.deltaY)*3)
  else if(track.scrollHeight>track.clientHeight&&!e.shiftKey)track.scrollTop+=e.deltaY
  else track.scrollLeft+=e.deltaY+e.deltaX
}
function timeAt(x){return Math.max(0,(x-inner.getBoundingClientRect().left-originX)/pps)}
function snapped(t,exclude){
  if(!snap)return t
  const points=[0,at,...P.markers.map(o=>o.t),...spans().map(s=>s.end)]
  for(const o of [...P.captions,...P.music,...P.overlays])if(o.id!==exclude)points.push(o.start,o.end??o.start+len(o))
  const closest=points.reduce((a,b)=>Math.abs(a-t)<Math.abs(b-t)?a:b)
  return Math.abs(closest-t)*pps<=7?closest:t
}
function choose(id,jump=false){
  pause();sel=id
  const lane=laneOf(id),o=getSelected()
  if(!o)return
  if(jump)seekTo(lane==='clips'?spans().find(s=>s.c.id===id).start:o.start)
  prop=lane==='music'?'audio':'clip'
  if(lane==='captions')tab='subs'
  if(lane==='overlays')tab='fx'
  right.scrollTop=0
  renderLeft();renderRight();drawTimeline();drawSelection()
  if(jump)followHead()
}
function insertion(t){return spans().filter(s=>t>(s.start+s.end)/2).length}
function guideAt(t){
  $('#guide').hidden=false;$('#guide').style.left=originX+t*pps+'px'
}
inner.onpointerdown=e=>{
  if(e.button!==0)return
  pause()
  const block=e.target.closest('.block')
  const t=timeAt(e.clientX)
  if(!block){
    const marker=P.markers.find(m=>Math.abs(m.t-t)*pps<8)
    if(marker&&e.target===ruler){seekTo(marker.t);return}
    seekTo(t)
    timelineOp={type:'seek'}
    return
  }
  const side=e.target.classList.contains('handle')?(e.target.classList.contains('l')?'l':'r'):''
  const id=block.dataset.id,lane=laneOf(id)
  choose(id)
  const o=getSelected(),start=lane==='clips'?spans().find(x=>x.c.id===id).start:o.start
  if(!side)seekTo(t)
  timelineOp={type:'drag',id,lane,side,o,orig:{...o},x:e.clientX,start,startPps:pps}
}
function dragTimeline(e){
  const d=timelineOp
  if(!d)return
  if(d.type==='seek')return seekTo(timeAt(e.clientX))
  if(!d.moved&&Math.abs(e.clientX-d.x)<3)return
  if(!d.moved){remember();d.moved=true}
  const {lane,o,orig,side,start}=d,dt=(e.clientX-d.x)/d.startPps
  const D=lane==='captions'?orig.end-orig.start:len(orig)
  if(!side&&lane==='clips'){
    d.index=insertion(timeAt(e.clientX))
    guideAt(spans()[d.index]?.start??mainDuration());return
  }
  const t=snapped(start+(side==='r'?D:0)+dt,o.id)
  if(!side){
    o.start=Math.max(0,t)
    if(lane==='captions'||lane==='overlays')o.end=o.start+D
  }else if(lane==='captions'||lane==='overlays'){
    if(side==='l'){
      const vid=o.mediaId&&media(o.mediaId).kind==='video'
      o.start=clamp(t,vid?Math.max(0,orig.start-(orig.in||0)/(o.speed||1)):0,orig.end-.04)
      if(vid)o.in=Math.max(0,(orig.in||0)+(o.start-orig.start)*(o.speed||1))
    }
    else o.end=Math.max(orig.start+.04,t)
  }else if(o.freeze||media(o.mediaId).kind==='image'){
    const size=Math.max(.08,side==='l'?D-(t-start):t-start)
    if(o.freeze)o.freeze=size;else o.out=o.in+size
  }else{
    const speed=orig.speed||1
    if(side==='l'){
      o.in=clamp(orig.in+(t-start)*speed,Math.max(0,lane==='music'?orig.in-start*speed:0),orig.out-.04)
      if(lane==='music')o.start=start+(o.in-orig.in)/speed
    }else o.out=clamp(orig.in+(t-start)*speed,orig.in+.04,media(o.mediaId).duration)
  }
  drawTimeline();updatePosition()
}
window.addEventListener('pointermove',dragTimeline)
function finishTimeline(){
  const d=timelineOp;timelineOp=null;$('#guide').hidden=true
  if(!d?.moved)return
  if(d.index!=null){
    const i=P.clips.indexOf(d.o)
    P.clips.splice(i,1);P.clips.splice(d.index>i?d.index-1:d.index,0,d.o)
    at=spans().find(s=>s.c===d.o).start
  }
  mark();refresh()
}
window.addEventListener('pointerup',finishTimeline)
window.addEventListener('pointercancel',finishTimeline)
window.addEventListener('blur',finishTimeline)
function accepts(lane,m){
  return lane==='music'?m?.hasAudio:['overlays','clips'].includes(lane)&&m&&m.kind!=='audio'
}
rows.ondragover=e=>{
  if(!dragAsset)return
  const lane=e.target.closest('.lane'),ok=lane&&accepts(lane.dataset.lane,media(dragAsset))
  $$('.lane').forEach(x=>x.classList.toggle('over',!!ok&&x===lane))
  if(ok){
    e.preventDefault()
    const t=timeAt(e.clientX)
    guideAt(lane.dataset.lane!=='clips'?t:spans()[insertion(t)]?.start??mainDuration())
  }
}
rows.ondrop=e=>{
  if(!dragAsset)return
  e.preventDefault()
  const m=media(dragAsset),lane=e.target.closest('.lane')?.dataset.lane
  $('#guide').hidden=true
  if(!accepts(lane,m))return
  const t=timeAt(e.clientX)
  if(lane==='overlays'){addOverlay(m.kind==='image'?'sticker':'pip',m,t)}else if(lane==='music'){
    edit(()=>{
      const a={id:uid(),mediaId:m.id,start:snapped(t),in:0,out:m.duration,volume:.7}
      P.music.push(a);sel=a.id;prop='audio'
    })
  }else addFromPool(m.id,insertion(t))
  dragAsset=''
}
window.addEventListener('dragend',()=>{$('#guide').hidden=true;dragAsset='';$$('.lane').forEach(x=>x.classList.remove('over'))})
$('#grip').onpointerdown=e=>{
  e.target.setPointerCapture(e.pointerId)
  e.target.onpointermove=ev=>document.documentElement.style.setProperty('--tl',clamp(innerHeight-ev.clientY-10,223,innerHeight-445)+'px')
  e.target.onpointerup=()=>e.target.onpointermove=null
}
