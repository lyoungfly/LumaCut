'use strict';
const fs=require('node:fs/promises');
const {existsSync}=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawn}=require('node:child_process');
const filename='qwen2.5-1.5b-instruct-q4_k_m.gguf';
const names=['竖屏','横屏','方形','原比例','去静音','推进','加速','减速','静音','原声音量','配乐音量','人声优先','取消压低','片头裁剪','片尾裁剪','标题','字幕','电脑框','手机框','浏览器框','取消外框','向左倾斜','向右倾斜','复位倾斜','圆角阴影','无操作'];
const instructions=[
 '你是视频编辑指令分类器，只能从词表中原样选取动作，多个动作使用英文逗号分隔。不要输出句子、解释、数字或代码。',
 '可选动作：'+names.join('、')+'。',
 '只选择明确提出的操作。去静音是剪掉无声部分，静音是关闭视频原声。人声优先是讲话时自动降低音乐。不能处理的请求返回无操作。',
 '示例：剪掉说话之间的停顿，改成短视频竖版 → 去静音,竖屏',
 '示例：给屏幕加个苹果电脑边框，镜头逐渐拉近 → 电脑框,推进',
 '示例：让音乐在讲话时小点，片头写上“春天” → 人声优先,标题',
 '示例：做成宽屏，播放快一些，最后三秒不要 → 横屏,加速,片尾裁剪'
].join('\n');
const grammar='root ::= op ("," op){0,9}\n'+'op ::= '+names.map(x=>JSON.stringify(x)).join(' | ')+'\n';
function executable(name) {
  for(const folder of (process.env.PATH||'').split(path.delimiter)){
    if(!path.isAbsolute(folder))continue;
    const f=path.join(folder,name+'.exe');
    if(existsSync(f))return f;
  }
  if(name==='codex'){
    const prefix=path.join(process.env.APPDATA||path.join(os.homedir(),'AppData','Roaming'),'npm','node_modules','@openai','codex');
    for(const suffix of [['node_modules','@openai','codex-win32-x64'],[]]){
      for(const sub of ['bin','codex']){
        const bundled=path.join(prefix,...suffix,'vendor','x86_64-pc-windows-msvc',sub,'codex.exe');
        if(existsSync(bundled))return bundled;
      }
    }
  }
  const local=path.join(os.homedir(),'.local','bin',name+'.exe');
  if(existsSync(local))return local;
}
function check(signal) {if(signal?.aborted)throw Error('已取消分析');}
async function invoke(exe,args,dir,input,signal,provider){
  check(signal);
  const p=spawn(exe,args,{cwd:dir,windowsHide:true,stdio:['pipe','pipe','ignore']});
  const stop=()=>p.kill();
  const timer=setTimeout(stop,120000);
  signal?.addEventListener('abort',stop,{once:true});
  try{
    let output='';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data',s=>{output+=s;if(output.length>16384)stop()});
    p.on('error',()=>{});
    p.stdin.on('error',()=>{});
    p.stdin.end(input);
    const code=await new Promise(resolve=>p.once('close',resolve));
    check(signal);
    if(code!==0)throw Error(provider==='local'?'本地模型运行失败，请检查 bin/ai 组件和可用内存。':'外部助手没有返回结果，请检查 CLI 的登录状态、版本和连接。');
    return output;
  }finally{
    clearTimeout(timer);
    signal?.removeEventListener('abort',stop);
  }
}
async function classify({provider='local',prompt,confirmed=false},root,signal) {
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>500)throw Error('请用 1 至 500 字描述你想要的剪辑效果。');
  if(!['local','codex','claude'].includes(provider))throw Error('未知的助手类型');
  if(provider!=='local'&&confirmed!==true)throw Error('外部助手需要单次授权。');
  const tools=path.join(root,'bin','ai');
  const temp=path.resolve(os.tmpdir()),dir=await fs.mkdtemp(path.join(temp,'lumacut-infer-'));
  try {
    let text;
    if(provider==='local'){
      const model=path.join(tools,filename);
      if(!existsSync(model))throw Error('本地模型尚未就绪，请先使用上方的快捷指令。');
      const body='<|im_start|>system\n'+instructions+'<|im_end|>\n<|im_start|>user\n'+
        prompt.trim().replace(/[<>]/g,' ')+'<|im_end|>\n<|im_start|>assistant\n';
      await fs.writeFile(path.join(dir,'prompt.txt'),body);
      await fs.writeFile(path.join(dir,'choices.gbnf'),grammar);
      text=await invoke(path.join(tools,'llama-completion.exe'),[
        '--offline','-m',model,'-f','prompt.txt','--grammar-file','choices.gbnf','--no-display-prompt',
        '--no-conversation','--no-warmup','--temp','0','-n','72','-c','2048','-t','6','-co','off'
      ],dir,'',signal,provider);
    }else{
      const exe=executable(provider);
      if(!exe)throw Error('未找到 '+provider+'.exe，请先安装并登录对应的官方 CLI。');
      // Deliberately provide no project, attachments or file names. Only classification in a clean workspace.
      const input=instructions+'\n只做分类，不调用工具，不读取文件。用户原文为 '+JSON.stringify(prompt);
      if(provider==='codex'){
        const args=['exec','--ephemeral','--ignore-user-config','--skip-git-repo-check','--sandbox','read-only',
          '--disable','shell_tool','--disable','unified_exec','--disable','hooks','--disable','plugins',
          '-c','web_search="disabled"','-o','result.txt','-'];
        await invoke(exe,args,dir,input,signal,provider);
        text=await fs.readFile(path.join(dir,'result.txt'),'utf8');
      }else{
        text=await invoke(exe,['-p','--output-format','text','--tools','','--disable-slash-commands',
          '--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--no-session-persistence'],dir,input,signal,provider);
      }
    }
    check(signal);
    return buildPlan(prompt,text);
  } finally {
    if(path.dirname(dir)===temp&&path.basename(dir).startsWith('lumacut-infer-')){
      await fs.rm(dir,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
    }
  }
}
function buildPlan(prompt,raw) {
  const output=raw.trim().replace(/\s*(?:\[end of text\]|<\|im_end\>)\s*$/,'').trim();
  const parts=output.split(/[，,、\n]/).map(x=>x.trim()).filter(Boolean);
  if(!parts.length||parts.length>12||parts.some(x=>!names.includes(x)))throw Error('助手没有返回可执行的剪辑动作，请把要求拆成短句后重试。');
  const intent=new Set(parts.filter(x=>x!=='无操作'));
  const actions=[],style={},notes=[];
  const text=prompt.normalize('NFKC');
  const value=text.match(/[“「『《"](.{1,100}?)[”」』》"]/)?.[1]||
    text.match(/(?:标题|字幕)(?:文字|内容)?(?:为|写上|叫|是|用|写|:)\s*([^，,;。]{1,100})/)?.[1]?.trim();
  const query=text.replace(/[“「『《"].{1,100}?[”」』》"]/g,'').replace(/\s/g,'');
  const num=s=>Number(String(s).replace(/[一二三四五六七八九十两]/g,c=>c==='两'?2:'一二三四五六七八九十'.indexOf(c)+1));
  const scope=/当前|这段|选中/.test(query)?'选中片段':'全片';
  // A small classifier can over-predict unrelated actions. Require independent
  // evidence before changing sound, cropping, or adding visual effects.
  const evidence={
    静音:/静音|无声|关.*声音|关.*原声|去掉原声|去掉声音|不要声音|消音|静默播放/,
    去静音:/无声|静音|停顿|留白|静默|空白|口播|停了|说话.*间隔|不说话|没声音|紧凑/,
    配乐音量:/配乐|背景音乐|音乐|BGM/i,原声音量:/原声|原音|视频音量|声音.*大|声音.*小/,
    人声优先:/说话|讲话|口播|人声|解说|自动压|闪避|旁白/,取消压低:/取消|关闭|关掉|别再/,
    加速:/快速|加速|倍|提速|快|紧凑/,减速:/慢放|慢动作|减速|倍|放慢|变慢|播放慢/,
    原比例:/比例|原始|还原|恢复|原图/,竖屏:/竖|纵|手机|小红书|抖音|快手|9:16|短视频/,
    横屏:/横|宽|电脑|电影|16:9|电视/,方形:/方|1:1/,推进:/推进|推近|拉近|放大|镜头|运镜|靠近|近景|特写/,
    向左倾斜:/左|透视|立体|3D/i,向右倾斜:/右|透视|立体|3D/i,复位倾斜:/复位|取消|重置|恢复|还原/,
    手机框:/手机|移动|iPhone/i,电脑框:/电脑|苹果|Mac/i,浏览器框:/浏览器|网页|网站|窗口/,
    取消外框:/取消|移除|去掉|无框/,圆角阴影:/圆|阴影|悬浮|留白/,字幕:/字幕|文字|字样|写上/,标题:/标题|题目|写上|片头|大字/
  };
  for(const name of intent)if(evidence[name]&&!evidence[name].test(query))intent.delete(name);
  const specs=[
    ['竖屏',/竖版|竖屏|9:16/],['横屏',/横版|横屏|16:9/],['方形',/正方形|1:1/],
    ['去静音',/(?:剪|去|删|移除|消除|清理|去掉).{0,9}(?:静音|无声|停顿|空白|停顿)/],
    ['推进',/缓慢推进|推近|慢慢拉近/],['标题',/标题/],['字幕',/添加字幕|加字幕/],
    ['人声优先',/人声优先|人声压低|说话时|讲话时|自动压低/],
    ['浏览器框',/浏览器/],['手机框',/手机(?:样机|外框|边框|框)/],['电脑框',/(?:电脑|Mac|苹果)(?:样机|外框|边框|框)/i],
    ['片头裁剪',/(?:片头|开头|前面|前).{1,5}秒/],['片尾裁剪',/(?:片尾|结尾|最后|后).{1,5}秒/],
    ['向左倾斜',/向左倾|左倾/],['向右倾斜',/向右倾|右倾/],['圆角阴影',/圆角|阴影/]
  ];
  if(!/不要|不需要|别|无需|取消/.test(query))for(const [name,re] of specs)if(re.test(query))intent.add(name);
  const speed=query.match(/(\d+(?:\.\d+)?)倍(?:速|播放|速度)/)?.[1];
  if(speed){intent.delete('加速');intent.delete('减速');intent.add(Number(speed)>=1?'加速':'减速');}
  const music=query.match(/(?:配乐|背景音乐|音乐|BGM)[^,;。%]{0,10}?(\d+(?:\.\d+)?)%/i)?.[1];
  const original=query.match(/(?:原声|视频音量|原音)[^,;。%]{0,10}?(\d+(?:\.\d+)?)%/)?.[1];
  if(music)intent.add('配乐音量');
  if(original)intent.add('原声音量');
  if(intent.has('人声优先')&&!music)intent.delete('配乐音量');
  if(intent.has('人声优先')&&!original)intent.delete('原声音量');
  if(/竖版|竖屏|9:16/.test(query)){intent.delete('横屏');intent.delete('原比例');}
  if(/横版|横屏|16:9/.test(query)){intent.delete('竖屏');intent.delete('原比例');}
  if(/向左倾|左倾/.test(query))intent.delete('向右倾斜');
  if(/向右倾|右倾/.test(query))intent.delete('向左倾斜');
  if(intent.has('去静音')&&!/原声静音|关闭原声|全片静音/.test(query))intent.delete('静音');
  let title;
  for(const name of intent) {
    switch(name){
      case '竖屏': case '横屏': case '方形': case '原比例':
        style.ratio={竖屏:'9:16',横屏:'16:9',方形:'1:1',原比例:'source'}[name];break;
      case '去静音':actions.unshift('删除静音');break;
      case '推进':actions.push(scope+'缓慢推进');break;
      case '加速':case '减速':actions.push(scope+(speed||(name==='加速'?1.25:0.8))+'倍速');break;
      case '静音':actions.push(scope+'原声静音');break;
      case '原声音量':actions.push(scope+'音量调到'+(original||query.match(/(\d+)%/)?.[1]||70)+'%');break;
      case '配乐音量':actions.push('配乐音量调到'+(music||query.match(/(\d+)%/)?.[1]||30)+'%');break;
      case '人声优先':case '取消压低':style.duck=name==='人声优先';break;
      case '片头裁剪':case '片尾裁剪': {
        const end=name==='片尾裁剪';
        const match=end?query.match(/(?:片尾|最后|尾部|结尾|后面|后)[^,。;]{0,4}?(\d+(?:\.\d+)?|[一二三四五六七八九十两])秒/):
          query.match(/(?:片头|最初|开头|前面|前)[^,。;]{0,4}?(\d+(?:\.\d+)?|[一二三四五六七八九十两])秒/);
        if(match)actions.push('剪掉'+(end?'结尾':'开头')+num(match[1])+'秒');
        break;
      }
      case '标题':case '字幕':
        if(!value)break;
        if(name==='字幕'&&!intent.has('标题'))actions.push('添加字幕：'+value.replace(/[；;\r\n]/g,'，'));
        if(name==='标题')title={text:value,animation:/滑|飞入/.test(query)?'slide':/淡入/.test(query)?'fade':/静态/.test(query)?'none':'pop'};
        break;
      case '电脑框':case '手机框':case '浏览器框':case '取消外框':
        style.frame={电脑框:'mac',手机框:'phone',浏览器框:'browser',取消外框:'none'}[name];break;
      case '向左倾斜':case '向右倾斜':case '复位倾斜':{
        const amount=Math.min(25,Number(query.match(/(\d+)(?:度|°)/)?.[1]||12));
        style.tiltY=name==='复位倾斜'?0:name==='向左倾斜'?-amount:amount;
        style.tiltX=0;break;
      }
      case '圆角阴影':Object.assign(style,{padding:7,radius:36,shadow:65});notes.push('圆角 36，阴影 65');break;
    }
  }
  if(style.ratio)notes.push('画幅设为 '+(style.ratio==='source'?'原比例':style.ratio));
  if('duck' in style)notes.push(style.duck?'讲话时自动压低配乐':'关闭自动压低配乐');
  if('frame' in style)notes.push({mac:'电脑样机外框',phone:'手机样机外框',browser:'浏览器外框',none:'移除外框'}[style.frame]);
  if('tiltY' in style)notes.push('画面水平透视 '+style.tiltY+'°，垂直透视 0°');
  if((style.frame&&style.frame!=='none')||style.tiltY)style.padding=style.tiltY?9:8;
  if(style.padding)notes.push('画面留白至少 '+style.padding+'%（保留已有的更大留白）');
  if(title)notes.push('播放头处添加标题「'+title.text+'」 · '+({pop:'弹入',slide:'滑入',none:'静态',fade:'淡入'})[title.animation]);
  if(!notes.length&&!actions.length)throw Error('没有识别出可用的剪辑动作。裁剪请注明秒数，标题或字幕请用引号包住文字。');
  return {commands:actions.join('；'),style,title,notes};
}
module.exports={classify,buildPlan,executable,invoke};
