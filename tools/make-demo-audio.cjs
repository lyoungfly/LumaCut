'use strict';
// 潮汐 — 13 s original stereo cue. All voices are synthesized here.
const fs = require('node:fs');
const path = require('node:path');
const rate = 48000, length = 13 * rate, tau = Math.PI * 2;
const l = new Float64Array(length), r = new Float64Array(length);
const hz = note => 440 * 2 ** ((note - 69) / 12);
const ramp = (a,b,x) => {
  const k = Math.min(1,Math.max(0,(x-a)/(b-a)));
  return k*k*(3-2*k);
};
function add(i, sample, pan) {
  l[i] += sample * Math.sqrt(1-pan);
  r[i] += sample * Math.sqrt(pan);
}
function pad(time, note, gain, pan, lengthSec, cents) {
  const omega = tau * hz(note + cents/100);
  for (let i = Math.round(time*rate); i < Math.min(length,(time+lengthSec)*rate); i++) {
    const t=i/rate-time;
    const a=ramp(0,.88,t)*ramp(lengthSec,lengthSec-1.92,t);
    const phase=omega*t+pan*2+.12*Math.sin(tau*t*.39+note);
    const s=Math.sin(phase)+.28*Math.sin(phase*2+.21*Math.sin(tau*t*.22))+
      .105*Math.sin(phase*3)+.059*Math.sin(phase*4)+.024*Math.sin(phase*7);
    add(i,s*a*gain*(.92+.08*Math.sin(.89*t+note)),pan);
  }
}
function key(time, note, gain, pan) {
  const omega=tau*hz(note);
  for(let i=Math.round(time*rate);i<Math.min(length,(time+4.8)*rate);i++){
    const t=i/rate-time;
    const a=ramp(0,.018,t)*ramp(4.8,3.35,t);
    const p=omega*t;
    const mellow=Math.sin(p+.19*Math.sin(2.01*p)*Math.exp(-8*t))*.81+
      .23*Math.sin(p*1.00098)+.32*Math.sin(p*2.002)*Math.exp(-2.2*t);
    const bell=.18*Math.sin(p*3.011)*Math.exp(-3.9*t)+.045*Math.sin(p*5.45)*Math.exp(-8*t);
    add(i,(mellow+bell)*a*gain*Math.exp(-1.66*t),pan);
  }
}
const chords=[
  [0,  [38,45,54,57,61,64]],
  [3.4,[33,45,52,57,59,64]],
  [6.9,[35,42,50,54,57,61]],
  [9.9,[31,43,50,54,57,62]]
];
for (const [time,notes] of chords) {
  notes.forEach((note,k) => {
    const gain=[.21,.12,.108,.089,.079,.055][k];
    const center=[.5,.38,.64,.26,.72,.4][k];
    pad(time,note,gain*.65,center,5.4,0);
    pad(time+.05,note,gain*.45,1-center,5.4,4.3);
    pad(time+.11,note,gain*.3,center,5.4,-5.3);
  });
}
[
  [.22,62,.41],[.66,69,.31],[1.12,73,.26],[1.56,76,.33],[2.42,73,.24],[2.88,69,.22],
  [3.52,64,.37],[3.96,69,.23],[4.39,71,.3],[5.26,76,.3],[6.12,81,.18],
  [7.02,78,.37],[7.43,73,.29],[7.88,69,.22],[8.35,66,.31],[9.16,62,.25],
  [9.99,59,.33],[10.42,66,.24],[10.88,69,.22],[11.34,74,.33]
].forEach(([t,n,g],i)=>key(t,n,g,.5+.22*Math.sin(i*2.3)));
// A quiet cross-delay and a stereo diffusion tail.
const a = new Float64Array(length), b = new Float64Array(length);
for(const [delay,gain,side] of [[.031,.09,0],[.053,.1,1],[.079,.085,0],[.113,.08,1],[.163,.06,0],[.314,.15,1],[.486,.096,0]]){
  const d=Math.round(delay*rate);
  let x=0,y=0;
  for(let i=d;i<length;i++){
    x=.74*x+.26*((side?r:l)[i-d]+a[i-d]*.68);
    y=.74*y+.26*((side?l:r)[i-d]+b[i-d]*.68);
    a[i]+=x*gain;
    b[i]+=y*gain;
  }
}
let peak=0;
for(let i=0;i<length;i++){
  const fade = ramp(0,.45,i/rate)*ramp(12.994,11.24,i/rate);
  l[i]=Math.tanh((l[i]+a[i])*1.6)*fade;
  r[i]=Math.tanh((r[i]+b[i])*1.6)*fade;
  peak=Math.max(peak,Math.abs(l[i]),Math.abs(r[i]));
}
const wav = Buffer.alloc(44+length*4);
wav.write('RIFF'); wav.writeUInt32LE(wav.length-8,4);
wav.write('WAVEfmt ',8); wav.writeUInt32LE(16,16);
wav.writeUInt16LE(1,20); wav.writeUInt16LE(2,22);
wav.writeUInt32LE(rate,24); wav.writeUInt32LE(rate*4,28);
wav.writeUInt16LE(4,32); wav.writeUInt16LE(16,34);
wav.write('data',36); wav.writeUInt32LE(length*4,40);
for(let i=0;i<length;i++){
  wav.writeInt16LE(Math.round(l[i]*23500/peak),44+4*i);
  wav.writeInt16LE(Math.round(r[i]*23500/peak),46+4*i);
}
fs.writeFileSync(path.join(__dirname,'..','demo','潮汐.wav'),wav,{flag:'wx'});

