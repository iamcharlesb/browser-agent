const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const html=readFileSync(join(__dirname,'../static/index.html'),'utf8');
test('sidebar budget renders partial estimates, configured balances, and refresh failures',async()=>{
 const elements=new Map();const element=id=>{if(!elements.has(id))elements.set(id,{textContent:'',innerHTML:'',hidden:false,value:0,setAttribute(){},appendChild(){}});return elements.get(id);};
 let data={totalTokens:4000,totalEstimatedCostUsd:2,byModel:[],budget:{estimateComplete:false,unpricedTokens:3000,limitUsd:10,usedPercent:null,remainingUsd:null}};
 let fail=false;
 const sandbox={document:{getElementById:element,createElement:()=>({})},fetch:()=>fail?Promise.reject(new Error('offline')):Promise.resolve(data),readResponse:r=>r,esc:s=>s};
 const start=html.indexOf('  function formatCost('),end=html.indexOf('  function loadBotMemory()',start);
 vm.runInNewContext(html.slice(start,end)+'\nthis.loadUsage=loadUsage;',sandbox);
 const refresh=async()=>{sandbox.loadUsage();await new Promise(resolve=>setImmediate(resolve));};
 await refresh();assert.match(element('sidebar-budget-spend').textContent,/≥/);assert.equal(element('sidebar-budget-meter').hidden,true);
 assert.match(element('sidebar-budget-detail').textContent,/pricing missing/);
 data.budget={estimateComplete:true,unpricedTokens:0,limitUsd:10,usedPercent:20,remainingUsd:8};
 await refresh();assert.equal(element('sidebar-budget-meter').value,20);assert.equal(element('sidebar-budget-meter').hidden,false);
 assert.match(element('sidebar-budget-detail').textContent,/8.00 remaining/);
 fail=true;await refresh();assert.equal(element('sidebar-budget-spend').textContent,'Unavailable');assert.equal(element('sidebar-budget-meter').hidden,true);
});
test('inline application scripts parse after budget changes',()=>{
 for(const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
  if(/\bsrc=|application\/ld\+json/.test(match[1]))continue;
  new vm.Script(match[2]);
 }
});
