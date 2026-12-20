'use strict';

module.exports = ipc => ({
  list: type => ipc.invoke('rec:list', type),
  clear: () => ipc.invoke('rec:clear'),
  choose: (id, audio) => ipc.invoke('rec:choose', id, audio),
  begin: options => ipc.invoke('rec:begin', options),
  running: enabled => ipc.invoke('rec:running', enabled),
  minimize: () => ipc.invoke('rec:minimize'),
  chunk: (bytes, camera) => ipc.invoke('rec:chunk', bytes, camera),
  finish: () => ipc.invoke('rec:finish'),
  onCommand(callback) {
    const listener = (_, action) => callback(action);
    ipc.on('rec:command', listener);
    return () => ipc.removeListener('rec:command', listener);
  }
});
