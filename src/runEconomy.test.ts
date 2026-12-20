import test from "node:test";
import assert from "node:assert/strict";
import {followScheduleReply,pausedRunTask,RunEconomy,RunLimit} from "./runEconomy";
import {executeTool} from "./agentTools";

test("schedule timing and ambiguous start use the saved Pacific clock",()=>{
 const question="at what time you are gon to follow hanldes today?";
 const schedules=[{task:"Follow 10 Instagram businesses",botName:"Daily",status:"scheduled",timeZone:"America/Los_Angeles",nextRunAt:"2026-12-17T18:00:00Z",lastRunAt:"2026-12-16T18:02:42Z"}];
 assert.match(followScheduleReply(question,[],schedules)!,/Dec 17.*10:00 AM.*Dec 16.*10:02 AM/);
 assert.match(followScheduleReply("start from today",[{role:"user",text:question},{role:"agent",text:"I can start now"}],schedules)!,/one-time/);
 assert.equal(followScheduleReply("start from today",[{role:"agent",text:question}],schedules),undefined);
 assert.equal(followScheduleReply("follow 3 accounts now",[],schedules),undefined);
});
test("resume only uses the budget-paused request from the current conversation tail", () => {
  const original = {role:"user",text:"Find 15 Bay Area home service Instagram profiles and follow them today."};
  const paused = {role:"agent",text:"Requires follow-up.\nPaused before another model call to stay within the run budget (9 turns)."};
  const resume = {role:"user",text:"resume"};
  assert.equal(pausedRunTask("resume", [original, paused]), original.text);
  assert.equal(pausedRunTask("resume", [original, paused, resume]), original.text);
  assert.equal(pausedRunTask("resume", [original, paused, resume,
    {role:"agent",text:"The previous run reached its limit. I couldn't safely restart this task from the available progress."}]), original.text);
  assert.equal(pausedRunTask("resume", [original, paused, {role:"user",text:"What time is it?"}]), undefined);
  assert.equal(pausedRunTask("resume", [original, paused, {role:"agent",text:"Later unrelated response"}]), undefined);
});

const turn={type:"request_context"};
test("missing usage still has a turn limit, and local models skip the cloud cap",()=>{
 const cloud=new RunEconomy(true,2); cloud.observe(turn,"");cloud.observe(turn,"");
 assert.throws(()=>cloud.observe(turn,""),RunLimit);
 const local=new RunEconomy(false,1);local.observe(turn,"");local.observe(turn,"");
});
test("checkpoint allowance crosses providers and resets only on a new verified count", () => {
  const guard = new RunEconomy(true, 2, 120000, 3);
  guard.observe(turn, "[0,0]");
  guard.observe(turn, "[0,0]");
  assert.throws(() => guard.observe(turn, "[0,0]"), /stay within the run budget/);
  guard.useLocalModel();
  guard.observe(turn, "[0,0]");
  assert.throws(() => guard.observe(turn, "[0,0]"), /3 model turns without a new verified checkpoint/);
  guard.observe(turn, "[1,0]");
  guard.observe(turn, "[1,0]");
  guard.observe(turn, "[1,0]");
  assert.throws(() => guard.observe(turn, "[0,0]"), /3 model turns without a new verified checkpoint/);
});

test("nonconsecutive identical results stop, new progress and changed evidence count",()=>{
 const guard=new RunEconomy(false);
 const read={type:"step",toolName:"web_search",evidenceKey:"A",ok:true};
 for(const progress of ["0","1"]){
  for(let n=0;n<2;n++){
   guard.observe(read,progress);guard.observe(turn,progress);
   guard.observe({...read,evidenceKey:"B"},progress);guard.observe(turn,progress);
  }
 }
 guard.observe(read,"1");assert.throws(()=>guard.observe(turn,"1"),RunLimit);
});
for(const agentEngine of ["cheap","openai-sdk"] as const)test(agentEngine+" pauses before spending another model turn",async()=>{
 const {AgentOrchestrator}=await import("./promptLoop");
 let calls=0;
 const fetch=async()=>{calls++;return new Response(JSON.stringify({id:"response_"+calls,object:"response",created_at:1,status:"completed",model:"gpt-6-luna",output:[{type:"function_call",id:"fc_"+calls,call_id:"call_"+calls,name:"finish_task",arguments:JSON.stringify({summary:"Saved ten handles."})}],usage:{input_tokens:80000,output_tokens:10}}),{headers:{"content-type":"application/json"}})};
 const agent=new AgentOrchestrator({task:"Find 10 Instagram handles",model:"gpt-6-luna",apiKey:"test-key",browser:{isStarted:false} as any,fetch,agentEngine,allowBrowserTools:false,unattended:true,maxSteps:120});
 const result=await agent.run();
 assert.equal(result.terminationReason,"run_limit");assert.equal(calls,1);assert.equal(result.success,false);
});

for (const agentEngine of ["cheap", "openai-sdk"] as const) {
 for (const [api, cloudFailure] of [["chat", false], ["responses", false], ["chat", true], ["responses", true]] as const) {
  test(`${agentEngine} continues a ${api} run after ${cloudFailure ? "provider credit exhaustion" : "its cloud budget"} with prior tool evidence`, async () => {
    const {AgentOrchestrator} = await import("./promptLoop");
    const config = {OLLAMA_MODEL:"fixture-local", OLLAMA_BASE_URL:"http://127.0.0.1:11434/v1",
      BROWSER_AGENT_CLOUD_TURNS:cloudFailure ? "4" : "1", BROWSER_AGENT_OLLAMA_CONTINUATION:"1", COMPATIBLE_BASE_URL:"https://cloud.example/v1",
      BROWSER_AGENT_MODELS_JSON:JSON.stringify([{id:"fixture-cloud",provider:"compatible",api}])};
    const previous = Object.fromEntries(Object.keys(config).map(key=>[key,process.env[key]]));
    Object.assign(process.env,config);
    try {
      const requests: Array<{host:string;path:string;model:string;messages:unknown[]}> = [];
      const result = await new AgentOrchestrator({
        task:"Calculate the square of 23 and report the result", browser:{isStarted:false} as any,
        model:"fixture-cloud", apiKey:"test-key", agentEngine, allowBrowserTools:false,
        baseURL:"https://cloud.example/v1", maxSteps:5,
        fetch:async (input, init)=>{
          const request=JSON.parse(String(init?.body));
          const {hostname,pathname} = new URL(String(input));
          requests.push({host:hostname,path:pathname,model:request.model,messages:request.messages});
          if (cloudFailure && requests.length === 2) {
            return Response.json({error:{code:"insufficient_quota", message:"No credits remaining"}}, {status:429});
          }
          if (requests.length === 1 && api === "responses") {
            return Response.json({id:"response-1",status:"completed",output:[
              {type:"function_call",id:"fc1",call_id:"calc1",name:"calculate",arguments:JSON.stringify({expression:"23*23"})}
            ]});
          }
          const message=requests.length===1 ?
            {role:"assistant",content:null,tool_calls:[{id:"calc1",type:"function",function:{name:"calculate",arguments:JSON.stringify({expression:"23*23"})}}]} :
            {role:"assistant",content:"The square is 529."};
          return Response.json({id:"chat-"+requests.length,choices:[{index:0,message,finish_reason:requests.length===1?"tool_calls":"stop"}]});
        }
      }).run();
      const cloudCount = cloudFailure ? 2 : 1;
      const cloudPath = api === "responses" ? "/v1/responses" : "/v1/chat/completions";
      assert.deepEqual(requests.map(request=>request.host),[...Array(cloudCount).fill("cloud.example"),"127.0.0.1"],result.summary);
      assert.deepEqual(requests.map(request=>request.path),[...Array(cloudCount).fill(cloudPath),"/v1/chat/completions"]);
      assert.equal(requests.at(-1)?.model,"fixture-local");
      assert.match(JSON.stringify(requests.at(-1)?.messages),/529/);
      assert.match(JSON.stringify(requests.at(-1)?.messages),/Calculate the square of 23/);
      assert.match(result.summary,/529/);
      assert.equal(result.success,true);
    } finally {
      for (const [key,value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
 }
}

for (const agentEngine of ["cheap", "openai-sdk"] as const) {
  test(agentEngine + " stops a stalled collection after switching to Ollama", async () => {
    const {AgentOrchestrator} = await import("./promptLoop");
    const config = {
      BROWSER_AGENT_CHECKPOINT_TURNS:"4", BROWSER_AGENT_CLOUD_TURNS:"2",
      BROWSER_AGENT_OLLAMA_CONTINUATION:"1", OLLAMA_MODEL:"fixture-local",
      OLLAMA_BASE_URL:"http://127.0.0.1:11434/v1", COMPATIBLE_BASE_URL:"https://cloud.example/v1",
      BROWSER_AGENT_MODELS_JSON:JSON.stringify([{id:"fixture-cloud",provider:"compatible",api:"chat"}])
    };
    const previous = Object.fromEntries(Object.keys(config).map(key=>[key,process.env[key]]));
    Object.assign(process.env,config);
    try {
      const hosts: string[] = [];
      const outcome = await new AgentOrchestrator({
        task:"Find 10 Instagram handles", browser:{isStarted:false} as any,
        model:"fixture-cloud", apiKey:"test-key", baseURL:"https://cloud.example/v1",
        agentEngine, allowBrowserTools:false, maxSteps:30,
        fetch:async input=>{
          hosts.push(new URL(String(input)).hostname);
          const step = hosts.length;
          return Response.json({id:"chat-"+step,choices:[{index:0,finish_reason:"tool_calls",
            message:{role:"assistant",content:null,tool_calls:[{id:"call-"+step,type:"function",
              function:{name:"calculate",arguments:JSON.stringify({expression:step+"*2"})}}]}}]});
        }
      }).run();
      assert.deepEqual(hosts,["cloud.example","cloud.example","127.0.0.1","127.0.0.1"],outcome.summary);
      assert.equal(outcome.terminationReason,"run_limit");
      assert.equal(outcome.success,false);
      assert.match(outcome.summary,/4 model turns without a new verified checkpoint/);
      assert.match(outcome.summary,/No counted CSV checkpoint yet/);
    } finally {
      for (const [key,value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
}

test("paraphrased landscape searches share a limit and opening a new source permits discovery", () => {
  const guard = new RunEconomy(false);
  assert.equal(guard.admitSearch(['"San Jose" landscape architecture firm Instagram business']), undefined);
  assert.equal(guard.admitSearch(['"San Jose" "landscape design company" Instagram handle']), undefined);
  assert.match(guard.admitSearch(['San Jose CA landscape architecture firm Instagram business page'])!, /Search limit/);
  guard.observe(turn, "");
  assert.match(guard.admitSearch(['San Jose landscape design company list 2024'])!, /Search limit/);
  assert.throws(() => guard.observe(turn, ""), RunLimit);
  guard.observe({type:"step",toolName:"fetch_url",ok:true,url:"https://example.com",evidenceKey:"new-source"}, "");
  assert.equal(guard.admitSearch(['San Jose landscape design company']), undefined);
  guard.observe(turn, "");
});

for (const agentEngine of ["cheap","openai-sdk"] as const) {
  test(agentEngine + " aborts an in-flight provider request at the run deadline", async () => {
    const {AgentOrchestrator} = await import("./promptLoop");
    let calls = 0;
    let cancelled = false;
    const result = await new AgentOrchestrator({
      task:"Explain the supplied benchmark.", model:"gpt-6-luna", apiKey:"test-key",
      browser:{isStarted:false} as any, allowBrowserTools:false, agentEngine,
      maxDurationSeconds:0.5,
      fetch:async (_input, init)=>{
        calls++;
        const signal = init?.signal;
        assert.ok(signal);
        return await new Promise<Response>((resolve,reject)=>{
          const fallback = setTimeout(()=>resolve(Response.json({})),3000);
          const stop = () => {
            clearTimeout(fallback);
            cancelled = true;
            reject(signal.reason);
          };
          if (signal.aborted) stop();
          else signal.addEventListener("abort",stop,{once:true});
        });
      }
    }).run();
    assert.equal(calls,1,result.summary);
    assert.equal(cancelled,true);
    assert.equal(result.success,false);
    assert.equal(result.terminationReason,"circuit_breaker",result.summary);
    assert.match(result.summary,/Maximum time budget/);
    assert.ok(result.elapsedSeconds < 2.5,result.summary);
  });
}

test("browser detours do not reset the empty web search limit", () => {
  const guard = new RunEconomy(false);
  const attempt = (query: number) => {
    guard.observe({type:"step",toolName:"web_search",ok:false,
      message:"No web search results found for query " + query}, "");
    guard.observe({type:"step",toolName:"navigate",ok:true,url:"https://example.com/" + query}, "");
    guard.observe(turn, "");
  };
  for (let query = 0; query < 3; query++) attempt(query);
  guard.observe({type:"step",toolName:"web_search",ok:true,message:"A sourced result"}, "");
  for (let query = 3; query < 6; query++) attempt(query);
  assert.throws(() => attempt(6), /Web search returned no results four times/);
});

test("keyless web_search returns ok:false without inviting query loops when public search is challenged", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("html.duckduckgo.com")) return new Response("challenge", { status: 202 });
    if (url.includes("wikipedia.org")) return new Response(JSON.stringify({ query: { search: [] } }), { status: 200 });
    return new Response(JSON.stringify({ AbstractText: "", RelatedTopics: [] }), { status: 200 });
  }) as typeof fetch;
  try {
    const result = await executeTool("web_search", { query: "San Jose landscape design company" }, {} as never, undefined, { allowHostedSearch: false });
    assert.equal(result.ok, false);
    assert.match(result.message, /No web search results found/);
    assert.doesNotMatch(result.message, /synthesize using your domain knowledge|refine your search query/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("uninterrupted mode bypasses RunEconomy search, repeat, checkpoint, and cloud budget stops", () => {
  const guard = new RunEconomy(true, 1, 1000, 1, true);
  for (let i = 0; i < 12; i++) {
    assert.equal(guard.admitSearch(['"San Jose" landscape design company Instagram']), undefined);
    guard.observe({ type: "step", toolName: "web_search", ok: false, message: "No web search results found for query " + i }, "[0,0]");
    guard.observe({ type: "usage", totalTokens: 50000 }, "[0,0]");
    guard.observe(turn, "[0,0]");
  }
});

test("uninterrupted mode retries transient 503s on cloud and stays off local Ollama", async () => {
  const { AgentOrchestrator } = await import("./promptLoop");
  const config = {
    BROWSER_AGENT_UNINTERRUPTED: "1",
    BROWSER_AGENT_CLOUD_TURNS: "1",
    BROWSER_AGENT_CLOUD_TOKENS: "100",
    BROWSER_AGENT_API_ATTEMPTS: "3",
    OLLAMA_MODEL: "fixture-local",
    OLLAMA_BASE_URL: "http://127.0.0.1:11434/v1",
    COMPATIBLE_BASE_URL: "https://cloud.example/v1",
    BROWSER_AGENT_MODELS_JSON: JSON.stringify([{ id: "fixture-cloud", provider: "compatible", api: "responses" }])
  };
  const previous = Object.fromEntries(Object.keys(config).map((key) => [key, process.env[key]]));
  Object.assign(process.env, config);
  try {
    const hosts: string[] = [];
    const result = await new AgentOrchestrator({
      task: "Calculate 19*19 and report the result",
      browser: { isStarted: false } as any,
      model: "fixture-cloud",
      apiKey: "test-key",
      baseURL: "https://cloud.example/v1",
      agentEngine: "openai-sdk",
      allowBrowserTools: false,
      maxSteps: 6,
      fetch: async (input) => {
        hosts.push(new URL(String(input)).hostname);
        if (hosts.length === 1) {
          return Response.json({
            id: "resp-1", status: "completed",
            output: [{ type: "function_call", id: "fc1", call_id: "c1", name: "calculate", arguments: JSON.stringify({ expression: "19*19" }) }],
            usage: { input_tokens: 80000, output_tokens: 100 }
          });
        }
        if (hosts.length === 2) {
          return Response.json({ error: { message: "Temporary upstream timeout" } }, { status: 503 });
        }
        return Response.json({
          id: "resp-3", status: "completed",
          output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "19 * 19 = 361." }] }],
          usage: { input_tokens: 80000, output_tokens: 100 }
        });
      }
    }).run();
    assert.deepEqual(hosts, ["cloud.example", "cloud.example", "cloud.example"], result.summary);
    assert.equal(result.success, true, result.summary);
    assert.match(result.summary, /361/);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("native web_search_preview runs OpenAI Responses research in a single round-trip", async () => {
  const { AgentOrchestrator } = await import("./promptLoop");
  const previous = process.env.BROWSER_AGENT_NATIVE_WEB_SEARCH;
  process.env.BROWSER_AGENT_NATIVE_WEB_SEARCH = "1";
  try {
    let calls = 0;
    let sentTools: Array<{ type?: string; name?: string }> = [];
    const result = await new AgentOrchestrator({
      task: "Search the web for 2 Bay Area landscape design studios.",
      browser: { isStarted: false } as any,
      model: "gpt-6-luna",
      apiKey: "test-key",
      agentEngine: "openai-sdk",
      allowBrowserTools: false,
      maxSteps: 6,
      fetch: async (_input, init) => {
        calls++;
        const body = JSON.parse(String(init?.body));
        sentTools = body.tools || [];
        return Response.json({
          id: "resp-oneshot-1",
          status: "completed",
          output: [
            { type: "web_search_call", id: "ws_1", status: "completed" },
            { type: "message", role: "assistant", content: [{ type: "output_text", text: "1. Andrea Cochran (https://acochran.com/)\n2. Surfacedesign (https://www.sdisf.com/)" }] }
          ],
          usage: { input_tokens: 1800, output_tokens: 120 }
        });
      }
    }).run();
    assert.equal(calls, 1, result.summary);
    assert.equal(result.success, true, result.summary);
    assert.equal(sentTools.some((t) => t.type === "web_search_preview"), true);
    assert.equal(sentTools.some((t) => t.type === "function" && t.name === "web_search"), false);
    assert.match(result.summary, /Andrea Cochran/);
  } finally {
    if (previous === undefined) delete process.env.BROWSER_AGENT_NATIVE_WEB_SEARCH;
    else process.env.BROWSER_AGENT_NATIVE_WEB_SEARCH = previous;
  }
});

test("resolveNativeWebSearchAdapter selects OpenAI Responses adapter and returns undefined for unsupported providers", async () => {
  const { resolveNativeWebSearchAdapter } = await import("./nativeWebSearch");
  const openai = resolveNativeWebSearchAdapter("openai", "responses");
  assert.ok(openai);
  assert.deepEqual(openai.buildTool("high"), { type: "web_search_preview", search_context_size: "high" });
  assert.equal(openai.detectInvocation([{ type: "web_search_call" }]), true);
  assert.equal(openai.detectInvocation([{ type: "message" }]), false);
  assert.equal(resolveNativeWebSearchAdapter("ollama", "chat"), undefined);
  assert.equal(resolveNativeWebSearchAdapter("kimi", "responses"), undefined);
});
