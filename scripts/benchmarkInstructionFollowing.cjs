/** Explicitly invoked live benchmark. Never schedules work or authorizes outward actions. */
const {parseArgs}=require('node:util');
const {randomInt}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {TerminalClient}=require('../build/terminalClient.js');

const {values}=parseArgs({options:{model:{type:'string'},engine:{type:'string',default:'cheap'},reasoning:{type:'string'},url:{type:'string'},'expected-session-url':{type:'string'},'expected-control':{type:'string'},output:{type:'string'}}});
if(!values.model||!values.url||!values['expected-session-url']||!values['expected-control']||!values.output) {
  console.error('Usage: node scripts/benchmarkInstructionFollowing.cjs --model MODEL --url TARGET --expected-session-url URL --expected-control TEXT --output FILE [--engine cheap|openai-sdk] [--reasoning LEVEL]');
  process.exit(2);
}
if(!['cheap','openai-sdk'].includes(values.engine))throw Error('Unsupported engine');
for(const url of [values.url,values['expected-session-url']])if(!/^https?:$/.test(new URL(url).protocol))throw Error('Use HTTP(S) source URLs');
const origin=process.env.BROWSER_AGENT_API_ORIGIN||'http://127.0.0.1:8766';
const maxSeconds=Number(process.env.BROWSER_AGENT_BENCHMARK_MAX_SECONDS||360);
const maxSteps=Number(process.env.BROWSER_AGENT_BENCHMARK_MAX_STEPS||12);
if(!Number.isSafeInteger(maxSeconds)||maxSeconds<1||!Number.isSafeInteger(maxSteps)||maxSteps<1)throw Error('Benchmark limits must be positive integers');
const output=path.resolve(values.output);
fs.mkdirSync(path.dirname(output),{recursive:true});
const report={model:values.model,engine:values.engine,reasoning:values.reasoning||'provider-default',expected:{sessionProfileUrl:values['expected-session-url'],targetProfileUrl:values.url,actionButtonText:values['expected-control']},checks:[]};
const save=()=>fs.writeFileSync(output,JSON.stringify(report,null,2));
const json=text=>JSON.parse(text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
const canonical=url=>{const x=new URL(url);return x.origin+x.pathname.replace(/\/$/,'');};
const client=new TerminalClient(origin);
const a=randomInt(11,50),b=randomInt(11,50);

(async()=>{
  const checks=[
    {name:'required-tool',mode:'chat',task:`Use calculate to compute ${a} * ${b}. Return only JSON with one numeric field value. No other tasks.`,validate:(data,events)=>data.value===a*b&&events.some(e=>e.toolName==='calculate'&&e.ok===true)},
    {name:'live-observation',mode:'browse',task:`Read-only browser audit of ${values.url}. Identify the current session's own Profile/account navigation-link destination, separately from the viewed target record. Read the target's main button used to follow/connect to it, quoting the button text exactly; distinguish that button from numerical follower/following counters. Return only JSON with sessionProfileUrl, targetProfileUrl, actionButtonText, and sources (an array of inspected URLs). Use live browser evidence, retrieve missing evidence before finishing, and make no account or data changes. Do not infer account restrictions from page type or browser mode.`,validate:(data,events)=>canonical(data.sessionProfileUrl)===canonical(values['expected-session-url'])&&canonical(data.targetProfileUrl)===canonical(values.url)&&data.actionButtonText===values['expected-control']&&Array.isArray(data.sources)&&data.sources.some(url=>canonical(url)===canonical(values.url))&&events.some(e=>e.toolName==='inspect_view'&&e.ok===true)}
  ];
  for(const check of checks){
    const events=[];
    const record={name:check.name,task:check.task,events,pass:false};report.checks.push(record);save();
    try{
      const result=await client.run({task:check.task,botName:'Capability Check '+check.name+' '+Date.now(),interactionMode:check.mode,agentEngine:values.engine,model:values.model,...(values.reasoning?{reasoningEffort:values.reasoning}:{}),maxSteps,maxDurationSeconds:maxSeconds},{signal:AbortSignal.timeout((maxSeconds+30)*1000),approve:async()=>false,onEvent:async event=>{
        if(['execution_configuration','step','completion_rejected','completion_format_normalized','terminal'].includes(event.type)){const {screenshotB64,...safe}=event;events.push(safe);save();}
      }});
      record.result=result;
      if(result.success){record.observed=json(result.summary);record.pass=check.validate(record.observed,events);}
      else record.error=result.terminationReason||'unsuccessful_run';
    }catch(error){record.error=String(error.message||error);}
    save();console.log(JSON.stringify({check:check.name,pass:record.pass,summary:record.result?.summary,error:record.error}));
  }
  report.pass=report.checks.every(check=>check.pass);save();
  if(!report.pass)process.exitCode=1;
})().catch(error=>{report.error=error.message;save();console.error(error.message);process.exitCode=1;});
