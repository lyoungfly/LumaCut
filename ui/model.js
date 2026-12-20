'use strict'
const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s))
const uid=()=>crypto.randomUUID(), clamp=(v,a,b)=>Math.min(Math.max(v,a),b), rnd=v=>Math.round(v*1000)/1000
const esc=t=>String(t??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
function icon(name,size=16){
  const data=lucide.icons[name]||lucide.icons.Circle
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" fill="none" aria-hidden="true">${data.map(([tag,attrs])=>'<'+tag+' '+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('')}</svg>`
}
window.icon=icon
function fmt(t=0,short=false){
  const n=Math.max(0,Math.round(t*100)),pad=n=>String(n).padStart(2,'0')
  return (n>=360000?pad(Math.floor(n/360000))+':':'')+pad(Math.floor(n/6000)%60)+':'+pad(Math.floor(n/100)%60)+(short?'':'.'+pad(n%100))
}
const defaults=()=>({ratio:'source',fit:'contain',bg:0,padding:0,radius:0,shadow:0,fontSize:52,textColor:'#ffffff',textY:.86,custom:'#51629a',frame:'none',tiltX:0,tiltY:0,motion:0,duck:false,normalize:false,follow:1.65,cursor:'ring',idle:true,clicks:true,cursorSize:1})
const blank=()=>({version:1,name:'未命名工程',media:[],clips:[],captions:[],music:[],overlays:[],markers:[],style:defaults()})
let P=blank(),at=0,tab='assets',prop='canvas',sel='',dirty=false,demoMode=false
let undoList=[],redoList=[],draftTimer,toastTimer,snap=true,waves=true
const media=id=>P.media.find(m=>m.id===id)
const len=c=>c.end!=null?c.end-c.start:c.freeze>0?c.freeze:(c.out-c.in)/(c.speed||1)
// Video projects end at the last picture. Standalone audio may overlap or start after a gap.
const mainDuration=()=>P.clips.reduce((n,c)=>n+len(c),0)
const audioOnly=()=>!P.clips.length&&P.music.length>0
const duration=()=>P.clips.length?mainDuration():P.music.reduce((end,a)=>Math.max(end,a.start+len(a)),0)
function spans(){
  let n=0
  return P.clips.map((c,i)=>({c,i,start:n,end:n+=len(c)}))
}
const locate=(t=at)=>{const all=spans();return all.find(x=>t<x.end-1e-6)||all.at(-1)}
const laneOf=id=>['clips','captions','music','overlays'].find(k=>P[k]?.some(o=>o.id===id))
const getSelected=()=>P[laneOf(sel)]?.find(o=>o.id===sel)
const currentClip=()=>P.clips.find(c=>c.id===sel)||locate()?.c
const clipFor=m=>({id:uid(),mediaId:m.id,in:0,out:m.duration,speed:1,volume:1,zoom:1,endZoom:1,focusX:.5,focusY:.5})
const cleanProject=()=>({...P,media:P.media.map(({url,thumb,peaks,strip,...m})=>m)})
function snapshot(){return {...structuredClone({...P,media:[]}),media:[...P.media]}}
function remember(){
  undoList.push({project:snapshot(),at,sel})
  if(undoList.length>80)undoList.shift()
  redoList=[]
}
function mark(){
  dirty=true;studio.modified(true)
  clearTimeout(draftTimer)
  draftTimer=setTimeout(()=>studio.draft(cleanProject()).then(()=>{$('#status').textContent='草稿已保存'}).catch(report),750)
  titleBar()
}
function restore(from,to){
  if(!from.length)return
  pause()
  to.push({project:snapshot(),at,sel})
  const item=from.pop()
  P=item.project;at=item.at;sel=item.sel
  mark();refresh()
}
function edit(fn){pause();remember();fn();mark();refresh()}
function addMedia(m,index=P.clips.length,start=at){
  if(m.kind==='audio'){
    const a={id:uid(),mediaId:m.id,start:Math.max(0,start),in:0,out:m.duration,volume:.7}
    P.music.push(a);sel=a.id
  }else{
    const c=clipFor(m); P.clips.splice(index,0,c);sel=c.id
    at=spans()[index].start
  }
}
function addFromPool(id,index,time){
  const m=media(id)
  if(!m)return
  edit(()=>{addMedia(m,index,time);prop=m.kind==='audio'?'audio':'clip'})
  followHead()
}
function cut(point,freeze=false){
  const s=locate(point)
  if(!s)return
  const {c,i,start,end}=s
  if(freeze){if(point-start<=.04)point=start;else if(end-point<=.04)point=end}
  const off=point-start,left=freeze?off>0:off>.04,right=freeze?end>point:end-point>.04
  if(!freeze&&(!left||!right))return toast('请把播放头放在片段内部')
  const pos=c.freeze?c.in:c.in+off*c.speed
  const z=c.zoom+(c.endZoom-c.zoom)*off/len(c)
  const a={...structuredClone(c),endZoom:z},b={...structuredClone(c),id:uid(),zoom:z}
  if(c.freeze){a.freeze=off;b.freeze=end-point}
  else {a.out=pos;b.in=pos}
  const parts=[];let nextSel=b.id
  if(left)parts.push(a)
  if(freeze){
    const sample=media(c.mediaId).kind==='image'?0:clamp(pos,0,Math.max(0,media(c.mediaId).duration-.001))
    const still={...c,id:uid(),freeze:2,in:sample,out:sample+.04,zoom:z,endZoom:z,speed:1}
    parts.push(still);nextSel=still.id
  }
  if(right)parts.push(b)
  edit(()=>{P.clips.splice(i,1,...parts);sel=nextSel;prop='clip'})
}
function removeSelected(){
  const lane=laneOf(sel)
  if(!lane)return toast('请先选中片段')
  edit(()=>{
    P[lane]=P[lane].filter(c=>c.id!==sel)
    sel=locate()?.c.id||''
  })
}
function duplicate(){
  const lane=laneOf(sel),c=getSelected()
  if(!lane)return
  edit(()=>{
    const x={...structuredClone(c),id:uid()},list=P[lane],i=list.indexOf(c)
    if(lane==='captions'){x.start=c.end;x.end=x.start+c.end-c.start}
    if(lane==='overlays'){x.x=clamp(x.x+.04,0,1);x.y=clamp(x.y+.04,0,1)}
    if(lane==='music')x.start=c.start+len(c)
    list.splice(i+1,0,x);sel=x.id
    at=lane==='clips'?spans()[i+1].start:x.start
  })
}
function addCaption(){
  if(!P.clips.length)return toast('请先添加主轨素材')
  const start=at>duration()-.08?0:at
  const cap={id:uid(),start,end:Math.min(start+3,duration()),text:'输入字幕'}
  edit(()=>{P.captions.push(cap);sel=cap.id;at=start;tab='subs';prop='clip'})
  $('#capText')?.select()
}
function readSrt(text){
  const items=[]
  const parse=stamp=>stamp.replace(',','.').split(':').reduce((n,p)=>n*60+Number(p),0)
  for(const block of text.replace(/^\ufeff/,'').replaceAll('\r','').trim().split(/\n[ \t]*\n/)){
    const lines=block.split('\n'),idx=lines.findIndex(l=>l.includes('-->'))
    if(idx===-1)continue
    const times=lines[idx].match(/(?:\d+:)?\d{1,2}:\d{2}[.,]\d+/g)
    if(times?.length!==2)continue
    const [start,end]=times.map(parse),s=lines.slice(idx+1).join('\n').replace(/<\/?(i|b|u)>/gi,'').trim()
    if(end>start&&s)items.push({id:uid(),start,end,text:s})
  }
  if(!items.length)throw Error('没有找到有效的字幕时间码或文字')
  return items.sort((a,b)=>a.start-b.start)
}
function asSrt(){
  const f=t=>{const m=Math.round(t*1000),pad=(n,w=2)=>String(n).padStart(w,'0');return pad(Math.floor(m/3600000))+':'+pad(Math.floor(m/60000)%60)+':'+pad(Math.floor(m/1000)%60)+','+pad(m%1000,3)}
  return P.captions.slice().sort((a,b)=>a.start-b.start).map((c,i)=>`${i+1}\n${f(c.start)} --> ${f(c.end)}\n${c.text}\n`).join('\n')
}
function toast(message){
  const el=$('#toast')
  el.textContent=String(message).slice(0,500);el.hidden=false
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,3600)
}
window.toast=toast
function report(error){
  console.warn(error)
  const msg=(error?.message||String(error)).replace(/^Error invoking remote method .*?: (?:Error: )?/,'')
  toast(msg)
}
function tint(el){el.style.setProperty('--fill',100*(+el.value-(+el.min))/(+el.max-(+el.min)||1)+'%')}
function titleBar(){
  document.body.classList.toggle('example',demoMode&&!dirty)
  $('#projectTitle').innerHTML='<span class="truncate">'+esc(P.name)+'</span>'+icon('PencilLine',13)
  $('#status').textContent=dirty?'编辑中':demoMode?'示例':''
  $('[data-do=undo]').disabled=!undoList.length
  $('[data-do=redo]').disabled=!redoList.length
  $('[data-do=export]').disabled=!duration()
}
