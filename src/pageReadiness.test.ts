import test from 'node:test';import assert from 'node:assert/strict';
import {createServer} from 'node:http';import {once} from 'node:events';import {chromium} from 'playwright';
import {BrowserController} from './browserController';
test('browser readiness observes hydrated content and delayed action outcomes rather than the initial HTML shell',async()=>{
 const server=createServer((req,res)=>{
  if(req.url==='/profile'){setTimeout(()=>res.end('Verified local business'),350);return;}
  if(req.url==='/save'){setTimeout(()=>res.end('Following'),400);return;}
  res.setHeader('Content-Type','text/html');res.end(`<main id="profile">Loading</main><button onclick="fetch('/save').then(r=>r.text()).then(t=>this.textContent=t)">Follow</button><script>fetch('/profile').then(r=>r.text()).then(t=>document.getElementById('profile').textContent=t)</script>`);
 });server.listen(0,'127.0.0.1');await once(server,'listening');
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();const controller=new BrowserController();(controller as any).page=page;
  await controller.navigate('http://127.0.0.1:'+(server.address() as any).port);
  await BrowserController.prototype.waitForIdle.call(controller);
  assert.equal(await page.locator('main').innerText(),'Verified local business');
  await page.locator('button').click();await BrowserController.prototype.waitForIdle.call(controller);
  assert.equal(await page.locator('button').innerText(),'Following');
 }finally{await browser.close();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
test('continuous network activity is bounded rather than blocking page observation forever',async()=>{
 const previous=process.env.BROWSER_AGENT_PAGE_READY_MAX_MS;process.env.BROWSER_AGENT_PAGE_READY_MAX_MS='250';
 try{
  const states:string[]=[];
  const page={on:()=>{},waitForTimeout:async(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms)),waitForLoadState:async(state:string,options:{timeout:number})=>{states.push(state);assert.equal(options.timeout,250);throw new Error('continuous analytics traffic');}};
  const controller={ensureActivePage:async()=>page,config:{}} as unknown as BrowserController;
  await BrowserController.prototype.waitForIdle.call(controller);assert.deepEqual(states,['domcontentloaded']);
 }finally{if(previous===undefined)delete process.env.BROWSER_AGENT_PAGE_READY_MAX_MS;else process.env.BROWSER_AGENT_PAGE_READY_MAX_MS=previous;}
});
