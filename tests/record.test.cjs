'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { registerRecording } = require('../src/record.cjs');

function rig() {
  const routes = new Map();
  let grant;
  const view = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    mainFrame: {}
  });
  const win = Object.assign(new EventEmitter(), {
    getMediaSourceId: () => 'window:15:0',
    webContents: view
  });
  registerRecording({
    win,
    ipcMain: {
      handle: (key, fn) => routes.set(key, fn),
      removeHandler: key => routes.delete(key)
    },
    shortcuts: {},
    session: { setDisplayMediaRequestHandler: fn => grant = fn },
    desktopCapturer: {
      async getSources({types:[type]}) {
        return [15,16].map(id => ({id: type + ':' + id + ':0', name:'画面' + id,
          thumbnail: {isEmpty: () => true}}));
      }
    }
  });
  return {
    win, routes,
    call: (name,...args) => routes.get('rec:' + name)({sender:view, senderFrame:view.mainFrame},...args),
    ask(options) {
      let answer;
      grant({frame:view.mainFrame,videoRequested:true,audioRequested:true,...options}, result => answer = result);
      return answer;
    }
  };
}

test('录制授权限定主窗口及一次用户选择，录制源不能为剪辑窗口', async () => {
  const {ask,call,win,routes} = rig();
  assert.deepEqual(ask(), {});
  assert.throws(() => routes.get('rec:list')({sender:win.webContents, senderFrame:{}},'screen'), /无权访问/);
  assert.deepEqual(await call('list', 'window'), [{id:'window:16:0',label:'画面16',image:''}]);
  assert.throws(() => call('choose','window:15:0',true), /请选择/);
  call('choose', 'window:16:0', false);
  assert.deepEqual(ask({frame:{}}), {});
  assert.deepEqual(ask(), {video:{id:'window:16:0', name:'画面16'}});
  assert.deepEqual(ask(), {});
  win.emit('closed');
  assert.equal(routes.size, 0);
});

test('系统声音要求显式开启，关闭选择器或刷新时撤销授权', async () => {
  const {ask,call} = rig();
  await call('list', 'screen');
  call('choose','screen:15:0',true);
  assert.equal(ask().audio, 'loopback');
  await call('list', 'screen');
  call('choose','screen:16:0',true);
  assert.equal(ask({audioRequested:false}).audio, undefined);
  await call('list', 'screen');
  call('choose','screen:16:0',true);
  call('clear');
  assert.deepEqual(ask(), {});
  await call('list', 'screen');
  call('choose','screen:16:0',true);
  await call('list', 'window');
  assert.deepEqual(ask(), {});
});

