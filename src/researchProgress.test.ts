import assert from 'node:assert/strict';
import test from 'node:test';
import {collectionReceipt, csvRows, ResearchProgress, requestedCollectionTarget, requestedFollowTarget, receiptSummary} from './researchProgress';

test('CSV accounting rejects duplicates and missing provenance, including quoted multiline fields',()=>{
  const csv='Business,Instagram handle,Source\r\n"One, Inc",@one,https://one.test/\r\n"Same\ncompany",https://instagram.com/ONE/?hl=en,https://one.test/\r\nTwo,@two,not-checked\r\nThree,@three,https://three.test/\r\n';
  assert.equal(csvRows(csv).length,5);
  assert.deepEqual(collectionReceipt(csv,'leads.csv'),{path:'leads.csv',count:2,rows:4,duplicates:1,missingSources:1});
  assert.equal(collectionReceipt('x,y\na,b','notes.csv'),undefined);
  assert.throws(()=>csvRows('x,y\n"unclosed'),/unclosed/);
});

test('numeric targets survive a completed prose plan and replacement files cannot retain old counts',()=>{
  assert.equal(requestedCollectionTarget('Iam looking for alteast 500 handles buddy :)'),500);
  assert.equal(requestedCollectionTarget('Research 1,000 unique Instagram handles'),1000);
  assert.equal(requestedCollectionTarget('Why did it find only 26 handles?'),undefined);
  assert.equal(requestedCollectionTarget('Research prices in 2026'),undefined);
  const progress=new ResearchProgress('Find 500 Instagram handles');
  progress.record({path:'leads.csv',count:26,rows:26,duplicates:0,missingSources:0});
  assert.match(progress.incomplete()!,/26\/500/);
  progress.record({path:'leads.csv',count:500,rows:500,duplicates:0,missingSources:0});
  assert.equal(progress.incomplete(),null);
  progress.record({path:'leads.csv',count:22,rows:22,duplicates:0,missingSources:0});
  assert.match(progress.incomplete()!,/22\/500/);
});

test('a saved partial CSV cannot be reported as a successful completed collection',async()=>{
  const {AgentOrchestrator}=await import('./promptLoop');
  const agent:any=new AgentOrchestrator({task:'Find 500 Instagram handles in San Jose',model:'local-engine',browser:{isStarted:false} as any});
  agent.researchProgress.record({path:'leads.csv',count:26,rows:26,duplicates:0,missingSources:0});
  agent.executionPlan.update([{id:'research',action:'Find accounts',status:'completed',evidence:'Found four additions'}]);
  assert.match(await agent.reviewCompletion('Completed the expanded list.',null),/26\/500/);
  const result=agent.finish({success:true,summary:'Here is the CSV.',stepsTaken:30,elapsedSeconds:10});
  assert.equal(result.success,false);assert.equal(result.terminationReason,'incomplete_collection');
  assert.match(result.summary,/26\/500/);
});


test('follow batches count dated confirmed outcomes and cannot finish after one success and skips',async()=>{
  assert.equal(requestedFollowTarget('Follow 10 new eligible local home-service accounts today'),10);
  assert.equal(requestedFollowTarget('Do not follow 10 accounts'),undefined);
  const day=new Date().toISOString().slice(0,10);
  const csv='handle,source,date,observed_outcome\n@one,artifacts/leads.csv,'+day+',Following confirmed\n@two,artifacts/leads.csv,'+day+',Skipped\n@one,artifacts/leads.csv,'+day+',Following confirmed\n@old,artifacts/leads.csv,2000-01-01,Following confirmed\n';
  const receipt=collectionReceipt(csv,'follow-log.csv');
  assert.match(receiptSummary(receipt),/2 dated/);
  const progress=new ResearchProgress('Follow 10 new eligible accounts');progress.record(receipt);
  assert.match(progress.incomplete()!,/1\/10/);
  const {AgentOrchestrator}=await import('./promptLoop');
  const agent:any=new AgentOrchestrator({task:'Follow 10 new eligible accounts',model:'local-engine',browser:{isStarted:false} as any});
  agent.researchProgress.record(receipt);
  agent.executionPlan.update([{id:'follow',action:'Follow accounts',status:'completed',evidence:'One followed, two skipped'}]);
  assert.match(await agent.reviewCompletion('Done with the batch.',null),/1\/10/);
  assert.equal(agent.finish({success:true,summary:'Done',stepsTaken:30,elapsedSeconds:10}).success,false);
});

test('Reddit collection counts sourced usernames separately from Instagram syntax',()=>{
  assert.equal(requestedCollectionTarget('Find at least 15 distinct public Reddit usernames with source URLs'),15);
  assert.equal(requestedFollowTarget('Resume until 10 eligible follows are confirmed today'),10);
  const receipt=collectionReceipt('Reddit username,Source thread\nu/Local-Trade,https://reddit.com/r/example/comments/abc\nhttps://www.reddit.com/user/LOCAL-TRADE/,https://reddit.com/r/example/comments/abc\nu/Other_Trade,https://reddit.com/r/example/comments/def\nu/AutoModerator,https://reddit.com/r/example/comments/def','reddit.csv');
  assert.equal(receipt?.count,2);assert.equal(receipt?.duplicates,1);
});

test('collection discovery checkpoints require saved progress instead of repeated broad searches',()=>{
  const previous=process.env.BROWSER_AGENT_RESEARCH_CHECKPOINT_TOOLS;
  process.env.BROWSER_AGENT_RESEARCH_CHECKPOINT_TOOLS='2';
  try {
    const progress=new ResearchProgress('Find 15 distinct public Reddit usernames');
    assert.equal(progress.admitDiscovery(2),null);
    assert.match(progress.admitDiscovery()!,/Discovery checkpoint due/);
    progress.record({path:'leads.csv',count:1,rows:1,duplicates:0,missingSources:0});
    assert.equal(progress.admitDiscovery(2),null);
    progress.record({path:'leads.csv',count:1,rows:1,duplicates:0,missingSources:0});
    assert.match(progress.admitDiscovery()!,/Discovery checkpoint due/);
  }finally{if(previous===undefined)delete process.env.BROWSER_AGENT_RESEARCH_CHECKPOINT_TOOLS;else process.env.BROWSER_AGENT_RESEARCH_CHECKPOINT_TOOLS=previous;}
});

test('completion audits an explicitly referenced saved log even if the model read it through a terminal',async()=>{
  const {mkdir,writeFile,rm}=await import('node:fs/promises');
  const {join}=await import('node:path');
  const {randomUUID}=await import('node:crypto');
  const {WORKSPACE_ROOT}=await import('./agentTools');
  const {AgentOrchestrator}=await import('./promptLoop');
  const relative='artifacts/audit-'+randomUUID()+'/follow-log.csv';const path=join(WORKSPACE_ROOT,relative);
  await mkdir(join(path,'..'),{recursive:true});
  try {
    const day=new Date().toISOString().slice(0,10);
    await writeFile(path,'handle,source,date,observed_outcome\n@one,https://one.test/,'+day+',Following confirmed\n@two,https://two.test/,'+day+',Following confirmed\n');
    const agent:any=new AgentOrchestrator({task:'Follow 10 eligible accounts. Read '+relative,model:'local-engine',browser:{isStarted:false} as any});
    assert.match(agent.researchProgress.checkpoint(),/unverified, not zero/);
    assert.match(await agent.reviewCompletion('Done.',null),/2\/10/);
    assert.match(agent.researchProgress.checkpoint(),/2\/10/);
    const unattended:any=new AgentOrchestrator({task:'Follow 10 eligible accounts. Read '+relative,model:'local-engine',browser:{isStarted:false} as any,allowPrivilegedTools:false});
    assert.match(await unattended.reviewCompletion('Done.',null),/unverified, not zero/);
  }finally{await rm(join(path,'..'),{recursive:true,force:true});}
});

for(const engine of ['cheap','openai-sdk'] as const)test(`${engine} continues a numeric batch past two premature finish attempts within its run budget`,async()=>{
  const {AgentOrchestrator}=await import('./promptLoop');
  let calls=0;
  const fetch:typeof globalThis.fetch=async()=>{
    calls++;
    const name=calls===4?'instagram_batch':'finish_task';
    const args=calls===4?{action:'next'}:{summary:'The batch is complete.'};
    return new Response(JSON.stringify({id:'response_'+calls,object:'response',created_at:1,status:'completed',model:'gpt-6-luna',output:[{type:'function_call',id:'fc_'+calls,call_id:'call_'+calls,name,arguments:JSON.stringify(args)}],usage:{input_tokens:10,output_tokens:10,total_tokens:20}}),{headers:{'content-type':'application/json'}});
  };
  const day=new Date().toISOString().slice(0,10);
  const agent=new AgentOrchestrator({task:'Follow 3 eligible accounts',model:'gpt-6-luna',apiKey:'test-key',browser:{isStarted:false} as any,fetch,agentEngine:engine,allowBrowserTools:false,maxSteps:12,
    onInstagramBatch:async()=>({ok:true,message:'Three observed outcomes are saved.',collection:{path:'follow-log.csv',count:3,rows:3,duplicates:0,missingSources:0,confirmedFollowKeys:[day+':one',day+':two',day+':three']}})});
  const result=await agent.run();
  assert.equal(result.success,true);assert.equal(calls,5);
});

test('action logs accept assigned CSV provenance without claiming to be research collections',()=>{
  const day=new Date().toISOString().slice(0,10);
  const receipt=collectionReceipt('handle,source,date,observed_outcome\n@one,artifacts/leads.csv,'+day+',Following confirmed\n@two,https://two.test/,'+day+',Uncertain\n','follow-log.csv');
  assert.equal(receipt?.kind,'follow-log');assert.equal(receipt?.count,2);assert.equal(receipt?.missingSources,0);
  assert.match(receiptSummary(receipt),/source CSV is valid log provenance/);
  const research=new ResearchProgress('Find 2 Instagram handles');research.record(receipt);
  assert.match(research.incomplete()!,/0\/2/);
  const following=new ResearchProgress('Follow 2 eligible accounts');following.record(receipt);
  assert.match(following.incomplete()!,/1\/2/);
});

test('workspace reads expose complete paginated text instead of repeatedly returning the first chunk',async()=>{
  const {executeTool}=await import('./agentTools');
  const {WORKSPACE_ROOT}=await import('./agentTools');
  const {mkdir,writeFile,rm}=await import('node:fs/promises');
  const {join}=await import('node:path');
  const {randomUUID,createHash}=await import('node:crypto');
  const relative='artifacts/read-cursor-'+randomUUID()+'/notes.md';
  const path=join(WORKSPACE_ROOT,relative);
  const text='First section\n'+ 'a'.repeat(7000)+'\nLast section that must remain readable.';
  await mkdir(join(path,'..'),{recursive:true});
  try {
    await writeFile(path,text);
    let offset=0,reassembled='',hash='';
    for(let i=0;i<3;i++) {
      const result=await executeTool('workspace_file',{action:'read',path:relative,offset,limit:4000},{} as any);
      assert.equal(result.ok,true);
      const match=result.message.match(/Read cursor: (\{[^\n]+\})\n([\s\S]*)$/)!;
      assert.ok(match);
      const metadata=JSON.parse(match[1]);
      hash=metadata.contentHash;
      assert.equal(metadata.offset,offset);
      assert.equal(metadata.totalChars,text.length);
      reassembled+=match[2];
      if(metadata.nextOffset===null)break;
      offset=metadata.nextOffset;
    }
    assert.equal(reassembled,text);
    assert.equal(hash,createHash('sha256').update(text).digest('hex'));
    assert.equal((await executeTool('workspace_file',{action:'read',path:relative,offset:-1},{} as any)).ok,false);
    assert.equal((await executeTool('workspace_file',{action:'read',path:relative,limit:12001},{} as any)).ok,false);
  } finally {await rm(join(path,'..'),{recursive:true,force:true});}
});

test('bare Reddit handles retain hyphens when platform is established by canonical profile URLs',()=>{
  const csv='handle,canonical_profile_url,source_thread_url\nNew-Investigator-540,https://www.reddit.com/user/New-Investigator-540/,https://www.reddit.com/r/example/comments/one/\nIllustrious-Map2674,https://www.reddit.com/user/Illustrious-Map2674/,https://www.reddit.com/r/example/comments/two/\n';
  assert.equal(collectionReceipt(csv,'reddit.csv')?.count,2);
  const ig='username,profile_url,source_url\na_very_long_instagram_name_123,https://www.instagram.com/a_very_long_instagram_name_123/,https://local.test/\n';
  assert.equal(collectionReceipt(ig,'instagram.csv')?.count,1);
});

test('generated CSV exact patches use read hashes and reject stale or ambiguous edits without changing the file',async()=>{
  const {executeTool,WORKSPACE_ROOT}=await import('./agentTools');
  const {mkdir,writeFile,readFile,rm}=await import('node:fs/promises');
  const {join}=await import('node:path');
  const {randomUUID,createHash}=await import('node:crypto');
  const relative='artifacts/patch-csv-'+randomUUID()+'/leads.csv',path=join(WORKSPACE_ROOT,relative);
  const raw='handle,profile_url,source_url\nNew-Investigator-540,https://www.reddit.com/user/New-Investigator-540/,https://www.reddit.com/r/example/comments/one/\n';
  await mkdir(join(path,'..'),{recursive:true});
  const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
  const patch=(args:Record<string,unknown>)=>executeTool('workspace_file',{action:'patch',path:relative,...args},{} as any);
  try {
    await writeFile(path,raw);
    const good=await patch({expectedHash:hash(raw),oldText:'handle,profile_url',newText:'Reddit username,profile_url'});
    assert.equal(good.ok,true);assert.equal(good.collection?.count,1);
    const updated=await readFile(path,'utf8');assert.match(updated,/^Reddit username,/);
    assert.equal((await patch({expectedHash:hash(raw),oldText:'Reddit username',newText:'handle'})).ok,false);
    assert.equal((await patch({expectedHash:hash(updated),oldText:'New-Investigator-540',newText:'other'})).ok,false);
    assert.equal(await readFile(path,'utf8'),updated);
    assert.equal((await patch({expectedHash:hash(updated),oldText:'Reddit username',newText:'"unclosed'})).ok,false);
    assert.equal(await readFile(path,'utf8'),updated);
  }finally{await rm(join(path,'..'),{recursive:true,force:true});}
});

test('an additional follow request counts new outcomes against a read baseline, never prior completed work',()=>{
 const p=new ResearchProgress('ca you follow 10 more');
 assert.equal(p.followTarget,10);assert.equal(p.additionalFollows,true);
 const day=new Date().toISOString().slice(0,10);
 const csv=(n:number)=>'handle,source,date,observed_outcome\n'+Array.from({length:n},(_,i)=>`@account${i},https://source.test/,${day},Following confirmed`).join('\n')+'\n';
 const receipt=(n:number)=>collectionReceipt(csv(n),'artifacts/follow-log.csv')!;
 assert.match(p.followActionIssue()!,/Read the authoritative/);
 p.record(receipt(13),false);
 assert.match(p.checkpoint(),/Baseline is unverified/);
 p.record(receipt(13),true);
 assert.match(p.checkpoint(),/0\/10/);assert.equal(p.followActionIssue(),null);
 p.record(collectionReceipt(csv(13).replaceAll(day,'2000-01-01'),'artifacts/follow-log.csv')!,false);
 assert.match(p.checkpoint(),/0\/10/);
 p.record({...receipt(23),path:'artifacts/unrelated-follow-log.csv'},true);
 assert.match(p.checkpoint(),/0\/10/);
 p.record(receipt(15),false);assert.match(p.checkpoint(),/2\/10/);
 p.record({...receipt(23),path:'artifacts/lead-snapshot.csv',kind:undefined});
 assert.match(p.checkpoint(),/2\/10/);
 p.record(receipt(23),false);assert.equal(p.incomplete(),null);
 assert.match(p.followActionIssue()!,/already met/);
 for(const text of ['Follow another 4 accounts','Can you follow 7 additional accounts?','Follow 6 more profiles'])assert.ok(new ResearchProgress(text).additionalFollows,text);
 assert.equal(requestedFollowTarget('Follow 10 more steps in the tutorial'),undefined);
});

test('CSV mutations reject incomplete records before touching the existing file',async()=>{
 const {executeTool,WORKSPACE_ROOT}=await import('./agentTools');
 const {mkdir,writeFile,readFile,rm,stat}=await import('node:fs/promises');
 const {join}=await import('node:path');const {randomUUID,createHash}=await import('node:crypto');
 const folder='artifacts/csv-shape-'+randomUUID(),relative=folder+'/log.csv',path=join(WORKSPACE_ROOT,relative);
 const original='handle,source,date,observed_outcome,notes\n@old,https://source.test/,2026-12-13,Following confirmed,checked\n';
 await mkdir(join(WORKSPACE_ROOT,folder),{recursive:true});await writeFile(path,original);
 try{
  for(const action of ['write','append']){
   const result=await executeTool('workspace_file',{action,path:relative,content:(action==='write'?original:'')+'@new,https://source.test/,2026-12-13,Following confirmed\n'},{} as any);
   assert.equal(result.ok,false);assert.match(result.message,/4 columns; expected 5/);assert.equal(await readFile(path,'utf8'),original);
  }
  const invalidNew=folder+'/invalid.csv';
  assert.equal((await executeTool('workspace_file',{action:'write',path:invalidNew,content:'one,two\nmissing\n'},{} as any)).ok,false);
  await assert.rejects(stat(join(WORKSPACE_ROOT,invalidNew)),/ENOENT/);
  const hash=createHash('sha256').update(original).digest('hex');
  const badPatch=await executeTool('workspace_file',{action:'patch',path:relative,expectedHash:hash,oldText:',checked\n',newText:'\n'},{} as any);
  assert.equal(badPatch.ok,false);assert.equal(await readFile(path,'utf8'),original);
  const good=await executeTool('workspace_file',{action:'append',path:relative,content:'@new,https://source.test/,2026-12-13,Following confirmed,"quoted, evidence\nsecond line"\n'},{} as any);
  assert.equal(good.ok,true);assert.equal(good.collection?.confirmedFollowKeys?.length,2);
 }finally{await rm(join(WORKSPACE_ROOT,folder),{recursive:true,force:true});}
});
test('malformed or unsourced log records cannot contribute confirmed outcomes',()=>{
 const csv='handle,source,date,observed_outcome,notes\n@bad,https://source.test/,2026-12-13,Following confirmed\n@unsourced,missing,2026-12-13,Following confirmed,claim\n@good,https://source.test/,2026-12-13,Following confirmed,checked\n';
 const result=collectionReceipt(csv,'artifacts/follow-log.csv')!;
 assert.deepEqual(result.confirmedFollowKeys,['2026-12-13:good']);
});

test('uncertain dispatched follows consume the requested attempt cap; read-only audits and denied approvals do not',async()=>{
 const {AgentOrchestrator}=await import('./promptLoop');
 let approve=false;
 const agent:any=new AgentOrchestrator({task:'Follow 2 more accounts',model:'local-engine',interactionMode:'act',browser:{isStarted:true,inspectActionTarget:async()=>({label:'Follow',role:'button'})} as any,onTerminalApproval:async()=>approve});
 agent.researchProgress.record(collectionReceipt('handle,source,date,observed_outcome\n','follow-log.csv'));
 assert.equal((await agent.gateBrowserAction('click_element',{target:'Follow',effect:'outward'})).ok,false);
 approve=true;
 assert.equal(await agent.gateBrowserAction('click_element',{target:'Follow',effect:'outward'}),null);
 assert.equal(await agent.gateBrowserAction('inspect_view',{}),null);
 assert.equal(await agent.gateBrowserAction('click_element',{target:'Follow',effect:'outward'}),null);
 assert.match((await agent.gateBrowserAction('click_element',{target:'Follow',effect:'outward'})).message,/attempt cap of 2/);
 assert.equal(agent.followAttempts,2);
 let release!:()=>void;let requests=0;const ready=new Promise<void>(resolve=>{release=resolve;});
 const concurrent:any=new AgentOrchestrator({task:'Follow 1 more account',model:'local-engine',interactionMode:'act',browser:{isStarted:true,inspectActionTarget:async()=>({label:'Follow',role:'button'})} as any,onTerminalApproval:async()=>{if(++requests===2)release();await ready;return true;}});
 concurrent.researchProgress.record(collectionReceipt('handle,source,date,observed_outcome\n','follow-log.csv'));
 const results=await Promise.all([concurrent.gateBrowserAction('click_element',{target:'Follow',effect:'outward'}),concurrent.gateBrowserAction('click_element',{target:'Follow',effect:'outward'})]);
 assert.equal(results.filter(result=>result===null).length,1);assert.equal(concurrent.followAttempts,1);
});

test('Instagram CSV filenames disambiguate bare username columns without truncating valid handles',()=>{
 const csv='username,source_url\nlong_instagram_business_name,https://business.test/\n';
 assert.equal(collectionReceipt(csv,'bay-area-instagram-handles.csv')?.count,1);
});

test('completion audits a collection CSV saved outside structured tool receipts',async()=>{
 const {mkdir,writeFile,rm}=await import('node:fs/promises');
 const {join}=await import('node:path');const {randomUUID}=await import('node:crypto');
 const {WORKSPACE_ROOT}=await import('./agentTools');const {AgentOrchestrator}=await import('./promptLoop');
 const folder='artifacts/collection-audit-'+randomUUID(),relative=folder+'/instagram.csv';
 await mkdir(join(WORKSPACE_ROOT,folder),{recursive:true});
 try {
  await writeFile(join(WORKSPACE_ROOT,relative),'handle,source\n@local_one,https://one.test/\n@local_two,https://two.test/\n');
  const agent:any=new AgentOrchestrator({task:'Find 2 Instagram handles',model:'local-engine',browser:{isStarted:false} as any});
  agent.executionPlan.update([{id:'research',action:'Find accounts',status:'completed',evidence:'Saved CSV'}]);
  assert.equal(await agent.reviewCompletion('Saved to `'+relative+'`.',null),null);
  assert.match(agent.researchProgress.checkpoint(),/2\/2/);
  await writeFile(join(WORKSPACE_ROOT,relative),'handle,source\n');
  assert.match(await agent.reviewCompletion('Saved to `'+relative+'`.',null),/0\/2/);
 }finally{await rm(join(WORKSPACE_ROOT,folder),{recursive:true,force:true});}
});

for(const engine of ['cheap','openai-sdk'] as const)test(`${engine} stops identical incomplete collection claims before exhausting the run`,async()=>{
 const {AgentOrchestrator}=await import('./promptLoop');let calls=0;
 const fetch=async()=>{calls++;return new Response(JSON.stringify({id:'response_'+calls,object:'response',created_at:1,status:'completed',model:'gpt-6-luna',output:[{type:'function_call',id:'fc_'+calls,call_id:'call_'+calls,name:'finish_task',arguments:JSON.stringify({summary:'Found and saved ten handles.'})}],usage:{input_tokens:10,output_tokens:10,total_tokens:20}}),{headers:{'content-type':'application/json'}});};
 const agent=new AgentOrchestrator({task:'Find 10 Instagram handles',model:'gpt-6-luna',apiKey:'test-key',browser:{isStarted:false} as any,fetch,agentEngine:engine,allowBrowserTools:false,maxSteps:20});
 const result=await agent.run();assert.equal(result.success,false);assert.ok(calls<=5,'must stop repeated rejected claims');
 assert.match(result.summary,/incomplete|without verified progress/i);
});
