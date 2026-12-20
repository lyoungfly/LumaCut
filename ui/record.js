(() => {
  'use strict';
  let active = false;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const elapsed = seconds => [seconds / 3600, seconds / 60 % 60, seconds % 60]
    .map(n => String(Math.floor(n)).padStart(2, '0')).join(':');
  const reason = error => (error?.message || String(error))
    .replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

  window.openRecorder = async () => {
    if (active) return;
    const api = window.studio.rec;
    const icon = window.icon;
    const dialog = document.createElement('dialog');
    dialog.className = 'rec-dialog';
    dialog.setAttribute('aria-labelledby', 'rec-title');
    dialog.innerHTML = `
      <header class="rec-header">
        <div class="rec-heading">${icon('ScreenShare', 19)} <strong id="rec-title">录制屏幕</strong></div>
        <button type="button" class="rec-close" aria-label="关闭">${icon('X', 17)}</button>
      </header>
      <section class="rec-picker">
        <div class="rec-toolbar">
          <div class="rec-tabs">
            <button data-source="screen" aria-pressed="true">${icon('Monitor')}屏幕</button>
            <button data-source="window">${icon('AppWindow')}窗口</button>
            <button data-source="region">${icon('Scan')}区域</button>
            <button data-source="camera">${icon('Video')}摄像头</button>
          </div>
          <button class="rec-refresh" title="刷新可用画面">${icon('RefreshCw',14)}刷新</button>
        </div>
        <div class="rec-sources" aria-live="polite"></div>
        <div class="rec-options">
          <label>${icon('Volume2',16)} 系统声音 <input type="checkbox" class="rec-system"></label>
          <label>${icon('Mic',16)} 麦克风 <input type="checkbox" class="rec-mic"></label>
          <label>${icon('PictureInPicture2',16)} 画中画 <input type="checkbox" class="rec-camera"></label>
        </div>
        <div class="rec-devices" hidden>
          <label hidden>麦克风 <select class="rec-audio-id"><option value="">系统默认</option></select></label>
          <label hidden>摄像头 <select class="rec-video-id"><option value="">系统默认</option></select></label>
        </div>
        <p class="rec-audio-note">系统声音会录入整台电脑的音频，包含其他窗口。</p>
        <div class="rec-aux">
          <label><input class="rec-pointer" type="checkbox">记录鼠标轨迹</label>
          <label hidden><input class="rec-clicks" type="checkbox">记录左键点击</label>
          <label><input class="rec-notes" type="checkbox">悬浮提词器</label>
          <label>倒计时<select class="rec-delay"><option value="0">立即</option><option value="3" selected>3 秒</option><option value="5">5 秒</option></select></label>
        </div>
        <div class="rec-prompt" hidden>
          <textarea class="rec-text" maxlength="50000" placeholder="输入提词稿或备忘录，仅在本次录制时显示" rows="3"></textarea>
          <div><label>滚动速度 <input type="range" class="rec-speed" min="0" max="120" value="28"><output>28 px/s</output></label>
          <span>设为 0 可静态显示。已申请防录制，建议先试录。</span></div>
        </div>
        <p class="rec-error" role="alert" hidden></p>
        <footer class="rec-footer">
          <div>开始后自动最小化<br><kbd>F8</kbd> 暂停 / 继续　<kbd>F9</kbd> 停止并导入　<kbd>F10</kbd> 标记</div>
          <button class="rec-start" disabled><i></i> 开始录制</button>
        </footer>
      </section>
      <section class="rec-status" hidden>
        <div class="rec-label" aria-live="polite"></div>
        <div class="rec-time"></div>
        <p class="rec-hint"></p>
        <div class="rec-actions">
          <button class="rec-mark"></button>
          <button class="rec-pause"></button>
          <button class="rec-stop"></button>
        </div>
      </section>`;
    document.body.appendChild(dialog);
    dialog.showModal();
    active = true;
    const $ = selector => dialog.querySelector('.rec-' + selector);
    const tabs = [...dialog.querySelectorAll('[data-source]')];
    const owned = [];
    const markers = [];
    let stage = 'pick', type = 'screen', selection, query = 0, deviceQuery = 0;
    let soundContext, recorders = [], clock, start, duration = 0, keys;
    let writes = Promise.resolve(), failure = '', begun = false;
    let region, cropTimer, cropVideo, hooks = [];
    const unsubscribe = api.onCommand(command => {
      if (command === 'stop') stop();
      if (command === 'pause') pause();
      if (command === 'mark') mark();
    });

    function release() {
      clearInterval(clock);
      clearInterval(cropTimer);
      if (cropVideo) {
        cropVideo.srcObject = null;
        cropVideo = null;
      }
      for (const stream of owned.splice(0)) stream.getTracks().forEach(track => track.stop());
      if (soundContext) {
        soundContext.close().catch(() => {});
        soundContext = null;
      }
    }

    function close() {
      stage = 'closed';
      release();
      unsubscribe();
      api.clear().catch(() => {});
      dialog.close();
      dialog.remove();
      active = false;
    }

    function showError(message) {
      $('error').textContent = message;
      $('error').hidden = !message;
    }

    function pointerAllowed() { return type==='screen' || type==='region'; }

    async function devices() {
      const seq = ++deviceQuery;
      const only = type==='camera';
      const mic = $('mic').checked;
      const camera = only || $('camera').checked;
      $('system').parentNode.hidden = $('camera').parentNode.hidden = only;
      $('pointer').parentNode.hidden = !pointerAllowed();
      $('clicks').parentNode.hidden = !pointerAllowed() || !$('pointer').checked;
      $('devices').hidden = !mic && !camera;
      $('audio-id').parentNode.hidden = !mic;
      $('video-id').parentNode.hidden = !camera;
      $('audio-note').textContent = only ? '单独录制摄像头，可同时收录所选麦克风。' :
        ($('system').checked ? '系统声音包含其他窗口。' : '') +
        (camera ? '摄像头将另存视频，自动添加到画中画轨道。' : '音频设备按需开启。');
      if (!mic && !camera) return;
      let items;
      try { items = await navigator.mediaDevices.enumerateDevices(); }
      catch { return; }
      if (seq!==deviceQuery) return;
      for (const [name,kind,label] of [['audio-id','audioinput','麦克风'],['video-id','videoinput','摄像头']]) {
        const menu = $(name);
        const saved = menu.value;
        menu.replaceChildren(new Option('系统默认',''));
        for(const d of items) {
          if (d.kind===kind && d.deviceId && d.deviceId!=='default' && d.deviceId!=='communications') {
            menu.add(new Option(d.label || label+' '+menu.length,d.deviceId));
          }
        }
        menu.value = [...menu.options].some(o=>o.value===saved)?saved:'';
      }
    }

    function drawRegion(items,list) {
      list.classList.add('rec-region');
      list.innerHTML = '<div><select aria-label="选择显示器"></select><span></span></div><div class="rec-map"><img alt="屏幕预览"><i hidden></i></div>';
      const menu = list.querySelector('select');
      const map = $('map'), image = map.querySelector('img'), overlay = map.querySelector('i');
      const hint = list.querySelector('span');
      for (const item of items) menu.add(new Option(item.label,item.id));
      menu.onchange = () => {
        selection = menu.value;
        region = null;
        $('start').disabled = true;
        const item=items.find(item=>item.id===selection);
        overlay.hidden = true;
        map.hidden = !item?.image;
        hint.textContent = item?.image ? '在预览中拖动框选录制区域' : '无法读取当前显示器预览，请刷新。';
        if (item?.image) image.src = item.image;
      };
      menu.onchange();
      let startXY;
      const pos = e => {
        const r = image.getBoundingClientRect();
        const clamp = n=>Math.max(0,Math.min(1,n));
        return {x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)};
      };
      map.onpointerdown = e => {
        if (e.button!==0 || !image.naturalWidth) return;
        e.preventDefault();
        map.setPointerCapture(e.pointerId);
        startXY = pos(e);
        $('start').disabled = true;
        overlay.hidden = true;
      };
      map.onpointermove = e => {
        if (!startXY) return;
        const p = pos(e);
        const x=Math.min(startXY.x,p.x), y=Math.min(startXY.y,p.y);
        const w=Math.abs(startXY.x-p.x), h=Math.abs(startXY.y-p.y);
        region={x,y,w,h};
        overlay.style.cssText = 'left:'+x*100+'%;top:'+y*100+'%;width:'+w*100+'%;height:'+h*100+'%';
        overlay.hidden = false;
        hint.textContent = '宽 '+Math.round(w*100)+'% · 高 '+Math.round(h*100)+'%　拖动可重新框选';
      };
      map.onpointerup = e => {
        if(!startXY)return;
        map.onpointermove(e);
        startXY = null;
        $('start').disabled = region.w<.02 || region.h<.02;
        if ($('start').disabled) hint.textContent = '所选区域太小，请重新框选。';
      };
      map.onpointercancel = () => {startXY=null;};
    }

    async function load(kind) {
      type = kind;
      const seq = ++query;
      const list = $('sources');
      selection = null;
      region = null;
      $('start').disabled = true;
      tabs.forEach(tab => tab.setAttribute('aria-pressed', tab.dataset.source === kind));
      list.className = 'rec-sources';
      list.textContent = '正在读取可用画面…';
      showError('');
      devices();
      if(kind==='camera'){
        api.clear().catch(()=>{});
        list.classList.add('rec-camera-only');
        list.innerHTML = icon('Video',33)+'<span>仅录制摄像头</span><small>点击开始录制时才会请求使用摄像头。</small>';
        selection = 'camera';
        $('start').disabled = false;
        return;
      }
      try {
        const items = await api.list(type);
        if (seq !== query || stage !== 'pick') return;
        if (kind==='region') { drawRegion(items,list); return; }
        list.textContent = items.length ? '' : '没有找到可用画面，请恢复要录制的窗口后刷新。';
        items.forEach((item, i) => {
          const card = document.createElement('button');
          card.className = 'rec-card';
          card.title = item.label;
          card.innerHTML = '<span class="rec-thumb"></span><span class="rec-name"></span>';
          card.lastChild.textContent = item.label;
          if (item.image) {
            const image = document.createElement('img');
            image.src = item.image;
            image.alt = '';
            card.firstChild.appendChild(image);
          } else card.firstChild.textContent = '暂无预览';
          card.onclick = () => {
            list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
            card.setAttribute('aria-pressed', 'true');
            $('start').disabled = false;
            selection = item.id;
          };
          list.appendChild(card);
          if (!i && kind === 'screen') card.click();
        });
      } catch (error) {
        if (seq === query && stage === 'pick') {
          list.textContent = '';
          showError(reason(error));
        }
      }
    }
    function status(label,time,hint,canPause,stopLabel) {
      $('picker').hidden = true;
      $('close').hidden = true;
      $('status').hidden = false;
      $('label').textContent = label;
      $('time').textContent = time;
      $('hint').textContent = hint;
      $('pause').hidden = !canPause;
      $('mark').hidden = !canPause;
      $('mark').disabled = stage==='paused';
      $('mark').innerHTML = icon('Flag',14)+'标记 '+markers.length;
      $('stop').hidden = !stopLabel;
      $('stop').innerHTML = stopLabel ? icon('Square',13)+stopLabel : '';
      $('stop').disabled = false;
    }

    function seconds() {
      return (duration + (stage==='recording'?performance.now()-start:0))/1000;
    }
    function tick() {
      $('time').textContent = elapsed(seconds());
    }
    function mark() {
      if (stage!=='recording') return;
      const t = +seconds().toFixed(3);
      if (t-(markers.at(-1)??-1)<.15) return;
      markers.push(t);
      $('mark').innerHTML = icon('Flag',14)+'标记 '+markers.length;
    }
    function updateControls() {
      const paused = stage==='paused';
      dialog.dataset.paused = paused;
      const hint = (keys.pause ? 'F8 暂停 / 继续　' : '') +
        (keys.mark ? 'F10 标记　' : '') +
        (keys.stop ? 'F9 停止并导入' : 'F9 已被占用，请使用下方按钮停止');
      status(paused?'录制已暂停':'正在录制','',hint,true,'停止并导入');
      $('pause').innerHTML = paused ? icon('Play')+'继续' : icon('Pause')+'暂停';
      tick();
    }

    function pause() {
      if (stage==='recording' && recorders.every(r=>r.state==='recording')) {
        recorders.forEach(r=>r.pause());
        duration+=performance.now()-start;
        stage='paused';
        api.running(false).catch(()=>{});
      } else if (stage==='paused' && recorders.every(r=>r.state==='paused')) {
        recorders.forEach(r=>r.resume());
        start=performance.now();
        stage='recording';
        api.running(true).catch(()=>{});
      } else return;
      updateControls();
    }

    function stop() {
      if (stage==='countdown' || stage==='request') {
        stage='cancelled';
        $('stop').disabled=true;
        $('label').textContent='正在取消';
        release();
      } else if (stage==='recording' || stage==='paused') {
        stage='stopping';
        api.running(false).catch(()=>{});
        status('正在保存到「视频 / LumaCut」','···','写入时间索引后自动导入',false);
        for (const r of recorders) if(r.state!=='inactive') r.stop();
        release();
        completed();
      }
    }

    async function completed() {
      let saved;
      try {
        await Promise.all(hooks);
        await writes;
        saved=await api.finish();
      } catch (error) {
        failure=reason(error);
      } finally { close(); }
      if (!saved?.path) {
        window.toast(failure || '未录到有效内容，请延长录制时间。');
        return;
      }
      try {
        if (markers.length) saved.markers=markers;
        if (typeof window.importRecording==='function') await window.importRecording(saved);
        else await window.importPaths([saved.path]);
        if (failure) window.toast('录制提前结束，已导入可用内容。'+failure);
        else if(saved.warning) window.toast(saved.warning);
      } catch { window.toast('导入失败，录屏已保存在 '+saved.path); }
    }

    function checkOpen() {
      if(stage==='cancelled') throw Error('已取消');
    }

    async function crop(display) {
      cropVideo=document.createElement('video');
      cropVideo.muted=true;
      cropVideo.srcObject=display;
      await cropVideo.play();
      checkOpen();
      const W=cropVideo.videoWidth,H=cropVideo.videoHeight;
      // Round inward, so no pixels outside the selected region reach disk.
      const x=Math.ceil(region.x*W), y=Math.ceil(region.y*H);
      const w=2*Math.floor(((region.x+region.w)*W-x)/2);
      const h=2*Math.floor(((region.y+region.h)*H-y)/2);
      if(w<16 || h<16) throw Error('录制区域太小，请扩大框选范围。');
      region={x:x/W,y:y/H,w:w/W,h:h/H};
      const canvas=document.createElement('canvas');
      canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext('2d',{alpha:false});
      const stream=canvas.captureStream(30);
      owned.push(stream);
      function draw(){
        if (!cropVideo) return;
        if (cropVideo.videoWidth!==W || cropVideo.videoHeight!==H) {
          failure='屏幕分辨率已改变。';stop();return;
        }
        ctx.drawImage(cropVideo,x,y,w,h,0,0,w,h);
      }
      draw();
      cropTimer=setInterval(draw,1000/30);
      return stream.getVideoTracks()[0];
    }

    async function prepareStream() {
      const only=type==='camera';
      const system=!only && $('system').checked;
      let display,camera,primary;
      const tracks=[];
      if(!only) {
        await api.choose(selection,system);
        checkOpen();
        display=await navigator.mediaDevices.getDisplayMedia({
          video:{frameRate:{ideal:30,max:30}},audio:system
        });
        owned.push(display);
        checkOpen();
        const [video]=display.getVideoTracks();
        if(!video) throw Error('窗口已关闭，请重新选择画面。');
        video.onended=stop;
        tracks.push(...display.getAudioTracks().filter(track=>track.readyState==='live'));
        if(system && !tracks.length) throw Error('当前系统声音不可用，请检查播放设备或关闭系统声音。');
        primary=type==='region'?await crop(display):video;
        checkOpen();
      }
      const preferred=id=>$(id).value?{deviceId:{exact:$(id).value}}:{};
      if(only || $('camera').checked) {
        try {
          camera=await navigator.mediaDevices.getUserMedia({audio:false,video:{
            width:{ideal:only?1920:1280},height:{ideal:only?1080:720},frameRate:{ideal:30},
            ...preferred('video-id')
          }});
        } catch {
          throw Error('无法使用摄像头，请确认设备可用并检查 Windows 摄像头权限。');
        }
        owned.push(camera);
        checkOpen();
        const [video]=camera.getVideoTracks();
        if(!video) throw Error('摄像头没有返回画面。');
        video.onended=stop;
        if(only) primary=video;
      }
      if($('mic').checked) {
        let mic;
        try {
          mic=await navigator.mediaDevices.getUserMedia({video:false,
            audio:{echoCancellation:true,noiseSuppression:true,...preferred('audio-id')}});
        } catch {
          throw Error('无法使用麦克风，请检查 Windows 麦克风权限或关闭麦克风选项。');
        }
        owned.push(mic);
        checkOpen();
        tracks.push(...mic.getAudioTracks());
      }
      const streams=[new MediaStream([primary])];
      if(camera && !only) streams.push(new MediaStream(camera.getVideoTracks()));
      if(!tracks.length) return streams;
      soundContext=new AudioContext({sampleRate:48000});
      await soundContext.resume();
      checkOpen();
      const mix=soundContext.createMediaStreamDestination();
      for(const track of tracks) soundContext.createMediaStreamSource(new MediaStream([track])).connect(mix);
      owned.push(mix.stream);
      streams[0].addTrack(mix.stream.getAudioTracks()[0]);
      return streams;
    }

    function makeRecorder(stream,index) {
      const { width=1920,height=1080 }=stream.getVideoTracks()[0].getSettings();
      const mimeType=stream.getAudioTracks().length?'video/webm;codecs=vp8,opus':'video/webm;codecs=vp8';
      const recorder=new MediaRecorder(stream,{
        mimeType,videoBitsPerSecond:Math.min(32000000,Math.max(5000000,width*height*5))
      });
      recorder.ondataavailable=event=>{
        if(!event.data.size)return;
        writes=writes.then(async()=>{
          await api.chunk(new Uint8Array(await event.data.arrayBuffer()),index===1);
        }).catch(error=>{failure=reason(error);stop();});
      };
      hooks.push(new Promise(resolve=>{
        recorder.onstop=()=>{resolve();stop();};
      }));
      recorder.onerror=()=>{failure='编码器中断，请检查剩余资源。';stop();};
      return recorder;
    }

    async function record() {
      if(stage!=='pick' || !selection || $('start').disabled) return;
      if($('notes').checked && !$('text').value.trim()) {
        showError('请输入提词稿或关闭悬浮提词器。');return;
      }
      stage='request';
      status('正在准备录制','···','请确认所选设备可用',false,'取消');
      try {
        const streams=await prepareStream();
        checkOpen();
        hooks=[];
        recorders=streams.map(makeRecorder);
        stage='countdown';
        const pointer=pointerAllowed() && $('pointer').checked;
        keys=await api.begin({
          pointer,rect:region,clicks:pointer && $('clicks').checked,camera:recorders.length>1,
          text:$('notes').checked?$('text').value:'',speed:Number($('speed').value)
        });
        begun=true;
        checkOpen();
        for(let count=Number($('delay').value);count>0;count--){
          status('即将开始录制',count,keys.stop?'按 F9 停止录制并导入':'F9 不可用，窗口将保留在前台',false,'取消');
          await wait(1000);
          checkOpen();
        }
        if(keys.stop) {
          await api.minimize();
          await wait(300);
          checkOpen();
        }
        if(streams.some(stream=>stream.getVideoTracks()[0].readyState!=='live')) throw Error('画面来源已断开，请重新选择。');
        start=performance.now();
        stage='recording';
        try {
          recorders.forEach(r=>r.start(1000));
        } catch(error) {
          const started=recorders.filter(r=>r.state==='recording').length;
          hooks.splice(started);
          failure=reason(error);
          stop();
          return;
        }
        api.running(true).catch(error=>{failure=reason(error);stop();});
        updateControls();
        clock=setInterval(tick,250);
      } catch(error) {
        release();
        if(begun) await api.finish().catch(()=>{});
        if(stage==='cancelled') return close();
        begun=false;
        stage='pick';
        $('picker').hidden=false;
        $('close').hidden=false;
        $('status').hidden=true;
        await load(type);
        showError(['NotAllowedError','NotReadableError'].includes(error.name)?
          '无法录制，请检查系统权限、录制窗口和音频设备。':reason(error));
      }
    }

    tabs.forEach(tab=>tab.onclick=()=>load(tab.dataset.source));
    ['mic','camera','system','pointer'].forEach(name=>$(name).onchange=devices);
    $('notes').onchange=()=>{$('prompt').hidden=!$('notes').checked;};
    $('speed').oninput=()=>{
      $('speed').style.setProperty('--fill',(Number($('speed').value)/120*100)+'%');
      dialog.querySelector('output').textContent=Number($('speed').value)?$('speed').value+' px/s':'静态';
    };
    $('speed').oninput();
    $('refresh').onclick=()=>load(type);
    $('close').onclick=close;
    $('start').onclick=record;
    $('pause').onclick=pause;
    $('mark').onclick=mark;
    $('stop').onclick=stop;
    dialog.oncancel=event=>{
      event.preventDefault();
      if(stage==='pick') close();
      else if(stage==='request' || stage==='countdown') stop();
    };
    dialog.onkeydown=event=>event.stopPropagation();
    await load(type);
  };
})();
