/** A schedule can read its assigned leads and append outcomes, without general file or shell access. */
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import {dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {csvRows,collectionReceipt,requestedFollowTarget} from './researchProgress';
import {resolveWorkspacePath} from './workspacePaths';
import {envInteger} from './runtimeConfig';
import type {ToolExecutionResult} from './agentTools';

export interface InstagramBatchFiles { leads:string; log:string }
export function parseInstagramBatchFiles(input:unknown):InstagramBatchFiles|undefined {
  if(input==null)return undefined;
  const value=input as Record<string,unknown>;
  for(const key of ['leads','log']) {
    if(typeof value[key]!=='string'||!/^artifacts\/[a-z0-9_./-]+\.csv$/i.test(value[key] as string)||(value[key] as string).split('/').some(part=>part==='..'||part==='.'||!part))throw new Error('Instagram batch files must be explicit CSV paths under artifacts.');
  }
  if(value.leads===value.log)throw new Error('Lead source and outcome log must be separate.');
  return {leads:value.leads as string,log:value.log as string};
}
const writes=new Map<string,Promise<unknown>>();
export function requestedInstagramBatchFiles(request:string):InstagramBatchFiles|undefined {
  if(!requestedFollowTarget(request))return undefined;
  const paths=Array.from(request.matchAll(/\bartifacts\/[a-z0-9_./-]+\.csv\b/gi),match=>match[0]);
  const log=paths.find(path=>/\/follow-log\.csv$/i.test(path));
  const leads=paths.find(path=>/\/[^/]*instagram[^/]*\.csv$/i.test(path)&&path!==log);
  return leads&&log?parseInstagramBatchFiles({leads,log}):undefined;
}
const columns=['handle','source','date','observed_outcome','notes','run_id','timestamp_utc'];
const csv=(rows:string[][])=>rows.map(row=>row.map(cell=>/[",\r\n]/.test(cell)?'"'+cell.replace(/"/g,'""')+'"':cell).join(',')).join('\n')+'\n';
export function instagramBatchHandler(root:string,files:InstagramBatchFiles,runId:string,onStop:(reason:string)=>void|Promise<void>,runScoped=true) {
  return async(input:Record<string,unknown>):Promise<ToolExecutionResult>=>{
    const previous=writes.get(files.log)||Promise.resolve();
    const work=previous.catch(()=>undefined).then(async()=>{
      const leadsPath=await resolveWorkspacePath(root,files.leads);
      const leadsText=await readFile(leadsPath,'utf8');
      const [headers,...data]=csvRows(leadsText);
      const handleIndex=headers?.findIndex(value=>/^Instagram handle$/i.test(value));
      const sourceIndex=headers?.findIndex(value=>/^Source URL$/i.test(value));
      if(handleIndex==null||handleIndex<0||sourceIndex==null||sourceIndex<0)throw new Error('Assigned leads need Instagram handle and Source URL columns.');
      const candidates=data.map(row=>({handle:row[handleIndex].replace(/^@/,'').toLowerCase(),source:row[sourceIndex],business:row[headers.findIndex(value=>/business/i.test(value))]||row[0],area:row[headers.findIndex(value=>/nearby areas/i.test(value))],evidence:row[headers.findIndex(value=>/location evidence/i.test(value))]}));
      const logPath=await resolveWorkspacePath(root,files.log,true);
      const logText=await readFile(logPath,'utf8').catch((error:NodeJS.ErrnoException)=>{if(error.code==='ENOENT')return '';throw error;});
      const [oldHeader,...oldData]=csvRows(logText);
      const rows=oldData.map(row=>columns.map(column=>row[oldHeader.indexOf(column)]||''));
      if(rows.length>=envInteger('BROWSER_AGENT_FOLLOW_LOG_ROWS',5000,500,50000))throw new Error('Follow log reached its configured row limit.');
      if(input.action==='record'||input.action==='reconcile') {
        const handle=String(input.handle||'').replace(/^@/,'').toLowerCase();
        const candidate=candidates.find(item=>item.handle===handle);
        const outcome=String(input.outcome||'');
        const evidence=String(input.evidence||'').trim();
        if(!candidate||!['Following confirmed','Requested confirmed','Skipped','Uncertain','Blocked'].includes(outcome)||!evidence||evidence.length>2000)throw new Error('Record needs an assigned handle, supported outcome and bounded observed evidence.');
        const existing=rows.find(row=>row[0].replace(/^@/,'').toLowerCase()===handle);
        const now=new Date().toISOString();
        if(input.action==='reconcile') {
          if(!existing||existing[3]!=='Uncertain'||!['Following confirmed','Requested confirmed'].includes(outcome))throw new Error('Reconcile only a checkpointed uncertain outcome after a fresh read-only persisted-state audit; never replay the action.');
          existing[3]=outcome;existing[4]+=' | Read-only reconciliation '+now+': '+evidence;
        } else {
          if(existing)throw new Error('This handle already has a checkpoint; do not replay its action. Use reconcile only after auditing an uncertain outcome without another click.');
          rows.push(['@'+handle,candidate.source,now.slice(0,10),outcome,evidence,runId,now]);
        }
        await mkdir(dirname(logPath),{recursive:true});
        const temporary=logPath+'.'+randomUUID()+'.tmp';
        await writeFile(temporary,csv([columns,...rows]),{mode:0o600});await rename(temporary,logPath);
        if(outcome==='Blocked')await onStop('Account restriction: '+evidence);
      } else if(input.action!=='next')throw new Error('Use next, record or reconcile.');
      const processed=new Set(rows.map(row=>row[0].replace(/^@/,'').toLowerCase()));
      const remaining=candidates.filter(item=>!processed.has(item.handle));
      if(!remaining.length)await onStop('Lead list exhausted.');
      const currentRows=rows.filter(row=>runScoped?row[5]===runId:row[2]===new Date().toISOString().slice(0,10));
      const collection=collectionReceipt(csv([columns,...currentRows]),files.log);
      return {ok:true,collection,contextClass:"research",message:JSON.stringify({leadFile:files.leads,logFile:files.log,scope:runScoped?'this run':'current UTC log day',confirmedInScope:currentRows.filter(row=>/^(Following|Requested) confirmed$/.test(row[3])).length,remaining:remaining.length,candidates:remaining.slice(0,envInteger('BROWSER_AGENT_FOLLOW_CANDIDATES',15,1,50)),note:'Verify each live profile and observed state before recording. Skips and uncertain results never count; do not retry checkpointed handles.'})} as ToolExecutionResult;
    });
    writes.set(files.log,work);
    try{return await work;}catch(error){return {ok:false,message:(error as Error).message};}finally{if(writes.get(files.log)===work)writes.delete(files.log);}
  };
}
