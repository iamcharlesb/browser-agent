import test from "node:test";
import assert from "node:assert/strict";
import { explicitToolObligations, missingToolObligation } from "./toolObligations";
import { AgentOrchestrator } from "./promptLoop";
import { BrowserController } from "./browserController";

test("explicit tools need receipts, across arbitrary tool names", () => {
  const tools = ["calculate", "workspace_file", "inspect_view"];
  assert.deepEqual(explicitToolObligations("Use calculate to multiply. Then call `workspace_file` to save.", tools), ["calculate", "workspace_file"]);
  assert.match(missingToolObligation("Use inspect_view to verify the account", tools, new Set())!, /inspect_view/);
  assert.equal(missingToolObligation("Use calculate to multiply", tools, new Set(["calculate"])), null);
  assert.equal(missingToolObligation("Use absent_tool", tools, new Set()), null);
});

test("negative, optional and explanatory tool mentions do not force actions", () => {
  for (const request of ["Do not use calculate", "Never call calculate", "If needed, use calculate", "You may use calculate", "Explain how to use calculate", "Use calculate or mental arithmetic", "Use calculate if necessary"]) {
    assert.deepEqual(explicitToolObligations(request, ["calculate"]), [], request);
  }
});

for (const agentEngine of ["cheap", "openai-sdk"] as const) for (const api of ["chat", "responses"] as const) for (const interactionMode of ["chat", "browse", "act", "turbo"] as const) {
  test(`${agentEngine}/${api}/${interactionMode} rejects a plausible answer that skipped a required tool and recovers`, async () => {
    let calls = 0;
    const fetch: typeof globalThis.fetch = async (_input, init) => {
      calls++;
      const body = JSON.parse(String(init?.body));
      const operating=api==='responses'?body.instructions:body.messages.filter((item:any)=>item.role==='system');
      assert.doesNotMatch(JSON.stringify(operating),/UNVERIFIED_HISTORY_SENTINEL/);
      if(!body.previous_response_id) assert.match(JSON.stringify(body),/UNVERIFIED_HISTORY_SENTINEL/);
      if (calls === 2) {
        assert.match(JSON.stringify(body), /explicitly requires calculate/);
        const history=body.messages||body.input||[];
        assert.equal(history.some((item:any)=>item.role==='assistant'&&JSON.stringify(item).includes('513')),false,"Rejected answers must not be replayed as assistant context");
      }
      const reply = api === "responses"
        ? {id:`r${calls}`,object:"response",status:"completed",output:calls === 2
          ? [{type:"function_call",id:"fc2",call_id:"c2",name:"calculate",arguments:'{"expression":"19*27"}'}]
          : [{type:"message",id:`m${calls}`,role:"assistant",status:"completed",content:[{type:"output_text",text:"513"}]}]}
        : {id:`r${calls}`,object:"chat.completion",choices:[{index:0,finish_reason:calls === 2 ? "tool_calls" : "stop",message:calls === 2
          ? {role:"assistant",content:null,tool_calls:[{id:"c2",type:"function",function:{name:"calculate",arguments:'{"expression":"19*27"}'}}]}
          : {role:"assistant",content:"513"}}]};
      return new Response(JSON.stringify(reply),{headers:{"content-type":"application/json"}});
    };
    const result = await new AgentOrchestrator({task:"Use calculate to compute 19*27. Reply only with the numeric result.",collaborationContext:"UNVERIFIED_HISTORY_SENTINEL: a previous assistant claimed the answer was zero.",agentEngine,interactionMode,model:api === "responses" ? "gpt-6-luna" : "ollama:contract-test",apiKey:"test-key",fetch,browser:{isStarted:false} as BrowserController,maxSteps:8}).run();
    assert.equal(result.success,true,result.summary);
    assert.match(result.summary,/513/);
    assert.equal(calls,3);
  });
}
