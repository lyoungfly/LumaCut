'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {buildPlan,classify}=require('../src/ai-engine.cjs');
const {synthesize,voices}=require('../src/ai-voice.cjs');
const {openBridge}=require('../src/ai-mcp.cjs');
const root=path.resolve(__dirname,'..');

test('Local Qwen classifies a natural Chinese command to an editable plan',async()=>{
  const plan=await classify({prompt:'我要做成适合手机竖着看的效果，再把镜头推近一些。'},root);
  assert.equal(plan.style.ratio,'9:16');
  assert.match(plan.commands,/推进/);
});
test('Classifier constraints reject code and unrelated edits and require consent for connected assistants',async()=>{
  assert.throws(()=>buildPlan('请删除我的文件','删除硬盘'),/可执行/);
  const plan=buildPlan('删除开头两秒和结尾三秒，再全片1.5倍速','片头裁剪,原声音量,配乐音量,原比例,加速');
  assert.equal(plan.commands,'剪掉开头2秒；剪掉结尾3秒；全片1.5倍速');
  assert.deepEqual(plan.style,{});
  const plan2=buildPlan('向右倾斜15度，加浏览器边框，人声优先，标题“你好”','向右倾斜,浏览器框,人声优先,标题,静音');
  assert.equal(plan2.style.tiltY,15);assert.equal(plan2.style.frame,'browser');assert.equal(plan2.style.duck,true);
  assert.equal(plan2.style.padding,9);
  assert.ok(plan2.notes.some(s=>s.includes('9%')));
  assert.equal(buildPlan('做成手机样机','手机框').style.padding,8);
  assert.equal(plan2.title.text,'你好');assert.equal(plan2.commands,'');
  for(const provider of ['codex','claude'])await assert.rejects(classify({provider,prompt:'测试'},root),/授权/);
  await assert.rejects(classify({provider:'cmd.exe',prompt:'测试'},root),/未知/);
});
test('SAPI uses installed Windows voices and creates a valid PCM WAV; all six effects honor volume',async()=>{
  const options=await voices();
  assert.ok(options.length);
  const voice=options.find(x=>x.locale==='zh-CN')||options[0];
  const wav=await synthesize({type:'tts',voice:voice.name,rate:1,text:'欢迎使用本地剪辑工具。',volume:.9});
  assert.equal(wav.subarray(0,4).toString(),'RIFF');
  assert.ok(wav.byteLength>4096);
  for(const effect of ['click','pop','bell','whoosh','impact','success']){
    const peak=async volume=>{
      const b=await synthesize({type:'sfx',effect,volume});
      assert.equal(b.readUInt32LE(40)+44,b.length);
      let max=0;for(let i=44;i<b.length;i+=2)max=Math.max(max,Math.abs(b.readInt16LE(i)));
      return max;
    };
    const a=await peak(.8),b=await peak(.4);
    assert.ok(a>1000&&Math.abs(a-2*b)<=1);
  }
});
test('Session MCP accepts text requests only with current token, does not expose editor controls',async()=>{
  const queue=[];
  const bridge=await openBridge(s=>{queue.push(s);return true});
  try {
    const entry=JSON.parse(bridge.config).mcpServers.lumacut;
    async function send(token){
      const child=spawn(process.execPath,entry.args,{env:{...process.env,...entry.env,LUMACUT_MCP_TOKEN:token},windowsHide:true});
      let out='';child.stdout.on('data',x=>out+=x);
      const payload={jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'request_edit',arguments:{prompt:'请改成竖屏'}}};
      child.stdin.end(JSON.stringify(payload)+'\n');
      await new Promise(resolve=>child.once('close',resolve));
      return JSON.parse(out).result;
    }
    assert.ok((await send('wrong')).isError);
    assert.equal(queue.length,0);
    assert.equal((await send(entry.env.LUMACUT_MCP_TOKEN)).isError,false);
    assert.deepEqual(queue,['请改成竖屏']);
  }finally{bridge.close()}
});
