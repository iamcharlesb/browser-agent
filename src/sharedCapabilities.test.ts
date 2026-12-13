import test from 'node:test';
import assert from 'node:assert/strict';
import {agentSkills,pickAgentSkill,readAgentSkill,skillCatalogSummary} from './agentSkills';
import {executeTool} from './agentTools';
import {isPrivateWorkspacePath} from './workspaceCode';
import {AgentOrchestrator} from './promptLoop';
import {BrowserController} from './browserController';

for(const {id:skillId,name} of agentSkills()) {
 test(`Pilo can reuse every tool exposed to the ${name} role`,()=>{
  const common={task:'Complete the requested work',model:'local-engine',browser:{isStarted:false} as BrowserController,allowBrowserTools:true,allowPrivilegedTools:true};
  const specialist=new AgentOrchestrator({...common,botName:name});
  const pilo=new AgentOrchestrator({...common,profileId:'pilo-companion',botName:'Pilo',skillId});
  const names=(agent:AgentOrchestrator)=>new Set<string>((agent as any).toolsForModel.map((tool:any)=>tool.function.name));
  const available=names(pilo);
  for(const tool of names(specialist))assert.ok(available.has(tool),`Pilo must expose shared ${tool}`);
  assert.ok(available.has('update_plan'));
 });
}
test('every installed skill is readable with bounded progressive disclosure',()=>{
 for(const skill of agentSkills()){
  const first=readAgentSkill(skill.id);assert.ok(first.text.trim());assert.ok(first.text.length<=1600);
  let offset=first.nextOffset;
  while(offset!==null){const next=readAgentSkill(skill.id,offset);assert.ok(next.text.length<=1600);assert.ok(next.nextOffset===null||next.nextOffset>offset);offset=next.nextOffset;}
 }
 assert.throws(()=>readAgentSkill('../secret'),/Unknown skill/);
});

test('expanded skills catalog, auto-picking, safe calculator, and private path guards work', async () => {
 const summary = skillCatalogSummary();
 assert.ok(summary.includes('SEO_Specialist'));
 assert.equal(readAgentSkill('seo specialist').id, 'SEO_Specialist');
 assert.equal(pickAgentSkill('Write a PRD for our onboarding', undefined, process.cwd())?.id, 'Product_Manager');
 assert.equal(pickAgentSkill('Review my resume for ATS', undefined, process.cwd())?.id, 'Resume_Bot');

 const calcOk = await executeTool('calculate', { expression: '(17 * 9) + 24' }, {} as BrowserController);
 assert.equal(calcOk.ok, true);
 assert.match(calcOk.message, /177/);
 const calcRce = await executeTool('calculate', { expression: 'abs.constructor("return 1")()' }, {} as BrowserController);
 assert.equal(calcRce.ok, false);

 for (const blocked of ['.env', '.env.local', '.browser-agent-queue.json', '.git/config', 'keys/id_rsa', 'cert.pem']) {
   assert.equal(isPrivateWorkspacePath(blocked), true, blocked);
 }
 for (const allowedPath of ['src/server.ts', 'README.md', 'package.json']) {
   assert.equal(isPrivateWorkspacePath(allowedPath), false, allowedPath);
 }
});
