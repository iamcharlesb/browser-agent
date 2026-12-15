import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,mkdir,readFile,writeFile,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {instagramBatchHandler,parseInstagramBatchFiles,requestedInstagramBatchFiles} from './instagramBatch';
import {AgentOrchestrator} from './promptLoop';

test('assigned schedule CSV access rejects traversal, aliases and unassigned accounts',async()=>{
  for(const path of ['../private.csv','artifacts/../private.csv','artifacts/.env','/tmp/leads.csv','artifacts//leads.csv'])assert.throws(()=>parseInstagramBatchFiles({leads:path,log:'artifacts/log.csv'}));
  assert.throws(()=>parseInstagramBatchFiles({leads:'artifacts/same.csv',log:'artifacts/same.csv'}));
  const root=await mkdtemp(join(tmpdir(),'pilo-follow-batch-'));
  try {
    await mkdir(join(root,'artifacts'));
    await writeFile(join(root,'artifacts/leads.csv'),'Instagram handle,Source URL,Business,Nearby areas,Location evidence\n@one,https://one.test/,One,San Jose,San Jose\n@two,https://two.test/,Two,Sunnyvale,Sunnyvale\n');
    const files={leads:'artifacts/leads.csv',log:'artifacts/log.csv'};
    const stops:string[]=[];
    const first=instagramBatchHandler(root,files,'run-one',reason=>{stops.push(reason);});
    assert.equal((await first({action:'record',handle:'unassigned',outcome:'Following confirmed',evidence:'Visible Following'})).ok,false);
    await Promise.all([
      first({action:'record',handle:'one',outcome:'Following confirmed',evidence:'Visible Following'}),
      first({action:'record',handle:'two',outcome:'Uncertain',evidence:'No confirmed state after click'})
    ]);
    const checkpoint=await first({action:'next'});
    assert.equal(checkpoint.ok,true);assert.equal(JSON.parse(checkpoint.message).confirmedInScope,1);
    assert.equal(JSON.parse(checkpoint.message).remaining,0);assert.ok(stops.includes('Lead list exhausted.'));
    assert.equal((await first({action:'record',handle:'one',outcome:'Following confirmed',evidence:'Retry'})).ok,false);
    const nextRun=await instagramBatchHandler(root,files,'run-two',()=>{})({action:'next'});
    assert.deepEqual(nextRun.collection?.confirmedFollowKeys,[]);
    const resumed=await instagramBatchHandler(root,files,'resumed',()=>{},false)({action:'next'});
    assert.equal(JSON.parse(resumed.message).confirmedInScope,1);
    assert.equal((await readFile(join(root,files.log),'utf8')).split('\n').filter(Boolean).length,3);
    await symlink(join(root,'artifacts/leads.csv'),join(root,'artifacts/alias.csv'));
    assert.equal((await instagramBatchHandler(root,{...files,leads:'artifacts/alias.csv'},'run-three',()=>{})({action:'next'})).ok,false);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('unattended runs receive only the scoped batch tool when the operator assigned files',()=>{
  const base:any={task:'Follow 10 new eligible Instagram accounts',model:'local-engine',browser:{isStarted:false},interactionMode:'act',allowPrivilegedTools:false,scheduledOutwardLimit:10};
  const ordinary:any=new AgentOrchestrator(base);
  assert.ok(!ordinary.toolsForModel.some((tool:any)=>tool.function?.name==='instagram_batch'));
  const assigned:any=new AgentOrchestrator({...base,onInstagramBatch:async()=>({ok:true,message:'checkpoint'})});
  const names=assigned.toolsForModel.map((tool:any)=>tool.function?.name);
  assert.ok(names.includes('instagram_batch'));assert.ok(!names.includes('run_terminal_command'));assert.ok(!names.includes('workspace_file'));
});


test('attended batch access requires an explicit follow request and both assigned artifact paths',()=>{
  const files='artifacts/leads-instagram.csv and artifacts/follow-log.csv';
  assert.deepEqual(requestedInstagramBatchFiles('Follow 10 eligible accounts using '+files),{leads:'artifacts/leads-instagram.csv',log:'artifacts/follow-log.csv'});
  assert.equal(requestedInstagramBatchFiles('Summarize '+files),undefined);
  assert.equal(requestedInstagramBatchFiles('Follow 10 accounts using artifacts/leads-instagram.csv'),undefined);
});

test('uncertain checkpoints can be reconciled without replay, preserving original action metadata and additional-goal exclusions',async()=>{
 const {ResearchProgress}=await import('./researchProgress');
 const root=await mkdtemp(join(tmpdir(),'pilo-follow-reconcile-'));
 try{
  await mkdir(join(root,'artifacts'));
  await writeFile(join(root,'artifacts/leads.csv'),'Instagram handle,Source URL\n@one,https://one.test/\n@two,https://two.test/\n');
  const files={leads:'artifacts/leads.csv',log:'artifacts/log.csv'};
  const original=instagramBatchHandler(root,files,'original',()=>{},false);
  await original({action:'record',handle:'one',outcome:'Uncertain',evidence:'One click, state pending'});
  const progress=new ResearchProgress('Follow 2 more accounts');progress.record((await original({action:'next'})).collection);
  const later=instagramBatchHandler(root,files,'later',()=>{},false);
  assert.equal((await later({action:'reconcile',handle:'two',outcome:'Following confirmed',evidence:'Not checkpointed'})).ok,false);
  const repaired=await later({action:'reconcile',handle:'one',outcome:'Following confirmed',evidence:'Exact-profile reload main button shows Following; no new click'});
  assert.equal(repaired.ok,true);progress.record(repaired.collection,false);assert.match(progress.incomplete()!,/0\/2/);
  const saved=await readFile(join(root,files.log),'utf8');assert.match(saved,/,original,/);assert.match(saved,/Read-only reconciliation/);
  assert.equal((await later({action:'reconcile',handle:'one',outcome:'Uncertain',evidence:'Cannot overwrite a confirmed checkpoint'})).ok,false);
  assert.equal((await later({action:'record',handle:'one',outcome:'Following confirmed',evidence:'No duplicate actions'})).ok,false);
 }finally{await rm(root,{recursive:true,force:true});}
});
