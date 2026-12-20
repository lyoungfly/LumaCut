'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const child=require('node:child_process');
const {PassThrough}=require('node:stream');
const {EventEmitter}=require('node:events');
const path=require('node:path');
const {translateSrt}=require('../src/translate.cjs');
const ffmpeg=path.resolve(__dirname,'../bin/ffmpeg.exe');
const lines=[
  '大家好，欢迎来到今天的视频剪辑教程。',
  '接下来我们一起学习如何制作字幕。',
  '如果你希望在讲话时自动降低背景音乐的音量，可以在声音设置中打开人声优先功能。',
  '点击右上角的导出按钮，就可以把剪好的视频保存到电脑里了。',
  '今天我们去看海，等到夜幕降临，再一起看天上的星星。'
];
const build=words=>words.map((s,i)=>[i+7,'01:02:'+String(i*2).padStart(2,'0')+',015 --> 01:02:'+String(i*2+1).padStart(2,'0')+',875',s].join('\n')).join('\n\n')+'\n';
test('Offline Qwen preserves Chinese, exact IDs and timestamps and translates long and short lines',async()=>{
  const srt=build(lines);
  const result=await translateSrt({srt:'\ufeff'+srt.replaceAll('\n','\r\n'),ffmpeg});
  const cues=result.trim().split('\n\n');
  assert.equal(cues.length,5);
  const expected=[/video editing tutorial/i,/subtitle/i,/music/i,/export/i,/stars/i];
  for (const [i,cue] of cues.entries()){
    assert.ok(cue.startsWith(srt.trim().split('\n\n')[i]+'\n'));
    const parts=cue.split('\n');
    assert.equal(parts.length,4);
    assert.match(parts[3],expected[i]);
  }
});
function stub(t,rows){
  let i=0;
  t.mock.method(child,'spawn',(exe,args)=>{
    assert.ok(args.includes('--offline'));
    const proc=new EventEmitter();
    proc.stdout=new PassThrough();
    proc.kill=()=>proc.emit('close',null);
    setImmediate(()=>{proc.stdout.end(rows[i++]);proc.emit('close',0)});
    return proc;
  });
}
test('Multiple batches reset model numbering but keep the original Chinese cue IDs in sequence',async t=>{
  stub(t,[Array.from({length:10},(_,i)=>(i+1)+'. Hello.').join('\n'),'1. The end.']);
  const progress=[];
  const text=await translateSrt({srt:build([...lines,...lines,'结束。']),ffmpeg,onProgress:f=>progress.push(f)});
  assert.equal(text.trim().split('\n\n').length,11);
  assert.match(text,/17\n01:02:20,015 --> 01:02:21,875\n结束。\nThe end\./);
  assert.deepEqual(progress,[0,10/11,1]);
});
test('Missing, reordered or non-English lines and malformed SRT cannot produce a partial result',async t=>{
  stub(t,['1. Hello','2. Second\n1. First','1. Hello\n2. 你好']);
  const srt=build(lines.slice(0,2));
  for (let i=0;i<3;i++)await assert.rejects(translateSrt({srt,ffmpeg}),/错位|错行/);
  await assert.rejects(translateSrt({srt:'1\n00:00:01,900 --> 00:00:01,100\n你好',ffmpeg}),/无效/);
});
test('An in-flight local inference is terminated on cancellation',async()=>{
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),150);
  try{await assert.rejects(translateSrt({srt:build(lines),ffmpeg,signal:controller.signal}),{name:'AbortError'})}
  finally{clearTimeout(timer)}
});
