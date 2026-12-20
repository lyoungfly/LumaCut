'use strict';
// Script text is passed over this isolated, one-way channel and inserted as plain text.
const { ipcRenderer } = require('electron');
window.addEventListener('DOMContentLoaded', () => {
  const text=document.querySelector('article');
  const speed=document.querySelector('input');
  const play=document.getElementById('play');
  let position=0, running=false, paused=false, previous=performance.now();
  function update(){
    play.textContent=paused?'继续':'暂停';
    play.disabled=!Number(speed.value);
    document.querySelector('output').textContent=Number(speed.value)?speed.value+' px/s':'静态';
  }
  speed.oninput=update;
  play.onclick=()=>{paused=!paused;update();};
  document.getElementById('reset').onclick=()=>{position=0;text.scrollTop=0;};
  document.getElementById('close').onclick=()=>window.close();
  text.onscroll=()=>{if(Math.abs(text.scrollTop-position)>2)position=text.scrollTop;};
  ipcRenderer.on('rec:prompt',(_e,p)=>{
    if (typeof p.text==='string'){
      text.textContent=p.text;
      speed.value=p.speed;
      update();
    }
    if ('running' in p) running=p.running;
  });
  function frame(t){
    if(running && !paused && Number(speed.value)){
      position=Math.min(text.scrollHeight-text.clientHeight,
        position+Math.min(100,t-previous)/1000*Number(speed.value));
      text.scrollTop=position;
    }
    previous=t;
  }
  setInterval(()=>frame(performance.now()),32);
});
