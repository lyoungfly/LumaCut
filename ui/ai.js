'use strict';
(()=>{
  const ai=studio.ai;
  let config='',queued=0,provider='local',voice='',rate=0,gain=85,script='',effect='pop';
  const effects={pop:'气泡弹出',click:'轻触',whoosh:'转场掠过',bell:'清脆铃声',success:'完成提示',impact:'重低音'};
  const providers={local:'本机 Qwen 2.5 · 1.5B',codex:'Codex CLI · 联网',claude:'Claude Code · 联网'};
  const options=(dict,key)=>Object.entries(dict).map(([k,v])=>`<option value="${esc(k)}" ${key===k?'selected':''}>${esc(v)}</option>`).join('');
  const btn=(action,name,ico)=>`<button data-ai="${action}">${icon(ico,15)}${name}</button>`;
  window.aiPanel=()=>`<section class="ai-block">
    <h3>${icon("BrainCircuit",15)} 语言模型</h3>
    <p class="note">在上方输入框描述想法，例如“做成竖版，加手机框，让镜头慢慢拉近”。</p>
    <select id="ai-provider" aria-label="选择剪辑助手">${options(providers,provider)}</select>
    <button class="soft full" data-ai="plan">${icon("Sparkles",15)} 让模型拟定方案</button>
    <p id="ai-notice" class="note">${notice()}</p>
    <h3>${icon("AudioLines",15)} 本机声音</h3>
    <div class="ai-choices">${btn("tts","文字配音","Mic2")}${btn("sfx","合成音效","Music2")}</div>
    <div class="ai-choices">${btn("bridge",config?"MCP 已开启":"MCP 连接","Cable")}<button data-ai="queue">待审 <b id="ai-count">${queued}</b></button></div>
  </section>`;
  function notice(){return provider==='local'?'离线识别剪辑意图，预览后再决定是否应用。':'开启前将单独确认，指令可能发送到对应服务。'}
  function updateProvider(){
    $('#ai-provider').value=provider;
    $('#ai-notice').textContent=notice();
  }
  async function wait(title,fn){
    return progress(title,async()=>{
      const actions=document.createElement('div');
      actions.className='actions';
      actions.innerHTML='<button class="soft">取消任务</button>';
      dlg.append(actions);
      actions.firstChild.onclick=()=>{ai.cancel();actions.firstChild.disabled=true};
      $('#progressText').textContent='请稍候，完成后将显示结果。';
      $('#modal .meter').classList.add('ai-indeterminate');
      return fn();
    });
  }
  async function plan(){
    const prompt=$('#prompt').value.trim();
    if(!prompt)return toast('请在上方输入剪辑要求');
    if(!P.clips.length)return toast('请先添加主轨素材');
    if(provider==='local'&&window.isContentEdit?.(prompt))return window.openDirector();
    pause();
    let confirmed=false;
    if(provider!=='local'){
      const title=provider==='codex'?'Codex':'Claude';
      const message='<p>将调用本机 '+title+' CLI。下方原文和剪辑动作词表可能发送至对应服务，使用当前登录账户，可能产生费用。不会附上工程、素材文件或原有字幕。</p><p class="ai-copy">'+esc(prompt)+'</p>';
      const ans=await modal('允许本次联网分析？',message,[['cancel','取消'],['send','发送本次指令']]);
      if(ans!=='send')return;
      confirmed=true;
    }
    const result=await wait(provider==='local'?'本地模型分析中':'等待外部助手',()=>ai.plan({prompt,provider,confirmed}));
    const data=result.commands?await progress('核对时间线',()=>studio.job('assist',{
      project:cleanProject(),selectedId:sel,time:at,prompt:result.commands
    }),true):{project:structuredClone(cleanProject()),summary:''};
    const project=data.project;
    if(result.style.padding)result.style.padding=Math.max(result.style.padding,project.style.padding||0);
    Object.assign(project.style,result.style);
    const notes=[data.summary,...result.notes].filter(Boolean);
    if(result.title){
      const end=project.clips.reduce((n,c)=>n+len(c),0);
      const start=at<end-.15?at:0;
      const title={id:uid(),type:'title',text:result.title.text,x:.5,y:.5,w:.55,start,end:Math.min(start+3,end),color:'#ffffff',
        fontSize:68,animation:result.title.animation,opacity:1};
      (project.overlays??=[]).push(title);
      notes.push(fmt(title.start)+' → '+fmt(title.end));
    }
    const ans=await modal('确认模型方案','<p class="ai-copy">'+esc(notes.join('\n'))+'</p>'+
      '<p class="note">模型可能误解或遗漏要求。只会应用以上调整，可用 Ctrl+Z 一次撤销。</p>',
      [['cancel','取消'],['ok','应用修改']]);
    if(ans==='ok')edit(()=>{
      P={...project,media:P.media};
      if(!getSelected())sel=locate()?.c.id||'';
      smartPrompt='';
    });
  }
  function level(){
    return '<label class="ai-slider">音量<input type="range" id="ai-gain" min="1" max="100" value="'+gain+'"><output>'+gain+'%</output></label>';
  }
  async function audio(tts){
    pause();
    let choices={};
    if(tts){
      const voices=await wait('读取 Windows 语音',()=>ai.voices());
      if(!voices.length)throw Error('没有可用的本地语音，请先安装 Windows 语音包。');
      choices=Object.fromEntries(voices.map(v=>[v.name,v.name.replace(/^Microsoft /,'')+' · '+v.locale]));
      if(!choices[voice])voice=(voices.find(v=>/^zh/i.test(v.locale))||voices[0]).name;
    }
    let preview,link;
    const html=tts?`<textarea id="ai-text" rows="4" maxlength="600" placeholder="输入配音文案，最多 600 字">${esc(script)}</textarea>
      <label class="row">语音<select id="ai-voice">${options(choices,voice)}</select></label>
      <label class="ai-slider">语速<input type="range" min="-10" max="10" value="${rate}" id="ai-rate"><output>${rate}</output></label>`:
      `<label class="row">音效<select id="ai-effect">${options(effects,effect)}</select></label>`;
    try{
      const ans=await modal(tts?'本地文字配音':'本地合成音效',html+level()+
        '<div class="ai-audition"><button class="soft" id="ai-listen">生成试听</button><audio id="ai-player" controls></audio></div>'+
        '<div id="ai-audio-error" role="alert" hidden></div>'+
        '<p class="note">生成后可试听。添加时将 WAV 保存到「视频 / LumaCut / 声音」，从当前播放头开始播放。</p>',
        [['cancel','取消'],['insert','添加到时间线']],()=>{
          const add=$('[data-answer=insert]'),listen=$('#ai-listen'),player=$('#ai-player');
          let revision=0;
          add.disabled=true;
          dlg.onkeydown=null;
          const error=$('#ai-audio-error');
          const message=text=>{error.hidden=false;error.textContent=text;};
          const tintRanges=()=>{for(const el of $$('#modal input[type=range]'))tint(el);};
          tintRanges();
          const update=()=>{
            tintRanges();error.hidden=true;
            if(tts){voice=$('#ai-voice').value;rate=+$('#ai-rate').value;script=$('#ai-text').value;$('#ai-rate').nextElementSibling.textContent=rate;}
            else effect=$('#ai-effect').value;
            gain=+$('#ai-gain').value;$('#ai-gain').nextElementSibling.textContent=gain+'%';
            revision++;add.disabled=true;player.pause();player.removeAttribute('src');player.load();
          };
          for(const el of $$('#modal input,#modal textarea,#modal select'))el.oninput=update;
          listen.onclick=async()=>{
            update();
            if(tts&&!script.trim())return message('请输入配音文案');
            listen.disabled=true;listen.textContent='合成中…';
            const current=revision;
            try{
              preview=await ai.preview({type:tts?'tts':'sfx',rate,voice,text:script,volume:gain/100,effect});
              if(current!==revision||!dlg.open||!player.isConnected)return;
              if(link)URL.revokeObjectURL(link);
              link=URL.createObjectURL(new Blob([preview.data],{type:'audio/wav'}));
              player.src=link;add.disabled=false;await player.play();
            }catch(error){message(error.message.split('Error: ').at(-1));}
            finally{listen.disabled=false;listen.textContent='重新合成';}
          };
        });
      $('#ai-player')?.pause();
      if(ans==='insert'&&preview){
        const file=await ai.keep(preview.key);
        await window.addGeneratedAudio(file,1);
      }else if($('#ai-listen')?.disabled)await ai.cancel();
    }finally{if(link)URL.revokeObjectURL(link);}
  }
  async function bridge(){
    const ans=await modal('MCP · 本机协作',config?
      '<p>只在本次应用会话接收剪辑建议。将以下配置填入你信任的本机 MCP 客户端。密钥仅供本机使用，请勿分享。</p>'+
      '<textarea rows="10" readonly id="ai-config">'+esc(config)+'</textarea>':
      '<p>启用后，指定的本机 MCP 客户端可将中文剪辑建议放入待审列表。客户端不能读取工程和素材，也不能直接修改时间线。</p><p class="note">需要 Node.js。关闭连接或退出应用后配置失效。</p>',
      config?[['off','断开连接'],['copy','复制配置'],['cancel','完成']]:[['cancel','取消'],['on','开启本次连接']]);
    if(ans==='copy'){await navigator.clipboard.writeText(config);toast('配置已复制');}
    if(ans==='on'||ans==='off'){
      config=await ai.bridge(ans==='on');
      renderLeft();
      if(config)await bridge();
    }
  }
  async function queue(){
    const list=await ai.queue();
    if(!list.length)return toast('没有待审建议');
    const item=list[0];
    const ans=await modal('本机 MCP 待审 · 1 / '+list.length,'<p class="ai-copy">'+esc(item.prompt)+'</p><p class="note">导入后点「让模型拟定方案」，再确认是否应用。</p>',
      [['cancel','稍后'],['drop','忽略'],['use','填入输入框']]);
    if(ans==='use'||ans==='drop'){
      queued=(await ai.queue(item.id)).length;
      if(ans==='use'){smartPrompt=item.prompt;provider='local';}
      renderLeft();
      if(ans==='use')$('#prompt').focus();
    }
  }
  ai?.onQueued(n=>{
    queued=n;
    const counter=$('#ai-count');if(counter)counter.textContent=n;
    toast('收到本机剪辑建议 · 在「智剪」查看待审列表');
  });
  document.addEventListener('change',e=>{
    if(e.target.id==='ai-provider'){provider=e.target.value;updateProvider();}
  });
  document.addEventListener('click',e=>{
    const action=e.target.closest('[data-ai]')?.dataset.ai;
    if(!action||working||dlg.open)return;
    const run={plan,tts:()=>audio(true),sfx:()=>audio(false),bridge,queue}[action];
    if(run)run().catch(report);
  });
})();
