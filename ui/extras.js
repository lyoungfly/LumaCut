'use strict'
const fxNames={pip:'画中画',sticker:'贴图',title:'标题',html:'HTML 卡片',blur:'局部模糊',spot:'聚光',arrow:'箭头',ring:'圆环',box:'标注框'}
const fxIcon={pip:'PictureInPicture2',sticker:'ImagePlus',title:'Type',html:'CodeXml',blur:'Blend',spot:'Flashlight',arrow:'MoveUpRight',ring:'Circle',box:'SquareDashed'}
const overlayName=o=>(fxNames[o.type]||'叠加')+(o.text?' · '+o.text.replace(/<[^>]*>/g,'').slice(0,30):o.mediaId?' · '+media(o.mediaId)?.name:'')
const extra=(key,label,ico,cls='soft')=>`<button class="${cls}" data-extra="${key}">${ico?icon(ico,15):''}${label}</button>`
const toggle=(key,label,active)=>extra(key,label,active?'CircleCheck':'Circle',active?'on':'soft')
const extraSel=(key,label,options,value)=>`<label class="row"><small>${label}</small><select data-extra-select="${key}">${Object.entries(options).map(([k,l])=>`<option value="${esc(k)}" ${k===value?'selected':''}>${esc(l)}</option>`).join('')}</select></label>`
const sceneDefaults=[
  {name:'清透演示',style:{bg:4,frame:'mac',padding:8,radius:30,shadow:47,tiltY:-10,tiltX:3,motion:10}},
  {name:'暗色浏览器',style:{bg:8,frame:'browser',padding:9,radius:18,shadow:74,tiltY:0,tiltX:0,motion:0}},
  {name:'落日流光',style:{bg:7,frame:'none',padding:7,radius:48,shadow:55,tiltY:12,tiltX:-5,motion:29}},
  {name:'手机展示',style:{bg:6,frame:'phone',ratio:'9:16',fit:'cover',padding:9,radius:82,shadow:66,tiltX:0,tiltY:-12,motion:12}}
]
const stored=(key)=>{try{return JSON.parse(localStorage.getItem(key)||'[]')}catch{return []}}
const scenes=()=>[...sceneDefaults,...stored('scenes')]
function effectsPanel(){
  return `<div class="stack"><div class="row"><h3>添加到播放头</h3><small>${fmt(at)}</small></div>
  <div class="fx-grid">${Object.keys(fxNames).map(k=>extra('new-'+k,fxNames[k],fxIcon[k])).join('')}</div>
  <p class="note">画布中拖动元素可调整位置。可把素材直接拖到叠加轨，音频另拖至配乐轨。</p>
  <div class="row"><h3>图层</h3><small>${P.overlays.length}</small></div>
  ${P.overlays.slice().reverse().map(o=>`<div class="row layer-row ${o.id===sel?'active':''}"><button data-layer="${esc(o.id)}">${icon(fxIcon[o.type])}<span class="truncate">${esc(overlayName(o))}</span></button><button data-visibility="${esc(o.id)}" title="显示或隐藏">${icon(o.hidden?'EyeOff':'Eye',14)}</button></div>`).join('')||'<p class="note">还没有添加图层</p>'}
  <div class="row"><h3>剪辑标记</h3>${extra('marker','添加','BookmarkPlus','link')}</div>
  ${P.markers.slice().sort((a,b)=>a.t-b.t).map(o=>`<div class="row layer-row"><button data-jump="${o.t}">${icon('Bookmark',14)} ${fmt(o.t)} <span class="truncate">${esc(o.name)}</span></button><button data-delmark="${o.id}">${icon('X',14)}</button></div>`).join('')||'<p class="note">编辑中按 M 添加标记，录制时按 F10。</p>'}</div>`
}
function framePanel(){
  return `<div class="group">${heading('Monitor','样机与预设')}
  ${extraSel('frame','设备外框',{none:'无',mac:'浅色窗口',browser:'深色浏览器',phone:'手机'},P.style.frame)}
  <div class="scene-list">${scenes().map((s,i)=>`<button data-scene="${i}" title="${esc(s.name)}"><i style="background:linear-gradient(125deg,${(palettes[s.style.bg]||palettes[3]).concat('#232836').join(',')})"></i><span class="truncate">${esc(s.name)}</span></button>`).join('')}</div>
  ${extra('saveScene','保存画布为预设','BookmarkPlus')}</div>`
}
function mixPanel(){
  return `<div class="pair">${toggle('duck','人声避让',P.style.duck)}${toggle('normalize','响度均衡',P.style.normalize)}</div>
  <p class="note">避让会在原声或旁白响起时压低配乐。响度均衡在导出时生效。</p>`
}
function fadePanel(c,target){
  return `${range('淡入','fadeIn',c.fadeIn||0,0,Math.min(10,len(c)),.05,1,'s',target)}
  ${range('淡出','fadeOut',c.fadeOut||0,0,Math.min(10,len(c)),.05,1,'s',target)}
  ${target==='clip'?extra('detach','分离原声','AudioLines'):
    range('速度','speed',c.speed||1,.25,4,.05,1,'×',target)+toggle('voice','作为旁白',c.voice)}`
}
function lensPanel(c){
  const s=P.style,tracked=!!media(c?.mediaId)?.pointer?.length
  return `<div class="group"><div class="row">${heading('Box','全片 3D 透视')}${extra('neutral','归正',null,'link')}</div>
  ${range('俯仰','tiltX',s.tiltX,-25,25,1,1,'°')}
  ${range('左右','tiltY',s.tiltY,-25,25,1,1,'°')}
  <div class="pair">${extra('leanL','左倾','Box')}${extra('leanR','右倾','Box')}</div></div>
  ${c?`<div class="group"><div class="row">${heading('Route','片段关键帧')}${extra('resetKeys','清空',null,'link')}</div>
  ${extra('key','记下当前焦点和倍率','DiamondPlus')}
  <p class="note">按住 Alt 单击画面添加焦点，拖动播放头后添加下一点。相邻点自动过渡。</p>
  ${(c.keys||[]).filter(k=>k.t>=c.in&&k.t<=c.out).map(k=>`<div class="row key-row"><button data-kseek="${k.t}">${icon('Diamond',12)} ${fmt((k.t-c.in)/c.speed)}</button><input type="number" min="1" max="3" step=".1" value="${rnd(k.z)}" data-kzoom="${k.t}" title="缩放倍数"><button data-kdel="${k.t}">${icon('Trash2',14)}</button></div>`).join('')}</div>
  <div class="group">${heading('MousePointer2','录屏光标')}
  ${tracked?toggle('track','自动跟随鼠标',c.track):'<p class="note">录制屏幕或区域时启用轨迹采集，即可自动跟随。普通素材可使用上方关键帧。</p>'}
  ${range('跟随','follow',s.follow,1.05,3,.05,1,'×')}
  ${extraSel('cursor','高亮样式',{off:'不叠加',ring:'高亮圆环',arrow:'白色箭头',dot:'红点'},s.cursor)}
  ${range('大小','cursorSize',s.cursorSize,.5,3,.1,100,'%')}
  <div class="pair">${toggle('idle','静止隐藏',s.idle)}${toggle('clicks','点击反馈',s.clicks)}</div><p class="note">控制新增的光标效果，已录进视频的系统指针会保留。</p></div>`:''}`
}
function overlayPanel(o){
  const img=!!o.mediaId,txt=['title','html'].includes(o.type),spot=['spot','blur'].includes(o.type)
  const opt=(label,k,v,a,b,step=1,scale=1,suffix='')=>range(label,k,v,a,b,step,scale,suffix,'item')
  return `<div class="group"><div class="row">${heading(fxIcon[o.type],fxNames[o.type])}${btn('delete','移除','Trash2','link')}</div>
    ${txt?`<textarea id="layerText" rows="3" maxlength="1200">${esc(o.text)}</textarea>${o.type==='html'?'<p class="note">可用 b、i、u、small、mark、br 等 HTML 标签。禁用脚本和外部资源。</p>':''}${opt('字号','fontSize',o.fontSize,18,160,1,1,'px')}`:''}
    ${!spot?`<div class="row"><small>${img?'描边颜色':'颜色'}</small><input type="color" data-fxcolor="color" value="${esc(o.color||'#ffffff')}"></div>`:''}
    ${o.type==='html'?`<div class="row"><small>卡片底色</small><input type="color" data-fxcolor="fill" value="${esc(o.fill)}"></div>`:''}
    ${img?`${extraSel('shape','蒙版形状',{rect:'矩形',round:'圆角',circle:'圆形',square:'方形'},o.shape)}
      ${opt('描边','border',o.border||0,0,20)}
      ${opt('柔肤','soft',o.soft||0,0,100)}
      ${toggle('mirror','水平镜像',o.mirror)}
      ${opt('初始','zoom',o.zoom||1,.2,3,.05,1,'×')}
      ${opt('结束','endZoom',o.endZoom||1,.2,3,.05,1,'×')}
      ${media(o.mediaId)?.kind==='video'?opt('校准','offset',o.offset||0,-2,2,.01,1,'s')+number('素材入点（秒）','in',o.in||0,0,media(o.mediaId).duration-.02,'item'):''}`:''}
    ${o.type==='blur'?opt('模糊','strength',o.strength,4,72):''}
    ${['arrow','ring','box'].includes(o.type)?opt('线宽','stroke',o.stroke,2,40):''}
    ${!spot?extraSel('animation','入场动效',{none:'无',fade:'淡入淡出',slide:'上浮',pop:'弹入',float:'漂浮',...(o.type==='title'?{type:'打字机'}:{})},o.animation):''}</div>
  <div class="group">${heading('Move','位置与尺寸')}
    ${opt('水平','x',o.x,0,1,.005,100,'%')}${opt('垂直','y',o.y,0,1,.005,100,'%')}
    ${opt('宽度','w',o.w,.04,1.4,.01,100,'%')}
    ${spot||o.type==='box'?opt('高度','h',o.h,.04,1,.01,100,'%'):''}
    ${!spot?opt('旋转','rotation',o.rotation||0,-180,180,1,1,'°'):''}
    ${opt('不透明','opacity',o.opacity,0,1,.01,100,'%')}
    <div class="pair">${extra('front','置顶','ArrowUpToLine')}${extra('back','置底','ArrowDownToLine')}</div></div>
  <div class="group">${heading('Timer','出现时间')}
    ${number('开始（秒）','start',o.start,0,o.end-.03,'item')}
    ${number('结束（秒）','end',o.end,o.start+.03,86400,'item')}</div>`
}
function layerOf(type,start,m){
  const img=!!m,shape=type==='pip'?'circle':'rect'
  const x=type==='pip'?.84:.5,y=type==='pip'?.77:.5
  return {id:uid(),type,start,end:Math.min(duration(),start+(m?.kind==='video'?m.duration:3.5)),x,y,w:img?.22:type==='title'?.64:type==='html'?.52:.27,h:.28,
    opacity:type==='spot'?.72:1,rotation:type==='arrow'?-28:0,stroke:9,strength:22,
    color:img||type==='title'||type==='html'?'#ffffff':'#ffd261',fill:'#4736ae',
    animation:type==='title'?'slide':type==='html'?'pop':'none',fontSize:68,
    text:type==='title'?'双击修改标题':type==='html'?'<b>光剪工作室</b><br/><small>录下灵感，剪出故事</small>':undefined,
    ...(img?{mediaId:m.id,in:0,offset:0,shape,border:type==='pip'?5:0,mirror:false,soft:0,zoom:1,endZoom:1}:{})}
}
function showLayer(o){
  sel=o.id;prop='clip';tab='fx';right.scrollTop=0;left.scrollTop=0
  at=Math.min(o.end-.01,o.start+(o.animation==='none'?0:.55))
}
function addOverlay(type,m,t=at){
  if(!P.clips.length)return toast('请先把视频或图片放到主轨')
  if(m?.kind==='audio')return toast('声音素材请拖到配乐轨')
  const o=layerOf(type,t>=duration()-.04?0:t,m)
  edit(()=>{if(m&&!media(m.id))P.media.push(m);P.overlays.push(o);showLayer(o)})
  followHead()
  if(type==='title')$('#layerText')?.select()
}
async function importLayer(type){
  if(!P.clips.length)return toast('请先添加主轨素材')
  pause()
  const files=await studio.overlayPick()
  if(!files?.length)return
  const list=await progress('添加叠加素材',async()=>{const a=[];for(const file of files)a.push(P.media.find(m=>m.path===file)||await studio.info(file));return a})
  for(const m of list)addOverlay(type,m)
}
function addMarker(){
  if(!P.clips.length)return
  edit(()=>{P.markers.push({id:uid(),t:at,name:'标记 '+(P.markers.length+1)});tab='fx'})
}
function addKey(x,y){
  if(!locate())return
  const s=locate(),c=s.c,t=rnd(sourceTime(s,at))
  if(c.freeze)return toast('定格片段请使用起止缩放')
  const pose=cameraPose(s,at)
  edit(()=>{
    c.keys=(c.keys||[]).filter(k=>Math.abs(k.t-t)>.04)
    c.keys.push({t,x:x??pose.x,y:y??pose.y,z:x!=null?Math.max(pose.z,1.55):pose.z})
    c.keys.sort((a,b)=>a.t-b.t);c.track=false;sel=c.id;prop='lens'
  })
}
function drawSelection(){
  const o=getSelected(),box=$('#selection')
  box.hidden=playing||laneOf(sel)!=='overlays'||!o||o.hidden||at<o.start||at>=o.end||document.body.classList.contains('theater')
  if(box.hidden)return
  const {x,y,w,h}=overlayRect(o,screenEl.width,screenEl.height,at)
  Object.assign(box.style,{left:(x-w/2)/screenEl.width*100+'%',top:(y-h/2)/screenEl.height*100+'%',
    width:w/screenEl.width*100+'%',height:h/screenEl.height*100+'%',transform:'rotate('+(o.rotation||0)+'deg)'})
}
function hitOverlay(e){
  const a=screenEl.getBoundingClientRect()
  return activeOverlays(at).reverse().find(o=>{
    const {x,y,w,h}=overlayRect(o,a.width,a.height,at)
    const dx=e.clientX-a.left-x,dy=e.clientY-a.top-y,rad=-(o.rotation||0)*Math.PI/180
    return Math.abs(dx*Math.cos(rad)-dy*Math.sin(rad))<=w/2&&Math.abs(dx*Math.sin(rad)+dy*Math.cos(rad))<=h/2
  })
}
let movingLayer=null
screenEl.addEventListener('pointerdown',e=>{
  if(e.button!==0||document.body.classList.contains('theater'))return
  const box=screenEl.getBoundingClientRect()
  if(e.altKey)return addKey(clamp((e.clientX-box.left)/box.width,0,1),clamp((e.clientY-box.top)/box.height,0,1))
  const o=hitOverlay(e)
  if(!o)return
  choose(o.id)
  screenEl.setPointerCapture(e.pointerId)
  movingLayer={o,box,x:e.clientX,y:e.clientY,x0:o.x,y0:o.y}
  drawSelection()
})
screenEl.addEventListener('pointermove',e=>{
  const d=movingLayer
  screenEl.style.cursor=d||hitOverlay(e)?'move':'default'
  if(!d)return
  if(!d.moved){if(Math.hypot(e.clientX-d.x,e.clientY-d.y)<3)return;remember();d.moved=true}
  d.o.x=clamp(d.x0+(e.clientX-d.x)/d.box.width,0,1)
  d.o.y=clamp(d.y0+(e.clientY-d.y)/d.box.height,0,1)
  paint()
})
screenEl.onlostpointercapture=()=>{
  const moved=movingLayer?.moved
  setTimeout(()=>movingLayer=null,0)
  if(moved){mark();refresh()}
}
screenEl.addEventListener('dblclick',e=>{if(hitOverlay(e))$('#layerText')?.select()})

async function saveScene(){
  const custom=stored('scenes')
  const ans=await modal('保存画布预设','<input id="sceneName" type="text" maxlength="24" value="我的预设 '+(custom.length+1)+'">')
  if(ans!=='ok'||!$('#sceneName').value.trim())return
  const fields=['ratio','fit','padding','radius','shadow','bg','custom','frame','tiltX','tiltY','motion']
  custom.push({name:$('#sceneName').value.trim(),style:Object.fromEntries(fields.map(k=>[k,P.style[k]]))})
  localStorage.setItem('scenes',JSON.stringify(custom));renderRight();toast('预设已保存，可跨工程使用')
}
async function openLibrary(){
  pause()
  const entries=stored('library')
  const answer=await modal('收藏夹',entries.length?`<p class="note">从原位置添加，不复制文件。</p>${entries.map((f,i)=>`<div class="row favorite"><button title="${esc(f)}" data-answer="add-${i}">${icon('Plus')}<span class="truncate">${esc(f.split(/[\\/]/).at(-1))}</span></button><button title="取消收藏" data-answer="del-${i}">${icon('X')}</button></div>`).join('')}`:
    '<p>把鼠标移到工程素材上，点击左上角的星形，即可收藏。</p>',[['cancel','关闭']])
  if(answer.startsWith('add-'))await importFiles([entries[+answer.split('-')[1]]])
  if(answer.startsWith('del-')){entries.splice(+answer.split('-')[1],1);localStorage.setItem('library',JSON.stringify(entries));await openLibrary()}
}
async function extraAction(action){
  const o=getSelected(),c=currentClip(),s=P.style
  if(action.startsWith('new-')){
    const type=action.slice(4)
    if(['pip','sticker'].includes(type))return importLayer(type)
    return addOverlay(type)
  }
  if(['idle','clicks','duck','normalize'].includes(action))return edit(()=>s[action]=!s[action])
  switch(action){
    case 'narrate':return spokenCut()
    case 'library':return openLibrary()
    case 'mirror':return edit(()=>o.mirror=!o.mirror)
    case 'voice':{const a=targetOf('music');return edit(()=>a.voice=!a.voice)}
    case 'detach':{
      if(!c||c.freeze||!media(c.mediaId).hasAudio)return
      if(!c.volume)return toast('此片段已静音，可先恢复原声')
      edit(()=>{
        const sound={id:uid(),mediaId:c.mediaId,start:spans().find(s=>s.c===c).start,in:c.in,out:c.out,
          speed:c.speed,volume:c.volume,fadeIn:c.fadeIn||0,fadeOut:c.fadeOut||0,voice:true}
        P.music.push(sound);c.volume=0;sel=sound.id;prop='audio'
      });break
    }
    case 'key':return addKey()
    case 'track':return edit(()=>{c.track=!c.track;if(c.track)c.keys=[]})
    case 'resetKeys':return edit(()=>c.keys=[])
    case 'neutral':return edit(()=>{s.tiltX=s.tiltY=0})
    case 'leanL':case 'leanR':return edit(()=>{s.tiltY=action==='leanL'?-17:17;s.tiltX=5;s.padding=Math.max(9,s.padding)})
    case 'marker':return addMarker()
    case 'saveScene':return saveScene()
    case 'front':case 'back':return edit(()=>{P.overlays=P.overlays.filter(v=>v!==o);P.overlays[action==='front'?'push':'unshift'](o)})
  }
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button')
  if(!b||working||dlg.open)return
  const {extra,layer,visibility,delmark,jump,scene,kseek,kdel,star}=b.dataset
  if(extra)extraAction(extra).catch(report)
  if(star){
    const file=media(star).path,list=stored('library'),i=list.indexOf(file)
    if(i===-1)list.push(file);else list.splice(i,1)
    localStorage.setItem('library',JSON.stringify(list))
    toast(i===-1?'已加入跨工程收藏':'已取消收藏')
  }
  if(layer){choose(layer,true);seekTo(Math.min(getSelected().end-.01,at+.5))}
  if(visibility)edit(()=>{const v=P.overlays.find(o=>o.id===visibility);v.hidden=!v.hidden})
  if(scene!=null)edit(()=>Object.assign(P.style,scenes()[+scene].style))
  if(delmark)edit(()=>P.markers=P.markers.filter(m=>m.id!==delmark))
  if(jump!=null){pause();seekTo(+jump);followHead()}
  if(kseek!=null||kdel!=null){
    const c=currentClip()
    if(kseek!=null){pause();seekTo(spans().find(s=>s.c===c).start+(+kseek-c.in)/c.speed);followHead()}
    else edit(()=>c.keys=c.keys.filter(k=>k.t!==+kdel))
  }
})
right.addEventListener('change',e=>{
  const el=e.target,{extraSelect:key,fxcolor,kzoom}=el.dataset
  if(key)edit(()=>{
    const obj=['frame','cursor'].includes(key)?P.style:getSelected()
    obj[key]=el.value
    if(key==='frame'&&el.value!=='none'){
      obj.padding=Math.max(7,obj.padding)
      if(el.value==='phone')obj.radius=Math.max(70,obj.radius)
    }
  })
  if(fxcolor)edit(()=>getSelected()[fxcolor]=el.value)
  if(kzoom!=null)edit(()=>currentClip().keys.find(k=>k.t===+kzoom).z=clamp(+el.value,1,3))
})
right.addEventListener('input',e=>{
  if(e.target.id!=='layerText')return
  if(!e.target.dataset.dirty){pause();remember();e.target.dataset.dirty=1}
  const o=getSelected();o.text=e.target.value;mark();paint();drawTimeline()
  if(tab==='fx')renderLeft()
})
right.addEventListener('focusout',e=>{if(e.target.id==='layerText')delete e.target.dataset.dirty})
let copied=null
function clipboardEdit(k,attributes){
  const lane=laneOf(sel),item=getSelected()
  if(k==='c'){
    if(!item)return toast('请先选择时间线片段')
    copied={lane,item:structuredClone(item)};return toast('已复制片段')
  }
  if(!copied)return toast('请先复制片段')
  const original=copied.item
  if(attributes){
    if(!item||lane!==copied.lane)return toast('请选择同轨道片段')
    const keys=['zoom','endZoom','focusX','focusY','volume','speed','fadeIn','fadeOut','x','y','w','h','mirror','soft','color','opacity','rotation','animation','shape','border','fontSize']
    return edit(()=>keys.forEach(key=>{if(original[key]!=null)item[key]=original[key]}))
  }
  if(original.mediaId&&!media(original.mediaId))return toast('素材已移出工程')
  edit(()=>{
    const next={...structuredClone(original),id:uid()}
    if(copied.lane==='clips'){
      const i=(locate()?.i??-1)+1;P.clips.splice(i,0,next);at=spans()[i].start
    }else{
      next.start=at
      if(next.end!=null)next.end=at+len(original)
      P[copied.lane].push(next)
    }
    sel=next.id;prop=copied.lane==='music'?'audio':'clip'
  })
}
window.importRecording=async({path,cameraPath,pointer,markers})=>{
  pause()
  const main=await studio.info(path)
  let camera
  if(cameraPath)try{camera=await studio.info(cameraPath)}catch{toast('请单独导入摄像头文件 · '+cameraPath)}
  if(pointer?.length)main.pointer=pointer
  if(demoMode&&!dirty){await studio.reset();loadProject(blank())}
  const start=mainDuration()
  edit(()=>{
    if(!P.media.length)P.name=main.name.replace(/\.[^.]+$/,'')
    P.media.push(main);addMedia(main)
    const c=P.clips.at(-1)
    if(main.pointer?.length)c.track=true
    if(camera){
      P.media.push(camera)
      const pip=layerOf('pip',start,camera)
      pip.w=.2;pip.y=.75;pip.end=Math.min(start+camera.duration,duration())
      P.overlays.push(pip)
    }
    for(const [i,t] of (markers||[]).entries())P.markers.push({id:uid(),t:start+t,name:'录制标记 '+(i+1)})
    at=start;tab=camera?'fx':'assets';prop=main.pointer?.length?'lens':'canvas'
  })
  zoomTimeline(20);followHead();requestWaves(camera?[main,camera]:[main])
  toast('录屏已导入 · '+fmt(main.duration))
}
window.addGeneratedAudio=async(path,volume=1)=>{
  const m=await studio.info(path)
  edit(()=>{
    P.media.push(m);addMedia(m,P.clips.length,at>=duration()?0:at)
    const a=getSelected();a.volume=volume;a.voice=!/音效|sfx/i.test(m.name)
    prop='audio'
  })
  requestWaves([m]);toast('已添加到音轨 · '+m.name)
}

async function spokenCut(){
  pause()
  if(!P.clips.some(c=>!c.freeze&&media(c.mediaId)?.hasAudio&&(c.volume>0||P.music.some(a=>a.mediaId===c.mediaId&&a.voice&&a.volume>0))))return toast('请先加入带原声的视频，并打开原声音量')
  const choice=await modal('口播精剪 + 字幕',`<div class="stack">
    <label class="row">删除停顿<select id="pauseLength"><option value="0.4">超过 0.4 秒</option><option value="0.55" selected>超过 0.55 秒</option><option value="0.8">超过 0.8 秒</option><option value="1.2">超过 1.2 秒</option></select></label>
    <label class="row">字幕语言<select id="cutLang"><option value="dual-qwen">中英双语 · Qwen</option><option value="dual">中英双语 · Whisper</option><option value="zh">中文普通话</option><option value="auto">自动识别语言</option><option value="translate">翻译成英文</option></select></label>
    <label class="row">识别模型<select id="cutModel"><option value="small">精准 · Whisper Small</option><option value="base">快速 · Whisper Base</option></select></label>
    <p class="note">按原声检测停顿，语句两端各留约 0.12 秒。字幕包含旁白。先在本机生成方案，确认后才会调整画面、画中画和声音${P.captions.length?'，并替换现有 '+P.captions.length+' 条字幕':''}。</p></div>`,[['cancel','取消'],['ok','生成方案']])
  if(choice!=='ok')return
  const language=$('#cutLang').value,model=$('#cutModel').value,prompt='删除超过'+$('#pauseLength').value+'秒的停顿'
  const result=await progress('1 / 2　分析口播停顿',()=>studio.job('assist',{project:cleanProject(),time:at,prompt}),true)
  if(!result)return
  const srt=await progress('2 / 2　识别精剪后的字幕',()=>studio.job('asr',{project:result.project,language,modelSize:model}),true)
  if(!srt)return toast('未识别到口播，工程保持原样')
  const caps=readSrt(srt)
  if(!caps.length)return toast('没有可用字幕，工程保持原样')
  const ans=await modal('预览口播精剪方案',`<div class="stack"><p style="white-space:pre-line">${esc(result.summary)}</p>
    <h3>${caps.length} 条字幕 · 预览前 ${Math.min(3,caps.length)} 条</h3>
    ${caps.slice(0,3).map(c=>`<div class="subcard"><small>${fmt(c.start)} — ${fmt(c.end)}</small><p>${esc(c.text)}</p></div>`).join('')}
    <p class="note">${P.captions.length?'将替换原有 '+P.captions.length+' 条字幕。':''}可按 Ctrl+Z 一次撤销，原文件保持不变。</p></div>`,[['cancel','保留原剪辑'],['ok','应用精剪和字幕']])
  if(ans!=='ok')return
  edit(()=>{
    P={...result.project,media:P.media,captions:caps}
    if(ratio()<.8&&P.style.fontSize===52)P.style.fontSize=36
    speechLang=language;modelSize=model;tab='subs';prop='clip';sel=caps[0].id;at=caps[0].start
    left.scrollTop=right.scrollTop=0
  })
  followHead();toast('已完成口播精剪，请校对字幕')
}

async function translateCaptions(){
  if(!P.captions.length)return toast('请先添加中文字幕')
  const result=await progress('本机 Qwen 翻译字幕',()=>studio.job('translate',{project:cleanProject(),srt:asSrt()}),true)
  if(!result)return
  const cues=readSrt(result),originals=P.captions.slice().sort((a,b)=>a.start-b.start)
  if(cues.length!==originals.length)throw Error('翻译条数不一致，已保留原字幕')
  const ans=await modal('预览双语字幕',`<div class="stack"><h3>共 ${cues.length} 条 · 保留原时间码</h3>
    ${cues.slice(0,4).map(c=>`<div class="subcard"><small>${fmt(c.start)} — ${fmt(c.end)}</small><p>${esc(c.text)}</p></div>`).join('')}
    <p class="note">将在已有中文下方增加英文。应用后可以按 Ctrl+Z 撤销。</p></div>`,[['cancel','取消'],['ok','应用双语字幕']])
  if(ans!=='ok')return
  edit(()=>originals.forEach((c,i)=>{c.text=cues[i].text}))
}
function splitSelected(){
  const lane=laneOf(sel),o=getSelected()
  if(!o||lane==='clips')return cut(at)
  const d=at-o.start,l=len(o),speed=o.speed||1
  if(d<=.04||d>=l-.04)return toast('请把播放头移到选中片段内部')
  edit(()=>{
    const clone={...structuredClone(o),id:uid(),start:at}
    if(lane==='music'){
      clone.in=o.out=o.in+d*speed
      o.fadeOut=0;clone.fadeIn=0
    }else{
      o.end=at
      if(o.mediaId&&media(o.mediaId)?.kind==='video')clone.in=(o.in||0)+d*speed
      if(o.zoom!=null&&o.endZoom!=null)clone.zoom=o.endZoom=mix(o.zoom,o.endZoom,d/l)
    }
    P[lane].splice(P[lane].indexOf(o)+1,0,clone)
    sel=clone.id;prop=lane==='music'?'audio':'clip'
  })
}

async function linkedCut(action){
  pause()
  const whole=action==='ripple',side=whole?'whole':action==='leftTrim'?'left':'right'
  const c=whole?P.clips.find(c=>c.id===sel):locate()?.c
  if(!c)return toast('请先选中主轨片段')
  if(whole&&P.clips.length<2)return toast('仅剩一段主轨，请使用普通删除')
  const data={project:cleanProject(),selectedId:c.id,time:at,side}
  const result=await progress('同步调整各轨道',()=>studio.job('ripple',data))
  if(!result)return
  edit(()=>{
    P={...result.project,media:P.media};at=result.time;sel=locate()?.c.id||'';prop='clip'
  })
  followHead();toast('已联动剪去 '+result.removed.toFixed(2)+' 秒 · Ctrl+Z 撤销')
}
