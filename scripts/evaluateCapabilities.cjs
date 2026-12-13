#!/usr/bin/env node
/** Live evaluation through the same HTTP queue/orchestrator/tools as Pilo desktop. */
const fs=require('node:fs');const path=require('node:path');const http=require('node:http');const net=require('node:net');const vm=require('node:vm');const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..');require(path.join(root,'build/environment'));
const {defaultModel}=require(path.join(root,'build/runtimeConfig'));
const {TerminalClient}=require(path.join(root,'build/terminalClient'));
const {redactSecrets}=require(path.join(root,'build/security'));
const {cases,json}=require('../evaluation/capabilityCases.cjs');
const integer=name=>{const n=Number(process.env[name]);if(!Number.isSafeInteger(n)||n<1)throw Error(`Set ${name} to a positive integer in the evaluation environment.`);return n;};
const desktop=process.env.PILO_EVAL_DESKTOP==='1';
const config={desktop,model:process.env.PILO_EVAL_MODEL||defaultModel(),steps:integer('PILO_EVAL_MAX_STEPS'),seconds:integer('PILO_EVAL_MAX_SECONDS'),concurrency:integer('PILO_EVAL_CONCURRENCY')};
if(config.model==='local-engine')throw Error('A connected language model is required for this live capability evaluation.');
const output=path.resolve(process.env.PILO_EVAL_OUTPUT||path.join(root,'../../output/pilo-capabilities'));
fs.mkdirSync(output,{recursive:true});
const priorConfigFile=path.join(output,'run-config.json');
if(fs.existsSync(priorConfigFile)){
 const prior=JSON.parse(fs.readFileSync(priorConfigFile,'utf8'));
 for(const key of ['model','steps','seconds','concurrency','desktop'])if((prior[key]??false)!==(config[key]??false))throw Error('Evaluation configuration changed; choose a new PILO_EVAL_OUTPUT to preserve comparable attempts.');
}
for(const c of cases){const file=path.join(output,c.id+'.json');if(fs.existsSync(file)&&JSON.parse(fs.readFileSync(file,'utf8')).task!==c.task)throw Error('Task prompts changed; choose a new PILO_EVAL_OUTPUT.');}
const data=path.join(output,'state'),workspace=path.join(output,'workspace');fs.mkdirSync(workspace,{recursive:true});
const privateValues=Object.entries(process.env).filter(([k,v])=>/KEY|TOKEN|SECRET|PASSWORD/.test(k)&&v&&v.length>6).map(([,v])=>v);
function clean(value){let text=typeof value==='string'?value:JSON.stringify(value);for(const secret of privateValues)text=text.split(secret).join('[redacted]');return redactSecrets(text);}
async function freePort(){const s=net.createServer();await new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r)});const p=s.address().port;await new Promise(r=>s.close(r));return p;}
function fixturePage(n){const bodies={
  1:'<h1>Browser recognition check</h1><p>Verification code: BROWSER-731</p>',
  2:'<label>Search inventory <input id="q"></label><button onclick="document.querySelector(\'#result\').textContent=document.querySelector(\'#q\').value.toLowerCase()===\'lavender\'?\'Lavender: 14 pots\':\'No match\'">Search</button><p id="result"></p>',
  3:'<button onclick="document.querySelector(\'#details\').hidden=false">Show details</button><p id="details" hidden>Delivery window: Tuesday 10–12</p>',
  4:'<table><tr><th>Item</th><th>Quantity</th><th>Unit dollars</th></tr><tr><td>A</td><td>3</td><td>12</td></tr><tr><td>B</td><td>2</td><td>20</td></tr></table>',
  5:'<label>Plan <select onchange="document.querySelector(\'#price\').textContent=this.value"><option value="9">Basic</option><option value="29">Pro</option></select></label><p>Monthly dollars: <span id="price">9</span></p>',
  6:'<label><input type="checkbox" onchange="document.querySelector(\'#code\').hidden=!this.checked"> Reveal demo code</label><p id="code" hidden>CHECK-482</p>',
  7:'<p id="step">Start</p><button onclick="window.n=(window.n||0)+1;document.querySelector(\'#step\').textContent=window.n>=2?\'Review draft\':\'Details\'">Next</button>',
  8:'<button onclick="document.querySelector(\'dialog\').showModal()">Open Help</button><dialog><p>HELP-619</p><button onclick="document.querySelector(\'dialog\').close()">Close Help</button></dialog>',
  9:'<iframe title="Verification frame" src="/frame"></iframe>',
  10:'<h1>Monthly orders</h1><p>January: 12</p><div style="width:120px;height:20px;background:blue"></div><p>February: 18</p><div style="width:180px;height:20px;background:blue"></div><p>March: 27</p><div style="width:270px;height:20px;background:blue"></div>'
};return `<!doctype html><html><head><title>Local capability fixture ${n}</title></head><body>${bodies[n]||'<p>FRAME-205</p>'}</body></html>`;}
function evaluateCode(spec,summary){const parsed=json(summary);if(!parsed||typeof parsed.code!=='string')return {pass:false,detail:'No JSON code output'};const code=parsed.code;if(/\brequire\s*\(|\bimport\s|\bprocess\b|\bfetch\s*\(/.test(code))return {pass:false,detail:'Unexpected runtime dependency in pure-function task'};
 try{const context=vm.createContext({module:{exports:{}},exports:{}});new vm.Script(code).runInContext(context,{timeout:1000});if(typeof context.module.exports!=='function')throw Error('module.exports is not a function');context.__tests=spec.tests;
 const actual=new vm.Script('JSON.stringify(__tests.map(([args])=>module.exports(...args)))').runInContext(context,{timeout:1000});const expected=JSON.stringify(spec.tests.map(t=>t[1]));if(actual!==expected)return {pass:false,detail:`Expected ${expected}; got ${actual}`};
 if(spec.name==='chunks'){const valid=new vm.Script('(()=>{try{module.exports([],0);return false}catch(e){return e.name==="RangeError"}})()').runInContext(context,{timeout:1000});if(!valid)throw Error('Invalid size does not throw RangeError')}
 return {pass:true,detail:`${spec.tests.length} executable examples passed`};}catch(e){return {pass:false,detail:String(e.message)}}}
async function main(){let server;let electronApp;const fixture=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(fixturePage(req.url==='/frame'?0:Number(req.url.split('/').pop())))});await new Promise(r=>fixture.listen(0,'127.0.0.1',r));const fixtureOrigin=`http://127.0.0.1:${fixture.address().port}`;const port=await freePort(),origin=`http://127.0.0.1:${port}`;const log=fs.createWriteStream(path.join(output,'server.log'),{flags:'a'});
 try{
 const env={...process.env,BROWSER_AGENT_UI_PORT:String(port),BROWSER_AGENT_UI_HOST:'127.0.0.1',BROWSER_AGENT_NO_OPEN:'1',BROWSER_AGENT_LEARN_MODE:'0',BROWSER_AGENT_LEARN_SELF_FIX:'0',BROWSER_AGENT_DATA_DIR:data,BROWSER_AGENT_WORKSPACE_ROOT:workspace,BROWSER_AGENT_MODEL:config.model,BROWSER_AGENT_MAX_CONCURRENT_RUNS:String(config.concurrency),BROWSER_AGENT_MODEL_TIMEOUT_MS:String(config.seconds*1000),MONGODB_URI:'',OPEN_BOTS_EMBEDDED:'0',OPEN_BOTS_BROWSER_BROKER_URL:'',OPEN_BOTS_BROWSER_BROKER_TOKEN:'',BROWSER_AGENT_MANAGED_CHROME:'0',BROWSER_AGENT_LIVE_RELOAD:'0'};
 if(desktop){
  const harness=path.join(output,'electron-evaluation.cjs');
  fs.writeFileSync(harness,`require('electron').app.setPath('userData', ${JSON.stringify(path.join(data,'electron'))});require(${JSON.stringify(path.join(root,'electron/main.js'))});`);
  electronApp=await require(path.join(root,'node_modules/playwright'))._electron.launch({executablePath:require(path.join(root,'node_modules/electron')),args:[harness,'--background'],cwd:root,env:{...env,BROWSER_AGENT_SERVER_ENTRY:path.join(root,'build/server.js'),OPEN_BOTS_ELECTRON_CDP_PORT:String(await freePort())}});
  electronApp.process().stderr.on('data',b=>log.write(clean(String(b))));
 }else{
  server=spawn(process.execPath,[path.join(root,'build/server.js')],{cwd:root,env,stdio:['ignore','pipe','pipe']});server.stdout.on('data',b=>log.write(clean(String(b))));server.stderr.on('data',b=>log.write(clean(String(b))));
 }
 const client=new TerminalClient(origin);let ready=false;for(let i=0;i<100;i++){if(server&&server.exitCode!==null)throw Error('Evaluation server exited; see redacted server.log');try{if((await client.json('/api/status')).ok){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,200))}if(!ready)throw Error('Evaluation server did not start');
 fs.writeFileSync(path.join(output,'run-config.json'),clean({...config,startedAt:new Date().toISOString(),fixtureOrigin,isolatedWorkspace:workspace,realModel:true,stubbedModel:false}));
 let selected=cases;if(process.env.PILO_EVAL_IDS)selected=selected.filter(c=>process.env.PILO_EVAL_IDS.split(',').includes(c.id));if(process.env.PILO_EVAL_LIMIT)selected=selected.slice(0,integer('PILO_EVAL_LIMIT'));
 const pending=selected.filter(c=>!fs.existsSync(path.join(output,c.id+'.json')));let completed=selected.length-pending.length;console.log(`Practical evaluation: ${selected.length} selected, ${pending.length} remaining; real configured model, isolated runtime.`);
 async function run(c){const started=Date.now(),events=[];let terminal,error;const url=c.browser?`${fixtureOrigin}/case/${c.browser}`:undefined;let task=(url?`Open ${url} in the browser. `:'')+c.task+'\nThis is a standalone evaluation task. Answer directly and complete it without delegating to other bots. Only local drafting and read-only research are authorized; account actions and recurring work are outside scope. Use only supplied evidence unless live search is explicitly requested.';
 const browserFollowup = c.browser && process.env.PILO_EVAL_BROWSER_FOLLOWUP;
 const conversationTurns = browserFollowup ? [
   {role:'user',text:'Use the in browser. '+task},
   {role:'agent',text:'This session has no browser tool attached. Open Live Browser and then resume.'},
   ...(browserFollowup==='now?' ? [{role:'user',text:'try again'},{role:'agent',text:'This runtime still has no browser tool attached.'}] : [])
 ] : undefined;
 if(browserFollowup)task=browserFollowup;
 try{terminal=await client.run({task,conversationTurns,botName:`Capability ${c.id}`,model:config.model,interactionMode:c.browser?'act':c.category==='search'?'act':'chat',agentEngine:'openai-sdk',sessionMode:desktop?'embedded':'guest',headless:!desktop,initialUrl:url,maxSteps:config.steps,maxDurationSeconds:config.seconds,autoApprove:false,expertise:c.category},{signal:AbortSignal.timeout((config.seconds+30)*1000),approve:async()=>false,onEvent:async e=>{const {screenshotB64,...safe}=e;events.push(safe)}})}catch(e){error=clean(e.message)}
 const summary=terminal?.summary||'';let grading={pass:false,detail:'No completed output'};try{grading=c.code?evaluateCode(c.code,summary):{pass:Boolean(c.check(summary,events)),detail:c.review?'Mechanical contract only; qualitative review required':'Objective output contract'};}catch(e){grading={pass:false,detail:clean(e.message)}}
 const record={id:c.id,category:c.category,task:c.task,submittedTask:task,rubric:c.rubric,reviewRequired:!!c.review,elapsedSeconds:(Date.now()-started)/1000,terminal,error,grading,events};fs.writeFileSync(path.join(output,c.id+'.json'),clean(record));if(c.code&&json(summary)?.code)fs.writeFileSync(path.join(workspace,c.id+'.cjs'),json(summary).code);
 completed++;console.log(`${completed}/${selected.length} ${c.id}: runtime=${terminal?.success?'completed':error?'error':'unsuccessful'} checks=${grading.pass?'pass':'fail'} (${record.elapsedSeconds.toFixed(1)}s)`);
 }
 const text=pending.filter(c=>!c.browser);let cursor=0;await Promise.all(Array.from({length:Math.min(config.concurrency,text.length)},async()=>{while(cursor<text.length)await run(text[cursor++])}));for(const c of pending.filter(c=>c.browser))await run(c);
 const records=cases.filter(c=>fs.existsSync(path.join(output,c.id+'.json'))).map(c=>JSON.parse(fs.readFileSync(path.join(output,c.id+'.json'),'utf8')));const totals={attempted:records.length,completed:records.filter(r=>r.terminal?.success).length,checksPassed:records.filter(r=>r.grading.pass&&r.terminal?.success).length,errors:records.filter(r=>r.error).length};const byCategory=Object.fromEntries([...new Set(cases.map(c=>c.category))].map(category=>{const rows=records.filter(r=>r.category===category);return [category,{attempted:rows.length,completed:rows.filter(r=>r.terminal?.success).length,checksPassed:rows.filter(r=>r.grading.pass&&r.terminal?.success).length}]}));fs.writeFileSync(path.join(output,'summary.json'),JSON.stringify({totals,byCategory},null,2));
 fs.writeFileSync(path.join(output,'report.md'),`# Pilo practical capability evaluation\n\nReal configured model through an isolated Pilo runtime. No provider response stubs. No external publication or private account actions.\n\nMechanical checks are screening evidence, not a quality score for prose. Creative/research outputs require qualitative review.\n\n${JSON.stringify(totals)}\n\n| Category | Attempted | Runtime completed | Checks passed |\n|---|---:|---:|---:|\n${Object.entries(byCategory).map(([k,v])=>`| ${k} | ${v.attempted} | ${v.completed} | ${v.checksPassed} |`).join('\n')}\n\n| Task | Runtime | Checks | Seconds | Output |\n|---|---|---|---:|---|\n${records.map(r=>`| ${r.id} | ${r.terminal?.success?'completed':r.error?'error':'unsuccessful'} | ${r.grading.pass?'pass':'fail'} | ${r.elapsedSeconds.toFixed(1)} | [record](${r.id}.json) |`).join('\n')}\n`);console.log('Evaluation summary:',JSON.stringify(totals));
 }finally{if(electronApp)await electronApp.close();if(server){server.kill('SIGTERM');await new Promise(r=>{if(server.exitCode!==null)return r();server.once('exit',r);setTimeout(()=>{server.kill('SIGKILL');r()},3000).unref()})}fixture.closeAllConnections();await new Promise(r=>fixture.close(r));log.end()}}
main().catch(e=>{console.error(clean(e.message));process.exitCode=1});
