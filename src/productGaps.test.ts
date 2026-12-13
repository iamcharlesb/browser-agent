import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { designMode, designContract } from './designIntent';
import { generateReferencedImage, referenceImageSize } from './imageGeneration';
import { loadAgentProfile } from './agentProfile';
import OpenAI from 'openai';

test('clone intent preserves reference geometry and output format without treating code cloning as design',()=>{
  for(const task of ['Clone this design https://example.test/post','clone this one https://www.instagram.com/p/DdO0nCRiSfW/?img_index=1','I dont need a different templae bro, the same format and just the clone of that design','Reproduce this screenshot']) assert.equal(designMode(task),'clone');
  for(const task of ['git clone https://example.test/repo','Clone a JavaScript object','Copy this email in the same format']) assert.equal(designMode(task),undefined);
  assert.match(designContract('clone'),/actual reference pixels/);
  assert.match(designContract('clone'),/PNG stays an image/);
});
test('reference generation sends source pixels to image edit and never silently falls back to generation',async()=>{
  let edited:any,generated=false;
  const client={images:{edit:async(body:any)=>{edited=body;return{data:[]}},generate:async()=>{generated=true;return{data:[]}}}} as unknown as OpenAI;
  const bytes=Buffer.from('source reference pixels');
  await generateReferencedImage(client,{prompt:'Clone the supplied website screenshot',model:'configured-image-model',size:'auto',quality:'high',preserveLayout:true,reference:{bytes,filename:'reference.png',mime:'image/png'}});
  assert.equal(Buffer.from(await edited.image.arrayBuffer()).toString(),bytes.toString());
  assert.match(edited.prompt,/Do not redesign/);assert.equal(generated,false);
  await assert.rejects(generateReferencedImage(client,{prompt:'clone',model:'configured-image-model',size:'auto',quality:'high',preserveLayout:true}),/actual reference image/);
});
test('Pilo has a registered independent operating profile',()=>{
  const profile=loadAgentProfile({profileId:'pilo-companion',botName:'My assistant',task:'Build a website',root:join(__dirname,'..')});
  assert.match(profile.instructions,/independent general assistant/);
  assert.match(profile.instructions,/does not transfer ownership/);
  const seo = loadAgentProfile({profileId:'pilo-companion',skillId:'SEO_Specialist',botName:'Pilo',task:'Write a report',root:join(__dirname,'..')});
  assert.match(seo.instructions,/SKILL: SEO Specialist/);
  assert.match(seo.instructions,/Search Console evidence/);
  assert.ok(seo.selected.includes('seo'));
});

test('Pilo ownership, closed huddle members, drafts and reopening remain isolated',async()=>{
  const browser=await chromium.launch({headless:true});
  const submissions:any[]=[];
  try{
    const page=await browser.newPage({viewport:{width:1440,height:1000}});
    await page.addInitScript(()=>{
      if(localStorage.getItem('productGapSeed'))return;
      localStorage.setItem('productGapSeed','1');
      localStorage.setItem('agentFireworksAgentsV2',JSON.stringify([
        {id:'pilo-companion',profileId:'pilo-companion',name:'Pilo',isCompanion:true,transcript:[{role:'user',html:'Pilo private context'},{role:'agent',html:'Pilo owns this conversation'}, {role:'agent',cls:'step-feed',html:'<ol class="run-plan"><li>Review three profiles</li></ol><details class="step-details" open><summary><span class="step-summary-latest">View: https://example.test/ | Scope: current page | Found: true</span></summary><div class="step-items-list"><div class="step-item">Inspection evidence</div></div></details>'}]},
        {id:'seo',name:'SEO Specialist',description:'SEO',transcript:[{role:'user',html:'SEO private context'}]},
        {id:'founder',profileId:'founder-operator',name:'Founder Operator',transcript:[{role:'user',html:'Founder private context'}]},
        {id:'team',kind:'huddle',name:'Huddle: continuity',participantIds:['seo','founder'],transcript:[]}
      ]));localStorage.setItem('openBotsSelectedBot','founder');
    });
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());if(url.hostname!=='localhost')return route.abort();
      if(url.pathname.startsWith('/api/')){
        if(url.pathname==='/api/skills')return route.fulfill({json:{skills:[{id:'SEO_Specialist',name:'SEO Specialist'}]}});
        if(route.request().method()==='POST'&&url.pathname==='/api/run')submissions.push(route.request().postDataJSON());
        return route.fulfill({contentType:'application/json',body:JSON.stringify({isRunning:false,models:[],schedules:[],events:[],jobs:[],workflows:[],suggestions:[],user:null})});
      }
      const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
      if(!/^(index.html|botCharacterArtwork.js|botCharacters.js|botCharacters.css|browserRuntime.js|botCatalog.js|marketingBot.js|uiState.js|responseMarkdown.js|runStream.js)$/.test(name))return route.abort();
      return route.fulfill({contentType:name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html',body:await readFile(join(__dirname,'..','static',name))});
    });
    await page.goto('http://localhost:8899/');
    await page.locator('#pilo-companion-row').click();
    assert.equal(await page.locator('#chip-name').textContent(),'Pilo');
    const activity = page.locator('.step-details');
    assert.equal(await activity.getAttribute('open'), null);
    assert.equal(await activity.locator('.run-plan').isVisible(), false);
    assert.equal(await activity.locator('.step-summary-latest').innerText(), 'Reading the page');
    assert.equal(await page.locator('.message:has(.step-details) .msg-feedback').isVisible(), false);
    await activity.locator('summary').click();
    assert.equal(await activity.locator('.run-plan').isVisible(), true);
    assert.match(await activity.innerText(), /Inspection evidence/);
    await activity.locator('summary').click();

    assert.match(await page.locator('#messages').innerText(),/Pilo private context/);
    assert.doesNotMatch(await page.locator('#messages').innerText(),/SEO private|Founder private/);
    await page.locator('#prompt').fill('Pilo unfinished draft');
    await page.locator('#toggle-sidebar-btn').click();
    await page.locator('[data-agent-id="founder"] .agent-delete').click();
    const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('agentFireworksAgentsV2')||'[]'));
    assert.equal(stored.find((a:any)=>a.id==='founder').sidebarHidden,true);
    assert.equal(stored.find((a:any)=>a.id==='founder').transcript[0].html,'Founder private context');
    assert.equal(await page.locator('#agent-list [data-agent-id="founder"]').count(),0);
    await page.locator('[data-agent-id="team"]').click();
    assert.match(await page.locator('#huddle-members').innerText(),/Founder Operator/);
    assert.doesNotMatch(await page.locator('#huddle-members').innerText(),/Unavailable/);
    await page.locator('#pilo-companion-row').click();
    assert.equal(await page.locator('#prompt').inputValue(),'Pilo unfinished draft');
    await page.reload();await page.locator('#pilo-companion-row').click();
    assert.match(await page.locator('#messages').innerText(),/Pilo private context/);
    assert.equal(await page.locator('#prompt').inputValue(),'Pilo unfinished draft');
    assert.equal(await page.locator('#learn-mode-button, #schedule-button').count(), 0);
    const label=page.locator('.connect-label');
    assert.equal(await label.evaluate(e=>getComputedStyle(e).whiteSpace),'nowrap');
    await page.locator('#new-agent-button').click();
    assert.equal(await page.locator('#prompt').inputValue(),'');
    assert.doesNotMatch(await page.locator('#messages').innerText(),/Pilo private context/);
    await page.locator('#workspace-nav-toggle').click();
    await page.locator('#rail-army-btn').click();
    await page.locator('#pilo-skill-select').selectOption('SEO_Specialist');
    await page.locator('#pilo-skill-apply').click();
    await page.locator('#prompt').fill('SEO Specialist: explain title tags in this chat');
    await page.locator('#composer-form').evaluate((e:HTMLFormElement)=>e.requestSubmit());
    await page.waitForFunction(()=>document.querySelector('#chip-name')?.textContent==='Pilo');
    assert.equal(await page.locator('#chip-name').textContent(),'Pilo','mentioning a specialist cannot switch ownership');
    assert.equal(submissions.length,1);
    assert.equal(submissions[0].botName,'Pilo');
    assert.equal(submissions[0].profileId,'pilo-companion');
    assert.match(submissions[0].conversationId,/^pilo-chat-/);
    assert.equal(submissions[0].skillId,'SEO_Specialist');
    assert.deepEqual(submissions[0].workspaceBots,[]);
    assert.doesNotMatch(JSON.stringify(submissions[0].conversationTurns),/Pilo private context|SEO private context/);
    await page.locator('#pilo-companion-row').click();
    assert.equal(await page.locator('#prompt').inputValue(),'Pilo unfinished draft');
    await page.evaluate(() => {
      document.documentElement.classList.add("desktop-mac");
      document.querySelector("#app")!.classList.add("sidebar-collapsed");
    });
    await page.locator("#pane-collapse-btn").click();
    assert.equal(await page.locator("#toggle-browser-btn, #pane-tab-browser").count(),0);
    const nextTab = (url:string) => page.waitForRequest(req => req.url().endsWith("/api/login/input") &&
      req.method() === "POST" && req.postDataJSON().type === "new_tab" && req.postDataJSON().url === url, {timeout:4000});
    const blank = nextTab("about:blank");
    await page.locator("#pane-new-tab-btn").click();
    await page.locator('[data-launch="browser"]').click();
    await blank;
    assert.equal(await page.locator("#browser-address").isVisible(), true);
    await page.locator("#pane-new-tab-btn").click();
    const example = "https://www.instagram.com/example.test/?a=1&b=2";
    await page.locator("#launcher-search-input").fill(example);
    const opened = nextTab(example);
    await page.locator("#launcher-search-input").press("Enter");
    await opened;
    await page.locator("#pane-new-tab-btn").click();
    assert.equal(await page.locator("#launcher-search-input").inputValue(),"");
    await page.locator('[data-launch="browser"]').click();
    assert.equal(await page.locator("#pane-collapse-btn").getAttribute("aria-expanded"), "true");
    await page.locator("#pane-collapse-btn").click();
    assert.equal(await page.locator("#browser-panel").isVisible(),false);
    await page.locator("#pane-collapse-btn").click();
    for (const width of [1435,1100]) {
      await page.setViewportSize({width,height:850});
      await page.waitForFunction(() => {
        const panel = document.querySelector("#browser-panel")!.getBoundingClientRect();
        const header = document.querySelector("#topbar #workspace-pane-bar")?.getBoundingClientRect();
        return header && panel.width > window.innerWidth * 0.55 && Math.abs(header.left-panel.left)<1;
      }, undefined, {timeout:3000});
    }
    for (const collapsed of [true, false]) {
      await page.evaluate(value => document.querySelector("#app")!.classList.toggle("sidebar-collapsed", value), collapsed);
      const actions = page.locator("#sidebar-actions button");
      assert.equal(await actions.count(), 4);
      await page.waitForFunction(() => Array.from(document.querySelectorAll("#sidebar-actions button")).every(button => {
        const rect = button.getBoundingClientRect();
        const sidebar = document.querySelector("#sidebar")!.getBoundingClientRect();
        return rect.width >= 28 && rect.left >= sidebar.left && rect.right <= sidebar.right && rect.bottom <= innerHeight;
      }), undefined, {timeout:3000});
      assert.equal(await page.locator("#profile-name").isVisible(), !collapsed);
    }
    assert.equal(await page.locator("#topbar #toggle-terminal-btn, #topbar #pane-collapse-btn").count(), 2);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('openBotsDeletedIds')||'[]').includes('founder')),false);
  }finally{await browser.close()}
});

test('faithful image output keeps source aspect ratio using configured provider constraints',()=>{
  const b=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(b);b.writeUInt32BE(962,16);b.writeUInt32BE(1206,20);
  assert.equal(referenceImageSize(b,16,655360,8294400,3840),'960x1200');
  assert.equal(referenceImageSize(Buffer.from('not an image'),16,655360,8294400,3840),undefined);
});

test('credit exhaustion has a clear provider action and cannot be mistaken for transient rate limiting',async()=>{
 const {isCreditExhausted,creditExhaustedSummary}=await import('./modelFailure');
 assert.equal(isCreditExhausted({status:429,message:'429 You have no credits remaining.'}),true);
 assert.equal(isCreditExhausted({code:'insufficient_quota',message:'Quota exceeded'}),true);
 assert.equal(isCreditExhausted({status:429,message:'Rate limit reached, try later'}),false);
 assert.match(creditExhaustedSummary('configured-model'),/Add credits/);
 assert.match(creditExhaustedSummary('configured-model'),/conversation and existing artifacts are preserved/);
});

test('compound campaigns expose complementary skills while explicit choices stay scoped', () => {
  const input = {profileId:'pilo-companion',botName:'Pilo',task:'Marketing campaign for Instagram growth and LinkedIn posts'};
  const profile = loadAgentProfile(input);
  assert.match(profile.instructions,/SKILL: Instagram Follower Growth/);
  assert.match(profile.instructions,/LinkedIn_Growth/);
  const explicit = loadAgentProfile({...input,skillId:'Marketing'});
  assert.match(explicit.instructions,/SKILL: Marketing/);
  assert.doesNotMatch(explicit.instructions,/LinkedIn_Growth/);
});
