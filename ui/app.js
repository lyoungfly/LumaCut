'use strict'
const dlg=$('#modal')
let closing=false,working=false
function modal(title,html,buttons=[['cancel','取消'],['ok','确定']],setup){
  if(dlg.open)dlg.close('cancel')
  dlg.innerHTML=`<h2>${esc(title)}</h2><div class="content">${html}</div><div class="actions">${buttons.map(([key,txt],i)=>`<button data-answer="${key}" class="${i===buttons.length-1?'primary':'soft'}">${txt}</button>`).join('')}</div>`
  dlg.returnValue='cancel'
  return new Promise(resolve=>{
    dlg.oncancel=null
    dlg.onclose=()=>{dlg.onclose=null;resolve(dlg.returnValue)}
    dlg.onclick=e=>{const answer=e.target.closest('[data-answer]')?.dataset.answer;if(answer)dlg.close(answer)}
    dlg.onkeydown=e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT')dlg.close('ok')}
    dlg.showModal();setup?.()
  })
}
async function progress(title,fn,cancel=false){
  if(working)throw Error('请等待上一个任务完成')
  pause();working=true
  dlg.innerHTML=`<h2>${esc(title)}</h2><div class="content"><div class="row"><small id="progressText">正在准备…</small><span id="percent"></span></div><div class="meter"><div style="width:0"></div></div></div>${cancel?'<div class="actions"><button class="soft">取消任务</button></div>':''}`
  dlg.onkeydown=null;dlg.onclose=null;dlg.onclick=null
  dlg.oncancel=e=>e.preventDefault()
  if(cancel)dlg.querySelector('button').onclick=()=>{studio.cancel();$('#progressText').textContent='正在取消…'}
  dlg.showModal()
  try{return await fn()}finally{working=false;dlg.close();dlg.oncancel=null;await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)))}
}
function progressAt(n,text='正在本机处理…'){
  if(!working)return
  $('.meter div').style.width=Math.round(n*100)+'%'
  $('#percent').textContent=Math.round(n*100)+'%';$('#progressText').textContent=text
}
studio.onProgress((n,label)=>progressAt(n,label))
function refresh(){
  titleBar();releaseMedia()

  $('#empty').hidden=!!duration()
  holder.hidden=!P.clips.length
  $('#audioPreview').hidden=!audioOnly()
  drawAudioPreview()
  $('#size').textContent=P.clips.length?dims(1080).width+' × '+dims(1080).height+'  ·  '+(P.style.ratio==='source'?'原始比例':P.style.ratio):audioOnly()?'仅声音 · 主轨无画面':''
  renderLeft();renderRight()
  drawTimeline();resizePlayer();updatePosition(true)
}
function requestWaves(list){
  ;(async()=>{
    for(const m of list){
      if(m.kind!=='video'||m.strip||media(m.id)!==m)continue
      try{
        m.strip=await studio.strip(m.path,m.duration)
        if(media(m.id)===m&&!timelineOp)drawTimeline()
      }catch(e){console.warn(e.message)}
    }
  })()
  const queue=list.filter(m=>m.hasAudio&&!m.peaks)
  ;(async()=>{
    for(const m of queue){
      if(m.duration>4*3600)continue
      try{
        m.peaks=await studio.wave(m.path)
        if(media(m.id)===m){
          drawAudioPreview()
          if(!timelineOp)drawTimeline()
          if(tab==='assets')renderLeft()
        }
      }catch(e){console.warn(e.message)}
    }
  })()
}
function loadProject(project,isDemo=false,recover=false){
  pause();releaseMedia(true);clearTimeout(draftTimer)
  P=project;P.overlays??=[];P.markers??=[];P.style={...defaults(),...P.style}
  demoMode=isDemo;dirty=recover;studio.modified(dirty)
  smartPrompt="";at=0;sel=P.clips[0]?.id||P.music[0]?.id||'';undoList=[];redoList=[];prop=audioOnly()?'audio':'canvas';tab='assets'
  right.scrollTop=left.scrollTop=0
  zoomTimeline(20);refresh();requestWaves(P.media)
}
async function save(as=false){
  pause();clearTimeout(draftTimer)
  const file=await studio.save(cleanProject(),as)
  if(!file){if(dirty)mark();return false}
  demoMode=false;dirty=false;titleBar();$('#status').textContent='已保存';toast('工程已保存 · '+file);return true
}
async function canLeave(){
  pause()
  if(!dirty)return true
  const answer=await modal('保存工程后再离开？','<p>“'+esc(P.name)+'”有尚未保存的更改。</p>',[['cancel','取消'],['discard','不保存'],['save','保存工程']])
  if(answer==='save')return save()
  return answer==='discard'
}
async function openDemo(studioVersion=false){
  const files=await studio.demo()
  const p=blank()
  p.media=await Promise.all(files.map(f=>studio.info(f)))
  const [sun,night,sound]=p.media
  p.clips=[{...clipFor(sun),endZoom:1.14,focusX:.64},{...clipFor(night),zoom:1.12}]
  p.name='山海入夜'
  p.style={...defaults(),bg:5,padding:5,radius:32,shadow:64,fontSize:48,textY:.82}
  p.captions=[{id:uid(),start:.55,end:3.7,text:'落日越过山脊'},{id:uid(),start:4.2,end:6.8,text:'飞鸟归林'},{id:uid(),start:7.4,end:10.2,text:'夜幕落向湖面'},{id:uid(),start:10.4,end:12.85,text:'星光在水中醒来'}]
  p.music=[{id:uid(),mediaId:sound.id,start:0,in:0,out:sound.duration,volume:.6}]
  if(studioVersion){
    p.name='山海入夜 · 进阶示例'
    sun.pointer=Array.from({length:141},(_,i)=>({t:i*.05,x:.29+.45*(Math.sin(i*.051)+1)/2,y:.45+.15*Math.sin(i*.058),click:i===25||i===105}))
    p.style={...defaults(),...sceneDefaults[0].style,follow:1.18,idle:false}
    p.clips=[{...clipFor(sun),track:true}]
    p.captions=[]
    p.music[0].out=sun.duration;p.music[0].fadeOut=1
    p.markers=[1.3,3.4,5.5].map((t,i)=>({t,id:uid(),name:['跟随光标','切换标题','聚光强调'][i]}))
    p.overlays=[
      {...layerOf('pip',0,night),end:Math.min(sun.duration,night.duration),w:.2,y:.75},
      {...layerOf('html',.15),text:'<b>山海入夜</b><br/><small>LUMACUT  ·  光剪 2</small>',x:.295,y:.77,w:.35,fill:'#392866',fontSize:110,animation:'slide',end:3.9},
      {...layerOf('title',4),text:'光影之间',animation:'type',y:.74,x:.28,w:.32,end:7},
      {...layerOf('spot',4.6),end:6.6,y:.39,x:.66,opacity:.38}
    ]
  }
  await studio.reset();loadProject(p,true)
  if(studioVersion){tab='fx';prop='lens';refresh()}
  seekTo(studioVersion?1.4:1.6)
}
async function importFiles(paths){
  if(!paths?.length||working)return
  pause()
  const empty=!P.clips.length
  const replace=demoMode&&!dirty
  const list=[],errors=[]
  await progress('导入素材',async()=>{
    for(const [i,file] of paths.entries()){
      if(!file)continue
      const name=file.split(/[\\/]/).pop()
      progressAt(i/paths.length,'读取 '+name+' · 如需转码，请稍候')
      try{
        const existing=replace?null:P.media.find(m=>m.path===file)
        list.push(existing||await studio.info(file))
      }catch(e){errors.push(name+' · '+e.message.split(/Error: /).at(-1).slice(0,130))}
    }
  })
  if(list.length){
    if(replace){await studio.reset();loadProject(blank())}
    edit(()=>{
      const first=P.clips.length,firstAudio=P.music.length
      if(!P.media.length&&P.name==='未命名工程')P.name=list[0].name.replace(/\.[^.]+$/,'')
      let musicAt=audioOnly()&&list.every(m=>m.kind==='audio')?duration():0
      for(const m of list){
        if(!media(m.id))P.media.push(m)
        addMedia(m,P.clips.length,musicAt)
        if(m.kind==='audio')musicAt+=m.duration
      }
      if(P.clips[first]){sel=P.clips[first].id;at=spans()[first].start}
      if(audioOnly()){at=P.music[firstAudio].start;sel=P.music[firstAudio].id}
      tab='assets';prop=audioOnly()?'audio':'canvas'
    })
    if(empty||replace)zoomTimeline(20)
    followHead();requestWaves(list)
    toast(audioOnly()?'已导入纯音频 · 按空格播放':'已添加 '+list.length+' 个素材到时间线')
  }
  if(errors.length)await modal('部分素材无法导入','<p>'+esc(errors.join('\n'))+'</p>',[['ok','知道了']])
}
window.importPaths=paths=>importFiles(paths).catch(report)
async function newOrOpen(action){
  if(!await canLeave())return
  if(action==='new'){clearTimeout(draftTimer);await studio.reset();loadProject(blank());return}
  if(action==='demo'||action==='studioDemo')return progress('准备示例工程',()=>openDemo(action==='studioDemo'))
  const project=await progress('读取工程',()=>studio.load(false))
  if(project)loadProject(project)
}
async function exportMovie(){
  if(!duration())return toast('请先添加素材')
  pause()
  const sound=audioOnly()
  const ans=await modal(sound?'导出音频':'导出成片',`<div class="row"><span class="truncate">${esc(P.name)}</span><small>${fmt(duration())}</small></div>
  <label class="row">格式<select id="format"><option value="mp4">MP4 · H.264</option><option value="hevc">MP4 · HEVC</option><option value="m4a">M4A · 仅声音</option></select></label>
  <label class="row videoOption">分辨率<select id="resolution">${[720,1080,1440,2160].map(n=>`<option value="${n}" ${n===1080?'selected':''}>${dims(n).width} × ${dims(n).height}${n===2160?' · 4K':''}</option>`).join('')}</select></label>
  <label class="row videoOption">帧率<select id="fps"><option>24</option><option>25</option><option selected>30</option><option>50</option><option>60</option></select></label>
  <label class="row">${sound?'音质':'画质 / 音质'}<select id="quality">${sound?'':'<option value="high">高品质</option>'}<option value="medium" selected>均衡</option><option value="low">小文件</option></select></label>
  <p class="note">${sound?'将导出整条音频时间线。添加视频或图片后可以导出 MP4。':'视频会包含画面中的字幕。主轨结束后的声音和字幕将截断。'}导出时请选择新的文件名。</p>`,[['cancel','取消'],['ok','选择保存位置']],()=>{
    $('#format').onchange=()=>$$('.videoOption').forEach(o=>o.hidden=$('#format').value==='m4a')
    if(sound){$('#format').value='m4a';$('#format').disabled=true;$('#format').onchange()}
  })
  if(ans!=='ok')return
  const format=$('#format').value,video=format!=='m4a'
  const {width,height}=dims(+$('#resolution').value)
  const composite=!!(video&&advanced())
  const options={composite,format,width,height,fps:+$('#fps').value,quality:$('#quality').value,...(video&&!composite?exportArt(width,height):{})}
  const project=cleanProject()
  if(video&&!composite)project.captions=project.captions.map(c=>({...c,text:wrapText(c.text,P.style,width,height).join('\n')}))
  const result=await progress('正在导出',()=>renderEditor(project,options),true)
  if(result){
    const ans=await modal('导出完成',`<p>${esc(result.output)}</p><p class="note">${video?width+' × '+height+'  ·  '+options.fps+' FPS  ·  ':''}${fmt(result.duration)}</p>`,[['ok','完成'],['folder','打开所在文件夹']])
    if(ans==='folder')studio.show()
  }
}
async function putSubtitles(text){
  if(!text)return
  const caps=readSrt(text)
  let answer='replace'
  if(P.captions.length)answer=await modal('加入 '+caps.length+' 条字幕','<p>已存在 '+P.captions.length+' 条字幕。替换后可以撤销。</p>',[['cancel','取消'],['append','追加'],['replace','替换']])
  if(answer==='cancel')return
  edit(()=>{if(!P.captions.length&&ratio()<.8&&P.style.fontSize===52)P.style.fontSize=36;P.captions=answer==='replace'?caps:[...P.captions,...caps];tab='subs';prop='clip';sel=caps[0].id;at=caps[0].start})
  followHead();toast('已加入 '+caps.length+' 条字幕，请校对')
}
async function smart(){
  if(!smartPrompt.trim())return toast('请输入指令，或选择常用指令')
  if(window.isContentEdit?.(smartPrompt))return window.openDirector()
  const result=await progress('分析剪辑指令',()=>studio.job('assist',{project:cleanProject(),selectedId:sel,time:at,prompt:smartPrompt}),true)
  if(!result)return
  const ans=await modal('确认剪辑方案','<p>'+esc(result.summary)+'</p><p class="note">可一次撤销全部调整，原文件保持不变。</p>',[['cancel','取消'],['ok','应用修改']])
  if(ans==='ok')edit(()=>{P={...result.project,media:P.media};if(!getSelected())sel=locate()?.c.id||'';smartPrompt=''})
}
const menuRows=[['new','新建工程','Ctrl+N'],['open','打开工程','Ctrl+O'],['save','保存工程','Ctrl+S'],['saveAs','另存为','Ctrl+Shift+S'],['pick','导入素材','Ctrl+I'],['demo','基础示例 · 字幕剪辑',''],['studioDemo','进阶示例 · 运镜叠加',''],['export','导出成片','Ctrl+E'],['keys','快捷键','?']]
async function dispatch(action){
  if(working||dlg.open||document.querySelector(".rec-dialog[open]"))return
  const c=currentClip()
  try{
    switch(action){
      case 'director':return await window.openDirector()
      case 'filemenu': $('#filemenu').hidden=!$('#filemenu').hidden;break
      case 'mini':case 'max':case 'close':return studio.frame(action)
      case 'new':case 'open':case 'demo':case 'studioDemo':await newOrOpen(action);break
      case 'rename':{
        const ans=await modal('重命名工程','<input id="rename" type="text" maxlength="70" value="'+esc(P.name)+'">',undefined,()=>$('#rename').select())
        const name=$('#rename').value.trim()
        if(ans==='ok'&&name)edit(()=>P.name=name)
        break
      }
      case 'save':case 'saveAs':await save(action==='saveAs');break
      case 'record':pause();if(document.body.classList.contains('theater'))document.body.classList.remove('theater');await window.openRecorder();break
      case 'pick':pause();await importFiles(await studio.pick());break
      case 'undo':restore(undoList,redoList);break
      case 'redo':restore(redoList,undoList);break
      case 'play':play();break
      case 'prev':case 'next':{
        const points=audioOnly()?P.music.flatMap(a=>[a.start,a.start+len(a)]):spans().map(s=>s.start)
        seekTo(action==='prev'?Math.max(0,...points.filter(t=>t<at-.05)):Math.min(duration(),...points.filter(t=>t>at+.05)))
        followHead();break
      }
      case 'monitor':muted=!muted;updateMonitor();break
      case 'clean':document.body.classList.toggle('theater');resizePlayer();break
      case 'split':splitSelected();break
      case 'ripple':case 'leftTrim':case 'rightTrim':await linkedCut(action);break
      case 'marker':addMarker();break
      case 'effects':tab='fx';left.scrollTop=0;renderLeft();break
      case 'freeze':cut(at,true);break
      case 'delete':removeSelected();break
      case 'duplicate':duplicate();break
      case 'caption':addCaption();break
      case 'push':case 'pull':case 'resetZoom':if(c)edit(()=>{
        sel=c.id;prop='clip';c.zoom=action==='pull'?1.3:1;c.endZoom=action==='push'?1.3:1
        if(action==='resetZoom'){c.focusX=.5;c.focusY=.5}
      });break
      case 'snap':snap=!snap;$('[data-do=snap]').classList.toggle('on',snap);break
      case 'wave':waves=!waves;$('[data-do=wave]').classList.toggle('on',waves);drawTimeline();break
      case 'fit':zoomTimeline(20);break
      case 'smaller':case 'larger':zoomTimeline(+$('#zoom').value+(action==='smaller'?-5:5));break
      case 'addAll':if(P.media.length)edit(()=>{let n=duration();for(const m of P.media){addMedia(m,P.clips.length,n);if(m.kind==='audio')n+=m.duration}});break
      case 'resetStyle':case 'edge':case 'frameStyle':edit(()=>{
        const preset=action==='edge'?{padding:0,radius:0,shadow:0,fit:'cover',tiltX:0,tiltY:0,frame:'none',motion:0}:action==='frameStyle'?{padding:7,radius:38,shadow:65,bg:3}:{ratio:'source',fit:'contain',padding:0,radius:0,shadow:0,bg:0,tiltX:0,tiltY:0,frame:'none',motion:0}
        Object.assign(P.style,preset)
      });break
      case 'muteClip':edit(()=>c.volume=c.volume?0:1);break
      case 'removeMusic':{const id=$('#musicChoice').value;edit(()=>{P.music=P.music.filter(x=>x.id!==id);sel=locate()?.c.id||''});break}
      case 'importSrt':pause();await putSubtitles(await studio.srt());break
      case 'exportSrt':if(!P.captions.length)return toast('当前没有字幕');if(await studio.srt(asSrt(),P.name))toast('已导出 SRT 字幕');break
      case 'translate':return await translateCaptions()
      case 'asr':await putSubtitles(await progress('本地识别字幕',()=>studio.job('asr',{project:cleanProject(),language:speechLang,modelSize}),true));break
      case 'suggest':await smart();break
      case 'export':await exportMovie();break
      case 'keys':pause();await modal('快捷键',`<div class="stack">${[...menuRows.filter(([,t,k])=>k&&k!=='?').map(([,t,k])=>[t,k]),['AI 内容剪辑','Ctrl+J'],['播放 / 暂停','Space'],['前后移动一帧（30 fps）','← / →'],['分割选中轨道 / 添加字幕','S / T'],['剪辑标记 / 录制标记','M / F10'],['添加运镜关键帧','Alt + 单击'],['联动删除主轨选段','Shift+Delete'],['联动剪去片段左侧 / 右侧','Q / W'],['复制 / 粘贴片段','Ctrl+C / V'],['粘贴属性','Ctrl+Shift+V'],['复制片段 / 删除片段','Ctrl+D / Delete'],['撤销 / 重做','Ctrl+Z / Ctrl+Shift+Z'],['预览模式 / 退出','F / Esc'],['录制暂停 / 停止','F8 / F9']].map(([t,k])=>`<div class="row">${t}<kbd>${k}</kbd></div>`).join('')}</div>`,[['ok','知道了']]);break
    }
  }catch(error){report(error)}
}

$$('[data-i]').forEach(el=>el.outerHTML=icon(el.dataset.i))
$('#filemenu').innerHTML=menuRows.map(([a,t,k])=>`<button data-do="${a}">${t}<small>${k}</small></button>`).join('')
window.addEventListener('click',e=>{
  const b=e.target.closest('button')
  if(b?.id!=='files')$('#filemenu').hidden=true
  if(!b||b.disabled)return
  if(b.dataset.tab){tab=b.dataset.tab;left.scrollTop=0;renderLeft()}
  if(b.dataset.prop){prop=b.dataset.prop;right.scrollTop=0;renderRight()}
  if(b.dataset.do)dispatch(b.dataset.do)
})
window.addEventListener('keydown',e=>{
  if($('dialog[open]')||working)return
  if(['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)&&e.target.type!=='range')return
  const k=e.key.toLowerCase(),ctrl=e.ctrlKey||e.metaKey
  if(k==='escape'){$('#filemenu').hidden=true;document.body.classList.remove('theater');resizePlayer();return}
  if(ctrl&&['c','v'].includes(k)){e.preventDefault();return clipboardEdit(k,e.shiftKey)}
  if(ctrl&&k==='j'){e.preventDefault();if(!e.repeat)dispatch('director');return}
  if(ctrl&&k==='k'){e.preventDefault();tab='smart';renderLeft();$('#prompt').focus();return}
  const action=ctrl?({s:e.shiftKey?'saveAs':'save',o:'open',n:'new',z:e.shiftKey?'redo':'undo',y:'redo',i:'pick',e:'export',d:'duplicate'})[k]:
    ({' ':'play',s:'split',t:'caption',q:'leftTrim',w:'rightTrim',delete:e.shiftKey?'ripple':'delete',backspace:'delete',f:'clean',m:'marker','?':'keys'})[k]
  if(action){e.preventDefault();if(!e.repeat)dispatch(action)}
  if(['arrowleft','arrowright','home','end'].includes(k)){
    e.preventDefault();pause()
    seekTo(k==='home'?0:k==='end'?duration():at+(k==='arrowleft'?-1:1)*(e.shiftKey?1:1/30));followHead()
  }
})
window.addEventListener('dragover',e=>{
  e.preventDefault()
  if(e.dataTransfer.types.includes('Files')&&!$('dialog[open]'))$('#drop').hidden=false
})
window.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('#drop').hidden=true})
window.addEventListener('drop',e=>{
  e.preventDefault();$('#drop').hidden=true
  if(!$('dialog[open]')&&e.dataTransfer.files.length)window.importPaths([...e.dataTransfer.files].map(f=>studio.path(f)))
})
studio.onClose(async()=>{
  if(closing||working||$('dialog[open]'))return
  closing=true
  try{if(await canLeave()){clearTimeout(draftTimer);await studio.reset();await studio.frame('close')}}catch(e){report(e)}finally{closing=false}
})
const resizeObs=new ResizeObserver(()=>{if(!timelineOp){resizePlayer();drawTimeline();followHead()}})
resizeObs.observe($('#stage'));resizeObs.observe(track)
async function start(){
  tint($('#monitor'));loadProject(blank())
  if(await studio.hasDraft()){
    const ans=await modal('找到了未保存的草稿','<p>上一次编辑没有正常结束，可以继续编辑。</p>',[['no','新建工程'],['yes','恢复草稿']])
    if(ans==='yes'){loadProject(await progress('正在恢复',()=>studio.load(true)),false,true)}
    else if(ans==='no')await studio.reset()
  }else if(!localStorage.getItem('welcome')){
    await progress('准备示例工程',()=>openDemo(false))
    tab='smart';renderLeft()
    localStorage.setItem('welcome','1')
  }
  window.editorReady=true
}
start().catch(e=>{report(e);window.editorReady=true})
