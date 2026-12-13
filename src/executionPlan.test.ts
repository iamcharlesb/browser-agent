import test from 'node:test';
import assert from 'node:assert/strict';
import {ExecutionPlan} from './executionPlan';

test('a blocked report leaves independent page analysis actionable until it is executed',()=>{
 const plan=new ExecutionPlan();
 plan.update([{id:'report',action:'Inspect Search Console',status:'blocked',evidence:'Connected browser shows a sign-in page'},{id:'page',action:'Audit the public target page',status:'in_progress'}]);
 assert.deepEqual(plan.unfinished(),['Audit the public target page']);
 assert.throws(()=>plan.update([{id:'page',action:'Audit the public target page',status:'completed'}]),/evidence/);
 assert.deepEqual(plan.unfinished(),['Audit the public target page'],'invalid updates preserve the prior plan');
 plan.update([{id:'report',action:'Inspect Search Console',status:'blocked',evidence:'Sign-in required'},{id:'page',action:'Audit the public target page',status:'completed',evidence:'Read target HTML and recorded title, headings and CTA findings'}]);
 assert.deepEqual(plan.unfinished(),[]);
});

test('the real orchestration loop rejects an unfinished plan and continues to execute its action',async t=>{
 const {AgentOrchestrator}=await import('./promptLoop');
 const previous=process.env.BROWSER_AGENT_MODELS_JSON;
 process.env.BROWSER_AGENT_MODELS_JSON=JSON.stringify([{id:'plan-test-model',provider:'openai',api:'responses'}]);
 t.after(()=>{if(previous===undefined)delete process.env.BROWSER_AGENT_MODELS_JSON;else process.env.BROWSER_AGENT_MODELS_JSON=previous});
 let calls=0;const steps:string[]=[];
 const fetch:typeof globalThis.fetch=async()=>{
  calls++;
  const actions=[['update_plan',{steps:[{id:'calculate',action:'Verify the total',status:'in_progress'}]}],['finish_task',{summary:'I can calculate the total.',success:true}],['calculate',{expression:'17*23'}],['update_plan',{steps:[{id:'calculate',action:'Verify the total',status:'completed',evidence:'calculate returned 391'}]}],['finish_task',{summary:'Verified total: 391',success:true}]];
  const [name,input]=actions[calls-1];
  return Response.json({id:'plan-'+calls,output:[{type:'function_call',call_id:'call-'+calls,name,arguments:JSON.stringify(input)}],usage:{input_tokens:1,output_tokens:1,total_tokens:2}});
 };
 const result=await new AgentOrchestrator({task:'Verify the total with available tools',botName:'Pilo',model:'plan-test-model',apiKey:'test-key',fetch,agentEngine:'openai-sdk',browser:{isStarted:false} as any,interactionMode:'chat',maxSteps:8,onEvent:e=>{if(e.type==='step'&&e.ok)steps.push(String(e.toolName))}}).run();
 assert.equal(result.success,true);
 assert.ok(steps.includes('calculate'));
 assert.equal(calls,5);
 assert.match(result.summary,/391/);
});

test('website cloning moves from research to artifact creation without disabling later repairs',async()=>{
 const {AgentOrchestrator}=await import('./promptLoop');
 const agent:any=new AgentOrchestrator({task:'Clone the website from https://www.instagram.com/p/reference/',botName:'Pilo',model:'local-engine',browser:{isStarted:false} as any});
 for(let i=0;i<6;i++)agent.emit({type:'step',ok:true,toolName:'fetch_url'});
 const limited=await agent.executeBrowserAwareTool('web_search',{query:'one more tennis picture'});
 assert.equal(limited.ok,false);assert.match(limited.message,/create_document now/);
 agent.emit({type:'step',ok:true,toolName:'create_document'});
 assert.equal(agent.designArtifactCreated,true);
});

test('a partial replacement cannot silently discard an independent deliverable', () => {
  const plan = new ExecutionPlan();
  const draft = {id:'draft',action:'Draft campaign copy',status:'in_progress'};
  plan.update([draft,{id:'measure',action:'Define conversion tracking',status:'pending'}]);
  assert.throws(() => plan.update([draft]), /measure/);
  assert.match(plan.checkpoint(), /Define conversion tracking/);
});

test('a blocked personal task retains completed work without a successful receipt', async () => {
  const {AgentOrchestrator} = await import('./promptLoop');
  const agent:any = new AgentOrchestrator({task:'Check availability and draft an invite',botName:'Pilo',model:'local-engine',browser:{isStarted:false} as any});
  agent.executionPlan.update([
    {id:'calendar',action:'Check availability',status:'blocked',evidence:'Calendar requires sign-in'},
    {id:'invite',action:'Draft invite',status:'completed',evidence:'Draft included below'}
  ]);
  const result = agent.finish({success:true, summary:'Draft invite for Friday', stepsTaken:2, elapsedSeconds:1});
  assert.equal(result.success,false);
  assert.match(result.summary,/Draft invite/);
  assert.match(result.summary,/Calendar requires sign-in/);
});
