'use strict'
// All dynamic effects use the timeline clock, including during frame-by-frame export.
const mix=(a,b,f)=>a+(b-a)*f
const ease=f=>{f=clamp(f,0,1);return f*f*(3-2*f)}
const activeOverlays=t=>P.overlays.filter(o=>!o.hidden&&o.start<=t&&o.end>t)
const sourceTime=(s,t)=>s.c.in+(s.c.freeze?0:clamp(t-s.start,0,len(s.c))*s.c.speed)
const overlayTime=(o,t)=>Math.max(0,(o.in||0)+(t-o.start)*(o.speed||1)+(o.offset||0))
function advanced(){
  const s=P.style
  return P.clips.length>32||P.overlays.some(o=>!o.hidden)||s.motion>0||s.tiltX||s.tiltY||
    s.frame&&s.frame!=='none'||P.clips.some(c=>c.track||c.keys?.length||media(c.mediaId)?.pointer?.length&&(s.cursor!=='off'||s.clicks))
}
function lowerIndex(list,t){
  let a=0,b=list.length
  while(a<b){const mid=(a+b)>>1;if(list[mid].t<=t)a=mid+1;else b=mid}
  return Math.max(0,a-1)
}
function samplePoints(list,t,smooth=false){
  if(!list?.length)return null
  const i=lowerIndex(list,t),a=list[i],b=list[i+1]||a
  let f=clamp((t-a.t)/(b.t-a.t||1),0,1)
  if(smooth)f=ease(f)
  return {x:mix(a.x,b.x,f),y:mix(a.y,b.y,f),z:mix(a.z||1,b.z||1,f)}
}
function cameraPose(pos,t){
  const {c,start,i}=pos,src=sourceTime(pos,t),samples=media(c.mediaId).pointer
  const k=samplePoints(c.keys,src,true)
  let pose=k||{x:c.focusX,y:c.focusY,z:mix(c.zoom,c.endZoom,clamp((t-start)/len(c),0,1))}
  let pointer=samplePoints(samples,src)
  if(pointer){
    const last=samplePoints(samples,src-1.15)
    pointer.idle=Math.hypot(last.x-pointer.x,last.y-pointer.y)<.004&&src>1.15
    for(let j=lowerIndex(samples,src);j>=0&&samples[j].t>src-.56;j--){
      if(samples[j].click&&samples[j].t<=src){pointer.click={...samples[j],age:src-samples[j].t};break}
    }
    if(c.track&&!k){
      const z=P.style.follow||1.65,sm={x:0,y:0}
      for(let j=-6;j<=6;j++){
        const point=samplePoints(samples,src+j*.058)
        const weight=(7-Math.abs(j))/49
        sm.x+=weight*point.x;sm.y+=weight*point.y
      }
      const center=value=>clamp((value*z-.5)/Math.max(.02,z-1),0,1)
      pose={x:center(sm.x),y:center(sm.y),z}
    }
    if(i>0&&t-start<.34){
      const prev=P.clips[i-1],origin=samplePoints(media(prev.mediaId)?.pointer,prev.freeze?prev.in:prev.out)
      if(origin){
        const f=ease((t-start)/.34)
        pointer.x=mix(origin.x,pointer.x,f);pointer.y=mix(origin.y,pointer.y,f)
        if(c.track&&!k){pose.x=mix(origin.x,pose.x,f);pose.y=mix(origin.y,pose.y,f)}
      }
    }
  }
  return {...pose,pointer}
}
function pathRect(g,x,y,w,h,r){g.beginPath();g.roundRect(x,y,w,h,Math.max(0,r))}
function pointerArt(g,p,xx,yy,u){
  if(!p)return
  const s=P.style,x=xx(p.x),y=yy(p.y),size=23*s.cursorSize*u
  if(s.clicks&&p.click){
    const a=p.click.age/.56
    g.save();g.strokeStyle='rgba(255,211,80,'+(1-a)+')';g.lineWidth=u*5
    g.beginPath();g.arc(xx(p.click.x),yy(p.click.y),size*(.4+2*a),0,Math.PI*2);g.stroke();g.restore()
  }
  if(s.cursor==='off'||s.idle&&p.idle&&!p.click)return
  g.save();g.translate(x,y);g.scale(size/22,size/22)
  g.shadowBlur=3;g.shadowColor='#0008'
  if(s.cursor==='arrow'){
    g.lineJoin='round';g.fillStyle='white';g.strokeStyle='#141625';g.lineWidth=2
    const a=new Path2D('M0 0L2 28L9 21L15 34L20 31L14 19L24 18Z')
    g.fill(a);g.stroke(a)
  }else{
    g.fillStyle=s.cursor==='dot'?'#fc5d68':'#ffe05644';g.strokeStyle=s.cursor==='dot'?'#fff':'#ffe159';g.lineWidth=2.5
    g.beginPath();g.arc(0,0,s.cursor==='dot'?9:22,0,Math.PI*2);g.fill();g.stroke()
  }
  g.restore()
}
function frameArt(g,w,h,r,unit,style){
  if(style==='none'||!style)return
  const mac=style==='mac',phone=style==='phone'
  g.save()
  if(phone){
    g.lineWidth=unit*13;g.strokeStyle='#202126'
    pathRect(g,0,0,w,h,r);g.stroke();g.fillStyle='#141419'
    pathRect(g,w*.39,unit*10,w*.22,unit*21,unit*14);g.fill()
  }else{
    const bar=Math.min(45*unit,h*.13)
    g.fillStyle=mac?'#eeeef4':'#282934'
    pathRect(g,0,-bar,w,bar+2,[Math.min(r,bar*.55),Math.min(r,bar*.55),0,0][0]);g.fill();g.fillRect(0,-bar/2,w,bar/2+1)
    for(let i=0;i<3;i++){
      g.fillStyle=(mac?['#ff625c','#ffbd44','#26c840']:['#918fa4','#918fa4','#918fa4'])[i]
      g.beginPath();g.arc(bar*(.6+i*.48),-bar*.5,bar*.146,0,Math.PI*2);g.fill()
    }
    if(!mac){g.fillStyle='#17181e';pathRect(g,w*.24,-bar*.79,w*.52,bar*.58,bar*.3);g.fill()}
  }
  g.restore()
}
// Perspective-correct texture interpolation on a plane rotated about its center.
let planeCache=null
function makePlane(){
  const canvas=canvasOf(16,16)
  const gl=canvas.getContext('webgl',{alpha:true,antialias:true,preserveDrawingBuffer:true,premultipliedAlpha:true})
  if(!gl)return null
  const prog=gl.createProgram()
  function shader(type,src){
    const sh=gl.createShader(type)
    gl.shaderSource(sh,src);gl.compileShader(sh)
    if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh))
    gl.attachShader(prog,sh)
  }
  shader(gl.VERTEX_SHADER,`attribute vec2 a; varying vec2 uv; uniform vec2 rot; uniform vec2 dim;
  void main(){
    uv=vec2(.5+.5*a.x,.5-.5*a.y);
    vec2 p=a*dim;
    float z=p.y*sin(rot.x);
    float y=p.y*cos(rot.x);
    float x=p.x*cos(rot.y)+z*sin(rot.y);
    z=z*cos(rot.y)-p.x*sin(rot.y);
    gl_Position=vec4(vec2(x,y)/dim,0.,1.-z/3.6);
  }`)
  shader(gl.FRAGMENT_SHADER,'precision highp float; varying vec2 uv; uniform sampler2D tex; void main(){gl_FragColor=texture2D(tex,uv);}')
  gl.linkProgram(prog);gl.useProgram(prog)
  const attr=gl.getAttribLocation(prog,'a')
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW)
  gl.enableVertexAttribArray(attr);gl.vertexAttribPointer(attr,2,gl.FLOAT,false,0,0)
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture())
  for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true)
  return (source,ax,ay)=>{
    const {width:w,height:h}=source
    if(w!==canvas.width||h!==canvas.height){canvas.width=w;canvas.height=h;gl.viewport(0,0,w,h)}
    gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT)
    gl.uniform2f(gl.getUniformLocation(prog,'rot'),ax*Math.PI/180,ay*Math.PI/180)
    gl.uniform2f(gl.getUniformLocation(prog,'dim'),w/Math.max(w,h),h/Math.max(w,h))
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source)
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4)
    return canvas
  }
}
function drawPrimary(ctx,t,art,pos,src){
  const {bg,rect:{x,y,w,h},radius}=art,{c}=pos,m=media(c.mediaId)
  const W=bg.width,H=bg.height,s=P.style,u=Math.min(W,H)/1080
  const tilted=!!(s.tiltX||s.tiltY)
  ctx.drawImage(bg,0,0)
  if(s.motion){
    const g=ctx.createRadialGradient(W*(.5+Math.sin(t*.73)*.5),H*(.5+Math.cos(t*.53)*.45),0,W*.5,H*.5,Math.max(W,H))
    g.addColorStop(0,'#f979db');g.addColorStop(.48,'#526bfe');g.addColorStop(1,'#01e8c4')
    ctx.save();ctx.globalAlpha=s.motion/100;ctx.fillStyle=g;ctx.fillRect(0,0,W,H);ctx.restore()
  }
  let g=ctx
  if(tilted){
    art.layer??=canvasOf(W,H);g=art.layer.getContext('2d');g.clearRect(0,0,W,H)
  }
  const {x:fx,y:fy,z,pointer}=cameraPose(pos,t)
  g.save();g.translate(x,y)
  if((tilted||s.motion)&&s.shadow){
    g.save();g.shadowColor='rgba(0,0,0,'+s.shadow/105+')';g.shadowBlur=u*55;g.shadowOffsetY=u*23
    pathRect(g,0,0,w,h,radius);g.fillStyle='#000';g.fill();g.restore()
  }
  g.save();pathRect(g,0,0,w,h,radius);g.clip()
  g.fillStyle='black';g.fillRect(0,0,w,h)
  const cover=s.fit==='cover',fit=(cover?Math.max:Math.min)(w/m.width,h/m.height)
  const dw=m.width*fit*z,dh=m.height*fit*z
  const ox=(w-m.width*fit)*(cover?fx:.5)*z-w*(z-1)*fx,oy=(h-m.height*fit)*(cover?fy:.5)*z-h*(z-1)*fy
  if(src?.naturalWidth||src?.readyState>=2||src instanceof ImageBitmap)g.drawImage(src,ox,oy,dw,dh)
  pointerArt(g,pointer,v=>ox+dw*v,v=>oy+dh*v,u)
  g.restore();frameArt(g,w,h,radius,u,s.frame);g.restore()
  if(tilted){
    planeCache??=makePlane()
    if(!planeCache)throw Error('3D 透视需要可用的 WebGL 渲染器，请关闭透视角度')
    ctx.drawImage(planeCache(art.layer,s.tiltX,s.tiltY),0,0)
  }
}
const markupCache=new Map()
// Rasterize a constrained set of local HTML text tags in an isolated SVG image.
// Arbitrary scripts, stylesheets, events, links and external resources are never loaded.
function safeHTML(text){
  const tags=['b','i','u','em','strong','small','sub','sup','mark','br','span']
  return String(text).split(/(<[^>]*>)/g).map(part=>{
    const tag=part.match(/^<(\/?)([a-z]+)\s*\/?>$/i)
    if(tag&&tags.includes(tag[2].toLowerCase()))return tag[2]==='br'?'<br/>':'<'+tag[1]+tag[2].toLowerCase()+'>'
    return esc(part).replaceAll('\n','<br/>')
  }).join('')
}
function htmlCard(o){
  const key=JSON.stringify([o.text,o.color,o.fontSize,o.fill])
  if(markupCache.has(key))return markupCache.get(key)
  const img=new Image()
  const data=`<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="420"><foreignObject width="1440" height="420"><div xmlns="http://www.w3.org/1999/xhtml" style="box-sizing:border-box;width:1440px;height:420px;display:flex;align-items:center;justify-content:center;background:${esc(o.fill||'#4a36bc')};border-radius:48px;text-align:center;color:${esc(o.color)};font:${clamp(o.fontSize||68,18,160)}px Microsoft YaHei;line-height:1.33;padding:24px 42px"><div>${safeHTML(o.text)}</div></div></foreignObject></svg>`
  img.onload=()=>{if(!playing)paint()}
  img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(data)
  if(markupCache.size>15)markupCache.delete(markupCache.keys().next().value)
  markupCache.set(key,img)
  return img
}
function overlayRect(o,W,H,t){
  const m=media(o.mediaId),progress=clamp((t-o.start)/(o.end-o.start),0,1)
  let w=o.w*W,h=o.h*H||w*.5625
  if(m){w*=mix(o.zoom||1,o.endZoom||1,progress);h=o.shape==='circle'||o.shape==='square'?w:w*m.height/m.width}
  if(o.type==='title')h=Math.max(.12*H,(o.fontSize||68)*H/1080*1.5*String(o.text).split('\n').length)
  if(o.type==='html')h=w*420/1440
  if(o.type==='ring')h=w
  return {x:o.x*W,y:o.y*H,w,h}
}
function drawOverlay(g,o,t,W,H,src){
  const {w,h,x,y}=overlayRect(o,W,H,t),u=Math.min(W,H)/1080
  const local=t-o.start,fade=ease(Math.min(local,o.end-t)/Math.min(.38,(o.end-o.start)/3))
  const entry=ease(local/.48)
  g.save();g.globalAlpha=clamp(o.opacity??1,0,1)
  if(o.animation&&o.animation!=='none')g.globalAlpha*=fade
  if(o.type==='spot'){
    g.fillStyle='#080914';g.beginPath();g.rect(0,0,W,H)
    g.roundRect(x-w/2,y-h/2,w,h,Math.min(w,h)*.12);g.fill('evenodd')
  }else if(o.type==='blur'){
    g.save();pathRect(g,x-w/2,y-h/2,w,h,6*u);g.clip()
    g.filter='blur('+Math.max(2,u*(o.strength||18))+'px)';g.drawImage(g.canvas,0,0);g.restore()
  }else{
    g.translate(x,y+(o.animation==='slide'?(1-entry)*H*.11:0))
    g.rotate((o.rotation||0)*Math.PI/180)
    if(o.animation==='pop'){const z=.72+entry*.28+.105*Math.sin(Math.PI*entry);g.scale(z,z)}
    if(o.animation==='float')g.translate(0,Math.sin(local*3)*.015*H)
    g.fillStyle=o.color||'#fff';g.strokeStyle=o.color||'#fff';g.lineWidth=(o.stroke||8)*u;g.lineCap='round';g.lineJoin='round'
    if(o.type==='title'){
      const size=(o.fontSize||68)*H/1080
      g.font='bold '+size+'px "Microsoft YaHei"';g.textAlign='center';g.textBaseline='middle'
      const lines=String(o.text).split('\n')
      g.shadowColor='#0008';g.shadowBlur=u*10;g.shadowOffsetY=u*4
      for(const [i,s] of lines.entries()){
        const txt=o.animation==='type'?s.slice(0,Math.ceil(s.length*clamp(local/1.1,0,1))):s
        g.fillText(txt,0,(i-(lines.length-1)/2)*size*1.3,w)
      }
    }else if(o.type==='html'){
      const img=htmlCard(o)
      if(img.naturalWidth)g.drawImage(img,-w/2,-h/2,w,h)
    }else if(o.type==='ring'||o.type==='box'){
      pathRect(g,-w/2,-h/2,w,h,o.type==='ring'?w/2:12*u);g.stroke()
    }else if(o.type==='arrow'){
      g.beginPath();g.moveTo(-.5*w,0);g.lineTo(.5*w,0);g.lineTo(.31*w,-.15*w);g.moveTo(.5*w,0);g.lineTo(.31*w,.15*w);g.stroke()
    }else if(src&&(src.naturalWidth||src.readyState>=2||src instanceof ImageBitmap)){
      const m=media(o.mediaId),r=o.shape==='circle'?w*.5:o.shape==='round'?Math.min(w,h)*.14:0
      pathRect(g,-w/2,-h/2,w,h,r)
      if(o.border){g.lineWidth=o.border*u*2;g.stroke()}
      g.clip()
      if(o.mirror)g.scale(-1,1)
      const fit=Math.max(w/m.width,h/m.height)
      const dw=m.width*fit,dh=m.height*fit
      if(o.soft)g.filter='brightness('+(1+.0015*o.soft)+') saturate('+(1+.001*o.soft)+') blur('+(.015*u*o.soft)+'px)'
      g.drawImage(src,-dw/2,-dh/2,dw,dh)
    }
  }
  g.restore()
}
function composeFrame(g,t,art,get){
  const pos=locate(t)
  if(!pos||!art)return
  const W=g.canvas.width,H=g.canvas.height
  drawPrimary(g,t,art,pos,get(media(pos.c.mediaId),pos.c.mediaId))
  for(const o of activeOverlays(t))drawOverlay(g,o,t,W,H,o.mediaId?get(media(o.mediaId),o.id):null)
  for(const cap of P.captions){
    if(cap.start>t||cap.end<=t)continue
    const size=H*P.style.fontSize/1080
    g.lineJoin='round';g.lineWidth=Math.max(1.4,size*.13);g.strokeStyle='rgba(0,0,0,.9)';g.fillStyle=P.style.textColor
    g.textAlign='center';g.textBaseline='middle'
    const lines=wrapText(cap.text,P.style,W,H,g)
    const pad=Math.min(H/2,lines.length*size*.66+H*.02)
    const center=clamp(H*P.style.textY,pad,H-pad)
    lines.forEach((str,i)=>{
      const y=center+(i-(lines.length-1)/2)*size*1.32
      g.strokeText(str,W/2,y);g.fillText(str,W/2,y)
    })
  }
}

let offline=null
function clearOffline(){
  if(!offline)return
  for(const el of offline.nodes.values()){el.pause?.();el.close?.();el.removeAttribute?.('src');el.load?.()}
  offline=null
}
async function seekMedia(m,key,target,speed=1){
  const job=offline
  let el=job.nodes.get(key)
  if(m.kind==='video'){
    const time=clamp(target,0,Math.max(0,m.duration-.001))
    const bytes=await studio.original(m.id,key,time,speed)
    const current=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}))
    el?.close?.()
    if(job!==offline){current.close();throw Error('已取消')}
    job.nodes.set(key,current)
    return
  }
  if(!el){
    el=new Image()
    el.crossOrigin='anonymous';el.src=m.url;job.nodes.set(key,el)
  }
  if(!el.naturalWidth)await el.decode()
}
studio.onFrame(async(index,t)=>{
  const job=offline
  if(!job)throw Error('导出会话已结束')
  const pos=locate(t),c=pos.c
  const loads=[seekMedia(media(c.mediaId),c.mediaId,sourceTime(pos,t),c.freeze?0:c.speed)]
  const active=new Set([c.mediaId])
  for(const o of activeOverlays(t)){
    if(o.type==='html'){
      const image=htmlCard(o)
      if(!image.complete||!image.naturalWidth)loads.push(image.decode().catch(()=>{throw Error('HTML 卡片无法绘制，请检查标签是否成对')}))
    }
    if(o.mediaId){active.add(o.id);loads.push(seekMedia(media(o.mediaId),o.id,overlayTime(o,t),o.speed||1))}
  }
  await Promise.all(loads)
  if(job!==offline)throw Error('已停止')
  if(job.nodes.size>8)for(const [id,el] of job.nodes)if(!active.has(id)){
    el.close?.();el.removeAttribute?.('src');el.load?.();job.nodes.delete(id)
  }
  composeFrame(job.g,t,job.art,(_,key)=>job.nodes.get(key))
  // Chromium can defer async blob encoding by two seconds per frame when
  // covered or minimized. Synchronous JPEG readback uses no idle callbacks.
  const data=job.canvas.toDataURL('image/jpeg',.97)
  if(!data.startsWith('data:image/jpeg;base64,'))throw Error('画面编码失败')
  const b64=data.slice(data.indexOf(',')+1)
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(b64)
  const raw=atob(b64),bytes=new Uint8Array(raw.length)
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
  return bytes
})
async function renderEditor(project,options){
  try{
    if(options.composite){
      const {width,height}=options,canvas=canvasOf(width,height)
      offline={canvas,g:canvas.getContext('2d',{alpha:false}),art:decor(width,height),nodes:new Map()}
    }
    return await studio.job('render',{project,options})
  }finally{clearOffline()}
}
function fadeGain(item,offset){
  return Math.max(0,Math.min(1,item.fadeIn?offset/item.fadeIn:1,item.fadeOut?(len(item)-offset)/item.fadeOut:1))
}
function speechLevel(m,t){
  const peaks=m?.peaks
  if(!peaks?.length)return 0
  let level=0
  const begin=Math.max(0,Math.floor((t-.55)*peaks.length/m.duration))
  for(let i=begin;i<peaks.length&&i*m.duration/peaks.length<=t+.1;i++){
    const d=Math.max(0,t-i*m.duration/peaks.length)
    if(peaks[i]>14)level=Math.max(level,1-d/.55)
  }
  return level
}
function voiceGain(pos){
  if(!P.style.duck)return 1
  let level=pos&&!pos.c.freeze&&pos.c.volume?speechLevel(media(pos.c.mediaId),sourceTime(pos,at)):0
  for(const a of P.music)if(a.voice&&a.volume&&at>=a.start&&at<a.start+len(a)){
    level=Math.max(level,speechLevel(media(a.mediaId),a.in+(at-a.start)*(a.speed||1)))
  }
  return 1-level*.73
}
