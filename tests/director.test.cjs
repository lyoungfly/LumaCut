'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {execFileSync}=require('node:child_process')
const {requestData,acceptPicks,plan,fitPicks,compose}=require('../src/director.cjs')
const {analyze,sampleAt,timeMap,speechGroups,scenes,group,total}=require('../src/director-scan.cjs')
const root=path.resolve(__dirname,'..'),ffmpeg=path.join(root,'bin','ffmpeg.exe')
const p={media:[{id:'v',kind:'video',path:path.join(root,'demo','暮色山谷.mp4'),duration:7,hasAudio:false}],
 clips:[{id:'clip',mediaId:'v',in:0,out:7,zoom:1,endZoom:1,speed:1,volume:1,focusX:.5,focusY:.5}],style:{ratio:'source',fontSize:52},music:[],overlays:[],markers:[],
 captions:[{id:'a',start:.12,end:2.3,text:'第一段是开场'},{id:'b',start:2.41,end:5.4,text:'这一段是正片'}]}
const rows=p.captions.map((c,i)=>({...c,id:i+1,visual:'描述',thumb:'secret data',path:'sensitive',mediaId:'xyz'}))
test('Codex receives an allowlisted text view and requires per-request confirmation',async()=>{
 const req={prompt:'只要正片部分',project:p,candidates:rows,target:3,provider:'codex'}
 const payload=requestData(req)
 assert.deepEqual(Object.keys(payload),['prompt','target','candidates'])
 assert.deepEqual(Object.keys(payload.candidates[0]),['id','start','end','text','visual','energy'])
 assert.doesNotMatch(JSON.stringify(payload),/secret|sensitive|xyz|\.mp4/)
 await assert.rejects(plan(req),/授权/)
 assert.throws(()=>acceptPicks({picks:[0,10]},2),/编号/)
 assert.throws(()=>acceptPicks({picks:['delete']},2),/编号/)
 assert.deepEqual(acceptPicks({picks:[2,2,1]},2).picks,[2,1])
})
test('Correct timeline-time thumbnails with speed and freeze; ordered cues bounded and grouped',()=>{
 const q=structuredClone(p);q.clips[0].speed=2
 q.clips.push({...q.clips[0],in:5,freeze:2})
 const seq=timeMap(q)
 assert.equal(sampleAt(seq,1).time,2)
 assert.equal(sampleAt(seq,3.5).time,5)
 const r=speechGroups([...q.captions].reverse(),7)
 assert.ok(r[0].end<=r[1].start)
 assert.deepEqual(group(r,1).map(x=>x.text),['第一段是开场 这一段是正片'])
})
test('Visual duration is exact. Voice keeps complete sentences, order is optional',()=>{
 const r=fitPicks(rows,[2,1],1.4,false)
 assert.ok(Math.abs(r[0].end-r[0].start-1.4)<1e-6)
 assert.equal(fitPicks(rows,[2,1],1,true)[0].start,rows[1].start)
 assert.deepEqual(fitPicks(rows,[2,1],null,false,true).map(r=>r.id),[2,1])
 assert.deepEqual(fitPicks(rows,[2,1],null,false).map(r=>r.id),[1,2])
})
test('Accepted plan cuts the project and adjusts the frame, without touching the input; adjacent edits merge',()=>{
 const before=structuredClone(p)
 const q=compose({project:p,ranges:[{start:2.4,end:4},{start:4,end:5.7}],settings:{ratio:'9:16',cover:true,title:'测试标题',duck:true,push:true}})
 assert.equal(q.clips.length,1);assert.ok(Math.abs(total(q)-3.3)<1e-6)
 assert.equal(q.overlays[0].text,'测试标题');assert.equal(q.style.fit,'cover');assert.equal(q.style.duck,true)
 assert.equal(q.clips[0].endZoom,1.1);assert.equal(q.captions.length,1)
 assert.deepEqual(p,before)
 assert.throws(()=>compose({project:p,ranges:[{start:0,end:2},{start:2,end:1}]}),/有效/)
})
test('Real caption analysis reuses existing timestamps and creates JPEG thumbnails offline',async()=>{
 const result=await analyze({project:p,root,ffmpeg,mode:'auto'})
 assert.equal(result.source,'已有字幕')
 assert.equal(result.candidates.length,2)
 assert.match(result.candidates[0].thumb,/^data:image\/jpeg;base64,/)
 await assert.rejects(analyze({project:p,root,ffmpeg,mode:'auto',signal:AbortSignal.abort()}),/已取消/)
})
test('Scene change in a single real video produces separate candidates at native and double speed',async()=>{
 const dir=fs.mkdtempSync(path.join(root,'qa','shot-test-')),file=path.join(dir,'双色.mp4')
 try{
   execFileSync(ffmpeg,['-v','error','-nostdin','-f','lavfi','-i','color=white:d=3:s=320x180:r=24','-f','lavfi','-i','color=black:d=3:s=320x180:r=24',
   '-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0','-pix_fmt','yuv420p',file],{windowsHide:true})
   for(const speed of [1,2]){
    const q=structuredClone(p);q.media[0].path=file;q.media[0].duration=q.clips[0].out=6;q.clips[0].speed=speed
    const r=await scenes(timeMap(q),{ffmpeg,onProgress:()=>{}})
    assert.equal(r.length,2)
    assert.equal(r[0].end,3/speed)
   }
 }finally{if(fs.existsSync(file))fs.unlinkSync(file);fs.rmdirSync(dir)}
})

