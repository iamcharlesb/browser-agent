import test from 'node:test';
import assert from 'node:assert/strict';
import {AgentOrchestrator} from './promptLoop';
import type {BrowserController} from './browserController';
const state={url:'https://fixture.test/',title:'Fixture view',screenshotB64:'',elements:[],pageText:'Visible fixture',stateHash:'fixture',requiresHumanVerification:false,capturedAt:1};
for(const engine of ['cheap','openai-sdk'] as const)test(`${engine} acquires the existing browser after the model chooses a tool for an implicit task`,async()=>{
 let calls=0,acquired=0,tabReads=0;
 const standby={isStarted:false,currentUrl:()=> 'about:blank'} as BrowserController;
 const attached={isStarted:true,currentUrl:()=>state.url,getTabs:async()=>{tabReads++;return [{index:0,title:state.title,url:state.url,active:true}];},captureState:async()=>state} as unknown as BrowserController;
 const fetch:typeof globalThis.fetch=async()=>{
  calls++;
  const message=calls===1?{role:'assistant',content:null,tool_calls:[{id:'inspect',type:'function',function:{name:'list_tabs',arguments:'{}'}}]}:{role:'assistant',content:'Observed the existing fixture view through the browser tool.'};
  return new Response(JSON.stringify({id:'fixture',object:'chat.completion',created:1,model:'fixture',choices:[{index:0,message,finish_reason:calls===1?'tool_calls':'stop'}]}),{status:200,headers:{'content-type':'application/json'}});
 };
 const agent=new AgentOrchestrator({task:'Do the next item.',model:'ollama:fixture',agentEngine:engine,interactionMode:'act',browser:standby,fetch,onRequestBrowser:async()=>{acquired++;return attached;},maxSteps:5});
 const result=await agent.run();
 assert.equal(result.success,true,result.summary);assert.equal(acquired,1);assert.equal(tabReads,1);
});
test('a busy browser is an observed resource conflict and does not touch the other run’s page',async()=>{
 let touched=0;
 const agent:any=new AgentOrchestrator({task:'Do the next item.',model:'local-engine',interactionMode:'act',browser:{isStarted:false,start:async()=>{touched++;}} as any,onRequestBrowser:async()=>{throw new Error('The shared browser is in use by another run.');}});
 const result=await agent.prepareBrowser('list_tabs');
 assert.equal(result.ok,false);assert.match(result.message,/in use/);assert.equal(touched,0);
});

test('parallel read tools share one pending browser acquisition',async()=>{
 let acquired=0;
 const attached={isStarted:true} as BrowserController;
 const agent:any=new AgentOrchestrator({task:'Do the next item.',model:'local-engine',interactionMode:'act',browser:{isStarted:false} as any,onRequestBrowser:async()=>{acquired++;await Promise.resolve();return attached;}});
 assert.deepEqual(await Promise.all([agent.prepareBrowser('list_tabs'),agent.prepareBrowser('list_tabs')]),[null,null]);
 assert.equal(acquired,1);
});
