import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright';
import {BrowserController, extractInteractiveElements, INSTAGRAM_PROFILE_CONTROLS} from './browserController';
import {formatObservationForRunner} from './nativeAgentRunner';

test('observations preserve absolute destinations and actual disabled state separately from labels',async()=>{
 const browser=await chromium.launch({headless:true});
 try {
  const page=await browser.newPage();
  await page.setContent('<base href="https://social.example/"><a href="/brand.ai/"><img alt="brand.ai profile" width="20" height="20"></a><button>Following</button><button disabled>Unavailable</button>');
  const raw=await page.evaluate(extractInteractiveElements,'a,button');
  assert.equal(raw[0].href,'https://social.example/brand.ai/');
  assert.equal(raw[0].text,'brand.ai profile');
  assert.equal(raw[1].disabled,false);assert.equal(raw[2].disabled,true);
  const state:any={url:'https://social.example/record',title:'Record',elements:raw.map((item,index)=>({...item,markId:index+1})),pageText:'',screenshotB64:''};
  assert.match(formatObservationForRunner(state,1),/href="https:\/\/social\.example\/brand\.ai\/"/);
  assert.match(formatObservationForRunner(state,1),/"Following" disabled=false/);
 } finally {await browser.close();}
});

test('long text and HTML expose continuation offsets rather than silently hiding missing evidence',async()=>{
  const browser=await chromium.launch({headless:true});
  try {
    const page=await browser.newPage();
    await page.setContent('<main>'+'x'.repeat(8000)+'<h1>Evidence at the end</h1></main>');
    const controller={ensureActivePage:async()=>page} as unknown as BrowserController;
    for(const mode of ['text','html'] as const){
      let offset=0,last='';
      for(let i=0;i<10;i++){
        last=await BrowserController.prototype.extractPageData.call(controller,'main',mode,offset);
        const next=last.match(/next offset=(\d+)/);
        if(!next)break;
        assert.match(last,/TRUNCATED/);
        assert.ok(Number(next[1])>offset);
        offset=Number(next[1]);
      }
      assert.match(last,/Evidence at the end/);
      assert.doesNotMatch(last,/TRUNCATED/);
    }
    await assert.rejects(BrowserController.prototype.extractPageData.call(controller,'main','text',-1),/non-negative integer/);
  } finally {await browser.close();}
});

test('view inspection preserves accessible identity labels, control text and destinations across sites',async()=>{
  const browser=await chromium.launch({headless:true});
  try {
    const page=await browser.newPage();
    await page.setContent('<nav><a href="https://example.test/operator"><img alt="Operator account" width="20" height="20"></a></nav><main><h1>Target record</h1><button>Connected</button></main>');
    const state={url:'https://example.test/record',stateHash:'stable'};
    const controller={page,ensureActivePage:async()=>page,captureState:async()=>state} as unknown as BrowserController;
    const result=await BrowserController.prototype.inspectView.call(controller);
    assert.match(result.controls!.join('\n'),/Operator account -> https:\/\/example.test\/operator/);
    assert.match(result.controls!.join('\n'),/button: Connected/);
    assert.match(result.text,/Target record/);
  } finally {await browser.close();}
});

test('DOM extraction keeps all selected title anchors, matching headings and selected tables',async()=>{
  const browser=await chromium.launch({headless:true});
  try {
    const page=await browser.newPage();
    await page.setContent('<main><div class="result"><a href="https://one.test/"><h3>First result</h3></a></div><div class="result"><a href="https://two.test/"><h3>Second result</h3></a></div><table><tr><td>Cell value</td></tr></table></main>');
    const controller={ensureActivePage:async()=>page} as unknown as BrowserController;
    const extract=(selector:string,mode:'links'|'headings'|'tables'|'text'|'profiles')=>BrowserController.prototype.extractPageData.call(controller,selector,mode);
    for(const selector of ['a:has(h3)','h3','.result','main, .result']) {
      const result=await extract(selector,'links');
      assert.match(result,/1\. First result -> https:\/\/one.test\//);
      assert.match(result,/2\. Second result -> https:\/\/two.test\//);
      assert.equal(result.split('\n').length,2);
    }
    assert.match(await extract('h3','headings'),/H3: First result\nH3: Second result/);
    assert.match(await extract('table','tables'),/Cell value/);
    assert.match(await extract('h3','text'),/First result\nSecond result/);
    await page.setContent('<a href="https://www.reddit.com/user/New-Investigator-540/">New-Investigator-5407</a><a href="https://www.reddit.com/user/New-Investigator-540/">duplicate</a><a href="https://www.instagram.com/local_trade/?hl=en">Trade 99</a><a href="https://www.instagram.com/reel/">not a profile</a>');
    const profiles=JSON.parse(await extract('a','profiles'));
    assert.deepEqual(profiles.profiles.map((item:any)=>item.handle),['u/New-Investigator-540','@local_trade']);

  } finally {await browser.close();}
});

test("Instagram profile recipe ignores suggestion buttons and resolves fresh DOM marks", async () => {
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage();
    await page.setContent('<main><header><button>Follow</button></header><section aria-label="Suggested for you"><button>Follow</button></section></main>');
    const [first] = await page.evaluate(extractInteractiveElements, INSTAGRAM_PROFILE_CONTROLS);
    assert.equal(first.profileHeader,true);
    assert.equal(first.text,"Follow");
    assert.equal(await page.locator("section [data-pilo-target]").count(),0);
    await page.locator("header button").evaluate(button=>{button.outerHTML="<button>Following</button>";});
    const [next] = await page.evaluate(extractInteractiveElements, INSTAGRAM_PROFILE_CONTROLS);
    assert.equal(next.text,"Following");
    assert.notEqual(next.targetId,first.targetId);
  } finally { await browser.close(); }
});

// A hydrated page may prepend controls while the operator is approving an action.
test('numbered marks keep the captured node through DOM shifts and reject removed targets', async()=>{
  const browser=await chromium.launch({headless:true});
  try {
    const page=await browser.newPage();
    await page.setContent('<button id="target" onclick="window.clicked=this.id">Follow</button><input id="field"><select><option>A</option><option>B</option></select>');
    const raw=await page.evaluate(extractInteractiveElements,'button,input,select');
    const marks=raw.map((item,index)=>({...item,markId:index+1}));
    const controller={ensureActivePage:async()=>page,getElementByMark:(id:number)=>marks[id-1],waitForIdle:async()=>{},config:{actionTimeoutMs:1000},click:async()=>{throw new Error('No coordinate fallback allowed');}} as unknown as BrowserController;
    await page.evaluate(()=>{const b=document.createElement('button');b.id='wrong';b.textContent='Follow';b.onclick=()=>{(window as any).clicked='wrong';};document.body.prepend(b);});
    await BrowserController.prototype.clickMark.call(controller,1);
    assert.equal(await page.evaluate(()=>(window as any).clicked),'target');
    await BrowserController.prototype.typeMark.call(controller,2,'correct');
    assert.equal(await page.locator('#field').inputValue(),'correct');
    await BrowserController.prototype.typeMark.call(controller,3,'B');
    assert.equal(await page.locator('select').inputValue(),'B');
    await page.locator('#target').evaluate(el=>el.remove());
    await assert.rejects(BrowserController.prototype.clickMark.call(controller,1),/stale/);
    assert.equal(await page.evaluate(()=>(window as any).clicked),'target');
  } finally {await browser.close();}
});
