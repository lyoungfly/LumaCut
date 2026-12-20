'use strict';
module.exports=ipc=>{
  const api={};
  for(const key of ['voices','plan','preview','keep','cancel','bridge','queue'])api[key]=(...args)=>ipc.invoke('lc:ai:'+key,...args);
  api.onQueued=f=>ipc.on('lc:ai:queued',(_,n)=>f(n));
  return api;
};
