import test from 'node:test';
import assert from 'node:assert/strict';
import {auditResearchDerivation,parseResearchDerivation,researchDerivationHandler} from './researchDerivation';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {AgentOrchestrator} from './promptLoop';
const source='Reddit username,canonical_profile_url,source_thread_url\nNew-Investigator-540,https://www.reddit.com/user/New-Investigator-540/,https://www.reddit.com/r/example/comments/one/\nIllustrious-Map2674,https://www.reddit.com/user/Illustrious-Map2674/,https://www.reddit.com/r/example/comments/two/\n';
const subset='handle,exact_profile,source\nNew-Investigator-540,https://www.reddit.com/user/New-Investigator-540/,https://www.reddit.com/r/example/comments/one/\n';
test('derived CSV retains exact source/profile pairs; invented or swapped URLs and aliases fail',()=>{
 assert.equal(auditResearchDerivation(source,subset,'csv').ok,true);
 for(const bad of [subset.replace('/comments/one/','/comments/invented/'),subset.replace('/comments/one/','/comments/two/'),subset.replace('New-Investigator-540,','New-Investigator,')])assert.equal(auditResearchDerivation(source,bad,'csv').ok,false);
 assert.equal(auditResearchDerivation(source,subset,'csv',[],true).ok,false);
});
test('Markdown source checks allow assigned rule references but reject fabricated links and shortened identities',()=>{
 const ref='Current rule source: https://www.reddit.com/r/example/comments/promotion/';
 const good='| New-Investigator-540 | https://www.reddit.com/user/New-Investigator-540/ | https://www.reddit.com/r/example/comments/one/ |\nIllustrious-Map2674\n'+ref;
 assert.equal(auditResearchDerivation(source,good,'md',[ref],true).ok,true);
 assert.equal(auditResearchDerivation(source,good.replace('/comments/one/','/comments/two/'),'md',[ref],true).ok,false);
 assert.equal(auditResearchDerivation(source,good.replace(/New-Investigator-540/g,'New-Investigator'),'md',[ref],true).ok,false);
 assert.equal(auditResearchDerivation(source,good+'\nhttps://invented.test/source','md',[ref],true).ok,false);
});
test('source snapshot is immutable and validator is confined to assigned artifact outputs',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pilo-derivation-'));
 try {
  await mkdir(join(root,'artifacts'));
  await writeFile(join(root,'artifacts/source.csv'),source);
  await writeFile(join(root,'artifacts/subset.csv'),subset);
  const check=await researchDerivationHandler(root,{source:'artifacts/source.csv',outputs:[{path:'artifacts/subset.csv'}]});
  assert.equal((await check({})).ok,true);
  assert.equal((await check({path:'artifacts/other.csv'})).ok,false);
  await writeFile(join(root,'artifacts/subset.csv'),subset.replace('/comments/one/','/comments/fake/'));
  assert.equal((await check({})).ok,false);
  assert.match(await readFile(join(root,'artifacts/subset.csv'),'utf8'),/comments\/fake/);
  await writeFile(join(root,'artifacts/source.csv'),source+'\n');
  assert.match((await check({})).message,/source changed/i);
  for(const bad of ['../source.csv','artifacts/../source.csv','artifacts/.env.csv'])assert.throws(()=>parseResearchDerivation({source:bad,outputs:[{path:'artifacts/report.md'}]}));
 }finally{await rm(root,{recursive:true,force:true});}
});
test('completion runs source preservation independently of a model claiming success',async()=>{
 let checked=0,valid=false;
 const base:any={task:'Finalize the source-derived research report.',model:'local-engine',interactionMode:'chat',browser:{isStarted:false}};
 const agent:any=new AgentOrchestrator({...base,onResearchDerivation:async()=>{checked++;return {ok:valid,message:'Invented source URL.'};}});
 assert.match(await agent.reviewCompletion('Completed final reviewed research artifact.',null),/Derived artifact provenance/);
 assert.equal(checked,1);valid=true;
 assert.equal(await agent.reviewCompletion('Completed final reviewed research artifact.',null),null);
 assert.ok(agent.toolsForModel.some((t:any)=>t.function?.name==='validate_research_artifact'));
 const ordinary:any=new AgentOrchestrator(base);
 assert.ok(!ordinary.toolsForModel.some((t:any)=>t.function?.name==='validate_research_artifact'));
});
