'use strict'
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const {_electron}=require('playwright-core')
const root=path.resolve(__dirname,'..'),profile=fs.mkdtempSync(path.join(root,'qa','audioOnly-'))
const exe=process.argv.includes('--packaged')?path.join(root,'dist','LumaCut-AI','LumaCut.exe'):null
const src=process.env.LUMA_AUDIO_FILE||path.join(profile,'只有声音.mp4')
const output=path.join(profile,'试听.m4a'),project=path.join(profile,'试听.lumacut')
const run=(tool,args)=>execFileSync(path.join(root,'bin',tool+'.exe'),['-v','error',...args],{windowsHide:true})
if(!process.env.LUMA_AUDIO_FILE)run('ffmpeg',['-f','lavfi','-i','sine=520:d=10','-c:a','aac',src])
const info=f=>JSON.parse(run('ffprobe',['-show_entries','format=duration:stream=codec_type,codec_name','-of','json',f]))
;(async()=>{
  const expected=info(src)
  assert.deepEqual(expected.streams.map(s=>s.codec_type),['audio'])
  const seconds=Number(expected.format.duration)
  const app=await _electron.launch({executablePath:exe||require('electron'),cwd:root,
    args:[...(exe?[]:['.']),'--mute-audio','--user-data-dir='+profile],
    env:{...process.env,LUMACUT_QA:'1'},timeout:20000})
  try{
    const w=await app.firstWindow(),errors=[]
    w.on('pageerror',e=>{errors.push(e.message); console.error(e.message)})
    w.on('console',m=>{if(['warning','error'].includes(m.type()))console.log(m.text().slice(0,180))})
    const identity=await app.evaluate(({app,dialog,BrowserWindow},{project,output})=>{
      const win=BrowserWindow.getAllWindows()[0]
      win.unmaximize();win.setBounds({x:-2700,y:30,width:1460,height:900})
      dialog.showSaveDialog=async(_,opts)=>({canceled:false,filePath:opts.defaultPath.endsWith('.lumacut')?project:output})
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[project]})
      return [app.isPackaged,app.getPath('userData')]
    },{project,output})
    assert.deepEqual(identity,[!!exe,profile])
    await w.waitForFunction(()=>window.editorReady)
    const demo=await w.evaluate(()=>P.media.find(m=>m.kind==='video').path)
    await w.evaluate(f=>window.importPaths([f]),src)
    const state=await w.evaluate(()=>({kind:P.media[0]?.kind,seconds:duration(),total:$('#total').textContent,
      visible:!!$('#audioPreview').offsetWidth,empty:!$('#empty').hidden,volume:elements.get(P.music[0]?.id)?.volume}))
    console.log('Imported',state)
    assert.equal(state.kind,'audio')
    assert.ok(Math.abs(state.seconds-seconds)<.05&&state.visible&&!state.empty&&state.volume>0)
    await w.waitForFunction(()=>elements.get(P.music[0].id)?.readyState>=2,null,{timeout:7000})
    // Inspect the decoded signal upstream of the muted test window output.
    await w.evaluate(async()=>{
      const audio=elements.get(P.music[0].id)
      const ac=new AudioContext(),meter=ac.createAnalyser()
      const source=ac.createMediaElementSource(audio)
      source.connect(meter);meter.connect(ac.destination)
      window.testSignal={ac,source,meter}
      await ac.resume()
    })
    await w.click('#play')
    await w.waitForFunction(()=>playing&&at>.6&&elements.get(P.music[0].id).currentTime>.45,null,{timeout:6000})
    await w.waitForFunction(()=>P.media[0].peaks?.length,null,{timeout:12000})
    await w.click('#play')
    const wave=w.locator('#audioWave')
    await wave.click()
    const t=await w.evaluate(()=>at)
    assert.ok(Math.abs(t-seconds*.5)<seconds*.003)
    await w.keyboard.press('Space')
    const signal=await w.evaluate(async()=>{
      const {meter}=window.testSignal,samples=new Float32Array(meter.fftSize)
      let peak=0
      for(let i=0;i<20;i++){
        await new Promise(resolve=>setTimeout(resolve,55))
        meter.getFloatTimeDomainData(samples)
        for(const v of samples)peak=Math.max(peak,Math.abs(v))
      }
      const el=elements.get(P.music[0].id)
      return {playing,at,mediaTime:el.currentTime,muted:el.muted,peak,error:el.error?.message}
    })
    console.log('Signal',signal)
    assert.ok(signal.peak>.0001&&signal.playing&&!signal.muted&&signal.mediaTime>t+.4&&Math.abs(signal.at-signal.mediaTime)<.3)
    await w.keyboard.press('Space')
    assert.equal(await w.evaluate(()=>playing),false)
    await w.screenshot({path:path.join(profile,'audio.png')})
    await w.click('[data-do=split]')
    assert.equal(await w.evaluate(()=>P.music.length),2)
    await w.click('[data-do=prev]')
    assert.equal(await w.evaluate(()=>at),0)
    await w.click('[data-do=next]')
    assert.equal(await w.evaluate(()=>at===P.music[1].start),true)
    await w.evaluate(()=>save(true))
    assert.ok(fs.existsSync(project))
    await w.evaluate(()=>newOrOpen('open'))
    await w.waitForFunction(()=>P.music.length===2&&!!$('#audioPreview').offsetWidth)
    await w.evaluate(()=>seekTo(duration()-.25))
    await w.click('#play')
    await w.waitForFunction(()=>!playing&&at===duration(),null,{timeout:5000})
    await w.click('#play')
    await w.waitForFunction(()=>playing&&at<2&&elements.get(P.music[0].id).currentTime>.1)
    await w.click('#play')
    // Export a short excerpt from the middle, leaving the saved project unchanged.
    await w.evaluate(()=>{
      const a=P.music[1]
      edit(()=>{a.start=.25;a.out=a.in+1.5;P.music=[a];at=0;sel=a.id})
    })
    await w.click('header [data-do=export]')
    assert.equal(await w.inputValue('#format'),'m4a')
    assert.ok(await w.isDisabled('#format'))
    await w.click('#modal [data-answer=ok]')
    await w.waitForFunction(()=>$('#modal[open] h2')?.textContent==='导出完成',null,{timeout:15000})
    await w.click('#modal [data-answer=ok]')
    const out=info(output)
    console.log('Export',out)
    assert.deepEqual(out.streams.map(s=>s.codec_type),['audio'])
    assert.ok(Math.abs(+out.format.duration-1.75)<.03)
    const pcm=run('ffmpeg',['-i',output,'-ac','1','-ar','8000','-f','s16le','-'])
    assert.ok(pcm.subarray(0,2400).every(b=>b===0)&&pcm.subarray(6000).some(b=>b!==0))
    await w.evaluate(f=>window.importPaths([f]),demo)
    await w.waitForFunction(()=>P.clips.length===1&&!!$('#surface').offsetWidth&&$('#audioPreview').hidden)
    await w.click('#play')
    await w.waitForFunction(()=>playing&&elements.get(P.clips[0].mediaId)?.currentTime>.2&&elements.get(P.music[0].id)?.currentTime>P.music[0].in+.1,null,{timeout:6000})
    assert.equal(await w.evaluate(()=>duration()===len(P.clips[0])),true)
    assert.deepEqual(errors,[])
    console.log('AUDIO ONLY PASS',exe?'packaged':'dev',profile)
  }finally{
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(win=>win.destroy())).catch(()=>{})
    await app.close().catch(()=>{})
  }
})().catch(e=>{console.error(e);process.exitCode=1})
