'use strict';
// This bridge can only enqueue plain-text suggestions for a visible, consenting
// user. No project contents, media paths, shell commands, or editor controls are exposed.
const net=require('node:net');
const {randomBytes}=require('node:crypto');
const {createInterface}=require('node:readline');
const path=require('node:path');
const fs=require('node:fs');

async function openBridge(enqueue) {
  const secret=randomBytes(32).toString('hex');
  const sockets=new Set();
  const server=net.createServer(socket=>{
    sockets.add(socket);
    socket.on('close',()=>sockets.delete(socket));
    socket.on('error',()=>socket.destroy());
    socket.setTimeout(3000,()=>socket.destroy());
    socket.setEncoding('utf8');
    let data='',handled=false;
    socket.on('data',chunk=>{
      if(handled)return;
      data+=chunk;
      if(data.length>4096)return socket.destroy();
      if(!data.includes('\n'))return;
      handled=true;
      let accepted=false;
      try{
        const msg=JSON.parse(data.trim());
        if(msg.secret===secret&&typeof msg.prompt==='string'&&msg.prompt.trim()&&msg.prompt.length<=500){
          accepted=enqueue(msg.prompt.trim())===true;
        }
      }catch{}
      socket.end(accepted?'ok':'declined');
    });
  });
  server.maxConnections=8;
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  const command=(process.env.PATH||'').split(path.delimiter).filter(dir=>path.isAbsolute(dir))
    .map(dir=>path.join(dir,'node.exe')).find(f=>fs.existsSync(f))||'node';
  const entry={command,args:[__filename],env:{LUMACUT_MCP_PORT:String(server.address().port),LUMACUT_MCP_TOKEN:secret}};
  return {
    config:JSON.stringify({mcpServers:{lumacut:entry}},null,2),
    close(){for(const s of sockets)s.destroy();server.close();}
  };
}
function submit(prompt) {
  return new Promise(resolve=>{
    const port=Number(process.env.LUMACUT_MCP_PORT);
    if(!Number.isInteger(port)||port<=0||port>65535)return resolve(false);
    const socket=net.createConnection({host:'127.0.0.1',port},()=>{
      socket.write(JSON.stringify({secret:process.env.LUMACUT_MCP_TOKEN,prompt})+'\n');
    });
    let answer='';
    socket.setTimeout(4000,()=>socket.destroy());
    socket.on('error',()=>socket.destroy());
    socket.on('data',s=>answer+=s);
    socket.on('close',()=>resolve(answer==='ok'));
  });
}
async function reply(request) {
  const {id,method,params}=request;
  if(id===undefined)return;
  const send=payload=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,...payload})+'\n');
  if(method==='initialize')return send({result:{
    protocolVersion:['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(params?.protocolVersion)?params.protocolVersion:'2025-06-18',
    capabilities:{tools:{}},serverInfo:{name:'lumacut',version:'1.0.0'}
  }});
  if(method==='ping')return send({result:{}});
  if(method==='tools/list')return send({result:{tools:[{
    name:'request_edit',description:'向本机光剪提交中文剪辑建议，必须经用户手动预览确认。只表示进入队列，不会自动剪辑。',
    inputSchema:{type:'object',properties:{prompt:{type:'string',minLength:1,maxLength:500}},required:['prompt'],additionalProperties:false}
  }]}});
  if(method==='tools/call'&&params?.name==='request_edit'){
    const prompt=params.arguments?.prompt;
    const ok=typeof prompt==='string'&&prompt.trim().length>0&&prompt.length<=500&&await submit(prompt);
    return send({result:{isError:!ok,content:[{type:'text',text:ok?'建议已进入本机待审列表，尚未应用。':'提交失败，请检查本机光剪会话与队列。'}]}});
  }
  return send({error:{code:-32601,message:'Unknown method'}});
}
if(require.main===module)createInterface({input:process.stdin}).on('line',line=>{
  try{if(line.length<=8192)reply(JSON.parse(line)).catch(()=>{});}catch{}
});
module.exports={openBridge};
