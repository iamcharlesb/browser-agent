const test = require('node:test');
const assert = require('node:assert/strict');
const {createDesktopLifecycle} = require('./desktopLifecycle');
function fixture() {
  const calls = [];
  const win = name => ({isDestroyed:()=>false, isMinimized:()=>false,
    hide:()=>calls.push(name+':hide'), show:()=>calls.push(name+':show'),
    focus:()=>calls.push(name+':focus'), restore:()=>calls.push(name+':restore')});
  const state = {main:win('main'),popout:null};
  const app = {isQuitting:false};
  const lifecycle = createDesktopLifecycle({app,getMainWindow:()=>state.main,getPopoutWindow:()=>state.popout,createWindow:()=>calls.push('create')});
  return {calls,state,app,lifecycle,win};
}
test('closing the window hides it and prevents destruction', () => {
  const f=fixture(); let prevented=false;
  f.lifecycle.close({preventDefault(){prevented=true}});
  assert.equal(prevented,true); assert.deepEqual(f.calls,['main:hide']);
});
test('explicit Quit allows shutdown instead of hiding', () => {
  const f=fixture();f.app.isQuitting=true;
  f.lifecycle.close({preventDefault(){throw Error('Quit must proceed')}});
  assert.deepEqual(f.calls,[]);
});
test('background mode hides both browser popout and chat', () => {
  const f=fixture();f.state.popout=f.win('popout');f.lifecycle.background();
  assert.deepEqual(f.calls,['popout:hide','main:hide']);
});
test('reopening restores a minimized window before focusing', () => {
  const f=fixture();f.state.main.isMinimized=()=>true;f.lifecycle.foreground();
  assert.deepEqual(f.calls,['main:restore','main:show','main:focus']);
});
test('reopening brings the existing popout back without recreating tabs', () => {
  const f=fixture();f.state.popout=f.win('popout');f.lifecycle.foreground();
  assert.deepEqual(f.calls,['main:show','main:focus','popout:show']);
});
test('a destroyed main window can be recreated from the tray', () => {
  const f=fixture();f.state.main.isDestroyed=()=>true;f.lifecycle.foreground();
  assert.deepEqual(f.calls,['create']);
});
test('background requests tolerate absent or destroyed windows', () => {
  const f=fixture();f.state.main=null;f.state.popout=f.win('popout');f.state.popout.isDestroyed=()=>true;
  f.lifecycle.background();assert.deepEqual(f.calls,[]);
});
