'use strict';
const {_electron}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const root=path.join(__dirname,'..');
const dir=path.join(root,'qa','ai');
fs.mkdirSync(dir,{recursive:true});
(async()=>{
 const app=await _electron.launch({executablePath:require('electron'),args:['.','--mute-audio'],cwd:root,env:{...process.env,LUMACUT_QA:'ai'}});
 const p=await app.firstWindow();
 p.setDefaultTimeout(20000);
 const errors=[];
 p.on('pageerror',e=>{console.error(e);errors.push(e.message)});
 p.on('console',m=>{if(m.type()==='warning'||m.type()==='error')console.log(m.text().slice(0,200))});
 const click=s=>p.locator(s).first().click();
 const wait=fn=>p.waitForFunction(fn);
 const shot=name=>p.screenshot({path:path.join(dir,name+'.png')});
 try {
   await p.waitForTimeout(700);
   if(await p.locator('#modal[open] [data-answer=no]').count())await click('[data-answer=no]');
   await wait(()=>window.editorReady);
   await p.evaluate(()=>openDemo());
   await click('[data-tab=smart]');
   await p.fill('#prompt','做成竖版，加手机框，让镜头慢慢拉近');
   await click('[data-ai=plan]');
   await wait(()=>dlg.open&&!!document.querySelector('#modal .ai-copy'));
   console.log('preview',await p.locator('.ai-copy').innerText());
   assert.equal(await p.evaluate(()=>P.style.ratio),'source');
   await shot('plan');
   await click('[data-answer=ok]');
   await wait(()=>P.style.ratio==='9:16'&&P.style.frame==='phone'&&P.clips[0].endZoom===1.18);
   assert.equal(await p.evaluate(()=>P.style.padding),8);
   await click('[data-do=undo]');
   assert.equal(await p.evaluate(()=>P.style.ratio),'source');
   await p.fill('#prompt','让讲话更清楚，有人说话时把背景音乐放低，再加标题“欢迎光临”');
   await click('[data-ai=plan]');
   await wait(()=>dlg.open&&!!document.querySelector('#modal .ai-copy'));
   console.log('preview',await p.locator('.ai-copy').innerText());
   await click('[data-answer=ok]');
   await wait(()=>P.style.duck&&P.overlays.some(c=>c.text==='欢迎光临'));
   assert.equal(await p.evaluate(()=>P.clips[0].volume),1);
   await click('[data-do=undo]');
   for(const type of ['tts','sfx']){
     await click('[data-ai='+type+']');
     await wait(()=>dlg.open&&!!document.querySelector('#ai-listen'));
     if(type==='tts')await p.fill('#ai-text','你好，欢迎体验光剪的本地语音合成。');
     else await p.selectOption('#ai-effect','success');
     await click('#ai-listen');
     await wait(()=>document.querySelector('#ai-player').duration>0&&!document.querySelector('[data-answer=insert]').disabled);
     await shot(type);
     console.log(type,await p.evaluate(()=>document.querySelector('#ai-player').duration));
     await click('[data-answer=insert]');
     await wait(()=>P.music.length===2);
     const data=await p.evaluate(()=>({voice:P.music.at(-1).voice,path:P.media.at(-1).path,start:P.music.at(-1).start,at}));
     assert.equal(data.voice,type==='tts');
     assert.equal(data.start,data.at);
     assert.ok(data.path.startsWith(dir)&&fs.statSync(data.path).size>1000);
     await click('[data-do=undo]');
     await wait(()=>P.music.length===1);
   }
   assert.deepEqual(errors,[]);
   console.log('AI UI PASS');
 } catch(e){
   await shot('failure');
   console.log(await p.evaluate(()=>({toast:document.querySelector('#toast').textContent,modal:dlg.innerText,tab})));
   throw e;
 } finally {await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
