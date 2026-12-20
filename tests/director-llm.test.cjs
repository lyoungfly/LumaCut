'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const path=require('node:path');
const {recommend}=require('../src/director-llm.cjs');
const root=path.resolve(__dirname,'..');

function rows(data,speech=false) {
  return data.map((s,i)=>({id:i+1,start:4*i,end:4*i+4,
    text:speech?s:'',visual:speech?'':s,energy:.3}));
}
const scenery=rows([
  '白天，草原上有一群骏马，阳光明媚',
  '夜空中可见一轮满月，月光照在湖面上',
  '白天的城市路口，来往车辆',
  '黑夜的群山上方有明月和星空',
  '清晨日出，明亮橙色的太阳挂在树梢',
  '酣睡的小猫突然醒了，镜头特写',
  '月色下的海边，星星闪烁，远处渔船穿过'
]);
const speech=rows([
  '大家好，这期给大家讲解视频剪辑技巧，喜欢记得关注。',
  '想加字幕首先要导入视频并选择音频识别语言。',
  '然后用智能识别把口播转成字幕，时间轴会自动对齐。',
  '呃，刚刚说错了，这段等下剪掉重说。',
  '背景音乐可以用渐入渐出来弱化声音的突变。',
  '逐字校对转写结果，手动调整错字和断句。',
  '最后可以修改字幕样式，导出带文字的视频或单独保存SRT文件。',
  '今天先到这里，记得关注我的频道。',
  '想加字幕首先要导入视频并选择音频识别语言。'
],true);
async function actual(t,prompt,candidates,target=null){
  const old=JSON.stringify(candidates), start=performance.now();
  let progress=0;
  const result=await recommend({root,prompt,candidates,target,onProgress:p=>{
    assert.ok(p>=progress && p<=1);progress=p;
  }});
  t.diagnostic(Math.round(performance.now()-start)+' ms '+JSON.stringify(result));
  assert.equal(progress,1);
  assert.equal(JSON.stringify(candidates),old);
  assert.match(result.title,/^[一-龥]{2,14}$/);
  assert.equal(typeof result.summary,'string');
  assert.ok(result.picks.length);
  assert.deepEqual([...new Set(result.picks)],result.picks);
  assert.ok(result.picks.every(id=>candidates.some(c=>c.id===id)));
  return result.picks;
}
test('Qwen 实际推理 · 夜晚与月亮，区分无关的明亮白天',async t=>{
  assert.deepEqual((await actual(t,'只保留夜晚和月亮',scenery)).sort(),[2,4,7]);
});
test('Qwen 实际推理 · 提取制作要点，剔除重复、跑题、重录与寒暄',async t=>{
  const ids=await actual(t,'保留如何制作字幕的要点',speech);
  assert.ok(ids.includes(2)&&ids.includes(3)&&ids.includes(7));
  assert.ok(ids.every(id=>[2,3,6,7].includes(id)));
});
test('Qwen 实际推理 · 明确排除与目标时长',async t=>{
  const ids=await actual(t,'只保留夜晚和月亮，不要群山和渔船',scenery,4);
  assert.deepEqual(ids,[2]);
});
test('Qwen 实际推理 · 60 条候选与靠后的主题，去重不丢原编号',async t=>{
  const candidates=rows(Array.from({length:60},(_,i)=>
    i===38?'夜间，银河映照着宁静的海面':i===55?'夜空的云层遮住了半轮月光':
    ['黄昏的街头','下雨的海面','午后暖阳照进书房','春天的街道','徒步小径的树木','午餐前往餐厅','日出与海鸥'][i%7]+'，景点编号'+i));
  assert.deepEqual((await actual(t,'只保留夜间的镜头，排除城市灯光',candidates,8)).sort(),[39,56]);
});
test('空请求、重复编号、无效时长、缺失模型、取消都不伪造结果',async()=>{
  const params={root,prompt:'摘要',candidates:scenery};
  await assert.rejects(recommend({...params,prompt:'  '}),/描述/);
  await assert.rejects(recommend({...params,prompt:'字'.repeat(501)}),/描述/);
  await assert.rejects(recommend({...params,candidates:[]}),/候选/);
  await assert.rejects(recommend({...params,candidates:[scenery[0],scenery[0]]}),/编号/);
  await assert.rejects(recommend({...params,target:-1}),/时长/);
  await assert.rejects(recommend({...params,root:path.join(root,'qa','director-llm','no-model')}),/模型/);
  const abort=new AbortController();
  abort.abort();
  await assert.rejects(recommend({...params,signal:abort.signal}),{name:'AbortError'});
});
test('模型运行中取消',async()=>{
  const abort=new AbortController();
  const timer=setTimeout(()=>abort.abort(),240);
  try {
    await assert.rejects(recommend({root,prompt:'提取要点',candidates:speech,signal:abort.signal}),{name:'AbortError'});
  } finally {clearTimeout(timer);}
});
