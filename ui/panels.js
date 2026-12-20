'use strict'
let smartPrompt='',speechLang='zh',modelSize='small',dragAsset='',editingRange=null
const left=$('#leftBody'),right=$('#rightBody')
const btn=(act,txt,ico,cls='')=>`<button class="${cls}" data-do="${act}">${ico?icon(ico):''}${txt}</button>`
const heading=(ico,label)=>`<h3 class="prop-title">${icon(ico,15)}${label}</h3>`
const emptyHint=(ico,label)=>`<div class="hint">${icon(ico,30)}<p>${label}</p></div>`
function renderLeft(){
  $$('#tabs button').forEach(el=>el.classList.toggle('active',tab===el.dataset.tab))
  if(tab==='assets'){
    left.innerHTML=btn('pick','导入素材','Plus','import')+`
    <div class="media-head"><h3>工程素材</h3><small>${P.media.length}</small><div class="spacer"></div><button data-extra="library" title="跨工程收藏夹">${icon("Star",15)}收藏</button><button data-do="addAll" title="全部追加到时间线">${icon('ListPlus',17)}</button></div>
    <div class="media">${P.media.map(m=>`<div class="asset ${m.kind} ${getSelected()?.mediaId===m.id?'current':''}" data-id="${esc(m.id)}" draggable="true" title="${esc(m.name)} · 双击添加到时间线">
      <div class="pic">${m.kind==='audio'?'<canvas width="280" height="110"></canvas>':m.thumb?`<img draggable="false" src="${m.thumb}">`:icon('Video',28)}
      <span>${icon(m.kind==='audio'?'Music2':m.kind==='video'?'Video':'Image',12)}</span>
      <small>${m.kind==='image'?'图片':fmt(m.duration,true)}</small>
      <button class="star" data-star="${esc(m.id)}" title="加入或移出收藏">${icon('Star',14)}</button><button data-add="${esc(m.id)}" title="添加到时间线">${icon('Plus',15)}</button></div>
      <div class="truncate">${esc(m.name)}</div>
    </div>`).join('')}</div>${P.media.length?'<div class="asset-foot">双击或拖入时间线 · 右键管理素材</div><div class="demo-note">当前为示例工程。直接导入可开始自己的剪辑。</div>':emptyHint('FolderOpen','导入后，素材会保存在工程列表里<br>支持视频、图片和音频')}`
    for(const el of $$('.asset')){
      const id=el.dataset.id,m=media(id)
      el.ondblclick=e=>{if(!e.target.closest('button'))addFromPool(id)}
      el.oncontextmenu=async e=>{
        e.preventDefault()
        const used=[...P.clips,...P.music,...P.overlays].some(c=>c.mediaId===id)
        const choice=await modal('素材信息',`<p>${esc(m.name)}\n${m.width?m.width+' × '+m.height+'  ·  ':''}${fmt(m.duration)}</p><p class="muted">${esc(m.path)}</p><p>${used?'该素材仍在时间线中，删除对应片段后才能移出素材库。':'移出工程会保留磁盘原文件。'}</p>`,used?[['ok','知道了']]:[['cancel','取消'],['remove','移出工程']])
        if(choice==='remove')edit(()=>P.media=P.media.filter(o=>o!==m))
      }
      el.ondragstart=e=>{dragAsset=id;e.dataTransfer.setData('application/x-lumacut',id);e.dataTransfer.effectAllowed='copy'}
      el.ondragend=()=>{dragAsset='';$$('.lane').forEach(x=>x.classList.remove('over'))}
      const cv=el.querySelector('canvas')
      if(cv)drawWave(cv,m.peaks,'#70ead2')
    }
  }else if(tab==='fx'){
    left.innerHTML=effectsPanel()
  }else if(tab==='subs'){
    left.innerHTML=`<div class="stack">
    <div class="stack"><select id="language" class="full">${[['zh','中文普通话'],['auto','自动识别语言'],['en','英语'],['ja','日语'],['translate','翻译成英文'],['dual-qwen','中英双语 · Qwen 翻译'],['dual','中英双语 · Whisper 直译']].map(([v,label])=>`<option value="${v}" ${v===speechLang?'selected':''}>${label}</option>`).join('')}</select>
    <select id="modelSize" aria-label="语音识别模型"><option value="small" ${modelSize==='small'?'selected':''}>精准识别 · Whisper Small</option><option value="base" ${modelSize==='base'?'selected':''}>快速识别 · Whisper Base</option></select>
    ${btn('asr','本地识别','AudioLines','primary')}</div>
    <p class="note">离线识别主轨原声和旁白，不含配乐。请校对识别结果。</p>
    <div class="row">${btn('importSrt','导入 SRT','Import','soft full')}${btn('exportSrt','导出 SRT','Download','soft full')}</div>
    ${P.captions.length?btn('translate','将现有中文字幕译成双语','Languages','soft full'):''}
    ${btn('caption','添加字幕','Plus','soft full')}
    <div class="row"><h3>字幕列表</h3><small>${P.captions.length} 条</small></div>
    ${P.captions.length?P.captions.slice().sort((a,b)=>a.start-b.start).map(c=>`<div class="subcard ${sel===c.id?'active':''}" data-sub="${esc(c.id)}"><small>${fmt(c.start)} — ${fmt(c.end)}</small><p>${esc(c.text)}</p></div>`).join(''):emptyHint('Captions','选择本地识别、手动输入<br>或导入已有字幕')}</div>`
    $('#language').onchange=e=>speechLang=e.target.value
    $('#modelSize').onchange=e=>modelSize=e.target.value
  }else{
    left.innerHTML=`<div class="stack"><button class="ai-launch ai-intro" data-do="director">${icon('Sparkles',19)}<span><b>AI 内容剪辑</b><small>看画面、读台词，挑出精彩片段</small></span>${icon('ChevronRight')}</button>
    <div class="smartIntro">${heading('WandSparkles','快捷指令')}<p class="note">改比例、变速、音量或样式，可用逗号组合。</p></div>
    <textarea id="prompt" rows="4" placeholder="例如，删除静音，转为竖屏，全片 1.2 倍速">${esc(smartPrompt)}</textarea>
    ${btn('suggest','生成剪辑方案','WandSparkles','primary full')}
    ${extra('narrate','口播精剪 + 字幕','Captions','soft full')}
    ${window.aiPanel?.()||""}
    <h3>常用指令</h3>
    <div class="chips">${['删除静音','全片缓慢推进','转为竖屏','转为横屏','选中片段1.5倍速','剪掉开头2秒','剪掉结尾1秒','原声静音','配乐音量调到30%','添加字幕：你好世界'].map(t=>`<button data-prompt="${t}">${t}</button>`).join('')}</div>
    <p class="note">快捷指令使用本机规则，可按 Ctrl+Z 撤销。</p></div>`
    $('#prompt').oninput=e=>smartPrompt=e.target.value
  }
}
function range(label,key,val,min,max,step=1,scale=1,suffix='',target='style'){
  return `<label class="control"><span>${label}</span><input type="range" data-key="${key}" data-target="${target}" data-scale="${scale}" data-suffix="${suffix}" min="${min}" max="${max}" step="${step}" value="${val}"><output>${rnd(val*scale)}${suffix}</output></label>`
}
function number(label,key,value,min,max,target){
  return `<label class="row"><span class="muted">${label}</span><input type="number" data-num="${key}" data-target="${target}" value="${rnd(value)}" min="${min}" max="${max}" step=".01"></label>`
}
function segments(key,list,active){
  return '<div class="seg">'+list.map(([v,t])=>`<button data-${key}="${v}" class="${active===v?'active':''}">${t}</button>`).join('')+'</div>'
}
function renderRight(){
  $$('#props button').forEach(el=>el.classList.toggle('active',el.dataset.prop===prop))
  const s=P.style,c=currentClip(),o=getSelected(),lane=laneOf(sel),m=media(c?.mediaId)
  if(prop==='lens'){
    right.innerHTML=lensPanel(c)
  }else if(prop==='clip'&&lane==='overlays'){
    right.innerHTML=overlayPanel(o)
  }else if(prop==='canvas'){
    right.innerHTML=`<div class="group"><div class="row">${heading('Ratio','画面比例')}${btn('resetStyle','重置','','link')}</div>
    ${segments('ratio',[['source','原始'],['16:9','16:9'],['9:16','9:16'],['1:1','1:1'],['4:3','4:3']],s.ratio)}
    ${segments('fit',[['contain','完整显示'],['cover','裁切填满']],s.fit)}</div>
    <div class="group">${heading('Blend','背景')}
    <div class="swatches">${palettes.map((colors,i)=>`<button title="背景 ${i+1}" class="${s.bg===i?'active':''}" style="background:${colors.length===1?colors[0]:'linear-gradient(135deg,'+colors.join(',')+')'}" data-bg="${i}">${s.bg===i?icon('Check'):''}</button>`).join('')}</div>
    <div class="row"><span class="muted">自定义颜色</span><input type="color" data-color="custom" value="${esc(s.custom)}"></div></div>
    <div class="group">${heading('PanelsTopLeft','画面样式')}
    ${range('留白','padding',s.padding,0,30,1,1,'%')}
    ${range('圆角','radius',s.radius,0,120,1,1,' px')}
    ${range('阴影','shadow',s.shadow,0,100,1,1,'%')}${range('流光','motion',s.motion,0,100,1,1,'%')}</div>${framePanel()}
    <div class="group">${heading('LayoutTemplate','快速布局')}
    <div class="row">${btn('edge','原画满幅','','soft full')}${btn('frameStyle','悬浮画框','','soft full')}</div></div>`
  }else if(prop==='clip'&&lane==='captions'){
    right.innerHTML=`<div class="group"><div class="row">${heading('Captions','编辑字幕')}${btn('delete','删除','Trash2','link')}</div>
    <textarea id="capText" rows="3" placeholder="输入字幕">${esc(o.text)}</textarea>
    ${number('开始时间（秒）','start',o.start,0,o.end-.03,'item')}
    ${number('结束时间（秒）','end',o.end,o.start+.03,86400,'item')}</div>
    <div class="group">${heading('CaseSensitive','全片字幕样式')}
    ${range('字号','fontSize',s.fontSize,18,128,1,1,' px')}
    ${range('位置','textY',s.textY,.05,.95,.01,100,'%')}
    <div class="row"><span class="muted">文字颜色</span><input type="color" data-color="textColor" value="${esc(s.textColor)}"></div></div>`
    const txt=$('#capText')
    let changed=false
    txt.oninput=()=>{
      if(!changed){pause();remember();changed=true}
      o.text=txt.value;mark();paint();drawTimeline()
      if(tab==='subs')renderLeft()
    }
    txt.onblur=()=>changed=false
  }else if(prop==='audio'){
    const a=lane==='music'?o:P.music.find(t=>t.start<=at&&t.start+len(t)>at)||P.music[0]
    right.innerHTML=`<div class="group">${heading('Volume2',audioOnly()?'混音':'片段原声')}${mixPanel()}
     ${audioOnly()?'':c&&m.hasAudio&&!c.freeze?`<span class="truncate muted">${esc(m.name)}</span>${range('音量','volume',c.volume,0,2,.01,100,'%','clip')}
     ${fadePanel(c,'clip')}${btn('muteClip',c.volume?'关闭原声':'恢复原声',c.volume?'VolumeX':'Volume2','soft')}`:'<p class="note">当前片段没有原声</p>'}</div>
     <div class="group">${heading('Music2',audioOnly()?'音频片段':'背景音乐')}
     ${a?`<select id="musicChoice" class="full">${P.music.map((v,i)=>`<option value="${esc(v.id)}" ${a.id===v.id?'selected':''}>${i+1} · ${esc(media(v.mediaId).name)}</option>`).join('')}</select>
     ${range('音量','volume',a.volume,0,2,.01,100,'%','music')}
     ${fadePanel(a,'music')}${number('时间线起点（秒）','start',a.start,0,86400,'music')}
     ${number('素材入点（秒）','in',a.in,0,a.out-.03,'music')}
     ${number('素材出点（秒）','out',a.out,a.in+.03,media(a.mediaId).duration,'music')}
     ${btn('removeMusic','移除这段配乐','Trash2','soft')}`:`<p class="note">导入音乐文件可放到配乐轨，也可拖入带原声的视频来提取声音。</p>${btn('pick','导入素材','Plus','soft')}`}</div>
     <div class="group"><p class="note">${audioOnly()?'当前可试听和导出音频。加入视频或图片后，成片将以主轨时长为准。':'成片以主轨时长为准。叠加多段声音时，请适当降低各轨音量，避免失真。'}</p></div>`
    if(a)$('#musicChoice').onchange=e=>choose(e.target.value,true)
  }else if(c){
    const still=c.freeze||m.kind==='image'
    right.innerHTML=`<div class="group"><div class="row">${heading('Film',c.freeze?'定格片段':m.kind==='image'?'静态图片':'视频片段')}<small>${fmt(len(c))}</small></div>
    <span class="truncate muted">${esc(m.name)}</span>
    ${still?number('显示时长（秒）',c.freeze?'freeze':'out',c.freeze||c.out,.1,86400,'clip'):
    number('入点（秒）','in',c.in,0,c.out-.04,'clip')+number('出点（秒）','out',c.out,c.in+.04,m.duration,'clip')+
    range('变速','speed',c.speed,.25,4,.05,1,'×','clip')+segments('speed',[[.5,'0.5×'],[1,'1×'],[1.5,'1.5×'],[2,'2×'],[3,'3×']],c.speed)}</div>
    <div class="group"><div class="row">${heading('ScanSearch','缩放运镜')}${btn('resetZoom','重置','','link')}</div>
    ${range('开始','zoom',c.zoom,1,3,.01,100,'%','clip')}
    ${range('结束','endZoom',c.endZoom,1,3,.01,100,'%','clip')}
    ${range('水平','focusX',c.focusX,0,1,.01,100,'%','clip')}
    ${range('垂直','focusY',c.focusY,0,1,.01,100,'%','clip')}
    <div class="row">${btn('push','缓慢推进','','soft full')}${btn('pull','逐渐拉远','','soft full')}</div>
    <p class="note">放大后单击预览画面，调整镜头焦点。</p></div>`
  }else right.innerHTML=emptyHint('MousePointer2','在时间线上选择片段')
  for(const r of $$('#rightBody input[type=range]'))tint(r)
}
function targetOf(type){
  return type==='style'?P.style:type==='clip'?currentClip():type==='music'?P.music.find(c=>c.id===$('#musicChoice')?.value):getSelected()
}
right.oninput=e=>{
  const el=e.target,{key,scale,suffix,target}=el.dataset
  if(!key)return
  if(editingRange!==el){pause();remember();editingRange=el}
  targetOf(target)[key]=+el.value
  tint(el)
  el.nextElementSibling.textContent=rnd(+el.value*scale)+suffix
  mark();resizePlayer();updatePosition()
  if(key==='speed')drawTimeline()
}
right.onchange=e=>{
  const el=e.target,{num,color,key,target}=el.dataset
  if(num){
    const obj=targetOf(target)
    if(!el.value||!Number.isFinite(+el.value))return renderRight()
    edit(()=>obj[num]=clamp(+el.value,+el.min,+el.max))
  }
  if(color)edit(()=>{P.style[color]=el.value;if(color==='custom'){P.style.bg=-1;if(!P.style.padding)P.style.padding=6}})
  if(key){editingRange=null;refresh()}
}
right.onclick=e=>{
  const el=e.target.closest('button')
  if(!el)return
  const {ratio:ratioKey,bg,speed,fit}=el.dataset
  if(fit)edit(()=>P.style.fit=fit)
  if(ratioKey)edit(()=>P.style.ratio=ratioKey)
  if(bg!==undefined)edit(()=>{P.style.bg=+bg;if(!P.style.padding)P.style.padding=6})
  if(speed)edit(()=>currentClip().speed=+speed)
}
left.onclick=e=>{
  const el=e.target.closest('[data-add],[data-sub],[data-prompt]')
  if(!el)return
  const {add,sub,prompt}=el.dataset
  if(add)addFromPool(add)
  if(sub)choose(sub,true)
  if(prompt){smartPrompt=smartPrompt?smartPrompt+'；'+prompt:prompt;$('#prompt').value=smartPrompt;$('#prompt').focus()}
}
