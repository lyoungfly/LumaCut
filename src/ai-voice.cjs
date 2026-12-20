'use strict';
const path=require('node:path');
const fs=require('node:fs/promises');
const os=require('node:os');
const {spawn}=require('node:child_process');

// Use the local Windows speech engine. Input goes through stdin; never interpolate
// a user's text or a voice name into the PowerShell program, a path or SSML.
const sapi=String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
Add-Type -AssemblyName System.Speech
$inputJson=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))
$request=$inputJson | ConvertFrom-Json
$s=[System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
  $records=@($s.GetInstalledVoices() | Where-Object {$_.Enabled} | ForEach-Object {
    [PSCustomObject]@{name=$_.VoiceInfo.Name;locale=$_.VoiceInfo.Culture.Name;gender=$_.VoiceInfo.Gender.ToString()}
  })
  if($request.text){
    $s.SelectVoice($request.voice)
    $s.Rate=[int]$request.rate
    $s.Volume=[int]$request.volume
    $s.SetOutputToWaveFile([IO.Path]::Combine([Environment]::CurrentDirectory,'voice.wav'))
    $s.Speak([string]$request.text)
  }else{
    $json=ConvertTo-Json -InputObject $records -Compress
    [Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json)))
  }
}finally{$s.Dispose()}
`;
async function speech(request,signal) {
  const base=path.resolve(os.tmpdir());
  const dir=await fs.mkdtemp(path.join(base,'lumacut-voice-'));
  try {
    const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    const out=await new Promise((resolve,reject)=>{
      if(signal?.aborted)return reject(Error('已取消配音'));
      const proc=spawn(exe,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(sapi,'utf16le').toString('base64')],
        {cwd:dir,windowsHide:true,stdio:['pipe','pipe','ignore']});
      const cancel=()=>proc.kill();
      const timer=setTimeout(cancel,45000);
      signal?.addEventListener('abort',cancel,{once:true});
      let stdout='';
      proc.stdin.on('error',()=>{});
      proc.stdout.on('data',d=>stdout+=d);
      proc.on('error',()=>{});
      proc.on('close',code=>{
        clearTimeout(timer);
        signal?.removeEventListener('abort',cancel);
        if(code===0)return resolve(stdout);
        reject(Error(signal?.aborted?'已取消配音':'无法使用 Windows 语音引擎，请选择另一种已安装的声音。'));
      });
      proc.stdin.end(Buffer.from(JSON.stringify(request),'utf8').toString('base64'));
    });
    if(!request.text)return JSON.parse(Buffer.from(out,'base64').toString('utf8'));
    return await fs.readFile(path.join(dir,'voice.wav'));
  } finally {
    if(path.dirname(dir)===base&&path.basename(dir).startsWith('lumacut-voice-')) {
      await fs.rm(dir,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
    }
  }
}
const effects={click:0.12,pop:0.26,whoosh:0.58,bell:1.25,success:1.05,impact:0.85};
function soundEffect(key,volume) {
  if(!Object.hasOwn(effects,key))throw Error('未找到该音效');
  const sr=44100,seconds=effects[key],n=Math.round(sr*seconds),bytes=n*2;
  const wav=Buffer.alloc(44+bytes);
  wav.write('RIFF');wav.writeUInt32LE(bytes+36,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(sr,24);wav.writeUInt32LE(sr*2,28);wav.writeUInt16LE(2,32);
  wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(bytes,40);
  const sin=x=>Math.sin(2*Math.PI*x);
  let lp=0,slow=0,seed=374987;
  for(let i=0;i<n;i++){
    const t=i/sr,u=i/n;
    seed=(1664525*seed+1013904223)>>>0;
    const noise=seed/2147483648-1;
    let a=0;
    switch(key){
      case 'click':
        a=(.55*sin(1470*t)+.35*noise+.4*sin(3250*t))*Math.exp(-115*t);
        if(t>.038)a+=.28*sin(970*t)*Math.exp(-130*(t-.038));break;
      case 'pop': a=sin(265*t+1860*t*t)*Math.exp(-18*t)*1.3;break;
      case 'bell':a=(.72*sin(988*t)+.25*sin(1979*t)+.13*sin(2964*t))*Math.exp(-3.8*t);break;
      case 'whoosh':{
        lp+=(noise-lp)*(.04+.42*u);
        slow+=(lp-slow)*(.008+.08*u);
        a=(lp-slow)*Math.sin(Math.PI*u)**3*1.35;
        break;
      }
      case 'success':
        for(const [f,start] of [[523.25,0],[659.25,.105],[783.99,.21],[1046.5,.32]]){
          const k=t-start;
          if(k>=0)a+=.50*sin(f*k)*Math.exp(-5*k)*Math.min(k*180,1);
        }break;
      case 'impact':
        a=(.82*sin(48*t+5.2*(1-Math.exp(-36*t)))*Math.exp(-6*t)+.48*noise*Math.exp(-25*t));break;
    }
    const fade=Math.min(t*900,1,(seconds-t)*40);
    wav.writeInt16LE(Math.round(32767*Math.tanh(a)*volume*fade),44+2*i);
  }
  return wav;
}
async function synthesize(input,signal){
  const volume=Number(input.volume);
  if(!Number.isFinite(volume)||volume<0.01||volume>1)throw Error('音量可设为 1% 到 100%');
  if(input.type==='sfx')return soundEffect(input.effect,volume);
  if(input.type!=='tts'||typeof input.text!=='string'||!input.text.trim()||input.text.length>600)throw Error('请输入 1 至 600 字的配音文案');
  if(!Number.isInteger(input.rate)||Math.abs(input.rate)>10||typeof input.voice!=='string'||!input.voice||input.voice.length>256)throw Error('请选择声音与语速');
  return speech({text:input.text.trim(),voice:input.voice,rate:input.rate,volume:Math.round(volume*100)},signal);
}
module.exports={synthesize,voices:signal=>speech({},signal)};
