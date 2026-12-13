const test = require('node:test');
const assert = require('node:assert/strict');
const {startBrowserBroker} = require('./browserWorkspace');
async function fixture(t) {
  const commands=[];
  const state={activeTabId:'native',tabs:[{id:'native',targetId:'owned',url:'about:blank',active:true}]};
  const broker=await startBrowserBroker({snapshot:()=>state,command:async input=>{commands.push(input);return state;}});
  t.after(()=>new Promise(resolve=>{broker.server.closeAllConnections();broker.server.close(resolve)}));
  const request=(route,init={})=>fetch(broker.url+route,{...init,headers:{Authorization:`Bearer ${broker.token}`,...init.headers}});
  return {request,commands,state};
}
test('browser broker reports native tabs before an agent attaches',async t=>{
  const f=await fixture(t);const res=await f.request('/state');assert.equal(res.status,200);
  assert.deepEqual(await res.json(),f.state);assert.equal(res.headers.get('cache-control'),'no-store');
});
test('browser broker rejects missing credentials',async t=>{
  const f=await fixture(t);const res=await f.request('/state',{headers:{Authorization:''}});
  assert.equal(res.status,403);assert.deepEqual(f.commands,[]);
});
test('browser broker rejects requests originating from visited websites',async t=>{
  const f=await fixture(t);const res=await f.request('/command',{method:'POST',headers:{Origin:'https://example.test'},body:'{"type":"new_tab"}'});
  assert.equal(res.status,403);assert.deepEqual(f.commands,[]);
});
test('browser broker forwards authorized tab commands once',async t=>{
  const f=await fixture(t);const res=await f.request('/command',{method:'POST',body:'{"type":"switch_tab","index":0}'});
  assert.equal(res.status,200);assert.deepEqual(f.commands,[{type:'switch_tab',index:0}]);
});
test('browser broker rejects malformed JSON without executing a command',async t=>{
  const f=await fixture(t);const res=await f.request('/command',{method:'POST',body:'{invalid'});
  assert.equal(res.status,400);assert.deepEqual(f.commands,[]);
});
test('browser broker rejects oversized commands without execution',async t=>{
  const f=await fixture(t);const res=await f.request('/command',{method:'POST',body:JSON.stringify({type:'navigate',url:'x'.repeat(9000)})});
  assert.equal(res.status,400);assert.deepEqual(f.commands,[]);
});
