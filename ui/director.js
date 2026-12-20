'use strict'
;(()=>{
  const box=document.createElement('dialog')
  box.id='director'
  document.body.append(box)
  const find=s=>box.querySelector(s), all=s=>Array.from(box.querySelectorAll(s))
  const ratioNames={'keep':'保留当前画幅','9:16':'竖屏 9:16','16:9':'横屏 16:9','1:1':'方形 1:1','4:3':'横屏 4:3'}
  const modes={auto:'自动 · 优先字幕与人声',speech:'只分析字幕与人声',visual:'看画面 · 按镜头挑选',both:'结合台词与画面'}
  const providers={local:'本机 Qwen · 离线',codex:'Codex CLI · 需联网确认'}
  const choices=(opts,v)=>Object.entries(opts).map(([k,text])=>`<option value="${k}" ${v===k?'selected':''}>${text}</option>`).join('')
  const button=(op,label,i,cls='soft')=>`<button type="button" data-dir="${op}" class="${cls}">${icon(i,16)}${label}</button>`
  const tiny=(op,label,i,id)=>`<button title="${label}" aria-label="${label}" data-dir="${op}" data-id="${id}" class="mini">${icon(i,15)}</button>`
  const format=t=>t<60?t.toFixed(2):fmt(t)
  let base,view,opts,analysis,advice,ranges,variant=null,session,rafId,serial=0,pending=false,notice='',phase='input'
  const num=n=>Math.round(n*1000)/1000
  const length=()=>ranges.reduce((n,r)=>n+r.end-r.start,0)
  window.isContentEdit=text=>/只保留|只留下|精选|挑出|挑选|选片|剪成.{0,12}(秒|分钟)|口误|去重|删.{0,6}重复|精彩片段|混剪|精华|高光|浓缩|根据.{0,8}(画面|字幕)|空镜/.test(text)
  function infer(){
    const p=opts.prompt.normalize('NFKC')
    const digits='零一二三四五六七八九'
    const val=t=>t==='两'?2:digits.indexOf(t)
    const n=p.match(/(?:剪成|控制在|只要|最多|约|成片|做成|压缩到|时长|剪到|浓缩到|保留|^|[，, ]|一个|一条|一段)\s*([0-9]+(?:\.[0-9]+)?|[一二两三四五六七八九十]+)\s*(秒|分钟)/)?.slice(1)
    if(n){
      const [a,b]=n[0].split('十')
      const count=+n[0]||(b===undefined?val(a):(a?val(a):1)*10+(b?val(b):0))
      if(count>0)opts.target=count*(n[1]==='分钟'?60:1)
    }
    if(/重点.{0,5}(最前|开头|放前|开场)/.test(p))opts.byRank=true
    if(/竖版|竖屏|9:16/.test(p))opts.ratio='9:16'
    if(/横版|横屏|16:9/.test(p))opts.ratio='16:9'
    if(/方形|1:1/.test(p))opts.ratio='1:1'
    if(/裁切填满|铺满|全屏裁切/.test(p))opts.cover=true
    if(/不开场标题|不要标题|不加标题|去掉标题|不用标题/.test(p))opts.addTitle=false
    else if(/标题|片头文字|片头题字/.test(p))opts.addTitle=true
    if(/推进|推近|拉近/.test(p)&&!/不要.*(?:推|拉)/.test(p))opts.push=true
    if(/压低|人声优先|避让/.test(p))opts.duck=true
    if(/删掉字幕|不要字幕|不加字幕|去掉字幕/.test(p))opts.hideSubs=true
    else if(/加字幕|保留字幕|配字幕|带字幕/.test(p))opts.hideSubs=false
  }
  function shell(body,footer,stage){
    box.innerHTML=`<div class="dir-bar"><div class="dir-name">${icon('Sparkles',20)} AI 剪辑</div>
      <span class="dir-sep"></span><span class="dir-project truncate">${esc(base.project.name)}</span>
      <span class="spacer"></span><small>${stage}</small>${tiny('exit','关闭','X',0)}</div>
      <div class="dir-main">${body}</div>
      <div class="dir-bottom"><span class="dir-alert" role="status">${esc(notice)}</span><span class="spacer"></span>${footer}</div>`
  }
  function error(e){
    const msg=String(e?.message||e).replace(/^Error invoking remote method .*?: (?:Error: )?/,'')
    notice=msg==='This operation was aborted'?'已取消，原工程未改动':msg
    if(find('.dir-alert'))find('.dir-alert').textContent=notice
  }
  function input(){
    phase='input';box.className='dir-input'
    const p=base.project,first=base.still
    const shots=p.clips.slice(0,7).map(c=>p.media.find(m=>m.id===c.mediaId)).flatMap(m=>m.strip?.length?m.strip:[m.thumb]).filter(Boolean)
    const examples=['精简口播，去掉口误和重复，保留完整要点','选出最有表现力的画面，剪成 6 秒竖屏','只保留夜晚和月亮的画面，加一个标题']
    shell(`<div class="dir-a">
      <div class="dir-section">${icon('Clapperboard')} 当前时间线 <span class="spacer"></span><small>${fmt(base.end)}</small></div>
      <div class="dir-still"><img src="${first}" alt="当前画面"><span>${icon('Film',14)} ${p.clips.length} 段主轨素材</span></div>
      <div class="dir-strip">${Array.from({length:7},(_,i)=>`<img src="${shots[Math.floor((i+.5)*shots.length/7)]||first}">`).join('')}</div>
      <div class="dir-section dir-label">${icon('Lightbulb')} 试试这些要求</div>
      <div class="dir-prompts">${examples.map((s,i)=>`<button data-dir="example" data-id="${i}"><span>${s}</span>${icon('ArrowUpRight',14)}</button>`).join('')}</div>
      </div><div class="dir-b">
      <h2>你想剪出什么样的片子？</h2>
      <textarea id="dirPrompt" maxlength="500" rows="4" placeholder="比如，只保留讲字幕制作的部分，去掉口误，剪成 30 秒竖屏，加标题“字幕入门”">${esc(opts.prompt)}</textarea>
      <div class="dir-pair"><label>内容来源<select id="dirMode">${choices(modes,opts.mode)}</select></label><label>选片模型<select id="dirProvider">${choices(providers,opts.provider)}</select></label></div>
      <div class="dir-pair"><label>目标时长（秒）<input id="dirSeconds" type="number" step=".25" min=".25" max="86400" placeholder="AI 决定" value="${opts.target||''}"></label>
      <label>画面比例<select id="dirRatio">${choices(ratioNames,opts.ratio)}</select></label></div>
      <div class="dir-checks">${checks([['addTitle','生成片头标题'],['byRank','重点放在开头'],['push','缓慢推进'],['duck','人声优先']])}</div>
      <div class="dir-tip">${icon('ShieldCheck',17)}<span id="dirInfo"></span></div>
      </div>`, button('exit','取消','X','')+button('run',analysis?'重新选片':'分析并选片','Sparkles','primary'), '01　描述要求　 /　 02　审核与预览')
    const field=find('#dirPrompt')
    field.oninput=()=>{opts.prompt=field.value}
    const sync=()=>{
      find('#dirRatio').value=opts.ratio;find('#dirSeconds').value=opts.target||''
      all('[data-option]').forEach(x=>x.checked=opts[x.dataset.option])
    }
    field.onchange=()=>{infer();sync()}
    for(const [id,key] of [['dirMode','mode'],['dirProvider','provider'],['dirRatio','ratio'],['dirSeconds','target']]){
      find('#'+id).onchange=e=>{opts[key]=key==='target'?(+e.target.value||null):e.target.value;explain()}
    }
    function explain(){
      find('#dirInfo').textContent=(opts.provider==='local'?'本机处理，不上传素材。':'画面与语音在本机分析，发送文字给 Codex 前会单独确认。')+
        (opts.mode==='visual'?'按镜头抽取代表帧，最多 16 组。':opts.mode==='auto'?'自动判断按画面或台词选段。':'优先按完整句子剪辑，时长可能略有出入。')+' 审核后才会改动工程。'
    }
    explain()
    all('[data-dir=example]').forEach(el=>el.onclick=()=>{
      const i=+el.dataset.id;opts.prompt=field.value=examples[i]
      opts.target=null;opts.ratio='keep';opts.addTitle=false
      opts.mode=find('#dirMode').value=i===0?'speech':'visual'
      infer();sync();explain();field.focus()
    })
    field.focus()
  }
  const checks=items=>items.map(([k,label])=>`<label><input type="checkbox" data-option="${k}" ${opts[k]?'checked':''}>${label}</label>`).join('')
  const bare=c=>({id:c.id,start:c.start,end:c.end,text:c.text,visual:c.visual,energy:c.energy})
  const truncate=s=>s.length>320?s.slice(0,320)+'…':s
  async function execute(){
    notice='';find('.dir-alert').textContent=''
    if(!opts.prompt.trim())opts.prompt='保留核心内容，选择最有代表性的片段，去掉口误和重复。'
    find('#dirPrompt').value=opts.prompt
    if(opts.target!=null&&(opts.target<.25||opts.target>86400))throw Error('时长请输入 0.25 到 86400 秒，也可以留空')
    const mode=opts.mode==='auto'&&/(画面|镜头|风景|场景|夜景|空镜|夜晚|日出|日落)/.test(opts.prompt)&&!/口播|讲解|台词|说话|讲述/.test(opts.prompt)?'visual':opts.mode
    if(!analysis||analysis.mode!==mode){
      analysis=await progress('分析当前工程',()=>studio.job('scan',{project:base.clean,mode}),true)
    }
    const data={project:base.clean,provider:opts.provider,prompt:opts.prompt,target:opts.target,spoken:analysis.spoken,
      candidates:analysis.candidates.map(bare),byRank:opts.byRank}
    if(opts.provider==='codex'){
      const payload=await studio.job('plan-input',data)
      const answer=await modal('允许 Codex 本次联网选片？',
        `<p>将通过本机 Codex CLI 发送下方指令、片段编号、时间、字幕和画面描述，附带固定选片要求。使用当前登录账户，可能产生费用。光剪不附加原片、图片、文件名或路径。</p>
        <pre class="dir-send">${esc(JSON.stringify(payload,null,2))}</pre><p class="note">请检查敏感内容。取消后可以改用本机 Qwen。</p>`,[['cancel','不发送'],['send','发送本次内容']])
      if(answer!=='send')return
      data.confirmed=true
    }
    advice=await progress(opts.provider==='codex'?'Codex 正在选片':'本机 AI 正在选片',()=>studio.job('plan',data),true)
    ranges=structuredClone(advice.selected)
    const quote=opts.prompt.match(/(?:标题|片头文字|题字)[为叫写是用：: ]*[“「《"](.{1,40}?)[”」》"]/)?.[1]
    opts.title=quote||advice.title
    opts.subs=!opts.hideSubs
    notice='';review()
    await rebuild(0)
  }


  function review(){
    phase='review';box.className='dir-review'
    shell(`<div class="dir-a">
      <div class="dir-section">${icon('PlaySquare')} 成片预览 <span class="spacer"></span><small id="dirTime"></small></div>
      <div class="dir-player"><canvas id="dirCanvas" width="768" height="432"></canvas><span id="dirEmpty">请在右侧选择片段</span></div>
      <div class="dir-transport">${button('play','','Play','')}<input id="dirSeek" type="range" min="0" step="any" value="0"><small id="dirNow"></small></div>
      <div class="dir-pair"><label>画面比例<select id="editRatio">${choices(ratioNames,opts.ratio)}</select></label>
        <label>开场标题<input id="dirTitle" type="text" placeholder="不添加标题" maxlength="40" value="${esc(opts.addTitle?opts.title:'')}"></label></div>
      <div class="dir-checks">${checks([['cover','裁切填满'],['push','缓慢推进'],['duck','人声优先'],...(analysis.captions.length||base.project.captions.length?[['subs','保留字幕']]:[])])}</div>
      <p class="dir-summary">${esc(advice.summary||opts.prompt)}</p>
      <p class="dir-note">${esc(analysis.message)}${analysis.spoken?'按完整语句选段，目标时长仅供参考。':'画面描述取自代表帧，可能遗漏短暂动作。'} 应用前请核对选段。</p>
      </div><div class="dir-b">
      <div class="dir-section">${icon('ListVideo')} <span id="dirCount"></span><span class="spacer"></span>
      ${button('all','全选','ListChecks','link')}${button('reset','恢复推荐','RotateCcw','link')}</div>
      <div class="dir-note">${esc(analysis.source)} · ${opts.provider==='local'?'本机 Qwen':'Codex'}　/　时间码对应原时间线</div>
      <div id="dirRows"></div></div>`,
      button('back','修改要求','ArrowLeft','')+button('exit','放弃','X','soft')+button('apply','应用剪辑','Check','primary'),'02　审核与预览')
    view=find('#dirCanvas')
    drawRows()
    find('#dirSeek').oninput=e=>{if(variant)seekTo(+e.target.value)}
    find('#editRatio').onchange=e=>{opts.ratio=e.target.value;rebuild().catch(error)}
    find('#dirTitle').oninput=e=>{opts.title=e.target.value;opts.addTitle=!!opts.title.trim();rebuild().catch(error)}
    const frame=()=>{
      if(phase!=='review')return
      if(variant){
        const g=view.getContext('2d'),factor=Math.min(view.width/screenEl.width,view.height/screenEl.height)
        const w=screenEl.width*factor,h=screenEl.height*factor
        g.clearRect(0,0,view.width,view.height);g.drawImage(screenEl,(view.width-w)/2,(view.height-h)/2,w,h)
        const seek=find('#dirSeek');seek.max=duration();seek.value=at;tint(seek)
        const b=find('[data-dir=play]')
        if(b.dataset.playing!==String(playing)){b.dataset.playing=String(playing);b.innerHTML=icon(playing?'Pause':'Play',18)}
        find('#dirNow').textContent=fmt(at)+' / '+fmt(duration())
        let t=0
        for(const r of ranges){
          const el=find('[data-row="'+r.id+'"]')
          el?.classList.toggle('current',at>=t&&at<t+r.end-r.start)
          t+=r.end-r.start
        }
      }
      rafId=requestAnimationFrame(frame)
    }
    frame()
  }
  function drawRows(){
    const holder=find('#dirRows'),scroll=holder.scrollTop
    const selected=new Set(ranges.map(r=>r.id))
    const remaining=analysis.candidates.filter(c=>!selected.has(c.id))
    const row=(r,i,chosen)=>{
      const c=analysis.candidates[r.id-1]
      const text=c.text||c.visual||'镜头 '+c.id
      return `<div class="dir-item ${chosen?'chosen':''}" data-row="${r.id}">
        ${tiny('toggle',chosen?'移出成片':'加入成片',chosen?'CheckSquare':'PlusSquare',r.id)}
        <button class="dir-thumb" data-dir="${chosen?'jump':'inspect'}" data-id="${r.id}" title="${chosen?'播放这个片段':'查看代表帧'}"><img src="${c.thumb}"><small>${format(r.end-r.start)}s</small></button>
        <div class="dir-txt"><div class="dir-stamp">${chosen?'#'+(i+1)+'　':''}${fmt(r.start)} – ${fmt(r.end)}</div>
        <p title="${esc(c.text+' '+c.visual)}">${esc(truncate(text))}</p>${c.text&&c.visual?' <small>'+esc(c.visual)+'</small>':''}</div>
        <div class="dir-changes">${chosen?tiny('up','上移','ChevronUp',r.id)+tiny('down','下移','ChevronDown',r.id):''}
        ${tiny('trim',chosen?'调整入点和出点':'查看原片段','SlidersHorizontal',r.id)}</div></div>`
    }
    holder.innerHTML=ranges.map((r,i)=>row(r,i,true)).join('')+(remaining.length?`<div class="dir-removed">未选入 · ${remaining.length}</div>`+remaining.map((r,i)=>row(r,i,false)).join(''):'')
    holder.scrollTop=scroll
    find('#dirCount').textContent='已选 '+ranges.length+' / '+analysis.candidates.length+' 段'
    find('#dirTime').textContent=fmt(base.end)+'  →  '+fmt(length())
  }
  function setVariant(project,t=0){
    pause()
    P={...project,media:base.project.media};at=clamp(t,0,duration());sel=P.clips[0]?.id||''
    releaseMedia();resizePlayer();updatePosition(true)
  }
  async function rebuild(t=at){
    pause()
    const id=++serial
    variant=null
    find('#dirEmpty').hidden=!!ranges.length
    view.hidden=!ranges.length
    find('[data-dir=apply]').disabled=true
    find('[data-dir=play]').disabled=true
    if(!ranges.length){find('#dirNow').textContent='';return}
    const project=await studio.job('compose',{project:base.clean,ranges,settings:{ratio:opts.ratio,cover:opts.cover,push:opts.push,duck:opts.duck,
      title:opts.addTitle?opts.title:'',hideSubs:!opts.subs,subs:opts.subs},captions:analysis.captions})
    if(id!==serial||phase!=='review')return
    variant=project
    setVariant(project,t>=length()-.015?0:t)
    find('[data-dir=apply]').disabled=false;find('[data-dir=play]').disabled=false
    find('.dir-alert').textContent=''
  }
  function revert(){
    ++serial;cancelAnimationFrame(rafId)
    pause();variant=null
    P=base.project;at=base.at;sel=base.sel;prop=base.prop;tab=base.tab
    releaseMedia();refresh();track.scrollLeft=base.scroll
  }
  function finish(apply){
    const result=variant
    if(apply&&!result)return
    phase='closed'
    revert()
    box.close();box.innerHTML=''
    if(apply){
      edit(()=>{
        P={...result,media:P.media}
        at=0;sel=P.clips[0].id;tab=P.captions.length?'subs':'assets';prop='clip'
        smartPrompt=''
      })
      zoomTimeline(20)
      toast('已应用 AI 剪辑 · '+fmt(duration())+' · Ctrl+Z 撤销')
    }else if(base.dirty)mark()
    base=analysis=advice=variant=view=null;ranges=[]
  }
  async function trim(id){
    pause()
    const origin=analysis.candidates[id-1],r=ranges.find(x=>x.id===id)
    const target=r||origin
    const ans=await modal('片段 '+id+' · 原时间线',`<img class="dir-detail" src="${origin.thumb}"><p>${esc([origin.visual,origin.text].filter(Boolean).join('\n'))}</p>
      <div class="dir-pair"><label>入点（秒）<input type="number" step=".01" id="dirIn" value="${num(target.start)}"></label>
      <label>出点（秒）<input type="number" step=".01" id="dirOut" value="${num(target.end)}"></label></div>
      <small>可在 ${fmt(origin.start)} 至 ${fmt(origin.end)} 之间调整</small>`,[['cancel','取消'],['ok',r?'确认修剪':'加入成片']])
    if(ans!=='ok')return
    const start=+$('#dirIn').value,end=+$('#dirOut').value
    if(start<origin.start-.001||end>origin.end+.001||end-start<.04)throw Error('请在本段内选择至少 0.04 秒')
    const item={id,start:Math.max(origin.start,start),end:Math.min(origin.end,end)}
    if(r)Object.assign(r,item);else ranges.push(item)
    drawRows();await rebuild(0)
  }
  async function doAction(op,id){
    if(op==='exit')return finish(false)
    if(op==='run')return execute()
    if(op==='apply')return finish(true)
    if(op==='back'){phase='input';revert();notice='';return input()}
    if(op==='play'){if(variant)play();return}
    if(op==='trim'||op==='inspect')return trim(id)
    const i=ranges.findIndex(r=>r.id===id),c=analysis?.candidates[id-1]
    if(op==='jump'){
      if(i>=0&&variant){pause();seekTo(ranges.slice(0,i).reduce((n,r)=>n+r.end-r.start,0));play()}
      return
    }
    if(op==='toggle'){if(i===-1)ranges.push({id,start:c.start,end:c.end});else ranges.splice(i,1)}
    else if(op==='up'||op==='down'){
      const j=i+(op==='up'?-1:1)
      if(j<0||j>=ranges.length)return
      ;[ranges[i],ranges[j]]=[ranges[j],ranges[i]]
    }else if(op==='reset')ranges=structuredClone(advice.selected)
    else if(op==='all')ranges=analysis.candidates.map(({id,start,end})=>({id,start,end}))
    else return
    drawRows();await rebuild(0)
  }
  box.onclick=async e=>{
    const b=e.target.closest('[data-dir]')
    if(!b||pending||working||b.disabled||b.dataset.dir==='example')return
    pending=true
    try{await doAction(b.dataset.dir,+b.dataset.id)}catch(e){error(e)}finally{pending=false}
  }
  box.onchange=e=>{
    const key=e.target.dataset.option
    if(key){opts[key]=e.target.checked;if(phase==='review')rebuild().catch(error)}
  }
  box.oncancel=e=>{e.preventDefault();if(!pending&&!working)finish(false)}
  box.onkeydown=e=>{
    if(phase==='review'&&e.key===' '&&!['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)){
      e.preventDefault();if(variant&&!e.repeat)play()
    }
    if(phase==='input'&&e.ctrlKey&&e.key==='Enter'){e.preventDefault();find('[data-dir=run]').click()}
  }
  window.openDirector=()=>{
    if(!P.clips.length)return toast('请先将视频或图片放入主轨')
    if(box.open||working||dlg.open)return
    pause()
    const still=screenEl.toDataURL('image/jpeg',.92)
    base={project:P,clean:cleanProject(),at,sel,tab,prop,scroll:track.scrollLeft,dirty,end:duration(),still}
    clearTimeout(draftTimer)
    if(dirty)studio.draft(base.clean).catch(report)
    analysis=advice=variant=null;notice='';ranges=[];pending=false
    opts={prompt:tab==='smart'?smartPrompt:'',ratio:'keep',mode:'auto',target:null,provider:'local',cover:P.style.fit==='cover',subs:true,hideSubs:false,addTitle:false,byRank:false,push:false,duck:false}
    infer();input();box.showModal()
  }
})()
