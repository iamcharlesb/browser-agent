import test from "node:test";
import assert from "node:assert/strict";
import { AgentOrchestrator } from "./promptLoop";
import { BrowserController } from "./browserController";

for(const agentEngine of ['cheap','openai-sdk'] as const) for(const api of ['chat','responses'] as const) for(const interactionMode of ['chat','browse','act','turbo'] as const){
 test(`${agentEngine}/${api}/${interactionMode} honors JSON-only instructions over conversational style`,async()=>{
  let calls=0;
  const fetch:typeof globalThis.fetch=async(_input,init)=>{
   calls++;
   if(calls===2){assert.match(String(init?.body),/valid JSON only/);assert.doesNotMatch(String(init?.body),/A lead paragraph/);}
   const text=calls===1?'A lead paragraph. {"status":"ready"}':'```json\n{"status":"ready"}\n```';
   const body=api==='responses'?{id:`r${calls}`,object:'response',status:'completed',output:[{type:'message',id:`m${calls}`,role:'assistant',status:'completed',content:[{type:'output_text',text}]}]}:{id:`r${calls}`,object:'chat.completion',choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:text}}]};
   return new Response(JSON.stringify(body),{headers:{'content-type':'application/json'}});
  };
  const result=await new AgentOrchestrator({task:'Return only JSON with status set to ready.',agentEngine,interactionMode,model:api==='responses'?'gpt-6-luna':'ollama:format-contract',apiKey:'test-key',fetch,browser:{isStarted:false} as BrowserController,maxSteps:5,maxApiRetries:1}).run();
  assert.equal(result.success,true,result.summary);assert.deepEqual(JSON.parse(result.summary),{status:'ready'});assert.equal(calls,2);
 });
}
