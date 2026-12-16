import test from "node:test";
import assert from "node:assert/strict";
import {retainToolRounds,focusedPageText} from "./requestContext";
import {type ContextMessage} from "./contextBudget";

test('rolling history preserves task constraints, system rules, and complete parallel tool batches',()=>{
 const items:ContextMessage[]=[{role:'system',content:'Approval gate remains authoritative.'},{role:'user',content:'TASK: Find 10 handles. Do not follow or message anyone.'}];
 for(let round=0;round<20;round++) {
  const ids=[round+'a',round+'b'];
  items.push({role:'assistant',tool_calls:ids.map(id=>({id,type:'function',function:{name:'fetch_url',arguments:'{}'}}))});
  for(const id of ids)items.push({role:'tool',tool_call_id:id,content:'source '+id+' '+ 'evidence '.repeat(500)});
  items.push({role:'user',content:'Latest browser observation '+round});
 }
 const result=retainToolRounds(items,2);
 assert.ok(result.after<result.before*.2);
 assert.equal(items[1].content,'TASK: Find 10 handles. Do not follow or message anyone.');
 assert.equal(items.filter(i=>i.role==='assistant').length,2);
 const calls=new Set(items.flatMap(i=>Array.isArray(i.tool_calls)?i.tool_calls.map((c:any)=>c.id):[]));
 for(const item of items.filter(i=>i.role==='tool'))assert.ok(calls.has(item.tool_call_id));
 assert.match(String(items.at(-1)?.content),/19/);
 assert.equal(retainToolRounds(items,2).removedMessages,0);
});

test('Responses batches retain every parallel call and output without orphaning call IDs',()=>{
 const items:ContextMessage[]=[{role:'user',content:'TASK: read sources only'}];
 for(let round=0;round<6;round++) {
  items.push({type:'reasoning',id:round+'reason',summary:[]});
  for(const n of ['a','b'])items.push({type:'function_call',call_id:round+n,name:'fetch_url',arguments:'{}'});
  for(const n of ['a','b'])items.push({type:'function_call_output',call_id:round+n,output:'evidence '+round+n});
 }
 retainToolRounds(items,2);
 const ids=new Set(items.filter(i=>i.type==='function_call').map(i=>i.call_id));
 assert.equal(ids.size,4);
 assert.deepEqual(items.filter(i=>i.type==='reasoning').map(i=>i.id),['4reason','5reason']);
 for(const item of items.filter(i=>i.type==='function_call_output'))assert.ok(ids.has(item.call_id));
 assert.equal(items[0].content,'TASK: read sources only');
});

test('page excerpts rank task evidence while retaining account, challenge, and action outcomes',()=>{
 const page=['Bay Area directory','Directory navigation','Services',...Array.from({length:200},(_,i)=>'Unrelated restaurant listing '+i),
 'Signed in as @magicsite.ai','Plumbing service in San Jose https://plumber.test/',
 'Following confirmed for @local_plumber','Challenge: action restricted; stop.','Footer','Contact'].join('\n');
 const excerpt=focusedPageText(page,'Find San Jose plumbing service',800);
 assert.ok(excerpt.length<page.length*.4);
 for(const text of ['@magicsite.ai','https://plumber.test/','Following confirmed','action restricted'])assert.ok(excerpt.includes(text));
 assert.match(excerpt,/query-focused page excerpt/);
 assert.equal(focusedPageText('Short full page','anything',100),'Short full page');
});

test('pinned task and safety instructions remain exact through request preparation',async()=>{
 const {AgentOrchestrator}=await import('./promptLoop');
 const task='Find 10 Bay Area Instagram handles. Do not follow anyone. Save exact source URLs.';
 const agent:any=new AgentOrchestrator({task,model:'local-engine',botName:'Pilo',browser:{isStarted:false} as any});
 agent.appendObservation(1,true,null,[],null,null,null);
 assert.ok(String(agent.messages[0].content).includes(task));
 assert.match(agent.systemPrompt,/CURRENT RUNTIME AUTHORIZATION/);
 assert.doesNotMatch(agent.systemPrompt,/SEO MEASUREMENT:/);
 assert.ok(!agent.toolsForModel.some((t:any)=>t.function.name==='generate_image'));
 assert.ok(agent.toolsForModel.some((t:any)=>t.function.name==='workspace_file'));
});
