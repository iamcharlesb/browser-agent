import test from "node:test";
import assert from "node:assert/strict";
import OpenAI from "openai";
import { runWithNativeAgentRunner } from "./nativeAgentRunner";

test("nativeAgentRunner executes Chat Completions tool loop (Ollama / compatible) without @openai/agents", async () => {
  let turn = 0;
  const mockFetch: typeof fetch = async () => {
    turn += 1;
    const payload =
      turn === 1
        ? {
            id: "chatcmpl_1",
            object: "chat.completion",
            created: 1,
            model: "qwen2.5-coder",
            choices: [
              {
                index: 0,
                finish_reason: "tool_calls",
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "call_local_1",
                      type: "function",
                      function: { name: "read_status", arguments: JSON.stringify({ target: "repo" }) }
                    }
                  ]
                }
              }
            ],
            usage: { prompt_tokens: 15, completion_tokens: 8, total_tokens: 23 }
          }
        : {
            id: "chatcmpl_2",
            object: "chat.completion",
            created: 2,
            model: "qwen2.5-coder",
            choices: [
              {
                index: 0,
                finish_reason: "stop",
                message: { role: "assistant", content: "Status verified: healthy" }
              }
            ],
            usage: { prompt_tokens: 30, completion_tokens: 6, total_tokens: 36 }
          };
    return new Response(JSON.stringify(payload), { headers: { "content-type": "application/json" } });
  };

  const usages: number[] = [];
  const client = new OpenAI({ apiKey: "local-ollama", baseURL: "http://127.0.0.1:11434/v1", fetch: mockFetch });
  const outcome = await runWithNativeAgentRunner({
    botName: "Ollama Coder",
    systemPrompt: "Verify status.",
    initialUserPrompt: "Check repo status",
    model: "qwen2.5-coder",
    apiKey: "local-ollama",
    useResponses: false,
    openAIClient: client,
    maxSteps: 5,
    tools: [
      {
        type: "function",
        function: {
          name: "read_status",
          description: "Read status",
          parameters: { type: "object", properties: { target: { type: "string" } } }
        }
      }
    ],
    shouldAbort: () => false,
    onUsage: (u) => usages.push(u.totalTokens),
    onToolCall: async (name, input) => {
      assert.equal(name, "read_status");
      assert.equal(input.target, "repo");
      return { output: "healthy" };
    }
  });

  assert.equal(outcome.success, true);
  assert.equal(outcome.summary, "Status verified: healthy");
  assert.deepEqual(usages, [23, 36]);
});

test("nativeAgentRunner enforces maxSteps circuit breaker and premature-finish retry", async () => {
  let turn = 0;
  const mockFetch: typeof fetch = async () => {
    turn += 1;
    const payload = {
      id: `chatcmpl_${turn}`,
      object: "chat.completion",
      created: turn,
      model: "llama3.2",
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          message: { role: "assistant", content: turn === 1 ? "Draft reply" : "Verified final reply" }
        }
      ]
    };
    return new Response(JSON.stringify(payload), { headers: { "content-type": "application/json" } });
  };

  const client = new OpenAI({ apiKey: "local-ollama", baseURL: "http://127.0.0.1:11434/v1", fetch: mockFetch });
  let checks = 0;
  const outcome = await runWithNativeAgentRunner({
    botName: "Verifier",
    systemPrompt: "Be thorough.",
    initialUserPrompt: "Finish",
    model: "llama3.2",
    apiKey: "local-ollama",
    useResponses: false,
    openAIClient: client,
    maxSteps: 4,
    tools: [],
    shouldAbort: () => false,
    checkPrematureFinish: (text) => {
      checks += 1;
      return checks === 1 && text === "Draft reply" ? "Verify before finishing." : null;
    },
    onToolCall: async () => ({ output: "" })
  });

  assert.equal(outcome.success, true);
  assert.equal(outcome.summary, "Verified final reply");
  assert.equal(checks, 2);
});

test("nativeAgentRunner rejects malformed JSON tool arguments without invoking handler", async () => {
  let turn = 0;
  let handlerCalled = false;
  const mockFetch: typeof fetch = async () => {
    turn += 1;
    const payload =
      turn === 1
        ? {
            id: "chatcmpl_bad_args",
            object: "chat.completion",
            created: 1,
            model: "llama3.2",
            choices: [
              {
                index: 0,
                finish_reason: "tool_calls",
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "call_bad",
                      type: "function",
                      function: { name: "finish_task", arguments: "{truncated-json" }
                    }
                  ]
                }
              }
            ]
          }
        : {
            id: "chatcmpl_recover",
            object: "chat.completion",
            created: 2,
            model: "llama3.2",
            choices: [
              {
                index: 0,
                finish_reason: "stop",
                message: { role: "assistant", content: "Recovered cleanly" }
              }
            ]
          };
    return new Response(JSON.stringify(payload), { headers: { "content-type": "application/json" } });
  };

  const client = new OpenAI({ apiKey: "local-ollama", baseURL: "http://127.0.0.1:11434/v1", fetch: mockFetch });
  const outcome = await runWithNativeAgentRunner({
    botName: "Safe Runner",
    systemPrompt: "Be safe.",
    initialUserPrompt: "Run",
    model: "llama3.2",
    apiKey: "local-ollama",
    useResponses: false,
    openAIClient: client,
    maxSteps: 4,
    tools: [
      {
        type: "function",
        function: { name: "finish_task", description: "Finish", parameters: { type: "object", properties: {} } }
      }
    ],
    shouldAbort: () => false,
    onToolCall: async () => {
      handlerCalled = true;
      return { output: "should not run" };
    }
  });

  assert.equal(handlerCalled, false);
  assert.equal(outcome.success, true);
  assert.equal(outcome.summary, "Recovered cleanly");
});

test("nativeAgentRunner throws on failed or incomplete Responses API status", async () => {
  const mockFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        id: "resp_failed",
        status: "failed",
        error: { message: "Upstream model failure" },
        output: []
      }),
      { headers: { "content-type": "application/json" } }
    );

  const client = new OpenAI({ apiKey: "test-key", fetch: mockFetch });
  await assert.rejects(
    () =>
      runWithNativeAgentRunner({
        botName: "Responses Bot",
        systemPrompt: "Run",
        initialUserPrompt: "Test",
        model: "gpt-5-mini",
        apiKey: "test-key",
        useResponses: true,
        openAIClient: client,
        maxSteps: 3,
        tools: [],
        shouldAbort: () => false,
        onToolCall: async () => ({ output: "" })
      }),
    /Responses API failed: Upstream model failure/
  );
});

test("nativeAgentRunner throws on truncated Chat Completions finish_reason length", async () => {
  const mockFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        id: "chatcmpl_trunc",
        object: "chat.completion",
        created: 1,
        model: "llama3.2",
        choices: [
          {
            index: 0,
            finish_reason: "length",
            message: { role: "assistant", content: "Partial unfinished answer..." }
          }
        ]
      }),
      { headers: { "content-type": "application/json" } }
    );

  const client = new OpenAI({ apiKey: "local-ollama", baseURL: "http://127.0.0.1:11434/v1", fetch: mockFetch });
  await assert.rejects(
    () =>
      runWithNativeAgentRunner({
        botName: "Truncated Bot",
        systemPrompt: "Answer fully.",
        initialUserPrompt: "Write essay",
        model: "llama3.2",
        apiKey: "local-ollama",
        useResponses: false,
        openAIClient: client,
        maxSteps: 3,
        tools: [],
        shouldAbort: () => false,
        onToolCall: async () => ({ output: "" })
      }),
    /truncated \(finish_reason: length\)/
  );
});

for (const useResponses of [true,false]) test(`selected reasoning effort reaches ${useResponses?'Responses':'Chat'} API`,async()=>{
  let sent:any;
  const client=new OpenAI({apiKey:'local-test',baseURL:'http://provider.test/v1',fetch:async(_url,init)=>{
    sent=JSON.parse(String(init?.body));
    const data=useResponses?{id:'resp',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Checked'}]}],usage:{input_tokens:1,output_tokens:1,total_tokens:2}}:{id:'chat',choices:[{message:{role:'assistant',content:'Checked'},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}};
    return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});
  }});
  await runWithNativeAgentRunner({botName:'Pilo',systemPrompt:'Verify',initialUserPrompt:'Check',model:'configured-model',apiKey:'local-test',openAIClient:client,useResponses,maxSteps:1,reasoningEffort:'high',tools:[],shouldAbort:()=>false,onToolCall:async()=>({output:'ok'})});
  assert.equal(useResponses?sent.reasoning.effort:sent.reasoning_effort,'high');
});

for(const useResponses of [true,false])test(`fresh tool pixels reach the next ${useResponses?'Responses':'Chat'} model turn`,async()=>{
  const requests:any[]=[];let imageReady=false,imagesReady=false;
  const png='data:image/png;base64,c291cmNlLXBpeGVscw==';
  const client=new OpenAI({apiKey:'local-test',baseURL:'http://provider.test/v1',fetch:async(_url,init)=>{
    requests.push(JSON.parse(String(init?.body)));const first=requests.length===1;
    const data=useResponses?{id:'resp_'+requests.length,output:first?[{type:'function_call',name:'inspect_view',call_id:'view',arguments:'{}'}]:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Inspected'}]}]}:{id:'chat_'+requests.length,choices:[{message:first?{role:'assistant',content:null,tool_calls:[{id:'view',type:'function',function:{name:'inspect_view',arguments:'{}'}}]}:{role:'assistant',content:'Inspected'},finish_reason:first?'tool_calls':'stop'}]};
    return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});
  }});
  await runWithNativeAgentRunner({botName:'Pilo',systemPrompt:'Inspect the result',initialUserPrompt:'Inspect',model:'configured-model',apiKey:'local-test',openAIClient:client,useResponses,maxSteps:3,tools:[{type:'function',function:{name:'inspect_view',description:'Inspect',parameters:{type:'object',properties:{}}}}],shouldAbort:()=>false,getLatestObservationImage:()=>imageReady?'ZnJlc2gtc2NyZWVuc2hvdA==':undefined,getLatestToolImages:()=>{if(!imagesReady)return[];imagesReady=false;return[png]},onToolCall:async()=>{imageReady=true;imagesReady=true;return{output:'Result image saved'}}});
  assert.equal(requests.length,2);const second=JSON.stringify(requests[1]);assert.match(second,/Actual visual evidence/);assert.ok(second.includes(png));assert.ok(second.includes('ZnJlc2gtc2NyZWVuc2hvdA=='));
});

for (const useResponses of [true, false]) {
  for (const answer of ["", "Finished without verification"]) {
    test(`native runner refuses ${answer || "empty replies"} (responses=${useResponses})`, async () => {
      let calls = 0;
      const client = new OpenAI({apiKey:"test", fetch:async (_url, init) => {
        calls++;
        assert.match(String(init?.body), /Draft newsletter/);
        return Response.json(useResponses ? {id:"reply",output:answer ? [{type:"message",content:[{type:"output_text",text:answer}]}] : []}
          : {choices:[{finish_reason:"stop",message:{role:"assistant",content:answer}}]});
      }});
      const outcome = await runWithNativeAgentRunner({
        botName:"Pilo",systemPrompt:"Verify",initialUserPrompt:"Continue",model:"fixture",apiKey:"test",
        useResponses,openAIClient:client,maxSteps:5,tools:[],shouldAbort:()=>false,
        getPlanCheckpoint:()=>"Draft newsletter",checkPrematureFinish:()=>"Still pending",onToolCall:async()=>({output:""})
      });
      assert.equal(outcome.success,false);
      assert.equal(outcome.terminationReason,answer ? "unverified_result" : "empty_response");
      assert.equal(calls,answer ? 3 : 1);
    });
  }
}

test("nativeAgentRunner enforces maxContextChars in Chat Completions without breaking tool pairing", async () => {
  const sentMessagesByTurn: Array<Array<{ role: string; tool_call_id?: string; tool_calls?: Array<{ id: string }> }>> = [];
  let turn = 0;
  const client = new OpenAI({
    apiKey: "local-ollama",
    baseURL: "http://127.0.0.1:11434/v1",
    fetch: async (_url, init) => {
      turn += 1;
      const body = JSON.parse(String(init?.body));
      sentMessagesByTurn.push(body.messages);
      const isFinal = turn === 5;
      const payload = isFinal
        ? {
            id: `chatcmpl_${turn}`,
            object: "chat.completion",
            created: turn,
            model: "pilo-qwen3.5-4b",
            choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "Done within budget." } }]
          }
        : {
            id: `chatcmpl_${turn}`,
            object: "chat.completion",
            created: turn,
            model: "pilo-qwen3.5-4b",
            choices: [
              {
                index: 0,
                finish_reason: "tool_calls",
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [{ id: `call_${turn}`, type: "function", function: { name: "navigate", arguments: JSON.stringify({ step: turn }) } }]
                }
              }
            ]
          };
      return new Response(JSON.stringify(payload), { headers: { "content-type": "application/json" } });
    }
  });

  const outcome = await runWithNativeAgentRunner({
    botName: "Pilo",
    systemPrompt: "Stay within context budget.",
    initialUserPrompt: "Navigate and inspect.",
    model: "pilo-qwen3.5-4b",
    apiKey: "local-ollama",
    useResponses: false,
    openAIClient: client,
    maxSteps: 6,
    maxContextChars: 2400,
    tools: [{ type: "function", function: { name: "navigate", description: "Navigate", parameters: { type: "object", properties: {} } } }],
    shouldAbort: () => false,
    onToolCall: async (_name, input) => ({ output: `step-${input.step}-` + "x".repeat(1400) })
  });

  assert.equal(outcome.success, true);
  assert.equal(outcome.summary, "Done within budget.");
  const finalSent = sentMessagesByTurn.at(-1)!;
  assert.equal(finalSent[0].role, "system");
  assert.equal(finalSent[1].role, "user");
  // Earlier rounds must have been evicted to stay near budget, while keeping valid assistant->tool pairing.
  assert.ok(finalSent.length < 10, `expected old rounds to be evicted, got ${finalSent.length} messages`);
  for (let i = 0; i < finalSent.length; i++) {
    if (finalSent[i].role === "tool") {
      const prev = finalSent[i - 1];
      assert.equal(prev?.role, "assistant");
      assert.ok(prev.tool_calls?.some((c) => c.id === finalSent[i].tool_call_id));
    }
  }
});
